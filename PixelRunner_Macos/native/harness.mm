#import <Cocoa/Cocoa.h>
#include "core.h"
#include "network.h"
#include "network-helper.h"
#include "websocket.h"
#include "user-data.h"
#include "legacy-storage.h"
#include "codec.h"
#include <json.hpp>
#include <iostream>
#include <thread>
#include <mutex>
#include <atomic>
#include <map>
#include <functional>
#include <chrono>

using namespace pixelrunner;
using Json=nlohmann::json;
static bool pumpUntil(const std::function<bool()>& ready,double timeout){
  const auto end=std::chrono::steady_clock::now()+std::chrono::milliseconds(static_cast<int>(timeout*1000));
  while(std::chrono::steady_clock::now()<end){if(ready())return true;@autoreleasepool{[[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];}}return ready();
}
int main(int argc,char** argv){@autoreleasepool{
  try{
    if(argc<2)throw std::runtime_error("Expected native test mode");const std::string mode=argv[1];
    if(mode=="codec"){
      for(size_t length:{0,1,2,3,4,1000,65536}){std::vector<unsigned char> bytes(length);for(size_t i=0;i<length;i++)bytes[i]=i%256;if(unbase64(base64(bytes))!=bytes)throw std::runtime_error("Base64 mismatch");}
      if(utf8(utf16("像素起子 🎨"))!="像素起子 🎨")throw std::runtime_error("Unicode mismatch");std::cout<<"codec passed\n";return 0;
    }
    if(mode=="data-read"||mode=="data-write"||mode=="legacy-read"){
      if(argc<3)throw std::runtime_error("Expected isolated data directory");setenv(mode=="legacy-read"?"PIXELRUNNER_LEGACY_TEST_ROOT":"PIXELRUNNER_TEST_DATA_ROOT",argv[2],1);
      if(mode=="data-write"){std::string line;std::getline(std::cin,line);writeUserData(line);std::cout<<"true\n";}
      else std::cout<<(mode=="data-read"?readUserData():readPhotoshopData("{\"majorVersion\":26}"))<<"\n";return 0;
    }
    if(mode=="http"||mode=="http-helper"||mode=="http-helper-cancel"){
      std::string line;std::getline(std::cin,line);std::mutex mutex;std::string response;std::atomic<bool> done{false};
      const auto complete=[&](std::string message){{std::lock_guard<std::mutex> lock(mutex);response=std::move(message);}done=true;};
      if(mode=="http")startHttp(line,complete);
      else startHelperHttp(line,complete);
      if(mode=="http-helper-cancel"){
        std::this_thread::sleep_for(std::chrono::seconds(1));
        cancelHelperHttp(Json::parse(line).at("id").get<std::string>());
      }
      if(!pumpUntil([&]{return done.load();},20))throw std::runtime_error("Native HTTP test timed out");
      stopHelperHttp();stopHttp();std::cout<<response<<"\n";return 0;
    }
    if(mode=="websocket"){
      if(argc<3)throw std::runtime_error("Expected WebSocket URL");openSocket(Json{{"id","test-socket"},{"url",argv[2]}}.dump());bool closed=false;
      if(!pumpUntil([&]{for(const auto& message:Json::parse(takeWindowMessages())){const auto event=Json::parse(message.get<std::string>());std::cout<<event.dump()<<"\n";if(event.value("event","")=="close")closed=true;}return closed;},10))throw std::runtime_error("WebSocket test timed out");stopRuntime();return 0;
    }
    if(mode=="window"||mode=="workspace"){
      if(argc<3)throw std::runtime_error("Expected plugin root");[NSApplication sharedApplication];showWindow(argv[2]);std::map<std::string,Json> storage;
      bool ready=false;const auto finish=[&]{
        const auto state=Json::parse(getWindowStatus());if(!state.value("error","").empty())throw std::runtime_error(state["error"].get<std::string>());
        for(const auto& item:Json::parse(takeWindowMessages())){
          const auto request=Json::parse(item.get<std::string>());if(request.value("type","")=="pixelrunner.test.ready"||(mode=="workspace"&&request.value("type","")=="pixelrunner.webview.ready")){ready=true;continue;}
          if(request.value("type","")=="pixelrunner.webview.failed")throw std::runtime_error(request.value("message","WebView init failed"));
          if(!request.contains("id"))continue;const auto method=request.value("method","");const auto args=request.value("args",Json::array());Json result={{"runtime","native-test"}};
          if(method=="storage.getItem"){const auto key=args.at(0).get<std::string>();result=storage.count(key)?storage[key]:Json(nullptr);}
          else if(method=="storage.getItems"){
            result=Json::array();
            for(const auto& name:args.at(0)){
              const auto key=name.get<std::string>();
              result.push_back(storage.count(key)?storage[key]:Json(nullptr));
            }
          }
          else if(method=="storage.setItem"){storage[args.at(0).get<std::string>()]=args.at(1);result=true;}
          else if(method=="photoshop.getActiveDocumentInfo")result={{"ok",false},{"hasActiveDocument",false}};
          else if(method=="test.error")throw std::runtime_error(args.at(0).get<std::string>());
          postWindowMessage(Json{{"id",request["id"]},{"result",result},{"error",nullptr}}.dump());
        }return ready;
      };
      if(!pumpUntil(finish,20))throw std::runtime_error("WKWebView test timed out");
      auto state=Json::parse(getWindowStatus());if(!state["frameless"].get<bool>()||!state["topmost"].get<bool>())throw std::runtime_error("Window chrome state mismatch");
      closeWindow();if(Json::parse(getWindowStatus())["visible"].get<bool>())throw std::runtime_error("Window did not hide");showWindow(argv[2]);if(!Json::parse(getWindowStatus())["visible"].get<bool>())throw std::runtime_error("Window did not reopen");
      stopRuntime();std::cout<<mode<<" passed\n";return 0;
    }
    if(mode=="shutdown-no-deadlock"){
      if(argc<3)throw std::runtime_error("Expected plugin root");
      [NSApplication sharedApplication];
      showWindow(argv[2]);
      bool ready=false;
      const auto waitReady=[&]{
        const auto state=Json::parse(getWindowStatus());
        if(!state.value("error","").empty())throw std::runtime_error(state["error"].get<std::string>());
        for(const auto& item:Json::parse(takeWindowMessages())){
          const auto request=Json::parse(item.get<std::string>());
          if(request.value("type","")=="pixelrunner.test.ready")ready=true;
          if(request.contains("id")){
            postWindowMessage(Json{{"id",request["id"]},{"result",{{"runtime","native-test"}}},{"error",nullptr}}.dump());
          }
        }
        return ready;
      };
      if(!pumpUntil(waitReady,20))throw std::runtime_error("WKWebView shutdown test timed out");
      // Simulate Photoshop's macOS quit sequence: the Cocoa main thread blocks
      // waiting for the UXP plugin runtime thread without pumping NSRunLoop,
      // while the background thread invokes postWindowMessage(), closeWindow(),
      // and stopRuntime() (uxp_addon_terminate).
      std::string workerError;
      std::thread pluginThread([&]{
        try{
          postWindowMessage(Json{{"type","pixelrunner.shutdown.probe"}}.dump());
          closeWindow();
          stopRuntime();
        }catch(const std::exception& error){
          workerError=error.what();
        }catch(...){
          workerError="Unexpected background shutdown error";
        }
      });
      pluginThread.join();
      if(!workerError.empty())throw std::runtime_error(workerError);
      if(Json::parse(getWindowStatus())["open"].get<bool>())throw std::runtime_error("Window state did not clear on background stopRuntime");
      pumpUntil([&]{return false;},0.1);
      // Verify background-thread showWindow also never deadlocks and cleanly
      // starts a new generation after background stopRuntime.
      std::thread reopenThread([&]{
        try{
          showWindow(argv[2]);
        }catch(const std::exception& error){
          workerError=error.what();
        }catch(...){
          workerError="Unexpected background reopen error";
        }
      });
      reopenThread.join();
      if(!workerError.empty())throw std::runtime_error(workerError);
      ready=false;
      if(!pumpUntil(waitReady,20))throw std::runtime_error("WKWebView failed to reopen after background stopRuntime");
      stopRuntime();
      std::cout<<"shutdown-no-deadlock passed\n";
      return 0;
    }
    throw std::runtime_error("Unknown native test mode");
  }catch(const std::exception& error){std::cerr<<error.what()<<"\n";stopRuntime();return 1;}
}}
