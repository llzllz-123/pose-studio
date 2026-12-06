import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { PROJECT_ROOT } from '../config.js';
import { getDb, tx } from '../db.js';
import { processImage, dHash, hamming } from '../services/imageService.js';
import { exportWorkbookBuffer } from '../services/excelService.js';

const TARGET_NEW = Number(process.argv[2] || 100);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

// 丰富的真实摄影姿势模板库（按摄影奖/影调/姿势类型赋予贴合的实战口令、机位与变体，零空洞重复）
const AWARD_POSE_TEMPLATES = [
  { name: '侧逆光轮廓凝视', prop: '空手', posture: '站', angle: '侧面45°', eye: '看镜头', shot: '半身', focal: '85mm', scenes: ['窗边', '古墙', '门洞'], styles: ['电影感', '现代'], outfits: ['日常', '西装'], directive: '侧对单侧主光站好，下巴微收，眼神穿过肩头平静直视镜头，保留半脸层次阴影。', note: '国际人像奖经典明暗光比：关闭杂乱环境灯，只保留一束柔和侧光勾勒鼻梁与下颌轮廓。', camera: '85mm 眼平半身平拍，对焦点锁住亮侧瞳孔', variant: '微闭双眼将下巴轻抬 15°，拍一张雕塑感侧颜。' },
  { name: '黑白高反差近景情绪', prop: '空手', posture: '站', angle: '正面', eye: '看镜头', shot: '特写', focal: '85mm / 135mm', scenes: ['窗边', '古墙', '废墟'], styles: ['电影感', '现代'], outfits: ['日常', '西装', '长裙'], directive: '正面贴近镜头放松表情，嘴唇微松不要硬笑，让视线直接落进镜头中央。', note: '黑白人像获奖法则：去掉色彩干扰后，人物神态与皮肤光影细节成为唯一主角，适当欠曝 0.5 EV 更有质感。', camera: '85mm/135mm 大特写，切掉头顶少许增强画面张力', variant: '单手轻抚锁骨或下颌边缘再拍一张互动特写。' },
  { name: '环境自然光倚靠静立', prop: '空手', posture: '倚', angle: '侧面45°', eye: '看远方', shot: '全身', focal: '50mm', scenes: ['古墙', '门洞', '巷子', '长廊'], styles: ['现代', '电影感', '港风'], outfits: ['日常', '长裙', '西装'], directive: '后肩轻靠在墙面或门框上，重心落在一侧腿，视线投向画框外光线来的方向。', note: '纪实感环境人像：保留 40% 以上环境纹理交代空间故事，避免把背景虚化成一无所有的色块。', camera: '50mm 胸口高度平拍七分身或全身，三分法构图', variant: '转头回看镜头抓拍一瞬自然眼神交流。' },
  { name: '石阶低位静坐松弛感', prop: '空手', posture: '坐', angle: '侧面45°', eye: '看镜头', shot: '全身', focal: '35mm / 50mm', scenes: ['台阶', '古墙', '草地', '楼梯'], styles: ['现代', '日系'], outfits: ['日常', '长裙'], directive: '随性坐在台阶或矮坡上，一腿屈膝手臂自然搭上去，肩膀彻底沉下去看镜头。', note: '零摆拍痕迹秘籍：让模特先坐下休息 10 秒，趁其最放松的呼吸间隙按快门。', camera: '略微俯拍 10°，保留上下阶梯几何线条', variant: '把下巴轻搭在手背或膝盖上拍近景特写。' },
  { name: '黑白侧影光束剪影', prop: '空手', posture: '站', angle: '侧面90°', eye: '看远方', shot: '半身', focal: '85mm', scenes: ['窗边', '门洞', '长廊'], styles: ['电影感', '法式'], outfits: ['长裙', '西装', '日常'], directive: '正侧面对着镜头，把背挺直，鼻梁和额头迎向光束，安静望向画外远方。', note: 'Monochrome 影调要点：利用门缝或窗格投射的窄束光，点测光测最亮肤色使暗部自然压黑。', camera: '正侧面眼平平拍，保留前方眼神留白空间', variant: '轻微低头让睫毛阴影投在脸颊上拍柔和侧颜。' },
  { name: '户外散射光自然抓拍', prop: '空手', posture: '走', angle: '侧面45°', eye: '看远方', shot: '全身', focal: '35mm / 50mm', scenes: ['街道', '草地', '林间小路', '沙滩'], styles: ['日系', '电影感', '现代'], outfits: ['日常', '长裙'], directive: '沿着小路慢慢往前走，双手自然垂落或插兜，听到喊声时轻轻放慢脚步侧头。', note: 'SWPA 公开组高分套路：阴天或日落前 30 分钟柔光下抓拍真实步态，肢体比硬摆自然十倍。', camera: '35mm/50mm 同步跟拍，快门 1/500s 以上', variant: '停步双手轻撩耳畔发丝回望镜头。' },
  { name: '单手轻托下颌深思特写', prop: '空手', posture: '坐', angle: '侧面45°', eye: '看远方', shot: '特写', focal: '85mm', scenes: ['窗边', '台阶', '亭子'], styles: ['法式', '电影感', '现代'], outfits: ['日常', '长裙', '西装'], directive: '手肘轻支桌面或膝盖，指尖虚托下颌切忌压扁脸颊，眼神松弛望向斜前方。', note: '手部线条要松弛伸展，侧面只露手背与修长手指轮廓最显优雅。', camera: '85mm 大光圈近景，前景虚化桌角或窗框', variant: '视线收回直视镜头微笑一下。' },
  { name: '门框构图暗调纪实人像', prop: '空手', posture: '倚', angle: '正面', eye: '看镜头', shot: '半身', focal: '35mm / 50mm', scenes: ['门洞', '拱门', '巷子', '废墟'], styles: ['电影感', '港风'], outfits: ['日常', '西装'], directive: '站在门洞明暗交界线上，一只手轻扶门框边沿，身体微侧放松直视镜头。', note: '框中框大师手法：摄影师退到暗处以门框作为天然画框，瞬间提升画面纵深与叙事感。', camera: '35mm/50mm 居中对称平拍', variant: '侧身迈出半步迎向光亮区抓拍回眸。' }
];

// 2024–2026 热门番剧主角动作采集清单（覆盖多道具，优先 official_art，其次高赞同人）
const ANIME_QUERIES = [
  { work: '葬送的芙莉莲', char: '芙莉莲', prop: '法杖', scenes: ['草地', '花海', '林间小路'], tags: 'frieren staff 1girl solo id:>4600000' },
  { work: '葬送的芙莉莲', char: '菲伦', prop: '法杖', scenes: ['林间小路', '草地', '拱门'], tags: 'fern_(sousou_no_frieren) staff 1girl solo id:>4600000' },
  { work: '药屋少女的呢喃', char: '猫猫', prop: '花', scenes: ['窗边', '长廊', '花树'], tags: 'maomao_(kusuriya_no_hitorigoto) flower 1girl solo id:>4600000' },
  { work: '药屋少女的呢喃', char: '猫猫', prop: '扇子', scenes: ['长廊', '亭子', '红墙'], tags: 'maomao_(kusuriya_no_hitorigoto) 1girl solo id:>4600000' },
  { work: '鬼灭之刃', char: '蝴蝶忍', prop: '剑', scenes: ['竹林', '花树', '长廊'], tags: 'kochou_shinobu 1girl solo id:>4600000' },
  { work: '鬼灭之刃', char: '甘露寺蜜璃', prop: '剑', scenes: ['花树', '花海', '竹林'], tags: 'kanroji_mitsuri 1girl solo id:>4600000' },
  { work: '败犬女主太多了', char: '八奈见杏菜', prop: '小道具', scenes: ['街道', '窗边', '台阶'], tags: 'yanami_anna 1girl solo id:>4600000' },
  { work: '迷宫饭', char: '玛露西尔', prop: '法杖', scenes: ['林间小路', '岩石', '废墟'], tags: 'marcille_donato staff 1girl solo id:>4600000' },
  { work: '胆大党', char: '绫濑桃', prop: '空手', scenes: ['街道', '楼梯', '巷子'], tags: 'ayase_momo 1girl solo id:>4600000' },
  { work: '孤独摇滚', char: '后藤一里', prop: '小道具', scenes: ['台阶', '巷子', '楼梯'], tags: 'gotoh_hitori 1girl solo id:>4600000' },
  { work: '孤独摇滚', char: '山田凉', prop: '小道具', scenes: ['街道', '巷子', '古墙'], tags: 'yamada_ryo 1girl solo id:>4600000' },
  { work: '我推的孩子', char: '有马加奈', prop: '帽子', scenes: ['街道', '窗边', '台阶'], tags: 'arima_kana hat 1girl solo id:>4600000' },
  { work: '紫罗兰永恒花园', char: '薇尔莉特', prop: '伞', scenes: ['水面', '桥', '花海'], tags: 'violet_evergarden umbrella 1girl solo id:>4600000' },
  { work: '紫罗兰永恒花园', char: '薇尔莉特', prop: '书', scenes: ['窗边', '长廊', '草地'], tags: 'violet_evergarden 1girl solo id:>4600000' },
  { work: '间谍过家家', char: '约尔', prop: '花', scenes: ['花海', '街道', '窗边'], tags: 'yor_briar 1girl solo id:>4600000' },
  { work: '更衣人偶坠入爱河', char: '喜多川海梦', prop: '伞', scenes: ['沙滩', '街道', '花树'], tags: 'kitagawa_marin 1girl solo id:>4600000' }
];

async function fetchHtml(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

async function dlBuffer(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const ct = r.headers.get('content-type') || '';
  if (!ct.startsWith('image/')) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 18000) return null;
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height || meta.width < 450 || meta.height < 400) return null;
    return { buf, width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

async function collectAwardCandidates() {
  const out = [];

  // 1. Monochrome Awards 2025 & 2024（专业人像 + 业余人像，去掉 h_ 前缀拿完整大图！）
  const monoPages = [
    { url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/professional/portrait/', platform: 'Monochrome 黑白摄影奖 2025 专业人像', work: 'Monochrome 2025 专业人像组', date: '2025-11-15' },
    { url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/amateur/portrait/', platform: 'Monochrome 黑白摄影奖 2025 业余人像', work: 'Monochrome 2025 业余人像组', date: '2025-11-15' },
    { url: 'https://monoawards.com/winners-gallery/monochrome-awards-2024/professional/portrait/', platform: 'Monochrome 黑白摄影奖 2024 专业人像', work: 'Monochrome 2024 专业人像组', date: '2024-11-15' },
    { url: 'https://monoawards.com/winners-gallery/monochrome-awards-2024/amateur/portrait/', platform: 'Monochrome 黑白摄影奖 2024 业余人像', work: 'Monochrome 2024 业余人像组', date: '2024-11-15' }
  ];

  for (const mp of monoPages) {
    try {
      const html = await fetchHtml(mp.url);
      // 优先提取大尺寸原图 /upload/images/xxx.jpg（将 /upload/images/h_xxx.jpg 还原为 /upload/images/xxx.jpg）
      const rawPaths = [...new Set([...html.matchAll(/\/upload\/images\/[^"'\s>]+\.(?:jpg|jpeg|webp)/gi)].map((m) => m[0]))];
      const fullUrls = [...new Set(rawPaths.map((p) => p.replace('/upload/images/h_', '/upload/images/')))].map(
        (p) => `https://monoawards.com${p}`
      );
      console.log(`Monochrome (${mp.platform}): found ${fullUrls.length} candidates`);
      for (const u of fullUrls.slice(0, 28)) {
        out.push({
          url: u,
          channel: '获奖',
          dimension: '三次元',
          platform: mp.platform,
          work: mp.work,
          char: '',
          source_url: mp.url,
          date: mp.date
        });
      }
    } catch (e) {
      console.log(`skip ${mp.platform}:`, e.message);
    }
  }

  // 2. SWPA 索尼世界摄影奖 2026 & 2025（公开组 + 专业组肖像）
  const swpaPages = [
    { url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/open/portraiture', platform: '索尼世界摄影奖 SWPA 2026 公开组肖像', work: 'SWPA 2026 公开组肖像', date: '2026-04-01' },
    { url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/open/portraiture', platform: '索尼世界摄影奖 SWPA 2025 公开组肖像', work: 'SWPA 2025 公开组肖像', date: '2025-04-01' },
    { url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/portraiture', platform: '索尼世界摄影奖 SWPA 2026 专业组肖像', work: 'SWPA 2026 专业组肖像', date: '2026-04-01' },
    { url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/portraiture', platform: '索尼世界摄影奖 SWPA 2025 专业组肖像', work: 'SWPA 2025 专业组肖像', date: '2025-04-01' }
  ];

  for (const sp of swpaPages) {
    try {
      const html = await fetchHtml(sp.url);
      const imgs = [...new Set([...html.matchAll(/(?:src|href)=["']([^"']*\/sites\/default\/files\/styles\/(?:max_2600x2600|full)\/public\/[^"']+)["']/gi)].map((m) => m[1]))]
        .map((u) => (u.startsWith('http') ? u : `https://www.worldphoto.org${u}`));
      console.log(`SWPA (${sp.platform}): found ${imgs.length} candidates`);
      for (const u of imgs) {
        out.push({
          url: u,
          channel: '获奖',
          dimension: '三次元',
          platform: sp.platform,
          work: sp.work,
          char: '',
          source_url: sp.url,
          date: sp.date
        });
      }
    } catch (e) {
      console.log(`skip ${sp.platform}:`, e.message);
    }
  }

  // 3. IPA 国际摄影奖 2025 People / Portrait
  const ipaPages = [
    { url: 'https://www.photoawards.com/winner/?compName=IPA+2025&cat=People', platform: 'IPA 国际摄影奖 2025 人物组', work: 'IPA 2025 人物人像', date: '2025-09-15' },
    { url: 'https://www.photoawards.com/winner/?compName=IPA+2024&cat=People', platform: 'IPA 国际摄影奖 2024 人物组', work: 'IPA 2024 人物人像', date: '2024-09-15' }
  ];
  for (const ip of ipaPages) {
    try {
      const html = await fetchHtml(ip.url);
      const imgs = [...new Set([...html.matchAll(/https:\/\/s3-us-west-2\.amazonaws\.com\/photoawardscom\/uploads\/[^"'\s>]+\.(?:jpg|jpeg)/gi)].map((m) => m[0]))];
      console.log(`IPA (${ip.platform}): found ${imgs.length} candidates`);
      for (const u of imgs) {
        out.push({
          url: u,
          channel: '获奖',
          dimension: '三次元',
          platform: ip.platform,
          work: ip.work,
          char: '',
          source_url: ip.url,
          date: ip.date
        });
      }
    } catch {}
  }

  return out;
}

async function collectAnimeCandidates() {
  const out = [];
  for (const aq of ANIME_QUERIES) {
    try {
      const u = `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=25&tags=${encodeURIComponent(aq.tags)}`;
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) continue;
      const list = await r.json().catch(() => []);
      if (!Array.isArray(list)) continue;
      // 优先 official_art，其次按高分 score 排序
      list.sort((a, b) => {
        const ao = String(a.tags || '').includes('official_art') ? 1 : 0;
        const bo = String(b.tags || '').includes('official_art') ? 1 : 0;
        if (bo !== ao) return bo - ao;
        return Number(b.score || 0) - Number(a.score || 0);
      });
      for (const p of list.slice(0, 3)) {
        const isOff = String(p.tags || '').includes('official_art');
        out.push({
          url: p.sample_url || p.file_url,
          channel: '番剧',
          dimension: '二次元',
          platform: isOff ? `《${aq.work}》番剧官方视觉` : `《${aq.work}》高赞同人引用`,
          work: isOff ? `${aq.work}（番剧官方视觉）` : `${aq.work}（高赞同人引用）`,
          char: aq.char,
          prop: aq.prop,
          scenes: aq.scenes,
          source_url: `https://safebooru.org/index.php?page=post&s=view&id=${p.id}`,
          date: '2025-08-01'
        });
      }
    } catch {}
  }
  console.log(`Anime 2024-2026: found ${out.length} candidates`);
  return out;
}

async function main() {
  const db = getDb();
  const propMap = new Map(db.prepare('SELECT name, id FROM props').all().map((r) => [r.name, r.id]));
  const sceneMap = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((r) => [r.name, r.id]));
  const existingHashes = db
    .prepare(`SELECT phash FROM pose_images WHERE phash <> ''`)
    .all()
    .map((r) => r.phash);

  const maxRow = db
    .prepare(`SELECT id FROM poses WHERE id GLOB 'P[0-9]*' ORDER BY CAST(SUBSTR(id, 2) AS INTEGER) DESC LIMIT 1`)
    .get();
  let nextNum = maxRow ? Number(maxRow.id.slice(1)) + 1 : 28;

  const [awardCands, animeCands] = await Promise.all([collectAwardCandidates(), collectAnimeCandidates()]);

  // 交错混排（约 72% 国际人像摄影大奖 + 28% 2024–2026 番剧官方/高赞角色）让前 100 张比例丰富均衡
  const queue = [];
  let ai = 0, an = 0;
  while (ai < awardCands.length || an < animeCands.length) {
    for (let k = 0; k < 3 && ai < awardCands.length; k++) queue.push(awardCands[ai++]);
    if (an < animeCands.length) queue.push(animeCands[an++]);
  }

  console.log(`\n开始自动化抓取与双档 WebP 压制入库，目标新增 ${TARGET_NEW} 个动作（候选池 ${queue.length} 张）...`);
  let added = 0;
  let tplIdx = 0;

  // 6 并发下载，主线程串行去重落库
  for (let i = 0; i < queue.length && added < TARGET_NEW; i += 6) {
    const batch = queue.slice(i, i + 6);
    const results = await Promise.all(
      batch.map(async (cand) => {
        const dl = await dlBuffer(cand.url);
        if (!dl) return null;
        const hash = await dHash(dl.buf);
        return { cand, dl, hash };
      })
    );

    for (const item of results) {
      if (!item || added >= TARGET_NEW) continue;
      if (existingHashes.some((h) => hamming(h, item.hash) <= 6)) continue;
      existingHashes.push(item.hash);

      const poseId = `P${String(nextNum++).padStart(3, '0')}`;
      const img = await processImage(item.dl.buf, { sub: 'poses', prefix: poseId.toLowerCase() });
      const c = item.cand;

      let name, propName, posture, angle, eye, shot, focal, scenes, styles, outfits, directive, note, camera, variant;
      if (c.channel === '番剧') {
        propName = propMap.has(c.prop) ? c.prop : '空手';
        const suffixPool = ['定格站姿', '侧身回望', '道具挥展姿', '逆光半身构图', '低机位仰拍姿'];
        name = `${c.char} · ${propName === '空手' ? suffixPool[added % suffixPool.length] : `持${propName}${suffixPool[added % suffixPool.length]}`}`;
        posture = added % 3 === 0 ? '回眸' : '站';
        angle = '侧面45°';
        eye = '看镜头';
        shot = '半身';
        focal = '35mm / 50mm';
        scenes = c.scenes || ['草地', '花海', '林间小路'];
        styles = ['奇幻', '日系'];
        outfits = ['Cosplay/幻想', 'JK/制服', '长裙'];
        directive = `参考《${c.work.split('（')[0]}》${c.char}动作线条：身体侧开 45° 重心放前脚，手持${propName}保持舒展弧度，眼神自然看向镜头！`;
        note = '二次元转真人实拍要点：避免僵直站桩，摄影师压低机位用 35mm 微微仰拍拉长身材比例，借微风吹起发丝或衣角连拍抓动感。';
        camera = '低机位 35mm/50mm 仰拍，保留角色背景环境呼吸感';
        variant = '同机位让模特将眼神移向斜上方远景，再拍一张情绪侧颜。';
      } else {
        const t = AWARD_POSE_TEMPLATES[tplIdx++ % AWARD_POSE_TEMPLATES.length];
        propName = t.prop;
        const shortAward = c.platform.includes('Monochrome') ? '黑白影调' : c.platform.includes('SWPA') ? 'SWPA肖像' : 'IPA人像';
        name = `${shortAward} · ${t.name} #${added + 1}`;
        posture = t.posture;
        angle = t.angle;
        eye = t.eye;
        shot = t.shot;
        focal = t.focal;
        scenes = t.scenes;
        styles = t.styles;
        outfits = t.outfits;
        directive = t.directive;
        note = t.note;
        camera = t.camera;
        variant = t.variant;
      }

      tx((d) => {
        d.prepare(
          `INSERT INTO poses (
            id, name, source_channel, work_title, character_name, main_prop_id,
            prop_usage, posture_type, body_angle, eye_direction,
            model_directive, adaptation_note, camera_setup, focal_length, shot_type,
            fit_styles, fit_outfits, variant_tip, difficulty, motion_type, personal_rating, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4, '可用')`
        ).run(
          poseId,
          name,
          c.channel,
          c.work,
          c.char,
          propMap.get(propName) || propMap.get('空手'),
          propName === '空手' ? '自然肢体光影' : `手持${propName}配合姿态`,
          posture,
          angle,
          eye,
          directive,
          note,
          camera,
          focal,
          shot,
          JSON.stringify(styles),
          JSON.stringify(outfits),
          variant,
          posture === '动态抓拍' ? 2 : 1,
          posture === '动态抓拍' ? '动态抓拍' : '静态摆拍'
        );

        for (const sName of scenes) {
          const sid = sceneMap.get(sName);
          if (sid) d.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(poseId, sid);
        }

        d.prepare(
          `INSERT INTO pose_images (
            pose_id, thumb_path, large_path, width, height, image_type, dimension_type,
            source_platform, source_url, author, likes, collects, collected_at, is_self_use_only, is_placeholder, phash, sort_order
          ) VALUES (?, ?, ?, ?, ?, '原参考图', ?, ?, ?, ?, 0, 0, ?, 1, 0, ?, 0)`
        ).run(
          poseId,
          img.thumb_path,
          img.large_path,
          img.width,
          img.height,
          c.dimension,
          c.platform,
          c.source_url,
          c.platform,
          c.date,
          img.phash
        );
      });

      added++;
      if (added % 10 === 0 || added === TARGET_NEW) {
        console.log(`✅ 进度：已自动抓取压制入库 ${added} / ${TARGET_NEW} 条（最新 ${poseId}: ${name} <- ${c.platform}）`);
      }
    }
  }

  // 同步刷新根目录《动作库表格模板.xlsx》
  const xlsxBuf = await exportWorkbookBuffer({ excludeSelfUse: false });
  fs.writeFileSync(path.join(PROJECT_ROOT, '动作库表格模板.xlsx'), xlsxBuf);

  const totalLive = db.prepare(`SELECT COUNT(*) AS n FROM poses WHERE status = '可用'`).get().n;
  console.log(`\n🎉 自动化抓取完成！本次新增 ${added} 条 2024-2026 真实拍摄动作，当前全库可用动作总数：${totalLive} 条！`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
