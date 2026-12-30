#!/usr/bin/env node
'use strict';

/**
 * 「人、工作、生活」本地搜索入口
 * 零依赖 Node 服务：静态托管 + 必应每日壁纸抓取/缓存
 *
 * 启动：node server.js        默认 http://127.0.0.1:3000
 * 可选：PORT=4000 HOST=0.0.0.0 node server.js
 */

const APP_VERSION = '1.0.0';

const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const fsp = require('node:fs/promises');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const META_FILE = path.join(DATA_DIR, 'wallpapers.json');
const MANIFEST_FILE = path.join(DATA_DIR, 'archive-manifest.json');

// 每日壁纸的归档目录：默认项目内 wallpapers/，可用 WALLPAPER_DIR 指向外部目录。
// 不可写（盘没挂载 / 权限不足）时自动退回项目内的 data/wallpapers。
const ARCHIVE_DIR = process.env.WALLPAPER_DIR || path.join(ROOT, 'wallpapers');
const FALLBACK_WALL_DIR = path.join(DATA_DIR, 'wallpapers');
let WALL_DIR = ARCHIVE_DIR;

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

const BING_HOSTS = ['https://cn.bing.com', 'https://www.bing.com'];

// 天气：Open-Meteo 免 key，城市/坐标可用环境变量覆盖
const WEATHER_CITY = process.env.WEATHER_CITY || '郑州';
const WEATHER_LAT = Number(process.env.WEATHER_LAT || 34.7466);
const WEATHER_LON = Number(process.env.WEATHER_LON || 113.6254);
const WMO_TEXT = {
  0: '晴', 1: '少云', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
  51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 56: '冻雨', 57: '冻雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '阵雨', 81: '阵雨', 82: '强阵雨', 85: '阵雪', 86: '阵雪',
  95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '雷暴',
};
const suggestCache = new Map();
const weatherCache = new Map();
const geocodeCache = new Map();
const ARCHIVE_JSON = 'https://bing.npanuhin.me/CN-zh.json';
let archiveCache = { at: 0, images: [] };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 必应“每日一图”的日期标签比国内自然日慢一天（16:00 UTC 换图），
// 所以不比对日期，直接按“上一次成功刷新”的时长来轮询。
const REFRESH_AFTER = 2 * 60 * 60 * 1000;

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
]);

let state = { updatedAt: null, today: null, images: [] };
let db = null;
const CAL_APP = path.join(ROOT, 'bin', 'CalendarBridge.app');
const CAL_OUT = path.join(DATA_DIR, 'calendar.json');
let calCache = { at: 0, data: null };
let refreshing = null;
let manifest = { items: {} };
let manifestMtime = 0;

/* ---------- 工具 ---------- */

const pad = (n) => String(n).padStart(2, '0');

const ENTITIES = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const decodeEntities = (s) => String(s || '').replace(/&(amp|quot|#39|lt|gt|nbsp);/g, (m) => ENTITIES[m] || m);

async function request(url, { as = 'json', timeout = 15000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (as === 'json') return await res.json();
    if (as === 'buffer') return Buffer.from(await res.arrayBuffer());
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 隐私边界 ---------- */

function isLocalRequest(req) {
  const ip = (req.socket && req.socket.remoteAddress) || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function sensitiveAllowed(req) {
  return isLocalRequest(req) || process.env.ALLOW_REMOTE_SENSITIVE === '1';
}

function nextRepeatDay(baseKey, repeat) {
  const [y, m, d] = baseKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let guard = 0;
  do {
    if (repeat === 'daily') date.setDate(date.getDate() + 1);
    else if (repeat === 'weekly') date.setDate(date.getDate() + 7);
    else {
      const day = date.getDate();
      date.setMonth(date.getMonth() + 1);
      if (date.getDate() !== day) date.setDate(0);
    }
    guard += 1;
  } while (date <= todayStart && guard < 400);
  return todayKey(date);
}

/* ---------- 本机日历（EventKit） ---------- */

function notifyTodo(text, dueTime, late) {
  const body = late ? `${dueTime} 已到时间：${text}` : `${dueTime} 即将开始：${text}`;
  const safe = body.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  execFile('osascript', ['-e', `display notification "${safe}" with title "今日待办"`], () => {});
}

function checkTodoNotifications() {
  if (!db) return 0;
  const today = todayKey();
  const rows = db.prepare('SELECT id, text, due_time FROM todos WHERE done = 0 AND notified = 0 AND due_day = ? AND due_time IS NOT NULL').all(today);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let count = 0;
  for (const row of rows) {
    const [hh, mm] = String(row.due_time).split(':').map(Number);
    const dueMin = hh * 60 + mm;
    const diff = dueMin - nowMin;
    if (diff <= 5 && diff >= -120) {
      notifyTodo(row.text, row.due_time, diff < 0);
      db.prepare('UPDATE todos SET notified = 1 WHERE id = ?').run(row.id);
      count += 1;
    }
  }
  return count;
}

function readCalendarFile() {
  try {
    return JSON.parse(fs.readFileSync(CAL_OUT, 'utf8'));
  } catch {
    return null;
  }
}

function runCalendarBridge(days = 30) {
  return new Promise((resolve) => {
    execFile('/usr/bin/open', ['-W', '-n', '-a', CAL_APP, '--args', CAL_OUT, String(days)], { timeout: 20000 }, (err) => {
      const data = readCalendarFile();
      if (data) return resolve(data);
      resolve({ ok: false, error: err ? err.message : 'no-data' });
    });
  });
}

function completeReminder(id) {
  return new Promise((resolve) => {
    const out = path.join(DATA_DIR, 'reminder-complete.json');
    try { fs.unlinkSync(out); } catch { /* 无旧文件 */ }
    execFile('/usr/bin/open', ['-W', '-n', '-a', CAL_APP, '--args', '--complete', id, out], { timeout: 15000 }, () => {
      try {
        resolve(JSON.parse(fs.readFileSync(out, 'utf8')));
      } catch {
        resolve({ ok: false, error: 'no-data' });
      }
    });
  });
}

async function getCalendar() {
  if (calCache.data && Date.now() - calCache.at < 5 * 60 * 1000) return calCache.data;

  let fresh = false;
  try {
    fresh = Date.now() - fs.statSync(CAL_OUT).mtimeMs < 5 * 60 * 1000;
  } catch {
    fresh = false;
  }
  if (fresh) {
    const data = readCalendarFile();
    if (data) {
      calCache = { at: Date.now(), data };
      return data;
    }
  }

  const data = await runCalendarBridge(30);
  if (data && data.ok) calCache = { at: Date.now(), data };
  else {
    const fallback = readCalendarFile();
    if (fallback) return fallback;
  }
  return data;
}

/* ---------- 待办（SQLite） ---------- *//* ---------- 待办（SQLite） ---------- */

function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function initDb() {
  db = new DatabaseSync(path.join(DATA_DIR, 'portal.db'));
  db.exec('PRAGMA journal_mode=WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS todos (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL,
    day TEXT NOT NULL,
    done_day TEXT
  )`);
  const cols = db.prepare('PRAGMA table_info(todos)').all().map((c) => c.name);
  const migrations = [
    ['due_time', 'ALTER TABLE todos ADD COLUMN due_time TEXT'],
    ['due_day', 'ALTER TABLE todos ADD COLUMN due_day TEXT'],
    ['repeat', 'ALTER TABLE todos ADD COLUMN repeat TEXT'],
    ['parent_id', 'ALTER TABLE todos ADD COLUMN parent_id TEXT'],
    ['notified', 'ALTER TABLE todos ADD COLUMN notified INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [name, ddl] of migrations) {
    if (!cols.includes(name)) db.exec(ddl);
  }
  db.exec('UPDATE todos SET due_day = day WHERE due_day IS NULL');
}

function pruneTodos() {
  if (!db) return;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 7);
  db.prepare('DELETE FROM todos WHERE done = 1 AND done_day IS NOT NULL AND done_day < ?').run(todayKey(cutoff));
}

function rowToTodo(row) {
  return {
    id: row.id,
    text: row.text,
    done: !!row.done,
    created: Number(row.created),
    day: row.day,
    doneDay: row.done_day || null,
    dueTime: row.due_time || null,
    dueDay: row.due_day || row.day || null,
    repeat: row.repeat || null,
    parentId: row.parent_id || null,
  };
}

function listTodos() {
  if (!db) return [];
  pruneTodos();
  return db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos ORDER BY created ASC').all().map(rowToTodo);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/* ---------- 搜索联想 & 天气 ---------- */

async function fetchSuggest(engine, q) {
  const key = `${engine}|${q}`;
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.items;

  let items = [];
  if (engine === 'baidu') {
    const j = await request(`https://www.baidu.com/sugrec?pre=1&p=3&ie=utf-8&json=1&prod=pc&wd=${encodeURIComponent(q)}`, { timeout: 5000 });
    items = (j.g || []).map((x) => x.q);
  } else if (engine === 'bing') {
    const j = await request(`https://api.bing.com/qsonhs.aspx?type=cb&q=${encodeURIComponent(q)}`, { timeout: 5000 });
    items = ((j.AS && j.AS.Results && j.AS.Results[0] && j.AS.Results[0].Suggests) || []).map((x) => x.Txt);
  } else if (engine === 'google') {
    const j = await request(`https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`, { timeout: 5000 });
    items = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
  }

  items = [...new Set(
    items.map((x) => String(x || '').trim()).filter((x) => x && x !== q),
  )].slice(0, 8);

  suggestCache.set(key, { at: Date.now(), items });
  if (suggestCache.size > 300) suggestCache.delete(suggestCache.keys().next().value);
  return items;
}

const IAQI_PM25 = [[0, 35, 0, 50], [35, 75, 50, 100], [75, 115, 100, 150], [115, 150, 150, 200], [150, 250, 200, 300], [250, 350, 300, 400], [350, 500, 400, 500]];
const IAQI_PM10 = [[0, 50, 0, 50], [50, 150, 50, 100], [150, 250, 100, 150], [250, 350, 150, 200], [350, 420, 200, 300], [420, 500, 300, 400], [500, 600, 400, 500]];

function iaqi(value, table) {
  if (!Number.isFinite(value)) return null;
  for (const [lo, hi, ilo, ihi] of table) {
    if (value <= hi) return Math.round(ilo + ((value - lo) / (hi - lo)) * (ihi - ilo));
  }
  return 500;
}

function chinaAqi(pm25, pm10) {
  const a = iaqi(pm25, IAQI_PM25);
  const b = iaqi(pm10, IAQI_PM10);
  if (a == null && b == null) return null;
  return Math.max(a || 0, b || 0);
}

function aqiLevel(aqi) {
  if (aqi == null) return '';
  if (aqi <= 50) return '优';
  if (aqi <= 100) return '良';
  if (aqi <= 150) return '轻度污染';
  if (aqi <= 200) return '中度污染';
  if (aqi <= 300) return '重度污染';
  return '严重污染';
}

async function reverseCity(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = geocodeCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 60 * 60 * 1000) return hit.city;
  try {
    const j = await request(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&accept-language=zh`,
      { timeout: 6000, headers: { 'user-agent': 'rgs-portal/1.0 (local personal site)' } },
    );
    const a = j.address || {};
    const city = a.city || a.town || a.county || a.state || '';
    if (city) geocodeCache.set(key, { at: Date.now(), city });
    return city;
  } catch (err) {
    console.warn(`[定位] 反查城市失败：${err.message}`);
    return '';
  }
}

async function getWeather({ lat, lon, city, force } = {}) {
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const useLat = hasCoords ? lat : WEATHER_LAT;
  const useLon = hasCoords ? lon : WEATHER_LON;
  const key = `${useLat.toFixed(2)},${useLon.toFixed(2)}`;

  const hit = weatherCache.get(key);
  if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${useLat}&longitude=${useLon}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
      '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
      '&daily=temperature_2m_max,temperature_2m_min' +
      '&timezone=Asia%2FShanghai&forecast_days=2';
    const j = await request(url, { timeout: 8000 });

    const cur = j.current || {};
    const hourly = j.hourly || {};
    const daily = j.daily || {};
    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const now = new Date();
    const nowHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours());

    let start = times.findIndex((t) => new Date(t) >= nowHour);
    if (start < 0) start = 0;

    const hours = times.slice(start, start + 12).map((t, i) => {
      const idx = start + i;
      const code = Number(hourly.weather_code && hourly.weather_code[idx]);
      return {
        time: t,
        hour: new Date(t).getHours(),
        temp: Math.round(Number(hourly.temperature_2m && hourly.temperature_2m[idx])),
        code,
        text: WMO_TEXT[code] || '—',
        pop: hourly.precipitation_probability ? hourly.precipitation_probability[idx] : null,
        isDay: hourly.is_day ? hourly.is_day[idx] === 1 : true,
      };
    });

    let air = null;
    try {
      const aq = await request(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${useLat}&longitude=${useLon}` +
          '&current=us_aqi,pm2_5,pm10&timezone=Asia%2FShanghai',
        { timeout: 6000 },
      );
      const c = aq.current || {};
      const pm25 = Number(c.pm2_5);
      const pm10 = Number(c.pm10);
      const aqi = chinaAqi(pm25, pm10);
      air = {
        aqi,
        level: aqiLevel(aqi),
        pm25: Number.isFinite(pm25) ? Math.round(pm25) : null,
        pm10: Number.isFinite(pm10) ? Math.round(pm10) : null,
        us: Number.isFinite(Number(c.us_aqi)) ? Math.round(Number(c.us_aqi)) : null,
      };
    } catch (err) {
      console.warn(`[空气] 获取失败：${err.message}`);
    }

    const cityName = city || (hasCoords ? await reverseCity(useLat, useLon) : WEATHER_CITY);
    const code = Number(cur.weather_code);
    const data = {
      ok: true,
      city: cityName || '当前位置',
      temp: Math.round(Number(cur.temperature_2m)),
      code,
      text: WMO_TEXT[code] || '—',
      apparent: Math.round(Number(cur.apparent_temperature)),
      humidity: Math.round(Number(cur.relative_humidity_2m)),
      wind: Math.round(Number(cur.wind_speed_10m)),
      high: Math.round(Number(daily.temperature_2m_max && daily.temperature_2m_max[0])),
      low: Math.round(Number(daily.temperature_2m_min && daily.temperature_2m_min[0])),
      hours,
      air,
      lat: useLat,
      lon: useLon,
      updatedAt: new Date().toISOString(),
    };

    weatherCache.set(key, { at: Date.now(), data });
    if (weatherCache.size > 50) weatherCache.delete(weatherCache.keys().next().value);
    return data;
  } catch (err) {
    console.warn(`[天气] 获取失败：${err.message}`);
    return { ok: false, city: city || WEATHER_CITY };
  }
}

/* ---------- 壁纸 ---------- */

function imagePath(iso) {
  return path.join(WALL_DIR, `${iso}.jpg`);
}

// 归档目录里最新一张可用图的日期（>20KB 才算数）：本地已有的图不能被数据源「回退」覆盖
async function latestLocalIso() {
  let names;
  try {
    names = await fsp.readdir(WALL_DIR);
  } catch {
    return null;
  }
  const isos = names
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jpg$/.test(name))
    .map((name) => name.slice(0, 10))
    .sort()
    .reverse();
  for (const iso of isos) {
    const st = await fsp.stat(imagePath(iso)).catch(() => null);
    if (st && st.size > 20000) return iso;
  }
  return null;
}

// 本地已有、但数据源这次没给到的日期：补一条元数据，标题优先取清单，其次归档源
async function localEntry(iso) {
  await loadManifest();
  const own = (manifest.items && manifest.items[iso]) || {};
  const ref = archiveCache.images.find((e) => e && String(e.date) === iso) || {};
  return {
    date: iso.replaceAll('-', ''),
    iso,
    title: own.title || (ref.title ? decodeEntities(ref.title).trim() : '') || `${iso} 必应壁纸`,
    copyright: own.copyright || (ref.copyright ? decodeEntities(ref.copyright).trim() : ''),
    url: String(ref.bing_url || '').replace(/^http:/, 'https:'),
    host: 'https://www.bing.com',
    source: 'local',
  };
}

function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xda || marker === 0xd9) break;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

// 只读文件头判断是不是 4K，避免为了得知尺寸把几 MB 的图读进内存
async function isHighRes(file) {
  try {
    const fh = await fsp.open(file, 'r');
    const st = await fh.stat();
    const size = Math.min(524288, st.size);
    const buf = Buffer.alloc(size);
    await fh.read(buf, 0, size, 0);
    await fh.close();
    const dim = jpegSize(buf);
    return Boolean(dim && dim.width >= 3000);
  } catch {
    return false;
  }
}

function shiftIso(startdate, days) {
  const d = new Date(Date.UTC(Number(startdate.slice(0, 4)), Number(startdate.slice(4, 6)) - 1, Number(startdate.slice(6, 8))));
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// 归档源：带一年以上历史、直接给 UHD 直链；国内可访问，按“本地日期”标注
async function fetchFromArchive(count, force = false) {
  const now = Date.now();
  let items;
  if (!force && archiveCache.images.length && now - archiveCache.at < 6 * 3600 * 1000) {
    items = archiveCache.images;
  } else {
    const raw = await request(ARCHIVE_JSON, { as: 'json', timeout: 30000 });
    if (!Array.isArray(raw) || !raw.length) throw new Error('归档数据为空');
    items = raw;
    archiveCache = { at: now, images: raw };
  }

  const picked = items
    .filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(String(e.date || '')) && e.bing_url)
    .slice(-count);
  if (!picked.length) throw new Error('归档里没有可用记录');

  return picked.reverse().map((e) => ({
    date: String(e.date).replaceAll('-', ''),
    iso: String(e.date),
    title: decodeEntities(e.title).trim(),
    copyright: decodeEntities(e.copyright).trim(),
    url: String(e.bing_url).replace(/^http:/, 'https:'),
    host: 'https://www.bing.com',
    source: 'archive',
  }));
}

// 官方兜底：只给最近 8 天，日期按本地日（startdate + 1），图片改取 UHD
async function fetchOfficial(count) {
  let lastError;
  for (const host of BING_HOSTS) {
    try {
      const data = await request(`${host}/HPImageArchive.aspx?format=js&idx=0&n=${count}&mkt=zh-CN`);
      const images = (data.images || [])
        .map((im) => {
          const date = String(im.startdate || '');
          if (date.length !== 8 || !im.urlbase) return null;
          const base = new URL(im.urlbase, host).href;
          return {
            date,
            iso: shiftIso(date, 1),
            title: decodeEntities(im.title).trim(),
            copyright: decodeEntities(im.copyright).trim(),
            url: `${base}_UHD.jpg`,
            urlbase: base,
            host,
            source: 'official',
          };
        })
        .filter(Boolean);
      if (!images.length) throw new Error('接口返回空列表');
      return images;
    } catch (err) {
      lastError = err;
      console.warn(`[壁纸] ${host} 不可用：${err.message}`);
    }
  }
  throw lastError || new Error('必应壁纸接口不可用');
}

async function loadManifest() {
  try {
    const st = await fsp.stat(MANIFEST_FILE);
    if (st.mtimeMs === manifestMtime) return;
    const raw = JSON.parse(await fsp.readFile(MANIFEST_FILE, 'utf8'));
    manifest = raw && typeof raw === 'object' && raw.items ? raw : { items: {} };
    manifestMtime = st.mtimeMs;
    console.log(`[归档] 清单 ${Object.keys(manifest.items).length} 条`);
  } catch {
    /* 还没有清单，正常 */
  }
}

// 归档里全部日期的元数据（新 → 旧）；标题优先取清单，其次必应中文归档
function archiveItems(files) {
  const cn = new Map();
  for (const e of archiveCache.images) {
    if (e && e.date) {
      cn.set(String(e.date), {
        title: decodeEntities(e.title).trim(),
        copyright: decodeEntities(e.copyright).trim(),
      });
    }
  }

  return files
    .slice()
    .reverse()
    .map((name) => {
      const iso = name.slice(0, 10);
      const own = manifest.items[iso] || {};
      const ref = cn.get(iso) || {};
      return {
        iso,
        title: own.title || ref.title || `${iso} 必应壁纸`,
        copyright: own.copyright || ref.copyright || '',
      };
    });
}

async function fetchArchive(count = 8) {
  // 归档缓存里没有本地已有的最新日期 → 说明缓存放旧了（归档源当天常滞后），强制重取一次
  const localLatest = await latestLocalIso();
  const cacheStale = Boolean(localLatest) && !archiveCache.images.some((e) => e && String(e.date) === localLatest);
  const [archiveRes, officialRes] = await Promise.allSettled([
    fetchFromArchive(count, cacheStale),
    fetchOfficial(count),
  ]);
  const archive = archiveRes.status === 'fulfilled' ? archiveRes.value : [];
  const official = officialRes.status === 'fulfilled' ? officialRes.value : [];

  if (!archive.length && !official.length) {
    throw new Error('归档源与官方接口均不可用');
  }

  // 合并两边，按日期取最新的几天：官方接口通常最快拿到当天，归档源补齐历史
  const seen = new Set();
  return [...official, ...archive]
    .filter((im) => {
      if (!im || !im.iso || seen.has(im.iso)) return false;
      seen.add(im.iso);
      return true;
    })
    .sort((a, b) => b.iso.localeCompare(a.iso))
    .slice(0, count);
}

function imageCandidates(im) {
  const urls = [];
  if (im.url) urls.push(im.url);
  if (im.urlbase) urls.push(`${im.urlbase}_UHD.jpg`);
  for (const u of [...urls]) {
    if (u.includes('_UHD.jpg')) urls.push(u.replace('_UHD.jpg', '_1920x1080.jpg'));
  }
  return [...new Set(urls)];
}

const imageLocks = new Map();

// 下载失败后的冷却：不让每个请求都重跑一整轮（2 个候选 × 2 次 × 60s ≈ 4 分钟）
const UPGRADE_COOLDOWN = 10 * 60 * 1000; // 本地已有图、只差 4K：10 分钟内不再重试
const MISSING_COOLDOWN = 2 * 60 * 1000; // 本地缺图：2 分钟内不再重试
const GRACE_MS = 3000; // 本地缺图时最多等这么久，等不到就交给后台
const downloadFailedAt = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function inCooldown(file, usable) {
  const at = downloadFailedAt.get(file);
  if (!at) return false;
  return Date.now() - at < (usable ? UPGRADE_COOLDOWN : MISSING_COOLDOWN);
}

async function ensureImage(im) {
  const file = imagePath(im.iso);
  if (imageLocks.has(file)) return imageLocks.get(file);
  const task = ensureImageInner(im).finally(() => imageLocks.delete(file));
  imageLocks.set(file, task);
  return task;
}

// 起一个后台下载任务（冷却中返回 null）；调用方自己决定要不要等一小会儿
function startDownload(im, usable) {
  const file = imagePath(im.iso);
  if (inCooldown(file, usable)) return null;
  const task = ensureImage(im);
  task.catch((err) => console.warn(`[壁纸] 后台取图 ${im.iso} 失败：${err.message}`));
  return task;
}

// 后台并行升级 4K：请求路径绝不等它
function upgradeInBackground(im, usable) {
  startDownload(im, usable);
}

async function ensureImageInner(im) {
  const file = imagePath(im.iso);
  const existing = await fsp.stat(file).catch(() => null);
  const usable = Boolean(existing && existing.size > 20000);

  if (usable && (await isHighRes(file))) return file;
  if (inCooldown(file, usable)) {
    if (usable) return file;
    throw new Error('下载冷却中');
  }

  await fsp.mkdir(WALL_DIR, { recursive: true });

  let lastError;
  for (const url of imageCandidates(im)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const buf = await request(url, { as: 'buffer', timeout: 60000 });
        if (!buf || buf.length < 30000) throw new Error('图片数据异常');
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        await fsp.writeFile(tmp, buf);
        await fsp.rename(tmp, file);
        const dim = jpegSize(buf);
        const spec = dim ? `${dim.width}×${dim.height}` : '';
        console.log(`[壁纸] 已缓存 ${im.iso}.jpg（${spec} ${(buf.length / 1048576).toFixed(1)} MB）`);
        if (dim && dim.width >= 3000) {
          downloadFailedAt.delete(file);
        } else {
          // 只拿到兜底图：记冷却，别让下一个请求又去重下 4K
          downloadFailedAt.set(file, Date.now());
        }
        return file;
      } catch (err) {
        lastError = err;
        if (attempt === 0) await sleep(700);
      }
    }
  }

  downloadFailedAt.set(file, Date.now());
  if (usable) return file; // 拿不到 4K 时保留旧图
  throw lastError || new Error('下载失败');
}

async function countImages() {
  try {
    const files = await fsp.readdir(WALL_DIR);
    return files.filter((name) => /^\d{4}-\d{2}-\d{2}\.jpg$/.test(name)).length;
  } catch {
    return 0;
  }
}

async function resolveWallDir() {
  try {
    await fsp.mkdir(WALL_DIR, { recursive: true });
    const probe = path.join(WALL_DIR, `.write-test-${process.pid}`);
    await fsp.writeFile(probe, '');
    await fsp.rm(probe, { force: true });
  } catch (err) {
    console.warn(`[壁纸] ${WALL_DIR} 不可写（${err.code || err.message}），退回 ${FALLBACK_WALL_DIR}`);
    WALL_DIR = FALLBACK_WALL_DIR;
    await fsp.mkdir(WALL_DIR, { recursive: true });
  }
  console.log(`[壁纸] 归档目录：${WALL_DIR}（已有 ${await countImages()} 张）`);
}

// 把这次列表里还没落盘的图补齐：服务停过几天也能把漏掉的日子找回来
async function archiveMissing(images) {
  let added = 0;
  for (const im of images) {
    try {
      const file = imagePath(im.iso);
      const st = await fsp.stat(file).catch(() => null);
      const usable = Boolean(st && st.size > 20000);
      if (usable && (await isHighRes(file))) continue;
      if (inCooldown(file, usable)) continue; // 冷却中：留给后台，不重复发起整轮下载
      await ensureImage(im);
      added += 1;
    } catch (err) {
      console.warn(`[壁纸] 归档 ${im.iso} 失败：${err.message}`);
    }
  }
  if (added) console.log(`[壁纸] 本次归档 ${added} 张 → ${WALL_DIR}`);
  return added;
}

async function refreshWallpaper(count = 8) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    let images = await fetchArchive(count);

    // 只前进不后退：数据源抽风（官方接口超时、归档源滞后）时，本地已有的更新日期不能被覆盖回昨天
    const localLatest = await latestLocalIso();
    if (localLatest && (!images.length || localLatest > images[0].iso)) {
      const entry = await localEntry(localLatest);
      images = [entry, ...images.filter((im) => im.iso !== localLatest)].slice(0, count);
      console.log(`[壁纸] 本地已有 ${localLatest}，数据源滞后，保留本地最新一天`);
    }

    state = { updatedAt: new Date().toISOString(), today: images[0].iso, images };
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.writeFile(META_FILE, JSON.stringify(state, null, 2), 'utf8');
    console.log(`[壁纸] ${images.length} 天就绪 · 今日 ${images[0].iso} · ${images[0].title || '未命名'}`);
    archiveMissing(images).catch((err) => console.warn(`[壁纸] 归档失败：${err.message}`));
    return state;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function loadCachedMeta() {
  try {
    const cached = JSON.parse(await fsp.readFile(META_FILE, 'utf8'));
    if (Array.isArray(cached?.images) && cached.images.length) {
      state = cached;
      console.log(`[壁纸] 读到本地记录：${cached.images.length} 天（今日 ${cached.today}）`);
    }
  } catch {
    /* 首次运行没有缓存，正常 */
  }
}

/* ---------- HTTP ---------- */

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(text);
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
  });
  res.end(data);
}

async function sendFile(res, file, cache = 'no-store') {
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'content-type': MIME.get(path.extname(file).toLowerCase()) || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': cache,
    });
    fs.createReadStream(file).pipe(res);
  } catch {
    sendText(res, 404, 'Not Found');
  }
}

// 归档目录的 mtime 当内容版本：文件被替换/新增后 URL 跟着变，避免浏览器拿旧缓存
async function wallVersion() {
  try {
    const st = await fsp.stat(WALL_DIR);
    return String(Math.floor(st.mtimeMs));
  } catch {
    return '';
  }
}

// 壁纸单独一套缓存策略：no-cache + ETag，内容变了也能立刻感知；
// 配合前端 ?v= 版本号，旧的 max-age 缓存不会再被用到
async function sendWallpaper(req, res, file) {
  const st = await fsp.stat(file);
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache' });
    return res.end();
  }
  res.writeHead(200, {
    'content-type': 'image/jpeg',
    'content-length': st.size,
    'cache-control': 'no-cache',
    etag,
    'last-modified': st.mtime.toUTCString(),
  });
  fs.createReadStream(file).pipe(res);
}

function publicState() {
  return {
    today: state.today,
    updatedAt: state.updatedAt,
    images: (state.images || []).map(({ iso, date, title, copyright }) => ({ iso, date, title, copyright })),
  };
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');

  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }
  const pathname = decodeURIComponent(url.pathname);

  try {
    if (pathname === '/api/suggest') {
      const engine = String(url.searchParams.get('engine') || 'baidu');
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 64);
      if (!q || !['baidu', 'bing', 'google'].includes(engine)) return sendJson(res, 200, { items: [] });
      try {
        return sendJson(res, 200, { items: await fetchSuggest(engine, q) });
      } catch (err) {
        return sendJson(res, 200, { items: [], error: 'unavailable' });
      }
    }

    if (pathname === '/api/weather') {
      const force = url.searchParams.get('fresh') === '1';
      const latRaw = url.searchParams.get('lat');
      const lonRaw = url.searchParams.get('lon');
      const city = String(url.searchParams.get('city') || '').slice(0, 40);
      const lat = latRaw === null ? NaN : Number(latRaw);
      const lon = lonRaw === null ? NaN : Number(lonRaw);
      return sendJson(res, 200, await getWeather({ lat, lon, city, force }));
    }

    if (pathname === '/api/capabilities') {
      const local = isLocalRequest(req);
      return sendJson(res, 200, {
        local,
        todos: local || process.env.ALLOW_REMOTE_SENSITIVE === '1',
        calendar: local || process.env.ALLOW_REMOTE_SENSITIVE === '1',
      });
    }

    if (pathname === '/healthz') {
      const files = (await fsp.readdir(WALL_DIR).catch(() => []))
        .filter((name) => /^\d{4}-\d{2}-\d{2}\.jpg$/.test(name));
      return sendJson(res, 200, {
        ok: true,
        app: APP_VERSION,
        pid: process.pid,
        uptimeSec: Math.round(process.uptime()),
        today: state.today,
        images: state.images.length,
        archive: files.length,
        version: await wallVersion(),
      });
    }

    if ((pathname.startsWith('/api/todos') || pathname.startsWith('/api/calendar') || pathname.startsWith('/api/reminders')) && !sensitiveAllowed(req)) {
      return sendJson(res, 403, { error: 'local-only' });
    }

    const reminderMatch = pathname.match(/^\/api\/reminders\/([A-Za-z0-9-]+)\/complete$/);
    if (reminderMatch && req.method === 'POST') {
      const result = await completeReminder(reminderMatch[1]);
      if (result && result.ok) calCache = { at: 0, data: null };
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/calendar' && req.method === 'GET') {
      return sendJson(res, 200, await getCalendar());
    }

    if (pathname === '/api/calendar/request' && req.method === 'POST') {
      const data = await runCalendarBridge(30);
      if (data && data.ok) calCache = { at: Date.now(), data };
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/todos/notify-check' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, notified: checkTodoNotifications() });
    }

    if (pathname === '/api/todos' && req.method === 'GET') {
      return sendJson(res, 200, { items: listTodos() });
    }

    if (pathname === '/api/todos' && req.method === 'POST') {
      if (!db) return sendJson(res, 503, { error: '数据库不可用' });
      const body = await readBody(req);
      const text = String(body.text || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      if (!text) return sendJson(res, 400, { error: '内容为空' });
      const rawTime = String(body.time || '').trim();
      const dueTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : null;
      const rawDay = String(body.dueDay || '').trim();
      const dueDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : todayKey();
      const id = crypto.randomUUID();
      const created = Date.now();
      const repeat = ['daily', 'weekly', 'monthly'].includes(String(body.repeat || '')) ? String(body.repeat) : null;
      db.prepare('INSERT INTO todos (id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id, notified) VALUES (?, ?, 0, ?, ?, NULL, ?, ?, ?, NULL, 0)')
        .run(id, text, created, todayKey(), dueTime, dueDay, repeat);
      const row = db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos WHERE id = ?').get(id);
      return sendJson(res, 201, { item: rowToTodo(row) });
    }

    if (pathname === '/api/todos/clear-done' && req.method === 'POST') {
      if (!db) return sendJson(res, 503, { error: '数据库不可用' });
      const info = db.prepare('DELETE FROM todos WHERE done = 1').run();
      return sendJson(res, 200, { ok: true, removed: Number(info.changes || 0) });
    }

    if (pathname === '/api/todos/import' && req.method === 'POST') {
      if (!db) return sendJson(res, 503, { error: '数据库不可用' });
      const body = await readBody(req);
      const items = Array.isArray(body.items) ? body.items : [];
      let added = 0;
      const insert = db.prepare('INSERT OR IGNORE INTO todos (id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id, notified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)');
      for (const item of items.slice(0, 200)) {
        const text = String((item && item.text) || '').trim().slice(0, 120);
        if (!text) continue;
        const id = String((item && item.id) || crypto.randomUUID());
        const done = item && item.done ? 1 : 0;
        const created = Number(item && item.created) || Date.now();
        const day = String((item && item.day) || todayKey()).slice(0, 10);
        const doneDay = item && item.doneDay ? String(item.doneDay).slice(0, 10) : null;
        const rawTime = String((item && item.dueTime) || '');
        const dueTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : null;
        const rawDueDay = String((item && item.dueDay) || day || todayKey()).slice(0, 10);
        const dueDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDueDay) ? rawDueDay : todayKey();
        const repeat = ['daily', 'weekly', 'monthly'].includes(String((item && item.repeat) || '')) ? String(item.repeat) : null;
        const parentId = item && item.parentId ? String(item.parentId) : null;
        const info = insert.run(id, text, done, created, day, doneDay, dueTime, dueDay, repeat, parentId);
        if (info.changes) added += 1;
      }
      return sendJson(res, 200, { ok: true, added });
    }

    const todoMatch = pathname.match(/^\/api\/todos\/([A-Za-z0-9-]+)(\/toggle|\/update)?$/);
    if (todoMatch) {
      if (!db) return sendJson(res, 503, { error: '数据库不可用' });
      const id = todoMatch[1];
      const row = db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: '未找到待办' });

      if (todoMatch[2] === '/toggle' && req.method === 'POST') {
        const done = row.done ? 0 : 1;
        const doneDay = done ? todayKey() : null;

        let next = null;
        if (done && row.repeat) {
          const existing = db.prepare('SELECT id FROM todos WHERE parent_id = ? AND done = 0').get(id);
          if (!existing) {
            const base = row.due_day || todayKey();
            const nextDay = nextRepeatDay(base, row.repeat);
            const nextId = crypto.randomUUID();
            db.prepare('INSERT INTO todos (id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id, notified) VALUES (?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, 0)')
              .run(nextId, row.text, Date.now(), todayKey(), row.due_time, nextDay, row.repeat, id);
            next = db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos WHERE id = ?').get(nextId);
          }
        }
        if (!done) {
          db.prepare('DELETE FROM todos WHERE parent_id = ? AND done = 0').run(id);
        }

        db.prepare('UPDATE todos SET done = ?, done_day = ? WHERE id = ?').run(done, doneDay, id);
        const updated = db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos WHERE id = ?').get(id);
        return sendJson(res, 200, { item: rowToTodo(updated), next: next ? rowToTodo(next) : null });
      }

      if (todoMatch[2] === '/update' && req.method === 'POST') {
        const body = await readBody(req);
        const text = String(body.text || '').trim().replace(/\s+/g, ' ').slice(0, 120);
        if (!text) return sendJson(res, 400, { error: '内容为空' });
        const rawTime = String(body.time || '').trim();
        const dueTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : null;
        const repeat = ['daily', 'weekly', 'monthly'].includes(String(body.repeat || '')) ? String(body.repeat) : null;
        const rawDay = String(body.dueDay || '').trim();
        const dueDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : row.due_day;
        db.prepare('UPDATE todos SET text = ?, due_time = ?, due_day = ?, repeat = ?, notified = 0 WHERE id = ?').run(text, dueTime, dueDay, repeat, id);
        db.prepare('UPDATE todos SET text = ?, due_time = ?, repeat = ? WHERE parent_id = ? AND done = 0').run(text, dueTime, repeat, id);
        const updated = db.prepare('SELECT id, text, done, created, day, done_day, due_time, due_day, repeat, parent_id FROM todos WHERE id = ?').get(id);
        return sendJson(res, 200, { item: rowToTodo(updated) });
      }

      if (!todoMatch[2] && req.method === 'DELETE') {
        db.prepare('DELETE FROM todos WHERE id = ?').run(id);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (pathname === '/api/wallpapers') {
      if (!state.images.length) await refreshWallpaper().catch(() => {});
      const payload = publicState();
      payload.version = await wallVersion();
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/wallpaper') {
      const iso = url.searchParams.get('date');
      const im = state.images.find((x) => x.iso === iso) || state.images[0];
      if (!im) return sendJson(res, 404, { error: '暂无壁纸' });
      return sendJson(res, 200, { ...im, url: undefined, host: undefined });
    }

    if (pathname === '/api/archive') {
      const files = (await fsp.readdir(WALL_DIR).catch(() => []))
        .filter((name) => /^\d{4}-\d{2}-\d{2}\.jpg$/.test(name))
        .sort();
      const payload = {
        dir: WALL_DIR,
        count: files.length,
        first: files.length ? files[0].slice(0, 10) : null,
        last: files.length ? files[files.length - 1].slice(0, 10) : null,
        version: await wallVersion(),
      };
      if (url.searchParams.get('full') === '1') {
        if (!archiveCache.images.length) await fetchFromArchive(1).catch(() => {});
        await loadManifest();
        payload.items = archiveItems(files);
      }
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/refresh') {
      const s = await refreshWallpaper();
      return sendJson(res, 200, { ok: true, today: s.today, count: s.images.length });
    }

    const wall = pathname.match(/^\/wallpaper\/(\d{4}-\d{2}-\d{2})\.jpg$/);
    if (wall) {
      const iso = wall[1];
      const im = state.images.find((x) => x.iso === iso);
      const file = imagePath(iso);
      const st = await fsp.stat(file).catch(() => null);

      // 本地有图先给图：请求绝不等下载；不是 4K 就丢给后台并行升级
      if (st && st.size > 20000) {
        if (im && !(await isHighRes(file))) upgradeInBackground(im, true);
        return await sendWallpaper(req, res, file);
      }

      // 本地缺图：后台并行下载，只给 3 秒宽限；等不到就 404，前端自己会重试
      if (im) {
        const task = startDownload(im, false);
        const ready = task ? await Promise.race([task.catch(() => null), sleep(GRACE_MS)]) : null;
        if (ready) return await sendWallpaper(req, res, ready);
        return sendText(res, 404, '壁纸下载中');
      }

      // 不在最近 8 天里，归档目录里也没有
      return sendText(res, 404, '该日期没有壁纸');
    }

    if (pathname === '/favicon.ico') return sendText(res, 204, '');

    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(path.resolve(PUBLIC_DIR) + path.sep)) return sendText(res, 403, 'Forbidden');

    const ext = path.extname(file).toLowerCase();
    const cache = ext === '.html' ? 'no-store' : 'no-cache';
    return await sendFile(res, file, cache);
  } catch (err) {
    console.error('[服务] 请求异常：', err);
    return sendText(res, 500, 'Internal Server Error');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n端口 ${PORT} 已被占用。换个端口：PORT=3100 node server.js\n`);
    process.exit(1);
  }
  throw err;
});

async function boot() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  try {
    initDb();
    console.log(`[待办] SQLite 就绪：${path.join(DATA_DIR, 'portal.db')}`);
  } catch (err) {
    db = null;
    console.warn(`[待办] SQLite 初始化失败：${err.message}`);
  }
  await loadManifest();
  await resolveWallDir();
  await loadCachedMeta();
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  人、工作、生活 · 本地搜索');
    console.log(`  → http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    console.log('');
  });
  refreshWallpaper().catch((err) => console.warn(`[壁纸] 启动刷新失败：${err.message}`));
  checkTodoNotifications();
  setInterval(checkTodoNotifications, 60 * 1000).unref();
  setInterval(() => {
    const age = state.updatedAt ? Date.now() - Date.parse(state.updatedAt) : Infinity;
    if (!refreshing && age > REFRESH_AFTER) {
      refreshWallpaper().catch((err) => console.warn(`[壁纸] 定时刷新失败：${err.message}`));
    }
  }, 15 * 60 * 1000).unref();
}

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[服务] 收到 ${signal}，正在退出`);
  server.close(() => {
    try { db.close(); } catch { /* 已关闭 */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('[未处理拒绝]', err));
process.on('uncaughtException', (err) => {
  console.error('[未捕获异常]', err);
  shutdown('uncaughtException');
});

boot().catch((err) => {
  console.error('启动失败：', err);
  process.exit(1);
});
