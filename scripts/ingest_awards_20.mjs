#!/usr/bin/env node
/**
 * 进水管 A · 国际顶级获奖人像 20 套高清多图集采集脚本
 * 覆盖：
 *  - Sony 世界摄影大赛 (SWPA 2026 / 2025 / 2024 专业肖像组 Pro Portraiture，优先东亚与中国摄影师系列，每套 5 张 2600px 原图)
 *  - Monochrome 黑白摄影奖 (2025 业余肖像组 + 2024 专业肖像组获奖作品，每套 3~4 张精选高反差黑白人像)
 * 全部走五关处理流水线（去重含镜像 → 本地质检 → 打标 → 双档 WebP 压制 → 自动配对）进入快审台。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.resolve(__dirname, '../server'));

const { runPipelineForBuffer } = await import('../server/src/services/pipelineService.js');

const SWPA_SERIES = [
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/en-route-shaohan-fang',
    cn_title: 'SWPA 2026 ·《在路上》东亚旅途环境肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'Shaohan Fang (方绍涵)',
    main_prop: '空手',
    fit_scenes: ['街道', '窗边', '草地'],
    fit_styles: ['电影感', '现代'],
    fit_outfits: ['日常'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '自然光环境人像中远景，保留旅途空间层次与克制静谧构图',
    model_directive: '站定于车窗或路途环境中微微回首，肢体完全松弛，让环境讲述人物故事。',
    adaptation_note: '中国摄影师入围 SWPA 2026 专业人像系列：善用旅途自然散射光与留白构图，拒绝摆拍感。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/women-keeping-watch-yangtze-river',
    cn_title: 'SWPA 2026 ·《守望长江的女性》江畔纪实肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'SWPA 2026 专业肖像入围摄影师',
    main_prop: '空手',
    fit_scenes: ['水面', '岩石', '草地'],
    fit_styles: ['现代', '电影感'],
    fit_outfits: ['日常'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '开阔水岸低机位平拍，将江面水汽与人物挺拔站姿纳入同一视觉重心',
    model_directive: '站在江岸石阶或水边正面稳立，双手自然交握或垂落，眼神坚定直视镜头。',
    adaptation_note: '东方江畔环境人像范本：阴天或清晨柔光下水天一色，人物神情凝练极具力量感。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/koryo-saram-how-descendants',
    cn_title: 'SWPA 2026 ·《高丽人后裔》东亚群像与庭院静立',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'SWPA 2026 专业肖像入围摄影师',
    main_prop: '空手',
    fit_scenes: ['窗边', '古墙', '台阶'],
    fit_styles: ['电影感', '现代'],
    fit_outfits: ['日常'],
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '室内窗光与质朴老墙对称构图，平视高度建立摄影师与被摄者的平等凝视',
    model_directive: '正对镜头端坐或倚靠老墙静立，肩膀自然放松，用平静真实的眼神与镜头对话。',
    adaptation_note: '东亚人文肖像构图要点：中画幅平视对称构图，保留质朴墙面与室内柔光过渡。'
  },
  {
    year: 2024,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2024/professional/nowhere-land-jiatong-lu',
    cn_title: 'SWPA 2024 ·《无处之地》东亚荒野与静谧情绪肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2024 专业肖像组',
    author: 'Jiatong Lu (陆嘉桐)',
    main_prop: '空手',
    fit_scenes: ['草地', '废墟', '沙滩'],
    fit_styles: ['电影感', '日系'],
    fit_outfits: ['日常', '长裙'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '低饱和灰调环境大远景/中景，突出孤独感与旷野情绪张力',
    model_directive: '立于空旷草地或荒野地平线处微侧身，任风吹动衣角与发丝，神态抽离淡然。',
    adaptation_note: '中国摄影师 SWPA 2024 入围系列：低饱和高级灰调 + 极简环境留白，情绪氛围满分。'
  },
  {
    year: 2024,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2024/professional/donghai-island-people-liang-chen',
    cn_title: 'SWPA 2024 ·《东海岛民》海岛渔村与海滩人文肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2024 专业肖像组',
    author: 'Liang Chen (陈亮)',
    main_prop: '空手',
    fit_scenes: ['沙滩', '水面', '岩石'],
    fit_styles: ['电影感', '现代'],
    fit_outfits: ['日常'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '海滩开阔地平线平拍，捕捉海风、潮汐与质朴海岛光影质感',
    model_directive: '站立或蹲坐在沙滩海岸边，姿态质朴舒展，面朝海风微眯双眼或直视镜头。',
    adaptation_note: '中国海岛环境肖像标杆：傍晚柔和海面反光自动为面部补光，色彩克制耐看。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/faithful-jean-marc-caimi',
    cn_title: 'SWPA 2026 ·《虔诚者》暗调戏剧光影肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'Jean-Marc Caimi & Valentina Piccinni',
    main_prop: '空手',
    fit_scenes: ['古墙', '门洞', '窗边'],
    fit_styles: ['电影感', '古风'],
    fit_outfits: ['长裙', '日常'],
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '明暗强烈对比的伦勃朗式侧光，利用古建筑阴影收拢视觉焦点',
    model_directive: '侧身迎向一束斜射侧光，微低头或平静抬眼，让光影清晰雕刻面部立体轮廓。',
    adaptation_note: 'SWPA 2026 冠军级戏剧用光：暗背景配单束高光，极适合古建室内与暗调棚拍。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/belonging-marisa-reichert',
    cn_title: 'SWPA 2026 ·《归属》室内自然窗光私密肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'Marisa Reichert',
    main_prop: '空手',
    fit_scenes: ['窗边', '楼梯', '草地'],
    fit_styles: ['法式', '电影感'],
    fit_outfits: ['长裙', '日常'],
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '柔和室内侧窗光中近景，保留温暖胶片肤色与松弛肢体呼吸感',
    model_directive: '自然倚靠沙发、窗框或门边，手臂轻搭膝头或肩颈，展现不加修饰的松弛神态。',
    adaptation_note: '居家/民宿私房情绪人像必学：放弃生硬微笑，专注手部放松与柔和窗光过渡。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/dog-beach-hans-juergen-burkard',
    cn_title: 'SWPA 2026 ·《海滩漫游》开阔海岸动态抓拍',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'Hans-Juergen Burkard',
    main_prop: '空手',
    fit_scenes: ['沙滩', '水面'],
    fit_styles: ['现代', '电影感'],
    fit_outfits: ['日常', '长裙'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '海滩低机位跟拍，结合浪花、地平线与晴空云层营造爽朗大景深画面',
    model_directive: '沿海岸线自在迈步或迎风停驻回看，肢体大幅度舒展融入海天开阔感。',
    adaptation_note: '海边外拍构图参考：将海平线压在画面下 1/3，突出天空留白与海风动态。'
  },
  {
    year: 2026,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/professional/labadi-community-ron-timehin',
    cn_title: 'SWPA 2026 ·《街头群像》都市建筑光影站姿',
    work_title: 'Sony 世界摄影大赛 SWPA 2026 专业肖像组',
    author: 'Ron Timehin',
    main_prop: '空手',
    fit_scenes: ['街道', '古墙', '台阶'],
    fit_styles: ['现代', '港风'],
    fit_outfits: ['日常', '西装'],
    shot_type: '全身',
    focal_length: '35mm / 50mm',
    camera_setup: '利用街头几何墙面、台阶与强侧光斜影构建高冲击力时尚肖像',
    model_directive: '双脚微开稳站街头建筑前，微抬下巴迎向侧光，气场利落自信。',
    adaptation_note: '街头时尚大片参考：选择干净大块色墙或阴影切线作背景，穿搭色彩与背景呼应。'
  },
  {
    year: 2025,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/1st-place-mkumba-gui-christ',
    cn_title: 'SWPA 2025 冠军 ·《M’kumba》色彩仪式感肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2025 专业肖像冠军',
    author: 'Gui Christ',
    main_prop: '花',
    fit_scenes: ['花海', '古墙', '草地'],
    fit_styles: ['电影感', '奇幻'],
    fit_outfits: ['长裙', 'Cosplay/幻想'],
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '中画幅居中庄重构图，高饱和自然光影搭配植物花卉前景层次',
    model_directive: '端正面对镜头或微仰首闭目，以花叶或服饰纹理呼应面部神情，营造雕塑仪式感。',
    adaptation_note: 'SWPA 2025 专业肖像第 1 名：极强的色彩层次与庄重居中构图，适合艺术与概念人像。'
  },
  {
    year: 2025,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/3rd-place-second-tom-franks',
    cn_title: 'SWPA 2025 季军 · 经典纯色影棚凝视肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2025 专业肖像季军',
    author: 'Tom Franks',
    main_prop: '空手',
    fit_scenes: ['窗边', '废墟', '古墙'],
    fit_styles: ['现代', '电影感'],
    fit_outfits: ['日常', '西装'],
    shot_type: '特写',
    focal_length: '85mm',
    camera_setup: '85mm 眼平标准肖像机位，大面积柔光箱单侧布光保留细腻肤质与眼神光',
    model_directive: '身体微斜 15° 仅头部转向镜头，肩膀自然下沉，用沉静而有穿透力的目光直视。',
    adaptation_note: '经典影棚肖像标杆：简洁单色背景 + 柔和单灯，靠微表情和眼神传递高级质感。'
  },
  {
    year: 2025,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/escaramuza-poetics-home-constance',
    cn_title: 'SWPA 2025 ·《家园诗意》礼裙帽饰花园古典肖像',
    work_title: 'Sony 世界摄影大赛 SWPA 2025 专业肖像组',
    author: 'Constance Jaeggi',
    main_prop: '帽子',
    fit_scenes: ['草地', '花树', '拱门'],
    fit_styles: ['法式', '电影感'],
    fit_outfits: ['长裙'],
    shot_type: '全身',
    focal_length: '50mm / 85mm',
    camera_setup: '户外柔光全身中景，利用大裙摆弧线与帽檐投影塑造油画感人物轮廓',
    model_directive: '双手轻提大裙摆或扶稳礼帽，身姿挺拔舒展，眼神柔和投向斜前方自然光。',
    adaptation_note: '古典法式礼裙/草帽外拍典范：裙摆体积感与柔和自然光相得益彰。'
  },
  {
    year: 2025,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/mavky-camouflage-alena-grom',
    cn_title: 'SWPA 2025 ·《林间精灵》花枝伪装概念人像',
    work_title: 'Sony 世界摄影大赛 SWPA 2025 专业肖像组',
    author: 'Alena Grom',
    main_prop: '花',
    fit_scenes: ['花海', '林间小路', '草地'],
    fit_styles: ['奇幻', '电影感'],
    fit_outfits: ['长裙', 'Cosplay/幻想'],
    shot_type: '半身',
    focal_length: '50mm / 85mm',
    camera_setup: '利用枝叶花环做自然画框包裹人物，阴天散射光还原丰富绿意与花色',
    model_directive: '将花枝或薄纱轻拢于肩颈与发间，表情空灵安静，与自然植被融为一体。',
    adaptation_note: '森系/花海概念人像绝佳灵感：善用自然花草做头饰与前景遮挡，故事感拉满。'
  },
  {
    year: 2025,
    url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2025/professional/sanctuary-stas-ginzburg',
    cn_title: 'SWPA 2025 ·《庇护所》极简静谧窗光与古墙坐姿',
    work_title: 'Sony 世界摄影大赛 SWPA 2025 专业肖像组',
    author: 'Stas Ginzburg',
    main_prop: '空手',
    fit_scenes: ['窗边', '古墙', '台阶'],
    fit_styles: ['电影感', '法式'],
    fit_outfits: ['长裙', '日常'],
    shot_type: '半身',
    focal_length: '50mm',
    camera_setup: '极简建筑线条配柔和侧窗自然光，留出大面积安静墙面突出人物内省情绪',
    model_directive: '蜷坐于窗台或墙角安静低眉或轻靠墙面，放慢呼吸呈现诗意沉静感。',
    adaptation_note: '极简情绪室内人像教科书：克制色彩、大面积留白墙面与轻柔漫射窗光。'
  }
];

async function fetchSwpaSeriesImages(pageUrl) {
  const html = await fetch(pageUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(15000)
  }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  });
  const urls = [...new Set([...html.matchAll(/["']([^"']*\/sites\/default\/files\/styles\/(?:max_2600x2600|full)[^"']*\.(?:jpg|jpeg|webp)(?:\?[^"']*)?)["']/gi)].map((m) => m[1]))]
    .map((u) => (u.startsWith('http') ? u : `https://www.worldphoto.org${u}`));
  return urls;
}

async function fetchMonoItems(pageUrl) {
  const html = await fetch(pageUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(15000)
  }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  });
  const items = [];
  const blockRe = /<div class="item[^"]*">([\s\S]*?)<\/div>\s*(?=<div class="item|<\/div>)/gi;
  // Simpler & reliable: match each title + following /upload/images/
  const parts = html.split('<div class="item');
  for (const part of parts.slice(1)) {
    const titleMatch = part.match(/<div class="title">([\s\S]*?)<\/div>/i);
    const imgMatch = part.match(/<img[^>]+src=["'](\/upload\/images\/[^"']+\.(?:jpg|jpeg|webp))["']/i);
    const rankMatch = part.match(/<div class="typeHeader">([\s\S]*?)<\/div>/i);
    if (!imgMatch) continue;
    const rawTitle = (titleMatch?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const [work, author] = rawTitle.split(/\s+by\s+/i);
    items.push({
      rank: (rankMatch?.[1] || '').replace(/<[^>]+>/g, '').trim(),
      title: (work || 'Monochrome Portrait').trim(),
      author: (author || '').trim(),
      imgUrl: `https://monoawards.com${imgMatch[1]}`
    });
  }
  return items;
}

async function downloadImg(url, referer) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: referer
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error(`IMG HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 10000) throw new Error('Image too small');
  return buf;
}

let okSets = 0;
let totalImgs = 0;
const failures = [];

// 1) 采集 14 套 SWPA Pro 专业肖像多图作品集（每套 5 张 2600px 原图）
for (let i = 0; i < SWPA_SERIES.length; i++) {
  const s = SWPA_SERIES[i];
  try {
    const imgUrls = await fetchSwpaSeriesImages(s.url);
    if (!imgUrls.length) throw new Error('No max_2600x2600 images found');
    const buffers = [];
    for (const u of imgUrls.slice(0, 8)) {
      if (buffers.length >= 5) break;
      try {
        const buf = await downloadImg(u, s.url);
        buffers.push({ buffer: buf, raw_image_url: u });
      } catch {
        // skip
      }
    }
    if (!buffers.length) throw new Error('All downloads failed');
    const [cover, ...extras] = buffers;
    const res = await runPipelineForBuffer(cover.buffer, {
      source_pipe: 'A',
      source_channel: '获奖',
      dimension_type: '三次元',
      source_platform: `SWPA ${s.year} 专业肖像组`,
      work_title: s.work_title,
      character_name: '',
      author: s.author,
      source_url: s.url,
      raw_image_url: cover.raw_image_url,
      title: s.cn_title,
      main_prop: s.main_prop,
      shot_type: s.shot_type,
      focal_length: s.focal_length,
      camera_setup: s.camera_setup,
      fit_scenes: s.fit_scenes,
      fit_styles: s.fit_styles,
      fit_outfits: s.fit_outfits,
      model_directive: s.model_directive,
      adaptation_note: s.adaptation_note,
      note_content: `奖项：${s.work_title}｜摄影师：${s.author}｜焦段：${s.focal_length}｜机位：${s.camera_setup}｜要点：${s.adaptation_note}`,
      metrics: { likes: 0, collects: 0 },
      extraBuffers: extras
    });
    if (res.skipped) {
      console.log(`⏭️ [SWPA ${i + 1}/${SWPA_SERIES.length}] ${s.cn_title} 跳过: ${res.reason}`);
      failures.push({ title: s.cn_title, reason: res.reason });
    } else {
      const cnt = 1 + (Array.isArray(res.extra_images) ? res.extra_images.length : extras.length);
      okSets++;
      totalImgs += cnt;
      console.log(`✅ [获奖 ${okSets}/20] ${s.cn_title}（${s.author}）入快审台 (inbox #${res.id})`);
    }
  } catch (err) {
    console.error(`❌ [SWPA ${i + 1}] ${s.cn_title} 失败: ${err.message}`);
    failures.push({ title: s.cn_title, reason: err.message });
  }
}

// 2) 采集 6 套 Monochrome 黑白摄影奖（2025 业余人像组 + 2024 专业人像组，每套 4 张组成专题套图）
const MONO_GROUPS = [
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/amateur/portrait/',
    offset: 0,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2025 肖像组',
    title: 'Monochrome 2025 · 黑白硬侧光与高反差情绪肖像套图 #1',
    fit_scenes: ['窗边', '废墟', '古墙'],
    camera_setup: '85mm 近景平拍，硬侧光雕刻面部高光与暗部结构',
    model_directive: '侧对单侧主光静立或微转头，眼神沉静专注，保留极致影调反差。'
  },
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/amateur/portrait/',
    offset: 5,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2025 肖像组',
    title: 'Monochrome 2025 · 柔光眼神杀与黑白近景特写套图 #2',
    fit_scenes: ['窗边', '街道'],
    camera_setup: '50mm / 85mm 浅景深特写，柔和侧逆光提亮眼眸反光点',
    model_directive: '微抬下巴直视镜头，手臂轻搭脸颊或肩颈，情绪克制而充满叙事张力。'
  },
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/amateur/portrait/',
    offset: 10,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2025 肖像组',
    title: 'Monochrome 2025 · 环境黑白人文与自然光站姿套图 #3',
    fit_scenes: ['街道', '巷子', '古墙'],
    camera_setup: '35mm / 50mm 环境肖像平拍，黑白灰阶突出街道与老建筑肌理',
    model_directive: '在老街巷或户外自然光下松弛倚靠或静立，忽略镜头感捕捉真实瞬间。'
  },
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2024/professional/portrait/',
    offset: 0,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2024 专业肖像组',
    title: 'Monochrome 2024 · 专业组冠亚季军经典棚拍黑白套图 #4',
    fit_scenes: ['窗边', '废墟', '古墙'],
    camera_setup: '中画幅标准棚拍眼平机位，伦勃朗光/蝴蝶光凸显高级雕塑立体感',
    model_directive: '身体微偏 30° 端坐或伫立，肩颈舒展，下颌线清晰，以稳定视线凝视镜头。'
  },
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2024/professional/portrait/',
    offset: 5,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2024 专业肖像组',
    title: 'Monochrome 2024 · 暗调发丝光与轮廓剪影人像套图 #5',
    fit_scenes: ['窗边', '门洞', '楼梯'],
    camera_setup: '暗背景逆侧光勾勒发丝与侧颜银边，欠曝 0.7 档保留深邃黑阶',
    model_directive: '微仰侧颜或轻拂发丝，让光束掠过鼻梁与锁骨，营造高雅静谧的黑白电影感。'
  },
  {
    url: 'https://monoawards.com/winners-gallery/monochrome-awards-2024/professional/portrait/',
    offset: 10,
    count: 4,
    work_title: 'Monochrome 黑白摄影奖 2024 专业肖像组',
    title: 'Monochrome 2024 · 户外纪实与建筑光影黑白套图 #6',
    fit_scenes: ['街道', '草地', '台阶'],
    camera_setup: '35mm 户外自然光中景，利用强阳光斜影与建筑线条做极简几何构图',
    model_directive: '缓步走入建筑光影交界线处停驻，手姿自然松弛，借光影分割增强画面张力。'
  }
];

const monoCache = new Map();
for (const grp of MONO_GROUPS) {
  if (okSets >= 20) break;
  try {
    if (!monoCache.has(grp.url)) {
      monoCache.set(grp.url, await fetchMonoItems(grp.url));
    }
    const list = monoCache.get(grp.url) || [];
    const slice = list.slice(grp.offset, grp.offset + grp.count + 4);
    const buffers = [];
    const authors = [];
    for (const it of slice) {
      if (buffers.length >= grp.count) break;
      try {
        const buf = await downloadImg(it.imgUrl, grp.url);
        buffers.push({ buffer: buf, raw_image_url: it.imgUrl });
        if (it.author) authors.push(it.author);
      } catch {
        // next
      }
    }
    if (!buffers.length) throw new Error('No monochrome images downloaded');
    const [cover, ...extras] = buffers;
    const authorStr = [...new Set(authors)].slice(0, 3).join(' / ') || 'Monochrome Awards 获奖摄影师';
    const res = await runPipelineForBuffer(cover.buffer, {
      source_pipe: 'A',
      source_channel: '获奖',
      dimension_type: '三次元',
      source_platform: grp.work_title,
      work_title: grp.work_title,
      character_name: '',
      author: authorStr,
      source_url: grp.url,
      raw_image_url: cover.raw_image_url,
      title: grp.title,
      main_prop: '空手',
      shot_type: '半身',
      focal_length: '50mm / 85mm',
      camera_setup: grp.camera_setup,
      fit_scenes: grp.fit_scenes,
      fit_styles: ['电影感', '现代'],
      fit_outfits: ['日常', '西装'],
      model_directive: grp.model_directive,
      adaptation_note: `${grp.work_title} 精选黑白肖像参考：重点学习光比控制、背景纯净度与眼神情绪传递。`,
      note_content: `奖项：${grp.work_title}｜摄影师：${authorStr}｜机位：${grp.camera_setup}`,
      metrics: { likes: 0, collects: 0 },
      extraBuffers: extras
    });
    if (res.skipped) {
      console.log(`⏭️ [Mono] ${grp.title} 跳过: ${res.reason}`);
      failures.push({ title: grp.title, reason: res.reason });
    } else {
      okSets++;
      totalImgs += 1 + extras.length;
      console.log(`✅ [获奖 ${okSets}/20] ${grp.title}（${authorStr}）入快审台 (inbox #${res.id})`);
    }
  } catch (err) {
    console.error(`❌ [Mono] ${grp.title} 失败: ${err.message}`);
    failures.push({ title: grp.title, reason: err.message });
  }
}

console.log(`\n🏆 获奖人像采集完成：成功入快审台 ${okSets}/20 套`);
if (failures.length) console.log('跳过/失败列表:', JSON.stringify(failures, null, 2));
