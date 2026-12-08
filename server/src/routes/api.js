import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { config, loadWeights } from '../config.js';
import { isAdminAuthRequired } from '../security.js';
import { getDb, tx, parseJson } from '../db.js';
import { listPoses, getPoseDetail, getPoseDetailsBatch, loadMatchData, getDictionaries, toCard } from '../services/poseRepo.js';
import {
  refreshPoseGuideWithAI,
  votePoseGuide,
  addPoseAnnotation,
  deletePoseAnnotation,
  getSmartFavoritesSummary
} from '../services/shootGuideService.js';
import {
  getPoseWikiSummary,
  submitPoseRevision,
  submitPoseCorrection,
  getWikiLeaderboard,
  getWikiPendingCount,
  CORRECTION_REASONS,
  ROLE_TAGS
} from '../services/wikiService.js';
import { matchPoses } from '../services/matchEngine.js';
import { saveSceneImage } from '../services/imageService.js';
import { recognizeSceneImage, polishMatchReason } from '../services/aiGateway.js';
import { recordFeedback, getFitAdjustmentSuggestions } from '../services/feedbackService.js';
import {
  ingestBufferToInbox,
  parseShareLinkToInbox,
  syncOnlineInspiration,
  acceptInboxItem,
  ignoreInboxItem
} from '../services/discoveryService.js';
import {
  listFastReviewInbox,
  applyInboxToPose,
  unassignInboxMatch
} from '../services/pipelineService.js';
import { listMissingQueue } from '../services/missingQueueService.js';

export const apiRouter = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

export const CONTROLLED_OPTIONS = {
  channels: ['全部', '爆款', '电影', '获奖', '番剧', '原创'],
  outfits: ['汉服', '旗袍', 'JK/制服', 'Cosplay/幻想', '长裙', '港风', '西装', '日常'],
  styles: ['古风', '现代', '日系', '法式', '港风', '电影感', '奇幻'],
  shots: ['全身', '半身', '特写'],
  postures: ['站', '坐', '倚', '走', '回眸', '卧', '动态抓拍'],
  lights: ['顺光', '逆光', '侧光', '阴天散射光', '夜景灯光'],
  depths: ['开阔', '适中', '狭窄']
};

function calcMediaBytes(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += calcMediaBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

apiRouter.get('/health', (req, res) => {
  const cfg = req.app?.locals?.config || config;
  const db = getDb();
  const poseCount = db
    .prepare(
      `SELECT COUNT(*) AS n FROM poses p
       WHERE p.status = '可用'
         AND EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND i.image_kind = 'real' AND i.is_placeholder = 0)`
    )
    .get().n;
  const draftCount = db.prepare(`SELECT COUNT(*) AS n FROM poses WHERE status = '草稿'`).get().n;
  const illustrationDraftCount = db
    .prepare(
      `SELECT COUNT(*) AS n FROM poses p
       WHERE p.status = '草稿'
         AND NOT EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND i.image_kind = 'real' AND i.is_placeholder = 0)
         AND EXISTS(SELECT 1 FROM pose_images i WHERE i.pose_id = p.id AND (i.image_kind = 'illustration' OR i.is_placeholder = 1))`
    )
    .get().n;
  const inboxPending = db.prepare(`SELECT COUNT(*) AS n FROM discovery_inbox WHERE review_status = '待审'`).get().n;
  const wikiPending = getWikiPendingCount().total;
  const mediaBytes = calcMediaBytes(config.mediaDir);
  res.json({
    ok: true,
    poseCount,
    draftCount,
    illustrationDraftCount,
    inboxPending,
    wikiPending,
    mediaMB: Math.round((mediaBytes / 1024 / 1024) * 100) / 100,
    geminiConfigured: Boolean(cfg.gemini.apiKey),
    geminiBaseUrl: cfg.gemini.baseUrl,
    adminProtected: isAdminAuthRequired(cfg),
    siteProtected: Boolean(cfg.sitePassword)
  });
});

apiRouter.get('/dictionaries', (_req, res) => {
  const dicts = getDictionaries();
  const db = getDb();
  const inboxPending = db.prepare(`SELECT COUNT(*) AS n FROM discovery_inbox WHERE review_status = '待审'`).get().n;
  res.json({ ...dicts, options: CONTROLLED_OPTIONS, inboxPending });
});

apiRouter.get('/props', (_req, res) => {
  res.json(getDictionaries().props);
});

apiRouter.get('/poses', (req, res) => {
  res.json(listPoses(req.query));
});

apiRouter.get('/poses/:id', (req, res) => {
  const detail = getPoseDetail(req.params.id);
  if (!detail) return res.status(404).json({ error: '动作不存在' });
  res.json(detail);
});

// —— 5 维拍摄建议 AI 润色 / 投票 & 实景站位贴纸标注（借鉴可颂 shoot_position） ——
apiRouter.post('/poses/:id/guide/refresh', async (req, res) => {
  const detail = getPoseDetail(req.params.id);
  if (!detail) return res.status(404).json({ error: '动作不存在' });
  try {
    const guide = await refreshPoseGuideWithAI(detail);
    res.json(guide);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/poses/:id/guide/vote', (req, res) => {
  try {
    const out = votePoseGuide(req.params.id, req.body?.dimension, req.body?.vote);
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/poses/:id/annotations', (req, res) => {
  try {
    const ann = addPoseAnnotation(req.params.id, req.body || {});
    res.json(ann);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/poses/:id/annotations/:annId', (req, res) => {
  res.json(deletePoseAnnotation(req.params.id, req.params.annId));
});

// —— 智能收藏夹聚合统计（借鉴可颂 smart_collect：零建文件夹自动按道具/风格/场景/景别分组） ——
apiRouter.get('/favorites/smart-summary', (_req, res) => {
  res.json(getSmartFavoritesSummary());
});

// —— 多用户 Wiki 众包共建 / 三级荣誉墙 / 纠错提报（借鉴可颂 SPCoCreate + error_correction） ——
apiRouter.get('/poses/:id/wiki', (req, res) => {
  const detail = getPoseDetail(req.params.id);
  if (!detail) return res.status(404).json({ error: '动作不存在' });
  res.json({
    ...getPoseWikiSummary(req.params.id, detail),
    correction_reasons: CORRECTION_REASONS,
    role_tags: ROLE_TAGS
  });
});

apiRouter.post('/poses/:id/revisions', (req, res) => {
  try {
    const rev = submitPoseRevision(req.params.id, req.body || {});
    res.json({ ok: true, revision: rev });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/poses/:id/corrections', (req, res) => {
  try {
    const corr = submitPoseCorrection(req.params.id, req.body || {});
    res.json({ ok: true, correction: corr });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.get('/wiki/leaderboard', (_req, res) => {
  res.json(getWikiLeaderboard());
});

// —— 场景识别（上传环境照 → 1280px 压缩落盘 → Gemini 识别 + 受控词表校验） ——
apiRouter.post('/scene/recognize', upload.single('image'), async (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: '请上传或拍摄一张现场环境照片' });
  const saved = await saveSceneImage(req.file.buffer);
  const rec = await recognizeSceneImage(saved.buffer, saved.mime);
  res.json({
    scene_image: saved.path,
    ...rec
  });
});

// —— 确定性三维匹配接口（人物 × 道具 × 环境 + 焦段/地面/换一批避重） ——
apiRouter.post('/match', async (req, res) => {
  const body = req.body || {};
  const baseWeights = loadWeights();
  const weights =
    body.relaxedMinPercent !== undefined && body.relaxedMinPercent !== null
      ? { ...baseWeights, minPercentToShow: Math.max(0, Math.min(80, Number(body.relaxedMinPercent))) }
      : baseWeights;
  const matchData = loadMatchData();

  const propNames = Array.isArray(body.propNames || body.props) ? body.propNames || body.props : [];
  const elements = Array.isArray(body.elements) ? body.elements : [];
  const excludePoseIds = Array.isArray(body.excludePoseIds) ? body.excludePoseIds : [];

  const matched = matchPoses(
    {
      propNames,
      elements,
      people: body.people || {},
      sourcePref: body.sourcePref || 'all',
      light: body.light || '',
      depth: body.depth || '',
      lensMm: Number(body.lensMm || 0),
      preferCarriedProps: Boolean(body.preferCarriedProps),
      avoidGroundPostures: Boolean(body.avoidGroundPostures),
      excludePoseIds
    },
    matchData,
    weights
  );

  // 批量查询卡片完整展示信息（消除 N+1 SQLite 查询）
  const ids = matched.results.map((r) => r.pose.id);
  const detailMap = getPoseDetailsBatch(ids);

  const items = [];
  for (const r of matched.results) {
    let reason = r.reason;
    if (body.polish && items.length < 6) {
      reason = await polishMatchReason({
        propName: r.pose.propName,
        hitScenes: r.hits,
        bestFitScore: null,
        poseName: r.pose.name,
        workTitle: r.pose.work_title,
        fallbackReason: r.reason
      });
    }
    const d = detailMap.get(r.pose.id);
    items.push({
      pose_id: r.pose.id,
      raw_score: r.raw_score,
      match_percent: r.match_percent,
      reason,
      hits: r.hits,
      lens_hit: Boolean(r.lensHit),
      breakdown: r.breakdown,
      variant: r.variant || (d?.variant ? { id: d.variant.id, name: d.variant.name } : null),
      pose: d
    });
  }

  res.json({
    totalCandidates: matched.totalCandidates,
    rhythmSummary: matched.rhythmSummary,
    excluded: matched.excluded,
    weightsUsed: weights,
    items
  });
});

// —— 点赞（每次点击 +1 并持久化）与收藏（收藏 +1 / 取消收藏 -1） ——
apiRouter.post('/poses/:poseId/like', (req, res) => {
  const db = getDb();
  const img = db
    .prepare('SELECT id, likes FROM pose_images WHERE pose_id = ? ORDER BY sort_order, id LIMIT 1')
    .get(req.params.poseId);
  if (!img) return res.status(404).json({ error: '动作或参考图不存在' });
  const nextLikes = Number(img.likes || 0) + 1;
  db.prepare('UPDATE pose_images SET likes = ? WHERE id = ?').run(nextLikes, img.id);
  res.json({ ok: true, pose_id: req.params.poseId, likes: nextLikes });
});

apiRouter.post('/favorites/:poseId', (req, res) => {
  const db = getDb();
  const ins = db.prepare('INSERT OR IGNORE INTO favorites (pose_id) VALUES (?)').run(req.params.poseId);
  const img = db
    .prepare('SELECT id, collects FROM pose_images WHERE pose_id = ? ORDER BY sort_order, id LIMIT 1')
    .get(req.params.poseId);
  let collects = Number(img?.collects || 0);
  if (ins.changes > 0 && img) {
    collects += 1;
    db.prepare('UPDATE pose_images SET collects = ? WHERE id = ?').run(collects, img.id);
  }
  res.json({ ok: true, is_fav: true, collects });
});

apiRouter.delete('/favorites/:poseId', (req, res) => {
  const db = getDb();
  const del = db.prepare('DELETE FROM favorites WHERE pose_id = ?').run(req.params.poseId);
  const img = db
    .prepare('SELECT id, collects FROM pose_images WHERE pose_id = ? ORDER BY sort_order, id LIMIT 1')
    .get(req.params.poseId);
  let collects = Number(img?.collects || 0);
  if (del.changes > 0 && img) {
    collects = Math.max(0, collects - 1);
    db.prepare('UPDATE pose_images SET collects = ? WHERE id = ?').run(collects, img.id);
  }
  res.json({ ok: true, is_fav: false, collects });
});

// —— 我常带的道具组合包 ——
apiRouter.get('/prop-presets', (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM prop_presets ORDER BY id')
    .all()
    .map((r) => ({ ...r, prop_names: parseJson(r.prop_ids, []) }));
  res.json(rows);
});

apiRouter.post('/prop-presets', (req, res) => {
  const { name, prop_names } = req.body || {};
  if (!name || !Array.isArray(prop_names)) return res.status(400).json({ error: '请填写组合名称与道具列表' });
  const ins = getDb()
    .prepare('INSERT INTO prop_presets (name, prop_ids) VALUES (?, ?)')
    .run(String(name).trim(), JSON.stringify(prop_names));
  res.json({ id: Number(ins.lastInsertRowid), name: String(name).trim(), prop_names });
});

apiRouter.delete('/prop-presets/:id', (req, res) => {
  getDb().prepare('DELETE FROM prop_presets WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// —— 本次待拍清单 & 拍摄历史（shoot_sessions + shoot_items） ——
function hydrateSession(sessionRow) {
  if (!sessionRow) return null;
  const db = getDb();
  const rawItems = db
    .prepare('SELECT * FROM shoot_items WHERE session_id = ? ORDER BY sort_order, rowid')
    .all(sessionRow.id);
  const detailMap = getPoseDetailsBatch(rawItems.map((it) => it.pose_id));
  const items = rawItems
    .map((it) => {
      const detail = detailMap.get(it.pose_id);
      if (!detail) return null;
      return {
        pose_id: it.pose_id,
        done: Boolean(it.done),
        rating: it.rating,
        match_percent: it.match_percent,
        sort_order: it.sort_order,
        pose: detail
      };
    })
    .filter(Boolean);
  return {
    id: sessionRow.id,
    title: sessionRow.title,
    status: sessionRow.status,
    scene_image_path: sessionRow.scene_image_path,
    scene: parseJson(sessionRow.scene_json, {}),
    props: parseJson(sessionRow.prop_ids, []),
    people: parseJson(sessionRow.people_json, {}),
    created_at: sessionRow.created_at,
    finished_at: sessionRow.finished_at,
    done_count: items.filter((i) => i.done).length,
    total_count: items.length,
    items
  };
}

function getOrCreateActiveSession() {
  const db = getDb();
  let row = db.prepare(`SELECT * FROM shoot_sessions WHERE status = 'active' ORDER BY id DESC LIMIT 1`).get();
  if (!row) {
    const title = `${new Date().toISOString().slice(0, 10)} 外拍清单`;
    const ins = db.prepare(`INSERT INTO shoot_sessions (title, status) VALUES (?, 'active')`).run(title);
    row = db.prepare('SELECT * FROM shoot_sessions WHERE id = ?').get(Number(ins.lastInsertRowid));
  }
  return row;
}

apiRouter.get('/sessions/active', (_req, res) => {
  res.json(hydrateSession(getOrCreateActiveSession()));
});

apiRouter.get('/sessions/history', (_req, res) => {
  const rows = getDb().prepare(`SELECT * FROM shoot_sessions WHERE status = 'done' ORDER BY id DESC LIMIT 30`).all();
  res.json(rows.map(hydrateSession));
});

/** 加入待拍清单（支持单个加入，或从实景匹配页「一键套用前 N 个姿势」并附带现场环境照快照） */
apiRouter.post('/sessions/active/items', (req, res) => {
  const { pose_ids = [], match_map = {}, scene_image_path, scene, props, people, title } = req.body || {};
  const session = tx((db) => {
    const s = getOrCreateActiveSession();
    if (scene_image_path || scene || props || people || title) {
      db.prepare(
        `UPDATE shoot_sessions SET
          title = COALESCE(?, title),
          scene_image_path = CASE WHEN ? <> '' THEN ? ELSE scene_image_path END,
          scene_json = CASE WHEN ? IS NOT NULL THEN ? ELSE scene_json END,
          prop_ids = CASE WHEN ? IS NOT NULL THEN ? ELSE prop_ids END,
          people_json = CASE WHEN ? IS NOT NULL THEN ? ELSE people_json END
         WHERE id = ?`
      ).run(
        title || null,
        scene_image_path || '',
        scene_image_path || '',
        scene ? 1 : null,
        scene ? JSON.stringify(scene) : null,
        props ? 1 : null,
        props ? JSON.stringify(props) : null,
        people ? 1 : null,
        people ? JSON.stringify(people) : null,
        s.id
      );
    }

    let nextOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM shoot_items WHERE session_id = ?').get(s.id).n;
    for (const pid of pose_ids) {
      const pct = match_map[pid] ?? null;
      db.prepare(
        `INSERT INTO shoot_items (session_id, pose_id, match_percent, sort_order)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id, pose_id) DO UPDATE SET match_percent = COALESCE(excluded.match_percent, shoot_items.match_percent)`
      ).run(s.id, pid, pct, nextOrder++);
      db.prepare('UPDATE poses SET use_count = use_count + 1 WHERE id = ?').run(pid);
    }
    return db.prepare('SELECT * FROM shoot_sessions WHERE id = ?').get(s.id);
  });

  res.json(hydrateSession(session));
});

apiRouter.patch('/sessions/:sessionId/items/:poseId', (req, res) => {
  const { done, rating } = req.body || {};
  const sessionId = Number(req.params.sessionId);
  const poseId = req.params.poseId;
  const db = getDb();

  if (done !== undefined) {
    db.prepare('UPDATE shoot_items SET done = ? WHERE session_id = ? AND pose_id = ?').run(done ? 1 : 0, sessionId, poseId);
  }
  if (rating !== undefined && rating !== null) {
    const sess = db.prepare('SELECT scene_json FROM shoot_sessions WHERE id = ?').get(sessionId);
    const sceneObj = parseJson(sess?.scene_json, {});
    recordFeedback({
      pose_id: poseId,
      session_id: sessionId,
      rating: Number(rating),
      scene_elements: sceneObj.elements || []
    });
  }
  const row = db.prepare('SELECT * FROM shoot_sessions WHERE id = ?').get(sessionId);
  res.json(hydrateSession(row));
});

apiRouter.delete('/sessions/:sessionId/items/:poseId', (req, res) => {
  const sessionId = Number(req.params.sessionId);
  const db = getDb();
  db.prepare('DELETE FROM shoot_items WHERE session_id = ? AND pose_id = ?').run(sessionId, req.params.poseId);
  res.json(hydrateSession(db.prepare('SELECT * FROM shoot_sessions WHERE id = ?').get(sessionId)));
});

apiRouter.post('/sessions/:sessionId/finish', (req, res) => {
  const sessionId = Number(req.params.sessionId);
  const { title } = req.body || {};
  const db = getDb();
  db.prepare(
    `UPDATE shoot_sessions SET status = 'done', title = COALESCE(NULLIF(?, ''), title), finished_at = datetime('now','localtime') WHERE id = ?`
  ).run(title || '', sessionId);
  const archived = hydrateSession(db.prepare('SELECT * FROM shoot_sessions WHERE id = ?').get(sessionId));
  const nextActive = hydrateSession(getOrCreateActiveSession());
  res.json({ archived, active: nextActive });
});

// —— 拍摄反馈与契合分调整提示 ——
apiRouter.post('/feedback', (req, res) => {
  const out = recordFeedback(req.body || {});
  res.json(out);
});

apiRouter.get('/feedback/suggestions', (_req, res) => {
  res.json(getFitAdjustmentSuggestions());
});

// —— 快审台（高分自动配对优先 + 换上真图 / 配错了 / 不要并记哈希 + 随手丢进水） ——
apiRouter.get('/inbox', (req, res) => {
  const status = req.query.status || '待审';
  const tier = req.query.tier || '';
  res.json(listFastReviewInbox({ status, tier }));
});

apiRouter.get('/missing-queue/summary', (_req, res) => {
  const list = listMissingQueue({ includeCompleted: false });
  res.json({
    total: list.length,
    withCandidates: list.filter((x) => x.candidate_count > 0).length,
    items: list.slice(0, 50).map((x) => ({
      pose_id: x.pose_id,
      name: x.name,
      prop_name: x.prop_name,
      posture_type: x.posture_type,
      candidate_count: x.candidate_count,
      task_status: x.task_status,
      cover: x.cover
    }))
  });
});

apiRouter.post('/inbox/parse-link', async (req, res) => {
  try {
    const out = await parseShareLinkToInbox({ ...(req.body || {}), source_pipe: 'C' });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/inbox/sync', async (req, res) => {
  try {
    const out = await syncOnlineInspiration(req.body || {});
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/inbox/upload', upload.single('image'), async (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: '请选择参考图片文件' });
  const out = await ingestBufferToInbox(req.file.buffer, {
    source_pipe: 'C',
    source_channel: req.body?.source_channel || '爆款',
    work_title: req.body?.work_title || '',
    character_name: req.body?.character_name || '',
    source_platform: req.body?.source_platform || 'manual_upload',
    source_url: req.body?.source_url || ''
  });
  res.json(out);
});

apiRouter.post('/inbox/:id/swap', (req, res) => {
  try {
    const out = applyInboxToPose(Number(req.params.id), req.body?.pose_id, req.body || {});
    res.json({ ok: true, ...out, pose: getPoseDetail(out.pose_id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/inbox/:id/unassign', (req, res) => {
  try {
    res.json(unassignInboxMatch(Number(req.params.id)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/inbox/:id/accept', (req, res) => {
  try {
    const out = acceptInboxItem(Number(req.params.id), req.body || {});
    res.json({ ok: true, ...out, pose: getPoseDetail(out.pose_id) || toCard(getDb().prepare('SELECT * FROM poses WHERE id = ?').get(out.pose_id)) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/inbox/:id/ignore', (req, res) => {
  res.json(ignoreInboxItem(Number(req.params.id), req.body?.reason || '快审淘汰'));
});
