#pragma once
#include <windows.h>
#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string>

namespace pixelrunner {
// 256 MiB of HTTP body after base64, plus JSON and headers.
constexpr uint32_t maximumHttpFrame = 352 * 1024 * 1024;
inline constexpr wchar_t networkHelperFilename[] = L"PixelRunnerNetworkHelper.exe";

inline void transferPipe(HANDLE pipe, void* data, uint32_t size, bool writing) {
  auto bytes = static_cast<char*>(data);
  while (size) {
    const DWORD chunk = std::min<uint32_t>(size, 64 * 1024);
    DWORD transferred = 0;
    const BOOL ok = writing ? WriteFile(pipe, bytes, chunk, &transferred, nullptr)
                            : ReadFile(pipe, bytes, chunk, &transferred, nullptr);
    if (!ok || !transferred) throw std::runtime_error("Network helper IPC was interrupted");
    size -= transferred;
    bytes += transferred;
  }
}

inline void writeHttpFrame(HANDLE pipe, const std::string& data) {
  if (data.empty() || data.size() > maximumHttpFrame) throw std::runtime_error("Invalid network helper frame length");
  auto size = static_cast<uint32_t>(data.size());
  transferPipe(pipe, &size, sizeof(size), true);
  // WriteFile does not change the input buffer.
  transferPipe(pipe, const_cast<char*>(data.data()), size, true);
}

inline std::string readHttpFrame(HANDLE pipe) {
  uint32_t size = 0;
  transferPipe(pipe, &size, sizeof(size), false);
  if (!size || size > maximumHttpFrame) throw std::runtime_error("Invalid network helper frame length");
  std::string data(size, '\0');
  transferPipe(pipe, data.data(), size, false);
  return data;
}
}
