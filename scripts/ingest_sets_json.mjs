#!/usr/bin/env node
/**
 * 将浏览器提取的整套 JSON（[{ source_url, title, author, likes_num, note_content, img_urls[], source_platform }]）
 * 并发下载高清套图并按帖打包推送到 http://127.0.0.1:3000/api/admin/sync-inbox。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const jsonPath = process.argv[2];
const batchTag = process.argv[3] || `batch_${Date.now().toString(36)}`;
if (!jsonPath || !fs.existsSync(jsonPath)) {
  console.error('用法: node scripts/ingest_sets_json.mjs <sets.json> [batchTag]');
  process.exit(1);
}

const posts = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const outDir = path.resolve('tools/crawler_staging', batchTag);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

function guessProp(text) {
  const s = String(text || '');
  if (/大剑|长剑|古剑|持剑|佩剑|剑拍|拔剑|刀/.test(s)) return '剑';
  if (/油纸伞|雨伞|撑伞|打伞|伞动态|持伞|遮阳伞|伞/.test(s)) return '伞';
  if (/花束|花朵|鲜花|花丛|花海|捧花|拿花|玫瑰|向日葵/.test(s)) return '花';
  if (/折扇|团扇|扇子|摇扇/.test(s)) return '扇子';
  if (/法杖|魔杖|权杖/.test(s)) return '法杖';
  if (/灯笼|花灯|提灯/.test(s)) return '灯笼';
  if (/草帽|贝雷帽|渔夫帽|帽子/.test(s)) return '帽子';
  if (/看书|书本|读书|翻书|拿书/.test(s)) return '书';
  if (/拍立得|相机|咖啡|气球|耳机|墨镜|吉他|道具/.test(s)) return '小道具';
  return '空手';
}

const metadata = [];
const CONCURRENCY = 8;

async function downloadOne(url, referer) {
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: referer
    },
    signal: AbortSignal.timeout(18000)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  const ct = resp.headers.get('content-type') || '';
  const ext = ct.includes('jpeg') || url.includes('.jpeg') ? '.jpg' : ct.includes('png') ? '.png' : '.webp';
  return { buf, ext };
}

const tasks = [];
posts.forEach((post, pIdx) => {
  const likes = Number(post.likes_num ?? post.likes ?? 0);
  if (likes < 1000) return;
  const platform = post.source_platform || (String(post.source_url || '').includes('xiaohongshu') ? '小红书' : '抖音');
  const referer = platform === '小红书' ? 'https://www.xiaohongshu.com/' : 'https://www.douyin.com/';
  const noteIdMatch = String(post.source_url || '').match(/\/(?:note|explore|search_result)\/([a-zA-Z0-9]+)/);
  const groupId = `${platform === '小红书' ? 'xhs' : 'dy'}_${noteIdMatch ? noteIdMatch[1] : `${batchTag}_${pIdx + 1}`}`;
  const urls = Array.isArray(post.img_urls) ? post.img_urls.slice(0, 10) : [];
  const mainProp = post.main_prop || guessProp(`${post.title || ''} ${post.note_content || ''}`);
  urls.forEach((u, i) => {
    tasks.push({ pIdx, i, url: u, referer, platform, groupId, post, likes, mainProp });
  });
});

let cursor = 0;
let okFiles = 0;
const resultsByOrder = [];

async function worker() {
  while (cursor < tasks.length) {
    const idx = cursor++;
    const t = tasks[idx];
    try {
      const { buf, ext } = await downloadOne(t.url, t.referer);
      const fname = `${String(t.pIdx + 1).padStart(3, '0')}_${t.groupId}_${String(t.i + 1).padStart(2, '0')}${ext}`;
      fs.writeFileSync(path.join(outDir, fname), buf);
      resultsByOrder[idx] = {
        filename: fname,
        source_channel: '爆款',
        source_platform: t.platform,
        title: String(t.post.title || '人像拍照姿势参考').trim().slice(0, 48),
        source_url: t.post.source_url || '',
        raw_image_url: t.url,
        author: t.post.author || '',
        likes: t.likes,
        collects: 0,
        main_prop: t.mainProp,
        note_content: String(t.post.note_content || '').trim(),
        post_group_id: t.groupId,
        group_as_set: true
      };
      okFiles++;
    } catch {
      // skip single failed image
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, tasks.length)) }, () => worker()));
for (const r of resultsByOrder) {
  if (r) metadata.push(r);
}

fs.writeFileSync(path.join(outDir, 'metadata.json'), JSON.stringify(metadata, null, 2), 'utf8');
const uniqueSets = new Set(metadata.map((m) => m.post_group_id)).size;
console.log(`✅ 批次 ${batchTag}：下载成功 ${okFiles}/${tasks.length} 张图（共 ${uniqueSets} 套），开始推送过五关流水线...`);

const pushRes = spawnSync(
  process.execPath,
  ['scripts/push_local_crawler.mjs', '--dir', outDir, '--server', 'http://127.0.0.1:3000', '--channel', '爆款'],
  { stdio: 'inherit' }
);
process.exit(pushRes.status ?? 0);
