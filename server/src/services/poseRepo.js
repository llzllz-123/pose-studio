import { getDb, parseJson } from '../db.js';

/** 动作卡片（瀑布流）所需字段 + 首图（P0-1：优先展示 image_kind='real' 真图，插画仅做降级/草稿占位） */
const REAL_IMAGE_COND = `i.image_kind = 'real' AND i.is_placeholder = 0`;

const CARD_SQL = `
SELECT p.*, pr.name AS prop_name,
  (SELECT json_object('thumb', i.thumb_path, 'large', i.large_path, 'w', i.width, 'h', i.height,
     'dimension', i.dimension_type, 'likes', i.likes, 'collects', i.collects,
     'platform', i.source_platform, 'author', i.author, 'collected_at', i.collected_at,
     'source_url', i.source_url, 'placeholder', i.is_placeholder, 'image_kind', i.image_kind)
   FROM pose_images i WHERE i.pose_id = p.id
   ORDER BY CASE WHEN ${REAL_IMAGE_COND} THEN 0 ELSE 1 END, i.sort_order, i.id LIMIT 1) AS cover_json,
  (SELECT COUNT(*) FROM pose_images i WHERE i.pose_id = p.id) AS image_count,
  EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND}) AS has_real_image,
  (SELECT COUNT(*) FROM pose_images i WHERE i.pose_id = p.id AND (i.image_kind = 'illustration' OR i.is_placeholder = 1)) AS illustration_image_count,
  EXISTS(SELECT 1 FROM favorites f WHERE f.pose_id = p.id) AS is_fav
FROM poses p JOIN props pr ON pr.id = p.main_prop_id
`;

function scenesOf(poseIds) {
  const db = getDb();
  if (!poseIds.length) return new Map();
  const rows = db
    .prepare(
      `SELECT ps.pose_id, ps.kind, se.name FROM pose_scenes ps JOIN scene_elements se ON se.id = ps.scene_element_id
       WHERE ps.pose_id IN (${poseIds.map(() => '?').join(',')}) ORDER BY se.sort_order`
    )
    .all(...poseIds);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.pose_id)) map.set(r.pose_id, { fit: [], unfit: [] });
    map.get(r.pose_id)[r.kind].push(r.name);
  }
  return map;
}

export function toCard(row, scenes) {
  const cover = parseJson(row.cover_json, null);
  return {
    id: row.id,
    name: row.name,
    prop: row.prop_name,
    source_channel: row.source_channel,
    work_title: row.work_title,
    character_name: row.character_name,
    posture_type: row.posture_type,
    shot_type: row.shot_type,
    focal_length: row.focal_length,
    difficulty: row.difficulty,
    status: row.status,
    model_directive: row.model_directive,
    fit_styles: parseJson(row.fit_styles, []),
    fit_outfits: parseJson(row.fit_outfits, []),
    fit_scenes: scenes?.fit || [],
    cover,
    image_count: row.image_count,
    has_real_image: !!row.has_real_image,
    has_illustration_only: !row.has_real_image && (row.illustration_image_count ?? 0) > 0,
    is_fav: !!row.is_fav
  };
}

export function listPoses(q = {}) {
  const db = getDb();
  const where = [];
  const args = [];
  if (!q.includeAll) {
    where.push(`p.status = '可用'`);
    where.push(`EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})`);
  } else if (q.status) {
    where.push('p.status = ?');
    args.push(q.status);
  }
  if (q.channel && q.channel !== '全部') {
    where.push('p.source_channel = ?');
    args.push(q.channel);
  }
  if (q.prop && q.prop !== '全部') {
    where.push('pr.name = ?');
    args.push(q.prop);
  }
  if (q.shot) {
    where.push('p.shot_type = ?');
    args.push(q.shot);
  }
  if (q.difficulty) {
    where.push('p.difficulty <= ?');
    args.push(Number(q.difficulty));
  }
  if (q.style) {
    where.push(`EXISTS (SELECT 1 FROM json_each(p.fit_styles) WHERE value = ?)`);
    args.push(q.style);
  }
  if (q.outfit) {
    where.push(`EXISTS (SELECT 1 FROM json_each(p.fit_outfits) WHERE value = ?)`);
    args.push(q.outfit);
  }
  if (q.scene) {
    where.push(`EXISTS (SELECT 1 FROM pose_scenes ps JOIN scene_elements se ON se.id = ps.scene_element_id
      WHERE ps.pose_id = p.id AND ps.kind = 'fit' AND se.name = ?)`);
    args.push(q.scene);
  }
  if (q.dimension) {
    where.push(`EXISTS (SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND i.dimension_type = ?)`);
    args.push(q.dimension);
  }
  if (q.fav === '1' || q.fav === true) where.push('EXISTS (SELECT 1 FROM favorites f WHERE f.pose_id = p.id)');
  if (q.q) {
    const kw = `%${String(q.q).trim()}%`;
    where.push(`(p.name LIKE ? OR p.work_title LIKE ? OR p.character_name LIKE ? OR p.model_directive LIKE ?
      OR p.prop_usage LIKE ? OR pr.name LIKE ? OR p.fit_styles LIKE ? OR p.fit_outfits LIKE ?)`);
    args.push(kw, kw, kw, kw, kw, kw, kw, kw);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const size = Math.min(200, Math.max(1, Number(q.size || 40)));
  const page = Math.max(1, Number(q.page || 1));
  const total = db.prepare(`SELECT COUNT(*) AS n FROM poses p JOIN props pr ON pr.id = p.main_prop_id ${whereSql}`).get(...args).n;
  const order =
    q.sort === 'new'
      ? 'p.created_at DESC, p.id DESC'
      : `(SELECT COALESCE(MAX(i.collects),0) FROM pose_images i WHERE i.pose_id = p.id) DESC, p.personal_rating DESC, p.id`;
  const rows = db
    .prepare(`${CARD_SQL} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  const sc = scenesOf(rows.map((r) => r.id));
  return { total, page, size, items: rows.map((r) => toCard(r, sc.get(r.id))) };
}

export function getPoseDetail(id) {
  const db = getDb();
  const row = db.prepare(`${CARD_SQL} WHERE p.id = ?`).get(id);
  if (!row) return null;
  const sc = scenesOf([id]).get(id) || { fit: [], unfit: [] };
  const images = db
    .prepare(
      `SELECT i.* FROM pose_images i WHERE i.pose_id = ?
       ORDER BY CASE WHEN ${REAL_IMAGE_COND} THEN 0 ELSE 1 END, i.sort_order, i.id`
    )
    .all(id);
  let variant = null;
  if (row.variant_pose_id) {
    const v = db.prepare(`${CARD_SQL} WHERE p.id = ?`).get(row.variant_pose_id);
    if (v) variant = toCard(v);
  }
  if (!variant) {
    const v = db
      .prepare(
        `${CARD_SQL} WHERE p.main_prop_id = ? AND p.id <> ? AND p.status = '可用' AND p.posture_type <> ?
         ORDER BY p.personal_rating DESC LIMIT 1`
      )
      .get(row.main_prop_id, id, row.posture_type);
    if (v) variant = toCard(v);
  }
  return {
    ...toCard(row, sc),
    main_prop_id: row.main_prop_id,
    prop_usage: row.prop_usage,
    prop_position: row.prop_position,
    body_angle: row.body_angle,
    eye_direction: row.eye_direction,
    hand_detail: row.hand_detail,
    leg_detail: row.leg_detail,
    adaptation_note: row.adaptation_note,
    camera_setup: row.camera_setup,
    unfit_scenes: sc.unfit,
    allow_contrast: !!row.allow_contrast,
    variant_tip: row.variant_tip,
    variant_pose_id: row.variant_pose_id,
    motion_type: row.motion_type,
    personal_rating: row.personal_rating,
    use_count: row.use_count,
    feedback_score: row.feedback_score,
    created_at: row.created_at,
    updated_at: row.updated_at,
    images,
    variant
  };
}

/** 匹配引擎所需的全部数据（单用户、千级数据量，整表载入毫秒级；P0-1 硬规则：无真图的动作永不进推荐） */
export function loadMatchData() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, pr.name AS prop_name,
        (SELECT i.dimension_type FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND} ORDER BY i.sort_order, i.id LIMIT 1) AS dimension,
        (SELECT COUNT(*) FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND}) AS real_image_count
       FROM poses p JOIN props pr ON pr.id = p.main_prop_id
       WHERE p.status = '可用' AND EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})`
    )
    .all();
  const sc = scenesOf(rows.map((r) => r.id));
  const poses = rows.map((r) => ({
    id: r.id,
    name: r.name,
    propName: r.prop_name,
    status: r.status,
    hasImage: r.real_image_count > 0,
    dimension: r.dimension || '三次元',
    source_channel: r.source_channel,
    work_title: r.work_title,
    character_name: r.character_name,
    fitScenes: sc.get(r.id)?.fit || [],
    unfitScenes: sc.get(r.id)?.unfit || [],
    fit_styles: parseJson(r.fit_styles, []),
    fit_outfits: parseJson(r.fit_outfits, []),
    allow_contrast: !!r.allow_contrast,
    difficulty: r.difficulty,
    personal_rating: r.personal_rating,
    feedback_score: r.feedback_score,
    shot_type: r.shot_type,
    focal_length: r.focal_length,
    posture_type: r.posture_type,
    variant_pose_id: r.variant_pose_id
  }));
  const fitTable = new Map(
    db
      .prepare(
        `SELECT pr.name AS prop, se.name AS scene, f.score FROM fit_scores f
         JOIN props pr ON pr.id = f.prop_id JOIN scene_elements se ON se.id = f.scene_element_id`
      )
      .all()
      .map((r) => [`${r.prop}|${r.scene}`, r.score])
  );
  const elementWeights = new Map(db.prepare('SELECT name, weight FROM scene_elements').all().map((r) => [r.name, r.weight]));
  return { poses, fitTable, elementWeights };
}

export function getDictionaries() {
  const db = getDb();
  return {
    props: db
      .prepare(
        `SELECT pr.*, (SELECT COUNT(*) FROM poses p WHERE p.main_prop_id = pr.id AND p.status = '可用'
          AND EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})) AS pose_count
         FROM props pr ORDER BY pr.sort_order, pr.id`
      )
      .all()
      .map((r) => ({ ...r, common_usages: parseJson(r.common_usages, []) })),
    scenes: db
      .prepare('SELECT * FROM scene_elements ORDER BY sort_order, id')
      .all()
      .map((r) => ({ ...r, synonyms: parseJson(r.synonyms, []) }))
  };
}
