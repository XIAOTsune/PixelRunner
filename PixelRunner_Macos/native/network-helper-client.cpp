#include "network-helper.h"
#include "network-pipe.h"
#include <crt_externs.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
#include <json.hpp>
#include <atomic>
#include <map>
#include <memory>
#include <mutex>
#include <thread>

namespace pixelrunner {
void queueHostMessage(std::string message);
using Json = nlohmann::json;
namespace {
struct Job {
  std::atomic<bool> done{false};
  std::mutex mutex;
  bool cancelled = false;
  int connection = -1;
  std::thread worker;
};

std::mutex jobsMutex;
std::map<std::string, std::shared_ptr<Job>> jobs;
bool stopping = false;

struct Descriptor {
  int fd;
  ~Descriptor() { closeNow(); }
  void closeNow() {
    if (fd >= 0) close(fd);
    fd = -1;
  }
};

void check(int status, const char* operation) {
  if (status != 0) throw std::runtime_error(operation);
}

std::string helperPath() {
  static int moduleAnchor;
  Dl_info module{};
  if (!dladdr(&moduleAnchor, &module) || !module.dli_fname) throw std::runtime_error("Locate network addon");
  const std::string path = module.dli_fname;
  const auto slash = path.find_last_of('/');
  if (slash == std::string::npos) throw std::runtime_error("Locate network helper");
  return path.substr(0, slash + 1) + networkHelperName;
}

void runHelper(const std::string& input, Job& job, Json& response) {
  bool handedOff = false;
  try {
    int pair[2];
    check(socketpair(AF_UNIX, SOCK_STREAM, 0, pair), "Create network helper IPC");
    Descriptor parent{pair[0]}, child{pair[1]};
    check(fcntl(parent.fd, F_SETFD, FD_CLOEXEC), "Protect network helper descriptor");
    // Keep the transferred descriptor away from standard input/output.
    Descriptor inherited{fcntl(child.fd, F_DUPFD_CLOEXEC, 3)};
    if (inherited.fd < 0) throw std::runtime_error("Prepare network helper descriptor");
    child.closeNow();
    configureHttpSocket(parent.fd);

    posix_spawn_file_actions_t actions;
    check(posix_spawn_file_actions_init(&actions), "Prepare network helper channels");
    struct ReleaseActions {
      posix_spawn_file_actions_t& value;
      ~ReleaseActions() { posix_spawn_file_actions_destroy(&value); }
    } releaseActions{actions};
    check(posix_spawn_file_actions_adddup2(&actions, inherited.fd, STDIN_FILENO), "Set network helper channel");
    // Keep stdout and stderr off the framed channel.
    check(posix_spawn_file_actions_addopen(&actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0), "Set helper stdout");
    check(posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0), "Set helper stderr");
    posix_spawnattr_t attributes;
    check(posix_spawnattr_init(&attributes), "Prepare network helper attributes");
    struct ReleaseAttributes {
      posix_spawnattr_t& value;
      ~ReleaseAttributes() { posix_spawnattr_destroy(&value); }
    } releaseAttributes{attributes};
    check(posix_spawnattr_setflags(&attributes, POSIX_SPAWN_CLOEXEC_DEFAULT), "Restrict helper file descriptors");

    auto path = helperPath();
    char* const args[] = {path.data(), nullptr};
    pid_t pid = 0;
    {
      std::lock_guard<std::mutex> lock(job.mutex);
      if (job.cancelled) throw std::runtime_error("Request cancelled");
      check(posix_spawn(&pid, path.c_str(), &actions, &attributes, args, *_NSGetEnviron()), "Start network helper");
      job.connection = parent.fd;
    }
    inherited.closeNow();
    struct ReapChild {
      Job& job;
      Descriptor& socket;
      pid_t pid;
      ~ReapChild() {
        {
          std::lock_guard<std::mutex> lock(job.mutex);
          job.connection = -1;
          socket.closeNow();
        }
        while (waitpid(pid, nullptr, 0) < 0 && errno == EINTR) {}
      }
    } reap{job, parent, pid};
    handedOff = true;
    writeHttpFrame(parent.fd, input);
    const auto reply = Json::parse(readHttpFrame(parent.fd));
    if (reply.contains("error")) response["error"] = reply.at("error");
    else response["result"] = reply.at("result");
  } catch (const std::exception& error) {
    std::lock_guard<std::mutex> lock(job.mutex);
    response["error"] = {{"message", error.what()}, {"helperUnavailable", !handedOff && !job.cancelled},
      {"responseUnknown", handedOff && !job.cancelled}};
  }
}

void cancel(Job& job) {
  std::lock_guard<std::mutex> lock(job.mutex);
  job.cancelled = true;
  if (job.connection >= 0) shutdown(job.connection, SHUT_RDWR);
}
}

void startHelperHttp(const std::string& message, std::function<void(std::string)> complete) {
  const auto id = Json::parse(message).at("id").get<std::string>();
  if (id.empty() || id.size() > 120 || id.find('\0') != std::string::npos) throw std::runtime_error("Invalid native request ID");
  std::lock_guard<std::mutex> lock(jobsMutex);
  for (auto item = jobs.begin(); item != jobs.end();) {
    if (!item->second->done) { ++item; continue; }
    item->second->worker.join();
    item = jobs.erase(item);
  }
  if (stopping || jobs.size() >= 32 || jobs.count(id)) throw std::runtime_error("Network helper queue unavailable");
  auto job = std::make_shared<Job>();
  jobs.emplace(id, job);
  try {
    job->worker = std::thread([job, message, id, complete = std::move(complete)] {
      try {
        Json response{{"type", "pixelrunner.native.http"}, {"id", id}};
        runHelper(message, *job, response);
        complete(response.dump());
      } catch (...) { /* UXP shutdown or a full host queue. */ }
      job->done = true;
    });
  } catch (...) {
    jobs.erase(id);
    throw;
  }
}

void cancelHelperHttp(const std::string& id) {
  std::lock_guard<std::mutex> lock(jobsMutex);
  const auto item = jobs.find(id);
  if (item != jobs.end()) cancel(*item->second);
}

void stopHelperHttp() {
  std::map<std::string, std::shared_ptr<Job>> active;
  {
    std::lock_guard<std::mutex> lock(jobsMutex);
    if (stopping) return;
    stopping = true;
    active.swap(jobs);
  }
  for (auto& item : active) cancel(*item.second);
  for (auto& item : active) item.second->worker.join();
  std::lock_guard<std::mutex> lock(jobsMutex);
  stopping = false;
}

namespace {
std::mutex helperSocketsMutex;
std::map<std::string, std::shared_ptr<Job>> helperSockets;
bool stoppingHelperSockets = false;

void emitSocketEvent(const std::string& id, const char* event) {
  queueHostMessage(Json{{"type", "pixelrunner.native.socket"}, {"id", id}, {"event", event}}.dump());
}

void runHelperSocketSession(const Json& request, Job& job) {
  const auto id = request.at("id").get<std::string>();
  bool sawClose = false;
  bool sawError = false;
  try {
    int pair[2];
    check(socketpair(AF_UNIX, SOCK_STREAM, 0, pair), "Create network helper socket IPC");
    Descriptor parent{pair[0]}, child{pair[1]};
    check(fcntl(parent.fd, F_SETFD, FD_CLOEXEC), "Protect network helper socket descriptor");
    Descriptor inherited{fcntl(child.fd, F_DUPFD_CLOEXEC, 3)};
    if (inherited.fd < 0) throw std::runtime_error("Prepare network helper socket descriptor");
    child.closeNow();
    configureHttpSocket(parent.fd);

    posix_spawn_file_actions_t actions;
    check(posix_spawn_file_actions_init(&actions), "Prepare network helper socket channels");
    struct ReleaseActions {
      posix_spawn_file_actions_t& value;
      ~ReleaseActions() { posix_spawn_file_actions_destroy(&value); }
    } releaseActions{actions};
    check(posix_spawn_file_actions_adddup2(&actions, inherited.fd, STDIN_FILENO), "Set network helper socket channel");
    check(posix_spawn_file_actions_addopen(&actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0), "Set helper stdout");
    check(posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0), "Set helper stderr");
    posix_spawnattr_t attributes;
    check(posix_spawnattr_init(&attributes), "Prepare network helper socket attributes");
    struct ReleaseAttributes {
      posix_spawnattr_t& value;
      ~ReleaseAttributes() { posix_spawnattr_destroy(&value); }
    } releaseAttributes{attributes};
    check(posix_spawnattr_setflags(&attributes, POSIX_SPAWN_CLOEXEC_DEFAULT), "Restrict helper socket file descriptors");

    auto path = helperPath();
    char* const args[] = {path.data(), nullptr};
    pid_t pid = 0;
    {
      std::lock_guard<std::mutex> lock(job.mutex);
      if (job.cancelled) throw std::runtime_error("WebSocket closed");
      check(posix_spawn(&pid, path.c_str(), &actions, &attributes, args, *_NSGetEnviron()), "Start network helper for WebSocket");
      job.connection = parent.fd;
    }
    inherited.closeNow();
    struct ReapChild {
      Job& job;
      Descriptor& socket;
      pid_t pid;
      ~ReapChild() {
        {
          std::lock_guard<std::mutex> lock(job.mutex);
          job.connection = -1;
          socket.closeNow();
        }
        while (waitpid(pid, nullptr, 0) < 0 && errno == EINTR) {}
      }
    } reap{job, parent, pid};

    Json payload = request;
    payload["kind"] = "websocket";
    writeHttpFrame(parent.fd, payload.dump());

    while (true) {
      {
        std::lock_guard<std::mutex> lock(job.mutex);
        if (job.cancelled) break;
      }
      std::string raw;
      try {
        raw = readHttpFrame(parent.fd);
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
    bool cancelled = false;
    {
      std::lock_guard<std::mutex> lock(job.mutex);
      cancelled = job.cancelled;
    }
    if (!cancelled && !sawError) {
      sawError = true;
      try { emitSocketEvent(id, "error"); } catch (...) {}
    }
  }
  if (!sawClose) {
    try { emitSocketEvent(id, "close"); } catch (...) {}
  }
}
}

void openHelperSocket(const std::string& message) {
  const auto request = Json::parse(message);
  const auto id = request.at("id").get<std::string>();
  if (id.empty() || id.size() > 120 || id.find('\0') != std::string::npos) throw std::runtime_error("Invalid native WebSocket ID");
  std::lock_guard<std::mutex> lock(helperSocketsMutex);
  for (auto item = helperSockets.begin(); item != helperSockets.end();) {
    if (!item->second->done) { ++item; continue; }
    item->second->worker.join();
    item = helperSockets.erase(item);
  }
  if (stoppingHelperSockets || helperSockets.size() >= 100 || helperSockets.count(id)) {
    throw std::runtime_error("Network helper WebSocket queue unavailable");
  }
  auto job = std::make_shared<Job>();
  helperSockets.emplace(id, job);
  try {
    job->worker = std::thread([job, request] {
      try { runHelperSocketSession(request, *job); } catch (...) {}
      job->done = true;
    });
  } catch (...) {
    helperSockets.erase(id);
    throw;
  }
}

void closeHelperSocket(const std::string& id) {
  std::lock_guard<std::mutex> lock(helperSocketsMutex);
  const auto item = helperSockets.find(id);
  if (item != helperSockets.end()) cancel(*item->second);
}

void stopHelperSockets() {
  std::map<std::string, std::shared_ptr<Job>> active;
  {
    std::lock_guard<std::mutex> lock(helperSocketsMutex);
    if (stoppingHelperSockets) return;
    stoppingHelperSockets = true;
    active.swap(helperSockets);
  }
  for (auto& item : active) cancel(*item.second);
  for (auto& item : active) item.second->worker.join();
  std::lock_guard<std::mutex> lock(helperSocketsMutex);
  stoppingHelperSockets = false;
}
}
