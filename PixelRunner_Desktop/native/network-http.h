#pragma once
#include <windows.h>
#include <winhttp.h>
#include <json.hpp>
#include <atomic>
#include <mutex>

namespace pixelrunner {
struct HttpRequest {
  std::atomic<bool> cancelled{false};
  std::atomic<bool> sending{false};
  std::mutex mutex;
  HINTERNET handle = nullptr;
};

// Both processes use the same WinHTTP implementation, proxy and TLS behavior.
void runHttpRequest(const nlohmann::json& input, HttpRequest& request, nlohmann::json& response);
}
