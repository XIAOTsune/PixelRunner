#!/bin/bash
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && /bin/pwd -P)"
if /bin/bash "$SCRIPT_DIR/files/install.sh" --uninstall; then exit 0; fi
printf '\n卸载未完成，资料仍保留。请查看上方错误。\n'
read -r -p '按回车关闭窗口…' _ </dev/tty || true
exit 1
