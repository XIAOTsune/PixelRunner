#include "uxp-abi.h"
#include "core.h"
#include "network.h"
#include "network-helper.h"
#include "websocket.h"
#include "user-data.h"
#include "legacy-storage.h"
#include <vector>
#include <cstring>
#include <stdexcept>

namespace pixelrunner {
static AddonApiPrefix api{};
static void check(Status status){if(status)throw std::runtime_error("UXP native API failed");}
static std::string argument(Env env,CallbackInfo info){
  Value input=nullptr;size_t count=1;check(api.getCallbackInfo(env,info,&count,&input,nullptr,nullptr));
  if(count!=1||!input)throw std::runtime_error("Expected one string argument");
  size_t length=0,written=0;check(api.getUtf8(env,input,nullptr,0,&length));if(length>256*1024*1024)throw std::runtime_error("Native message exceeds 256 MB");
  std::vector<char> bytes(length+1);check(api.getUtf8(env,input,bytes.data(),bytes.size(),&written));if(written!=length)throw std::runtime_error("Native string was truncated");return std::string(bytes.data(),written);
}
static Value boolean(Env env,bool value){Value result=nullptr;check(api.getBoolean(env,value,&result));return result;}
static Value text(Env env,const std::string& value){Value result=nullptr;check(api.createUtf8(env,value.data(),value.size(),&result));return result;}
template<Value(*Function)(Env,CallbackInfo)>static Value safe(Env env,CallbackInfo info){try{return Function(env,info);}catch(const std::exception& error){api.throwError(env,"PIXELRUNNER_NATIVE",error.what());}catch(...){api.throwError(env,"PIXELRUNNER_NATIVE","Unexpected macOS native exception");}return nullptr;}
static Value show(Env env,CallbackInfo info){return boolean(env,showWindow(argument(env,info)));}
static Value close(Env env,CallbackInfo){return boolean(env,closeWindow());}
static Value folderOpen(Env env,CallbackInfo info){return boolean(env,openLocalFolder(argument(env,info)));}
static Value updateInstall(Env env,CallbackInfo info){return boolean(env,launchUpdateInstaller(argument(env,info)));}
static Value post(Env env,CallbackInfo info){return boolean(env,postWindowMessage(argument(env,info)));}
static Value take(Env env,CallbackInfo){return text(env,takeWindowMessages());}
static Value status(Env env,CallbackInfo){return text(env,getWindowStatus());}
static Value http(Env env,CallbackInfo info){startHttp(argument(env,info),[](std::string message){queueHostMessage(std::move(message));});return boolean(env,true);}
static Value helperHttp(Env env,CallbackInfo info){startHelperHttp(argument(env,info),[](std::string message){queueHostMessage(std::move(message));});return boolean(env,true);}
static Value cancel(Env env,CallbackInfo info){const auto id=argument(env,info);cancelHttp(id);cancelHelperHttp(id);return boolean(env,true);}
static Value socketOpen(Env env,CallbackInfo info){openHelperSocket(argument(env,info));return boolean(env,true);}
static Value socketClose(Env env,CallbackInfo info){closeHelperSocket(argument(env,info));return boolean(env,true);}
static Value dataRead(Env env,CallbackInfo){return text(env,readUserData());}
static Value dataWrite(Env env,CallbackInfo info){writeUserData(argument(env,info));return boolean(env,true);}
static Value originalRead(Env env,CallbackInfo info){return text(env,readPhotoshopData(argument(env,info)));}
}
extern "C" __attribute__((visibility("default"))) pixelrunner::Value uxp_addon_init(pixelrunner::Env env,pixelrunner::Value exports,pixelrunner::AddonApiPrefix&& table){
  using namespace pixelrunner;api=table;
  try{struct Binding{const char* name;Callback callback;};const Binding methods[]={
    {"showWindow",safe<show>},{"closeWindow",safe<close>},{"openFolder",safe<folderOpen>},{"launchUpdateInstaller",safe<updateInstall>},{"postWindowMessage",safe<post>},{"takeWindowMessages",safe<take>},{"getWindowStatus",safe<status>},{"startHttp",safe<http>},{"startHelperHttp",safe<helperHttp>},{"cancelHttp",safe<cancel>},{"openSocket",safe<socketOpen>},{"closeSocket",safe<socketClose>},{"readUserData",safe<dataRead>},{"writeUserData",safe<dataWrite>},{"readPhotoshopData",safe<originalRead>}};
    for(const auto& binding:methods){Value function=nullptr;check(api.createFunction(env,binding.name,std::strlen(binding.name),binding.callback,nullptr,&function));check(api.setNamedProperty(env,exports,binding.name,function));}return exports;
  }catch(...){api.throwError(env,"PIXELRUNNER_INIT","Unable to initialize PixelRunner macOS addon");return nullptr;}
}
extern "C" __attribute__((visibility("default"))) void uxp_addon_terminate(pixelrunner::Env){try{pixelrunner::stopRuntime();}catch(...){}}
