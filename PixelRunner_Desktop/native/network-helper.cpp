#include "network-http.h"
#include "network-pipe.h"
#include "websocket-core.h"
#include <atomic>
#include <memory>
#include <mutex>
#include <thread>

int main() {
  using namespace pixelrunner;
  const HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
  const HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
  if (GetFileType(input) != FILE_TYPE_PIPE || GetFileType(output) != FILE_TYPE_PIPE) return 1;

  // One bounded network session (HTTP or WebSocket) per child.
  // The parent owns the Job Object and cancels it if needed.
  try {
    const auto request = nlohmann::json::parse(readHttpFrame(input));
    if (request.value("kind", "") == "websocket") {
      struct SessionState {
        std::atomic<bool> closed{false};
        std::mutex handleMutex;
        HINTERNET activeHandle = nullptr;
      };
      auto state = std::make_shared<SessionState>();
      std::mutex outputMutex;
      std::thread([input, state] {
        char byte = 0;
        DWORD read = 0;
        while (ReadFile(input, &byte, 1, &read, nullptr) && read > 0) {}
        state->closed = true;
        std::lock_guard<std::mutex> lock(state->handleMutex);
        if (state->activeHandle) {
          WinHttpCloseHandle(state->activeHandle);
          state->activeHandle = nullptr;
        }
      }).detach();
      runWebSocketSession(
        request,
        [output, &outputMutex](std::string message) {
          std::lock_guard<std::mutex> lock(outputMutex);
          writeHttpFrame(output, message);
        },
        state->closed,
        state->handleMutex,
        state->activeHandle
      );
      ExitProcess(0);
    }

    nlohmann::json response;
    HttpRequest state;
    runHttpRequest(request, state, response);
    writeHttpFrame(output, response.dump());
    return 0;
  } catch (...) {
    return 1;
  }
}
