import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, loadPipelineConfig } from '../config.js';
import { getDb, tx, parseJson } from '../db.js';
import {
  dHashPair,
  hamming,
  inspectImageQuality,
  makeAiThumbnail,
  processImage,
  removeMedia
} from './imageService.js';
import { inspectAndTagCandidate, rerankPoseCandidates } from './aiGateway.js';
import { listMissingQueue, syncMissingQueueTasks } from './missingQueueService.js';

const MANUAL_PLATFORMS = new Set(['manual_upload', '手机上传', '本地上传', '截图上传']);
const SOCIAL_PLATFORMS = new Set(['小红书', '抖音', 'MediaCrawler本地采集', 'xhs', 'dy']);

export function isSocialPlatform(platform = '') {
  const p = String(platform || '').trim();
  return SOCIAL_PLATFORMS.has(p) || /小红书|抖音|xiaohongshu|douyin/i.test(p);
}

export function logPipelineEvent({
  source_pipe = 'C',
  source_platform = '',
  stage,
  outcome,
  reason = '',
  inbox_id = null,
  matched_pose_id = null
}) {
  try {
    getDb()
      .prepare(
        `INSERT INTO pipeline_logs (source_pipe, source_platform, stage, outcome, reason, inbox_id, matched_pose_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(source_pipe, source_platform, stage, outcome, reason, inbox_id, matched_pose_id);
  } catch {
    // 日志不阻断主流程
  }
}

/**
 * 第一关：感知哈希去重（原图 + 水平翻转图，依次比对拒绝黑名单、已入库图、待审池）
 */
export function findDuplicateHash(phash, phashFlip = '', maxHamming = 5) {
  if (!phash) return null;
  const db = getDb();
  const checkMatch = (rowHash, rowFlip) => {
    if (!rowHash) return false;
    if (hamming(phash, rowHash) <= maxHamming) return true;
    if (phashFlip && hamming(phashFlip, rowHash) <= maxHamming) return true;
    if (rowFlip && hamming(phash, rowFlip) <= maxHamming) return true;
    return false;
  };

  for (const r of db.prepare(`SELECT id, phash, phash_flip, reason FROM rejected_hashes WHERE phash <> ''`).all()) {
    if (checkMatch(r.phash, r.phash_flip)) {
      return { where: 'rejected_hashes', id: r.id, reason: `命中历史拒绝黑名单（${r.reason || '已淘汰'}）` };
    }
  }
  for (const r of db.prepare(`SELECT pose_id, phash, phash_flip FROM pose_images WHERE phash <> ''`).all()) {
    if (checkMatch(r.phash, r.phash_flip)) {
      return { where: 'poses', id: r.pose_id, reason: `与已入库动作 ${r.pose_id} 重复` };
    }
  }
  for (const r of db
    .prepare(`SELECT id, phash, phash_flip FROM discovery_inbox WHERE phash <> '' AND review_status = '待审'`)
    .all()) {
    if (checkMatch(r.phash, r.phash_flip)) {
      return { where: 'inbox', id: r.id, reason: `与待审池条目 #${r.id} 重复` };
    }
  }
  return null;
}

function tokenizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[·#（）()【】《》,，。、!！?？:：/\-_|]+/g, ' ')
    .split(/\s+/)
    .flatMap((seg) => {
      if (!seg) return [];
      // 对中文短语切出 2 字 bigram 提升动作名匹配灵敏度
      if (/^[\u4e00-\u9fa5]{3,}$/.test(seg)) {
        const grams = [seg];
        for (let i = 0; i < seg.length - 1; i++) grams.push(seg.slice(i, i + 2));
        return grams;
      }
      return [seg];
    })
    .filter((w) => w.length >= 2);
}

/**
 * 第五关核心：候选图标签与单个缺图动作的确定性配对打分（0~100）。
 * 硬条件：主道具必须一致；不一致直接返回 0 分。
 */
export function scorePoseMatch(draft, missingPose) {
  const candProp = String(draft.main_prop || '空手').trim();
  const targetProp = String(missingPose.prop_name || missingPose.prop || '空手').trim();
  if (candProp !== targetProp) {
    return { score: 0, reasons: [] };
  }

  let score = 30; // 主道具硬命中基础分
  const reasons = [`主道具一致:${targetProp}`];

  if (draft.posture_type && missingPose.posture_type && draft.posture_type === missingPose.posture_type) {
    score += 22;
    reasons.push(`姿态一致:${draft.posture_type}`);
  }

  if (draft.shot_type && missingPose.shot_type && draft.shot_type === missingPose.shot_type) {
    score += 8;
    reasons.push(`景别一致:${draft.shot_type}`);
  }

  const candScenes = new Set(Array.isArray(draft.fit_scenes) ? draft.fit_scenes : []);
  const targetScenes = Array.isArray(missingPose.fit_scenes) ? missingPose.fit_scenes : [];
  const hitScenes = targetScenes.filter((s) => candScenes.has(s));
  if (hitScenes.length) {
    const scPts = Math.min(20, hitScenes.length * 10);
    score += scPts;
    reasons.push(`场景命中:${hitScenes.slice(0, 2).join('、')}`);
  }

  const candStyles = new Set(Array.isArray(draft.fit_styles) ? draft.fit_styles : []);
  const targetStyles = Array.isArray(missingPose.fit_styles) ? missingPose.fit_styles : [];
  const hitStyles = targetStyles.filter((s) => candStyles.has(s));
  if (hitStyles.length) {
    const stPts = Math.min(10, hitStyles.length * 6);
    score += stPts;
    reasons.push(`风格一致:${hitStyles.slice(0, 2).join('、')}`);
  }

  // 文本/姿态描述重合度（动作名、道具用法、口令）
  const candTokens = new Set(
    tokenizeText(`${draft.name || ''} ${draft.prop_usage || ''} ${draft.pose_description || ''} ${draft.model_directive || ''}`)
  );
  const targetTokens = tokenizeText(
    `${missingPose.name || ''} ${missingPose.prop_usage || ''} ${missingPose.model_directive || ''}`
  );
  const uniqueTargetTokens = [...new Set(targetTokens)];
  const tokenHits = uniqueTargetTokens.filter((t) => candTokens.has(t));
  if (tokenHits.length) {
    const txtPts = Math.min(10, tokenHits.length * 4);
    score += txtPts;
    reasons.push(`动作语义重合:${tokenHits.slice(0, 2).join('/')}`);
  }

  // 中日韩受众策略：东亚面容参考图加权
  const cfg = loadPipelineConfig();
  if (cfg.preferEastAsian && draft.subject_region === 'east_asian') {
    const bonus = Math.max(0, Number(cfg.eastAsianBonus ?? 8));
    if (bonus > 0) {
      score += bonus;
      reasons.push('亚洲面容优先');
    }
  }

  return { score: Math.min(100, Math.round(score)), reasons };
}

/**
 * 两阶段自动配对：
 * 1) 规则粗筛 + 基础打分（道具一致硬条件）；
 * 2) 当同道具候选 >= 2 且已配 Gemini 时调用轻量语义精排；
 * 3) 按配置阈值划为 high / mid / low，并返回 Top-3 供快审台一键改绑。
 */
export async function matchAgainstMissingQueue(draft, missingPoses, cfg = loadPipelineConfig(), { enableRerank = true } = {}) {
  const scored = [];
  for (const pose of missingPoses) {
    const res = scorePoseMatch(draft, pose);
    if (res.score > 0) {
      scored.push({ pose, score: res.score, reasons: res.reasons });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.pose.personal_rating - a.pose.personal_rating);

  if (enableRerank && scored.length >= 2) {
    const reranks = await rerankPoseCandidates({
      poseDescription: draft.pose_description,
      draft,
      candidates: scored.slice(0, 5)
    });
    if (reranks?.length) {
      const bonusMap = new Map(reranks.map((r) => [r.pose_id, r]));
      for (const item of scored) {
        const rr = bonusMap.get(item.pose.pose_id);
        if (rr) {
          const clamped = Math.max(-15, Math.min(20, Number(rr.bonus || 0)));
          item.score = Math.max(0, Math.min(100, Math.round(item.score + clamped)));
          if (rr.reason) item.reasons.push(`AI精排:${rr.reason}`);
        }
      }
      scored.sort((a, b) => b.score - a.score || b.pose.personal_rating - a.pose.personal_rating);
    }
  }

  const top3 = scored.slice(0, 3).map((s) => ({
    pose_id: s.pose.pose_id,
    pose_name: s.pose.name,
    prop_name: s.pose.prop_name,
    score: s.score,
    reasons: s.reasons,
    cover_thumb: s.pose.cover?.thumb || ''
  }));

  const best = top3[0] || null;
  const highTh = Number(cfg.matchHighThreshold ?? 65);
  const midTh = Number(cfg.matchMidThreshold ?? 40);

  let matchTier = 'low';
  let matchedPoseId = null;
  let matchScore = best ? best.score : 0;
  let matchReason = best ? best.reasons.join(' · ') : '未命中缺图队列同道具动作（留作新图素材）';

  if (best && best.score >= highTh) {
    matchTier = 'high';
    matchedPoseId = best.pose_id;
  } else if (best && best.score >= midTh) {
    matchTier = 'mid';
    matchedPoseId = null; // 中分进入待人工指认区，保留 top3 方便一键指认
  }

  return {
    matched_pose_id: matchedPoseId,
    match_score: matchScore,
    match_tier: matchTier,
    match_reason: matchReason,
    candidate_matches: top3
  };
}

/** 限制每个草稿动作最多保留 Top N 高分候选，超限自动把最低分降级到待人工指认区 */
function enforcePoseCandidateCap(poseId, maxCandidates = 5) {
  if (!poseId) return;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM discovery_inbox
       WHERE matched_pose_id = ? AND review_status = '待审' AND match_tier = 'high'
       ORDER BY match_score DESC, id DESC`
    )
    .all(poseId);
  if (rows.length <= maxCandidates) return;
  const overflowIds = rows.slice(maxCandidates).map((r) => r.id);
  for (const oid of overflowIds) {
    db.prepare(`UPDATE discovery_inbox SET matched_pose_id = NULL, match_tier = 'mid' WHERE id = ?`).run(oid);
  }
}

/**
 * 五关全自动处理流水线（优化顺序：去重 → 本地快筛 → Gemini质检打标合一 → sharp双档压制 → 自动配对）
 */
export async function runPipelineForBuffer(imageBuffer, meta = {}) {
  const cfg = loadPipelineConfig();
  const sourcePipe = meta.source_pipe || 'C';
  const sourcePlatform = meta.source_platform || '联网发现';

  logPipelineEvent({ source_pipe: sourcePipe, source_platform: sourcePlatform, stage: 'ingest', outcome: 'passed' });

  // —— 第 1 关：dHash + 水平翻转去重（含拒绝黑名单，零磁盘写入） ——
  let hashes;
  try {
    hashes = await dHashPair(imageBuffer);
  } catch (err) {
    const reason = `图片解码失败: ${err.message}`;
    logPipelineEvent({ source_pipe: sourcePipe, source_platform: sourcePlatform, stage: 'dedup', outcome: 'rejected', reason });
    return { skipped: true, stage: 'dedup', reason };
  }

  const dup = findDuplicateHash(hashes.phash, hashes.phash_flip, cfg.dedupMaxHamming);
  if (dup) {
    logPipelineEvent({
      source_pipe: sourcePipe,
      source_platform: sourcePlatform,
      stage: 'dedup',
      outcome: 'rejected',
      reason: dup.reason
    });
    return { skipped: true, stage: 'dedup', duplicate: dup, reason: dup.reason };
  }

  // —— 第 2 关：本地零成本质量快筛（社媒高赞硬门槛 + 分辨率 / 宽高比 / 模糊度） ——
  const minSocialLikes = Number(cfg.minSocialLikes ?? 1000);
  if (!meta.skipQualityCheck && minSocialLikes > 0 && isSocialPlatform(sourcePlatform)) {
    const likes = Number(meta.metrics?.likes ?? meta.likes ?? 0);
    if (likes < minSocialLikes) {
      const reason = `社媒点赞不足（${sourcePlatform} ${likes} 赞 < 门槛 ${minSocialLikes} 赞）`;
      logPipelineEvent({
        source_pipe: sourcePipe,
        source_platform: sourcePlatform,
        stage: 'quality_local',
        outcome: 'rejected',
        reason
      });
      return { skipped: true, stage: 'quality_local', reason };
    }
  }

  let quality;
  if (!meta.skipQualityCheck) {
    quality = await inspectImageQuality(imageBuffer, cfg);
    if (!quality.ok) {
      logPipelineEvent({
        source_pipe: sourcePipe,
        source_platform: sourcePlatform,
        stage: 'quality_local',
        outcome: 'rejected',
        reason: quality.reason
      });
      return { skipped: true, stage: 'quality_local', quality, reason: quality.reason };
    }
  } else {
    quality = { ok: true, bypassed: true };
  }

  // —— 第 3 关：Gemini 质检 + 字典强约束打标合一（只传 768px 内存缩略图） ——
  const aiThumb = await makeAiThumbnail(imageBuffer, 768);
  const draft = await inspectAndTagCandidate({ imageBuffer: aiThumb, mimeType: 'image/jpeg', meta });

  if (!meta.skipQualityCheck) {
    const minClarity = Number(cfg.minPoseClarityScore ?? 3);
    const minQual = Number(cfg.minQualityScore ?? 2.5);
    if (draft.is_face_only_selfie) {
      const reason = '视觉质检淘汰：仅露脸自拍/看不清半身或全身姿态关系';
      logPipelineEvent({ source_pipe: sourcePipe, source_platform: sourcePlatform, stage: 'quality_ai', outcome: 'rejected', reason });
      return { skipped: true, stage: 'quality_ai', reason, draft };
    }
    if (Number(draft.pose_clarity_score || 0) < minClarity) {
      const reason = `视觉质检淘汰：姿态清晰度不足（${draft.pose_clarity_score} < ${minClarity}）`;
      logPipelineEvent({ source_pipe: sourcePipe, source_platform: sourcePlatform, stage: 'quality_ai', outcome: 'rejected', reason });
      return { skipped: true, stage: 'quality_ai', reason, draft };
    }
    if (Number(draft.quality_score || 0) < minQual) {
      const reason = `视觉质检淘汰：画面综合质量分过低（${draft.quality_score} < ${minQual}）`;
      logPipelineEvent({ source_pipe: sourcePipe, source_platform: sourcePlatform, stage: 'quality_ai', outcome: 'rejected', reason });
      return { skipped: true, stage: 'quality_ai', reason, draft };
    }
  }

  // —— 第 4 关：sharp 双档 WebP 压制落盘（封面 + 同帖其余套图一并过质检压制） ——
  const processed = await processImage(imageBuffer, { sub: 'inbox', prefix: 'ibx' });

  const extraImages = [];
  const seenHashes = [[processed.phash, processed.phash_flip || hashes.phash_flip]];
  const extraInputs = Array.isArray(meta.extraBuffers) ? meta.extraBuffers.slice(0, 11) : [];
  for (let ei = 0; ei < extraInputs.length; ei++) {
    const extBuf = extraInputs[ei]?.buffer || extraInputs[ei];
    if (!Buffer.isBuffer(extBuf)) continue;
    try {
      const eh = await dHashPair(extBuf);
      const dupInSet = seenHashes.some(
        ([h1, h2]) => hamming(eh.phash, h1) <= cfg.dedupMaxHamming || (h2 && hamming(eh.phash, h2) <= cfg.dedupMaxHamming)
      );
      if (dupInSet) continue;
      if (findDuplicateHash(eh.phash, eh.phash_flip, cfg.dedupMaxHamming)) continue;
      if (!meta.skipQualityCheck) {
        const eq = await inspectImageQuality(extBuf, cfg);
        if (!eq.ok) continue;
      }
      const ep = await processImage(extBuf, { sub: 'inbox', prefix: `ibx_s${ei + 2}` });
      seenHashes.push([ep.phash, ep.phash_flip || eh.phash_flip]);
      extraImages.push({
        thumb_path: ep.thumb_path,
        large_path: ep.large_path,
        width: ep.width,
        height: ep.height,
        phash: ep.phash,
        phash_flip: ep.phash_flip || eh.phash_flip,
        raw_image_url: extraInputs[ei]?.raw_image_url || ''
      });
    } catch {
      // 跳过异常附图，不影响整套主图
    }
  }

  // —— 第 5 关：两阶段自动配对缺图队列 ——
  const missingPoses = listMissingQueue({ includeCompleted: false });
  const matchRes = await matchAgainstMissingQueue(draft, missingPoses, cfg, {
    enableRerank: !meta._mockVision
  });

  const db = getDb();
  const ins = db
    .prepare(
      `INSERT INTO discovery_inbox (
        source_channel, raw_image_url, thumb_path, large_path, width, height,
        dimension_type, source_platform, work_title, character_name, source_url, author,
        metrics_json, ai_draft_json, phash, phash_flip, review_status,
        pipeline_status, quality_json, matched_pose_id, match_score, match_tier,
        match_reason, candidate_matches_json, source_pipe, note_content, extra_images_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '待审', 'ready', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      meta.source_channel || '爆款',
      meta.raw_image_url || '',
      processed.thumb_path,
      processed.large_path,
      processed.width,
      processed.height,
      draft.dimension_type || meta.dimension_type || '三次元',
      sourcePlatform,
      meta.work_title || '',
      meta.character_name || '',
      meta.source_url || meta.raw_image_url || '',
      meta.author || '',
      JSON.stringify(meta.metrics || { likes: 0, collects: 0 }),
      JSON.stringify(draft),
      processed.phash,
      processed.phash_flip || hashes.phash_flip,
      JSON.stringify({
        ...quality,
        pose_clarity_score: draft.pose_clarity_score,
        quality_score: draft.quality_score,
        dropped_scene_terms: draft.dropped_scene_terms || []
      }),
      matchRes.matched_pose_id,
      matchRes.match_score,
      matchRes.match_tier,
      matchRes.match_reason,
      JSON.stringify(matchRes.candidate_matches || []),
      sourcePipe,
      String(meta.note_content || '').trim(),
      JSON.stringify(extraImages)
    );

  const inboxId = Number(ins.lastInsertRowid);
  if (matchRes.matched_pose_id) {
    enforcePoseCandidateCap(matchRes.matched_pose_id, cfg.maxCandidatesPerPose);
  }
  syncMissingQueueTasks();

  logPipelineEvent({
    source_pipe: sourcePipe,
    source_platform: sourcePlatform,
    stage: 'matched',
    outcome: 'passed',
    reason: `${matchRes.match_tier}:${matchRes.match_score}:set=${1 + extraImages.length}`,
    inbox_id: inboxId,
    matched_pose_id: matchRes.matched_pose_id
  });

  return {
    skipped: false,
    id: inboxId,
    imageCount: 1 + extraImages.length,
    draft,
    quality,
    match: matchRes
  };
}

// —— 轻量异步任务队列（供批量推送秒返 202，后台低并发限流消费） ——
const queueDir = path.join(config.mediaDir, '_queue');
const pendingJobs = [];
let activeWorkers = 0;

function runNextJob() {
  const cfg = loadPipelineConfig();
  const maxConc = Math.max(1, Number(cfg.workerConcurrency || 2));
  while (activeWorkers < maxConc && pendingJobs.length > 0) {
    const job = pendingJobs.shift();
    activeWorkers++;
    (async () => {
      try {
        const buf = fs.readFileSync(job.tmpPath);
        await runPipelineForBuffer(buf, job.meta);
      } catch (err) {
        logPipelineEvent({
          source_pipe: job.meta?.source_pipe || 'B',
          source_platform: job.meta?.source_platform || '',
          stage: 'worker',
          outcome: 'error',
          reason: err.message
        });
      } finally {
        fs.rmSync(job.tmpPath, { force: true });
        activeWorkers--;
        runNextJob();
      }
    })();
  }
}

export function enqueueBuffersForPipeline(items = []) {
  fs.mkdirSync(queueDir, { recursive: true });
  const batchId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  let queued = 0;
  for (const it of items) {
    if (!it?.buffer) continue;
    const tmpPath = path.join(queueDir, `${batchId}_${queued}.bin`);
    fs.writeFileSync(tmpPath, it.buffer);
    pendingJobs.push({ tmpPath, meta: it.meta || {} });
    queued++;
  }
  runNextJob();
  return { batchId, queued, pendingTotal: pendingJobs.length, activeWorkers };
}

export function getWorkerQueueStatus() {
  return { pending: pendingJobs.length, activeWorkers };
}

/** 校验待审条目是否满足“来源元数据齐全”才能点「换上」的规则 */
export function validateSourceMetadata(item) {
  const platform = String(item.source_platform || '').trim();
  const url = String(item.source_url || '').trim();
  if (!platform) {
    return { ok: false, reason: '缺失来源平台信息，禁止直接换上' };
  }
  if (MANUAL_PLATFORMS.has(platform)) {
    return { ok: true, reason: '' };
  }
  if (!url) {
    return { ok: false, reason: '外部采集图片缺失原帖链接，禁止直接换上' };
  }
  return { ok: true, reason: '' };
}

/**
 * 快审台「✅ 换上这张」：将候选真图设为目标动作封面真图，旧插画降级备份，动作转「可用」，关闭缺图任务。
 */
export function applyInboxToPose(inboxId, targetPoseId, overrides = {}) {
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

    const poseId = targetPoseId || item.matched_pose_id;
    if (!poseId) throw new Error('请指定要替换真图的目标动作');
    const pose = db.prepare('SELECT * FROM poses WHERE id = ?').get(poseId);
    if (!pose) throw new Error(`目标动作 ${poseId} 不存在`);

    const draft = { ...parseJson(item.ai_draft_json, {}), ...overrides };
    const metrics = parseJson(item.metrics_json, {});

    // 将旧插画/占位图降为备份（不再作为首图展示）
    db.prepare(
      `UPDATE pose_images SET sort_order = 999
       WHERE pose_id = ? AND (image_kind = 'illustration' OR is_placeholder = 1)`
    ).run(poseId);

    const extraImages = parseJson(item.extra_images_json, []);
    const shiftBy = 1 + (Array.isArray(extraImages) ? extraImages.length : 0);

    // 若动作已有其他真图，将旧真图顺序后移，新套图排首位
    db.prepare(
      `UPDATE pose_images SET sort_order = sort_order + ?
       WHERE pose_id = ? AND image_kind = 'real' AND is_placeholder = 0`
    ).run(shiftBy, poseId);

    const insertImg = db.prepare(
      `INSERT INTO pose_images (
        pose_id, thumb_path, large_path, width, height, image_type, image_kind, dimension_type,
        source_platform, source_url, author, likes, collects, collected_at,
        is_self_use_only, is_placeholder, phash, phash_flip, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, 'real', ?, ?, ?, ?, ?, ?, date('now','localtime'), 1, 0, ?, ?, ?)`
    );

    insertImg.run(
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

    // 同帖套图全部写入该动作多图轮播
    for (let idx = 0; idx < extraImages.length; idx++) {
      const ex = extraImages[idx];
      if (!ex?.thumb_path) continue;
      insertImg.run(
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

    // 动作立即转为「可用」
    db.prepare(`UPDATE poses SET status = '可用', updated_at = datetime('now','localtime') WHERE id = ?`).run(poseId);

    // 关闭该动作缺图任务
    db.prepare(
      `INSERT INTO missing_queue_tasks (pose_id, status, updated_at)
       VALUES (?, '已补图', datetime('now','localtime'))
       ON CONFLICT(pose_id) DO UPDATE SET status = '已补图', updated_at = datetime('now','localtime')`
    ).run(poseId);

    // 标记当前待审项已采纳
    db.prepare(`UPDATE discovery_inbox SET review_status = '已采纳', accepted_pose_id = ?, matched_pose_id = ? WHERE id = ?`).run(
      poseId,
      poseId,
      inboxId
    );

    // 同一动作下其余待审候选自动退回待指认区（不再置顶干扰）
    db.prepare(
      `UPDATE discovery_inbox SET matched_pose_id = NULL, match_tier = 'mid'
       WHERE matched_pose_id = ? AND id <> ? AND review_status = '待审'`
    ).run(poseId, inboxId);

    logPipelineEvent({
      source_pipe: item.source_pipe || 'C',
      source_platform: item.source_platform || '',
      stage: 'approved_swap',
      outcome: 'passed',
      inbox_id: inboxId,
      matched_pose_id: poseId
    });

    return { pose_id: poseId, swapped: true };
  });
}

/** 快审台「🔀 配错了」：退回待人工指认区 */
export function unassignInboxMatch(inboxId) {
  const db = getDb();
  const item = db.prepare('SELECT * FROM discovery_inbox WHERE id = ?').get(inboxId);
  if (!item) throw new Error('待审条目不存在');
  db.prepare(`UPDATE discovery_inbox SET matched_pose_id = NULL, match_tier = 'mid' WHERE id = ?`).run(inboxId);
  syncMissingQueueTasks();
  return { ok: true, id: inboxId };
}

/** 快审台「🗑 不要」：删图释放磁盘 + 写入拒绝哈希黑名单，下次绝不复抓 */
export function rejectInboxItem(inboxId, reason = '快审淘汰') {
  const db = getDb();
  const item = db.prepare('SELECT * FROM discovery_inbox WHERE id = ?').get(inboxId);
  if (!item) return { ok: false };

  const extraImages = parseJson(item.extra_images_json, []);
  if (item.phash) {
    db.prepare(
      `INSERT INTO rejected_hashes (phash, phash_flip, reason, source_platform, source_url)
       VALUES (?, ?, ?, ?, ?)`
    ).run(item.phash, item.phash_flip || '', reason, item.source_platform || '', item.source_url || '');
  }
  for (const ex of extraImages) {
    if (ex?.phash) {
      db.prepare(
        `INSERT INTO rejected_hashes (phash, phash_flip, reason, source_platform, source_url)
         VALUES (?, ?, ?, ?, ?)`
      ).run(ex.phash, ex.phash_flip || '', reason, item.source_platform || '', item.source_url || '');
    }
  }

  if (item.review_status !== '已采纳') {
    removeMedia(item.thumb_path);
    removeMedia(item.large_path);
    for (const ex of extraImages) {
      removeMedia(ex?.thumb_path);
      removeMedia(ex?.large_path);
    }
  }
  db.prepare(
    `UPDATE discovery_inbox SET review_status = '已忽略', matched_pose_id = NULL, thumb_path = '', large_path = '', extra_images_json = '[]', reject_reason = ? WHERE id = ?`
  ).run(reason, inboxId);

  logPipelineEvent({
    source_pipe: item.source_pipe || 'C',
    source_platform: item.source_platform || '',
    stage: 'review_reject',
    outcome: 'rejected',
    reason,
    inbox_id: inboxId
  });
  syncMissingQueueTasks();
  return { ok: true, recordedHash: Boolean(item.phash) };
}

/** 获取快审台列表（高分自动配对优先置顶 + 附带目标草稿动作当前插画与来源校验状态） */
export function listFastReviewInbox({ status = '待审', tier = '' } = {}) {
  const db = getDb();
  const where = ['d.review_status = ?'];
  const args = [status];
  if (tier) {
    where.push('d.match_tier = ?');
    args.push(tier);
  }
  const rows = db
    .prepare(
      `SELECT d.*,
        p.name AS matched_pose_name, p.posture_type AS matched_posture_type, p.shot_type AS matched_shot_type,
        p.status AS matched_pose_status, pr.name AS matched_prop_name,
        (SELECT json_object('thumb', i.thumb_path, 'large', i.large_path, 'image_kind', i.image_kind, 'placeholder', i.is_placeholder)
         FROM pose_images i WHERE i.pose_id = p.id
         ORDER BY CASE WHEN i.image_kind = 'illustration' OR i.is_placeholder = 1 THEN 0 ELSE 1 END, i.sort_order, i.id LIMIT 1) AS matched_pose_cover_json
       FROM discovery_inbox d
       LEFT JOIN poses p ON p.id = d.matched_pose_id
       LEFT JOIN props pr ON pr.id = p.main_prop_id
       WHERE ${where.join(' AND ')}
       ORDER BY
         CASE d.match_tier WHEN 'high' THEN 0 WHEN 'mid' THEN 1 ELSE 2 END,
         d.match_score DESC,
         d.id DESC
       LIMIT 300`
    )
    .all(...args);

  return rows.map((r) => {
    const metaCheck = validateSourceMetadata(r);
    const extraImages = parseJson(r.extra_images_json, []);
    const allImages = [
      ...(r.thumb_path || r.large_path
        ? [{ thumb_path: r.thumb_path, large_path: r.large_path || r.thumb_path, width: r.width, height: r.height }]
        : []),
      ...(Array.isArray(extraImages) ? extraImages : [])
    ];
    return {
      ...r,
      metrics: parseJson(r.metrics_json, {}),
      draft: parseJson(r.ai_draft_json, {}),
      quality: parseJson(r.quality_json, {}),
      candidate_matches: parseJson(r.candidate_matches_json, []),
      matched_pose_cover: parseJson(r.matched_pose_cover_json, null),
      extra_images: extraImages,
      all_images: allImages,
      image_count: allImages.length,
      note_content: r.note_content || '',
      source_valid: metaCheck.ok,
      source_invalid_reason: metaCheck.reason
    };
  });
}

/** 流水线近 N 天漏斗统计（供后台调优阈值） */
export function getPipelineFunnelStats(days = 7) {
  const db = getDb();
  const since = `-${Math.max(1, Number(days || 7))} days`;
  const byStage = db
    .prepare(
      `SELECT stage, outcome, COUNT(*) AS n
       FROM pipeline_logs
       WHERE created_at >= datetime('now','localtime', ?)
       GROUP BY stage, outcome`
    )
    .all(since);

  const topRejectReasons = db
    .prepare(
      `SELECT stage, reason, COUNT(*) AS n
       FROM pipeline_logs
       WHERE created_at >= datetime('now','localtime', ?) AND outcome = 'rejected' AND reason <> ''
       GROUP BY stage, reason
       ORDER BY n DESC
       LIMIT 10`
    )
    .all(since);

  const countOf = (stage, outcome) =>
    byStage.find((r) => r.stage === stage && r.outcome === outcome)?.n || 0;

  return {
    days: Number(days || 7),
    ingested: countOf('ingest', 'passed'),
    dedupRejected: countOf('dedup', 'rejected'),
    localQualityRejected: countOf('quality_local', 'rejected'),
    aiQualityRejected: countOf('quality_ai', 'rejected'),
    matchedPassed: countOf('matched', 'passed'),
    approvedSwap: countOf('approved_swap', 'passed'),
    reviewRejected: countOf('review_reject', 'rejected'),
    rejectedHashCount: db.prepare('SELECT COUNT(*) AS n FROM rejected_hashes').get().n,
    workerQueue: getWorkerQueueStatus(),
    topRejectReasons
  };
}
