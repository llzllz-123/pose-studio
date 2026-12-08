import { getDb, parseJson } from '../db.js';
import { generateFiveDimShootGuide } from './aiGateway.js';
import { awardContributor } from './wikiService.js';

export const GUIDE_DIMENSIONS = [
  { key: 'location_guide', label: '机位与站位', icon: '📍' },
  { key: 'pose_prop', label: '姿势与道具', icon: '🧘' },
  { key: 'device_param', label: '镜头与参数', icon: '📷' },
  { key: 'dress_style', label: '穿搭与影调', icon: '👗' },
  { key: 'post_light', label: '光线与后期', icon: '✨' }
];

const VALID_DIM_KEYS = new Set(GUIDE_DIMENSIONS.map((d) => d.key));
const VALID_ANN_KINDS = new Set(['model', 'camera', 'arrow', 'light']);

/**
 * 借鉴可颂 AIShootSuggestion 5 维结构化建议模型：
 * 在无外部 AI 或首次打开时，基于数据库真实字段与场景站位提示 0ms 零幻觉提炼 5 大现场执行维度。
 */
export function buildDeterministicGuide(detail) {
  const db = getDb();
  const fitScenes = Array.isArray(detail.fit_scenes) ? detail.fit_scenes : [];
  let sceneTips = [];
  if (fitScenes.length > 0) {
    const rows = db
      .prepare(
        `SELECT name, standing_tip FROM scene_elements WHERE name IN (${fitScenes.map(() => '?').join(',')}) AND standing_tip <> ''`
      )
      .all(...fitScenes);
    sceneTips = rows.map((r) => `${r.name}：${r.standing_tip}`);
  }

  const focal = detail.focal_length || (detail.shot_type === '全身' ? '35mm / 50mm' : detail.shot_type === '特写' ? '85mm' : '50mm / 85mm');
  const apertureHint = detail.shot_type === '全身' ? '建议 f/2.0~f/2.8 兼顾环境交代与主体分离' : '建议 f/1.4~f/2.0 虚化杂乱背景突出人物眼神';
  const shutterHint = detail.motion_type === '动态抓拍' ? '快门 ≥ 1/500s 开启高速连拍定格衣摆与发丝' : '快门 ≥ 1/160s 防止手持微抖';

  const propSummary = [
    detail.prop ? `主道具：${detail.prop}` : '',
    detail.prop_usage ? `用法：${detail.prop_usage}` : '',
    detail.prop_position ? `位置：${detail.prop_position}` : ''
  ]
    .filter(Boolean)
    .join('；');

  const limbSummary = [
    detail.body_angle ? `身体朝向 ${detail.body_angle}` : '',
    detail.eye_direction ? `视线 ${detail.eye_direction}` : '',
    detail.hand_detail ? `手部：${detail.hand_detail}` : '',
    detail.leg_detail ? `腿部重心：${detail.leg_detail}` : ''
  ]
    .filter(Boolean)
    .join('；');

  const styles = Array.isArray(detail.fit_styles) && detail.fit_styles.length ? detail.fit_styles.join(' / ') : '自然纪实';
  const outfits = Array.isArray(detail.fit_outfits) && detail.fit_outfits.length ? detail.fit_outfits.join(' / ') : '浅色或低饱和日常穿搭';

  const isNightOrFilm = /电影|港风|夜景/.test(`${styles} ${detail.adaptation_note || ''}`);
  const postColorTip = isNightOrFilm
    ? '后期可轻压高光、暗部微偏青绿，保留肤色暖调与轻微颗粒感'
    : /古风|汉服/.test(`${styles} ${outfits}`)
      ? '后期适当降低背景绿/黄饱和度，提亮人物面部肤色并保留柔和高光'
      : '后期建议保持通透自然肤色，微抬阴影拉回暗部细节，避免过度磨皮';

  return {
    location_guide: {
      title: '机位与站位指引',
      summary: detail.camera_setup || '摄影师与模特视线平齐，保持 2~3 米舒适沟通距离，三分法留白构图。',
      bullets: [
        `摄影师机位：${detail.camera_setup || '与胸口或眼平齐，避免过度广角畸变'}`,
        ...(sceneTips.length ? sceneTips.slice(0, 2) : fitScenes.length ? [`优先寻找：${fitScenes.slice(0, 3).join('、')}等自然参照物作为依靠或前景`] : ['寻找干净背景或利用枝叶/门框做前景遮挡'])
      ]
    },
    pose_prop: {
      title: '姿势与道具细节',
      summary: detail.model_directive || '重心放后脚，肩颈放松微侧，眼神自然看向光源方向。',
      bullets: [
        propSummary || '空手时可轻扶发丝、衣领或自然插兜避免手部僵硬',
        limbSummary || `姿态：${detail.posture_type || '站'} · 景别：${detail.shot_type || '半身'}`
      ]
    },
    device_param: {
      title: '镜头与参数参考',
      summary: `${focal} · ${detail.shot_type || '半身'} · ${detail.motion_type || '静态摆拍'}`,
      bullets: [
        `焦段与光圈：${focal}，${apertureHint}`,
        `快门与对焦：${shutterHint}，开启眼部追踪对焦（Eye-AF）`
      ]
    },
    dress_style: {
      title: '穿搭与影调建议',
      summary: `推荐穿搭：${outfits}；适配影调：${styles}`,
      bullets: [
        `色彩搭配：人物服装尽量与背景主色形成明暗或冷暖对比`,
        detail.allow_contrast ? '支持反差混搭（如现代建筑配古风/礼服），增强视觉记忆点' : `优先保持服饰风格与「${styles}」场景氛围统一`
      ]
    },
    post_light: {
      title: '现场光线与后期调色',
      summary: detail.adaptation_note || '优先选 45° 侧逆光或阴天柔光时段，避免正午顶光在眼窝产生生硬阴影。',
      bullets: [
        detail.adaptation_note ? '已结合该动作专属实拍光影要点' : '侧逆光时可适度增加 +0.3~+0.7 EV 曝光补偿保肤色通透',
        postColorTip
      ]
    }
  };
}

export function getPoseGuideWithVotes(detail) {
  const db = getDb();
  const cached = db.prepare('SELECT guide_json, source, updated_at FROM pose_guides WHERE pose_id = ?').get(detail.id);
  const base = buildDeterministicGuide(detail);
  const stored = cached ? parseJson(cached.guide_json, null) : null;

  const votesRows = db.prepare('SELECT dimension, up_count, down_count FROM pose_guide_votes WHERE pose_id = ?').all(detail.id);
  const voteMap = new Map(votesRows.map((r) => [r.dimension, { up: Number(r.up_count || 0), down: Number(r.down_count || 0) }]));

  const dimensions = GUIDE_DIMENSIONS.map((meta) => {
    const srcDim = stored?.[meta.key] || base[meta.key];
    const votes = voteMap.get(meta.key) || { up: 0, down: 0 };
    return {
      key: meta.key,
      label: meta.label,
      icon: meta.icon,
      title: srcDim?.title || meta.label,
      summary: srcDim?.summary || base[meta.key].summary,
      bullets: Array.isArray(srcDim?.bullets) && srcDim.bullets.length ? srcDim.bullets.slice(0, 4) : base[meta.key].bullets,
      votes
    };
  });

  return {
    source: cached?.source || 'deterministic',
    updated_at: cached?.updated_at || null,
    dimensions
  };
}

export async function refreshPoseGuideWithAI(detail) {
  const db = getDb();
  const fallback = buildDeterministicGuide(detail);
  const aiResult = await generateFiveDimShootGuide(detail, fallback);

  db.prepare(
    `INSERT INTO pose_guides (pose_id, guide_json, source, updated_at)
     VALUES (?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(pose_id) DO UPDATE SET
       guide_json = excluded.guide_json,
       source = excluded.source,
       updated_at = datetime('now','localtime')`
  ).run(detail.id, JSON.stringify(aiResult.guide), aiResult.source);

  return {
    ...getPoseGuideWithVotes(detail),
    degraded: aiResult.source !== 'ai',
    message: aiResult.message || ''
  };
}

export function votePoseGuide(poseId, dimension, vote) {
  if (!VALID_DIM_KEYS.has(dimension)) {
    throw new Error('无效的建议维度');
  }
  const v = Number(vote);
  if (v !== 1 && v !== -1) {
    throw new Error('投票值仅支持 1 或 -1');
  }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM poses WHERE id = ?').get(poseId);
  if (!exists) throw new Error('动作不存在');

  db.prepare(
    `INSERT INTO pose_guide_votes (pose_id, dimension, up_count, down_count, updated_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(pose_id, dimension) DO UPDATE SET
       up_count = pose_guide_votes.up_count + ?,
       down_count = pose_guide_votes.down_count + ?,
       updated_at = datetime('now','localtime')`
  ).run(poseId, dimension, v === 1 ? 1 : 0, v === -1 ? 1 : 0, v === 1 ? 1 : 0, v === -1 ? 1 : 0);

  const row = db
    .prepare('SELECT up_count, down_count FROM pose_guide_votes WHERE pose_id = ? AND dimension = ?')
    .get(poseId, dimension);
  return {
    pose_id: poseId,
    dimension,
    up: Number(row?.up_count || 0),
    down: Number(row?.down_count || 0)
  };
}

export function listPoseAnnotations(poseId) {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, pose_id, image_index, kind, x, y, angle, label, contributor_name, created_at
       FROM pose_annotations WHERE pose_id = ? ORDER BY image_index, id`
    )
    .all(poseId);
}

export function addPoseAnnotation(poseId, payload = {}) {
  const db = getDb();
  const exists = db.prepare('SELECT id FROM poses WHERE id = ?').get(poseId);
  if (!exists) throw new Error('动作不存在');

  const kind = VALID_ANN_KINDS.has(payload.kind) ? payload.kind : 'model';
  const x = Math.min(98, Math.max(2, Number(payload.x ?? 50)));
  const y = Math.min(98, Math.max(2, Number(payload.y ?? 50)));
  const angle = Number.isFinite(Number(payload.angle)) ? Number(payload.angle) % 360 : 0;
  const imageIndex = Math.max(0, Math.floor(Number(payload.image_index ?? 0)));
  const defaultLabels = { model: '模特站位', camera: '摄影师机位', arrow: '视线/镜头方向', light: '主光方向' };
  const label = String(payload.label || defaultLabels[kind]).trim().slice(0, 24) || defaultLabels[kind];
  const contributorName = String(payload.contributor_name || '').trim().slice(0, 20);

  const ins = db
    .prepare(
      `INSERT INTO pose_annotations (pose_id, image_index, kind, x, y, angle, label, contributor_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(poseId, imageIndex, kind, Math.round(x * 10) / 10, Math.round(y * 10) / 10, angle, label, contributorName);

  if (contributorName) {
    awardContributor(db, {
      nickname: contributorName,
      roleTag: payload.contributor_role || '摄影师',
      points: 8,
      annotations: 1
    });
  }

  return db.prepare('SELECT * FROM pose_annotations WHERE id = ?').get(Number(ins.lastInsertRowid));
}

export function deletePoseAnnotation(poseId, annotationId) {
  const db = getDb();
  db.prepare('DELETE FROM pose_annotations WHERE pose_id = ? AND id = ?').run(poseId, Number(annotationId));
  return { ok: true, id: Number(annotationId) };
}

/**
 * 借鉴可颂 SmartCollectionMainTabData / SubTabData：
 * 零手工建文件夹，自动按 主道具 / 风格 / 场景 / 景别 聚合并返回已收藏动作的智能分组。
 */
export function getSmartFavoritesSummary() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.id, p.shot_type, p.fit_styles, pr.name AS prop_name
       FROM favorites f
       JOIN poses p ON p.id = f.pose_id
       JOIN props pr ON pr.id = p.main_prop_id
       WHERE p.status = '可用'`
    )
    .all();

  const ids = rows.map((r) => r.id);
  const byProp = new Map();
  const byStyle = new Map();
  const byShot = new Map();
  const byScene = new Map();

  for (const r of rows) {
    byProp.set(r.prop_name, (byProp.get(r.prop_name) || 0) + 1);
    if (r.shot_type) byShot.set(r.shot_type, (byShot.get(r.shot_type) || 0) + 1);
    for (const st of parseJson(r.fit_styles, [])) {
      byStyle.set(st, (byStyle.get(st) || 0) + 1);
    }
  }

  if (ids.length) {
    const scRows = db
      .prepare(
        `SELECT se.name, COUNT(*) AS cnt
         FROM pose_scenes ps
         JOIN scene_elements se ON se.id = ps.scene_element_id
         WHERE ps.kind = 'fit' AND ps.pose_id IN (${ids.map(() => '?').join(',')})
         GROUP BY se.name ORDER BY cnt DESC LIMIT 12`
      )
      .all(...ids);
    for (const r of scRows) byScene.set(r.name, Number(r.cnt));
  }

  const toSorted = (map) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));

  return {
    total: rows.length,
    groups: {
      props: toSorted(byProp),
      styles: toSorted(byStyle),
      scenes: toSorted(byScene),
      shots: toSorted(byShot)
    }
  };
}
