#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && /bin/pwd -P)"
. "$SCRIPT_DIR/operations.sh"
APP_PATH='' UNINSTALL=0 ELEVATED=0 WAIT_FOR_EXIT=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --app) [ "$#" -ge 2 ] || { fail '缺少 Photoshop 路径。'; exit 1; }; APP_PATH="$2"; shift 2;;
    --uninstall) UNINSTALL=1; shift;;
    --elevated) ELEVATED=1; shift;;
    --wait-for-exit) WAIT_FOR_EXIT=1; shift;;
    *) fail "未知参数：$1"; exit 1;;
  esac
done
[ "$(/usr/bin/uname -s)" = 'Darwin' ] || { fail '此安装程序只能在 macOS 上运行。'; exit 1; }
[ "$ELEVATED" -eq 0 ] || [ "$EUID" -eq 0 ] || { fail '管理员授权未完成。'; exit 1; }

photoshop_running() {
  local executable
  while IFS= read -r executable; do
    case "$executable" in */Adobe\ Photoshop*.app/Contents/MacOS/Adobe\ Photoshop*) return 0;; esac
  done < <(/bin/ps -ax -o comm=)
  return 1
}
if [ "$WAIT_FOR_EXIT" -eq 1 ]; then
  if photoshop_running; then
    /usr/bin/osascript -e 'display notification "请保存图片并退出 Photoshop（Command+Q），退出后将自动完成升级。" with title "像素起子自动更新"' >/dev/null 2>&1 || true
    WAITED=0
    while photoshop_running; do
      /bin/sleep 0.5
      WAITED=$((WAITED + 1))
      if [ "$WAITED" -ge 1200 ]; then
        fail '等待 Photoshop 退出超时，请关闭 Photoshop 后重试更新。'
        exit 1
      fi
    done
    /bin/sleep 0.6
  fi
else
  while photoshop_running; do
    /usr/bin/osascript <<'APPLESCRIPT'
display dialog "请先保存图片并退出所有 Photoshop（Command+Q），然后点击继续。安装程序不会强制关闭 PS。" with title "像素起子 macOS 版" buttons {"取消", "继续"} default button "继续" cancel button "取消"
APPLESCRIPT
  done
fi

choose_photoshop() {
  local candidate choices=()
  for candidate in /Applications/Adobe\ Photoshop*/*.app /Applications/Adobe\ Photoshop*.app "$HOME"/Applications/Adobe\ Photoshop*/*.app "$HOME"/Applications/Adobe\ Photoshop*.app; do
    [ -d "$candidate" ] || continue
    case "${candidate##*/}" in Adobe\ Photoshop*.app) choices+=("$candidate");; esac
  done
  /usr/bin/osascript - ${choices[@]+"${choices[@]}"} <<'APPLESCRIPT'
on run candidates
  if (count candidates) is greater than 0 then
    set choices to candidates & {"手动选择 Photoshop…"}
    set selected to choose from list choices with prompt "选择要安装像素起子的 Photoshop：" with title "像素起子 macOS 版" default items {item 1 of choices}
    if selected is false then error number -128
    set chosen to item 1 of selected
    if chosen is not "手动选择 Photoshop…" then return chosen
  end if
  return POSIX path of (choose application with title "请选择 Photoshop（26.0 或以上）" as alias)
end run
APPLESCRIPT
}
if [ -z "$APP_PATH" ]; then APP_PATH="$(choose_photoshop)"; fi
APP_PATH="${APP_PATH%/}"
assert_plain_path "$APP_PATH"
[ -d "$APP_PATH" ] && [ ! -L "$APP_PATH" ] || { fail '没有找到所选 Photoshop 应用。'; exit 1; }
APP_PATH="$(canonical_directory "$APP_PATH")"
case "${APP_PATH##*/}" in Adobe\ Photoshop*.app) ;; *) fail '请选择 Adobe Photoshop.app。'; exit 1;; esac
INFO="$APP_PATH/Contents/Info.plist"
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$INFO")"
case "$BUNDLE_ID" in com.adobe.Photoshop|com.adobe.Photoshop.*) ;; *) fail '所选应用不是 Photoshop。'; exit 1;; esac
APP_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$INFO")"
MAJOR="${APP_VERSION%%.*}"
[[ "$MAJOR" =~ ^[0-9]+$ ]] && [ "$MAJOR" -ge 26 ] || { fail '需要 Photoshop 26.0 或以上。'; exit 1; }

# Adobe's standard layout uses the sibling Plug-ins directory inside its
# installation folder. Do not modify the signed Photoshop .app bundle.
APP_PARENT="${APP_PATH%/*}"
case "${APP_PARENT##*/}" in
  Adobe\ Photoshop*) PLUGINS_ROOT="$APP_PARENT/Plug-ins";;
  *) fail '请选择 Adobe 标准安装目录中的 Photoshop.app（父目录为 Adobe Photoshop…），不会修改 Photoshop.app 本体。'; exit 1;;
esac
assert_plain_path "$PLUGINS_ROOT"
if [ "$UNINSTALL" -eq 0 ]; then
  verify_payload "$SCRIPT_DIR/plugin" "$SCRIPT_DIR/checksums.sha256"
  for architecture in arm64 x64; do
    for component in pixelrunner-window.uxpaddon PixelRunnerNetworkHelper; do
      /usr/bin/codesign --verify --strict "$SCRIPT_DIR/plugin/mac/$architecture/$component" || { fail '原生组件签名检查失败，请重新下载完整安装包。'; exit 1; }
    done
  done
fi

NEEDS_ADMIN=0
if [ -d "$PLUGINS_ROOT" ]; then [ -w "$PLUGINS_ROOT" ] || NEEDS_ADMIN=1
else [ -w "${PLUGINS_ROOT%/*}" ] || NEEDS_ADMIN=1; fi
if [ -d "$PLUGINS_ROOT/$COMPONENT" ] && [ ! -w "$PLUGINS_ROOT/$COMPONENT" ]; then NEEDS_ADMIN=1; fi
authorize_installer() {
  /usr/bin/osascript - "$1" "$2" "$3" <<'APPLESCRIPT'
on run argv
  set command to "/bin/bash " & quoted form of (item 1 of argv) & " --app " & quoted form of (item 2 of argv) & " --elevated"
  if item 3 of argv is "1" then set command to command & " --uninstall"
  do shell script command with administrator privileges
end run
APPLESCRIPT
}
if [ "$EUID" -ne 0 ] && [ "$NEEDS_ADMIN" -eq 1 ]; then
  printf '[像素起子] 需要管理员授权，以修改 %s\n' "$PLUGINS_ROOT"
  run_staged_installer "$SCRIPT_DIR" "$APP_PATH" "$UNINSTALL"
  if [ "$WAIT_FOR_EXIT" -eq 1 ] && [ "$UNINSTALL" -eq 0 ]; then
    REOPEN="$(/usr/bin/osascript -e 'button returned of (display dialog "像素起子 macOS 版已自动升级完成！\n原有应用、提示词、API 密钥与设备授权均已保留。\n\n是否立即重新打开 Photoshop？" with title "像素起子升级完成" buttons {"稍后", "立即打开"} default button "立即打开")' 2>/dev/null || true)"
    if [ "$REOPEN" = '立即打开' ]; then /usr/bin/open -a "$APP_PATH" >/dev/null 2>&1 || true; fi
  fi
  exit 0
fi
if [ "$UNINSTALL" -eq 1 ]; then
  uninstall_payload "$PLUGINS_ROOT"
  MESSAGE='像素起子 macOS 版已卸载。应用、提示词、API 配置和生成图片均已保留。以后重新安装即可继续使用。'
else
  install_payload "$SCRIPT_DIR/plugin" "$SCRIPT_DIR/checksums.sha256" "$PLUGINS_ROOT"
  MESSAGE='安装完成！重新打开 Photoshop，在「增效工具 / 插件 → 像素起子 macOS 桌面版 → 打开像素起子工作台」中打开。已有资料会保留，并自动继承原版 PS 插件的设备授权与 API Key。'
fi
printf '[像素起子] %s\n[像素起子] 位置：%s/%s\n' "$MESSAGE" "$PLUGINS_ROOT" "$COMPONENT"
if [ "$ELEVATED" -eq 0 ]; then
  if [ "$WAIT_FOR_EXIT" -eq 1 ] && [ "$UNINSTALL" -eq 0 ]; then
    REOPEN="$(/usr/bin/osascript -e 'button returned of (display dialog "像素起子 macOS 版已自动升级完成！\n原有应用、提示词、API 密钥与设备授权均已保留。\n\n是否立即重新打开 Photoshop？" with title "像素起子升级完成" buttons {"稍后", "立即打开"} default button "立即打开")' 2>/dev/null || true)"
    if [ "$REOPEN" = '立即打开' ]; then /usr/bin/open -a "$APP_PATH" >/dev/null 2>&1 || true; fi
  else
    /usr/bin/osascript - "$MESSAGE" <<'APPLESCRIPT'
on run argv
  display dialog item 1 of argv with title "像素起子 macOS 版" buttons {"好"} default button "好"
end run
APPLESCRIPT
  fi
fi
