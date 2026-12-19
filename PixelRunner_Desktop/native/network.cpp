#include "network.h"
#include "network-http.h"
#include "network-pipe.h"
#include <map>
#include <memory>
#include <thread>

namespace pixelrunner {
using Json = nlohmann::json;
namespace {
struct Job {
  HttpRequest http;
  HANDLE helperJob = nullptr; // Owned by the worker while it is published.
  std::atomic<bool> done{false};
  std::thread thread;
};
std::mutex jobsMutex;
std::map<std::string, std::shared_ptr<Job>> jobs;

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

void runHelperRequest(const Json& input, Job& job, Json& response) {
  bool handedOff = false;
  try {
    const auto executable = helperPath();
    Handle childInput, childOutput, writeInput, readOutput;
    SECURITY_ATTRIBUTES inheritable{sizeof(inheritable), nullptr, TRUE};
    require(CreatePipe(&childInput.value, &writeInput.value, &inheritable, 0), "Create helper request pipe");
    require(CreatePipe(&readOutput.value, &childOutput.value, &inheritable, 0), "Create helper response pipe");
    require(SetHandleInformation(writeInput.value, HANDLE_FLAG_INHERIT, 0), "Protect helper request pipe");
    require(SetHandleInformation(readOutput.value, HANDLE_FLAG_INHERIT, 0), "Protect helper response pipe");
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
    require(lifetime.value != nullptr, "Create helper lifetime job");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    require(SetInformationJobObject(lifetime.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)),
      "Track helper lifetime");

    PROCESS_INFORMATION child{};
    {
      std::lock_guard<std::mutex> lock(job.http.mutex);
      if (job.http.cancelled) throw std::runtime_error("Request cancelled");
      require(CreateProcessW(executable.c_str(), nullptr, nullptr, nullptr, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED,
        nullptr, nullptr, &startup.StartupInfo, &child), "Start network helper");
    }
    Handle process(child.hProcess), thread(child.hThread);
    if (!AssignProcessToJobObject(lifetime.value, process.value)) {
      const DWORD code = GetLastError();
      TerminateProcess(process.value, 1);
      SetLastError(code);
      require(FALSE, "Assign helper lifetime job");
    }
    {
      std::lock_guard<std::mutex> lock(job.http.mutex);
      if (job.http.cancelled) throw std::runtime_error("Request cancelled");
      require(ResumeThread(thread.value) != DWORD(-1), "Resume network helper");
      job.helperJob = lifetime.value;
    }
    // Clear the published handle before its owner releases it, including on failure.
    struct Unpublish {
      Job& job;
      ~Unpublish() { std::lock_guard<std::mutex> lock(job.http.mutex); job.helperJob = nullptr; }
    } unpublish{job};
    childInput.reset();
    childOutput.reset();

    const auto serialized = input.dump();
    handedOff = true;
    writeHttpFrame(writeInput.value, serialized);
    writeInput.reset();
    const auto reply = Json::parse(readHttpFrame(readOutput.value));
    if (reply.contains("error")) response["error"] = reply.at("error");
    else response["result"] = reply.at("result");
  } catch (const std::exception& error) {
    response["error"] = {{"message", error.what()}, {"helperUnavailable", !handedOff && !job.http.cancelled},
      {"responseUnknown", handedOff && !job.http.cancelled}};
  }
}

void cancel(Job& job) {
  job.http.cancelled = true;
  std::lock_guard<std::mutex> lock(job.http.mutex);
  if (job.http.handle) {
    WinHttpCloseHandle(job.http.handle);
    job.http.handle = nullptr;
  }
  if (job.helperJob) TerminateJobObject(job.helperJob, 1);
}
}

void startHttp(const std::string& message,std::function<void(std::string)> complete, bool useHelper) {
  auto input=Json::parse(message);
  const auto id=input.at("id").get<std::string>();
  if(id.empty()||id.size()>120)throw std::runtime_error("Invalid HTTP request ID");
  std::lock_guard<std::mutex> lock(jobsMutex);
  for(auto it=jobs.begin();it!=jobs.end();) {if(it->second->done){if(it->second->thread.joinable())it->second->thread.join();it=jobs.erase(it);}else ++it;}
  if(jobs.size()>=32||jobs.count(id))throw std::runtime_error("Native network queue is full or request ID repeated");
  auto job=std::make_shared<Job>();
  jobs.emplace(id, job);
  try {
    job->thread=std::thread([job,input=std::move(input),id,complete=std::move(complete),useHelper]{
      Json response{{"type","pixelrunner.native.http"},{"id",id}};
      try {
        if (useHelper) runHelperRequest(input, *job, response);
        else runHttpRequest(input, job->http, response);
      } catch (const std::exception& error) {
        response["error"] = {{"message", error.what()}};
      } catch (...) {
        response["error"] = {{"message", "Native network failed"}};
      }
      try { complete(response.dump()); } catch (...) {}
      job->done = true;
    });
  } catch (...) {
    jobs.erase(id);
    throw;
  }
}
void cancelHttp(const std::string& id) {
  std::lock_guard<std::mutex> lock(jobsMutex);auto found=jobs.find(id);if(found==jobs.end())return;
  cancel(*found->second);
}
void stopHttp() {
  std::map<std::string,std::shared_ptr<Job>> active;
  {std::lock_guard<std::mutex> lock(jobsMutex);active.swap(jobs);}
  for (auto& [id, job] : active) cancel(*job);
  for(auto& [id,job]:active)if(job->thread.joinable())job->thread.join();
}
}
