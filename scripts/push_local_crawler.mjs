#!/usr/bin/env node
/**
 * 通道 B：本地电脑跑完 MediaCrawler / gallery-dl 后的「待审包」一键推送脚本
 *
 * 用法示例（在家里电脑运行，保护 2核2G 云服务器内存与社交账号安全）：
 *   node scripts/push_local_crawler.mjs --dir ./crawler_out --server http://你的公网IP:3000 --password 你的后台口令 --channel 爆款
 *
 * 目录约定：
 *   ./crawler_out/ 下放采集到的 jpg/png/webp 图片，可选附带同目录 metadata.json（数组，含 title/source_url/author/likes/collects）
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const args = Object.fromEntries(
  argv.reduce((acc, cur, idx, arr) => (cur.startsWith('--') && arr[idx + 1] && !arr[idx + 1].startsWith('--') ? [...acc, [cur.slice(2), arr[idx + 1]]] : acc), [])
);

const dir = path.resolve(args.dir || '.');
const server = (args.server || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const password = args.password || process.env.ADMIN_PASSWORD || '';
const sitePassword = args['site-password'] || process.env.SITE_PASSWORD || '';
const channel = args.channel || '爆款';
const asyncMode = flags.has('--async');

if (!fs.existsSync(dir)) {
  console.error(`目录不存在: ${dir}`);
  process.exit(1);
}

const metaPath = path.join(dir, 'metadata.json');
const metaByFile = new Map();
if (fs.existsSync(metaPath)) {
  for (const m of JSON.parse(fs.readFileSync(metaPath, 'utf8'))) {
    if (m.filename) metaByFile.set(m.filename, m);
  }
}

function collectImageFiles(rootDir) {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(jpe?g|png|webp)$/i.test(ent.name)) {
        out.push({ full, name: ent.name });
      }
    }
  };
  walk(rootDir);
  return out;
}

const files = collectImageFiles(dir);
console.log(`准备从 ${dir} 推送 ${files.length} 张参考图至 ${server}/api/admin/sync-inbox${asyncMode ? '?async=1' : ''} ...`);

// 按 post_group_id 聚合成批，确保同一套图的所有图片一定在同一次请求里发送（不拆散套图）
const units = [];
const unitMap = new Map();
for (const fileObj of files) {
  const m = metaByFile.get(fileObj.name) || {};
  const gKey = m.post_group_id || (m.group_as_set && m.source_url ? m.source_url : '');
  if (gKey && unitMap.has(gKey)) {
    units[unitMap.get(gKey)].push({ fileObj, m });
  } else {
    if (gKey) unitMap.set(gKey, units.length);
    units.push([{ fileObj, m }]);
  }
}

const batches = [];
let curBatch = [];
const maxFilesPerBatch = 36;
for (const u of units) {
  if (curBatch.length > 0 && curBatch.length + u.length > maxFilesPerBatch) {
    batches.push(curBatch);
    curBatch = [];
  }
  curBatch.push(...u);
}
if (curBatch.length) batches.push(curBatch);

for (let bIdx = 0; bIdx < batches.length; bIdx++) {
  const slice = batches[bIdx];
  const fd = new FormData();
  const metas = [];
  for (const { fileObj, m } of slice) {
    const name = fileObj.name;
    const buf = fs.readFileSync(fileObj.full);
    fd.append('images', new Blob([buf]), name);
    metas.push({
      source_pipe: 'B',
      source_channel: m.source_channel || channel,
      source_platform: m.source_platform || 'MediaCrawler本地采集',
      title: m.title || path.parse(name).name,
      work_title: m.work_title || '',
      character_name: m.character_name || '',
      source_url: m.source_url || '',
      raw_image_url: m.raw_image_url || '',
      author: m.author || '',
      main_prop: m.main_prop || '',
      fit_scenes: Array.isArray(m.fit_scenes) ? m.fit_scenes : undefined,
      note_content: m.note_content || '',
      post_group_id: m.post_group_id || '',
      group_as_set: Boolean(m.group_as_set || m.post_group_id),
      metrics: { likes: m.likes || 0, collects: m.collects || 0 }
    });
  }
  fd.append('metadata', JSON.stringify(metas));

  const headers = {};
  if (password) headers['x-admin-password'] = password;
  if (sitePassword) headers['x-site-password'] = sitePassword;

  const resp = await fetch(`${server}/api/admin/sync-inbox${asyncMode ? '?async=1' : ''}`, {
    method: 'POST',
    headers,
    body: fd
  });
  const json = await resp.json();
  if (!resp.ok) {
    console.error('推送失败:', json);
    process.exit(1);
  }
  if (json.async) {
    console.log(`批次 ${bIdx + 1} 已入异步队列（202 Accepted）：排队 ${json.queued} 套（共 ${json.fileCount} 张图）`);
  } else {
    console.log(
      `批次 ${bIdx + 1} 完成：入快审台 ${json.imported}/${json.total} 套（共 ${json.importedImages ?? json.imported} 张图 · 高分配对 ${json.matchedHigh ?? 0} · 去重拦截 ${json.dedupSkipped ?? 0} · 质检淘汰 ${json.qualitySkipped ?? 0}）`
    );
  }
}
