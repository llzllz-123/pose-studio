import { getDb, parseJson } from '../db.js';
import { loadPipelineConfig } from '../config.js';

const REAL_IMAGE_COND = `i.image_kind = 'real' AND i.is_placeholder = 0`;

const PROP_EN = {
  空手: 'portrait',
  剑: 'sword katana',
  伞: 'umbrella parasol',
  花: 'flower bouquet',
  扇子: 'folding fan',
  书: 'book reading',
  法杖: 'magic staff',
  灯笼: 'lantern',
  帽子: 'hat',
  小道具: 'handheld prop'
};

const POSTURE_EN = {
  站: 'standing pose',
  坐: 'sitting pose',
  倚: 'leaning pose',
  走: 'walking candid',
  回眸: 'looking back over shoulder',
  卧: 'lying pose',
  动态抓拍: 'dynamic motion portrait'
};

const STYLE_EN = {
  古风: 'chinese traditional hanfu',
  现代: 'modern street',
  日系: 'japanese film',
  法式: 'french editorial',
  港风: 'hong kong retro',
  电影感: 'cinematic portrait',
  奇幻: 'fantasy cosplay'
};

/** 供进水管 A（TMDB / Bangumi 作品映射源）按高频道具+风格映射检索词（面向中日韩受众，纯东亚电影/番剧片单） */
const WORK_MAPPING_RULES = [
  { props: ['剑'], styles: ['古风', '奇幻'], movies: ['卧虎藏龙', '英雄', '绣春刀', '影'], anime: ['鬼灭之刃', '犬夜叉', '浪客剑心'] },
  { props: ['伞'], styles: ['古风', '日系', '港风'], movies: ['花样年华', '青蛇', '海街日记'], anime: ['紫罗兰永恒花园', '言叶之庭'] },
  { props: ['法杖'], styles: ['奇幻'], movies: ['妖猫传', '阴阳师'], anime: ['葬送的芙莉莲', '魔卡少女樱'] },
  { props: ['灯笼'], styles: ['古风', '港风'], movies: ['大红灯笼高高挂', '妖猫传', '长安三万里'], anime: ['千与千寻', '药屋少女的呢喃'] },
  { props: ['扇子'], styles: ['古风'], movies: ['霸王别姬', '满城尽带黄金甲'], anime: ['鬼灭之刃', '药屋少女的呢喃'] },
  { props: ['书'], styles: ['日系', '法式', '现代'], movies: ['情书', '花束般的恋爱', '春逝'], anime: ['紫罗兰永恒花园', '冰菓'] },
  { props: ['花'], styles: ['法式', '日系', '现代'], movies: ['海街日记', '花与爱丽丝', '小森林'], anime: ['花名未闻', '四月是你的谎言'] },
  { props: ['空手', '帽子', '小道具'], styles: ['港风', '电影感', '现代'], movies: ['重庆森林', '堕落天使', '分手的决心', '情书'], anime: ['电锯人', '孤独摇滚'] }
];

/**
 * 为缺图动作拼装中英文双语采集关键词：
 * - 常规模式：道具 + 动作名/姿态 + 风格词
 * - 放宽模式（连续 2 轮无候选）：去掉过窄动作名，保留 道具 + 姿态 + 风格词
 */
export function buildKeywordsForPose(pose, { relaxed = false } = {}) {
  const prop = String(pose.prop_name || pose.prop || '空手').trim();
  const posture = String(pose.posture_type || '站').trim();
  const styles = Array.isArray(pose.fit_styles) ? pose.fit_styles : parseJson(pose.fit_styles, []);
  const primaryStyle = styles[0] || '';
  const cleanName = String(pose.name || '')
    .replace(/待补传实拍图|待补真图|待补图|草稿|示意占位/g, ' ')
    .replace(/[·#（）()【】《》]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const zhParts = [];
  if (prop && prop !== '空手') zhParts.push(prop);
  if (!relaxed && cleanName) {
    zhParts.push(cleanName);
  } else if (posture) {
    zhParts.push(`${posture}姿人像`);
  }
  if (posture && !zhParts.join(' ').includes(posture)) zhParts.push(posture);
  if (primaryStyle && !zhParts.join(' ').includes(primaryStyle)) zhParts.push(primaryStyle);
  zhParts.push('拍照姿势');
  const keywords_zh = [...new Set(zhParts.filter(Boolean))].join(' ');

  const enParts = [
    'east asian',
    PROP_EN[prop] || 'portrait',
    POSTURE_EN[posture] || 'pose',
    primaryStyle ? STYLE_EN[primaryStyle] || '' : '',
    'full body or half body portrait'
  ];
  const keywords_en = [...new Set(enParts.filter(Boolean))].join(' ');

  return { keywords_zh, keywords_en };
}

/**
 * 同步缺图任务表：
 * - 所有草稿或无真图（仅有插画/无图）的动作确保拥有任务记录；
 * - 已有高/中分待审候选时状态为「已有候选」，无候选为「待采」；
 * - 一旦具备真图且状态非草稿，任务自动关闭为「已补图」。
 */
export function syncMissingQueueTasks() {
  const db = getDb();

  // 关闭已经补上真图且转为可用的任务
  db.exec(`
    UPDATE missing_queue_tasks
    SET status = '已补图', updated_at = datetime('now','localtime')
    WHERE status <> '已补图'
      AND EXISTS (
        SELECT 1 FROM poses p
        WHERE p.id = missing_queue_tasks.pose_id
          AND p.status = '可用'
          AND EXISTS (SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})
      )
  `);

  const missingRows = db
    .prepare(
      `SELECT p.id, p.name, p.posture_type, p.fit_styles, pr.name AS prop_name,
        (SELECT COUNT(*) FROM discovery_inbox d
         WHERE d.matched_pose_id = p.id AND d.review_status = '待审' AND d.pipeline_status = 'ready') AS candidate_count
       FROM poses p
       JOIN props pr ON pr.id = p.main_prop_id
       WHERE p.status = '草稿'
          OR NOT EXISTS (SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})`
    )
    .all();

  const getTask = db.prepare('SELECT * FROM missing_queue_tasks WHERE pose_id = ?');
  const upsertTask = db.prepare(`
    INSERT INTO missing_queue_tasks (pose_id, keywords_zh, keywords_en, status, updated_at)
    VALUES (?, ?, ?, ?, datetime('now','localtime'))
    ON CONFLICT(pose_id) DO UPDATE SET
      keywords_zh = excluded.keywords_zh,
      keywords_en = excluded.keywords_en,
      status = excluded.status,
      updated_at = datetime('now','localtime')
  `);

  for (const row of missingRows) {
    const existing = getTask.get(row.id);
    const relaxed = Boolean(existing?.relaxed_keywords);
    const { keywords_zh, keywords_en } = buildKeywordsForPose(row, { relaxed });
    const nextStatus = Number(row.candidate_count || 0) > 0 ? '已有候选' : '待采';
    upsertTask.run(row.id, keywords_zh, keywords_en, nextStatus);
  }

  return missingRows.length;
}

/**
 * 获取按优先级排序的缺图清单：
 * 1) 个人评分高 (personal_rating DESC)
 * 2) 所在道具组可用真图动作少 (prop_real_count ASC)
 * 3) 入库时间早 (created_at ASC)
 */
export function listMissingQueue({ includeCompleted = false } = {}) {
  syncMissingQueueTasks();
  const db = getDb();

  const whereSql = includeCompleted
    ? ''
    : `WHERE p.status = '草稿' OR NOT EXISTS (SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND})`;

  const rows = db
    .prepare(
      `SELECT p.id, p.name, p.source_channel, p.work_title, p.character_name,
        p.prop_usage, p.posture_type, p.shot_type, p.fit_styles, p.fit_outfits,
        p.model_directive, p.personal_rating, p.status AS pose_status, p.created_at,
        pr.id AS prop_id, pr.name AS prop_name,
        (SELECT COUNT(*) FROM poses p2
         WHERE p2.main_prop_id = p.main_prop_id AND p2.status = '可用'
           AND EXISTS (SELECT 1 FROM pose_images i WHERE i.pose_id = p2.id AND ${REAL_IMAGE_COND})) AS prop_real_count,
        (SELECT COUNT(*) FROM pose_images i WHERE i.pose_id = p.id AND ${REAL_IMAGE_COND}) AS real_image_count,
        (SELECT json_object('thumb', i.thumb_path, 'large', i.large_path, 'image_kind', i.image_kind, 'placeholder', i.is_placeholder)
         FROM pose_images i WHERE i.pose_id = p.id
         ORDER BY CASE WHEN ${REAL_IMAGE_COND} THEN 0 ELSE 1 END, i.sort_order, i.id LIMIT 1) AS cover_json,
        (SELECT COUNT(*) FROM discovery_inbox d
         WHERE d.matched_pose_id = p.id AND d.review_status = '待审' AND d.pipeline_status = 'ready') AS candidate_count,
        t.keywords_zh, t.keywords_en, t.status AS task_status,
        t.crawl_attempts, t.last_crawled_at, t.cooldown_until, t.relaxed_keywords
       FROM poses p
       JOIN props pr ON pr.id = p.main_prop_id
       LEFT JOIN missing_queue_tasks t ON t.pose_id = p.id
       ${whereSql}
       ORDER BY p.personal_rating DESC, prop_real_count ASC, p.created_at ASC, p.id ASC`
    )
    .all();

  const poseIds = rows.map((r) => r.id);
  const sceneMap = new Map();
  if (poseIds.length) {
    const scRows = db
      .prepare(
        `SELECT ps.pose_id, se.name FROM pose_scenes ps
         JOIN scene_elements se ON se.id = ps.scene_element_id
         WHERE ps.kind = 'fit' AND ps.pose_id IN (${poseIds.map(() => '?').join(',')})`
      )
      .all(...poseIds);
    for (const s of scRows) {
      if (!sceneMap.has(s.pose_id)) sceneMap.set(s.pose_id, []);
      sceneMap.get(s.pose_id).push(s.name);
    }
  }

  const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
  return rows.map((r, idx) => {
    const kws = r.keywords_zh
      ? { keywords_zh: r.keywords_zh, keywords_en: r.keywords_en }
      : buildKeywordsForPose(r, { relaxed: Boolean(r.relaxed_keywords) });
    const inCooldown = Boolean(r.cooldown_until && r.cooldown_until > nowIso);
    return {
      priority_rank: idx + 1,
      pose_id: r.id,
      name: r.name,
      prop_id: r.prop_id,
      prop_name: r.prop_name,
      prop_real_count: Number(r.prop_real_count || 0),
      source_channel: r.source_channel,
      work_title: r.work_title,
      character_name: r.character_name,
      prop_usage: r.prop_usage,
      posture_type: r.posture_type,
      shot_type: r.shot_type,
      fit_styles: parseJson(r.fit_styles, []),
      fit_outfits: parseJson(r.fit_outfits, []),
      fit_scenes: sceneMap.get(r.id) || [],
      model_directive: r.model_directive,
      personal_rating: r.personal_rating,
      pose_status: r.pose_status,
      has_real_image: Number(r.real_image_count || 0) > 0,
      cover: parseJson(r.cover_json, null),
      candidate_count: Number(r.candidate_count || 0),
      task_status: r.task_status || (Number(r.candidate_count || 0) > 0 ? '已有候选' : '待采'),
      keywords_zh: kws.keywords_zh,
      keywords_en: kws.keywords_en,
      crawl_attempts: Number(r.crawl_attempts || 0),
      last_crawled_at: r.last_crawled_at || null,
      cooldown_until: r.cooldown_until || null,
      in_cooldown: inCooldown,
      relaxed_keywords: Boolean(r.relaxed_keywords),
      created_at: r.created_at
    };
  });
}

/** 供后台导出 JSON/CSV 或本地脚本 API 直拉的高优关键词列表 */
export function getExportKeywords({ limit = 20, respectCooldown = true } = {}) {
  const list = listMissingQueue({ includeCompleted: false });
  const maxItems = Math.min(100, Math.max(1, Number(limit || 20)));
  const filtered = respectCooldown ? list.filter((item) => !item.in_cooldown) : list;
  const picked = (filtered.length ? filtered : list).slice(0, maxItems);
  return picked.map((item) => ({
    pose_id: item.pose_id,
    name: item.name,
    prop_name: item.prop_name,
    posture_type: item.posture_type,
    task_status: item.task_status,
    candidate_count: item.candidate_count,
    priority_rank: item.priority_rank,
    keywords_zh: item.keywords_zh,
    keywords_en: item.keywords_en,
    relaxed_keywords: item.relaxed_keywords
  }));
}

export function formatKeywordsCsv(items) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['priority_rank', 'pose_id', 'name', 'prop_name', 'task_status', 'candidate_count', 'keywords_zh', 'keywords_en'].join(',');
  const lines = items.map((it) =>
    [it.priority_rank, it.pose_id, it.name, it.prop_name, it.task_status, it.candidate_count, it.keywords_zh, it.keywords_en]
      .map(esc)
      .join(',')
  );
  return `\uFEFF${header}\n${lines.join('\n')}\n`;
}

/** 本地脚本或云端同步完成某批关键词采集后，记录尝试次数、设置冷却期，必要时放宽关键词 */
export function markKeywordsCrawled(poseIds = []) {
  const ids = (Array.isArray(poseIds) ? poseIds : []).filter(Boolean);
  if (!ids.length) return { updated: 0 };
  const cfg = loadPipelineConfig();
  const cooldownDays = Math.max(1, Number(cfg.cooldownDays || 7));
  const db = getDb();

  let updated = 0;
  for (const poseId of ids) {
    const task = db.prepare('SELECT * FROM missing_queue_tasks WHERE pose_id = ?').get(poseId);
    if (!task) continue;
    const candCount = db
      .prepare(`SELECT COUNT(*) AS n FROM discovery_inbox WHERE matched_pose_id = ? AND review_status = '待审'`)
      .get(poseId).n;
    const nextAttempts = Number(task.crawl_attempts || 0) + 1;
    const shouldRelax = nextAttempts >= 2 && candCount === 0 ? 1 : Number(task.relaxed_keywords || 0);
    db.prepare(
      `UPDATE missing_queue_tasks
       SET crawl_attempts = ?,
           last_crawled_at = datetime('now','localtime'),
           cooldown_until = datetime('now','localtime', ?),
           relaxed_keywords = ?,
           updated_at = datetime('now','localtime')
       WHERE pose_id = ?`
    ).run(nextAttempts, `+${cooldownDays} days`, shouldRelax, poseId);
    updated++;
  }
  syncMissingQueueTasks();
  return { updated, cooldownDays };
}

/** 根据缺图队列高频道具/风格，给进水管 A 生成电影/番剧作品检索词与图库关键词 */
export function buildCloudSyncPlan(limitPerSource = 30) {
  const missing = listMissingQueue({ includeCompleted: false });
  const galleryKeywords = missing.slice(0, 6).map((m) => ({
    pose_id: m.pose_id,
    prop_name: m.prop_name,
    keywords_en: m.keywords_en,
    keywords_zh: m.keywords_zh
  }));

  const movieQueries = new Set();
  const animeQueries = new Set();
  for (const m of missing.slice(0, 12)) {
    if (m.work_title) {
      if (m.source_channel === '番剧') animeQueries.add(m.work_title);
      else if (m.source_channel === '电影') movieQueries.add(m.work_title);
    }
    for (const rule of WORK_MAPPING_RULES) {
      const propHit = rule.props.includes(m.prop_name);
      const styleHit = (m.fit_styles || []).some((s) => rule.styles.includes(s));
      if (propHit || styleHit) {
        for (const mv of rule.movies) movieQueries.add(mv);
        for (const an of rule.anime) animeQueries.add(an);
      }
    }
  }
  if (!movieQueries.size) movieQueries.add('重庆森林');
  if (!animeQueries.size) animeQueries.add('葬送的芙莉莲');

  return {
    missingCount: missing.length,
    limitPerSource,
    galleryKeywords,
    movieQueries: [...movieQueries].slice(0, 4),
    animeQueries: [...animeQueries].slice(0, 4)
  };
}
