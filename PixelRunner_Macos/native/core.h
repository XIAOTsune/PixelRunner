#pragma once
#include <string>
namespace pixelrunner {
bool showWindow(const std::string& pluginRoot);
bool closeWindow();
bool openLocalFolder(const std::string& folderPath);
bool launchUpdateInstaller(const std::string& zipPath);
bool postWindowMessage(const std::string& message);
std::string takeWindowMessages();
std::string getWindowStatus();
void queueHostMessage(std::string message);
void stopRuntime();
}
