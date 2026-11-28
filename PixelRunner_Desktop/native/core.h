#pragma once
#include <string>

namespace pixelrunner {
bool showWindow(const std::wstring& pluginRoot);
bool closeWindow();
bool postWindowMessage(const std::string& message);
std::string takeWindowMessages();
std::string getWindowStatus();
void queueHostMessage(std::string message);
void stopRuntime();
}
