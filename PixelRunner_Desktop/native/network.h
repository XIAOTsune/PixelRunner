#pragma once
#include <string>
#include <functional>
namespace pixelrunner {
void startHttp(const std::string& message, std::function<void(std::string)> complete);
void cancelHttp(const std::string& id);
void stopHttp();
}
