# 人、工作、生活 · my-portal

一个跑在自己电脑上的个人搜索主页：**百度 / 必应 / Google** 一键切换，**Bing 每日壁纸**，待办、日程和提醒事项收在同一个面板里。

![界面预览](docs/preview.jpg)

## 功能

- **三引擎搜索**：百度 / 必应 / Google，记住上次选择，整页强调色跟着切换
- **搜索联想**：服务端代理，`↑↓` 选择、`Enter` 搜索，输入网址直接打开
- **Bing 每日壁纸**：每天自动抓取并缓存到本地，断网也能显示；`←/→` 按日期翻，右下角翻日历
- **今日待办**：日期 + 时间、逾期/今天/即将分组、每天/每周/每月重复、行内编辑、搜索、自然语言快加（如「明天10点 交材料」）、删除与清除可撤销、到期弹 macOS 通知；数据存在本机 SQLite
- **日程与提醒**：通过 EventKit 读取本机日历未来 7 天日程与提醒事项；提醒默认折叠，逾期当天自动展开一次，可在页面直接勾完成
- **天气与节气**：浏览器定位（失败回退城市），逐小时预报、AQI、节气/节日倒计时
- **黄历**：悬停农历显示宜忌、干支、生肖、冲煞，本地黄历库不联网
- **亮图自适应**：壁纸偏亮时自动加局部暗角与文字阴影
- **闲置欣赏**：3 秒无鼠标/键盘操作且页面处于前台时，自动隐去搜索区并隐藏光标；移动鼠标或按键立即恢复
- **零第三方依赖**：只使用 Node 内置模块，不需要 `npm install`

## 环境要求

| 项目 | 要求 |
| --- | --- |
| Node.js | **22.5 及以上**（使用内置 `node:sqlite`） |
| 操作系统 | macOS 可选；日历、提醒、系统通知需要 macOS |
| 浏览器 | 支持 `backdrop-filter` 的现代浏览器 |
| 网络 | 抓取 Bing 壁纸、天气、搜索联想需要外网 |

## 快速开始

```bash
git clone https://github.com/huaxuehuaxue/my-portal.git
cd my-portal

# 壁纸目录可自定义；不设时默认项目内 ./wallpapers
WALLPAPER_DIR="$PWD/wallpapers" node server.js
```

打开 <http://127.0.0.1:3000>。首次启动会自动创建 `data/` 和 `wallpapers/`。

局域网访问：

```bash
HOST=0.0.0.0 WALLPAPER_DIR="$PWD/wallpapers" node server.js
# 手机访问 http://<这台电脑的局域网 IP>:3000
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `127.0.0.1` | 设为 `0.0.0.0` 允许局域网访问 |
| `WALLPAPER_DIR` | `./wallpapers` | 壁纸归档目录；不可写时退回 `data/wallpapers` |
| `WEATHER_CITY` | `郑州` | 天气城市名（定位失败时使用） |
| `WEATHER_LAT` / `WEATHER_LON` | 郑州坐标 | 自定义默认坐标 |
| `ALLOW_REMOTE_SENSITIVE` | 未设置 | 设为 `1` 才允许非本机访问待办/日历接口，**不建议** |

`data/` 是运行时目录：`portal.db`（待办）、`calendar.json`（日历快照）、`wallpapers.json`、`archive-manifest.json`、`backups/`，均已被 `.gitignore` 排除。

## 数据与隐私

- **敏感接口默认只允许本机**：`/api/todos*`、`/api/calendar*`、`/api/reminders*` 仅接受 `127.0.0.1` / `::1`，其他来源返回 `403 local-only`
- 前端通过 `/api/capabilities` 判断，局域网访问时自动隐藏「待办」入口
- 站点本身**没有登录**，只适合本机或可信局域网；不要直接暴露到公网，确需外网访问请在反向代理层加认证
- 备份包含 `calendar.json`，注意不要外拷

## 待办

- 数据存本机 SQLite（`data/portal.db`），旧版 localStorage 会自动迁移
- 支持日期、时间、重复规则、行内编辑、搜索、自然语言快加、删除撤销
- 到期通知通过 `osascript display notification` 调用 macOS 通知，受「专注模式」影响
- 每日 03:10 自动备份由可选 LaunchAgent 完成，见「部署」

## 日历与提醒（macOS，可选）

`src/CalendarBridge.swift` 是一个 EventKit 桥接 App，服务端通过 `open -W -n -a` 调用它读取日历与提醒。

```bash
./bin/build-calendar-bridge.sh
```

首次读取时会请求「日历」「提醒事项」权限；在 **系统设置 → 隐私与安全性 → 日历 / 提醒事项** 中允许 `CalendarBridge`。代码签名使用 ad-hoc，重新编译后可能需要重新授权。

不需要日历时可以跳过：页面会显示未授权提示，搜索、壁纸、待办等功能不受影响。

## 目录结构

```
my-portal/
├── server.js                  # HTTP 服务：静态托管、壁纸、天气、待办、日历
├── package.json
├── public/
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   ├── favicon.svg
│   └── vendor/lunar.min.js    # 农历库（MIT）
├── bin/
│   ├── serve.sh               # launchd 启动入口
│   ├── backup.sh              # SQLite + 日历快照备份
│   ├── check.sh               # 封版/提交前检查
│   └── build-calendar-bridge.sh
├── src/
│   ├── CalendarBridge.swift
│   └── Info.plist
├── launchd/                   # LaunchAgent 示例（需改成本机路径）
├── tools/                     # 壁纸历史回补脚本
├── docs/preview.jpg
└── LICENSE
```

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/healthz` | 健康检查（版本、运行时长、归档数量） |
| GET | `/api/capabilities` | 当前来源是否允许访问敏感接口 |
| GET | `/api/wallpapers` | 最近 8 天壁纸元数据 |
| GET | `/wallpaper/YYYY-MM-DD.jpg` | 壁纸图片（按需下载并缓存） |
| GET | `/api/archive` | 归档数量与日期范围；`?full=1` 返回全部目录 |
| GET | `/api/refresh` | 立即刷新壁纸列表 |
| GET | `/api/suggest?engine=baidu\|bing\|google&q=…` | 搜索联想代理 |
| GET | `/api/weather` | 天气与逐小时预报；支持 `lat`/`lon`/`city`/`fresh` |
| GET | `/api/todos` | 待办列表 |
| POST | `/api/todos` | 新增待办 `{text,time,dueDay,repeat}` |
| POST | `/api/todos/:id/toggle` | 完成 / 取消完成 |
| POST | `/api/todos/:id/update` | 编辑文字、日期、时间、重复 |
| DELETE | `/api/todos/:id` | 删除 |
| POST | `/api/todos/clear-done` | 清除已完成 |
| POST | `/api/todos/notify-check` | 手动触发到点检查 |
| GET | `/api/calendar` | 未来 7 天日程与提醒 |
| POST | `/api/calendar/request` | 重新读取日历权限与数据 |
| POST | `/api/reminders/:id/complete` | 完成一条提醒（写回 Reminders） |

## 快捷键

| 按键 | 作用 |
| --- | --- |
| `Enter` | 搜索 |
| `↓` | 打开搜索历史 |
| `←` / `→` | 切换壁纸日期 |
| `Alt+1/2/3` | 切换百度 / 必应 / Google |
| `/` | 聚焦搜索框 |
| `Esc` | 关闭下拉或面板 |

## 部署（launchd，可选）

`launchd/local.rgs-portal.plist` 和 `launchd/local.rgs.backup.plist` 是示例，**需要把里面的项目路径改成你的实际路径**：

```bash
# 修改两个 plist 中的 /Volumes/data/my-portal/rgs-portal
cp launchd/local.rgs-portal.plist ~/Library/LaunchAgents/
cp launchd/local.rgs.backup.plist ~/Library/LaunchAgents/
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/local.rgs-portal.plist
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/local.rgs.backup.plist
```

`serve.sh` 会自动定位项目目录；plist 里的 `WALLPAPER_DIR` 指向外部壁纸归档目录。

## 备份与恢复

```bash
./bin/backup.sh        # 写到 data/backups/YYYY-MM-DD/，保留最近 7 天
```

恢复（先停服务，会覆盖当前库）：

```bash
cp data/backups/YYYY-MM-DD/portal.db data/portal.db
rm -f data/portal.db-wal data/portal.db-shm
```

## 开发检查

```bash
./bin/check.sh
```

检查项：`server.js` / `app.js` 语法、CSS 关键选择器、花括号平衡、HTML 类名样式覆盖、`/healthz`。

## 已知限制

- 没有登录体系，默认只适合本机/内网
- 日历、提醒、系统通知依赖 macOS 与 EventKit 授权
- 壁纸是 4K，单张 3–4 MB；通过本地缓存与 ETag 减少重复下载
- 未实现 PWA / 离线壳

## License

[Apache License 2.0](LICENSE)

## 致谢

- 每日壁纸来自 Bing，历史归档由 [npanuhin/BingWallpapers](https://bing.npanuhin.me/) 提供
- 农历库 [lunar-javascript](https://github.com/6tail/lunar-javascript)（MIT）
- 天气数据来自 [Open-Meteo](https://open-meteo.com/)
- 日历与提醒通过 Apple EventKit 读取
