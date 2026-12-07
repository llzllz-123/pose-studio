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
PRAGMA busy_timeout = 5000;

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
  image_kind TEXT NOT NULL DEFAULT 'real' CHECK (image_kind IN ('real','illustration')),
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

-- 快审台「不要」淘汰的感知哈希黑名单（避免下次重复抓取与重复消耗 Gemini Token）
CREATE TABLE IF NOT EXISTS rejected_hashes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phash TEXT NOT NULL,
  phash_flip TEXT DEFAULT '',
  reason TEXT DEFAULT '快审淘汰',
  source_platform TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_rejected_hashes_phash ON rejected_hashes(phash);

-- 缺图任务队列状态与冷却跟踪
CREATE TABLE IF NOT EXISTS missing_queue_tasks (
  pose_id TEXT PRIMARY KEY REFERENCES poses(id) ON DELETE CASCADE,
  keywords_zh TEXT NOT NULL DEFAULT '',
  keywords_en TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '待采' CHECK (status IN ('待采','已有候选','已补图')),
  crawl_attempts INTEGER NOT NULL DEFAULT 0,
  last_crawled_at TEXT DEFAULT NULL,
  cooldown_until TEXT DEFAULT NULL,
  relaxed_keywords INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 流水线各关漏斗与淘汰原因统计
CREATE TABLE IF NOT EXISTS pipeline_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_pipe TEXT NOT NULL DEFAULT 'C',
  source_platform TEXT DEFAULT '',
  stage TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('passed','rejected','error')),
  reason TEXT DEFAULT '',
  inbox_id INTEGER DEFAULT NULL,
  matched_pose_id TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pipeline_logs_created ON pipeline_logs(created_at);
`;

let db;

function ensureColumn(database, table, colName, colDef) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === colName)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${colDef}`);
  }
}

function runMigrations(database) {
  // P0-1：pose_images 区分 real / illustration，并存翻转哈希加速去重
  ensureColumn(database, 'pose_images', 'image_kind', `TEXT NOT NULL DEFAULT 'real'`);
  ensureColumn(database, 'pose_images', 'phash_flip', `TEXT DEFAULT ''`);
  database.exec(`UPDATE pose_images SET image_kind = 'illustration' WHERE is_placeholder = 1 AND image_kind = 'real'`);

  // discovery_inbox 增加五关流水线与自动配对字段
  ensureColumn(database, 'discovery_inbox', 'phash_flip', `TEXT DEFAULT ''`);
  ensureColumn(database, 'discovery_inbox', 'pipeline_status', `TEXT NOT NULL DEFAULT 'ready'`);
  ensureColumn(database, 'discovery_inbox', 'quality_json', `TEXT NOT NULL DEFAULT '{}'`);
  ensureColumn(database, 'discovery_inbox', 'matched_pose_id', `TEXT DEFAULT NULL`);
  ensureColumn(database, 'discovery_inbox', 'match_score', `REAL NOT NULL DEFAULT 0`);
  ensureColumn(database, 'discovery_inbox', 'match_tier', `TEXT NOT NULL DEFAULT 'low'`);
  ensureColumn(database, 'discovery_inbox', 'match_reason', `TEXT DEFAULT ''`);
  ensureColumn(database, 'discovery_inbox', 'candidate_matches_json', `TEXT NOT NULL DEFAULT '[]'`);
  ensureColumn(database, 'discovery_inbox', 'reject_reason', `TEXT DEFAULT ''`);
  ensureColumn(database, 'discovery_inbox', 'source_pipe', `TEXT NOT NULL DEFAULT 'C'`);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_inbox_match ON discovery_inbox(review_status, match_tier, match_score DESC)`);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_inbox_matched_pose ON discovery_inbox(matched_pose_id, review_status)`);
}

export function getDb() {
  if (!db) {
    db = new DatabaseSync(config.dbFile);
    db.exec(SCHEMA);
    runMigrations(db);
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
