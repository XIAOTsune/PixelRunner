#include "uxp-abi.h"
#include "network.h"
#ifdef __APPLE__
#include "network-helper.h"
#include <mach-o/dyld.h>
#include <spawn.h>
#include <sys/stat.h>
#include <unistd.h>
#include <ctime>
extern char **environ;
#else
#include <windows.h>
#include <shellapi.h>
#include <cwctype>
#endif
#include <algorithm>
#include <cctype>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>
#include <json.hpp>

namespace pixelrunner {
namespace {
AddonApiPrefix api{};
std::mutex queueMutex;
std::deque<std::string> messages;
size_t queuedBytes = 0;
constexpr size_t queueLimit = 256 * 1024 * 1024;

void check(Status status) {
  if (status) throw std::runtime_error("UXP native API failed");
}

std::string argument(Env env, CallbackInfo info) {
  Value value = nullptr;
  size_t count = 1, size = 0, written = 0;
  check(api.getCallbackInfo(env, info, &count, &value, nullptr, nullptr));
  if (count != 1 || !value) throw std::runtime_error("Expected one string argument");
  check(api.getUtf8(env, value, nullptr, 0, &size));
  if (size > queueLimit) throw std::runtime_error("Native message exceeds 256 MB");
  std::vector<char> buffer(size + 1);
  check(api.getUtf8(env, value, buffer.data(), buffer.size(), &written));
  if (written != size) throw std::runtime_error("Native string was truncated");
  return std::string(buffer.data(), written);
}

Value acknowledged(Env env) {
  Value result = nullptr;
  check(api.getBoolean(env, true, &result));
  return result;
}
}

// Also satisfies the common macOS HTTP/WebSocket implementation's callback.
void queueHostMessage(std::string message) {
  std::lock_guard<std::mutex> lock(queueMutex);
  if (message.size() > queueLimit - queuedBytes) {
    const auto id = nlohmann::json::parse(message).at("id");
    message = nlohmann::json{{"type","pixelrunner.native.http"},{"id",id},
      {"error",{{"message","Native HTTP response queue is full"},{"responseUnknown",true}}}}.dump();
    if (message.size() > queueLimit - queuedBytes) return;
  }
  queuedBytes += message.size();
  messages.push_back(std::move(message));
}

namespace {
template<bool viaHelper>
Value request(Env env, CallbackInfo info) {
  const auto input = argument(env, info);
#ifdef __APPLE__
  if (viaHelper) startHelperHttp(input, queueHostMessage);
  else startHttp(input, queueHostMessage);
#else
  startHttp(input, queueHostMessage, viaHelper);
#endif
  return acknowledged(env);
}

Value cancel(Env env, CallbackInfo info) {
  const auto id = argument(env, info);
  cancelHttp(id);
#ifdef __APPLE__
  cancelHelperHttp(id);
#endif
  return acknowledged(env);
}

Value take(Env env, CallbackInfo) {
  std::deque<std::string> current;
  {
    std::lock_guard<std::mutex> lock(queueMutex);
    current.swap(messages);
    queuedBytes = 0;
  }
  std::string text = "[";
  for (const auto& message : current) {
    if (text.size() > 1) text += ',';
    text += message;
  }
  text += ']';
  Value result = nullptr;
  check(api.createUtf8(env, text.data(), text.size(), &result));
  return result;
}

template<Value (*Operation)(Env, CallbackInfo)>
Value safe(Env env, CallbackInfo info) {
  try { return Operation(env, info); }
  catch (const std::exception& error) { api.throwError(env, "PIXELRUNNER_NATIVE", error.what()); }
  catch (...) { api.throwError(env, "PIXELRUNNER_NATIVE", "Native network failed"); }
  return nullptr;
}
}
}

#ifdef _WIN32
#define PANEL_EXPORT extern "C" __declspec(dllexport)
#define PANEL_CALL __stdcall
#else
#define PANEL_EXPORT extern "C" __attribute__((visibility("default")))
#define PANEL_CALL
#endif

PANEL_EXPORT pixelrunner::Value PANEL_CALL uxp_addon_init(
    pixelrunner::Env env, pixelrunner::Value exports, pixelrunner::AddonApiPrefix&& table) {
  using namespace pixelrunner;
  api = table;
  try {
    const struct { const char* name; Callback callback; } methods[] = {
      {"startHttp",safe<request<false>>}, {"startHelperHttp",safe<request<true>>},
      {"cancelHttp",safe<cancel>}, {"takeHttpMessages",safe<take>}
    };
    for (const auto& method : methods) {
      Value value = nullptr;
      check(api.createFunction(env, method.name, std::strlen(method.name), method.callback, nullptr, &value));
      check(api.setNamedProperty(env, exports, method.name, value));
    }
    return exports;
  } catch (...) {
    api.throwError(env, "PIXELRUNNER_INIT", "Unable to initialize PixelRunner network addon");
    return nullptr;
  }
}

PANEL_EXPORT void PANEL_CALL uxp_addon_terminate(pixelrunner::Env) {
  using namespace pixelrunner;
  try {
#ifdef __APPLE__
    stopHelperHttp();
#endif
    stopHttp();
    std::lock_guard<std::mutex> lock(queueMutex);
    messages.clear();
    queuedBytes = 0;
  } catch (...) {}
}
