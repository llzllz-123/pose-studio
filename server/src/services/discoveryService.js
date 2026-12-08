import { getDb, tx, parseJson } from '../db.js';
import { loadPipelineConfig } from '../config.js';
import { placeholderSvg } from './imageService.js';
import { runPipelineForBuffer, rejectInboxItem, validateSourceMetadata } from './pipelineService.js';
import { syncMissingQueueTasks, buildCloudSyncPlan } from './missingQueueService.js';

async function fetchBufferWithTimeout(url, timeoutMs = 12000, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
        ...headers
      },
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const ct = resp.headers.get('content-type') || '';
    const buf = Buffer.from(await resp.arrayBuffer());
    return { buf, contentType: ct, finalUrl: resp.url };
  } finally {
    clearTimeout(t);
  }
}

/**
 * 将图片 Buffer 送入统一五关处理流水线（去重 → 本地快筛 → Gemini质检打标 → 压制 → 自动配对）
 */
export async function ingestBufferToInbox(imageBuffer, meta = {}) {
  return runPipelineForBuffer(imageBuffer, meta);
}

/**
 * 通道 A（实时爆款分享口令/链接秒抓）：
 * 支持粘贴小红书/抖音分享文本、直链图片 URL 或任意带 og:image 的公开作品页。
 */
export async function parseShareLinkToInbox({ shareText, source_channel = '爆款', work_title = '', character_name = '' }) {
  const urlMatch = String(shareText || '').match(/https?:\/\/[^\s"'<>，。！）)]+/i);
  if (!urlMatch) throw new Error('未在输入内容中识别出有效 http(s) 链接');
  const targetUrl = urlMatch[0];

  const platform = targetUrl.includes('xiaohongshu') || targetUrl.includes('xhslink')
    ? '小红书'
    : targetUrl.includes('douyin')
      ? '抖音'
      : targetUrl.includes('pinimg') || targetUrl.includes('pinterest')
        ? 'Pinterest'
        : '网页链接';

  const { buf, contentType, finalUrl } = await fetchBufferWithTimeout(targetUrl);

  if (contentType.startsWith('image/')) {
    return ingestBufferToInbox(buf, {
      source_channel,
      raw_image_url: finalUrl,
      source_url: targetUrl,
      source_platform: platform,
      work_title,
      character_name
    });
  }

  const html = buf.toString('utf8');
  const titleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || html.match(/<title>([^<]+)<\/title>/i);
  const ogImages = [...html.matchAll(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/gi)].map((m) =>
    m[1].replace(/&amp;/g, '&')
  );

  if (!ogImages.length) {
    throw new Error('该链接需要登录态或动态渲染，建议使用「本地上传截图」或本地 MediaCrawler 脚本推送');
  }

  const results = [];
  for (const imgUrl of ogImages.slice(0, 3)) {
    const fullImgUrl = imgUrl.startsWith('//') ? `https:${imgUrl}` : imgUrl;
    const imgResp = await fetchBufferWithTimeout(fullImgUrl, 12000, { Referer: finalUrl });
    const item = await ingestBufferToInbox(imgResp.buf, {
      source_channel,
      raw_image_url: fullImgUrl,
      source_url: targetUrl,
      source_platform: platform,
      title: titleMatch ? titleMatch[1].trim().slice(0, 28) : '',
      work_title,
      character_name
    });
    results.push(item);
  }
  return { imported: results.filter((r) => !r.skipped).length, results };
}

/**
 * 关键词原生图库检索（Pexels / Unsplash / Wikimedia Commons 公开接口）
 * 专用于按缺图队列的「道具 + 姿态 + 风格」英文关键词直接检索真图。
 */
async function syncGalleryByKeyword(keyword, maxItems = 6) {
  const added = [];
  const q = String(keyword || 'portrait pose').trim();

  // 1) 优先使用 Pexels API（如已配 PEXELS_API_KEY）
  if (process.env.PEXELS_API_KEY) {
    try {
      const resp = await fetch(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=${Math.min(15, maxItems * 2)}&orientation=portrait`,
        { headers: { Authorization: process.env.PEXELS_API_KEY }, signal: AbortSignal.timeout(10000) }
      );
      if (resp.ok) {
        const data = await resp.json();
        for (const p of data?.photos || []) {
          if (added.length >= maxItems) break;
          const imgUrl = p?.src?.large2x || p?.src?.large;
          if (!imgUrl) continue;
          try {
            const { buf } = await fetchBufferWithTimeout(imgUrl, 12000);
            const res = await ingestBufferToInbox(buf, {
              source_pipe: 'A',
              source_channel: '爆款',
              dimension_type: '三次元',
              source_platform: 'Pexels 图库',
              raw_image_url: imgUrl,
              source_url: p.url || imgUrl,
              author: p.photographer || '',
              title: p.alt || `${q} 人像参考`,
              metrics: { likes: 0, collects: 0 }
            });
            if (!res.skipped) added.push(res);
          } catch {
            // continue
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 2) 免 Key 兜底：Wikimedia Commons 公开人像检索（面向中日韩受众，优先东亚人像短词，剔除欧美古典油画）
  if (added.length < maxItems) {
    try {
      const stopWords = new Set(['full', 'body', 'or', 'half', 'pose', 'candid', 'motion', 'traditional', 'over', 'shoulder', 'handheld', 'east']);
      const tokens = q
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w));
      const shortWords = [...new Set(['asian', 'portrait', ...tokens.filter((t) => t !== 'asian')])].slice(0, 3);
      const shortQuery = `${shortWords.join(' ')} photography`;

      const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(shortQuery + ' filetype:bitmap')}&gsrlimit=${Math.min(15, maxItems * 3)}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280&format=json`;
      const resp = await fetch(apiUrl, {
        headers: { 'User-Agent': 'PoseStudioPersonal/2.2 (https://localhost)' },
        signal: AbortSignal.timeout(10000)
      });
      if (resp.ok) {
        const data = await resp.json();
        const pages = Object.values(data?.query?.pages || {});
        for (const page of pages) {
          if (added.length >= maxItems) break;
          const info = page?.imageinfo?.[0];
          const imgUrl = info?.thumburl || info?.url;
          if (!imgUrl || !/\.(jpe?g|png|webp)(\?|$)/i.test(imgUrl)) continue;
          try {
            const { buf } = await fetchBufferWithTimeout(imgUrl, 12000);
            const res = await ingestBufferToInbox(buf, {
              source_pipe: 'A',
              source_channel: '获奖',
              dimension_type: '三次元',
              source_platform: 'Wikimedia Commons',
              raw_image_url: imgUrl,
              source_url: info?.descriptionurl || imgUrl,
              title: String(page.title || shortQuery).replace(/^File:/i, '').slice(0, 36),
              metrics: { likes: 0, collects: 0 }
            });
            if (!res.skipped) added.push(res);
          } catch {
            // continue
          }
        }
      }
    } catch {
      // ignore network timeout
    }
  }

  return added;
}

/**
 * 云端全自动联网同步（v2.2：按源类型拆分策略，全部进入五关处理流水线）：
 * - 图库源：按缺图队列英文关键词直接检索（Pexels / Wikimedia Commons）；
 * - 番剧源：Bangumi 公开 API 按作品映射检索角色图；
 * - 电影源：TMDB 剧照接口按作品映射检索剧照；
 * - 获奖源：SWPA / Monochrome / IPA 公开人像画廊。
 */
export async function syncOnlineInspiration({ channel = '番剧', keyword = '葬送的芙莉莲', limit = 3, allowOfflinePreset = true } = {}) {
  const maxItems = Math.min(30, Math.max(1, Number(limit || 3)));
  const added = [];

  if (channel === '图库') {
    const galleryItems = await syncGalleryByKeyword(keyword, maxItems);
    added.push(...galleryItems);
  } else if (channel === '番剧') {
    // 1. 先尝试调 Bangumi 公开 API 获取作品与主角信息
    try {
      const bgmSearch = await fetch(
        `https://api.bgm.tv/search/subject/${encodeURIComponent(keyword)}?type=2&responseGroup=small&max_results=1`,
        { headers: { 'User-Agent': 'PoseStudioPersonal/2.1 (https://localhost)' }, signal: AbortSignal.timeout(8000) }
      );
      if (bgmSearch.ok) {
        const bgmData = await bgmSearch.json();
        const subject = bgmData?.list?.[0];
        if (subject?.id) {
          const charsResp = await fetch(`https://api.bgm.tv/subject/${subject.id}/characters`, {
            headers: { 'User-Agent': 'PoseStudioPersonal/2.1 (https://localhost)' },
            signal: AbortSignal.timeout(8000)
          });
          if (charsResp.ok) {
            const chars = await charsResp.json();
            for (const c of (Array.isArray(chars) ? chars : []).slice(0, maxItems)) {
              const imgUrl = c?.images?.large || c?.images?.medium;
              if (!imgUrl) continue;
              const { buf } = await fetchBufferWithTimeout(imgUrl, 10000);
              const res = await ingestBufferToInbox(buf, {
                source_pipe: 'A',
                source_channel: '番剧',
                dimension_type: '二次元',
                source_platform: 'Bangumi 番组计划',
                raw_image_url: imgUrl,
                source_url: `https://bgm.tv/character/${c.id}`,
                work_title: subject.name_cn || subject.name || keyword,
                character_name: c.name_cn || c.name || '主角',
                title: `${c.name_cn || c.name} · 番剧官方角色立绘`,
                metrics: { collects: 0, likes: 0 }
              });
              if (!res.skipped) added.push(res);
            }
          }
        }
      }
    } catch {
      // 网络受限时走下方兜底
    }
  } else if (channel === '获奖') {
    // 真实直连近三年（2024-2026）国际顶级人像摄影奖官方公开画廊：SWPA / Monochrome / IPA
    const awardSources = [
      {
        match: /swpa|索尼|sony/i,
        name: '索尼世界摄影奖 SWPA 2026 公开组肖像',
        url: 'https://www.worldphoto.org/sony-world-photography-awards/winners-galleries/2026/open/portraiture',
        filter: (u) => u.includes('/max_2600x2600/')
      },
      {
        match: /mono|黑白/i,
        name: 'Monochrome 黑白摄影奖 2025 专业人像',
        url: 'https://monoawards.com/winners-gallery/monochrome-awards-2025/professional/portrait/',
        filter: (u) => u.includes('/upload/images/') && !u.includes('/h_')
      },
      {
        match: /ipa/i,
        name: 'IPA 国际摄影奖 2025 人像组',
        url: 'https://www.photoawards.com/winner/?compName=IPA+2025&cat=People',
        filter: (u) => u.includes('photoawardscom/uploads/')
      }
    ];
    const picked = awardSources.find((s) => s.match.test(keyword)) || awardSources[0];
    try {
      const { buf: htmlBuf } = await fetchBufferWithTimeout(picked.url, 12000);
      const html = htmlBuf.toString('utf8');
      const imgUrls = [...new Set([...html.matchAll(/(?:src|data-src|href)=["']([^"']+\.(?:jpg|jpeg|webp)(?:\?[^"']*)?)["']/gi)].map((m) => m[1]))]
        .filter(picked.filter)
        .map((u) => (u.startsWith('http') ? u : new URL(u, picked.url).toString()));

      for (const imgUrl of imgUrls) {
        if (added.length >= maxItems) break;
        try {
          const { buf } = await fetchBufferWithTimeout(imgUrl, 12000);
          const res = await ingestBufferToInbox(buf, {
            source_pipe: 'A',
            source_channel: '获奖',
            dimension_type: '三次元',
            source_platform: picked.name,
            raw_image_url: imgUrl,
            source_url: picked.url,
            work_title: picked.name,
            title: `${picked.name} · 获奖人像光影参考`,
            metrics: { likes: 0, collects: 0 }
          });
          if (!res.skipped) added.push(res);
        } catch {
          // try next image
        }
      }
    } catch {
      // fall through
    }
  } else if (channel === '电影' && process.env.TMDB_API_KEY) {
    try {
      const base = (process.env.TMDB_BASE_URL || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
      const sResp = await fetch(
        `${base}/search/movie?api_key=${encodeURIComponent(process.env.TMDB_API_KEY)}&language=zh-CN&query=${encodeURIComponent(keyword)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (sResp.ok) {
        const movie = (await sResp.json())?.results?.[0];
        if (movie?.id) {
          const imgResp = await fetch(`${base}/movie/${movie.id}/images?api_key=${encodeURIComponent(process.env.TMDB_API_KEY)}`, {
            signal: AbortSignal.timeout(8000)
          });
          if (imgResp.ok) {
            const backdrops = ((await imgResp.json())?.backdrops || []).slice(0, maxItems);
            for (const b of backdrops) {
              const imgUrl = `https://image.tmdb.org/t/p/w1280${b.file_path}`;
              const { buf } = await fetchBufferWithTimeout(imgUrl, 10000);
              const res = await ingestBufferToInbox(buf, {
                source_pipe: 'A',
                source_channel: '电影',
                dimension_type: '三次元',
                source_platform: 'TMDB 电影剧照',
                raw_image_url: imgUrl,
                source_url: `https://www.themoviedb.org/movie/${movie.id}`,
                work_title: movie.title || keyword,
                title: `《${movie.title || keyword}》经典剧照机位`,
                metrics: { likes: 0, collects: 0 }
              });
              if (!res.skipped) added.push(res);
            }
          }
        }
      }
    } catch {
      // fallback below
    }
  }

  // 手动点击演示且外网受限时，才允许生成离线示范卡片；自动定时同步严禁插入示意占位图
  if (!added.length && allowOfflinePreset) {
    const curatedPresets = getCuratedOnlinePresets(channel, keyword).slice(0, maxItems);
    for (const preset of curatedPresets) {
      const svg = placeholderSvg({
        name: preset.title,
        prop: preset.main_prop,
        channel: preset.source_channel,
        posture: preset.posture_type,
        directive: preset.model_directive
      });
      const res = await ingestBufferToInbox(Buffer.from(svg), {
        ...preset,
        source_pipe: 'A',
        source_url: preset.source_url || 'https://localhost/curated-preset',
        skipQualityCheck: true
      });
      if (!res.skipped) added.push(res);
    }
  }

  return { channel, keyword, count: added.length, items: added };
}

/**
 * 进水管 A 定时/一键全源同步：
 * 严格依据缺图队列优先级生成各源检索计划，每源上限 <= 30 张，全部进五关流水线。
 */
export async function runCloudSyncForMissingQueue({ limitPerSource } = {}) {
  const cfg = loadPipelineConfig();
  const cap = Math.min(30, Math.max(1, Number(limitPerSource || cfg.cloudSyncLimitPerSource || 30)));
  const plan = buildCloudSyncPlan(cap);
  const bySource = [];
  let totalImported = 0;

  // 1) 图库关键词源（按缺图队列英文词）
  let galleryImported = 0;
  const perKw = Math.max(2, Math.floor(cap / Math.max(1, plan.galleryKeywords.length)));
  for (const gk of plan.galleryKeywords) {
    if (galleryImported >= cap) break;
    const res = await syncOnlineInspiration({
      channel: '图库',
      keyword: gk.keywords_en,
      limit: Math.min(perKw, cap - galleryImported),
      allowOfflinePreset: false
    });
    galleryImported += res.count;
  }
  bySource.push({ source: '图库关键词源', imported: galleryImported });
  totalImported += galleryImported;

  // 2) Bangumi 番剧映射源
  let animeImported = 0;
  const perAnime = Math.max(2, Math.floor(cap / Math.max(1, plan.animeQueries.length)));
  for (const q of plan.animeQueries) {
    if (animeImported >= cap) break;
    const res = await syncOnlineInspiration({
      channel: '番剧',
      keyword: q,
      limit: Math.min(perAnime, cap - animeImported),
      allowOfflinePreset: false
    });
    animeImported += res.count;
  }
  bySource.push({ source: 'Bangumi番剧源', imported: animeImported });
  totalImported += animeImported;

  // 3) TMDB 电影剧照映射源（配了 Key 才拉）
  let movieImported = 0;
  if (process.env.TMDB_API_KEY) {
    const perMovie = Math.max(2, Math.floor(cap / Math.max(1, plan.movieQueries.length)));
    for (const q of plan.movieQueries) {
      if (movieImported >= cap) break;
      const res = await syncOnlineInspiration({
        channel: '电影',
        keyword: q,
        limit: Math.min(perMovie, cap - movieImported),
        allowOfflinePreset: false
      });
      movieImported += res.count;
    }
  }
  bySource.push({ source: 'TMDB电影源', imported: movieImported });
  totalImported += movieImported;

  // 4) 国际获奖人像源
  const awardRes = await syncOnlineInspiration({
    channel: '获奖',
    keyword: 'SWPA 索尼世界摄影奖 2026',
    limit: Math.min(8, cap),
    allowOfflinePreset: false
  });
  bySource.push({ source: '国际获奖人像源', imported: awardRes.count });
  totalImported += awardRes.count;

  return {
    ranAt: new Date().toISOString(),
    missingCount: plan.missingCount,
    limitPerSource: cap,
    totalImported,
    bySource
  };
}

function getCuratedOnlinePresets(channel, keyword) {
  const kw = String(keyword || '').trim();
  if (channel === '番剧') {
    return [
      {
        source_channel: '番剧',
        dimension_type: '二次元',
        source_platform: '番剧名场面策展',
        work_title: kw || '葬送的芙莉莲',
        character_name: kw.includes('药屋') ? '猫猫' : kw.includes('电锯') ? '玛奇玛' : '主角名场面',
        title: `${kw || '新番'} · 微风侧身回望`,
        main_prop: kw.includes('剑') ? '剑' : kw.includes('芙莉莲') ? '法杖' : '空手',
        posture_type: '回眸',
        model_directive: '双脚一前一后微侧站立，后手轻搭道具或发梢，转头越过肩膀平静看向镜头。',
        adaptation_note: '二次元转真人要点：用 35mm 在腰部高度微仰拍，等微风吹起发丝或让人轻抛衣角抓拍，切忌肩膀紧绷。',
        fit_scenes: ['草地', '花海', '林间小路'],
        metrics: { likes: 3420, collects: 5180 }
      }
    ];
  }
  if (channel === '电影') {
    return [
      {
        source_channel: '电影',
        dimension_type: '三次元',
        source_platform: 'Film-Grab 剧照索引',
        work_title: kw || '重庆森林',
        character_name: '银幕主角',
        title: `《${kw || '重庆森林'}》前景虚化凝视`,
        main_prop: '空手',
        posture_type: '倚',
        model_directive: '肩膀斜靠墙边或栏杆，下巴轻收，视线穿过摄影师肩膀看向远处车流灯光。',
        adaptation_note: '大片布光要点：用门框或玻璃反光挡住镜头一侧 1/4 画面制造窥视感，85mm 大光圈全开。',
        fit_scenes: ['街道', '巷子', '窗边'],
        metrics: { likes: 4890, collects: 7620 }
      }
    ];
  }
  if (channel === '获奖') {
    return [
      {
        source_channel: '获奖',
        dimension_type: '三次元',
        source_platform: 'Sony World Portrait 精选',
        work_title: kw || 'Sony World Photography Awards',
        character_name: '',
        title: '窗边伦勃朗侧光静坐',
        main_prop: '书',
        posture_type: '坐',
        model_directive: '侧对窗户坐直后自然松一口气，双手轻扣书脊放膝上，转头让鼻梁投出三角光影。',
        adaptation_note: '获奖影调要点：关掉室内顶灯只留单侧窗光，对焦靠近光源一侧的眼睛，欠曝 0.7 档保留皮肤质感。',
        fit_scenes: ['窗边', '台阶'],
        metrics: { likes: 2860, collects: 4390 }
      }
    ];
  }
  return [
    {
      source_channel: '爆款',
      dimension_type: '三次元',
      source_platform: '高收藏趋势榜',
      work_title: kw || '当季外拍高收藏榜',
      character_name: '',
      title: `${kw || '春日'}逆光举手挡阳光抓拍`,
      main_prop: '花',
      posture_type: '动态抓拍',
      model_directive: '背对太阳站好，一只手举高一束花半挡额头阳光，眯眼笑着往左小步晃动。',
      adaptation_note: '爆款出片要点：下午四点后太阳高度角低于 30° 拍摄最佳，点测光测脸部让发丝自然过曝发光。',
      fit_scenes: ['草地', '花海', '花树'],
      metrics: { likes: 9200, collects: 14600 }
    }
  ];
}

/**
 * 手机/电脑端一键「采纳上架」待审池条目 → 正式写入 poses + pose_images + pose_scenes！
 */
export function acceptInboxItem(inboxId, overrides = {}) {
  return tx((db) => {
    const item = db.prepare('SELECT * FROM discovery_inbox WHERE id = ?').get(inboxId);
    if (!item) throw new Error('待审条目不存在');
    if (item.review_status === '已采纳' && item.accepted_pose_id) {
      return { pose_id: item.accepted_pose_id, alreadyAccepted: true };
    }

    const metaCheck = validateSourceMetadata(item);
    if (!metaCheck.ok) {
      throw new Error(metaCheck.reason);
    }

    const draft = { ...parseJson(item.ai_draft_json, {}), ...overrides };
    const metrics = parseJson(item.metrics_json, {});

    // 自动生成下一个 Pxxx 编号
    const maxRow = db.prepare(`SELECT id FROM poses WHERE id GLOB 'P[0-9]*' ORDER BY CAST(SUBSTR(id, 2) AS INTEGER) DESC LIMIT 1`).get();
    const nextNum = maxRow ? Number(maxRow.id.slice(1)) + 1 : 1;
    const poseId = overrides.id || `P${String(nextNum).padStart(3, '0')}`;

    const propName = draft.main_prop || '空手';
    let propRow = db.prepare('SELECT id FROM props WHERE name = ?').get(propName);
    if (!propRow) {
      propRow = db.prepare(`SELECT id FROM props WHERE name = '空手'`).get();
    }

    db.prepare(
      `INSERT INTO poses (
        id, name, source_channel, work_title, character_name, main_prop_id,
        prop_usage, posture_type, body_angle, eye_direction,
        model_directive, adaptation_note, camera_setup, focal_length, shot_type,
        fit_styles, fit_outfits, variant_tip, difficulty, motion_type, personal_rating, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4, '可用')`
    ).run(
      poseId,
      draft.name || `${item.source_channel}灵感动作`,
      overrides.source_channel || item.source_channel || '爆款',
      overrides.work_title ?? item.work_title ?? '',
      overrides.character_name ?? item.character_name ?? '',
      propRow.id,
      draft.prop_usage || '手持自然配合',
      draft.posture_type || '站',
      draft.body_angle || '侧面45°',
      draft.eye_direction || '看镜头',
      draft.model_directive || '身体放松微侧，眼神自然看向光源方向。',
      draft.adaptation_note || '',
      draft.camera_setup || '平拍半身，三分构图',
      draft.focal_length || '50mm / 85mm',
      draft.shot_type || '半身',
      JSON.stringify(Array.isArray(draft.fit_styles) ? draft.fit_styles : ['现代']),
      JSON.stringify(Array.isArray(draft.fit_outfits) ? draft.fit_outfits : ['日常']),
      draft.variant_tip || '同机位让模特转头回看镜头抓拍一张备选。',
      Math.min(3, Math.max(1, Number(draft.difficulty || 2))),
      draft.posture_type === '动态抓拍' ? '动态抓拍' : '静态摆拍'
    );

    const insertPoseImg = db.prepare(
      `INSERT INTO pose_images (
        pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type,
        source_platform, source_url, author, likes, collects, collected_at, is_self_use_only, is_placeholder, phash, phash_flip, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, 'real', ?, ?, ?, ?, ?, ?, date('now','localtime'), 1, 0, ?, ?, ?)`
    );

    insertPoseImg.run(
      poseId,
      item.thumb_path,
      item.large_path,
      item.width,
      item.height,
      '原参考图',
      draft.dimension_type || item.dimension_type || '三次元',
      item.source_platform || '联网采集',
      item.source_url || '',
      item.author || '',
      Number(metrics.likes || 0),
      Number(metrics.collects || 0),
      item.phash || '',
      item.phash_flip || '',
      0
    );

    // 将同帖整套连拍附图一并上架到该动作的多图轮播中
    const extraImages = parseJson(item.extra_images_json, []);
    for (let idx = 0; idx < extraImages.length; idx++) {
      const ex = extraImages[idx];
      if (!ex?.thumb_path) continue;
      insertPoseImg.run(
        poseId,
        ex.thumb_path,
        ex.large_path || ex.thumb_path,
        ex.width || item.width,
        ex.height || item.height,
        '多图连拍变体',
        draft.dimension_type || item.dimension_type || '三次元',
        item.source_platform || '联网采集',
        item.source_url || '',
        item.author || '',
        Number(metrics.likes || 0),
        Number(metrics.collects || 0),
        ex.phash || '',
        ex.phash_flip || '',
        idx + 1
      );
    }

    const sceneIdMap = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((s) => [s.name, s.id]));
    for (const sName of Array.isArray(draft.fit_scenes) ? draft.fit_scenes : []) {
      const sid = sceneIdMap.get(sName);
      if (sid) db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(poseId, sid);
    }

    db.prepare(`UPDATE discovery_inbox SET review_status = '已采纳', accepted_pose_id = ? WHERE id = ?`).run(poseId, inboxId);
    syncMissingQueueTasks();
    return { pose_id: poseId };
  });
}

/** 忽略淘汰待审条目：立即删除临时图片并写入拒绝哈希黑名单，防止复抓 */
export function ignoreInboxItem(inboxId, reason = '快审淘汰') {
  return rejectInboxItem(inboxId, reason);
}
