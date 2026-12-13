#!/bin/bash
# 编译 macOS 日历/提醒桥接 App（需要 Xcode Command Line Tools）
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP="$APP_DIR/bin/CalendarBridge.app"

command -v swiftc >/dev/null 2>&1 || { echo "缺少 swiftc，请先安装 Xcode Command Line Tools"; exit 1; }

mkdir -p "$APP/Contents/MacOS"
cp "$APP_DIR/src/Info.plist" "$APP/Contents/Info.plist"
swiftc -O -framework EventKit -o "$APP/Contents/MacOS/CalendarBridge" "$APP_DIR/src/CalendarBridge.swift"
codesign --force --deep --sign - "$APP"
echo "已生成：$APP"
