#include "websocket-core.h"
#include "codec.h"
#include <stdexcept>

namespace pixelrunner {
using Json = nlohmann::json;
namespace {
struct Handle {
  HINTERNET value = nullptr;
  ~Handle() {
    if (value) WinHttpCloseHandle(value);
  }
};

void check(BOOL value, const char* operation) {
  if (!value) throw std::runtime_error(std::string(operation) + " failed (Windows " + std::to_string(GetLastError()) + ")");
}

void emit(const std::function<void(std::string)>& emitMessage, const std::string& id, const char* event, const std::string& data = "", bool binary = false) {
  Json message{{"type", "pixelrunner.native.socket"}, {"id", id}, {"event", event}};
  if (event == std::string("message")) {
    message["data"] = data;
    if (binary) message["binary"] = true;
  }
  emitMessage(message.dump());
}
}

void runWebSocketSession(
  const Json& request,
  const std::function<void(std::string)>& emitMessage,
  std::atomic<bool>& closed,
  std::mutex& handleMutex,
  HINTERNET& activeHandle
) {
  const auto id = request.at("id").get<std::string>();
  try {
    const auto original = request.at("url").get<std::string>();
    std::string normalized;
    if (original.rfind("wss://", 0) == 0) normalized = "https://" + original.substr(6);
    else if (original.rfind("ws://", 0) == 0) normalized = "http://" + original.substr(5);
    else throw std::runtime_error("Invalid WebSocket URL");
    const auto url = utf16(normalized);
    URL_COMPONENTS parts{};
    parts.dwStructSize = sizeof(parts);
    parts.dwSchemeLength = parts.dwHostNameLength = parts.dwUrlPathLength = parts.dwExtraInfoLength = parts.dwUserNameLength = parts.dwPasswordLength = DWORD(-1);
    check(WinHttpCrackUrl(url.c_str(), static_cast<DWORD>(url.size()), 0, &parts), "Parse WebSocket URL");
    if (parts.dwUserNameLength || parts.dwPasswordLength) throw std::runtime_error("WebSocket URL credentials are not allowed");
    const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
    std::wstring target(parts.lpszUrlPath, parts.dwUrlPathLength);
    target.append(parts.lpszExtraInfo, parts.dwExtraInfoLength);
    if (target.empty()) target = L"/";
    Handle session{WinHttpOpen(L"PixelRunner-Hybrid/" PIXELRUNNER_VERSION, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0)};
    if (!session.value) throw std::runtime_error("Unable to open native WebSocket session");
    check(WinHttpSetTimeouts(session.value, 8000, 8000, 8000, 8000), "Set WebSocket timeout");
    Handle connection{WinHttpConnect(session.value, host.c_str(), parts.nPort, 0)};
    if (!connection.value) throw std::runtime_error("Unable to connect WebSocket");
    HINTERNET opening = WinHttpOpenRequest(connection.value, L"GET", target.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, parts.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0);
    if (!opening) throw std::runtime_error("Unable to open WebSocket request");
    {
      std::lock_guard<std::mutex> lock(handleMutex);
      if (closed) {
        WinHttpCloseHandle(opening);
        throw std::runtime_error("WebSocket closed");
      }
      activeHandle = opening;
    }
    check(WinHttpSetOption(opening, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0), "Enable WebSocket upgrade");
    DWORD redirects = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    check(WinHttpSetOption(opening, WINHTTP_OPTION_REDIRECT_POLICY, &redirects, sizeof(redirects)), "Restrict WebSocket redirects");
    check(WinHttpSendRequest(opening, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0), "Send WebSocket upgrade");
    check(WinHttpReceiveResponse(opening, nullptr), "Receive WebSocket upgrade");
    HINTERNET upgraded = nullptr;
    {
      std::lock_guard<std::mutex> lock(handleMutex);
      if (closed) throw std::runtime_error("WebSocket closed");
      upgraded = WinHttpWebSocketCompleteUpgrade(opening, 0);
      if (!upgraded) throw std::runtime_error("WebSocket upgrade failed");
      WinHttpCloseHandle(opening);
      activeHandle = upgraded;
    }
    emit(emitMessage, id, "open");
    unsigned char buffer[65536];
    std::string text;
    std::vector<unsigned char> binaryData;
    constexpr size_t maximumTextMessage = 1024 * 1024;
    constexpr size_t maximumBinaryMessage = 32 * 1024 * 1024;
    while (!closed) {
      DWORD count = 0;
      WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
      const DWORD result = WinHttpWebSocketReceive(upgraded, buffer, sizeof(buffer), &count, &type);
      if (result == ERROR_WINHTTP_TIMEOUT) continue;
      if (result != NO_ERROR) throw std::runtime_error("WebSocket receive failed");
      if (type == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) break;
      if (type == WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE || type == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) {
        if (!binaryData.empty()) binaryData.clear();
        if (text.size() + count > maximumTextMessage) throw std::runtime_error("WebSocket text message exceeds 1 MB");
        text.append(reinterpret_cast<char*>(buffer), count);
        if (type == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) {
          emit(emitMessage, id, "message", text, false);
          text.clear();
        }
      } else if (type == WINHTTP_WEB_SOCKET_BINARY_FRAGMENT_BUFFER_TYPE || type == WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE) {
        if (!text.empty()) text.clear();
        if (binaryData.size() + count > maximumBinaryMessage) throw std::runtime_error("WebSocket binary message exceeds 32 MB");
        binaryData.insert(binaryData.end(), buffer, buffer + count);
        if (type == WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE) {
          emit(emitMessage, id, "message", base64(binaryData), true);
          binaryData.clear();
        }
      } else {
        throw std::runtime_error("Unsupported WebSocket buffer type");
      }
    }
  } catch (...) {
    if (!closed) {
      try { emit(emitMessage, id, "error"); } catch (...) {}
    }
  }
  {
    std::lock_guard<std::mutex> lock(handleMutex);
    if (activeHandle) {
      WinHttpCloseHandle(activeHandle);
      activeHandle = nullptr;
    }
  }
  try { emit(emitMessage, id, "close"); } catch (...) {}
}
}
