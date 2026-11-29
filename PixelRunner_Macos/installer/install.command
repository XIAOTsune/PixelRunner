#!/bin/bash
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && /bin/pwd -P)"
if /bin/bash "$SCRIPT_DIR/files/install.sh"; then exit 0; fi
printf '\n安装未完成。请查看上方错误；如果取消了管理员授权，请重新运行。\n'
printf '如被 macOS 拦截，请右键安装文件 → 打开；仍被拦截时在系统设置 → 隐私与安全性中允许本次打开。\n'
read -r -p '按回车关闭窗口…' _ </dev/tty || true
exit 1
