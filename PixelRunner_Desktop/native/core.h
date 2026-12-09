#pragma once
#include <string>

namespace pixelrunner {
bool showWindow(const std::wstring& pluginRoot);
bool closeWindow();
bool openLocalFolder(const std::wstring& folderPath);
bool launchUpdateInstaller(const std::wstring& zipPath);
bool postWindowMessage(const std::string& message);
std::string takeWindowMessages();
std::string getWindowStatus();
void queueHostMessage(std::string message);
void stopRuntime();
#ifdef PIXELRUNNER_NATIVE_TEST
void captureWindowPreview(const std::wstring& filename);
#endif
}
