import express from 'express';
import multer from 'multer';
import { config, loadWeights, saveWeights, saveGeminiEnv, loadPipelineConfig, savePipelineConfig } from '../config.js';
import { isAdminAuthRequired, isWeakAdminPassword, timingSafeEqualStr } from '../security.js';
import { getDb, tx } from '../db.js';
import { listPoses, getPoseDetail } from '../services/poseRepo.js';
import { processImage, removeMedia } from '../services/imageService.js';
import { exportWorkbookBuffer, importWorkbookBuffer, exportFullJson } from '../services/excelService.js';
import { ingestBufferToInbox, runCloudSyncForMissingQueue } from '../services/discoveryService.js';
import { getSchedulerStatus } from '../services/schedulerService.js';
import {
  listMissingQueue,
  getExportKeywords,
  formatKeywordsCsv,
  markKeywordsCrawled
} from '../services/missingQueueService.js';
import {
  enqueueBuffersForPipeline,
  getPipelineFunnelStats
} from '../services/pipelineService.js';
import {
  listAdminWikiQueue,
  reviewPoseRevision,
  reviewPoseCorrection
} from '../services/wikiService.js';

export const adminRouter = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });

/** 单用户后台口令校验（P0-2）：公网模式强制校验；本地 127.0.0.1 仅在配置非默认强口令时校验 */
adminRouter.use((req, res, next) => {
  const cfg = req.app?.locals?.config || config;
  if (!isAdminAuthRequired(cfg)) return next();
  if (isWeakAdminPassword(cfg.adminPassword)) {
    return res.status(401).json({ error: '公网模式下未配置安全的 ADMIN_PASSWORD，后台接口已锁定' });
  }
  const given = String(req.headers['x-admin-password'] || req.query.admin_key || '');
  if (!given || !timingSafeEqualStr(given, cfg.adminPassword)) {
    return res.status(401).json({ error: '需要输入正确的后台管理口令（ADMIN_PASSWORD）' });
  }
  next();
});

adminRouter.get('/poses', (req, res) => {
  res.json(listPoses({ ...req.query, includeAll: true, size: req.query.size || 100 }));
});

// —— 多用户 Wiki 众包共建与纠错审核队列（受 ADMIN_PASSWORD 保护） ——
adminRouter.get('/wiki/queue', (req, res) => {
  res.json(listAdminWikiQueue({ status: req.query.status || 'pending' }));
});

adminRouter.post('/wiki/revisions/:id/review', (req, res) => {
  try {
    const out = reviewPoseRevision(req.params.id, req.body || {});
    res.json({ ...out, pose: out.status === '已采纳' ? getPoseDetail(out.pose_id) : undefined });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

adminRouter.post('/wiki/corrections/:id/review', (req, res) => {
  try {
    const out = reviewPoseCorrection(req.params.id, req.body || {});
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

adminRouter.post('/poses', (req, res) => {
  const b = req.body || {};
  const db = getDb();
  const maxRow = db.prepare(`SELECT id FROM poses WHERE id GLOB 'P[0-9]*' ORDER BY CAST(SUBSTR(id, 2) AS INTEGER) DESC LIMIT 1`).get();
  const nextNum = maxRow ? Number(maxRow.id.slice(1)) + 1 : 1;
  const id = b.id || `P${String(nextNum).padStart(3, '0')}`;

  const propRow = b.main_prop_id
    ? db.prepare('SELECT id FROM props WHERE id = ?').get(Number(b.main_prop_id))
    : db.prepare('SELECT id FROM props WHERE name = ?').get(b.prop || '空手');
  if (!propRow) return res.status(400).json({ error: '无效的主道具，请先从道具字典选择' });

  // 无参考图时强制为草稿（说明书 5.1 硬性要求）
  const status = '草稿';

  tx((d) => {
    d.prepare(
      `INSERT INTO poses (
        id, name, source_channel, work_title, character_name, main_prop_id,
        prop_usage, prop_position, posture_type, body_angle, eye_direction,
        hand_detail, leg_detail, model_directive, adaptation_note,
        camera_setup, focal_length, shot_type, fit_styles, fit_outfits,
        allow_contrast, variant_tip, variant_pose_id, difficulty, motion_type, personal_rating, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      b.name || '未命名动作',
      b.source_channel || '原创',
      b.work_title || '',
      b.character_name || '',
      propRow.id,
      b.prop_usage || '',
      b.prop_position || '',
      b.posture_type || '站',
      b.body_angle || '',
      b.eye_direction || '',
      b.hand_detail || '',
      b.leg_detail || '',
      b.model_directive || '',
      b.adaptation_note || '',
      b.camera_setup || '',
      b.focal_length || '50mm',
      b.shot_type || '半身',
      JSON.stringify(b.fit_styles || []),
      JSON.stringify(b.fit_outfits || []),
      b.allow_contrast ? 1 : 0,
      b.variant_tip || '同机位微调眼神或手部动作拍备选一张',
      b.variant_pose_id || null,
      Number(b.difficulty || 1),
      b.motion_type || '静态摆拍',
      Number(b.personal_rating || 4),
      status
    );
    syncPoseScenes(d, id, b.fit_scenes, b.unfit_scenes);
  });

  res.json(getPoseDetail(id));
});

adminRouter.put('/poses/:id', (req, res) => {
  const id = req.params.id;
  const b = req.body || {};
  const db = getDb();
  const cur = db.prepare('SELECT * FROM poses WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: '动作不存在' });

  let propId = cur.main_prop_id;
  if (b.main_prop_id) propId = Number(b.main_prop_id);
  else if (b.prop) {
    const pr = db.prepare('SELECT id FROM props WHERE name = ?').get(b.prop);
    if (pr) propId = pr.id;
  }

  const realImgCount = db
    .prepare(`SELECT COUNT(*) AS n FROM pose_images WHERE pose_id = ? AND image_kind = 'real' AND is_placeholder = 0`)
    .get(id).n;
  let nextStatus = b.status ?? cur.status;
  if (nextStatus === '可用' && realImgCount === 0) {
    return res.status(400).json({ error: '该动作尚未上传真实参考图（仅有插画或无图），按规范只能保持「草稿」状态' });
  }

  tx((d) => {
    d.prepare(
      `UPDATE poses SET
        name = ?, source_channel = ?, work_title = ?, character_name = ?, main_prop_id = ?,
        prop_usage = ?, prop_position = ?, posture_type = ?, body_angle = ?, eye_direction = ?,
        hand_detail = ?, leg_detail = ?, model_directive = ?, adaptation_note = ?,
        camera_setup = ?, focal_length = ?, shot_type = ?, fit_styles = ?, fit_outfits = ?,
        allow_contrast = ?, variant_tip = ?, variant_pose_id = ?, difficulty = ?,
        motion_type = ?, personal_rating = ?, status = ?, updated_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(
      b.name ?? cur.name,
      b.source_channel ?? cur.source_channel,
      b.work_title ?? cur.work_title,
      b.character_name ?? cur.character_name,
      propId,
      b.prop_usage ?? cur.prop_usage,
      b.prop_position ?? cur.prop_position,
      b.posture_type ?? cur.posture_type,
      b.body_angle ?? cur.body_angle,
      b.eye_direction ?? cur.eye_direction,
      b.hand_detail ?? cur.hand_detail,
      b.leg_detail ?? cur.leg_detail,
      b.model_directive ?? cur.model_directive,
      b.adaptation_note ?? cur.adaptation_note,
      b.camera_setup ?? cur.camera_setup,
      b.focal_length ?? cur.focal_length,
      b.shot_type ?? cur.shot_type,
      b.fit_styles ? JSON.stringify(b.fit_styles) : cur.fit_styles,
      b.fit_outfits ? JSON.stringify(b.fit_outfits) : cur.fit_outfits,
      b.allow_contrast !== undefined ? (b.allow_contrast ? 1 : 0) : cur.allow_contrast,
      b.variant_tip ?? cur.variant_tip,
      b.variant_pose_id !== undefined ? b.variant_pose_id || null : cur.variant_pose_id,
      Number(b.difficulty ?? cur.difficulty),
      b.motion_type ?? cur.motion_type,
      Number(b.personal_rating ?? cur.personal_rating),
      nextStatus,
      id
    );
    if (b.fit_scenes || b.unfit_scenes) {
      syncPoseScenes(d, id, b.fit_scenes || [], b.unfit_scenes || []);
    }
  });

  res.json(getPoseDetail(id));
});

function syncPoseScenes(db, poseId, fitScenes = [], unfitScenes = []) {
  db.prepare('DELETE FROM pose_scenes WHERE pose_id = ?').run(poseId);
  const sceneMap = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((s) => [s.name, s.id]));
  for (const name of Array.isArray(fitScenes) ? fitScenes : []) {
    const sid = sceneMap.get(name);
    if (sid) db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(poseId, sid);
  }
  for (const name of Array.isArray(unfitScenes) ? unfitScenes : []) {
    const sid = sceneMap.get(name);
    if (sid) db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'unfit')`).run(poseId, sid);
  }
}

adminRouter.delete('/poses/:id', (req, res) => {
  const db = getDb();
  const imgs = db.prepare('SELECT thumb_path, large_path FROM pose_images WHERE pose_id = ?').all(req.params.id);
  db.prepare('DELETE FROM poses WHERE id = ?').run(req.params.id);
  for (const im of imgs) {
    removeMedia(im.thumb_path);
    removeMedia(im.large_path);
  }
  res.json({ ok: true });
});

/** 为指定动作上传/追加参考图（支持 image_kind=real|illustration），传真图时插画降级备份并自动转为「可用」 */
adminRouter.post('/poses/:id/images', upload.single('image'), async (req, res) => {
  const poseId = req.params.id;
  if (!req.file?.buffer) return res.status(400).json({ error: '请选择要上传的图片文件' });
  const db = getDb();
  const pose = db.prepare('SELECT * FROM poses WHERE id = ?').get(poseId);
  if (!pose) return res.status(404).json({ error: '动作不存在' });

  const processed = await processImage(req.file.buffer, { sub: 'poses', prefix: poseId.toLowerCase() });
  const imageKind = req.body?.image_kind === 'illustration' ? 'illustration' : 'real';
  const isPlaceholder = imageKind === 'illustration' ? 1 : 0;

  if (imageKind === 'real') {
    const replacePlaceholders = req.body?.replace_placeholder === 'true';
    if (replacePlaceholders) {
      const oldPh = db
        .prepare(`SELECT id, thumb_path, large_path FROM pose_images WHERE pose_id = ? AND (is_placeholder = 1 OR image_kind = 'illustration')`)
        .all(poseId);
      for (const old of oldPh) {
        removeMedia(old.thumb_path);
        removeMedia(old.large_path);
        db.prepare('DELETE FROM pose_images WHERE id = ?').run(old.id);
      }
    } else {
      // 默认把旧插画降为占位备份（不再作为首图展示）
      db.prepare(`UPDATE pose_images SET sort_order = 999 WHERE pose_id = ? AND (is_placeholder = 1 OR image_kind = 'illustration')`).run(poseId);
    }
  }

  const imageType = req.body?.image_type || (imageKind === 'illustration' ? '示意插画' : '原参考图');
  const isSelfUse = imageType === '自有复刻实拍图' ? 0 : req.body?.is_self_use_only === 'false' ? 0 : 1;

  db.prepare(
    `INSERT INTO pose_images (
      pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type,
      source_platform, source_url, author, likes, collects, collected_at, is_self_use_only, is_placeholder, phash, phash_flip, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now','localtime'), ?, ?, ?, ?, ?)`
  ).run(
    poseId,
    processed.thumb_path,
    processed.large_path,
    processed.width,
    processed.height,
    imageType,
    imageKind,
    req.body?.dimension_type === '二次元' ? '二次元' : '三次元',
    req.body?.source_platform || '本地上传',
    req.body?.source_url || '',
    req.body?.author || '',
    Number(req.body?.likes || 0),
    Number(req.body?.collects || 0),
    isSelfUse,
    isPlaceholder,
    processed.phash,
    processed.phash_flip || '',
    imageKind === 'real' ? 0 : 999
  );

  if (imageKind === 'real' && pose.status === '草稿') {
    db.prepare(`UPDATE poses SET status = '可用', updated_at = datetime('now','localtime') WHERE id = ?`).run(poseId);
    db.prepare(`UPDATE missing_queue_tasks SET status = '已补图', updated_at = datetime('now','localtime') WHERE pose_id = ?`).run(poseId);
  }

  res.json(getPoseDetail(poseId));
});

// —— 道具字典 & 场景元素字典 CRUD ——
adminRouter.post('/props', (req, res) => {
  const { name, category = '手持', common_usages = [], carry_difficulty = 1, note = '' } = req.body || {};
  if (!name) return res.status(400).json({ error: '请填写道具名' });
  const ins = getDb()
    .prepare('INSERT INTO props (name, category, common_usages, carry_difficulty, note) VALUES (?, ?, ?, ?, ?)')
    .run(String(name).trim(), category, JSON.stringify(common_usages), Number(carry_difficulty), note);
  res.json({ id: Number(ins.lastInsertRowid), name });
});

adminRouter.put('/props/:id', (req, res) => {
  const { name, category = '手持', common_usages = [], carry_difficulty = 1, note = '' } = req.body || {};
  getDb()
    .prepare('UPDATE props SET name = ?, category = ?, common_usages = ?, carry_difficulty = ?, note = ? WHERE id = ?')
    .run(String(name).trim(), category, JSON.stringify(common_usages), Number(carry_difficulty), note, Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.delete('/props/:id', (req, res) => {
  getDb().prepare('DELETE FROM props WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.post('/scenes', (req, res) => {
  const { name, synonyms = [], standing_tip = '', weight = 1.0 } = req.body || {};
  if (!name) return res.status(400).json({ error: '请填写场景元素名' });
  const ins = getDb()
    .prepare('INSERT INTO scene_elements (name, synonyms, standing_tip, weight) VALUES (?, ?, ?, ?)')
    .run(String(name).trim(), JSON.stringify(synonyms), standing_tip, Number(weight));
  res.json({ id: Number(ins.lastInsertRowid), name });
});

adminRouter.put('/scenes/:id', (req, res) => {
  const { name, synonyms = [], standing_tip = '', weight = 1.0 } = req.body || {};
  getDb()
    .prepare('UPDATE scene_elements SET name = ?, synonyms = ?, standing_tip = ?, weight = ? WHERE id = ?')
    .run(String(name).trim(), JSON.stringify(synonyms), standing_tip, Number(weight), Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.delete('/scenes/:id', (req, res) => {
  getDb().prepare('DELETE FROM scene_elements WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// —— 道具 × 场景契合表管理（修改后立即影响推荐排序！） ——
adminRouter.get('/fit-scores', (_req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT f.prop_id, pr.name AS prop_name, f.scene_element_id, se.name AS scene_name, f.score, f.reason
       FROM fit_scores f
       JOIN props pr ON pr.id = f.prop_id
       JOIN scene_elements se ON se.id = f.scene_element_id
       ORDER BY pr.sort_order, pr.id, se.sort_order, se.id`
    )
    .all();
  res.json(rows);
});

adminRouter.put('/fit-scores', (req, res) => {
  const { prop_id, scene_element_id, score, reason = '' } = req.body || {};
  const sc = Math.min(3, Math.max(-1, Number(score)));
  getDb()
    .prepare(
      `INSERT INTO fit_scores (prop_id, scene_element_id, score, reason)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(prop_id, scene_element_id) DO UPDATE SET score = excluded.score, reason = excluded.reason`
    )
    .run(Number(prop_id), Number(scene_element_id), sc, reason);
  res.json({ ok: true, prop_id: Number(prop_id), scene_element_id: Number(scene_element_id), score: sc });
});

// —— 匹配权重配置读写 ——
adminRouter.get('/weights', (_req, res) => {
  res.json(loadWeights());
});

adminRouter.put('/weights', (req, res) => {
  const next = { ...loadWeights(), ...(req.body || {}) };
  saveWeights(next);
  res.json(next);
});

// —— 在线保存 Gemini API Key 到根目录 .env 并立即热生效（开启现场拍照自动识场景） ——
adminRouter.post('/gemini-config', (req, res) => {
  const { apiKey, baseUrl, model } = req.body || {};
  saveGeminiEnv({ apiKey, baseUrl, model });
  res.json({
    ok: true,
    geminiConfigured: Boolean(config.gemini.apiKey),
    geminiBaseUrl: config.gemini.baseUrl,
    geminiModel: config.gemini.model
  });
});

// —— Excel 四表导入 / 导出 / 模板下载 & JSON 全库导出 ——
adminRouter.get('/export/excel', async (req, res) => {
  const excludeSelfUse = req.query.include_self_use !== '1';
  const buf = await exportWorkbookBuffer({ excludeSelfUse });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(excludeSelfUse ? '动作库导出_已脱敏自用图.xlsx' : '动作库全量备份.xlsx')}`
  );
  res.send(buf);
});

adminRouter.get('/export/json', (req, res) => {
  const excludeSelfUse = req.query.include_self_use !== '1';
  const data = exportFullJson({ excludeSelfUse });
  res.setHeader('Content-Disposition', `attachment; filename="pose-studio-export.json"`);
  res.json(data);
});

adminRouter.post('/import/excel', upload.single('file'), async (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: '请上传 .xlsx 格式的四表 Excel 文件' });
  const generatePlaceholder = req.body?.generate_placeholder === 'true' || req.query.generate_placeholder === '1';
  const stats = await importWorkbookBuffer(req.file.buffer, { generatePlaceholder });
  res.json({ ok: true, stats });
});

// —— 缺图任务队列 & 关键词直拉 / 导出 & 管线漏斗统计 ——
adminRouter.get('/missing-queue', (req, res) => {
  const includeCompleted = req.query.include_completed === '1';
  const items = listMissingQueue({ includeCompleted });
  res.json({
    total: items.length,
    pending: items.filter((x) => x.task_status === '待采').length,
    withCandidates: items.filter((x) => x.task_status === '已有候选').length,
    items
  });
});

adminRouter.get('/missing-queue/keywords', (req, res) => {
  const limit = Number(req.query.limit || 20);
  const respectCooldown = req.query.respect_cooldown !== '0';
  const format = String(req.query.format || 'json').toLowerCase();
  const items = getExportKeywords({ limit, respectCooldown });

  if (format === 'csv') {
    const csv = formatKeywordsCsv(items);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="missing-keywords.csv"');
    return res.send(csv);
  }
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="missing-keywords.json"');
  }
  res.json({ generated_at: new Date().toISOString(), count: items.length, items });
});

adminRouter.post('/missing-queue/crawled', (req, res) => {
  const out = markKeywordsCrawled(req.body?.pose_ids || []);
  res.json({ ok: true, ...out });
});

adminRouter.get('/pipeline/stats', (req, res) => {
  res.json(getPipelineFunnelStats(Number(req.query.days || 7)));
});

adminRouter.get('/pipeline/config', (_req, res) => {
  res.json(loadPipelineConfig());
});

adminRouter.put('/pipeline/config', (req, res) => {
  const next = { ...loadPipelineConfig(), ...(req.body || {}) };
  savePipelineConfig(next);
  res.json(next);
});

adminRouter.get('/pipeline/scheduler', (_req, res) => {
  res.json(getSchedulerStatus());
});

adminRouter.post('/pipeline/run-cloud-sync', async (req, res) => {
  try {
    const out = await runCloudSyncForMissingQueue({
      limitPerSource: req.body?.limitPerSource
    });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// —— 通道 B：本地电脑批量推送到五关流水线（支持 post_group_id / source_url 自动聚合为「整帖套图 + 正文」；支持 ?async=1） ——
adminRouter.post('/sync-inbox', upload.array('images', 50), async (req, res) => {
  const metaList = JSON.parse(req.body?.metadata || '[]');
  const files = req.files || [];
  const asyncMode = req.query.async === '1' || req.body?.async === '1' || req.body?.async === 'true';

  // 将带相同 post_group_id（或标记 group_as_set 且同 source_url）的文件聚合成「一条套图候选」
  const grouped = [];
  const groupIndex = new Map();
  for (let i = 0; i < files.length; i++) {
    const m = {
      source_pipe: 'B',
      source_channel: '爆款',
      source_platform: 'MediaCrawler本地采集',
      ...(metaList[i] || {})
    };
    const gKey = m.post_group_id || (m.group_as_set && m.source_url ? m.source_url : '');
    if (gKey && groupIndex.has(gKey)) {
      const head = grouped[groupIndex.get(gKey)];
      head.meta.extraBuffers.push({ buffer: files[i].buffer, raw_image_url: m.raw_image_url || '' });
    } else {
      const entry = {
        buffer: files[i].buffer,
        meta: { ...m, extraBuffers: [] }
      };
      if (gKey) groupIndex.set(gKey, grouped.length);
      grouped.push(entry);
    }
  }

  if (asyncMode) {
    const queued = enqueueBuffersForPipeline(grouped);
    return res.status(202).json({ ok: true, async: true, total: grouped.length, fileCount: files.length, ...queued });
  }

  const results = [];
  for (const item of grouped) {
    const out = await ingestBufferToInbox(item.buffer, item.meta);
    results.push(out);
  }
  const imported = results.filter((r) => !r.skipped).length;
  const importedImages = results.reduce((acc, r) => acc + (!r.skipped ? Number(r.imageCount || 1) : 0), 0);
  const dedupSkipped = results.filter((r) => r.skipped && r.stage === 'dedup').length;
  const qualitySkipped = results.filter((r) => r.skipped && (r.stage === 'quality_local' || r.stage === 'quality_ai')).length;
  const matchedHigh = results.filter((r) => !r.skipped && r.match?.match_tier === 'high').length;
  res.json({
    ok: true,
    total: grouped.length,
    fileCount: files.length,
    imported,
    importedImages,
    dedupSkipped,
    qualitySkipped,
    matchedHigh,
    results
  });
});
