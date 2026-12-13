#!/bin/bash
set -u
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$APP_DIR/data"
DEST_ROOT="$DATA/backups"
STAMP=$(date +%Y-%m-%d)
DEST="$DEST_ROOT/$STAMP"
mkdir -p "$DEST"

if [ -f "$DATA/portal.db" ]; then
  sqlite3 "$DATA/portal.db" "PRAGMA wal_checkpoint(FULL);" >/dev/null 2>&1 || true
  cp -f "$DATA/portal.db" "$DEST/portal.db"
fi
[ -f "$DATA/calendar.json" ] && cp -f "$DATA/calendar.json" "$DEST/calendar.json"

ls -1dt "$DEST_ROOT"/* 2>/dev/null | tail -n +8 | while read -r old; do
  rm -rf "$old"
done
echo "备份完成：$DEST"
