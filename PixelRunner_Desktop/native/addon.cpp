#include "uxp-abi.h"
#include "core.h"
#include "network.h"
#include "websocket.h"
#include "user-data.h"
#include "legacy-storage.h"
#include <windows.h>
#include <string>
#include <vector>
#include <stdexcept>
#include <cstring>

namespace pixelrunner {
static AddonApiPrefix api{};
static void check(Status status) { if (status != 0) throw std::runtime_error("UXP native API failed"); }
static std::string argument(Env env, CallbackInfo info) {
  Value value = nullptr;
  size_t argc = 1;
  check(api.getCallbackInfo(env, info, &argc, &value, nullptr, nullptr));
  if (argc != 1 || !value) throw std::runtime_error("Expected one string argument");
  size_t length = 0;
  check(api.getUtf8(env, value, nullptr, 0, &length));
  if (length > 256 * 1024 * 1024) throw std::runtime_error("Native message exceeds 256 MB");
  std::vector<char> buffer(length + 1);
  size_t written = 0;
  check(api.getUtf8(env, value, buffer.data(), buffer.size(), &written));
  if (written != length) throw std::runtime_error("Native string was truncated");
  return std::string(buffer.data(), written);
}
static Value text(Env env, const std::string& value) {
  Value output = nullptr;
  check(api.createUtf8(env, value.data(), value.size(), &output));
  return output;
}
static Value boolean(Env env, bool value) { Value result=nullptr; check(api.getBoolean(env, value, &result)); return result; }
static std::wstring wide(const std::string& value) {
  int length=MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
  if (!length && !value.empty()) throw std::runtime_error("Invalid UTF-8 path");
  std::wstring result(length, L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), length);
  return result;
}
template <Value (*Function)(Env, CallbackInfo)> static Value safe(Env env, CallbackInfo info) {
  try { return Function(env, info); }
  catch(const std::exception& error) { api.throwError(env, "PIXELRUNNER_NATIVE", error.what()); return nullptr; }
  catch(...) { api.throwError(env, "PIXELRUNNER_NATIVE", "Unexpected native exception"); return nullptr; }
}
static Value show(Env env, CallbackInfo info) { return boolean(env, showWindow(wide(argument(env, info)))); }
static Value close(Env env, CallbackInfo) { return boolean(env, closeWindow()); }
static Value folderOpen(Env env, CallbackInfo info) { return boolean(env, openLocalFolder(wide(argument(env, info)))); }
static Value updateInstall(Env env, CallbackInfo info) { return boolean(env, launchUpdateInstaller(wide(argument(env, info)))); }
static Value post(Env env, CallbackInfo info) { return boolean(env, postWindowMessage(argument(env, info))); }
static Value take(Env env, CallbackInfo) { return text(env, takeWindowMessages()); }
static Value status(Env env, CallbackInfo) { return text(env, getWindowStatus()); }
static void replyToHttp(std::string message) {
  extern void queueHostMessage(std::string);
  queueHostMessage(std::move(message));
}
static Value http(Env env, CallbackInfo info) { startHttp(argument(env,info), replyToHttp); return boolean(env,true); }
static Value helperHttp(Env env, CallbackInfo info) { startHttp(argument(env,info), replyToHttp, true); return boolean(env,true); }
static Value cancel(Env env, CallbackInfo info) { cancelHttp(argument(env,info)); return boolean(env,true); }
static Value socketOpen(Env env, CallbackInfo info){openSocket(argument(env,info));return boolean(env,true);}
static Value socketClose(Env env, CallbackInfo info){closeSocket(argument(env,info));return boolean(env,true);}
static Value dataRead(Env env, CallbackInfo){return text(env,readUserData());}
static Value dataWrite(Env env, CallbackInfo info){writeUserData(argument(env,info));return boolean(env,true);}
static Value originalRead(Env env, CallbackInfo info){return text(env,readPhotoshopData(argument(env,info)));}
}

extern "C" __declspec(dllexport) pixelrunner::Value __stdcall uxp_addon_init(
    pixelrunner::Env env, pixelrunner::Value exports, pixelrunner::AddonApiPrefix&& table) {
  using namespace pixelrunner;
  api = table;
  try {
    struct Binding { const char* name; Callback callback; };
    const Binding methods[]={{"showWindow",safe<show>},{"closeWindow",safe<close>},{"openFolder",safe<folderOpen>},{"launchUpdateInstaller",safe<updateInstall>},{"postWindowMessage",safe<post>},{"takeWindowMessages",safe<take>},{"getWindowStatus",safe<status>},{"startHttp",safe<http>},{"startHelperHttp",safe<helperHttp>},{"cancelHttp",safe<cancel>},{"openSocket",safe<socketOpen>},{"closeSocket",safe<socketClose>},{"readUserData",safe<dataRead>},{"writeUserData",safe<dataWrite>},{"readPhotoshopData",safe<originalRead>}};
    for(const auto& method:methods) {
      Value function=nullptr;
      check(api.createFunction(env, method.name, std::strlen(method.name), method.callback, nullptr, &function));
      check(api.setNamedProperty(env, exports, method.name, function));
    }
    return exports;
  } catch(...) { api.throwError(env,"PIXELRUNNER_INIT","Unable to initialize PixelRunner addon"); return nullptr; }
}
extern "C" __declspec(dllexport) void __stdcall uxp_addon_terminate(pixelrunner::Env) {
  try { pixelrunner::stopRuntime(); } catch(...) {}
}
