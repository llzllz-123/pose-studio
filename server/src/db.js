import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

/**
 * 数据模型（v2.1）：
 *  核心：props / scene_elements / fit_scores / poses / pose_scenes / pose_images / discovery_inbox
 *  用户：favorites / prop_presets / shoot_sessions / shoot_items / feedback
 * 参考图（pose_images）与动作数据（poses）分离存储，便于将来只替换图片。
 */
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS props (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT '手持',
  common_usages TEXT NOT NULL DEFAULT '[]',
  carry_difficulty INTEGER NOT NULL DEFAULT 1,
  note TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS scene_elements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  synonyms TEXT NOT NULL DEFAULT '[]',
  standing_tip TEXT DEFAULT '',
  weight REAL NOT NULL DEFAULT 1.0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fit_scores (
  prop_id INTEGER NOT NULL REFERENCES props(id) ON DELETE CASCADE,
  scene_element_id INTEGER NOT NULL REFERENCES scene_elements(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN -1 AND 3),
  reason TEXT DEFAULT '',
  PRIMARY KEY (prop_id, scene_element_id)
);

CREATE TABLE IF NOT EXISTS poses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_channel TEXT NOT NULL DEFAULT '原创',
  work_title TEXT DEFAULT '',
  character_name TEXT DEFAULT '',
  main_prop_id INTEGER NOT NULL REFERENCES props(id),
  prop_usage TEXT DEFAULT '',
  prop_position TEXT DEFAULT '',
  posture_type TEXT DEFAULT '站',
  body_angle TEXT DEFAULT '',
  eye_direction TEXT DEFAULT '',
  hand_detail TEXT DEFAULT '',
  leg_detail TEXT DEFAULT '',
  model_directive TEXT NOT NULL DEFAULT '',
  adaptation_note TEXT DEFAULT '',
  camera_setup TEXT DEFAULT '',
  focal_length TEXT DEFAULT '',
  shot_type TEXT DEFAULT '半身',
  fit_styles TEXT NOT NULL DEFAULT '[]',
  fit_outfits TEXT NOT NULL DEFAULT '[]',
  allow_contrast INTEGER NOT NULL DEFAULT 0,
  variant_tip TEXT DEFAULT '',
  variant_pose_id TEXT DEFAULT NULL,
  difficulty INTEGER NOT NULL DEFAULT 1 CHECK (difficulty BETWEEN 1 AND 3),
  motion_type TEXT DEFAULT '静态摆拍',
  personal_rating INTEGER NOT NULL DEFAULT 3 CHECK (personal_rating BETWEEN 1 AND 5),
  use_count INTEGER NOT NULL DEFAULT 0,
  feedback_score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '草稿' CHECK (status IN ('草稿','可用','停用')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 动作 × 场景元素 多对多：kind = fit（适配）/ unfit（不适配）
CREATE TABLE IF NOT EXISTS pose_scenes (
  pose_id TEXT NOT NULL REFERENCES poses(id) ON DELETE CASCADE,
  scene_element_id INTEGER NOT NULL REFERENCES scene_elements(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fit','unfit')),
  PRIMARY KEY (pose_id, scene_element_id, kind)
);

CREATE TABLE IF NOT EXISTS pose_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pose_id TEXT NOT NULL REFERENCES poses(id) ON DELETE CASCADE,
  thumb_path TEXT NOT NULL,
  large_path TEXT NOT NULL,
  width INTEGER, height INTEGER,
  image_type TEXT NOT NULL DEFAULT '原参考图',
  dimension_type TEXT NOT NULL DEFAULT '三次元' CHECK (dimension_type IN ('三次元','二次元')),
  source_platform TEXT DEFAULT '其他',
  source_url TEXT DEFAULT '',
  author TEXT DEFAULT '',
  likes INTEGER NOT NULL DEFAULT 0,
  collects INTEGER NOT NULL DEFAULT 0,
  collected_at TEXT DEFAULT '',
  is_self_use_only INTEGER NOT NULL DEFAULT 1,
  is_placeholder INTEGER NOT NULL DEFAULT 0,
  phash TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pose_images_pose ON pose_images(pose_id, sort_order);

CREATE TABLE IF NOT EXISTS discovery_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_channel TEXT NOT NULL DEFAULT '爆款',
  raw_image_url TEXT DEFAULT '',
  thumb_path TEXT DEFAULT '',
  large_path TEXT DEFAULT '',
  width INTEGER, height INTEGER,
  dimension_type TEXT NOT NULL DEFAULT '三次元',
  source_platform TEXT DEFAULT '其他',
  work_title TEXT DEFAULT '',
  character_name TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  author TEXT DEFAULT '',
  metrics_json TEXT NOT NULL DEFAULT '{}',
  ai_draft_json TEXT NOT NULL DEFAULT '{}',
  phash TEXT DEFAULT '',
  review_status TEXT NOT NULL DEFAULT '待审' CHECK (review_status IN ('待审','已采纳','已忽略')),
  accepted_pose_id TEXT DEFAULT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS favorites (
  pose_id TEXT PRIMARY KEY REFERENCES poses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS prop_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  prop_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS shoot_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done')),
  scene_image_path TEXT DEFAULT '',
  scene_json TEXT NOT NULL DEFAULT '{}',
  prop_ids TEXT NOT NULL DEFAULT '[]',
  people_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS shoot_items (
  session_id INTEGER NOT NULL REFERENCES shoot_sessions(id) ON DELETE CASCADE,
  pose_id TEXT NOT NULL REFERENCES poses(id) ON DELETE CASCADE,
  done INTEGER NOT NULL DEFAULT 0,
  rating INTEGER DEFAULT NULL CHECK (rating IS NULL OR rating IN (-1,0,1)),
  match_percent INTEGER DEFAULT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, pose_id)
);

-- 反馈带场景快照，便于按“道具×场景元素”归因
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pose_id TEXT NOT NULL REFERENCES poses(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES shoot_sessions(id) ON DELETE SET NULL,
  prop_id INTEGER,
  rating INTEGER NOT NULL CHECK (rating IN (-1,0,1)),
  scene_snapshot TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`;

let db;

export function getDb() {
  if (!db) {
    db = new DatabaseSync(config.dbFile);
    db.exec(SCHEMA);
  }
  return db;
}

export function closeDb() {
  if (db) {
    db.close();
    db = undefined;
  }
}

/** 简单事务封装（node:sqlite 同步 API） */
export function tx(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const r = fn(d);
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

export const parseJson = (s, fallback) => {
  if (s === null || s === undefined || s === '') return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};
