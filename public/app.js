'use strict';

/* 「人、工作、生活」— 前端逻辑：引擎切换、搜索跳转、必应壁纸、本地历史 */

const ENGINES = {
  baidu: {
    label: '百度',
    action: '百度一下',
    accent: '#2932e1',
    build: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}&ie=utf-8`,
  },
  bing: {
    label: '必应',
    action: '必应搜索',
    accent: '#0b7a6f',
    build: (q) => `https://cn.bing.com/search?q=${encodeURIComponent(q)}`,
  },
  google: {
    label: 'Google',
    action: 'Google 搜索',
    accent: '#1a73e8',
    build: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  },
};

const ENGINE_ORDER = ['baidu', 'bing', 'google'];
const HKEY = 'rgs.history';
const EKEY = 'rgs.engine';

const $ = (sel) => document.querySelector(sel);
const input = $('#q');
const form = $('#searchForm');
const goBtn = $('#goBtn');
const historyBox = $('#history');
const suggestBox = $('#suggest');
const toastEl = $('#toast');
const bg = $('#bg');
const wallTitle = $('#wallTitle');
const nextWall = $('#nextWall');
const todayEl = $('#today');
const clockEl = $('#clock');
const lunarEl = $('#lunar');
const weatherEl = $('#weather');
const festivalEl = $('#festival');
const eventPanel = $('#eventPanel');
const weatherPanel = $('#weatherPanel');
const lunarPanel = $('#lunarPanel');
const todoBtn = $('#todoBtn');
const todoPanel = $('#todoPanel');
const todoForm = $('#todoForm');
const todoInput = $('#todoInput');
const todoTime = $('#todoTime');
const todoDate = $('#todoDate');
const todoRepeatBtn = $('#todoRepeat');
const todoList = $('#todoList');
const todoBadge = $('#todoBadge');
const todoDot = $('#todoDot');
const todoSearch = $('#todoSearch');
const todoCount = $('#todoCount');
const todoClear = $('#todoClear');
const calBlock = $('#calBlock');
const calList = $('#calList');
const remBlock = $('#remBlock');
const remList = $('#remList');
const remToggle = $('#remToggle');
const remSummary = $('#remSummary');
const flipDateEl = $('#flipDate');
const fdText = $('#fdText');

const state = {
  engine: 'baidu',
  images: [],
  archive: [],
  index: 0,
  today: '',
  currentIso: '',
  wallVersion: '',
  todos: [],
  capabilities: { todos: true, calendar: true },
  remAlert: false,
  loaded: false,
};

/* ---------- 本地存储 ---------- */

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* 隐私模式忽略 */
    }
  },
};

/* ---------- 引擎 ---------- */

function applyEngine(key, { persist = true } = {}) {
  state.engine = ENGINES[key] ? key : 'baidu';
  const engine = ENGINES[state.engine];

  document.body.dataset.engine = state.engine;
  document.documentElement.style.setProperty('--accent', engine.accent);
  goBtn.textContent = engine.action;

  document.querySelectorAll('.engine').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.engine === state.engine));
  });

  if (persist) store.set(EKEY, state.engine);
}

/* ---------- 搜索 ---------- */

function looksLikeUrl(value) {
  if (!value || /\s/.test(value)) return false;
  return /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(:\d{1,5})?(\/\S*)?$/i.test(value);
}

function pushHistory(q) {
  const list = getHistory().filter((item) => item !== q);
  list.unshift(q);
  store.set(HKEY, list.slice(0, 8));
}

function getHistory() {
  const list = store.get(HKEY, []);
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && item) : [];
}

function runSearch(raw) {
  let q = String(raw !== undefined ? raw : input.value).trim();
  if (!q) {
    form.classList.add('shake');
    setTimeout(() => form.classList.remove('shake'), 420);
    input.focus();
    return;
  }

  hideDropdowns();

  let engineKey = state.engine;
  const prefix = q.match(/^!(g|bd|b)\s+(.+)$/i);
  if (prefix) {
    const key = prefix[1].toLowerCase();
    engineKey = key === 'g' ? 'google' : (key === 'bd' ? 'bing' : 'baidu');
    q = prefix[2].trim();
  }

  pushHistory(q);

  if (looksLikeUrl(q)) {
    const href = /^https?:\/\//i.test(q) ? q : `https://${q}`;
    window.open(href, '_blank', 'noopener');
    toast('已按网址打开');
    return;
  }

  window.open(ENGINES[engineKey].build(q), '_blank', 'noopener');
}

/* ---------- 历史下拉 ---------- */

function hideHistory() {
  historyBox.hidden = true;
}

function renderHistory() {
  hideSuggest();
  const all = getHistory();
  const keyword = input.value.trim().toLowerCase();
  const items = (keyword ? all.filter((item) => item.toLowerCase().includes(keyword)) : all).slice(0, 8);

  if (!items.length || (keyword && !items.length)) {
    hideHistory();
    return;
  }

  historyBox.replaceChildren();

  items.forEach((text) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';
    btn.dataset.text = text;

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 7v5l3.2 2M20.5 12a8.5 8.5 0 1 1-2.6-6.1');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    icon.appendChild(path);

    const label = document.createElement('span');
    label.textContent = text;

    btn.append(icon, label);
    btn.addEventListener('mousedown', (event) => event.preventDefault());
    btn.addEventListener('click', () => {
      input.value = text;
      runSearch(text);
    });
    historyBox.appendChild(btn);
  });

  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'history-clear';
  clear.textContent = '清除搜索记录';
  clear.addEventListener('mousedown', (event) => event.preventDefault());
  clear.addEventListener('click', () => {
    store.set(HKEY, []);
    hideDropdowns();
    toast('已清除本地搜索记录');
  });
  historyBox.appendChild(clear);

  historyBox.hidden = false;
}

/* ---------- 搜索联想 ---------- */

let suggestItems = [];
let suggestTimer = 0;
let suggestRid = 0;

function hideSuggest() {
  suggestBox.hidden = true;
  suggestItems = [];
}

function hideDropdowns() {
  hideHistory();
  hideSuggest();
}

function visibleDropdown() {
  if (!suggestBox.hidden) return suggestBox;
  if (!historyBox.hidden) return historyBox;
  return null;
}

function dropdownItems() {
  const box = visibleDropdown();
  return box ? [...box.querySelectorAll('.history-item')] : [];
}

function highlightStep(dir) {
  const items = dropdownItems();
  if (!items.length) return;
  let idx = items.findIndex((el) => el.classList.contains('active'));
  idx = idx < 0 ? (dir > 0 ? 0 : items.length - 1) : (idx + dir + items.length) % items.length;
  items.forEach((el, i) => el.classList.toggle('active', i === idx));
  items[idx].scrollIntoView({ block: 'nearest' });
}

function renderSuggest(items) {
  if (!items || !items.length) {
    hideSuggest();
    return;
  }
  hideHistory();
  suggestBox.replaceChildren();

  items.forEach((text) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';
    btn.dataset.text = text;

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '10.5');
    circle.setAttribute('cy', '10.5');
    circle.setAttribute('r', '6.5');
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', '1.8');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', 'M15.4 15.4 21 21');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1.8');
    line.setAttribute('stroke-linecap', 'round');
    icon.append(circle, line);

    const label = document.createElement('span');
    label.textContent = text;

    btn.append(icon, label);
    btn.addEventListener('mousedown', (event) => event.preventDefault());
    btn.addEventListener('click', () => {
      input.value = text;
      runSearch(text);
    });
    suggestBox.appendChild(btn);
  });

  suggestBox.hidden = false;
}

function scheduleSuggest() {
  const q = input.value.trim();
  clearTimeout(suggestTimer);
  if (!q) {
    hideSuggest();
    return;
  }

  const rid = ++suggestRid;
  suggestTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/suggest?engine=${encodeURIComponent(state.engine)}&q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      const data = await res.json();
      if (rid !== suggestRid || input.value.trim() !== q) return;
      suggestItems = (data.items || []).slice(0, 8);
      if (suggestItems.length) renderSuggest(suggestItems);
      else hideSuggest();
    } catch (err) {
      if (rid === suggestRid) hideSuggest();
    }
  }, 180);
}

/* ---------- 壁纸 ---------- */

/* 右下角翻日历：方向不同，翻页方向也不同 */
function setFlipDate(im, dir = 0) {
  if (!im) return;
  const [, month, day] = im.iso.split('-');
  fdText.textContent = `${Number(month)}月${Number(day)}日`;
  flipDateEl.title = `${im.iso} · ${im.title || '必应壁纸'}`;

  if (!dir) return;
  flipDateEl.classList.remove('flip-up', 'flip-down');
  void flipDateEl.offsetWidth; // 强制重排，保证连续翻页也能重播动画
  flipDateEl.classList.add(dir === 1 ? 'flip-up' : 'flip-down');
}

function paintMeta(im, dir = 0) {
  if (!im) return;
  setFlipDate(im, dir);
  wallTitle.textContent = im.title || '今日壁纸';
  wallTitle.title = im.copyright || im.title || '必应每日一图';
}

// 每次换图递增；加载慢的旧请求回来时直接丢弃，避免把新图盖掉
let wallToken = 0;

function applyWallTone(img) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 27;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 48, 27);
    const { data } = ctx.getImageData(0, 0, 48, 27);
    let topSum = 0;
    let topN = 0;
    let allSum = 0;
    let allN = 0;
    for (let y = 0; y < 27; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const i = (y * 48 + x) * 4;
        const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        allSum += l;
        allN += 1;
        if (y < 9) {
          topSum += l;
          topN += 1;
        }
      }
    }
    const bright = topSum / topN > 135 || allSum / allN > 150;
    document.body.classList.toggle('wall-bright', bright);
  } catch {
    document.body.classList.remove('wall-bright');
  }
}

function setWallpaper(url, token) {
  return new Promise((resolve, reject) => {
    const probe = new Image();
    probe.decoding = 'async';
    probe.onload = () => {
      if (token !== wallToken) {
        resolve('stale');
        return;
      }
      const layer = document.createElement('div');
      layer.className = 'bg-layer';
      layer.style.backgroundImage = `url("${url}")`;
      bg.appendChild(layer);
      requestAnimationFrame(() => {
        layer.style.opacity = '1';
      });
      applyWallTone(probe);
      const old = [...bg.children].filter((el) => el !== layer);
      setTimeout(() => old.forEach((el) => el.remove()), 1000);
      document.body.classList.add('has-wall');
      resolve('ok');
    };
    probe.onerror = () => reject(new Error('壁纸加载失败'));
    probe.src = url;
  });
}

// 带内容版本，图换了 URL 就变，不会读到旧缓存
function wallUrl(iso) {
  const v = state.wallVersion ? `?v=${state.wallVersion}` : '';
  return `/wallpaper/${iso}.jpg${v}`;
}

async function showWall(im, dir = 0) {
  if (!im) return 'error';
  const token = ++wallToken;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await setWallpaper(wallUrl(im.iso), token);
      if (result === 'stale') return 'stale';
      paintMeta(im, dir);
      state.currentIso = im.iso;
      return 'ok';
    } catch (err) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      } else {
        console.warn('[壁纸] 加载失败', err);
        document.body.classList.remove('wall-bright');
        return 'error';
      }
    }
  }
  return 'error';
}

let wallRetry = 0;

async function loadWallpapers(initial = false) {
  try {
    const res = await fetch('/api/wallpapers', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const images = (data.images || []).filter((im) => im && im.iso);
    if (!images.length) throw new Error('暂无壁纸');

    state.images = images;
    state.today = data.today || images[0].iso;
    if (data.version) state.wallVersion = String(data.version);
    state.loaded = true;

    if (initial || !bg.children.length) {
      state.index = 0;
      await showWall(images[0]);
    }
    wallRetry = 0;
  } catch (err) {
    console.warn('[壁纸]', err);
    if (initial) toast('壁纸服务暂不可用，已启用本地渐变背景');
    if (wallRetry < 3) {
      wallRetry += 1;
      setTimeout(() => loadWallpapers(true), 3000);
    }
  }
}

// 归档目录里的全部日期（含标题），「换一张」按这个清单翻
async function loadArchive() {
  try {
    const res = await fetch('/api/archive?full=1', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.version) state.wallVersion = String(data.version);
    const items = (data.items || []).filter((item) => item && item.iso);
    if (!items.length) return;
    state.archive = items;
    nextWall.title = `按日期往前翻 · 共 ${items.length} 天（按住 Shift 反向）`;
  } catch (err) {
    console.warn('[归档]', err);
  }
}

function currentList() {
  return state.archive.length ? state.archive : state.images;
}

// dir = 1：翻到前一天；-1：后一天
let stepping = false;

async function stepDay(dir) {
  if (stepping) return;

  const list = currentList();
  if (!list.length) return;
  if (list.length < 2) {
    toast('目录里只有一张可用壁纸');
    return;
  }

  stepping = true;
  nextWall.disabled = true;

  try {
    let idx = list.findIndex((item) => item.iso === state.currentIso);
    if (idx < 0) idx = 0;

    for (let attempt = 0; attempt < list.length; attempt += 1) {
      idx = (idx + dir + list.length) % list.length;
      const im = list[idx];
      if (im.iso === state.currentIso) break;
      const result = await showWall(im, dir);
      if (result === 'stale') return; // 被更新的请求接管，别再往下翻
      if (result === 'ok') {
        state.index = idx;
        return;
      }
    }
    toast('归档里没有可显示的图片');
  } finally {
    stepping = false;
    nextWall.disabled = false;
  }
}

/* 换一张：按日期遍历 /Volumes/data/my-portal/homepage_pic 的全部归档；Shift + 点击反向 */
nextWall.addEventListener('click', (event) => {
  stepDay(event.shiftKey ? -1 : 1);
});

/* ---------- 时钟 & 日期 ---------- */

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/* 农历：直接借用浏览器的中国历（Intl），不用自己维护万年历表 */
const LUNAR_FMT = (() => {
  try {
    return new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return null;
  }
})();

const CN_DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

function cnDay(n) {
  if (n <= 10) return `初${n === 10 ? '十' : CN_DIGITS[n]}`;
  if (n < 20) return `十${CN_DIGITS[n - 10]}`;
  if (n === 20) return '二十';
  if (n < 30) return `廿${CN_DIGITS[n - 20]}`;
  return '三十';
}

function lunarText(date) {
  if (!LUNAR_FMT) return '';
  try {
    const parts = LUNAR_FMT.formatToParts(date);
    const pick = (type) => (parts.find((part) => part.type === type) || {}).value || '';
    const month = pick('month');
    const day = Number(pick('day'));
    if (!month || !day) return '';
    const yearName = pick('yearName');
    return `农历${yearName ? `${yearName}年 ` : ''}${month}${cnDay(day)}`;
  } catch {
    return '';
  }
}

const SOLAR_TERMS = [
  ['小寒', 5.4055], ['大寒', 20.12], ['立春', 3.87], ['雨水', 18.73],
  ['惊蛰', 5.63], ['春分', 20.646], ['清明', 4.81], ['谷雨', 20.1],
  ['立夏', 5.52], ['小满', 21.04], ['芒种', 5.678], ['夏至', 21.37],
  ['小暑', 7.108], ['大暑', 22.83], ['立秋', 7.5], ['处暑', 23.13],
  ['白露', 7.646], ['秋分', 23.042], ['寒露', 8.318], ['霜降', 23.438],
  ['立冬', 7.438], ['小雪', 22.36], ['大雪', 7.18], ['冬至', 21.94],
];

const LUNAR_FEST = [
  ['正月', 1, '春节'], ['正月', 15, '元宵'], ['五月', 5, '端午'],
  ['七月', 7, '七夕'], ['八月', 15, '中秋'], ['九月', 9, '重阳'],
  ['腊月', 8, '腊八'], ['腊月', 23, '小年'],
];

const SOLAR_FEST = [
  [0, 1, '元旦'], [4, 1, '劳动节'], [9, 1, '国庆'],
];

function dayDiff(from, to) {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const b = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86400000);
}

function termDate(year, idx) {
  const y = year % 100;
  const day = Math.floor(y * 0.2422 + SOLAR_TERMS[idx][1]) - Math.floor(y / 4);
  return new Date(year, Math.floor(idx / 2), day);
}

function nextSolarTerm(now) {
  let best = null;
  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    SOLAR_TERMS.forEach(([name], idx) => {
      const diff = dayDiff(now, termDate(year, idx));
      if (diff >= 0 && (!best || diff < best.days)) best = { name, days: diff };
    });
  }
  return best;
}

function nextLunarFestival(now) {
  if (!LUNAR_FMT) return null;
  for (let i = 0; i <= 400; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const parts = LUNAR_FMT.formatToParts(d);
    const month = (parts.find((p) => p.type === 'month') || {}).value || '';
    const day = Number((parts.find((p) => p.type === 'day') || {}).value);
    if (!month || month.startsWith('闰')) continue;
    const hit = LUNAR_FEST.find(([m, dd]) => m === month && dd === day);
    if (hit) return { name: hit[2], days: i };
  }
  return null;
}

function nextSolarFestival(now) {
  let best = null;
  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    for (const [m, d, name] of SOLAR_FEST) {
      const diff = dayDiff(now, new Date(year, m, d));
      if (diff >= 0 && (!best || diff < best.days)) best = { name, days: diff };
    }
  }
  return best;
}

function collectUpcoming(now, limit = 5) {
  const events = [];
  const push = (name, date, kind) => {
    const days = dayDiff(now, date);
    if (days >= 0) events.push({ name, date, days, kind });
  };

  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    SOLAR_TERMS.forEach(([name], idx) => push(name, termDate(year, idx), 'term'));
    SOLAR_FEST.forEach(([m, d, name]) => push(name, new Date(year, m, d), 'festival'));
  }

  if (LUNAR_FMT) {
    for (let i = 0; i <= 400; i += 1) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      const parts = LUNAR_FMT.formatToParts(d);
      const month = (parts.find((p) => p.type === 'month') || {}).value || '';
      const day = Number((parts.find((p) => p.type === 'day') || {}).value);
      if (!month || month.startsWith('闰')) continue;
      const hit = LUNAR_FEST.find(([m, dd]) => m === month && dd === day);
      if (hit) push(hit[2], d, 'festival');
    }
  }

  const seen = new Set();
  return events
    .filter((e) => {
      const key = `${e.name}|${e.date.toDateString()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.date - b.date)
    .slice(0, limit);
}

function nextEventText(now) {
  const [first] = collectUpcoming(now, 1);
  if (!first) return '';
  return first.days === 0 ? `今天${first.name}` : `${first.name}还有 ${first.days} 天`;
}

function renderEventPanel(now) {
  const items = collectUpcoming(now, 5);
  eventPanel.replaceChildren();
  items.forEach((ev) => {
    const row = document.createElement('div');
    row.className = 'event-row';

    const name = document.createElement('span');
    name.className = 'event-name';
    name.textContent = ev.name;

    const date = document.createElement('span');
    date.className = 'event-date';
    date.textContent = `${ev.date.getMonth() + 1}月${ev.date.getDate()}日`;

    const days = document.createElement('span');
    days.className = `event-days${ev.days <= 3 ? ' soon' : ''}`;
    days.textContent = ev.days === 0 ? '今天' : `${ev.days} 天后`;

    row.append(name, date, days);
    eventPanel.appendChild(row);
  });
}

let panelPinned = false;
let panelHideTimer = 0;

function openEventPanel() {
  closeWeatherPanel();
  weatherPinned = false;
  closeLunarPanel();
  lunarPinned = false;
  renderEventPanel(new Date());
  eventPanel.hidden = false;
  festivalEl.setAttribute('aria-expanded', 'true');
}

function closeEventPanel() {
  eventPanel.hidden = true;
  festivalEl.setAttribute('aria-expanded', 'false');
}

function scheduleClosePanel() {
  clearTimeout(panelHideTimer);
  panelHideTimer = setTimeout(() => {
    if (!panelPinned) closeEventPanel();
  }, 220);
}

festivalEl.addEventListener('mouseenter', () => {
  clearTimeout(panelHideTimer);
  openEventPanel();
});
festivalEl.addEventListener('mouseleave', scheduleClosePanel);
festivalEl.addEventListener('focus', () => {
  clearTimeout(panelHideTimer);
  openEventPanel();
});
festivalEl.addEventListener('blur', scheduleClosePanel);
eventPanel.addEventListener('mouseenter', () => clearTimeout(panelHideTimer));
eventPanel.addEventListener('mouseleave', scheduleClosePanel);

festivalEl.addEventListener('click', (event) => {
  event.stopPropagation();
  panelPinned = !panelPinned;
  if (panelPinned) openEventPanel();
  else closeEventPanel();
});

document.addEventListener('click', (event) => {
  const target = event.target;
  if (!(eventPanel.contains(target) || target === festivalEl)) {
    panelPinned = false;
    closeEventPanel();
  }
  if (!(weatherPanel.contains(target) || target === weatherEl)) {
    weatherPinned = false;
    closeWeatherPanel();
  }
  if (!(lunarPanel.contains(target) || target === lunarEl)) {
    lunarPinned = false;
    closeLunarPanel();
  }
});

let lastLunarKey = '';

function tickClock() {
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString('zh-CN', { hour12: false });
  todayEl.textContent = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · 星期${WEEKDAYS[now.getDay()]}`;

  const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  if (key !== lastLunarKey) {
    lastLunarKey = key;
    const almanac = almanacFor(now);
    lunarEl.textContent = almanac
      ? `农历${almanac.yearGZ}年 ${almanac.monthCn}月${almanac.dayCn}`
      : (lunarText(now) || '农历 —');
    const eventText = nextEventText(now);
    festivalEl.hidden = !eventText;
    if (eventText) festivalEl.textContent = eventText;
    if (!eventPanel.hidden) renderEventPanel(now);
    if (!lunarPanel.hidden) renderLunarPanel(now);
    updateTodoBadge();
    if (!todoPanel.hidden) renderTodos();
  }
}

/* ---------- 提示 ---------- */

let toastTimer;
function toast(message, ms = 2600, action = null) {
  toastEl.replaceChildren(document.createTextNode(message));
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      toastEl.classList.remove('show');
      action.onClick();
    });
    toastEl.append(btn);
  }
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

/* ---------- 事件 ---------- */

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const active = document.querySelector('.history-item.active');
  if (active && active.dataset.text) {
    input.value = active.dataset.text;
    runSearch(active.dataset.text);
    return;
  }
  runSearch();
});

document.querySelectorAll('.engine').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyEngine(btn.dataset.engine);
    input.focus();
    hideSuggest();
    if (input.value.trim()) scheduleSuggest();
  });
});

input.addEventListener('input', () => {
  const q = input.value.trim();
  if (!q) {
    hideDropdowns();
    return;
  }
  hideHistory();
  scheduleSuggest();
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    hideDropdowns();
    input.value = '';
    return;
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const dir = event.key === 'ArrowDown' ? 1 : -1;

    if (dropdownItems().length) {
      event.preventDefault();
      highlightStep(dir);
      return;
    }
    if (!input.value.trim() && getHistory().length) {
      event.preventDefault();
      renderHistory();
      highlightStep(dir);
      return;
    }
    if (input.value.trim() && suggestItems.length) {
      event.preventDefault();
      renderSuggest(suggestItems);
      highlightStep(dir);
    }
  }
});

document.addEventListener('click', (event) => {
  if (!form.contains(event.target)) hideDropdowns();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    panelPinned = false;
    weatherPinned = false;
    lunarPinned = false;
    closeEventPanel();
    closeWeatherPanel();
    closeLunarPanel();
  }

  const el = document.activeElement || {};
  const tag = el.tagName || '';
  // 只有输入框里真的有内容时，方向键才归光标用
  const typing = (tag === 'INPUT' || tag === 'TEXTAREA') && String(el.value || '').trim().length > 0;

  if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    // ← 往前一天（更早），→ 往后一天（更新）
    stepDay(event.key === 'ArrowLeft' ? 1 : -1);
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    input.focus();
    input.select();
    return;
  }

  if (event.altKey && ['1', '2', '3'].includes(event.key)) {
    event.preventDefault();
    applyEngine(ENGINE_ORDER[Number(event.key) - 1]);
    input.focus();
    return;
  }

  if (event.key === '/' && !typing) {
    event.preventDefault();
    input.focus();
  }
});

/* ---------- 天气 ---------- */

let weatherData = null;
let weatherPinned = false;
let weatherHideTimer = 0;

function makeEl(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function wxEmoji(code, isDay) {
  if (code === 0) return isDay ? '☀️' : '🌙';
  if (code === 1 || code === 2) return isDay ? '🌤️' : '☁️';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if ([51, 53, 55, 56, 57].includes(code)) return '🌦️';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return '🌧️';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '🌨️';
  if ([95, 96, 99].includes(code)) return '⛈️';
  return '☁️';
}

function airColor(aqi) {
  if (aqi <= 50) return '#6ecf8e';
  if (aqi <= 100) return '#e8c15a';
  if (aqi <= 150) return '#f0a35e';
  if (aqi <= 200) return '#ef7d7d';
  if (aqi <= 300) return '#c084fc';
  return '#a16207';
}

function renderWeatherPanel() {
  const w = weatherData;
  if (!w || !w.ok) return;
  weatherPanel.replaceChildren();

  const head = makeEl('div', 'wx-head');
  head.append(
    makeEl('span', 'wx-city', w.city),
    makeEl('span', 'wx-now', `${w.temp}°`),
    makeEl('span', 'wx-text', w.text),
    makeEl('span', 'wx-range', `${w.high}° / ${w.low}°`),
  );

  const refresh = makeEl('button', 'wx-refresh', '⟳');
  refresh.type = 'button';
  refresh.title = '重新定位并刷新';
  refresh.addEventListener('click', (event) => {
    event.stopPropagation();
    initWeather();
  });
  head.append(refresh);

  const meta = makeEl('div', 'wx-meta', `体感 ${w.apparent}° · 湿度 ${w.humidity}% · 风 ${w.wind} km/h`);

  const hours = makeEl('div', 'wx-hours');
  (w.hours || []).forEach((h) => {
    const cell = makeEl('div', 'wx-hour');
    cell.append(
      makeEl('span', 'wx-h-time', `${h.hour}时`),
      makeEl('span', 'wx-h-icon', wxEmoji(h.code, h.isDay)),
      makeEl('span', 'wx-h-temp', `${h.temp}°`),
      makeEl('span', 'wx-h-pop', h.pop ? `${h.pop}%` : ''),
    );
    hours.append(cell);
  });

  const blocks = [head, meta];

  if (w.air && w.air.aqi != null) {
    const air = makeEl('div', 'wx-air');
    const dot = makeEl('span', 'air-dot');
    dot.style.background = airColor(w.air.aqi);
    air.append(dot, makeEl('span', 'air-text', `AQI ${w.air.aqi} · ${w.air.level}`));
    if (w.air.pm25 != null) air.append(makeEl('span', 'air-sub', `PM2.5 ${w.air.pm25}`));
    blocks.push(air);
  }

  blocks.push(hours);
  weatherPanel.append(...blocks);
}

function openWeatherPanel() {
  if (!weatherData || !weatherData.ok) return;
  closeEventPanel();
  panelPinned = false;
  closeLunarPanel();
  lunarPinned = false;
  renderWeatherPanel();
  weatherPanel.hidden = false;
  weatherEl.setAttribute('aria-expanded', 'true');
}

function closeWeatherPanel() {
  weatherPanel.hidden = true;
  weatherEl.setAttribute('aria-expanded', 'false');
}

function scheduleCloseWeather() {
  clearTimeout(weatherHideTimer);
  weatherHideTimer = setTimeout(() => {
    if (!weatherPinned) closeWeatherPanel();
  }, 220);
}

weatherEl.addEventListener('mouseenter', () => {
  clearTimeout(weatherHideTimer);
  openWeatherPanel();
});
weatherEl.addEventListener('mouseleave', scheduleCloseWeather);
weatherPanel.addEventListener('mouseenter', () => clearTimeout(weatherHideTimer));
weatherPanel.addEventListener('mouseleave', scheduleCloseWeather);
weatherEl.addEventListener('focus', () => {
  clearTimeout(weatherHideTimer);
  openWeatherPanel();
});
weatherEl.addEventListener('blur', scheduleCloseWeather);
weatherEl.addEventListener('click', (event) => {
  event.stopPropagation();
  weatherPinned = !weatherPinned;
  if (weatherPinned) openWeatherPanel();
  else closeWeatherPanel();
});

function getPosition() {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 7000);
    navigator.geolocation.getCurrentPosition(
      (pos) => finish({ lat: +pos.coords.latitude.toFixed(4), lon: +pos.coords.longitude.toFixed(4) }),
      () => finish(null),
      { timeout: 6000, maximumAge: 5 * 60 * 1000, enableHighAccuracy: false },
    );
  });
}

async function initWeather() {
  loadWeather(false); // 先用默认/缓存位置快速显示
  const pos = await getPosition();
  if (pos) loadWeather(true, pos); // 拿到定位后强制刷新
}

let addRepeat = null;

const REPEAT_LABEL = { daily: '每天', weekly: '每周', monthly: '每月' };

function cycleRepeat(current) {
  return current === null ? 'daily' : current === 'daily' ? 'weekly' : current === 'weekly' ? 'monthly' : null;
}

function applyRepeatButton(btn, value) {
  if (!btn) return;
  btn.classList.toggle('active', !!value);
  btn.title = `重复：${value ? REPEAT_LABEL[value] : '不重复'}`;
}

let remCollapsed = store.get('rgs.remCollapsed', true);
let lunarPinned = false;
let lunarHideTimer = 0;

function almanacFor(date) {
  if (typeof Solar === 'undefined') return null;
  try {
    const lunar = Solar.fromDate(date).getLunar();
    return {
      text: lunar.toString(),
      yearGZ: lunar.getYearInGanZhi(),
      monthGZ: lunar.getMonthInGanZhi(),
      dayGZ: lunar.getDayInGanZhi(),
      shengxiao: lunar.getYearShengXiao(),
      monthCn: lunar.getMonthInChinese(),
      dayCn: lunar.getDayInChinese(),
      yi: lunar.getDayYi().slice(0, 10),
      ji: lunar.getDayJi().slice(0, 10),
      chong: lunar.getDayChongShengXiao(),
      sha: lunar.getDaySha(),
    };
  } catch {
    return null;
  }
}

function renderLunarPanel(date) {
  const a = almanacFor(date);
  lunarPanel.replaceChildren();
  if (!a) {
    lunarPanel.textContent = '黄历信息暂不可用';
    return;
  }

  lunarPanel.append(
    makeEl('div', 'almanac-title', a.text),
    makeEl('div', 'almanac-meta', `${a.yearGZ}年 ${a.monthGZ}月 ${a.dayGZ}日 · 生肖${a.shengxiao} · 冲${a.chong} 煞${a.sha}`),
  );

  const yi = makeEl('div', 'almanac-section');
  yi.append(makeEl('div', 'almanac-label', '宜'));
  const yiChips = makeEl('div', 'almanac-chips');
  a.yi.forEach((item) => yiChips.append(makeEl('span', 'chip chip-yi', item)));
  yi.append(yiChips);

  const ji = makeEl('div', 'almanac-section');
  ji.append(makeEl('div', 'almanac-label', '忌'));
  const jiChips = makeEl('div', 'almanac-chips');
  a.ji.forEach((item) => jiChips.append(makeEl('span', 'chip chip-ji', item)));
  ji.append(jiChips);

  lunarPanel.append(yi, ji);
}

function openLunarPanel() {
  closeWeatherPanel();
  weatherPinned = false;
  closeEventPanel();
  panelPinned = false;
  renderLunarPanel(new Date());
  lunarPanel.hidden = false;
  lunarEl.setAttribute('aria-expanded', 'true');
}

function closeLunarPanel() {
  lunarPanel.hidden = true;
  lunarEl.setAttribute('aria-expanded', 'false');
}

function scheduleCloseLunar() {
  clearTimeout(lunarHideTimer);
  lunarHideTimer = setTimeout(() => {
    if (!lunarPinned) closeLunarPanel();
  }, 220);
}

lunarEl.addEventListener('mouseenter', () => {
  clearTimeout(lunarHideTimer);
  openLunarPanel();
});
lunarEl.addEventListener('mouseleave', scheduleCloseLunar);
lunarPanel.addEventListener('mouseenter', () => clearTimeout(lunarHideTimer));
lunarPanel.addEventListener('mouseleave', scheduleCloseLunar);
lunarEl.addEventListener('focus', () => {
  clearTimeout(lunarHideTimer);
  openLunarPanel();
});
lunarEl.addEventListener('blur', scheduleCloseLunar);
lunarEl.addEventListener('click', (event) => {
  event.stopPropagation();
  lunarPinned = !lunarPinned;
  if (lunarPinned) openLunarPanel();
  else closeLunarPanel();
});

async function loadWeather(force = false, pos = null) {
  try {
    const params = new URLSearchParams();
    if (pos) {
      params.set('lat', pos.lat);
      params.set('lon', pos.lon);
    }
    if (force) params.set('fresh', '1');
    const query = params.toString();
    const res = await fetch(`/api/weather${query ? `?${query}` : ''}`, { cache: 'no-store' });
    const data = await res.json();
    if (!data || !data.ok) {
      weatherEl.hidden = true;
      weatherData = null;
      closeWeatherPanel();
      return;
    }
    weatherData = data;
    weatherEl.textContent = `${data.city} ${data.temp}° ${data.text}`;
    weatherEl.hidden = false;
    if (!weatherPanel.hidden) renderWeatherPanel();
  } catch {
    weatherEl.hidden = true;
    closeWeatherPanel();
  }
}

/* ---------- 今日待办（SQLite） ---------- */

const LEGACY_TODO_KEY = 'rgs.todos';
const TODO_API = '/api/todos';

const todoChannel = 'BroadcastChannel' in window ? new BroadcastChannel('rgs-todos') : null;

function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function loadLegacyTodos() {
  try {
    const raw = JSON.parse(localStorage.getItem(LEGACY_TODO_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function todoRequest(url, options = {}) {
  const res = await fetch(url, { cache: 'no-store', ...options });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function notifyTodoChange() {
  try {
    if (todoChannel) todoChannel.postMessage('changed');
  } catch {
    /* 忽略 */
  }
}

async function refreshTodos({ migrate = true } = {}) {
  try {
    let data = await todoRequest(TODO_API);
    let items = data.items || [];

    if (migrate && items.length === 0) {
      const legacy = loadLegacyTodos();
      if (legacy.length) {
        await todoRequest(`${TODO_API}/import`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items: legacy }),
        });
        localStorage.removeItem(LEGACY_TODO_KEY);
        data = await todoRequest(TODO_API);
        items = data.items || [];
      }
    }

    state.todos = items;
    updateTodoBadge();
    if (!todoPanel.hidden) renderTodos();
  } catch (err) {
    console.warn('[待办] 读取失败：', err.message);
  }
}

function startTodoEdit(li, t) {
  li.classList.add('editing');
  li.replaceChildren();

  const textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.className = 'todo-edit-text';
  textInput.maxLength = 120;
  textInput.value = t.text;

  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'todo-date-input';
  dateInput.value = t.dueDay || todayKey();

  const timeInput = document.createElement('input');
  timeInput.type = 'time';
  timeInput.className = 'todo-edit-time';
  timeInput.value = t.dueTime || '';

  let editRepeat = t.repeat || null;
  const repeatBtn = document.createElement('button');
  repeatBtn.type = 'button';
  repeatBtn.className = 'todo-repeat';
  repeatBtn.textContent = '↻';
  applyRepeatButton(repeatBtn, editRepeat);
  repeatBtn.addEventListener('click', () => {
    editRepeat = cycleRepeat(editRepeat);
    applyRepeatButton(repeatBtn, editRepeat);
  });

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'todo-save';
  save.textContent = '✓';
  save.title = '保存';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'todo-cancel';
  cancel.textContent = '×';
  cancel.title = '取消';

  const row = document.createElement('div');
  row.className = 'todo-edit-row';
  row.append(dateInput, timeInput, repeatBtn, save, cancel);
  li.append(textInput, row);
  textInput.focus();
  textInput.select();

  const commit = async () => {
    const text = textInput.value.trim();
    if (!text) {
      textInput.focus();
      return;
    }
    try {
      const data = await todoRequest(`${TODO_API}/${t.id}/update`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, time: timeInput.value || null, dueDay: dateInput.value || null, repeat: editRepeat }),
      });
      const idx = state.todos.findIndex((x) => x.id === t.id);
      if (idx >= 0) state.todos[idx] = data.item;
      renderTodos();
      updateTodoBadge();
      notifyTodoChange();
    } catch {
      toast('保存失败，请稍后重试');
    }
  };

  save.addEventListener('click', commit);
  cancel.addEventListener('click', () => renderTodos());
  textInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      renderTodos();
    }
  });
  timeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    }
  });
}

function parseQuickAdd(raw) {
  let text = String(raw || '').trim();
  let dueDay = todoDate.value || todayKey();
  let time = todoTime.value || '';

  if (todoDate.value === todayKey()) {
    const dayMatch = text.match(/^(今天|明天|后天)\s*/);
    if (dayMatch) {
      const d = new Date();
      d.setDate(d.getDate() + (dayMatch[1] === '今天' ? 0 : dayMatch[1] === '明天' ? 1 : 2));
      dueDay = todayKey(d);
      text = text.slice(dayMatch[0].length);
    }
  }

  if (!time) {
    const timeMatch = text.match(/(\d{1,2})[:点时](\d{1,2})?/);
    if (timeMatch) {
      const h = Number(timeMatch[1]);
      const mi = timeMatch[2] ? Number(timeMatch[2]) : 0;
      if (h < 24 && mi < 60) {
        time = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
        text = (text.slice(0, timeMatch.index) + text.slice(timeMatch.index + timeMatch[0].length)).trim();
      }
    }
  }

  return { text, dueDay, time };
}

async function addTodo() {
  const parsed = parseQuickAdd(todoInput.value);
  const text = parsed.text.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!text) {
    todoInput.focus();
    return;
  }
  try {
    const data = await todoRequest(TODO_API, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, time: parsed.time || null, dueDay: parsed.dueDay || null, repeat: addRepeat }),
    });
    state.todos.push(data.item);
    todoInput.value = '';
    todoTime.value = '';
    todoDate.value = todayKey();
    renderTodos();
    updateTodoBadge();
    notifyTodoChange();
  } catch (err) {
    toast('待办保存失败，请稍后重试');
  }
}

async function toggleTodo(id) {
  try {
    const data = await todoRequest(`${TODO_API}/${id}/toggle`, { method: 'POST' });
    const idx = state.todos.findIndex((x) => x.id === id);
    if (idx >= 0) state.todos[idx] = data.item;
    if (data.next) state.todos.push(data.next);
    renderTodos();
    updateTodoBadge();
    notifyTodoChange();
  } catch (err) {
    toast('待办更新失败，请稍后重试');
  }
}

async function restoreTodos(items) {
  try {
    await todoRequest(`${TODO_API}/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    await refreshTodos({ migrate: false });
  } catch {
    toast('恢复失败');
  }
}

async function deleteTodo(id) {
  const item = state.todos.find((x) => x.id === id);
  try {
    await todoRequest(`${TODO_API}/${id}`, { method: 'DELETE' });
    state.todos = state.todos.filter((x) => x.id !== id);
    renderTodos();
    updateTodoBadge();
    notifyTodoChange();
    if (item) {
      toast(`已删除「${item.text}」`, 6000, { label: '撤销', onClick: () => restoreTodos([item]) });
    }
  } catch (err) {
    toast('删除失败，请稍后重试');
  }
}

async function clearDone() {
  const removed = state.todos.filter((t) => t.done);
  try {
    await todoRequest(`${TODO_API}/clear-done`, { method: 'POST' });
    state.todos = state.todos.filter((t) => !t.done);
    renderTodos();
    updateTodoBadge();
    notifyTodoChange();
    if (removed.length) {
      toast(`已清除 ${removed.length} 条已完成`, 6000, { label: '撤销', onClick: () => restoreTodos(removed) });
    }
  } catch (err) {
    toast('清除失败，请稍后重试');
  }
}

function updateTodoDot() {
  const today = todayKey();
  const todoAlert = state.todos.some((t) => !t.done && t.dueDay && t.dueDay <= today);
  todoDot.hidden = !(todoAlert || state.remAlert);
}

function updateTodoBadge() {
  const today = todayKey();
  const n = state.todos.filter((t) => !t.done && (!t.dueDay || t.dueDay <= today)).length;
  const overdue = state.todos.filter((t) => !t.done && t.dueDay && t.dueDay < today).length;
  todoBadge.hidden = n === 0;
  todoBadge.textContent = n > 99 ? '99+' : String(n);
  const total = state.todos.length;
  todoCount.textContent = n ? `${n} 项未完成` : (total ? '全部完成' : '暂无待办');
  updateTodoDot();
}

function todoSort(today) {
  return (a, b) => {
    const ad = a.dueDay || today;
    const bd = b.dueDay || today;
    if (ad !== bd) return ad.localeCompare(bd);
    const at = a.dueTime || '99:99';
    const bt = b.dueTime || '99:99';
    if (at !== bt) return at.localeCompare(bt);
    return a.created - b.created;
  };
}

function renderTodoItem(t, today, nowHM) {
  const li = document.createElement('li');
  li.className = `todo-item${t.done ? ' done' : ''}`;

  const check = document.createElement('button');
  check.type = 'button';
  check.className = 'todo-check';
  check.setAttribute('aria-label', t.done ? '标记未完成' : '标记完成');
  check.innerHTML = '<svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="#0b2b18" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  check.addEventListener('click', () => toggleTodo(t.id));

  const parts = [check];

  const dueDay = t.dueDay || today;
  const dateLabel = dueDay !== today
    ? `${Number(dueDay.slice(5, 7))}/${Number(dueDay.slice(8, 10))}`
    : '';
  const timeText = [dateLabel, t.dueTime].filter(Boolean).join(' ');

  if (timeText) {
    const time = document.createElement('span');
    time.className = 'todo-time';
    const overdue = !t.done && (dueDay < today || (dueDay === today && t.dueTime && t.dueTime < nowHM));
    if (overdue) time.classList.add('overdue');
    time.textContent = timeText;
    time.title = dueDay + (t.dueTime ? ` ${t.dueTime}` : '');
    parts.push(time);
  }

  if (t.repeat) {
    const rep = document.createElement('span');
    rep.className = 'todo-repeat-icon';
    rep.textContent = '↻';
    rep.title = REPEAT_LABEL[t.repeat] || '重复';
    parts.push(rep);
  }

  const text = document.createElement('span');
  text.className = 'todo-text';
  text.textContent = t.text;
  text.title = t.text;
  text.addEventListener('click', () => toggleTodo(t.id));
  parts.push(text);

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'todo-edit';
  edit.textContent = '✎';
  edit.title = '编辑';
  edit.addEventListener('click', () => startTodoEdit(li, t));
  parts.push(edit);

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'todo-del';
  del.textContent = '×';
  del.title = '删除';
  del.addEventListener('click', () => deleteTodo(t.id));
  parts.push(del);

  li.append(...parts);
  return li;
}

function renderTodos() {
  const today = todayKey();
  const query = (todoSearch.value || '').trim().toLowerCase();
  const now = new Date();
  const nowHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const live = state.todos.filter((t) => (!t.done || t.doneDay === today) && (!query || t.text.toLowerCase().includes(query)));
  const groups = [
    { key: 'overdue', label: '逾期', items: live.filter((t) => !t.done && t.dueDay && t.dueDay < today).sort(todoSort(today)) },
    { key: 'today', label: '今天', items: live.filter((t) => !t.done && (!t.dueDay || t.dueDay === today)).sort(todoSort(today)) },
    { key: 'future', label: '即将', items: live.filter((t) => !t.done && t.dueDay && t.dueDay > today).sort(todoSort(today)) },
    { key: 'done', label: '已完成', items: live.filter((t) => t.done).sort((a, b) => (b.doneDay || '').localeCompare(a.doneDay || '') || b.created - a.created) },
  ];

  todoList.replaceChildren();
  const nonEmpty = groups.filter((g) => g.items.length);
  if (!nonEmpty.length) {
    const empty = document.createElement('li');
    empty.className = 'todo-empty';
    empty.textContent = '还没有待办，写一条试试';
    todoList.append(empty);
    return;
  }

  groups.forEach((group) => {
    if (!group.items.length) return;
    const head = document.createElement('li');
    head.className = 'todo-group';
    head.textContent = group.label;
    todoList.append(head);
    group.items.forEach((t) => todoList.append(renderTodoItem(t, today, nowHM)));
  });
}


todoDate.value = todayKey();
todoSearch.addEventListener('input', renderTodos);
todoRepeatBtn.addEventListener('click', () => {
  addRepeat = cycleRepeat(addRepeat);
  applyRepeatButton(todoRepeatBtn, addRepeat);
});
applyRepeatButton(todoRepeatBtn, addRepeat);

let todoComposing = false;
todoInput.addEventListener('compositionstart', () => { todoComposing = true; });
todoInput.addEventListener('compositionend', () => { setTimeout(() => { todoComposing = false; }, 0); });
todoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (todoComposing) return;
  addTodo();
});
todoClear.addEventListener('click', clearDone);
todoInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    todoInput.value = '';
    closeTodoPanel();
  }
});

function openTodoPanel() {
  closeEventPanel();
  panelPinned = false;
  closeWeatherPanel();
  weatherPinned = false;
  closeLunarPanel();
  lunarPinned = false;
  renderTodos();
  updateTodoBadge();
  todoPanel.hidden = false;
  todoBtn.setAttribute('aria-expanded', 'true');
  todoInput.focus();
  loadCalendar();
}

function closeTodoPanel() {
  todoPanel.hidden = true;
  todoBtn.setAttribute('aria-expanded', 'false');
}

todoBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  if (todoPanel.hidden) openTodoPanel();
  else closeTodoPanel();
});
todoPanel.addEventListener('click', (event) => event.stopPropagation());
document.addEventListener('click', () => closeTodoPanel());

if (todoChannel) {
  todoChannel.addEventListener('message', () => refreshTodos({ migrate: false }));
}
window.addEventListener('focus', () => refreshTodos({ migrate: false }));

/* ---------- 能力探测（隐私边界） ---------- */

async function loadCapabilities() {
  try {
    const res = await fetch('/api/capabilities', { cache: 'no-store' });
    const cap = await res.json();
    state.capabilities = cap;
    if (!cap.todos) {
      todoBtn.hidden = true;
      todoPanel.hidden = true;
    }
    if (!cap.calendar) {
      calBlock.hidden = true;
      remBlock.hidden = true;
    }
  } catch {
    /* 探测失败时按本机能力处理 */
  }
}

/* ---------- 今日日程（本机日历） ---------- */

async function completeReminder(id) {
  try {
    const data = await todoRequest(`/api/reminders/${id}/complete`, { method: 'POST' });
    if (data && data.ok) {
      toast('已完成提醒');
      loadCalendar();
    } else if (data && data.error === 'unauthorized') {
      toast('提醒事项未授权，无法完成');
    } else {
      toast('完成失败，请稍后重试');
    }
  } catch {
    toast('完成失败，请稍后重试');
  }
}

function renderReminders(reminders) {
  remBlock.hidden = reminders.length === 0;
  remList.replaceChildren();
  if (!reminders.length) return;

  const now = new Date();
  const today = todayKey();
  const overdue = reminders.filter((r) => r.at < now).length;
  const dueToday = reminders.filter((r) => r.at >= now && todayKey(r.at) === today).length;

  let summary = `${reminders.length} 条`;
  if (overdue) {
    summary = `${overdue} 条逾期 · 共 ${reminders.length} 条`;
  } else if (dueToday) {
    summary = `今天 ${dueToday} 条 · 共 ${reminders.length} 条`;
  } else if (reminders[0]) {
    const next = reminders[0].at;
    summary = `${reminders.length} 条 · 最近 ${next.getMonth() + 1}/${next.getDate()}`;
  }

  state.remAlert = overdue > 0 || dueToday > 0;
  updateTodoDot();
  remSummary.textContent = summary;
  remSummary.classList.toggle('alert', overdue > 0 || dueToday > 0);

  // 当天第一次发现有逾期时，自动展开一次；之后尊重用户的折叠选择
  if (overdue > 0) {
    const stamped = store.get('rgs.remAutoExpandDay', '');
    if (stamped !== today) {
      remCollapsed = false;
      store.set('rgs.remCollapsed', false);
      store.set('rgs.remAutoExpandDay', today);
    }
  }

  remList.hidden = remCollapsed;
  remToggle.setAttribute('aria-expanded', String(!remCollapsed));

  reminders.forEach((r) => {
    const li = document.createElement('li');
    li.className = 'cal-item';
    if (r.at < now) li.classList.add('overdue');

    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'rem-check';
    check.textContent = '✓';
    check.title = '标记完成';
    check.addEventListener('click', (event) => {
      event.stopPropagation();
      completeReminder(r.id);
    });
    li.append(check);

    const time = document.createElement('span');
    time.className = 'cal-time';
    const d = r.at;
    if (r.at < now) {
      time.textContent = '逾期';
    } else if (todayKey(d) === today) {
      time.textContent = r.hasTime ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '今天';
    } else {
      time.textContent = `${d.getMonth() + 1}/${d.getDate()}`;
    }
    time.title = r.due;
    const title = document.createElement('span');
    title.className = 'cal-title';
    title.textContent = r.title;
    title.title = `${r.title} · ${r.calendar || '提醒事项'}`;
    li.append(time, title);
    remList.append(li);
  });
}

remToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  remCollapsed = !remCollapsed;
  store.set('rgs.remCollapsed', remCollapsed);
  remList.hidden = remCollapsed;
  remToggle.setAttribute('aria-expanded', String(!remCollapsed));
});

async function loadCalendar() {
  if (!state.capabilities.calendar) {
    calBlock.hidden = true;
    remBlock.hidden = true;
    return;
  }
  try {
    const data = await todoRequest('/api/calendar');

    if (!data.ok) {
      remBlock.hidden = true;
      calBlock.hidden = false;
      calList.replaceChildren();
      if (data.error === 'unauthorized' || data.error === 'denied') {
        const li = document.createElement('li');
        li.className = 'cal-empty';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cal-auth';
        btn.textContent = '未授权读取日历，点此授权';
        btn.addEventListener('click', requestCalendarAccess);
        li.append(btn);
        calList.append(li);
      } else {
        calBlock.hidden = true;
      }
      return;
    }

    const today = todayKey();
    const now = new Date();

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekEnd = new Date(todayStart.getTime() + 7 * 86400000);
    const events = (data.events || [])
      .map((e) => ({ ...e, at: new Date(e.start) }))
      .filter((e) => !Number.isNaN(e.at.getTime()) && e.at >= todayStart && e.at < weekEnd)
      .sort((a, b) => a.at - b.at)
      .slice(0, 10);

    calBlock.hidden = false;
    calList.replaceChildren();
    if (!events.length) {
      const li = document.createElement('li');
      li.className = 'cal-empty';
      li.textContent = '未来 7 天没有日程';
      calList.append(li);
    } else {
      const groups = new Map();
      events.forEach((e) => {
        const key = todayKey(e.at);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
      });

      const tomorrow = new Date(todayStart.getTime() + 86400000);
      groups.forEach((list, key) => {
        const head = document.createElement('li');
        head.className = 'cal-group';
        const d = new Date(`${key}T00:00:00`);
        head.textContent = key === today ? '今天' : (key === todayKey(tomorrow) ? '明天' : `${d.getMonth() + 1}/${d.getDate()}`);
        calList.append(head);

        list.forEach((e) => {
          const li = document.createElement('li');
          li.className = 'cal-item';
          const time = document.createElement('span');
          time.className = 'cal-time';
          time.textContent = e.allDay ? '全天' : e.at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
          const title = document.createElement('span');
          title.className = 'cal-title';
          title.textContent = e.title;
          title.title = `${e.title}${e.location ? ` · ${e.location}` : ''}`;
          li.append(time, title);
          calList.append(li);
        });
      });
    }

    const horizon = new Date(now.getTime() + 30 * 86400000);
    const reminders = (data.reminders || [])
      .filter((r) => r.due)
      .map((r) => ({ ...r, at: new Date(r.due) }))
      .filter((r) => !Number.isNaN(r.at.getTime()) && r.at <= horizon)
      .sort((a, b) => a.at - b.at)
      .slice(0, 5);

    renderReminders(reminders);
  } catch {
    calBlock.hidden = true;
    remBlock.hidden = true;
  }
}

async function requestCalendarAccess() {
  toast('正在请求日历权限…', 4000);
  try {
    const data = await todoRequest('/api/calendar/request', { method: 'POST' });
    if (data.ok) {
      toast('已获得日历权限');
      loadCalendar();
    } else {
      toast('未获得日历权限，可在系统设置 → 隐私与安全性 → 日历中开启', 5000);
    }
  } catch {
    toast('日历授权失败');
  }
}

/* ---------- 启动 ---------- *//* ---------- 启动 ---------- */

applyEngine(store.get(EKEY, 'baidu'), { persist: false });

const searchTablist = document.querySelector('.search-tabs');
if (searchTablist) {
  searchTablist.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...searchTablist.querySelectorAll('.engine')];
    const index = tabs.indexOf(document.activeElement);
    if (index === -1) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else next = tabs.length - 1;
    tabs[next].focus();
    applyEngine(tabs[next].dataset.engine);
  });
}
tickClock();
setInterval(tickClock, 1000);
loadWallpapers(true).then(() => loadArchive());

// 网络抖动时自动恢复：失去壁纸后定时重试；页面重新可见/聚焦时也补一次
setInterval(() => {
  if (!document.body.classList.contains('has-wall') && document.visibilityState === 'visible') {
    loadWallpapers(true);
  }
}, 30000);
window.addEventListener('focus', () => {
  if (!document.body.classList.contains('has-wall')) loadWallpapers(true);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !document.body.classList.contains('has-wall')) loadWallpapers(true);
});
initWeather();
loadCapabilities().then(() => {
  if (state.capabilities.todos) refreshTodos();
});
setInterval(() => {
  getPosition().then((pos) => loadWeather(true, pos));
}, 10 * 60 * 1000);

if (window.matchMedia('(pointer: fine)').matches) {
  input.focus({ preventScroll: true });
}

/* ---------- 闲置欣赏：3 秒无操作且页面在前台时隐去搜索区 ---------- */

const IDLE_AFTER_MS = 3000;
let lastActivityAt = Date.now();
let idleTimer = null;

function overlayOpen() {
  return Boolean(
    (historyBox && !historyBox.hidden) ||
    (suggestBox && !suggestBox.hidden)
  );
}

function canHideForIdle() {
  return document.visibilityState === 'visible' && document.hasFocus() && !overlayOpen();
}

function armIdleCheck() {
  clearTimeout(idleTimer);
  const wait = Math.max(0, IDLE_AFTER_MS - (Date.now() - lastActivityAt));
  idleTimer = setTimeout(checkIdle, wait);
}

function checkIdle() {
  if (!canHideForIdle()) {
    idleTimer = setTimeout(checkIdle, 500);
    return;
  }
  if (Date.now() - lastActivityAt >= IDLE_AFTER_MS) {
    document.body.classList.add('search-idle');
  } else {
    armIdleCheck();
  }
}

function wakeFromIdle() {
  lastActivityAt = Date.now();
  document.body.classList.remove('search-idle');
  if (document.visibilityState === 'visible' && document.hasFocus()) armIdleCheck();
}

for (const evt of ['mousemove', 'pointermove', 'pointerdown', 'mousedown', 'keydown', 'input', 'wheel', 'touchstart', 'scroll']) {
  document.addEventListener(evt, wakeFromIdle, { passive: true, capture: true });
}

window.addEventListener('focus', wakeFromIdle);
window.addEventListener('blur', () => {
  clearTimeout(idleTimer);
  document.body.classList.remove('search-idle');
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wakeFromIdle();
  else {
    clearTimeout(idleTimer);
    document.body.classList.remove('search-idle');
  }
});

wakeFromIdle();
