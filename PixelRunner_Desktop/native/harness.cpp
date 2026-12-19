#include "core.h"
#include "network.h"
#include "websocket.h"
#include "codec.h"
#include "uxp-abi.h"
#include "user-data.h"
#include "legacy-storage.h"
#include <json.hpp>
#include <cstdio>
#include <thread>
#include <filesystem>
#include <shellapi.h>
#include <map>
#include <iostream>
#include <condition_variable>

using namespace pixelrunner;
int main(){
  int argc=0;
  wchar_t** argv=CommandLineToArgvW(GetCommandLineW(),&argc);
  struct Arguments { wchar_t** value; ~Arguments(){LocalFree(value);} } arguments{argv};
  try {
    if(argc<2)throw std::runtime_error("Expected test mode");
    const std::string mode=utf8(argv[1]);
    if(mode=="data-read"||mode=="data-write"||mode=="legacy-read"){
      if(argc<3)throw std::runtime_error("Expected isolated data directory");
      SetEnvironmentVariableW(mode=="legacy-read"?L"PIXELRUNNER_LEGACY_TEST_ROOT":L"PIXELRUNNER_TEST_DATA_ROOT",argv[2]);
      if(mode=="data-write"){std::string line;std::getline(std::cin,line);writeUserData(line);std::printf("true\n");}
      else if(mode=="data-read")std::printf("%s\n",readUserData().c_str());
      else std::printf("%s\n",readPhotoshopData("{\"majorVersion\":26}").c_str());return 0;
    }
    if(mode=="codec") {
      for(size_t length: {0,1,2,3,4,1000,65536}){std::vector<unsigned char> bytes(length);for(size_t i=0;i<length;i++)bytes[i]=i%256;if(unbase64(base64(bytes))!=bytes)throw std::runtime_error("Base64 round-trip failed");}
      if(utf8(utf16("像素起子 🎨"))!="像素起子 🎨")throw std::runtime_error("UTF round-trip failed");
      std::printf("codec passed\n");return 0;
    }
    if(mode=="http"||mode=="http-json"||mode=="http-helper-json"||mode=="http-helper-cancel") {
      if(argc<3)throw std::runtime_error("Expected HTTP URL");
      nlohmann::json input{{"id","test-http"},{"url",utf8(argv[2])},{"method","POST"},{"headers",nlohmann::json::array({{"Content-Type","application/octet-stream"},{"Authorization","Bearer native-test"}})},{"bodyBase64",base64(std::vector<unsigned char>{0,1,128,255})},{"timeoutMs",10000}};
      if(mode!="http"){std::string line;std::getline(std::cin,line);input=nlohmann::json::parse(line);}
      const bool useHelper = mode.rfind("http-helper",0)==0;
      std::mutex completedMutex;std::condition_variable completedSignal;bool completed=false;
      startHttp(input.dump(),[&](std::string result){std::printf("%s\n",result.c_str());std::fflush(stdout);{std::lock_guard<std::mutex> lock(completedMutex);completed=true;}completedSignal.notify_one();},useHelper);
      if(mode=="http-helper-cancel"){
        std::this_thread::sleep_for(std::chrono::seconds(1));
        cancelHttp(input.at("id").get<std::string>());
      }
      {std::unique_lock<std::mutex> lock(completedMutex);if(!completedSignal.wait_for(lock,std::chrono::seconds(20),[&]{return completed;}))throw std::runtime_error("Native HTTP timed out");}
      stopHttp();return 0;
    }
    if(mode=="websocket"||mode=="websocket-cancel"||mode=="websocket-stop") {
      if(argc<3)throw std::runtime_error("Expected WebSocket URL");
      openSocket(nlohmann::json{{"id","test-socket"},{"url",utf8(argv[2])}}.dump());
      const auto deadline=GetTickCount64()+10000;
      while(GetTickCount64()<deadline){
        const auto messages=nlohmann::json::parse(takeWindowMessages());
        for(const auto& item:messages){
          const auto message=nlohmann::json::parse(item.get<std::string>());
          std::printf("%s\n",message.dump().c_str());std::fflush(stdout);
          if(message.value("event","")=="message"){
            if(mode=="websocket-cancel")closeSocket("test-socket");
            if(mode=="websocket-stop")stopSockets();
          }
          if(message.value("event","")=="close"){stopRuntime();return 0;}
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
      }
      throw std::runtime_error("Native WebSocket test timed out");
    }
    if(mode=="window"||mode=="workspace"||mode=="preview") {
      if(argc<3)throw std::runtime_error("Expected plugin directory");
      showWindow(argv[2]);
      if(!nlohmann::json::parse(getWindowStatus())["topmost"].get<bool>())throw std::runtime_error("Window must default to topmost");
      if(!nlohmann::json::parse(getWindowStatus())["frameless"].get<bool>())throw std::runtime_error("Window must use compact custom chrome");
      std::map<std::string,nlohmann::json> storage;
      bool restarted=false,previewReady=false;
      if(mode=="preview"){
        HWND own=nullptr;EnumWindows([](HWND window,LPARAM argument)->BOOL{DWORD process=0;GetWindowThreadProcessId(window,&process);if(process==GetCurrentProcessId()){*reinterpret_cast<HWND*>(argument)=window;return FALSE;}return TRUE;},reinterpret_cast<LPARAM>(&own));
        if(own)SetWindowPos(own,nullptr,80,80,480,920,SWP_NOZORDER|SWP_NOACTIVATE);
      }
      auto deadline=GetTickCount64()+20000;
      while(GetTickCount64()<deadline){
        const auto state=nlohmann::json::parse(getWindowStatus());if(!state["error"].get<std::string>().empty())throw std::runtime_error(state["error"].get<std::string>());
        const auto messages=nlohmann::json::parse(takeWindowMessages());for(const auto& item:messages){
          auto request=nlohmann::json::parse(item.get<std::string>());
          if(request.value("type","")=="pixelrunner.webview.failed")throw std::runtime_error(request.value("message","WebView init failed"));
            if(mode=="preview"&&request.value("type","")=="pixelrunner.webview.ready"){previewReady=true;if(argc>3)captureWindowPreview(argv[3]);std::printf("preview ready\n");std::fflush(stdout);continue;}
          if(request.value("type","")=="pixelrunner.test.ready"||mode=="workspace"&&request.value("type","")=="pixelrunner.webview.ready"){
            closeWindow();
            if(nlohmann::json::parse(getWindowStatus())["visible"].get<bool>())throw std::runtime_error("Window did not hide");
            showWindow(argv[2]);
            const auto shownDeadline=GetTickCount64()+2000;
            while(GetTickCount64()<shownDeadline&&!nlohmann::json::parse(getWindowStatus())["visible"].get<bool>())std::this_thread::sleep_for(std::chrono::milliseconds(10));
            if(!nlohmann::json::parse(getWindowStatus())["visible"].get<bool>())throw std::runtime_error("Window did not reopen");
            stopRuntime();
            const auto stopped=nlohmann::json::parse(getWindowStatus());
            if(stopped["open"].get<bool>()||stopped["running"].get<bool>())throw std::runtime_error("Native UI thread did not stop");
            if(mode=="window"&&!restarted){restarted=true;showWindow(argv[2]);deadline=GetTickCount64()+20000;break;}
            std::printf("%s passed (hide, reopen, shutdown%s)\n",mode.c_str(),restarted?", restart":"");return 0;
          }
          if(request.contains("id")){
            nlohmann::json result={{"runtime","native-test"}};
            const auto method=request.value("method","");const auto args=request.value("args",nlohmann::json::array());
            if(method=="test.error")throw std::runtime_error(args.at(0).get<std::string>());
            if(method=="storage.getItem"){const auto key=args.at(0).get<std::string>();result=storage.count(key)?storage[key]:nlohmann::json(nullptr);}
            else if(method=="storage.getItems"){
              result=nlohmann::json::array();
              for(const auto& name:args.at(0)){
                const auto key=name.get<std::string>();
                result.push_back(storage.count(key)?storage[key]:nlohmann::json(nullptr));
              }
            }
            else if(method=="storage.setItem"){storage[args.at(0).get<std::string>()]=args.at(1);result=true;}
            else if(method=="photoshop.getActiveDocumentInfo")result={{"ok",false},{"hasActiveDocument",false}};
            postWindowMessage(nlohmann::json{{"id",request["id"]},{"result",result},{"error",nullptr}}.dump());
          }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(40));
      }
      if(mode=="preview"&&previewReady){stopRuntime();return 0;}
      throw std::runtime_error("Native WebView2 smoke timed out");
    }
    throw std::runtime_error("Unknown test mode");
  }catch(const std::exception& error){std::fprintf(stderr,"%s\n",error.what());stopRuntime();return 1;}
}
