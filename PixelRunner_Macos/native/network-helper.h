#pragma once
#include <functional>
#include <string>

namespace pixelrunner {
void startHelperHttp(const std::string& message, std::function<void(std::string)> complete);
void cancelHelperHttp(const std::string& id);
void stopHelperHttp();
void openHelperSocket(const std::string& message);
void closeHelperSocket(const std::string& id);
void stopHelperSockets();
}
