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
  for (let attempt = 0; attempt < 3; attempt++) {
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
        const err = new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 240)}`);
        err.status = resp.status;
        throw err;
      }
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      if (!rawText) throw new Error('Gemini 返回内容为空');
      return JSON.parse(rawText);
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        const backoff = err.status === 429 ? 1500 * (attempt + 1) : 450 * (attempt + 1);
        await new Promise((r) => setTimeout(r, backoff));
      }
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
  "ground_usable": true,
  "crowd_level": "空旷|适中|人多",
  "standing_points": ["可利用的站位点，如：台阶可坐、墙面可倚"],
  "style_guess": ["古风|现代|日系|法式|港风|电影感 中选 0-2 个"]
}

硬性规则：
- elements 的 name 只能从以下受控词表中选择，禁止自创词：${allowedNames.join('、')}
- 只输出照片中真实可见的元素，看不清、不存在的不要猜。
- elements 按 confidence 从高到低排序，最多输出 6 个。
- ground_usable：若地面明显潮湿、积水、泥泞或车流密集不适合坐/跪/卧，填 false，否则填 true。`;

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
      ground_usable: { type: 'BOOLEAN' },
      crowd_level: { type: 'STRING' },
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
    const groundUsable = raw.ground_usable === false ? false : true;
    const crowdLevel = ['空旷', '适中', '人多'].includes(raw.crowd_level) ? raw.crowd_level : '适中';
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
      ground_usable: groundUsable,
      crowd_level: crowdLevel,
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
      ground_usable: true,
      crowd_level: '适中',
      standing_points: ['环境照已保存，可直接点选一键场景套餐或下方场景标签开始算分'],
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
 * 职责 3（升级版）：流水线质检 + 结构化打标合一。
 * - 使用原生 responseSchema + enum 强约束场景词字典与主道具字典；
 * - 服务端二次严格过滤字典外场景词（丢弃非法词，不误杀整张图）；
 * - 同时评估是否为「只露脸自拍」、姿态清晰度与画面质量分，用于第三关质量拦截。
 */
export async function inspectAndTagCandidate({ imageBuffer, mimeType = 'image/jpeg', meta = {} }) {
  const { props, scenes } = getDictionaries();
  const propNames = props.map((p) => p.name);
  const sceneNames = scenes.map((s) => s.name);
  const sceneNameSet = new Set(sceneNames);

  const fallback = buildHeuristicDraft(meta, propNames);
  const sanitizeResult = (raw, aiGenerated) => {
    // 严格只保留场景元素字典内词汇；字典外词丢弃（支持同义词精准映射后校验）
    const rawScenes = Array.isArray(raw.fit_scenes) ? raw.fit_scenes : [];
    const normalized = normalizeSceneElements(
      rawScenes.map((name) => ({ name, confidence: 0.9 })),
      scenes
    )
      .map((e) => e.name)
      .filter((name) => sceneNameSet.has(name));
    const droppedSceneTerms = rawScenes.filter((s) => !sceneNameSet.has(s) && !normalized.includes(s));

    const rawShot = String(raw.shot_type || fallback.shot_type || '半身');
    const isFaceOnlySelfie = Boolean(raw.is_face_only_selfie) || rawShot === '特写仅露脸';
    const shotType = rawShot === '特写仅露脸' ? '特写' : ['全身', '半身', '特写'].includes(rawShot) ? rawShot : '半身';
    const poseClarity = Math.min(5, Math.max(1, Number(raw.pose_clarity_score ?? (isFaceOnlySelfie ? 1 : 4))));
    const qualityScore = Math.min(5, Math.max(1, Number(raw.quality_score ?? 4)));

    return {
      ...fallback,
      ...raw,
      main_prop: propNames.includes(raw.main_prop) ? raw.main_prop : fallback.main_prop,
      posture_type: ['站', '坐', '倚', '走', '回眸', '卧', '动态抓拍'].includes(raw.posture_type)
        ? raw.posture_type
        : fallback.posture_type,
      shot_type: shotType,
      dimension_type: raw.dimension_type === '二次元' ? '二次元' : '三次元',
      fit_scenes: normalized.slice(0, 4),
      dropped_scene_terms: droppedSceneTerms,
      fit_styles: (Array.isArray(raw.fit_styles) ? raw.fit_styles : fallback.fit_styles).filter((s) => STYLES.includes(s)).slice(0, 3),
      pose_description: String(raw.pose_description || raw.model_directive || fallback.model_directive || '').trim(),
      difficulty: Math.min(3, Math.max(1, Number(raw.difficulty || 2))),
      is_face_only_selfie: isFaceOnlySelfie,
      pose_clarity_score: poseClarity,
      quality_score: qualityScore,
      subject_region: ['east_asian', 'other', 'unknown'].includes(raw.subject_region)
        ? raw.subject_region
        : /小红书|抖音|Bangumi|国风|汉服|日系|韩系|港风|古风/i.test(`${meta.source_platform || ''} ${meta.title || ''}`)
          ? 'east_asian'
          : 'unknown',
      ai_generated: aiGenerated
    };
  };

  // 允许自动化测试注入确定性视觉输出
  if (meta._mockVision) {
    return sanitizeResult(meta._mockVision, true);
  }

  if (!config.gemini.apiKey || !imageBuffer) {
    return sanitizeResult(
      {
        ...fallback,
        is_face_only_selfie: false,
        pose_clarity_score: 4,
        quality_score: 4,
        pose_description: `${fallback.main_prop} ${fallback.posture_type} ${fallback.name}`
      },
      false
    );
  }

  const noteSnippet = String(meta.note_content || '').trim().slice(0, 600);
  const prompt = `你是专业人像摄影导演、动作拆解师与图库质检员。请分析这张候选参考图（来源频道：${meta.source_channel || '爆款'}，作品：${meta.work_title || '未知'}，标题：${meta.title || '无'}${noteSnippet ? `，原帖正文参考：${noteSnippet}` : ''}），输出严格 JSON。

质检与打标硬规则：
1. 构图质检：如果照片只是大头自拍/只露脸、或者裁切过碎看不清半身/全身肢体姿态关系，请把 is_face_only_selfie 设为 true，shot_type 设为 "特写仅露脸"，pose_clarity_score 给 1~2 分。
2. main_prop 只能从受控道具表中选 1 个：[${propNames.join('、')}]（无明显手持道具选 "空手"）。
3. fit_scenes 只能从场景元素受控词表中选 0~4 个，禁止自创词：[${sceneNames.join('、')}]。
4. posture_type 只能从 [站、坐、倚、走、回眸、卧、动态抓拍] 中选 1 个。
5. dimension_type 只能从 [三次元、二次元] 中选 1 个（真人摄影选 "三次元"，动漫/插画选 "二次元"）。
6. pose_description 用 15~35 字客观描述人物身体朝向、手脚姿态与道具持握方式（用于与草稿动作自动配对）。
7. model_directive 为 20~45 字可直接念给模特听的口令。
8. subject_region 判断画面人物是否为东亚（中日韩）面容：是填 "east_asian"，非东亚面容填 "other"，背影或无法判断填 "unknown"。`;

  const schema = {
    type: 'OBJECT',
    properties: {
      name: { type: 'STRING' },
      main_prop: { type: 'STRING', enum: propNames },
      prop_usage: { type: 'STRING' },
      posture_type: { type: 'STRING', enum: ['站', '坐', '倚', '走', '回眸', '卧', '动态抓拍'] },
      body_angle: { type: 'STRING' },
      eye_direction: { type: 'STRING' },
      pose_description: { type: 'STRING' },
      model_directive: { type: 'STRING' },
      adaptation_note: { type: 'STRING' },
      camera_setup: { type: 'STRING' },
      focal_length: { type: 'STRING' },
      shot_type: { type: 'STRING', enum: ['全身', '半身', '特写', '特写仅露脸'] },
      dimension_type: { type: 'STRING', enum: ['三次元', '二次元'] },
      fit_scenes: { type: 'ARRAY', items: { type: 'STRING', enum: sceneNames } },
      fit_styles: { type: 'ARRAY', items: { type: 'STRING', enum: STYLES } },
      fit_outfits: { type: 'ARRAY', items: { type: 'STRING' } },
      difficulty: { type: 'INTEGER' },
      variant_tip: { type: 'STRING' },
      is_face_only_selfie: { type: 'BOOLEAN' },
      pose_clarity_score: { type: 'NUMBER' },
      quality_score: { type: 'NUMBER' },
      subject_region: { type: 'STRING', enum: ['east_asian', 'other', 'unknown'] }
    },
    required: [
      'name',
      'main_prop',
      'posture_type',
      'shot_type',
      'dimension_type',
      'pose_description',
      'model_directive',
      'is_face_only_selfie',
      'pose_clarity_score',
      'quality_score'
    ]
  };

  try {
    const out = await callGemini({
      parts: [
        { text: prompt },
        { inlineData: { mimeType, data: imageBuffer.toString('base64') } }
      ],
      responseSchema: schema,
      maxOutputTokens: 1200
    });
    return sanitizeResult(out, true);
  } catch {
    return sanitizeResult(
      {
        ...fallback,
        is_face_only_selfie: false,
        pose_clarity_score: 4,
        quality_score: 4,
        pose_description: `${fallback.main_prop} ${fallback.posture_type} ${fallback.name}`
      },
      false
    );
  }
}

/**
 * 职责 4：两阶段自动配对精排（当同道具存在多个候选草稿动作且已配 Gemini Key 时触发）。
 */
export async function rerankPoseCandidates({ poseDescription, draft, candidates }) {
  if (!config.gemini.apiKey || !Array.isArray(candidates) || candidates.length < 2) return null;
  const listText = candidates
    .slice(0, 5)
    .map(
      (c, i) =>
        `${i + 1}. id=${c.pose.id} | 动作名=${c.pose.name} | 姿态=${c.pose.posture_type} | 景别=${c.pose.shot_type} | 道具用法=${c.pose.prop_usage} | 口令=${c.pose.model_directive}`
    )
    .join('\n');

  const prompt = `请把一张新参考图与同道具的草稿动作候选列表做精准配对，输出 JSON。
新图描述：${poseDescription || draft.name}；道具=${draft.main_prop}（${draft.prop_usage || ''}）；姿态=${draft.posture_type}；景别=${draft.shot_type}；场景=${(draft.fit_scenes || []).join('、')}。
候选草稿动作：
${listText}

请给每个高度相关的候选返回 bonus（-15 到 +20 分的精排修正）和一句不超过 18 字的中文匹配理由。`;

  try {
    const res = await callGemini({
      parts: [{ text: prompt }],
      responseSchema: {
        type: 'OBJECT',
        properties: {
          rankings: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                pose_id: { type: 'STRING' },
                bonus: { type: 'NUMBER' },
                reason: { type: 'STRING' }
              },
              required: ['pose_id', 'bonus', 'reason']
            }
          }
        },
        required: ['rankings']
      },
      maxOutputTokens: 400
    });
    return Array.isArray(res?.rankings) ? res.rankings : null;
  } catch {
    return null;
  }
}

/** 兼容旧调用：生成动作草稿 */
export async function generatePoseDraft({ imageBuffer, mimeType = 'image/webp', meta = {} }) {
  return inspectAndTagCandidate({ imageBuffer, mimeType, meta });
}

/**
 * 职责 5（借鉴可颂 AIShootSuggestion 5 维枚举）：
 * 基于当前动作真实元数据生成 5 维结构化外拍执行建议，未配置 Key 或异常时优雅回退至确定性建议。
 */
export async function generateFiveDimShootGuide(detail, fallbackGuide) {
  if (!config.gemini.apiKey) {
    return {
      source: 'deterministic',
      guide: fallbackGuide,
      message: '未配置 GEMINI_API_KEY，已使用确定性规则引擎生成 5 维外拍建议'
    };
  }

  const prompt = `你是资深人像外拍导演与摄影指导。请根据以下已确认的真实动作信息，输出 5 个维度的精炼实战建议（严格 JSON，不要编造与主道具矛盾的元素）：
动作名：${detail.name}
主道具：${detail.prop}（用法：${detail.prop_usage || '自然配合'}）
姿态与景别：${detail.posture_type} / ${detail.shot_type} / 身体朝向：${detail.body_angle || '自然'}
模特口令：${detail.model_directive}
摄影师机位：${detail.camera_setup || '眼平'} / 焦段：${detail.focal_length || '50mm'}
适配场景：${(detail.fit_scenes || []).join('、') || '通用外景'}
适配穿搭与风格：${(detail.fit_outfits || []).join('、') || '日常'} / ${(detail.fit_styles || []).join('、') || '自然'}
实拍光影说明：${detail.adaptation_note || '自然光优先'}

输出格式：每个维度包含 title（6~10字）、summary（20~42字一句话核心结论）、bullets（2~3条每条18~36字的落地执行细节）。`;

  const dimSchema = {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      summary: { type: 'STRING' },
      bullets: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['title', 'summary', 'bullets']
  };

  try {
    const raw = await callGemini({
      parts: [{ text: prompt }],
      responseSchema: {
        type: 'OBJECT',
        properties: {
          location_guide: dimSchema,
          pose_prop: dimSchema,
          device_param: dimSchema,
          dress_style: dimSchema,
          post_light: dimSchema
        },
        required: ['location_guide', 'pose_prop', 'device_param', 'dress_style', 'post_light']
      },
      maxOutputTokens: 1100
    });
    const merged = {};
    for (const k of ['location_guide', 'pose_prop', 'device_param', 'dress_style', 'post_light']) {
      const item = raw?.[k];
      merged[k] = {
        title: String(item?.title || fallbackGuide[k].title).trim(),
        summary: String(item?.summary || fallbackGuide[k].summary).trim(),
        bullets:
          Array.isArray(item?.bullets) && item.bullets.length
            ? item.bullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 3)
            : fallbackGuide[k].bullets
      };
    }
    return { source: 'ai', guide: merged, message: '已由 Gemini AI 智能润色 5 维外拍执行建议' };
  } catch (err) {
    return {
      source: 'deterministic',
      guide: fallbackGuide,
      message: `AI 暂不可用（${err.message}），已自动回退至确定性 5 维建议`
    };
  }
}

function buildHeuristicDraft(meta = {}, propNames = ['空手']) {
  const fullText = `${meta.tags || ''} ${meta.title || ''} ${meta.note_content || ''}`;
  const tags = fullText.toLowerCase();
  let mainProp = meta.main_prop || '空手';
  const propGuesses = [
    ['剑', ['sword', 'katana', 'blade', '剑', '刀']],
    ['法杖', ['staff', 'wand', 'frieren', '法杖', '魔杖']],
    ['伞', ['umbrella', 'parasol', '伞']],
    ['花', ['flower', 'bouquet', 'petal', '花']],
    ['扇子', ['fan', '扇']],
    ['书', ['book', 'reading', '书']],
    ['灯笼', ['lantern', '灯笼']],
    ['帽子', ['hat', '帽子', '草帽', '贝雷帽']]
  ];
  for (const [p, kws] of propGuesses) {
    if (propNames.includes(p) && kws.some((k) => tags.includes(k))) {
      mainProp = p;
      break;
    }
  }
  const isAnime = meta.source_channel === '番剧' || meta.dimension_type === '二次元';
  const isMovie = meta.source_channel === '电影';
  const cleanNote = String(meta.note_content || '').replace(/\s+/g, ' ').trim();
  const posture =
    /回眸|回头|转头/.test(tags)
      ? '回眸'
      : /坐着|坐姿|长凳|台阶坐/.test(tags)
        ? '坐'
        : /倚靠|靠墙|靠栏杆/.test(tags)
          ? '倚'
          : /走路|迈步|漫步/.test(tags)
            ? '走'
            : /抓拍|奔跑|转圈|甩发/.test(tags)
              ? '动态抓拍'
              : '站';
  const sceneGuesses = [];
  const sceneKeywords = [
    ['废墟', /废墟|废弃|废土|烂尾|工业风/],
    ['草地', /草地|草坪|公园/],
    ['海边', /海边|沙滩|大海/],
    ['花海', /花海|花丛|油菜花|向日葵/],
    ['街道', /街道|马路|街头|扫街/],
    ['窗边', /窗边|窗户|室内窗/],
    ['古墙', /古墙|红墙|老墙|古城/],
    ['竹林', /竹林|树林|森林/],
    ['台阶', /台阶|楼梯|石阶/],
    ['巷子', /巷子|小巷|胡同/]
  ];
  for (const [sName, re] of sceneKeywords) {
    if (re.test(fullText)) sceneGuesses.push(sName);
  }
  const mergedScenes = [...new Set([...(Array.isArray(meta.fit_scenes) ? meta.fit_scenes : []), ...sceneGuesses])];
  return {
    name: meta.title || (meta.character_name ? `${meta.character_name} · 招牌定格姿` : `${meta.source_channel || '灵感'}人像姿势`),
    main_prop: propNames.includes(mainProp) ? mainProp : '空手',
    prop_usage: mainProp === '空手' ? '自然垂落/扶发' : '手持定格',
    posture_type: posture,
    body_angle: '侧面45°',
    eye_direction: '看远方',
    model_directive:
      meta.model_directive ||
      (cleanNote.length >= 16
        ? cleanNote.slice(0, 88)
        : '身体微侧 45 度重心放后脚，肩膀放松下沉，下巴微收，眼神顺着道具或光源方向看出去。'),
    adaptation_note:
      meta.adaptation_note ||
      (cleanNote
        ? `原帖拍摄干货：${cleanNote.slice(0, 180)}`
        : isAnime
          ? '二次元转真人要点：避免僵直站桩，摄影师蹲低用 35mm 轻仰拍拉长比例，让助手轻扬衣摆/发丝抓拍动态瞬间。'
          : isMovie
            ? '电影感还原要点：利用门框/枝叶做前景虚化遮挡，保留侧逆光轮廓，引导模特视线投向画框外营造叙事感。'
            : '自然光优先选择侧逆光时段，连拍 3~5 张捕捉呼吸放松瞬间。'),
    camera_setup: meta.camera_setup || (isAnime ? '低机位 15° 仰拍，留出上方天空呼吸感' : '与模特视线平齐，三分法构图'),
    focal_length: meta.focal_length || (isMovie ? '50mm / 85mm' : '35mm / 85mm'),
    shot_type: meta.shot_type || (/全身/.test(fullText) ? '全身' : '半身'),
    dimension_type: isAnime ? '二次元' : '三次元',
    fit_scenes: mergedScenes.length ? mergedScenes.slice(0, 4) : (mainProp === '剑' ? ['竹林', '古墙'] : mainProp === '伞' ? ['巷子', '桥'] : ['窗边', '草地', '街道']),
    fit_styles: Array.isArray(meta.fit_styles) && meta.fit_styles.length ? meta.fit_styles : (isAnime ? ['奇幻', '日系'] : isMovie ? ['电影感', '港风'] : /古风|汉服|国风/.test(fullText) ? ['古风'] : /日系/.test(fullText) ? ['日系', '现代'] : ['现代', '日系']),
    fit_outfits: Array.isArray(meta.fit_outfits) && meta.fit_outfits.length ? meta.fit_outfits : (isAnime ? ['Cosplay/幻想', 'JK/制服'] : ['长裙', '日常']),
    difficulty: 2,
    variant_tip: '备选变体：保持机位不变，让模特轻轻闭眼或转头回看镜头抓拍一张眼神特写。',
    ai_generated: false
  };
}
