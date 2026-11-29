#pragma once
#include <sys/socket.h>
#include <cerrno>
#include <cstdint>
#include <stdexcept>
#include <string>

namespace pixelrunner {
inline constexpr char networkHelperName[] = "PixelRunnerNetworkHelper";
constexpr uint32_t maximumHttpFrame = 352 * 1024 * 1024;

inline void configureHttpSocket(int fd) {
  const int enabled = 1;
  if (setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled)) != 0) {
    throw std::runtime_error("Unable to configure network helper IPC");
  }
}

inline void transferHttpFrame(int fd, void* data, uint32_t size, bool writing) {
  auto bytes = static_cast<char*>(data);
  while (size) {
    const ssize_t count = writing ? send(fd, bytes, size, 0) : recv(fd, bytes, size, 0);
    if (count < 0 && errno == EINTR) continue;
    if (count <= 0) throw std::runtime_error("Network helper IPC was interrupted");
    size -= static_cast<uint32_t>(count);
    bytes += count;
  }
}

inline void writeHttpFrame(int fd, const std::string& data) {
  if (data.empty() || data.size() > maximumHttpFrame) throw std::runtime_error("Invalid network helper frame length");
  auto size = static_cast<uint32_t>(data.size());
  transferHttpFrame(fd, &size, sizeof(size), true);
  transferHttpFrame(fd, const_cast<char*>(data.data()), size, true);
}

inline std::string readHttpFrame(int fd) {
  uint32_t size = 0;
  transferHttpFrame(fd, &size, sizeof(size), false);
  if (!size || size > maximumHttpFrame) throw std::runtime_error("Invalid network helper frame length");
  std::string data(size, '\0');
  transferHttpFrame(fd, data.data(), size, false);
  return data;
}
}
