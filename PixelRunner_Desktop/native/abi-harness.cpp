#include "uxp-abi.h"
#include "codec.h"
#include <windows.h>
#include <map>
#include <string>
#include <vector>
#include <memory>
#include <cstring>
#include <cstdio>
#include <json.hpp>

using namespace pixelrunner;
namespace {
struct MockValue {std::string text;Callback callback=nullptr;bool boolean=false;};
std::vector<std::unique_ptr<MockValue>> values;
std::map<std::string,Value> properties;
std::string nativeError;
Value make(std::string text="",Callback callback=nullptr,bool boolean=false){auto value=std::make_unique<MockValue>();value->text=std::move(text);value->callback=callback;value->boolean=boolean;auto pointer=value.get();values.push_back(std::move(value));return pointer;}
MockValue& cast(Value value){if(!value)throw std::runtime_error("Null mock value");return *reinterpret_cast<MockValue*>(value);}
Status callbackInfo(Env,CallbackInfo info,size_t* argc,Value* argv,Value*,void**){if(info&&*argc){argv[0]=info;*argc=1;}else *argc=0;return 0;}
Status throwError(Env,const char*,const char* message){nativeError=message;return 0;}
Status createFunction(Env,const char*,size_t,Callback callback,void*,Value* result){*result=make("",callback);return 0;}
Status setNamed(Env,Value,const char* name,Value value){properties[name]=value;return 0;}
Status undefined(Env,Value* result){*result=make();return 0;}
Status mockBoolean(Env,bool value,Value* result){*result=make("",nullptr,value);return 0;}
Status createString(Env,const char* text,size_t length,Value* result){*result=make(std::string(text,length));return 0;}
Status getString(Env,Value input,char* output,size_t size,size_t* written){const auto& text=cast(input).text;if(!output){*written=text.size();return 0;}const auto count=std::min(text.size(),size?size-1:0);std::memcpy(output,text.data(),count);if(size)output[count]=0;*written=count;return 0;}
Value invoke(const char* name,Value argument=nullptr){nativeError.clear();const auto function=properties.find(name);if(function==properties.end())throw std::runtime_error("Missing export");auto value=cast(function->second).callback(nullptr,argument);if(!nativeError.empty())throw std::runtime_error(nativeError);return value;}
}
int main(){
  std::fprintf(stderr,"ABI test: load module\n");
  int argc=0;auto argv=CommandLineToArgvW(GetCommandLineW(),&argc);
  if(argc<2)return 1;
  const std::string panelUrl=argc>2?utf8(argv[2]):"";
  HMODULE module=LoadLibraryW(argv[1]);LocalFree(argv);if(!module){std::fprintf(stderr,"Unable to load addon: %lu\n",GetLastError());return 1;}
  try{
    std::fprintf(stderr,"ABI test: resolve entrypoints\n");
    using Initialize=Value(__stdcall*)(Env,Value,AddonApiPrefix&&);using Terminate=void(__stdcall*)(Env);
    auto initialize=reinterpret_cast<Initialize>(GetProcAddress(module,"uxp_addon_init"));auto terminate=reinterpret_cast<Terminate>(GetProcAddress(module,"uxp_addon_terminate"));
    if(!initialize||!terminate)throw std::runtime_error("Addon entrypoints missing");
    AddonApiPrefix api{};api.getCallbackInfo=callbackInfo;api.throwError=throwError;api.createFunction=createFunction;api.setNamedProperty=setNamed;api.getUndefined=undefined;api.getBoolean=mockBoolean;api.createUtf8=createString;api.getUtf8=getString;
    std::fprintf(stderr,"ABI test: register callbacks\n");
    const auto exports=make();
    if(initialize(nullptr,exports,std::move(api))!=exports||!properties.count("startHelperHttp"))throw std::runtime_error("Addon registration mismatch");
    if(!panelUrl.empty()){
      using Json=nlohmann::json;
      if(properties.size()!=4||!properties.count("takeHttpMessages")||properties.count("launchPluginSelfUpdate"))throw std::runtime_error("Panel addon registration mismatch");
      if(cast(invoke("takeHttpMessages")).text!="[]")throw std::runtime_error("Panel HTTP queue was not empty");
      const Json request{{"id","panel-helper-test"},{"url",panelUrl},{"method","POST"},
        {"headers",Json::array({{"Authorization","Bearer native-test"}})},
        {"bodyBase64","AAGA/w=="},{"timeoutMs",5000}};
      invoke("startHelperHttp",make(request.dump()));
      const auto deadline=GetTickCount64()+8000;
      while(GetTickCount64()<deadline){
        const auto messages=Json::parse(cast(invoke("takeHttpMessages")).text);
        if(!messages.empty()){
          const auto& message=messages.at(0);
          if(message.value("id","")!="panel-helper-test"||!message.contains("result")||message.at("result").value("status",0)!=200)
            throw std::runtime_error("Panel helper HTTP request failed");
          terminate(nullptr);FreeLibrary(module);std::printf("Panel-only addon ABI, private pipe and HTTP response passed\n");return 0;
        }
        Sleep(25);
      }
      terminate(nullptr);
      throw std::runtime_error("Panel addon HTTP timed out");
    }
    if(properties.size()!=15||!properties.count("launchUpdateInstaller"))throw std::runtime_error("Desktop addon registration mismatch");
    std::fprintf(stderr,"ABI test: inspect initial state\n");
    if(cast(invoke("takeWindowMessages")).text!="[]")throw std::runtime_error("Message queue was not empty");
    if(cast(invoke("getWindowStatus")).text.find("\"open\":false")==std::string::npos)throw std::runtime_error("Initial window state mismatch");
    std::fprintf(stderr,"ABI test: reject invalid input\n");
    bool rejected=false;try{invoke("showWindow",make("Z:\\不存在\\manifest-missing"));}catch(...){rejected=true;}if(!rejected)throw std::runtime_error("Invalid plugin root accepted");
    for(const char* badUpdate:{"","Z:\\不存在\\missing.zip","{\"zipPath\":\"Z:\\\\不存在\\\\missing.zip\",\"expectedSha256\":\"not-a-sha\"}"}){
      bool updateRejected=false;try{invoke("launchUpdateInstaller",make(badUpdate));}catch(...){updateRejected=true;}
      if(!updateRejected)throw std::runtime_error("Invalid update archive accepted");
    }
    std::fprintf(stderr,"ABI test: terminate\n");
    invoke("closeWindow");terminate(nullptr);FreeLibrary(module);std::printf("native addon ABI passed\n");return 0;
  }catch(const std::exception& error){std::fprintf(stderr,"%s\n",error.what());FreeLibrary(module);return 1;}
}
