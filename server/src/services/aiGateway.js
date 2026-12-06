import { config } from '../config.js';
import { getDictionaries } from './poseRepo.js';

const LIGHTS = ['顺光', '逆光', '侧光', '阴天散射光', '夜景灯光'];
const DEPTHS = ['开阔', '适中', '狭窄'];
const STYLES = ['古风', '现代', '日系', '法式', '港风', '电影感', '奇幻'];

/**
 * 通过原生 fetch 调用 Gemini REST 接口（支持 GEMINI_BASE_URL 配置 Cloudflare Worker 中转，适配国内 ECS）。
 * 内置超时控制 + 失败自动重试 1 次。
 */
async function callGemini({ parts, responseSchema, maxOutputTokens = 1024 }) {
  if (!config.gemini.apiKey) {
    const err = new Error('未配置 GEMINI_API_KEY');
    err.code = 'NO_API_KEY';
    throw err;
  }

  const url = `${config.gemini.baseUrl}/v1beta/models/${encodeURIComponent(config.gemini.model)}:generateContent?key=${encodeURIComponent(config.gemini.apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens,
      responseMimeType: 'application/json',
      ...(responseSchema ? { responseSchema } : {})
    }
  };

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.gemini.timeoutMs);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 240)}`);
      }
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      if (!rawText) throw new Error('Gemini 返回内容为空');
      return JSON.parse(rawText);
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

/** 将 AI 输出的元素词严格映射回受控字典（含同义词），字典外的自创词一律丢弃 */
export function normalizeSceneElements(rawElements, scenesDict) {
  const exactMap = new Map();
  const synMap = new Map();
  for (const s of scenesDict) {
    exactMap.set(s.name, s);
    for (const syn of s.synonyms || []) {
      synMap.set(String(syn).trim().toLowerCase(), s);
    }
  }

  const merged = new Map();
  for (const item of Array.isArray(rawElements) ? rawElements : []) {
    const rawName = String(item?.name || '').trim();
    if (!rawName) continue;
    let target = exactMap.get(rawName) || synMap.get(rawName.toLowerCase());
    if (!target) {
      // 宽松子串匹配受控词（如 "江南街巷" -> "巷子"，"湖水" -> "水面"）
      for (const s of scenesDict) {
        if (rawName.includes(s.name) || (s.synonyms || []).some((k) => rawName.includes(k))) {
          target = s;
          break;
        }
      }
    }
    if (!target) continue;
    const conf = Math.min(1, Math.max(0.1, Number(item.confidence ?? 0.8)));
    const prev = merged.get(target.name);
    if (!prev || conf > prev.confidence) {
      merged.set(target.name, {
        name: target.name,
        confidence: Math.round(conf * 100) / 100,
        standing_tip: target.standing_tip || ''
      });
    }
  }

  return [...merged.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 6);
}

/**
 * 职责 1：环境照片场景识别（说明书 7.2）
 * 失败或未配 Key 时优雅降级为 manualFallback，绝不阻断现场流程。
 */
export async function recognizeSceneImage(imageBuffer, mimeType = 'image/jpeg') {
  const { scenes } = getDictionaries();
  const allowedNames = scenes.map((s) => s.name);

  const prompt = `你是人像外拍场景分析助手。请分析这张环境照片，只输出 JSON，不要输出任何其他文字。

输出格式：
{
  "elements": [{"name": "场景元素名", "confidence": 0.85}],
  "light": "顺光|逆光|侧光|阴天散射光|夜景灯光",
  "depth": "开阔|适中|狭窄",
  "standing_points": ["可利用的站位点，如：台阶可坐、墙面可倚"],
  "style_guess": ["古风|现代|日系|法式|港风|电影感 中选 0-2 个"]
}

硬性规则：
- elements 的 name 只能从以下受控词表中选择，禁止自创词：${allowedNames.join('、')}
- 只输出照片中真实可见的元素，看不清、不存在的不要猜。
- elements 按 confidence 从高到低排序，最多输出 6 个。`;

  const schema = {
    type: 'OBJECT',
    properties: {
      elements: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING' },
            confidence: { type: 'NUMBER' }
          },
          required: ['name', 'confidence']
        }
      },
      light: { type: 'STRING' },
      depth: { type: 'STRING' },
      standing_points: { type: 'ARRAY', items: { type: 'STRING' } },
      style_guess: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['elements', 'light', 'depth', 'standing_points']
  };

  try {
    const raw = await callGemini({
      parts: [
        { text: prompt },
        { inlineData: { mimeType, data: imageBuffer.toString('base64') } }
      ],
      responseSchema: schema
    });

    const elements = normalizeSceneElements(raw.elements, scenes);
    const light = LIGHTS.includes(raw.light) ? raw.light : '阴天散射光';
    const depth = DEPTHS.includes(raw.depth) ? raw.depth : '适中';
    const standingPoints = Array.isArray(raw.standing_points)
      ? raw.standing_points.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [];
    const styleGuess = Array.isArray(raw.style_guess)
      ? raw.style_guess.filter((s) => STYLES.includes(s)).slice(0, 2)
      : [];

    // 补充字典自带的典型站位提示
    if (!standingPoints.length && elements.length) {
      for (const e of elements.slice(0, 2)) {
        if (e.standing_tip) standingPoints.push(`${e.name}：${e.standing_tip}`);
      }
    }

    return {
      degraded: elements.length === 0,
      message: elements.length ? '' : '未识别出字典内的明确元素，请手动点选下方场景标签',
      elements,
      light,
      depth,
      standing_points: standingPoints,
      style_guess: styleGuess
    };
  } catch (err) {
    return {
      degraded: true,
      message:
        err.code === 'NO_API_KEY'
          ? '尚未配置 GEMINI_API_KEY，已自动切换为手动勾选场景元素模式（在 .env 填入 Key 后即可开启拍照秒识场景）'
          : `AI 场景识别暂时不可用（${err.message}），已降级为手动选择场景元素`,
      elements: [],
      light: '阴天散射光',
      depth: '适中',
      standing_points: ['环境照已保存，请直接点选下方场景元素标签开始算分'],
      style_guess: []
    };
  }
}

/**
 * 职责 2：推荐理由一句话润色（说明书 7.3）
 * 严格基于算分事实，不得添加不存在的道具、场景或动作。
 */
export async function polishMatchReason({ propName, hitScenes, bestFitScore, poseName, workTitle, fallbackReason }) {
  if (!config.gemini.apiKey) return fallbackReason;
  const prompt = `根据以下事实写一句话（30 字以内）推荐理由，只用给定的事实，不要添加不存在的道具、场景或动作，输出 JSON {"reason":"..."}：
道具=${propName}，命中场景元素=${(hitScenes || []).join('、') || '通用环境'}，最高契合分=${bestFitScore ?? '通用'}，动作名=${poseName}${workTitle ? `，致敬作品=${workTitle}` : ''}。`;
  try {
    const res = await callGemini({
      parts: [{ text: prompt }],
      responseSchema: {
        type: 'OBJECT',
        properties: { reason: { type: 'STRING' } },
        required: ['reason']
      },
      maxOutputTokens: 120
    });
    const text = String(res?.reason || '').trim();
    return text && text.length <= 42 ? text : fallbackReason;
  } catch {
    return fallbackReason;
  }
}

/**
 * 职责 3：联网采集/待审池图片自动打标签 + 二次元/电影大片「真人还原要点」生成（v2.1）
 */
export async function generatePoseDraft({ imageBuffer, mimeType = 'image/webp', meta = {} }) {
  const { props, scenes } = getDictionaries();
  const propNames = props.map((p) => p.name);
  const sceneNames = scenes.map((s) => s.name);

  const fallback = buildHeuristicDraft(meta, propNames);
  if (!config.gemini.apiKey || !imageBuffer) return fallback;

  const prompt = `你是专业人像摄影导演与动作拆解师。请分析这张参考图（来源频道：${meta.source_channel || '爆款'}，作品：${meta.work_title || '未知'}，角色：${meta.character_name || '无'}），输出可供真人模特现场实拍的结构化动作草稿 JSON。

受控约束：
- main_prop 只能从 [${propNames.join('、')}] 中选 1 个（没有明显手持物填"空手"）。
- fit_scenes 只能从 [${sceneNames.join('、')}] 中选 1~4 个。
- posture_type 从 [站、坐、倚、走、回眸、卧、动态抓拍] 中选 1 个。
- shot_type 从 [全身、半身、特写] 中选 1 个。
- dimension_type 从 [三次元、二次元] 中选 1 个。
- model_directive 必须是摄影师能直接念给模特听的一句话口令（20~45字，具体到下巴/眼神/肩膀/手脚）。
- adaptation_note：若是二次元番剧图，必须把夸张透视/反重力披风转译为真人能做到的站姿、广角仰拍机位与甩衣摆技巧；若是电影剧照，提炼前景遮挡与布光影调要点。
- variant_tip：提供同一道具同一场景下的微调备选变体一句话。`;

  try {
    const out = await callGemini({
      parts: [
        { text: prompt },
        { inlineData: { mimeType, data: imageBuffer.toString('base64') } }
      ],
      responseSchema: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          main_prop: { type: 'STRING' },
          prop_usage: { type: 'STRING' },
          posture_type: { type: 'STRING' },
          body_angle: { type: 'STRING' },
          eye_direction: { type: 'STRING' },
          model_directive: { type: 'STRING' },
          adaptation_note: { type: 'STRING' },
          camera_setup: { type: 'STRING' },
          focal_length: { type: 'STRING' },
          shot_type: { type: 'STRING' },
          dimension_type: { type: 'STRING' },
          fit_scenes: { type: 'ARRAY', items: { type: 'STRING' } },
          fit_styles: { type: 'ARRAY', items: { type: 'STRING' } },
          fit_outfits: { type: 'ARRAY', items: { type: 'STRING' } },
          difficulty: { type: 'INTEGER' },
          variant_tip: { type: 'STRING' }
        },
        required: ['name', 'main_prop', 'model_directive', 'adaptation_note', 'shot_type', 'variant_tip']
      }
    });

    return {
      ...fallback,
      ...out,
      main_prop: propNames.includes(out.main_prop) ? out.main_prop : fallback.main_prop,
      fit_scenes: (out.fit_scenes || []).filter((s) => sceneNames.includes(s)).slice(0, 4),
      dimension_type: out.dimension_type === '二次元' ? '二次元' : fallback.dimension_type,
      difficulty: Math.min(3, Math.max(1, Number(out.difficulty || 2))),
      ai_generated: true
    };
  } catch {
    return fallback;
  }
}

function buildHeuristicDraft(meta = {}, propNames = ['空手']) {
  const tags = String(meta.tags || meta.title || '').toLowerCase();
  let mainProp = meta.main_prop || '空手';
  const propGuesses = [
    ['剑', ['sword', 'katana', 'blade', '剑', '刀']],
    ['法杖', ['staff', 'wand', 'frieren', '法杖', '魔杖']],
    ['伞', ['umbrella', 'parasol', '伞']],
    ['花', ['flower', 'bouquet', 'petal', '花']],
    ['扇子', ['fan', '扇']],
    ['书', ['book', 'reading', '书']]
  ];
  for (const [p, kws] of propGuesses) {
    if (propNames.includes(p) && kws.some((k) => tags.includes(k))) {
      mainProp = p;
      break;
    }
  }
  const isAnime = meta.source_channel === '番剧' || meta.dimension_type === '二次元';
  const isMovie = meta.source_channel === '电影';
  return {
    name: meta.title || (meta.character_name ? `${meta.character_name} · 招牌定格姿` : `${meta.source_channel || '灵感'}人像姿势`),
    main_prop: propNames.includes(mainProp) ? mainProp : '空手',
    prop_usage: mainProp === '空手' ? '自然垂落/扶发' : '手持定格',
    posture_type: tags.includes('looking_back') || tags.includes('回眸') ? '回眸' : '站',
    body_angle: '侧面45°',
    eye_direction: '看远方',
    model_directive:
      meta.model_directive ||
      '身体微侧 45 度重心放后脚，肩膀放松下沉，下巴微收，眼神顺着道具或光源方向看出去。',
    adaptation_note:
      meta.adaptation_note ||
      (isAnime
        ? '二次元转真人要点：避免僵直站桩，摄影师蹲低用 35mm 轻仰拍拉长比例，让助手轻扬衣摆/发丝抓拍动态瞬间。'
        : isMovie
          ? '电影感还原要点：利用门框/枝叶做前景虚化遮挡，保留侧逆光轮廓，引导模特视线投向画框外营造叙事感。'
          : '自然光优先选择侧逆光时段，连拍 3~5 张捕捉呼吸放松瞬间。'),
    camera_setup: isAnime ? '低机位 15° 仰拍，留出上方天空呼吸感' : '与模特视线平齐，三分法构图',
    focal_length: isMovie ? '50mm / 85mm' : '35mm / 85mm',
    shot_type: '半身',
    dimension_type: isAnime ? '二次元' : '三次元',
    fit_scenes: meta.fit_scenes || (mainProp === '剑' ? ['竹林', '古墙'] : mainProp === '伞' ? ['巷子', '桥'] : ['窗边', '草地', '街道']),
    fit_styles: isAnime ? ['奇幻', '日系'] : isMovie ? ['电影感', '港风'] : ['现代', '日系'],
    fit_outfits: isAnime ? ['Cosplay/幻想', 'JK/制服'] : ['长裙', '日常'],
    difficulty: 2,
    variant_tip: '备选变体：保持机位不变，让模特轻轻闭眼或转头回看镜头抓拍一张眼神特写。',
    ai_generated: false
  };
}
