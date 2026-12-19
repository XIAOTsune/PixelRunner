#include "websocket.h"
#include "core.h"
#include "network-pipe.h"
#include <windows.h>
#include <json.hpp>
#include <atomic>
#include <map>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace pixelrunner {
using Json = nlohmann::json;
namespace {
struct Socket {
  std::atomic<bool> closed{false};
  std::atomic<bool> done{false};
  std::mutex mutex;
  HANDLE helperJob = nullptr;
  HANDLE writePipe = nullptr;
  std::thread thread;
};

std::mutex socketsMutex;
std::map<std::string, std::shared_ptr<Socket>> sockets;

class Handle {
public:
  HANDLE value = nullptr;
  Handle() = default;
  explicit Handle(HANDLE handle) : value(handle) {}
  ~Handle() { reset(); }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  void reset() {
    if (value) CloseHandle(value);
    value = nullptr;
  }
};

void require(BOOL ok, const char* operation) {
  if (!ok) throw std::runtime_error(std::string(operation) + " (Windows " + std::to_string(GetLastError()) + ")");
}

std::wstring helperPath() {
  static int moduleAnchor;
  HMODULE module = nullptr;
  require(GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    reinterpret_cast<LPCWSTR>(&moduleAnchor), &module), "Locate network addon");
  std::wstring path(32768, L'\0');
  const DWORD length = GetModuleFileNameW(module, path.data(), static_cast<DWORD>(path.size()));
  if (!length || length >= path.size()) throw std::runtime_error("Locate network helper");
  path.resize(length);
  return path.substr(0, path.find_last_of(L"\\/") + 1) + networkHelperFilename;
}

class InheritedHandles {
public:
  explicit InheritedHandles(HANDLE (&handles)[3]) {
    SIZE_T bytes = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
    buffer.resize(bytes);
    list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(buffer.data());
    require(InitializeProcThreadAttributeList(list, 1, 0, &bytes), "Create helper handle list");
    if (!UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
        handles, sizeof(handles), nullptr, nullptr)) {
      const DWORD code = GetLastError();
      DeleteProcThreadAttributeList(list);
      SetLastError(code);
      require(FALSE, "Restrict inherited helper handles");
    }
  }
  ~InheritedHandles() { DeleteProcThreadAttributeList(list); }
  LPPROC_THREAD_ATTRIBUTE_LIST list;
private:
  std::vector<unsigned char> buffer;
};

void emit(const std::string& id, const char* event) {
  Json message{{"type", "pixelrunner.native.socket"}, {"id", id}, {"event", event}};
  queueHostMessage(message.dump());
}

void runHelperSocket(const Json& request, const std::shared_ptr<Socket>& socket) {
  const auto id = request.at("id").get<std::string>();
  bool sawClose = false;
  bool sawError = false;
  try {
    const auto executable = helperPath();
    Handle childInput, childOutput, writeInput, readOutput;
    SECURITY_ATTRIBUTES inheritable{sizeof(inheritable), nullptr, TRUE};
    require(CreatePipe(&childInput.value, &writeInput.value, &inheritable, 0), "Create helper socket request pipe");
    require(CreatePipe(&readOutput.value, &childOutput.value, &inheritable, 0), "Create helper socket response pipe");
    require(SetHandleInformation(writeInput.value, HANDLE_FLAG_INHERIT, 0), "Protect helper socket request pipe");
    require(SetHandleInformation(readOutput.value, HANDLE_FLAG_INHERIT, 0), "Protect helper socket response pipe");
    HANDLE sink = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                              &inheritable, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    require(sink != INVALID_HANDLE_VALUE, "Open helper diagnostic sink");
    Handle childError(sink);
    HANDLE publicToChild[] = {childInput.value, childOutput.value, childError.value};
    InheritedHandles inherit(publicToChild);
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = childInput.value;
    startup.StartupInfo.hStdOutput = childOutput.value;
    startup.StartupInfo.hStdError = childError.value;
    startup.lpAttributeList = inherit.list;

    Handle lifetime(CreateJobObjectW(nullptr, nullptr));
    require(lifetime.value != nullptr, "Create helper socket lifetime job");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    require(SetInformationJobObject(lifetime.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)),
      "Track helper socket lifetime");

    PROCESS_INFORMATION child{};
    {
      std::lock_guard<std::mutex> lock(socket->mutex);
      if (socket->closed) throw std::runtime_error("WebSocket closed");
      require(CreateProcessW(executable.c_str(), nullptr, nullptr, nullptr, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED,
        nullptr, nullptr, &startup.StartupInfo, &child), "Start network helper for WebSocket");
    }
    Handle process(child.hProcess), thread(child.hThread);
    if (!AssignProcessToJobObject(lifetime.value, process.value)) {
      const DWORD code = GetLastError();
      TerminateProcess(process.value, 1);
      SetLastError(code);
      require(FALSE, "Assign helper socket lifetime job");
    }
    {
      std::lock_guard<std::mutex> lock(socket->mutex);
      if (socket->closed) throw std::runtime_error("WebSocket closed");
      require(ResumeThread(thread.value) != DWORD(-1), "Resume network helper for WebSocket");
      socket->helperJob = lifetime.value;
      socket->writePipe = writeInput.value;
    }
    struct Unpublish {
      Socket& socket;
      ~Unpublish() {
        std::lock_guard<std::mutex> lock(socket.mutex);
        socket.helperJob = nullptr;
        socket.writePipe = nullptr;
      }
    } unpublish{*socket};
    childInput.reset();
    childOutput.reset();

    Json payload = request;
    payload["kind"] = "websocket";
    writeHttpFrame(writeInput.value, payload.dump());

    while (!socket->closed) {
      std::string raw;
      try {
        raw = readHttpFrame(readOutput.value);
      } catch (...) {
        break;
      }
      const auto parsed = Json::parse(raw);
      const auto event = parsed.value("event", "");
      if (event == "error") sawError = true;
      if (event == "close") sawClose = true;
      queueHostMessage(raw);
      if (sawClose) break;
    }
  } catch (...) {
    if (!socket->closed && !sawError) {
      sawError = true;
      try { emit(id, "error"); } catch (...) {}
    }
  }
  if (!sawClose) {
    try { emit(id, "close"); } catch (...) {}
  }
  socket->done = true;
}

void terminateSocket(Socket& socket) {
  socket.closed = true;
  std::lock_guard<std::mutex> lock(socket.mutex);
  if (socket.helperJob) {
    TerminateJobObject(socket.helperJob, 0);
    socket.helperJob = nullptr;
  }
}
}

void openSocket(const std::string& text) {
  const auto request = Json::parse(text);
  const auto id = request.at("id").get<std::string>();
  if (id.empty() || id.size() > 120) throw std::runtime_error("Invalid WebSocket ID");
  std::lock_guard<std::mutex> lock(socketsMutex);
  for (auto it = sockets.begin(); it != sockets.end();) {
    if (it->second->done) {
      if (it->second->thread.joinable()) it->second->thread.join();
      it = sockets.erase(it);
    } else {
      ++it;
    }
  }
  if (sockets.size() >= 100 || sockets.count(id)) throw std::runtime_error("WebSocket queue is full or ID repeated");
  auto socket = std::make_shared<Socket>();
  sockets[id] = socket;
  socket->thread = std::thread([request, socket] { runHelperSocket(request, socket); });
}

void closeSocket(const std::string& id) {
  std::shared_ptr<Socket> socket;
  {
    std::lock_guard<std::mutex> lock(socketsMutex);
    const auto found = sockets.find(id);
    if (found == sockets.end()) return;
    socket = found->second;
  }
  terminateSocket(*socket);
}

void stopSockets() {
  std::map<std::string, std::shared_ptr<Socket>> active;
  {
    std::lock_guard<std::mutex> lock(socketsMutex);
    active.swap(sockets);
  }
  for (auto& [id, socket] : active) terminateSocket(*socket);
  for (auto& [id, socket] : active) {
    if (socket->thread.joinable()) socket->thread.join();
  }
}
}
