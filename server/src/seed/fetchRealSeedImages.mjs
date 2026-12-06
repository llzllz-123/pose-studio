import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { SERVER_ROOT } from '../config.js';
import { dHash, hamming } from '../services/imageService.js';

const OUT_DIR = path.join(SERVER_ROOT, 'seed-images');
fs.mkdirSync(OUT_DIR, { recursive: true });

const UA = 'PoseStudioPersonal/2.1 (https://localhost)';

/** 每个动作精准对应真实图源查询（真人摄影走 Openverse/Wikimedia，番剧主角走 Safebooru） */
const TASKS = [
  // —— 电影 & 古风剑/街角/雪地 ——
  { id: 'P001', kind: 'photo', queries: ['hanfu sword woman portrait', 'chinese hanfu bamboo forest portrait', 'hanfu woman portrait'] },
  { id: 'P002', kind: 'photo', queries: ['woman sword cosplay portrait', 'hanfu ancient wall woman', 'chinese traditional costume sword woman'] },
  { id: 'P003', kind: 'photo', queries: ['woman neon night street portrait asian', 'cyberpunk neon portrait woman night', 'hong kong night street woman portrait'] },
  { id: 'P004', kind: 'photo', queries: ['woman snow winter portrait looking up', 'asian woman snow portrait', 'girl snow winter portrait'] },
  { id: 'P005', kind: 'photo', queries: ['woman red coat snow portrait', 'chinese hanfu snow portrait', 'woman winter portrait coat'] },

  // —— 4 个二次元番剧主角（Safebooru 精准角色 + 动作标签） ——
  { id: 'P006', kind: 'anime', tagsList: ['frieren 1girl solo staff rating:general', 'frieren 1girl solo rating:general'] },
  { id: 'P007', kind: 'anime', tagsList: ['violet_evergarden 1girl solo umbrella rating:general', 'violet_evergarden 1girl solo rating:general'] },
  { id: 'P008', kind: 'anime', tagsList: ['kochou_shinobu 1girl solo butterfly rating:general', 'kochou_shinobu 1girl solo rating:general'] },
  { id: 'P009', kind: 'anime', tagsList: ['gotoh_hitori 1girl solo sitting rating:general', 'gotoh_hitori 1girl solo rating:general'] },

  // —— 爆款 & 获奖 & 原创真人实拍 ——
  { id: 'P010', kind: 'photo', queries: ['woman oil paper umbrella hanfu', 'asian woman red umbrella portrait', 'woman umbrella alley portrait'] },
  { id: 'P011', kind: 'photo', queries: ['chinese qipao umbrella portrait', 'woman umbrella red wall portrait', 'asian woman umbrella portrait'] },
  { id: 'P012', kind: 'photo', queries: ['woman leaning wall street portrait', 'fashion woman leaning against wall', 'girl leaning wall street fashion'] },
  { id: 'P013', kind: 'photo', queries: ['woman white dress beach running hat', 'woman straw hat beach portrait', 'girl beach dress sunset'] },
  { id: 'P014', kind: 'photo', queries: ['woman holding flowers field portrait', 'girl smelling flowers portrait', 'woman bouquet flower garden portrait'] },
  { id: 'P015', kind: 'photo', queries: ['woman holding flower face window portrait', 'girl flowers close up portrait', 'woman rose portrait window light'] },
  { id: 'P016', kind: 'photo', queries: ['woman sunset backlight reeds field portrait', 'woman golden hour grass backlit portrait', 'girl sunset field backlight'] },
  { id: 'P017', kind: 'photo', queries: ['chinese woman fan hanfu portrait', 'asian woman holding fan traditional', 'woman folding fan portrait'] },
  { id: 'P018', kind: 'photo', queries: ['woman sitting traditional corridor hanfu', 'asian woman sitting pavilion traditional', 'kimono woman sitting corridor'] },
  { id: 'P019', kind: 'photo', queries: ['woman reading book by window portrait', 'girl reading book window light cafe', 'woman holding book window'] },
  { id: 'P020', kind: 'photo', queries: ['woman umbrella bridge water portrait', 'asian woman kimono umbrella bridge', 'woman standing bridge river portrait'] },
  { id: 'P021', kind: 'photo', queries: ['woman cherry blossom tree portrait', 'asian girl sakura blossom portrait', 'woman under cherry blossoms'] },
  { id: 'P022', kind: 'photo', queries: ['woman holding lantern night portrait', 'asian woman red lantern night', 'girl lantern evening portrait'] },
  { id: 'P023', kind: 'photo', queries: ['woman holding vintage camera street portrait', 'girl taking photo film camera portrait', 'asian girl holding camera'] },
  { id: 'P024', kind: 'photo', queries: ['woman leaning railing river sunset portrait', 'girl balcony railing portrait wind', 'woman railing bridge portrait'] },

  // —— 3 条待审发现池真实图 ——
  { id: 'INB1', kind: 'anime', tagsList: ['maomao_(kusuriya_no_hitorigoto) 1girl solo rating:general', 'kusuriya_no_hitorigoto 1girl solo rating:general'] },
  { id: 'INB2', kind: 'photo', queries: ['chinese hanfu forest woman portrait', 'asian woman traditional dress forest'] },
  { id: 'INB3', kind: 'photo', queries: ['woman spiral staircase looking up portrait', 'girl staircase fashion portrait'] }
];

const seenHashes = [];

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function downloadAndValidate(url, minW = 360) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const ct = r.headers.get('content-type') || '';
  if (!ct.startsWith('image/')) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 15000) return null;
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height || meta.width < minW || meta.height < minW) return null;
    const h = await dHash(buf);
    if (seenHashes.some((prev) => hamming(prev, h) <= 6)) return null;
    // 统一转存高质量 JPEG 到 seed-images 目录下，供 seed.js 压制为双档 WebP
    const cleanBuf = await sharp(buf)
      .rotate()
      .resize({ width: 1440, height: 1800, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    seenHashes.push(h);
    return { buf: cleanBuf, width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

async function searchOpenverse(query) {
  const urls = [];
  for (const aspect of ['tall', '']) {
    const u = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&category=photograph&page_size=12${aspect ? `&aspect_ratio=${aspect}` : ''}`;
    try {
      const data = await fetchJson(u);
      for (const item of data.results || []) {
        if (item.url && !item.url.endsWith('.svg')) {
          urls.push({
            url: item.url,
            thumb: item.thumbnail,
            author: item.creator || 'Openverse Photographer',
            source_url: item.foreign_landing_url || item.url,
            platform: item.source ? `Openverse · ${item.source}` : 'Openverse 摄影库'
          });
        }
      }
      if (urls.length >= 6) break;
    } catch {
      // try next
    }
  }
  return urls;
}

async function searchWikimedia(query) {
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1200&format=json`;
    const data = await fetchJson(u);
    const pages = Object.values(data?.query?.pages || {});
    return pages
      .map((p) => {
        const info = p.imageinfo?.[0];
        if (!info || !/^image\/(jpeg|png|webp)$/.test(info.mime || '')) return null;
        return {
          url: info.thumburl || info.url,
          author: (info.extmetadata?.Artist?.value || '').replace(/<[^>]+>/g, '').trim().slice(0, 30) || 'Wikimedia Commons',
          source_url: info.descriptionurl || info.url,
          platform: 'Wikimedia Commons'
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function searchSafebooru(tags) {
  try {
    const u = `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=12&tags=${encodeURIComponent(tags)}`;
    const list = await fetchJson(u);
    if (!Array.isArray(list)) return [];
    // 优先竖屏构图
    const sorted = [...list].sort((a, b) => (b.height / (b.width || 1)) - (a.height / (a.width || 1)));
    return sorted
      .map((p) => ({
        url: p.sample_url || p.file_url,
        author: p.owner || 'Safebooru',
        source_url: `https://safebooru.org/index.php?page=post&s=view&id=${p.id}`,
        platform: 'Safebooru 番剧图库'
      }))
      .filter((x) => x.url);
  } catch {
    return [];
  }
}

async function processTask(task) {
  const outPath = path.join(OUT_DIR, `${task.id}.jpg`);
  const candidates = [];

  if (task.kind === 'anime') {
    for (const tags of task.tagsList) {
      candidates.push(...(await searchSafebooru(tags)));
      if (candidates.length >= 6) break;
    }
  } else {
    for (const q of task.queries) {
      candidates.push(...(await searchOpenverse(q)));
      if (candidates.length < 4) candidates.push(...(await searchWikimedia(q)));
      if (candidates.length >= 8) break;
    }
  }

  for (const cand of candidates) {
    const got = await downloadAndValidate(cand.url) || (cand.thumb ? await downloadAndValidate(cand.thumb) : null);
    if (got) {
      fs.writeFileSync(outPath, got.buf);
      return { id: task.id, ok: true, author: cand.author, source_url: cand.source_url, platform: cand.platform, bytes: got.buf.length };
    }
  }
  return { id: task.id, ok: false };
}

async function main() {
  const manifest = {};
  let okCount = 0;
  // 控制并发为 4，既快又不触发公共接口限流
  for (let i = 0; i < TASKS.length; i += 4) {
    const batch = TASKS.slice(i, i + 4);
    const resList = await Promise.all(batch.map(processTask));
    for (const r of resList) {
      if (r.ok) {
        okCount++;
        manifest[r.id] = { author: r.author, source_url: r.source_url, platform: r.platform };
        console.log(`✅ ${r.id} <- ${r.platform} (${Math.round(r.bytes / 1024)}KB)`);
      } else {
        console.log(`❌ ${r.id} 未匹配到合适图片`);
      }
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\n完成：${okCount}/${TASKS.length} 张真实高清示例图已保存至 ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
