#pragma once
#include <windows.h>
#include <winhttp.h>
#include <json.hpp>
#include <atomic>
#include <functional>
#include <mutex>
#include <string>

namespace pixelrunner {
void runWebSocketSession(
  const nlohmann::json& request,
  const std::function<void(std::string)>& emitMessage,
  std::atomic<bool>& closed,
  std::mutex& handleMutex,
  HINTERNET& activeHandle
);
}
