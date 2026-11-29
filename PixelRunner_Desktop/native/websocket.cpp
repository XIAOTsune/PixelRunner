#include "websocket.h"
#include "core.h"
#include "codec.h"
#include <winhttp.h>
#include <json.hpp>
#include <map>
#include <memory>
#include <mutex>
#include <atomic>
#include <thread>

namespace pixelrunner {
using Json=nlohmann::json;
namespace {
struct Socket {std::atomic<bool> closed{false},done{false};std::mutex mutex;HINTERNET handle=nullptr;std::thread thread;};
std::mutex socketsMutex;
std::map<std::string,std::shared_ptr<Socket>> sockets;
struct Handle {HINTERNET value=nullptr;~Handle(){if(value)WinHttpCloseHandle(value);}};
void check(BOOL value,const char* operation){if(!value)throw std::runtime_error(std::string(operation)+" failed (Windows "+std::to_string(GetLastError())+")");}
void emit(const std::string& id,const char* event,const std::string& data=""){
  Json message{{"type","pixelrunner.native.socket"},{"id",id},{"event",event}};
  if(event==std::string("message"))message["data"]=data;
  queueHostMessage(message.dump());
}
void receive(const Json& request,const std::shared_ptr<Socket>& socket){
  const auto id=request.at("id").get<std::string>();
  try{
    const auto original=request.at("url").get<std::string>();
    std::string normalized;
    if(original.rfind("wss://",0)==0)normalized="https://"+original.substr(6);
    else if(original.rfind("ws://",0)==0)normalized="http://"+original.substr(5);
    else throw std::runtime_error("Invalid WebSocket URL");
    const auto url=utf16(normalized);
    URL_COMPONENTS parts{};parts.dwStructSize=sizeof(parts);parts.dwSchemeLength=parts.dwHostNameLength=parts.dwUrlPathLength=parts.dwExtraInfoLength=parts.dwUserNameLength=parts.dwPasswordLength=DWORD(-1);
    check(WinHttpCrackUrl(url.c_str(),static_cast<DWORD>(url.size()),0,&parts),"Parse WebSocket URL");
    if(parts.dwUserNameLength||parts.dwPasswordLength)throw std::runtime_error("WebSocket URL credentials are not allowed");
    const std::wstring host(parts.lpszHostName,parts.dwHostNameLength);
    std::wstring target(parts.lpszUrlPath,parts.dwUrlPathLength);target.append(parts.lpszExtraInfo,parts.dwExtraInfoLength);if(target.empty())target=L"/";
    Handle session{WinHttpOpen(L"PixelRunner-Hybrid/" PIXELRUNNER_VERSION,WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)};
    if(!session.value)throw std::runtime_error("Unable to open native WebSocket session");
    check(WinHttpSetTimeouts(session.value,8000,8000,8000,8000),"Set WebSocket timeout");
    Handle connection{WinHttpConnect(session.value,host.c_str(),parts.nPort,0)};
    if(!connection.value)throw std::runtime_error("Unable to connect WebSocket");
    HINTERNET opening=WinHttpOpenRequest(connection.value,L"GET",target.c_str(),nullptr,WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,parts.nScheme==INTERNET_SCHEME_HTTPS?WINHTTP_FLAG_SECURE:0);
    if(!opening)throw std::runtime_error("Unable to open WebSocket request");
    {std::lock_guard<std::mutex> lock(socket->mutex);if(socket->closed){WinHttpCloseHandle(opening);throw std::runtime_error("WebSocket closed");}socket->handle=opening;}
    check(WinHttpSetOption(opening,WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0),"Enable WebSocket upgrade");
    DWORD redirects=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;check(WinHttpSetOption(opening,WINHTTP_OPTION_REDIRECT_POLICY,&redirects,sizeof(redirects)),"Restrict WebSocket redirects");
    check(WinHttpSendRequest(opening,WINHTTP_NO_ADDITIONAL_HEADERS,0,WINHTTP_NO_REQUEST_DATA,0,0,0),"Send WebSocket upgrade");
    check(WinHttpReceiveResponse(opening,nullptr),"Receive WebSocket upgrade");
    HINTERNET upgraded=nullptr;
    {std::lock_guard<std::mutex> lock(socket->mutex);if(socket->closed)throw std::runtime_error("WebSocket closed");upgraded=WinHttpWebSocketCompleteUpgrade(opening,0);if(!upgraded)throw std::runtime_error("WebSocket upgrade failed");WinHttpCloseHandle(opening);socket->handle=upgraded;}
    emit(id,"open");
    unsigned char buffer[65536];std::string text;
    while(!socket->closed){
      DWORD count=0;WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
      const DWORD result=WinHttpWebSocketReceive(upgraded,buffer,sizeof(buffer),&count,&type);
      if(result==ERROR_WINHTTP_TIMEOUT)continue;
      if(result!=NO_ERROR)throw std::runtime_error("WebSocket receive failed");
      if(type==WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE)break;
      if(type!=WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE&&type!=WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE)throw std::runtime_error("Binary progress messages are unsupported");
      if(text.size()+count>1024*1024)throw std::runtime_error("WebSocket progress message exceeds 1 MB");
      text.append(reinterpret_cast<char*>(buffer),count);
      if(type==WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE){emit(id,"message",text);text.clear();}
    }
  }catch(...){if(!socket->closed)try{emit(id,"error");}catch(...) {}}
  {std::lock_guard<std::mutex> lock(socket->mutex);if(socket->handle){WinHttpCloseHandle(socket->handle);socket->handle=nullptr;}}
  try{emit(id,"close");}catch(...){}
  socket->done=true;
}
}
void openSocket(const std::string& text){
  const auto request=Json::parse(text);const auto id=request.at("id").get<std::string>();if(id.empty()||id.size()>120)throw std::runtime_error("Invalid WebSocket ID");
  std::lock_guard<std::mutex> lock(socketsMutex);
  for(auto it=sockets.begin();it!=sockets.end();){if(it->second->done){if(it->second->thread.joinable())it->second->thread.join();it=sockets.erase(it);}else ++it;}
  if(sockets.size()>=100||sockets.count(id))throw std::runtime_error("WebSocket queue is full or ID repeated");
  auto socket=std::make_shared<Socket>();sockets[id]=socket;socket->thread=std::thread([request,socket]{receive(request,socket);});
}
void closeSocket(const std::string& id){std::lock_guard<std::mutex> lock(socketsMutex);const auto found=sockets.find(id);if(found==sockets.end())return;const auto socket=found->second;socket->closed=true;std::lock_guard<std::mutex> handle(socket->mutex);if(socket->handle){WinHttpCloseHandle(socket->handle);socket->handle=nullptr;}}
void stopSockets(){
  std::map<std::string,std::shared_ptr<Socket>> active;{std::lock_guard<std::mutex> lock(socketsMutex);active.swap(sockets);}
  for(auto& [id,socket]:active){socket->closed=true;std::lock_guard<std::mutex> lock(socket->mutex);if(socket->handle){WinHttpCloseHandle(socket->handle);socket->handle=nullptr;}}
  for(auto& [id,socket]:active)if(socket->thread.joinable())socket->thread.join();
}
}
