#include "network.h"
#include "codec.h"
#include <winhttp.h>
#include <json.hpp>
#include <thread>
#include <mutex>
#include <map>
#include <memory>
#include <atomic>
#include <algorithm>

namespace pixelrunner {
using Json=nlohmann::json;
namespace {
struct Job { std::atomic<bool> cancelled{false},done{false}; std::mutex mutex; HINTERNET request=nullptr; std::thread thread; };
std::mutex jobsMutex;
std::map<std::string,std::shared_ptr<Job>> jobs;
struct Handle { HINTERNET value=nullptr; ~Handle(){if(value)WinHttpCloseHandle(value);} };
void checked(BOOL result,const char* operation){if(!result)throw std::runtime_error(std::string(operation)+" failed (Windows "+std::to_string(GetLastError())+")");}
std::wstring queryText(HINTERNET request,DWORD query) {
  DWORD size=0; WinHttpQueryHeaders(request,query,WINHTTP_HEADER_NAME_BY_INDEX,nullptr,&size,WINHTTP_NO_HEADER_INDEX);
  if(!size)return {};
  std::vector<wchar_t> text(size/sizeof(wchar_t)+1,0);
  checked(WinHttpQueryHeaders(request,query,WINHTTP_HEADER_NAME_BY_INDEX,text.data(),&size,WINHTTP_NO_HEADER_INDEX),"Read response headers");
  return std::wstring(text.data());
}
Json perform(const Json& input,const std::shared_ptr<Job>& job) {
  const auto url=utf16(input.at("url").get<std::string>());
  URL_COMPONENTS parts{};parts.dwStructSize=sizeof(parts);parts.dwSchemeLength=parts.dwHostNameLength=parts.dwUrlPathLength=parts.dwExtraInfoLength=parts.dwUserNameLength=parts.dwPasswordLength=DWORD(-1);
  checked(WinHttpCrackUrl(url.c_str(),static_cast<DWORD>(url.size()),0,&parts),"Parse URL");
  if((parts.nScheme!=INTERNET_SCHEME_HTTP&&parts.nScheme!=INTERNET_SCHEME_HTTPS)||parts.dwUserNameLength||parts.dwPasswordLength)throw std::runtime_error("Only HTTP(S) without URL credentials is supported");
  const std::wstring host(parts.lpszHostName,parts.dwHostNameLength);
  std::wstring target(parts.lpszUrlPath,parts.dwUrlPathLength);target.append(parts.lpszExtraInfo,parts.dwExtraInfoLength);if(target.empty())target=L"/";
  Handle session{WinHttpOpen(L"PixelRunner-Hybrid/" PIXELRUNNER_VERSION,WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)};
  if(!session.value)throw std::runtime_error("Unable to open native network session");
  const int timeout=std::clamp(input.value("timeoutMs",120000),1000,600000);
  checked(WinHttpSetTimeouts(session.value,30000,30000,timeout,timeout),"Set network timeout");
  Handle connection{WinHttpConnect(session.value,host.c_str(),parts.nPort,0)};
  if(!connection.value)throw std::runtime_error("Unable to connect native network");
  const auto method=utf16(input.value("method","GET"));
  HINTERNET request=WinHttpOpenRequest(connection.value,method.c_str(),target.c_str(),nullptr,WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,parts.nScheme==INTERNET_SCHEME_HTTPS?WINHTTP_FLAG_SECURE:0);
  if(!request)throw std::runtime_error("Unable to create native HTTP request");
  {
    std::lock_guard<std::mutex> lock(job->mutex);
    if(job->cancelled){WinHttpCloseHandle(request);throw std::runtime_error("Request cancelled");}
    job->request=request;
  }
  try {
    DWORD automatic=WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
    WinHttpSetOption(request,WINHTTP_OPTION_AUTOLOGON_POLICY,&automatic,sizeof(automatic));
    DWORD disabled=WINHTTP_DISABLE_COOKIES;
    checked(WinHttpSetOption(request,WINHTTP_OPTION_DISABLE_FEATURE,&disabled,sizeof(disabled)),"Disable implicit cookies");
    DWORD decompression=WINHTTP_DECOMPRESSION_FLAG_ALL;
    WinHttpSetOption(request,WINHTTP_OPTION_DECOMPRESSION,&decompression,sizeof(decompression));
    // Do not automatically forward bearer credentials through redirects.
    DWORD redirects=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    checked(WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&redirects,sizeof(redirects)),"Disable automatic redirects");
    std::wstring headers;
    for(const auto& entry:input.value("headers",Json::array())) {
      const auto key=entry.at(0).get<std::string>(),value=entry.at(1).get<std::string>();
      if(key.find_first_of("\r\n:")!=std::string::npos||value.find_first_of("\r\n")!=std::string::npos)throw std::runtime_error("Invalid HTTP header");
      headers+=utf16(key+": "+value+"\r\n");
    }
    const auto body=unbase64(input.value("bodyBase64",""));
    if(body.size()>256*1024*1024)throw std::runtime_error("Upload exceeds 256 MB");
    checked(WinHttpSendRequest(request,headers.empty()?WINHTTP_NO_ADDITIONAL_HEADERS:headers.c_str(),headers.empty()?0:DWORD(-1),body.empty()?WINHTTP_NO_REQUEST_DATA:const_cast<unsigned char*>(body.data()),static_cast<DWORD>(body.size()),static_cast<DWORD>(body.size()),0),"Send HTTP request");
    checked(WinHttpReceiveResponse(request,nullptr),"Receive HTTP response");
    DWORD status=0,size=sizeof(status);
    checked(WinHttpQueryHeaders(request,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX),"Read HTTP status");
    const auto raw=utf8(queryText(request,WINHTTP_QUERY_RAW_HEADERS_CRLF));
    Json responseHeaders=Json::array();
    size_t position=raw.find("\r\n");
    while(position!=std::string::npos){const size_t start=position+2;position=raw.find("\r\n",start);if(position==std::string::npos||position==start)break;const auto line=raw.substr(start,position-start);const auto colon=line.find(':');if(colon!=std::string::npos){auto value=line.substr(colon+1);while(!value.empty()&&value.front()==' ')value.erase(0,1);responseHeaders.push_back({line.substr(0,colon),value});}}
    std::vector<unsigned char> output;
    unsigned char buffer[65536];
    for(;;) {
      if(job->cancelled)throw std::runtime_error("Request cancelled");
      DWORD bytes=0;checked(WinHttpReadData(request,buffer,sizeof(buffer),&bytes),"Read HTTP body");if(!bytes)break;
      if(output.size()+bytes>256*1024*1024)throw std::runtime_error("Download exceeds 256 MB");
      output.insert(output.end(),buffer,buffer+bytes);
    }
    {std::lock_guard<std::mutex> lock(job->mutex);if(job->request){WinHttpCloseHandle(job->request);job->request=nullptr;}}
    return Json{{"status",status},{"headers",responseHeaders},{"bodyBase64",base64(output)},{"url",input.at("url")}};
  } catch(...) {std::lock_guard<std::mutex> lock(job->mutex);if(job->request){WinHttpCloseHandle(job->request);job->request=nullptr;}throw;}
}
}
void startHttp(const std::string& message,std::function<void(std::string)> complete) {
  const auto input=Json::parse(message);
  const auto id=input.at("id").get<std::string>();
  if(id.empty()||id.size()>120)throw std::runtime_error("Invalid HTTP request ID");
  std::lock_guard<std::mutex> lock(jobsMutex);
  for(auto it=jobs.begin();it!=jobs.end();) {if(it->second->done){if(it->second->thread.joinable())it->second->thread.join();it=jobs.erase(it);}else ++it;}
  if(jobs.size()>=32||jobs.count(id))throw std::runtime_error("Native network queue is full or request ID repeated");
  auto job=std::make_shared<Job>();jobs[id]=job;
  job->thread=std::thread([job,input,id,complete]{
    Json response{{"type","pixelrunner.native.http"},{"id",id}};
    try {response["result"]=perform(input,job);}catch(const std::exception& error){response["error"]={{"message",error.what()}};}catch(...){response["error"]={{"message","Native network failed"}};}
    try{complete(response.dump());}catch(...){}
    job->done=true;
  });
}
void cancelHttp(const std::string& id) {
  std::lock_guard<std::mutex> lock(jobsMutex);auto found=jobs.find(id);if(found==jobs.end())return;
  auto job=found->second;job->cancelled=true;std::lock_guard<std::mutex> handle(job->mutex);if(job->request){WinHttpCloseHandle(job->request);job->request=nullptr;}
}
void stopHttp() {
  std::map<std::string,std::shared_ptr<Job>> active;
  {std::lock_guard<std::mutex> lock(jobsMutex);active.swap(jobs);}
  for(auto& [id,job]:active){job->cancelled=true;std::lock_guard<std::mutex> lock(job->mutex);if(job->request){WinHttpCloseHandle(job->request);job->request=nullptr;}}
  for(auto& [id,job]:active)if(job->thread.joinable())job->thread.join();
}
}
