#!/bin/bash
# 「人、工作、生活」本地搜索站 —— 双击启动
cd "$(dirname "$0")" || exit 1

# 加载 nvm（node 是通过 nvm 安装的，非交互终端里默认找不到）
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 node。请确认已安装 Node.js（本机由 nvm 管理）。"
  read -r -p "按回车关闭窗口…"
  exit 1
fi

echo "启动中… 打开 http://127.0.0.1:${PORT:-3000}"
exec node server.js
