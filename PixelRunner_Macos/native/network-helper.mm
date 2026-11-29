#import <Foundation/Foundation.h>
#include "network-pipe.h"
#include "network.h"
#include <json.hpp>
#include <unistd.h>
#include <mutex>
#include <condition_variable>
#include <thread>

namespace pixelrunner {
// The helper only runs HTTP. The shared NSURLSession implementation also
// defines the WebSocket delegates used by the addon, with no host queue here.
void queueHostMessage(std::string) {}
}

int main() {
  @autoreleasepool {
    using namespace pixelrunner;
    try {
      const int socket = STDIN_FILENO;
      configureHttpSocket(socket);
      const auto request = readHttpFrame(socket);
      // After the sole request frame, EOF means cancellation or parent exit.
      // Terminate the process so even a stalled DNS lookup cannot delay unload.
      std::thread([socket] {
        char byte;
        while (recv(socket, &byte, 1, 0) < 0 && errno == EINTR) {}
        _exit(1);
      }).detach();

      std::mutex mutex;
      std::condition_variable ready;
      std::string response;
      try {
        startHttp(request, [&](std::string message) {
          std::lock_guard<std::mutex> lock(mutex);
          response = std::move(message);
          ready.notify_one();
        });
      } catch (const std::exception& error) {
        const nlohmann::json reply{{"error",{{"message",error.what()}}}};
        writeHttpFrame(socket, reply.dump());
        _exit(0);
      }
      {
        std::unique_lock<std::mutex> lock(mutex);
        ready.wait(lock, [&] { return !response.empty(); });
      }
      stopHttp();
      writeHttpFrame(socket, response);
      _exit(0);
    } catch (...) {
      _exit(1);
    }
  }
}
