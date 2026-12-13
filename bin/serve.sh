#!/bin/bash
# 「人、工作、生活」搜索站 —— launchd 启动入口
# 由 ~/Library/LaunchAgents/local.rgs-portal.plist 调用，不要直接双击。

set -u

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="$APP_DIR/logs"
mkdir -p "$LOG_DIR" 2>/dev/null

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "$LOG_DIR/launchd.err.log"
}

# 启动时按大小轮转日志：超过 5 MB 就留一份 .1 并清空当前文件
rotate_log() {
  local f="$1"
  [ -f "$f" ] || return 0
  local size
  size=$(stat -f%z "$f" 2>/dev/null || echo 0)
  if [ "${size:-0}" -gt 5242880 ]; then
    cp -f "$f" "$f.1"
    : > "$f"
  fi
}

rotate_log "$LOG_DIR/launchd.out.log"
rotate_log "$LOG_DIR/launchd.err.log"

# /Volumes/data 是外置盘，登录后可能挂载得比 launchd 晚；先等它出现
for _ in $(seq 1 120); do
  [ -f "$APP_DIR/server.js" ] && break
  sleep 1
done

if [ ! -f "$APP_DIR/server.js" ]; then
  log "找不到 $APP_DIR/server.js，/Volumes/data 可能未挂载，退出等下次重试"
  exit 1
fi

cd "$APP_DIR" || { log "无法进入 $APP_DIR"; exit 1; }

# 找 node：先看 nvm 的 default 别名，再挑版本号最高的，最后退回 PATH
export NVM_DIR="$HOME/.nvm"
NODE_BIN=""

DEFAULT_ALIAS="$(cat "$NVM_DIR/alias/default" 2>/dev/null || true)"
if [ -n "$DEFAULT_ALIAS" ] && [ -x "$NVM_DIR/versions/node/$DEFAULT_ALIAS/bin/node" ]; then
  NODE_BIN="$NVM_DIR/versions/node/$DEFAULT_ALIAS/bin/node"
fi

if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(ls -1 "$NVM_DIR"/versions/node/*/bin/node 2>/dev/null | sort -V | tail -1)"
fi

if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
    [ -x "$candidate" ] && NODE_BIN="$candidate" && break
  done
fi

if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  log "找不到 node，可执行文件检查失败"
  exit 1
fi

log "启动：$NODE_BIN server.js（PID $$）"
exec "$NODE_BIN" server.js
