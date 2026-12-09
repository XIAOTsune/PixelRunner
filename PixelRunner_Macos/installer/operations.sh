#!/bin/bash
# Sourced by install.sh. Data in Application Support and Keychain is never touched.
PLUGIN_ID='com.tsune.pixelrunner.desktop.hybrid.macos'
COMPONENT='PixelRunner_Macos'

fail() { printf '[像素起子] %s\n' "$*" >&2; return 1; }
assert_plain_path() {
  case "$1" in *$'\n'*|*$'\r'*) fail '路径中不能包含换行符。'; return 1;; esac
}
canonical_directory() { (cd "$1" && /bin/pwd -P); }
run_staged_installer() (
  local source="$1" app="$2" uninstall="$3" stage
  # Read Downloads as the invoking user. The authorized process only needs the private copy.
  stage="$(/usr/bin/mktemp -d /private/tmp/pixelrunner-stage.XXXXXX)" || exit 1
  trap '/bin/rm -rf -- "$stage"' EXIT
  trap 'exit 1' HUP INT TERM
  /bin/cp "$source/install.sh" "$source/operations.sh" "$stage/" || exit 1
  if [ "$uninstall" -eq 0 ]; then
    /bin/cp "$source/checksums.sha256" "$stage/" || exit 1
    /usr/bin/ditto "$source/plugin" "$stage/plugin" || exit 1
  fi
  cd "$stage" || exit 1
  authorize_installer "$stage/install.sh" "$app" "$uninstall"
)
assert_child() {
  local directory="$1" parent="$2" leaf
  assert_plain_path "$directory" || return 1
  leaf="${directory##*/}"
  [ -n "$leaf" ] && [ "${directory%/*}" = "$parent" ] || { fail '安装路径校验失败。'; return 1; }
  case "$leaf" in "$COMPONENT"|"$COMPONENT".stage-*|"$COMPONENT".backup-*) ;;
    *) fail '操作范围不是像素起子组件。'; return 1;;
  esac
  [ ! -L "$directory" ] || { fail '目标是链接，已停止。'; return 1; }
}
assert_component() {
  local directory="$1" found
  [ -d "$directory" ] && [ -f "$directory/manifest.json" ] && [ ! -L "$directory" ] || { fail '目标不属于像素起子 macOS 版。'; return 1; }
  found="$(/usr/bin/plutil -extract id raw -o - "$directory/manifest.json")" || return 1
  [ "$found" = "$PLUGIN_ID" ] || { fail '插件 ID 不匹配，已停止操作。'; return 1; }
  [ -z "$(/usr/bin/find "$directory" -type l -print -quit)" ] || { fail '插件包含链接，已停止操作。'; return 1; }
}
remove_component() {
  assert_child "$1" "$2" && assert_component "$1" || return 1
  /bin/rm -rf -- "$1"
}
verify_payload() {
  local payload="$1" checksums="$2" line relative expected actual count=0 actual_count
  assert_component "$payload" || return 1
  [ -f "$checksums" ] && [ ! -L "$checksums" ] || { fail '缺少安装文件校验清单。'; return 1; }
  for relative in app.html dist/host.bundle.js mac/arm64/pixelrunner-window.uxpaddon mac/x64/pixelrunner-window.uxpaddon mac/arm64/PixelRunnerNetworkHelper mac/x64/PixelRunnerNetworkHelper; do
    [ -f "$payload/$relative" ] || { fail "缺少安装文件：$relative"; return 1; }
  done
  [ -x "$payload/mac/arm64/PixelRunnerNetworkHelper" ] && [ -x "$payload/mac/x64/PixelRunnerNetworkHelper" ] ||
    { fail '联网助手缺少执行权限，请完整解压安装包。'; return 1; }
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    expected="${line%%  *}"; relative="${line#*  }"
    [[ "$expected" =~ ^[0-9a-f]{64}$ ]] && [ "$relative" != "$line" ] || { fail '校验清单格式无效。'; return 1; }
    case "$relative" in /*|../*|*/../*|*/..|*\\*|*$'\r'*|*$'\n'*) fail '校验清单包含无效路径。'; return 1;; esac
    [ -f "$payload/$relative" ] && [ ! -L "$payload/$relative" ] || { fail "缺少安装文件：$relative"; return 1; }
    actual="$(/usr/bin/shasum -a 256 "$payload/$relative")" || return 1; actual="${actual%% *}"
    [ "$actual" = "$expected" ] || { fail "安装文件校验失败：$relative"; return 1; }
    count=$((count + 1))
  done < "$checksums"
  actual_count="$(/usr/bin/find "$payload" -type f ! -name .DS_Store | /usr/bin/wc -l | /usr/bin/tr -d ' ')"
  [ "$count" -gt 0 ] && [ "$count" = "$actual_count" ] || { fail '安装文件数量不匹配。'; return 1; }
}
install_payload() (
  set -e
  local payload="$1" checksums="$2" parent="$3" target staging backup committed=0 moved=0
  verify_payload "$payload" "$checksums" || exit 1
  [ ! -L "$parent" ] || { fail 'Plug-ins 目录是链接，已停止操作。'; exit 1; }
  /bin/mkdir -p "$parent" || exit 1; parent="$(canonical_directory "$parent")" || exit 1
  target="$parent/$COMPONENT"; staging="$parent/$COMPONENT.stage-$$"; backup="$parent/$COMPONENT.backup-$$"
  assert_child "$target" "$parent" && assert_child "$staging" "$parent" && assert_child "$backup" "$parent" || exit 1
  [ ! -e "$staging" ] && [ ! -e "$backup" ] || { fail '安装暂存目录已存在，请重新运行安装。'; exit 1; }
  [ ! -e "$target" ] || assert_component "$target" || exit 1
  cleanup_install() {
    local status=$?
    if [ "$committed" -eq 0 ] && [ "$moved" -eq 1 ] && [ ! -e "$target" ] && [ -d "$backup" ]; then /bin/mv "$backup" "$target" || true; fi
    if [ -d "$staging" ]; then remove_component "$staging" "$parent" || true; fi
    exit "$status"
  }
  trap cleanup_install EXIT
  /bin/mkdir "$staging" || exit 1
  # ditto preserves executable modes, resource forks and existing signed binaries.
  /usr/bin/ditto "$payload" "$staging" || exit 1
  /usr/bin/find "$staging" -type f -name .DS_Store -delete || exit 1
  verify_payload "$staging" "$checksums" || exit 1
  if [ -e "$target" ]; then /bin/mv "$target" "$backup" || exit 1; moved=1; fi
  /bin/mv "$staging" "$target" || exit 1; committed=1
  if [ -d "$backup" ]; then remove_component "$backup" "$parent" || exit 1; fi
)
uninstall_payload() {
  local parent="$1" target
  [ -d "$parent" ] || return 0
  [ ! -L "$parent" ] || { fail 'Plug-ins 目录是链接，已停止操作。'; return 1; }
  parent="$(canonical_directory "$parent")"; target="$parent/$COMPONENT"
  assert_child "$target" "$parent" || return 1
  [ ! -e "$target" ] || remove_component "$target" "$parent"
}
