#!/usr/bin/env node
'use strict';

/**
 * 向前回补必应每日壁纸（默认近 365 天，全部取 UHD 3840×2160）
 *
 * 用法：
 *   node tools/backfill.js
 *   BACKFILL_DAYS=30 node tools/backfill.js
 *   CONCURRENCY=8 node tools/backfill.js
 *
 * 说明：
 * - 索引来自 bing.npanuhin.me（带多年历史，直接给 UHD 直链），官方接口只回溯 8 天
 * - 下载走系统 curl：多连接并行更稳，单张失败会自动重试并退回 1080p
 * - 已存在且宽度 ≥3000 的图会跳过；1080p 旧图会被 4K 覆盖
 * - 断点续跑：随时 Ctrl+C，再运行会跳过已完成的
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const DEST = process.env.WALLPAPER_DIR || path.join(__dirname, '..', 'wallpapers');
const DAYS = Number(process.env.BACKFILL_DAYS || 365);
const CONCURRENCY = Number(process.env.CONCURRENCY || 6);
const ARCHIVE_JSON = process.env.ARCHIVE_JSON || 'https://bing.npanuhin.me/CN-zh.json';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const pad = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isoDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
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
          if (st.size < 50000) throw new Error(`文件过小（${st.size}B）`);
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

async function fileSize(file) {
  try {
    return (await fsp.stat(file)).size;
  } catch {
    return 0;
  }
}

async function dirSize(dir) {
  let total = 0;
  try {
    for (const name of await fsp.readdir(dir)) {
      if (!name.endsWith('.jpg')) continue;
      total += await fileSize(path.join(dir, name));
    }
  } catch {
    /* 忽略 */
  }
  return total;
}

(async () => {
  const startedAt = Date.now();
  await fsp.mkdir(DEST, { recursive: true });
  console.log(`归档目录：${DEST}`);
  console.log('拉取归档索引（bing.npanuhin.me）…');

  const all = await fetchJson(ARCHIVE_JSON);
  if (!Array.isArray(all) || !all.length) throw new Error('索引为空');

  const today = new Date();
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - DAYS);
  const from = isoDate(cutoff);
  const to = isoDate(today);

  const items = all
    .filter((e) => e && typeof e.date === 'string' && e.date >= from && e.date <= to && e.bing_url)
    .sort((a, b) => b.date.localeCompare(a.date)); // 新 → 旧，先把今天备好

  console.log(`窗口 ${from} ~ ${to}，索引内 ${items.length} 天`);

  let finished = 0;
  let downloaded = 0;
  let skipped = 0;
  const failed = [];
  const queue = [...items];
  const total = items.length;

  async function worker() {
    while (queue.length) {
      const item = queue.shift();
      const date = item.date;
      const file = path.join(DEST, `${date}.jpg`);

      if (await isHighRes(file)) {
        skipped += 1;
        finished += 1;
        continue;
      }

      const uhd = String(item.bing_url).replace(/^http:/, 'https:');
      const candidates = [uhd];
      if (uhd.includes('_UHD.jpg')) candidates.push(uhd.replace('_UHD.jpg', '_1920x1080.jpg'));

      let ok = false;
      let lastError;
      for (let idx = 0; idx < candidates.length && !ok; idx += 1) {
        try {
          await curlDownload(candidates[idx], file);
          const buf = await fsp.readFile(file).then((b) => b.subarray(0, 524288));
          const dim = jpegSize(buf);
          downloaded += 1;
          finished += 1;
          ok = true;
          console.log(
            `[${finished}/${total}] ${date} ${dim ? `${dim.width}×${dim.height}` : '?'} ` +
              `${((await fileSize(file)) / 1048576).toFixed(1)}MB${idx > 0 ? '（1080p 兜底）' : ''}`,
          );
        } catch (err) {
          lastError = err;
          await sleep(800);
        }
      }

      if (!ok) {
        failed.push({ date, error: lastError?.message || '未知错误' });
        finished += 1;
        console.warn(`[${finished}/${total}] ${date} 失败：${lastError?.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, () => worker()));

  const secs = ((Date.now() - startedAt) / 1000).toFixed(0);
  const size = await dirSize(DEST);
  console.log('');
  console.log(`完成：新增 ${downloaded} 张，跳过 ${skipped} 张（已是 4K），失败 ${failed.length} 张，用时 ${secs}s`);
  console.log(`目录体积约 ${(size / 1024 / 1024 / 1024).toFixed(2)} GB，共 ${total - failed.length} 天`);
  if (failed.length) {
    console.log('失败清单（重跑会自动补）：');
    for (const row of failed) console.log(`  ${row.date}  ${row.error}`);
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error('回补失败：', err);
  process.exit(1);
});
