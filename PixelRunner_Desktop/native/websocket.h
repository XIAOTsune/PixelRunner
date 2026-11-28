#pragma once
#include <string>
namespace pixelrunner {
void openSocket(const std::string& request);
void closeSocket(const std::string& id);
void stopSockets();
}
