#!/bin/bash
# 封版前的最小回归检查：语法 + 关键样式 + 页面能力
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

node --check server.js
node --check public/app.js

python3 - <<'PY'
import re, sys
html = open('public/index.html', encoding='utf-8').read()
css = open('public/style.css', encoding='utf-8').read()

required = ['.foot', '.clock', '.hint', '.credit', '.history', '.toast', '.search-tabs', '.tagline']
missing = [sel for sel in required if f'\n{sel} ' not in css and f'\n{sel}{{' not in css and f'\n{sel} ' not in css]
missing = [sel for sel in required if not re.search(rf'(?m)^{re.escape(sel)}\s*\{{', css)]
if missing:
    sys.exit(f'缺少关键样式：{missing}')

if css.count('{') != css.count('}'):
    sys.exit('CSS 花括号不平衡')

classes = set()
for m in re.finditer(r'class="([^"]+)"', html):
    classes.update(m.group(1).split())
ignore = {'todo-btn'}
missing_classes = sorted(c for c in classes if c not in ignore and not re.search(rf'\.{re.escape(c)}\b', css))
if missing_classes:
    sys.exit(f'HTML 类名缺样式：{missing_classes}')

print('样式检查通过')
PY

curl -fsS http://127.0.0.1:3000/healthz | python3 -c "import json,sys; d=json.load(sys.stdin); assert d.get('ok') is True and d.get('app')=='1.0.0'; print('健康检查通过', d['app'])"
