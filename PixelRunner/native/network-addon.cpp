#include "uxp-abi.h"
#include "network.h"
#ifdef __APPLE__
#include "network-helper.h"
#include <mach-o/dyld.h>
#include <spawn.h>
#include <sys/stat.h>
#include <unistd.h>
#include <ctime>
extern char **environ;
#else
#include <windows.h>
#include <shellapi.h>
#include <cwctype>
#endif
#include <algorithm>
#include <cctype>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>
#include <json.hpp>

namespace pixelrunner {
namespace {
AddonApiPrefix api{};
std::mutex queueMutex;
std::deque<std::string> messages;
size_t queuedBytes = 0;
constexpr size_t queueLimit = 256 * 1024 * 1024;

void check(Status status) {
  if (status) throw std::runtime_error("UXP native API failed");
}

std::string argument(Env env, CallbackInfo info) {
  Value value = nullptr;
  size_t count = 1, size = 0, written = 0;
  check(api.getCallbackInfo(env, info, &count, &value, nullptr, nullptr));
  if (count != 1 || !value) throw std::runtime_error("Expected one string argument");
  check(api.getUtf8(env, value, nullptr, 0, &size));
  if (size > queueLimit) throw std::runtime_error("Native message exceeds 256 MB");
  std::vector<char> buffer(size + 1);
  check(api.getUtf8(env, value, buffer.data(), buffer.size(), &written));
  if (written != size) throw std::runtime_error("Native string was truncated");
  return std::string(buffer.data(), written);
}

Value acknowledged(Env env) {
  Value result = nullptr;
  check(api.getBoolean(env, true, &result));
  return result;
}
}

// Also satisfies the common macOS HTTP/WebSocket implementation's callback.
void queueHostMessage(std::string message) {
  std::lock_guard<std::mutex> lock(queueMutex);
  if (message.size() > queueLimit - queuedBytes) {
    const auto id = nlohmann::json::parse(message).at("id");
    message = nlohmann::json{{"type","pixelrunner.native.http"},{"id",id},
      {"error",{{"message","Native HTTP response queue is full"},{"responseUnknown",true}}}}.dump();
    if (message.size() > queueLimit - queuedBytes) return;
  }
  queuedBytes += message.size();
  messages.push_back(std::move(message));
}

namespace {
template<bool viaHelper>
Value request(Env env, CallbackInfo info) {
  const auto input = argument(env, info);
#ifdef __APPLE__
  if (viaHelper) startHelperHttp(input, queueHostMessage);
  else startHttp(input, queueHostMessage);
#else
  startHttp(input, queueHostMessage, viaHelper);
#endif
  return acknowledged(env);
}

Value cancel(Env env, CallbackInfo info) {
  const auto id = argument(env, info);
  cancelHttp(id);
#ifdef __APPLE__
  cancelHelperHttp(id);
#endif
  return acknowledged(env);
}

Value take(Env env, CallbackInfo) {
  std::deque<std::string> current;
  {
    std::lock_guard<std::mutex> lock(queueMutex);
    current.swap(messages);
    queuedBytes = 0;
  }
  std::string text = "[";
  for (const auto& message : current) {
    if (text.size() > 1) text += ',';
    text += message;
  }
  text += ']';
  Value result = nullptr;
  check(api.createUtf8(env, text.data(), text.size(), &result));
  return result;
}

#ifdef _WIN32
std::wstring toWide(const std::string& value) {
  if (value.empty()) return {};
  const int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
  if (!len) throw std::runtime_error("Invalid UTF-8 path");
  std::wstring out(len, L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), out.data(), len);
  return out;
}

std::string toUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int len = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
  if (!len) throw std::runtime_error("Invalid UTF-16 path");
  std::string out(len, '\0');
  WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), out.data(), len, nullptr, nullptr);
  return out;
}

std::string escapePsSingle(const std::string& value) {
  std::string out;
  out.reserve(value.size() + 8);
  for (char ch : value) {
    out.push_back(ch);
    if (ch == '\'') out.push_back('\'');
  }
  return out;
}

bool launchStandardUxpSelfUpdate(const std::string& zipPathUtf8, const std::string& targetDirUtf8) {
  std::error_code ec;
  const auto zipPath = std::filesystem::canonical(toWide(zipPathUtf8), ec);
  if (ec || !std::filesystem::is_regular_file(zipPath, ec)) throw std::runtime_error("Update archive does not exist");
  std::wstring ext = zipPath.extension().wstring();
  std::transform(ext.begin(), ext.end(), ext.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
  if (ext != L".zip") throw std::runtime_error("Update archive must be a .zip file");

  const auto targetDir = std::filesystem::canonical(toWide(targetDirUtf8), ec);
  if (ec || !std::filesystem::is_directory(targetDir, ec)) throw std::runtime_error("Plugin directory does not exist");
  if (!std::filesystem::is_regular_file(targetDir / L"manifest.json", ec)) throw std::runtime_error("Target directory is not a valid UXP plugin");

  std::wstring psExe;
  wchar_t exeBuf[MAX_PATH * 4]{};
  const DWORD exeLen = GetModuleFileNameW(nullptr, exeBuf, static_cast<DWORD>(std::size(exeBuf)));
  if (exeLen > 0 && exeLen < std::size(exeBuf)) {
    const std::filesystem::path exePath(exeBuf);
    std::wstring name = exePath.filename().wstring();
    std::transform(name.begin(), name.end(), name.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
    if (name == L"photoshop.exe") psExe = exePath.wstring();
  }

  wchar_t tempBuf[MAX_PATH * 2]{};
  const DWORD tempLen = GetTempPathW(static_cast<DWORD>(std::size(tempBuf)), tempBuf);
  if (tempLen == 0 || tempLen >= std::size(tempBuf)) throw std::runtime_error("Unable to resolve TEMP folder");
  const auto updateRoot = std::filesystem::path(tempBuf) / L"PixelRunnerUpdate";
  std::filesystem::create_directories(updateRoot, ec);
  if (ec) throw std::runtime_error("Unable to prepare update temp folder");

  const auto scriptPath = updateRoot / (L"update-uxp-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()) + L".ps1");
  const std::string scriptBody =
    "$ErrorActionPreference = 'Stop'\r\n"
    "$ProgressPreference = 'SilentlyContinue'\r\n"
    "Add-Type -AssemblyName System.IO.Compression.FileSystem\r\n"
    "Add-Type -AssemblyName System.Windows.Forms\r\n"
    "Add-Type -AssemblyName System.Drawing\r\n"
    "$zipPath = '" + escapePsSingle(toUtf8(zipPath.wstring())) + "'\r\n"
    "$targetDir = '" + escapePsSingle(toUtf8(targetDir.wstring())) + "'\r\n"
    "$psExe = '" + escapePsSingle(toUtf8(psExe)) + "'\r\n"
    "$extractDir = Join-Path $env:TEMP ('PixelRunnerUxpUpdate_' + [Guid]::NewGuid().ToString('N'))\r\n"
    "try {\r\n"
    "  $curManifest = Get-Content -LiteralPath (Join-Path $targetDir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json\r\n"
    "  if ($curManifest.id -ne 'com.tsune.pixelrunner') { throw '目标插件目录校验不匹配，已中止更新。' }\r\n"
    "  if (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {\r\n"
    "    $form = New-Object System.Windows.Forms.Form\r\n"
    "    $form.Text = '像素起子自动更新'\r\n"
    "    $form.StartPosition = 'CenterScreen'; $form.TopMost = $true\r\n"
    "    $form.ClientSize = New-Object Drawing.Size(460,165); $form.FormBorderStyle = 'FixedDialog'\r\n"
    "    $form.MaximizeBox = $false; $form.MinimizeBox = $false\r\n"
    "    $label = New-Object Windows.Forms.Label\r\n"
    "    $label.Text = \"新版本已校验就绪，请先保存图片并关闭 Photoshop。`r`nPhotoshop 关闭后将自动更新原插件目录…`r`n目标目录：$targetDir\"\r\n"
    "    $label.SetBounds(20,20,420,86); $form.Controls.Add($label)\r\n"
    "    $btn = New-Object Windows.Forms.Button; $btn.Text = '取消更新'; $btn.SetBounds(330,118,110,30)\r\n"
    "    $btn.Add_Click({ $form.DialogResult = 'Cancel'; $form.Close() }); $form.Controls.Add($btn)\r\n"
    "    $timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 400\r\n"
    "    $timer.Add_Tick({ if (!(Get-Process -Name Photoshop -ErrorAction SilentlyContinue)) { $timer.Stop(); $form.DialogResult = 'OK'; $form.Close() } })\r\n"
    "    $form.Add_Shown({ $timer.Start() }); $form.Add_FormClosed({ $timer.Stop(); $timer.Dispose() })\r\n"
    "    if ($form.ShowDialog() -ne 'OK') { exit 0 }\r\n"
    "    Start-Sleep -Milliseconds 600\r\n"
    "  }\r\n"
    "  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractDir)\r\n"
    "  $manifestFile = Get-ChildItem -LiteralPath $extractDir -Filter 'manifest.json' -Recurse -File | Select-Object -First 1\r\n"
    "  if (!$manifestFile) { throw '更新包缺少 manifest.json' }\r\n"
    "  $newManifest = Get-Content -LiteralPath $manifestFile.FullName -Raw -Encoding UTF8 | ConvertFrom-Json\r\n"
    "  if ($newManifest.id -ne 'com.tsune.pixelrunner') { throw '更新包插件 ID 不匹配，已中止更新。' }\r\n"
    "  $srcDir = $manifestFile.DirectoryName\r\n"
    "  $parentDir = Split-Path -Parent $targetDir\r\n"
    "  $stagingDir = Join-Path $parentDir ('.pixelrunner-staging-' + [Guid]::NewGuid().ToString('N'))\r\n"
    "  $backupDir = Join-Path $parentDir ('.pixelrunner-backup-' + [Guid]::NewGuid().ToString('N'))\r\n"
    "  New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null\r\n"
    "  Get-ChildItem -LiteralPath $srcDir -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $stagingDir -Recurse -Force }\r\n"
    "  Move-Item -LiteralPath $targetDir -Destination $backupDir\r\n"
    "  try {\r\n"
    "    Move-Item -LiteralPath $stagingDir -Destination $targetDir\r\n"
    "  } catch {\r\n"
    "    if (Test-Path -LiteralPath $backupDir) { Move-Item -LiteralPath $backupDir -Destination $targetDir }\r\n"
    "    throw\r\n"
    "  }\r\n"
    "  if (Test-Path -LiteralPath $backupDir) { Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue }\r\n"
    "  if ($psExe -and (Test-Path -LiteralPath $psExe)) {\r\n"
    "    $reopen = [System.Windows.Forms.MessageBox]::Show(\"像素起子标准 UXP 版已自动升级完成！`r`n`r`n是否立即重新打开 Photoshop？\",'像素起子升级完成','YesNo','Information')\r\n"
    "    if ($reopen -eq 'Yes') { Start-Process -FilePath $psExe }\r\n"
    "  } else {\r\n"
    "    [System.Windows.Forms.MessageBox]::Show('像素起子标准 UXP 版已自动升级完成！请重新打开 Photoshop。','像素起子升级完成','OK','Information') | Out-Null\r\n"
    "  }\r\n"
    "} catch {\r\n"
    "  [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, '像素起子自动更新失败', 'OK', 'Error') | Out-Null\r\n"
    "} finally {\r\n"
    "  if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue }\r\n"
    "  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\r\n"
    "}\r\n";

  {
    std::ofstream out(scriptPath, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("Unable to write UXP update script");
    static constexpr unsigned char bom[3] = {0xEF, 0xBB, 0xBF};
    out.write(reinterpret_cast<const char*>(bom), 3);
    out.write(scriptBody.data(), static_cast<std::streamsize>(scriptBody.size()));
    out.flush();
    if (!out) throw std::runtime_error("Failed to flush UXP update script");
  }
  const std::wstring params = L"-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + scriptPath.wstring() + L"\"";
  const HINSTANCE launched = ShellExecuteW(nullptr, L"runas", L"powershell.exe", params.c_str(), nullptr, SW_HIDE);
  if (reinterpret_cast<INT_PTR>(launched) <= 32) {
    std::filesystem::remove(scriptPath, ec);
    return false;
  }
  return true;
}
#else
std::string shellSingleQuote(const std::string& value) {
  std::string out = "'";
  for (char ch : value) {
    if (ch == '\'') out += "'\\''";
    else out.push_back(ch);
  }
  out.push_back('\'');
  return out;
}

bool launchStandardUxpSelfUpdate(const std::string& zipPathUtf8, const std::string& targetDirUtf8) {
  std::error_code ec;
  const auto zipPath = std::filesystem::canonical(zipPathUtf8, ec);
  if (ec || !std::filesystem::is_regular_file(zipPath, ec)) throw std::runtime_error("Update archive does not exist");
  std::string ext = zipPath.extension().string();
  std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  if (ext != ".zip") throw std::runtime_error("Update archive must be a .zip file");

  const auto targetDir = std::filesystem::canonical(targetDirUtf8, ec);
  if (ec || !std::filesystem::is_directory(targetDir, ec)) throw std::runtime_error("Plugin directory does not exist");
  if (!std::filesystem::is_regular_file(targetDir / "manifest.json", ec)) throw std::runtime_error("Target directory is not a valid UXP plugin");

  std::string psAppPath;
  uint32_t bufSize = 0;
  _NSGetExecutablePath(nullptr, &bufSize);
  if (bufSize > 0) {
    std::vector<char> exeBuf(bufSize + 1, '\0');
    if (_NSGetExecutablePath(exeBuf.data(), &bufSize) == 0) {
      std::string exeStr(exeBuf.data());
      const auto pos = exeStr.find(".app/");
      if (pos != std::string::npos) {
        std::string app = exeStr.substr(0, pos + 4);
        if (app.find("Adobe Photoshop") != std::string::npos) psAppPath = app;
      }
    }
  }

  const std::string scriptPath = "/tmp/pixelrunner-uxp-update-" + std::to_string(getpid()) + "-" + std::to_string(static_cast<long long>(std::time(nullptr))) + ".sh";
  const std::string scriptBody =
    "#!/bin/bash\n"
    "set -euo pipefail\n"
    "trap '' HUP\n"
    "ZIP_PATH=" + shellSingleQuote(zipPath.string()) + "\n"
    "TARGET_DIR=" + shellSingleQuote(targetDir.string()) + "\n"
    "PS_APP=" + shellSingleQuote(psAppPath) + "\n"
    "EXTRACT_DIR=\"$(/usr/bin/mktemp -d /tmp/pixelrunner-uxp-update.XXXXXX)\"\n"
    "cleanup() { /bin/rm -rf \"$EXTRACT_DIR\" \"$0\" >/dev/null 2>&1 || true; }\n"
    "trap cleanup EXIT\n"
    "photoshop_running() {\n"
    "  while IFS= read -r exe; do\n"
    "    case \"$exe\" in */Adobe\\ Photoshop*.app/Contents/MacOS/Adobe\\ Photoshop*) return 0;; esac\n"
    "  done < <(/bin/ps -ax -o comm=)\n"
    "  return 1\n"
    "}\n"
    "if photoshop_running; then\n"
    "  /usr/bin/osascript -e 'display notification \"请保存图片并退出 Photoshop（Command+Q），退出后将自动更新插件。\" with title \"像素起子自动更新\"' >/dev/null 2>&1 || true\n"
    "  WAITED=0\n"
    "  while photoshop_running; do\n"
    "    /bin/sleep 0.5; WAITED=$((WAITED + 1))\n"
    "    [ \"$WAITED\" -lt 1200 ] || exit 1\n"
    "  done\n"
    "  /bin/sleep 0.6\n"
    "fi\n"
    "/usr/bin/ditto -xk \"$ZIP_PATH\" \"$EXTRACT_DIR\"\n"
    "MANIFEST_PATH=\"$(/usr/bin/find \"$EXTRACT_DIR\" -maxdepth 3 -name 'manifest.json' -type f | /usr/bin/head -n 1)\"\n"
    "[ -n \"$MANIFEST_PATH\" ] && /usr/bin/grep -q '\"com.tsune.pixelrunner\"' \"$MANIFEST_PATH\" || exit 1\n"
    "SRC_DIR=\"$(/usr/bin/dirname \"$MANIFEST_PATH\")\"\n"
    "PARENT_DIR=\"$(/usr/bin/dirname \"$TARGET_DIR\")\"\n"
    "APPLY_SCRIPT=\"$EXTRACT_DIR/apply.sh\"\n"
    "cat > \"$APPLY_SCRIPT\" <<'APPLYEOF'\n"
    "#!/bin/bash\n"
    "set -euo pipefail\n"
    "SRC=\"$1\"; DST=\"$2\"; PARENT=\"$(/usr/bin/dirname \"$DST\")\"\n"
    "STAGING=\"$PARENT/.pixelrunner-staging-$$\"\n"
    "BACKUP=\"$PARENT/.pixelrunner-backup-$$\"\n"
    "/bin/rm -rf \"$STAGING\" \"$BACKUP\"\n"
    "/usr/bin/ditto \"$SRC\" \"$STAGING\"\n"
    "/bin/mv \"$DST\" \"$BACKUP\"\n"
    "if ! /bin/mv \"$STAGING\" \"$DST\"; then /bin/mv \"$BACKUP\" \"$DST\" || true; exit 1; fi\n"
    "/bin/rm -rf \"$BACKUP\" || true\n"
    "APPLYEOF\n"
    "/bin/chmod 0700 \"$APPLY_SCRIPT\"\n"
    "if [ -w \"$PARENT_DIR\" ] && [ -w \"$TARGET_DIR\" ]; then\n"
    "  /bin/bash \"$APPLY_SCRIPT\" \"$SRC_DIR\" \"$TARGET_DIR\"\n"
    "else\n"
    "  /usr/bin/osascript - \"$APPLY_SCRIPT\" \"$SRC_DIR\" \"$TARGET_DIR\" <<'OSAE'\n"
    "on run argv\n"
    "  do shell script \"/bin/bash \" & quoted form of (item 1 of argv) & \" \" & quoted form of (item 2 of argv) & \" \" & quoted form of (item 3 of argv) with administrator privileges\n"
    "end run\n"
    "OSAE\n"
    "fi\n"
    "if [ -n \"$PS_APP\" ]; then\n"
    "  REOPEN=\"$(/usr/bin/osascript -e 'button returned of (display dialog \"像素起子标准 UXP 版已自动升级完成！\\n\\n是否立即重新打开 Photoshop？\" with title \"像素起子升级完成\" buttons {\"稍后\", \"立即打开\"} default button \"立即打开\")' 2>/dev/null || true)\"\n"
    "  if [ \"$REOPEN\" = '立即打开' ]; then /usr/bin/open -a \"$PS_APP\" >/dev/null 2>&1 || true; fi\n"
    "else\n"
    "  /usr/bin/osascript -e 'display dialog \"像素起子标准 UXP 版已自动升级完成！请重新打开 Photoshop。\" with title \"像素起子升级完成\" buttons {\"好\"} default button \"好\"' >/dev/null 2>&1 || true\n"
    "fi\n";
  {
    std::ofstream out(scriptPath, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("Unable to write macOS UXP update script");
    out.write(scriptBody.data(), static_cast<std::streamsize>(scriptBody.size()));
    out.flush();
    if (!out) throw std::runtime_error("Failed to flush macOS UXP update script");
  }
  ::chmod(scriptPath.c_str(), 0700);
  pid_t childPid = 0;
  char bashArg[] = "/bin/bash";
  std::vector<char> scriptArg(scriptPath.begin(), scriptPath.end());
  scriptArg.push_back('\0');
  char* argv[] = {bashArg, scriptArg.data(), nullptr};
  if (::posix_spawn(&childPid, "/bin/bash", nullptr, nullptr, argv, environ) != 0) {
    std::filesystem::remove(scriptPath, ec);
    throw std::runtime_error("Unable to launch macOS UXP update script");
  }
  return true;
}
#endif

Value selfUpdate(Env env, CallbackInfo info) {
  const auto raw = argument(env, info);
  const auto parsed = nlohmann::json::parse(raw);
  const std::string zipPath = parsed.at("zipPath").get<std::string>();
  const std::string targetDir = parsed.at("targetDir").get<std::string>();
  const bool ok = launchStandardUxpSelfUpdate(zipPath, targetDir);
  Value result = nullptr;
  check(api.getBoolean(env, ok, &result));
  return result;
}

template<Value (*Operation)(Env, CallbackInfo)>
Value safe(Env env, CallbackInfo info) {
  try { return Operation(env, info); }
  catch (const std::exception& error) { api.throwError(env, "PIXELRUNNER_NATIVE", error.what()); }
  catch (...) { api.throwError(env, "PIXELRUNNER_NATIVE", "Native network failed"); }
  return nullptr;
}
}
}

#ifdef _WIN32
#define PANEL_EXPORT extern "C" __declspec(dllexport)
#define PANEL_CALL __stdcall
#else
#define PANEL_EXPORT extern "C" __attribute__((visibility("default")))
#define PANEL_CALL
#endif

PANEL_EXPORT pixelrunner::Value PANEL_CALL uxp_addon_init(
    pixelrunner::Env env, pixelrunner::Value exports, pixelrunner::AddonApiPrefix&& table) {
  using namespace pixelrunner;
  api = table;
  try {
    const struct { const char* name; Callback callback; } methods[] = {
      {"startHttp",safe<request<false>>}, {"startHelperHttp",safe<request<true>>},
      {"cancelHttp",safe<cancel>}, {"takeHttpMessages",safe<take>},
      {"launchPluginSelfUpdate",safe<selfUpdate>}
    };
    for (const auto& method : methods) {
      Value value = nullptr;
      check(api.createFunction(env, method.name, std::strlen(method.name), method.callback, nullptr, &value));
      check(api.setNamedProperty(env, exports, method.name, value));
    }
    return exports;
  } catch (...) {
    api.throwError(env, "PIXELRUNNER_INIT", "Unable to initialize PixelRunner network addon");
    return nullptr;
  }
}

PANEL_EXPORT void PANEL_CALL uxp_addon_terminate(pixelrunner::Env) {
  using namespace pixelrunner;
  try {
#ifdef __APPLE__
    stopHelperHttp();
#endif
    stopHttp();
    std::lock_guard<std::mutex> lock(queueMutex);
    messages.clear();
    queuedBytes = 0;
  } catch (...) {}
}
