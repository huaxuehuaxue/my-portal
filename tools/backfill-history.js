#!/usr/bin/env node
'use strict';

/**
 * 回补 2012-07-30 → 2025-12-09 的必应壁纸（尽力取最高清）
 *
 * 数据来源按年代分段：
 *   1) 2012-07-30 ~ 2019-05-09：bing.npanuhin.me 的美区归档（那几年必应本身只保留到 1080p 以内）
 *   2) 2019-05-10 ~ 2025-12-09：中文归档的原始 id，直接向必应要 UHD（部分图长边超过 8000px）
 *
 * 用法：
 *   node tools/backfill-history.js
 *   FROM=2012-07-30 TO=2015-12-31 node tools/backfill-history.js
 *   CONCURRENCY=8 node tools/backfill-history.js
 *   FORCE=1 ... # 空间不够也硬下
 *
 * 特点：
 * - 断点续跑：已存在且达到该年代上限宽度的图会跳过
 * - 清单 data/archive-manifest.json 记录每张图的标题/来源/分辨率，服务端据此列「换一张」目录
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const DEST = process.env.WALLPAPER_DIR || path.join(__dirname, '..', 'wallpapers');
const MANIFEST = process.env.MANIFEST || path.join(__dirname, '..', 'data', 'archive-manifest.json');
const CONCURRENCY = Number(process.env.CONCURRENCY || 6);
const FROM = process.env.FROM || '2012-07-30';
const TO = process.env.TO || '2025-12-09';
const CUTOVER = '2019-05-10'; // 这之后必应开始提供 UHD
const FORCE = process.env.FORCE === '1';

const US_JSON = 'https://bing.npanuhin.me/US-en.json';
const CN_JSON = 'https://raw.githubusercontent.com/Zhu-junwei/bing-wallpaper-archive/master/Bing_zh-CN_all.json';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const pad = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    }
    i += 2 + len;
  }
  return null;
}

async function readDims(file) {
  try {
    const fh = await fsp.open(file, 'r');
    const st = await fh.stat();
    const size = Math.min(524288, st.size);
    const buf = Buffer.alloc(size);
    await fh.read(buf, 0, size, 0);
    await fh.close();
    return jpegSize(buf);
  } catch {
    return null;
  }
}

function curlDownload(url, file) {
  return new Promise((resolve, reject) => {
    const tmp = `${file}.part`;
    execFile(
      'curl',
      [
        '-sS', '--fail', '-m', '180', '--retry', '2', '--retry-delay', '1',
        '-A', UA,
        '-e', 'https://www.bing.com/',
        '-o', tmp,
        url,
      ],
      { maxBuffer: 1024 * 1024 },
      async (err) => {
        if (err) return reject(err);
        try {
          const st = await fsp.stat(tmp);
          if (st.size < 30000) throw new Error(`文件过小（${st.size}B）`);
          await fsp.rename(tmp, file);
          resolve(st.size);
        } catch (error) {
          await fsp.rm(tmp, { force: true }).catch(() => {});
          reject(error);
        }
      },
    );
  });
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

async function dirSize(dir) {
  let total = 0;
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!name.endsWith('.jpg')) continue;
    try {
      total += (await fsp.stat(path.join(dir, name))).size;
    } catch {
      /* 忽略 */
    }
  }
  return total;
}

/* ---------- 数据准备 ---------- */

async function buildTasks() {
  console.log('拉取归档索引…');
  const [us, cn] = await Promise.all([fetchJson(US_JSON), fetchJson(CN_JSON)]);
  const cnImages = Array.isArray(cn) ? cn : cn.images;

  const tasks = [];
  const isoFromCompact = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

  // 老年代：美区托管图（日期 → 直链）
  for (const item of us) {
    if (!item || !item.date || !item.url) continue;
    if (item.date < FROM || item.date >= CUTOVER) continue;
    tasks.push({
      iso: item.date,
      title: (item.title || '').trim(),
      copyright: (item.copyright || '').trim(),
      source: 'us-archive',
      candidates: [item.url.replace(/^http:/, 'https:')],
      minWidth: 900,
      label: '美区归档',
    });
  }

  // 新年代：中文归档 id → 必应 UHD
  const map = new Map();
  for (const item of cnImages) {
    if (!item || !item.enddate || !item.urlbase) continue;
    const iso = isoFromCompact(String(item.enddate));
    if (iso < CUTOVER || iso > TO) continue;
    if (map.has(iso)) continue;
    map.set(iso, {
      iso,
      title: (item.title || '').trim(),
      copyright: (item.copyright || '').trim(),
      source: 'cn-bing',
      candidates: [
        `https://cn.bing.com${item.urlbase}_UHD.jpg`,
        `https://cn.bing.com${item.urlbase}_1920x1080.jpg`,
      ],
      minWidth: 3000,
      label: '必应UHD',
    });
  }
  tasks.push(...map.values());

  // 只处理窗口内的
  const filtered = tasks.filter((t) => t.iso >= FROM && t.iso <= TO);
  filtered.sort((a, b) => b.iso.localeCompare(a.iso)); // 新 → 旧
  return filtered;
}

/* ---------- 主流程 ---------- */

(async () => {
  const startedAt = Date.now();
  await fsp.mkdir(DEST, { recursive: true });
  await fsp.mkdir(path.dirname(MANIFEST), { recursive: true });

  let manifest = { items: {} };
  try {
    const raw = JSON.parse(await fsp.readFile(MANIFEST, 'utf8'));
    if (raw && raw.items) manifest = raw;
  } catch {
    /* 新清单 */
  }

  const tasks = await buildTasks();
  const natural = { from: FROM, to: TO };
  console.log(`窗口 ${natural.from} ~ ${natural.to}，任务 ${tasks.length} 天（已有清单 ${Object.keys(manifest.items).length} 条）`);

  const usCount = tasks.filter((t) => t.source === 'us-archive').length;
  const cnCount = tasks.length - usCount;
  console.log(`分段：2012–2019 美区 ${usCount} 天；2019-05-10 起 UHD ${cnCount} 天`);

  // 空间预估：老图约 0.3MB，UHD 约 5MB
  const estimate = usCount * 0.35e6 + cnCount * 5e6;
  const st = await fsp.statfs(DEST);
  const free = st.bavail * st.bsize;
  console.log(`预计占用 ${(estimate / 1024 ** 3).toFixed(1)} GB，可用 ${(free / 1024 ** 3).toFixed(1)} GB`);
  if (!FORCE && free < estimate * 1.15 + 2 * 1024 ** 3) {
    console.error('空间可能不够，已停止。确认后加 FORCE=1 重跑。');
    process.exit(1);
  }

  let finished = 0;
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  const failedList = [];
  const queue = [...tasks];
  const total = tasks.length;

  let manifestDirty = false;
  let lastFlush = Date.now();
  async function flushManifest(force = false) {
    if (!manifestDirty && !force) return;
    if (!force && Date.now() - lastFlush < 15000) return;
    manifest.updatedAt = new Date().toISOString();
    const tmp = `${MANIFEST}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(manifest));
    await fsp.rename(tmp, MANIFEST);
    manifestDirty = false;
    lastFlush = Date.now();
  }

  process.on('SIGINT', async () => {
    console.log('\n收到中断，保存清单…');
    await flushManifest(true);
    process.exit(130);
  });

  async function worker() {
    while (queue.length) {
      const task = queue.shift();
      const file = path.join(DEST, `${task.iso}.jpg`);
      const existing = await fsp.stat(file).catch(() => null);
      const dims = existing ? await readDims(file) : null;

      // 已经达到该年代的上限宽度就跳过（老图 900+，UHD 3000+）
      if (dims && dims.width >= task.minWidth) {
        skipped += 1;
        finished += 1;
        manifest.items[task.iso] = {
          title: task.title,
          copyright: task.copyright,
          source: task.source,
          width: dims.width,
          height: dims.height,
        };
        manifestDirty = true;
        continue;
      }

      let ok = false;
      let lastError;
      let usedUrl = '';

      for (const url of task.candidates) {
        try {
          await curlDownload(url, file);
          const got = await readDims(file);
          const size = (await fsp.stat(file)).size;
          manifest.items[task.iso] = {
            title: task.title,
            copyright: task.copyright,
            source: task.source,
            width: got ? got.width : null,
            height: got ? got.height : null,
          };
          manifestDirty = true;
          downloaded += 1;
          finished += 1;
          ok = true;
          usedUrl = url;
          if (finished % 10 === 0 || finished === total || (got && got.width >= 5000)) {
            console.log(
              `[${finished}/${total}] ${task.iso} ${got ? `${got.width}×${got.height}` : '?'} ` +
                `${(size / 1048576).toFixed(1)}MB`,
            );
          }
          break;
        } catch (err) {
          lastError = err;
          await sleep(500);
        }
      }

      if (!ok) {
        failed += 1;
        finished += 1;
        failedList.push({ iso: task.iso, error: lastError?.message || '未知错误' });
        if (failedList.length <= 20) console.warn(`[${finished}/${total}] ${task.iso} 失败：${lastError?.message}`);
        await sleep(300);
      }

      await flushManifest().catch(() => {});
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, () => worker()));
  await flushManifest(true);

  const secs = ((Date.now() - startedAt) / 1000).toFixed(0);
  const size = await dirSize(DEST);
  console.log('');
  console.log(`完成：新增 ${downloaded} 张，跳过 ${skipped} 张，失败 ${failed} 张，用时 ${secs}s`);
  console.log(`目录体积约 ${(size / 1024 ** 3).toFixed(2)} GB，清单 ${Object.keys(manifest.items).length} 条`);

  if (failedList.length) {
    console.log(`失败 ${failedList.length} 天（重跑会自动补）：`);
    for (const row of failedList.slice(0, 20)) console.log(`  ${row.iso}  ${row.error}`);
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error('回补失败：', err);
  process.exit(1);
});
