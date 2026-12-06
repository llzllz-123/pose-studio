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

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((acc, cur, idx, arr) => (cur.startsWith('--') ? [...acc, [cur.slice(2), arr[idx + 1] || '']] : acc), [])
);

const dir = path.resolve(args.dir || '.');
const server = (args.server || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const password = args.password || '';
const channel = args.channel || '爆款';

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

const files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
console.log(`准备从 ${dir} 推送 ${files.length} 张参考图至 ${server}/api/admin/sync-inbox ...`);

const batchSize = 10;
for (let i = 0; i < files.length; i += batchSize) {
  const slice = files.slice(i, i + batchSize);
  const fd = new FormData();
  const metas = [];
  for (const name of slice) {
    const buf = fs.readFileSync(path.join(dir, name));
    fd.append('images', new Blob([buf]), name);
    const m = metaByFile.get(name) || {};
    metas.push({
      source_channel: m.source_channel || channel,
      source_platform: m.source_platform || 'MediaCrawler本地采集',
      title: m.title || path.parse(name).name,
      work_title: m.work_title || '',
      character_name: m.character_name || '',
      source_url: m.source_url || '',
      author: m.author || '',
      metrics: { likes: m.likes || 0, collects: m.collects || 0 }
    });
  }
  fd.append('metadata', JSON.stringify(metas));

  const resp = await fetch(`${server}/api/admin/sync-inbox`, {
    method: 'POST',
    headers: password ? { 'x-admin-password': password } : {},
    body: fd
  });
  const json = await resp.json();
  if (!resp.ok) {
    console.error('推送失败:', json);
    process.exit(1);
  }
  console.log(`批次 ${Math.floor(i / batchSize) + 1} 完成：入待审池 ${json.imported}/${json.total} 张（其余为重复图自动拦截）`);
}
