#import <Foundation/Foundation.h>
#include "network-pipe.h"
#include "network.h"
#include "websocket.h"
#include <json.hpp>
#include <unistd.h>
#include <mutex>
#include <condition_variable>
#include <thread>

namespace pixelrunner {
namespace {
std::mutex socketChannelMutex;
std::condition_variable socketClosedSignal;
int socketChannelFd = -1;
bool socketClosed = false;
}

void queueHostMessage(std::string message) {
  std::lock_guard<std::mutex> lock(socketChannelMutex);
  if (socketChannelFd < 0) return;
  try {
    writeHttpFrame(socketChannelFd, message);
    const auto parsed = nlohmann::json::parse(message);
    if (parsed.value("event", "") == "close") {
      socketClosed = true;
      socketClosedSignal.notify_one();
    }
  } catch (...) {
    socketClosed = true;
    socketClosedSignal.notify_one();
  }
}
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

      const auto parsed = nlohmann::json::parse(request);
      if (parsed.value("kind", "") == "websocket") {
        {
          std::lock_guard<std::mutex> lock(socketChannelMutex);
          socketChannelFd = socket;
          socketClosed = false;
        }
        try {
          openSocket(request);
        } catch (...) {
          const auto id = parsed.value("id", std::string());
          queueHostMessage(nlohmann::json{{"type", "pixelrunner.native.socket"}, {"id", id}, {"event", "error"}}.dump());
          queueHostMessage(nlohmann::json{{"type", "pixelrunner.native.socket"}, {"id", id}, {"event", "close"}}.dump());
        }
        {
          std::unique_lock<std::mutex> lock(socketChannelMutex);
          socketClosedSignal.wait(lock, [] { return socketClosed; });
        }
        stopSockets();
        _exit(0);
      }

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
