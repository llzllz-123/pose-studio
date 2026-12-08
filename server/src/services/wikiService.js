import { getDb, tx, parseJson } from '../db.js';

export const CORRECTION_REASONS = [
  '口令描述不清',
  '机位焦段有误',
  '动作重复',
  '场景/道具不匹配',
  '参考图异常',
  '其他建议'
];

export const ROLE_TAGS = ['摄影师', '模特', '后期师', '灯光/布景', '灵感策展'];

export const WIKI_FIELD_META = {
  model_directive: { label: '给模特念的口令', type: 'text' },
  camera_setup: { label: '摄影师机位与站位', type: 'text' },
  focal_length: { label: '建议焦段', type: 'text' },
  adaptation_note: { label: '真人实拍还原与光影要点', type: 'text' },
  hand_detail: { label: '手部与道具细节', type: 'text' },
  leg_detail: { label: '腿部与重心细节', type: 'text' },
  body_angle: { label: '身体朝向', type: 'text' },
  eye_direction: { label: '眼神方向', type: 'text' },
  variant_tip: { label: '同机位变体微调', type: 'text' },
  fit_scenes: { label: '适配场景元素', type: 'array' }
};

const EDITABLE_TEXT_FIELDS = Object.entries(WIKI_FIELD_META)
  .filter(([, m]) => m.type === 'text')
  .map(([k]) => k);

function cleanNickname(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!name) throw new Error('请填写你的共建昵称（如：阿泽·人像摄影）');
  return name;
}

function cleanRole(raw) {
  const r = String(raw || '').trim();
  return ROLE_TAGS.includes(r) ? r : '摄影师';
}

export function getContributorBadge(points = 0) {
  const p = Number(points || 0);
  if (p >= 80) return { tier: 'chief', title: '🏅 首席共建官', color: 'bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40' };
  if (p >= 25) return { tier: 'key', title: '⭐ 关键共建人', color: 'bg-[#FFF1F0] text-[#C83E37] border-[#E8554D]/35' };
  return { tier: 'member', title: '🌱 灵感贡献者', color: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' };
}

export function ensureContributor(database, nickname, roleTag = '摄影师') {
  const name = cleanNickname(nickname);
  const role = cleanRole(roleTag);
  database
    .prepare(
      `INSERT INTO contributors (nickname, role_tag) VALUES (?, ?)
       ON CONFLICT(nickname) DO UPDATE SET role_tag = COALESCE(NULLIF(excluded.role_tag, ''), contributors.role_tag), updated_at = datetime('now','localtime')`
    )
    .run(name, role);
  return database.prepare('SELECT * FROM contributors WHERE nickname = ?').get(name);
}

export function awardContributor(database, { nickname, roleTag = '摄影师', points = 0, revisions = 0, corrections = 0, annotations = 0 }) {
  if (!nickname || !String(nickname).trim()) return null;
  ensureContributor(database, nickname, roleTag);
  const name = cleanNickname(nickname);
  database
    .prepare(
      `UPDATE contributors SET
         points = points + ?,
         accepted_revisions = accepted_revisions + ?,
         accepted_corrections = accepted_corrections + ?,
         annotations_count = annotations_count + ?,
         updated_at = datetime('now','localtime')
       WHERE nickname = ?`
    )
    .run(points, revisions, corrections, annotations, name);
  return database.prepare('SELECT * FROM contributors WHERE nickname = ?').get(name);
}

/**
 * 借鉴可颂 ShootPositionSelfOptimizingInfo / OptimizingModule：
 * 实时计算当前动作的“现场执行完善度”，列出缺失项引导多用户精准补齐。
 */
export function computePoseCompleteness(detail) {
  const checks = [
    { key: 'model_directive', label: '模特口令', ok: String(detail.model_directive || '').trim().length >= 10 },
    { key: 'camera_setup', label: '摄影师机位', ok: String(detail.camera_setup || '').trim().length >= 4 },
    { key: 'focal_length', label: '建议焦段', ok: String(detail.focal_length || '').trim().length >= 2 },
    { key: 'adaptation_note', label: '实拍光影要点', ok: String(detail.adaptation_note || '').trim().length >= 8 },
    { key: 'hand_detail', label: '手部细节', ok: String(detail.hand_detail || '').trim().length >= 3 },
    { key: 'leg_detail', label: '腿部重心', ok: String(detail.leg_detail || '').trim().length >= 3 },
    { key: 'variant_tip', label: '同机位变体', ok: String(detail.variant_tip || '').trim().length >= 6 },
    { key: 'annotations', label: '实景站位贴纸', ok: Array.isArray(detail.annotations) && detail.annotations.length > 0 }
  ];
  const doneCount = checks.filter((c) => c.ok).length;
  const missing = checks.filter((c) => !c.ok).map((c) => ({ key: c.key, label: c.label }));
  return {
    percent: Math.round((doneCount / checks.length) * 100),
    completed: doneCount,
    total: checks.length,
    missing
  };
}

/**
 * 借鉴可颂 cooperate_user_popup：
 * 返回单动作的完善度诊断 + 三级共建荣誉墙（创建人 / 关键共建人 / 其他共建人）+ 已采纳变更史。
 */
export function getPoseWikiSummary(poseId, detail) {
  const db = getDb();
  const approvedRevs = db
    .prepare(
      `SELECT id, contributor_name, contributor_role, patch_json, summary, points_awarded, created_at, reviewed_at
       FROM pose_revisions WHERE pose_id = ? AND status = '已采纳' ORDER BY reviewed_at DESC, id DESC LIMIT 20`
    )
    .all(poseId)
    .map((r) => ({
      ...r,
      patch: parseJson(r.patch_json, {}),
      fields: Object.keys(parseJson(r.patch_json, {})).map((k) => WIKI_FIELD_META[k]?.label || k)
    }));

  const pendingRevsCount = db
    .prepare(`SELECT COUNT(*) AS n FROM pose_revisions WHERE pose_id = ? AND status = '待审'`)
    .get(poseId).n;
  const pendingCorrCount = db
    .prepare(`SELECT COUNT(*) AS n FROM pose_corrections WHERE pose_id = ? AND status = '待处理'`)
    .get(poseId).n;

  const resolvedCorrs = db
    .prepare(
      `SELECT contributor_name, COUNT(*) AS cnt FROM pose_corrections
       WHERE pose_id = ? AND status = '已修复' GROUP BY contributor_name`
    )
    .all(poseId);

  const annContribs = db
    .prepare(
      `SELECT contributor_name, COUNT(*) AS cnt FROM pose_annotations
       WHERE pose_id = ? AND contributor_name <> '' GROUP BY contributor_name`
    )
    .all(poseId);

  // 聚合单个动作上的每位贡献者积分与贡献次数
  const scoreMap = new Map();
  const touch = (name, role) => {
    if (!scoreMap.has(name)) {
      scoreMap.set(name, { nickname: name, role_tag: role || '摄影师', revisions: 0, corrections: 0, annotations: 0, score: 0 });
    }
    return scoreMap.get(name);
  };

  for (const r of approvedRevs) {
    const rec = touch(r.contributor_name, r.contributor_role);
    rec.revisions += 1;
    rec.score += Number(r.points_awarded || 15);
  }
  for (const c of resolvedCorrs) {
    const rec = touch(c.contributor_name, '摄影师');
    rec.corrections += Number(c.cnt);
    rec.score += Number(c.cnt) * 10;
  }
  for (const a of annContribs) {
    const rec = touch(a.contributor_name, '摄影师');
    rec.annotations += Number(a.cnt);
    rec.score += Number(a.cnt) * 8;
  }

  const creatorName =
    detail?.images?.[0]?.author && detail.images[0].author !== '佚名'
      ? detail.images[0].author
      : detail?.source_channel === '原创'
        ? '动作库主理人'
        : `${detail?.source_channel || '策展'}策展录入`;

  const allContribs = [...scoreMap.values()].sort((a, b) => b.score - a.score);
  const keyContributors = allContribs.filter((c) => c.score >= 20 || c.revisions >= 2);
  const otherContributors = allContribs.filter((c) => !keyContributors.includes(c));

  return {
    completeness: computePoseCompleteness(detail),
    honors: {
      creator: { nickname: creatorName, role_tag: '创建人' },
      key_contributors: keyContributors,
      other_contributors: otherContributors,
      total_contributors: allContribs.length
    },
    revisions: approvedRevs,
    pending_revisions: pendingRevsCount,
    pending_corrections: pendingCorrCount
  };
}

/** 提交 Wiki 众包共建修订提案（进入审核流） */
export function submitPoseRevision(poseId, payload = {}) {
  const db = getDb();
  const pose = db.prepare('SELECT * FROM poses WHERE id = ?').get(poseId);
  if (!pose) throw new Error('动作不存在');

  const contributorName = cleanNickname(payload.contributor_name);
  const contributorRole = cleanRole(payload.contributor_role);
  const rawPatch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {};

  const currentScenes = db
    .prepare(
      `SELECT se.name FROM pose_scenes ps JOIN scene_elements se ON se.id = ps.scene_element_id
       WHERE ps.pose_id = ? AND ps.kind = 'fit' ORDER BY se.sort_order`
    )
    .all(poseId)
    .map((r) => r.name);

  const patch = {};
  const before = {};

  for (const key of EDITABLE_TEXT_FIELDS) {
    if (rawPatch[key] === undefined) continue;
    const nextVal = String(rawPatch[key] || '').trim().slice(0, 400);
    const prevVal = String(pose[key] || '').trim();
    if (nextVal && nextVal !== prevVal) {
      patch[key] = nextVal;
      before[key] = prevVal;
    }
  }

  if (Array.isArray(rawPatch.fit_scenes)) {
    const validSceneNames = new Set(db.prepare('SELECT name FROM scene_elements').all().map((r) => r.name));
    const nextScenes = [...new Set(rawPatch.fit_scenes.map((s) => String(s).trim()).filter((s) => validSceneNames.has(s)))].slice(0, 6);
    if (nextScenes.length > 0 && JSON.stringify(nextScenes) !== JSON.stringify(currentScenes)) {
      patch.fit_scenes = nextScenes;
      before.fit_scenes = currentScenes;
    }
  }

  if (Object.keys(patch).length === 0) {
    throw new Error('请至少修改或补充 1 项与原内容不同的字段后再提交');
  }

  const summary = String(payload.summary || '').trim().slice(0, 140) || `补充 ${Object.keys(patch).map((k) => WIKI_FIELD_META[k]?.label || k).join('、')}`;

  ensureContributor(db, contributorName, contributorRole);
  const ins = db
    .prepare(
      `INSERT INTO pose_revisions (pose_id, contributor_name, contributor_role, patch_json, before_json, summary, status)
       VALUES (?, ?, ?, ?, ?, ?, '待审')`
    )
    .run(poseId, contributorName, contributorRole, JSON.stringify(patch), JSON.stringify(before), summary);

  return db.prepare('SELECT * FROM pose_revisions WHERE id = ?').get(Number(ins.lastInsertRowid));
}

/** 后台审核 Wiki 修订提案：approve 事务合并写回主表并奖励积分；reject 驳回留痕 */
export function reviewPoseRevision(revisionId, { action, review_note = '' } = {}) {
  if (action !== 'approve' && action !== 'reject') {
    throw new Error('审核动作仅支持 approve 或 reject');
  }
  const id = Number(revisionId);
  const note = String(review_note || '').trim().slice(0, 200);

  return tx((db) => {
    const rev = db.prepare('SELECT * FROM pose_revisions WHERE id = ?').get(id);
    if (!rev) throw new Error('修订提案不存在');
    if (rev.status !== '待审') throw new Error(`该提案已处理（当前状态：${rev.status}）`);

    if (action === 'reject') {
      db.prepare(
        `UPDATE pose_revisions SET status = '已驳回', review_note = ?, reviewed_at = datetime('now','localtime') WHERE id = ?`
      ).run(note || '暂未采纳', id);
      return { ok: true, id, status: '已驳回', pose_id: rev.pose_id };
    }

    const patch = parseJson(rev.patch_json, {});
    const setClauses = [];
    const values = [];

    for (const key of EDITABLE_TEXT_FIELDS) {
      if (patch[key] !== undefined) {
        setClauses.push(`${key} = ?`);
        values.push(patch[key]);
      }
    }
    if (setClauses.length > 0) {
      setClauses.push(`updated_at = datetime('now','localtime')`);
      db.prepare(`UPDATE poses SET ${setClauses.join(', ')} WHERE id = ?`).run(...values, rev.pose_id);
    }

    if (Array.isArray(patch.fit_scenes) && patch.fit_scenes.length > 0) {
      db.prepare(`DELETE FROM pose_scenes WHERE pose_id = ? AND kind = 'fit'`).run(rev.pose_id);
      const findScene = db.prepare('SELECT id FROM scene_elements WHERE name = ?');
      const insScene = db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`);
      for (const sName of patch.fit_scenes) {
        const sr = findScene.get(sName);
        if (sr) insScene.run(rev.pose_id, sr.id);
      }
    }

    // 若动作之前存过旧的确定性 5 维建议缓存，清空以便下次立即用新数据重建
    db.prepare(`DELETE FROM pose_guides WHERE pose_id = ? AND source = 'deterministic'`).run(rev.pose_id);

    const points = Object.keys(patch).length >= 3 ? 20 : 15;
    db.prepare(
      `UPDATE pose_revisions SET status = '已采纳', review_note = ?, points_awarded = ?, reviewed_at = datetime('now','localtime') WHERE id = ?`
    ).run(note || '已采纳并合并入动作库', points, id);

    awardContributor(db, {
      nickname: rev.contributor_name,
      roleTag: rev.contributor_role,
      points,
      revisions: 1
    });

    return { ok: true, id, status: '已采纳', pose_id: rev.pose_id, points_awarded: points };
  });
}

/** 提交纠错工单（借鉴可颂 error_correction_reason） */
export function submitPoseCorrection(poseId, payload = {}) {
  const db = getDb();
  const pose = db.prepare('SELECT id FROM poses WHERE id = ?').get(poseId);
  if (!pose) throw new Error('动作不存在');

  const contributorName = cleanNickname(payload.contributor_name);
  const reasonType = CORRECTION_REASONS.includes(payload.reason_type) ? payload.reason_type : '其他建议';
  const detail = String(payload.detail || '').trim().slice(0, 300);
  if (detail.length < 3) throw new Error('请简要描述具体需要纠错的问题（至少 3 个字）');

  ensureContributor(db, contributorName, payload.contributor_role || '摄影师');
  const ins = db
    .prepare(
      `INSERT INTO pose_corrections (pose_id, contributor_name, reason_type, detail, status)
       VALUES (?, ?, ?, ?, '待处理')`
    )
    .run(poseId, contributorName, reasonType, detail);

  return db.prepare('SELECT * FROM pose_corrections WHERE id = ?').get(Number(ins.lastInsertRowid));
}

/** 后台审核纠错工单：resolve 确认已修复并奖励 +10 分；ignore 忽略 */
export function reviewPoseCorrection(correctionId, { action, review_note = '' } = {}) {
  if (action !== 'resolve' && action !== 'ignore') {
    throw new Error('纠错处理仅支持 resolve 或 ignore');
  }
  const id = Number(correctionId);
  const note = String(review_note || '').trim().slice(0, 200);

  return tx((db) => {
    const corr = db.prepare('SELECT * FROM pose_corrections WHERE id = ?').get(id);
    if (!corr) throw new Error('纠错工单不存在');
    if (corr.status !== '待处理') throw new Error(`该工单已处理（当前状态：${corr.status}）`);

    if (action === 'ignore') {
      db.prepare(
        `UPDATE pose_corrections SET status = '已忽略', review_note = ?, reviewed_at = datetime('now','localtime') WHERE id = ?`
      ).run(note || '经核查无需修改', id);
      return { ok: true, id, status: '已忽略', pose_id: corr.pose_id };
    }

    const points = 10;
    db.prepare(
      `UPDATE pose_corrections SET status = '已修复', review_note = ?, points_awarded = ?, reviewed_at = datetime('now','localtime') WHERE id = ?`
    ).run(note || '已采纳纠错并完成修复', points, id);

    awardContributor(db, {
      nickname: corr.contributor_name,
      points,
      corrections: 1
    });

    return { ok: true, id, status: '已修复', pose_id: corr.pose_id, points_awarded: points };
  });
}

export function getWikiPendingCount() {
  const db = getDb();
  const revs = db.prepare(`SELECT COUNT(*) AS n FROM pose_revisions WHERE status = '待审'`).get().n;
  const corrs = db.prepare(`SELECT COUNT(*) AS n FROM pose_corrections WHERE status = '待处理'`).get().n;
  return { revisions: revs, corrections: corrs, total: revs + corrs };
}

/** 后台共建与纠错审核队列 */
export function listAdminWikiQueue({ status = 'pending' } = {}) {
  const db = getDb();
  const revWhere = status === 'all' ? '' : `WHERE r.status = '待审'`;
  const corrWhere = status === 'all' ? '' : `WHERE c.status = '待处理'`;

  const revisions = db
    .prepare(
      `SELECT r.*, p.name AS pose_name
       FROM pose_revisions r
       JOIN poses p ON p.id = r.pose_id
       ${revWhere}
       ORDER BY CASE WHEN r.status = '待审' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT 80`
    )
    .all()
    .map((r) => {
      const patch = parseJson(r.patch_json, {});
      const before = parseJson(r.before_json, {});
      const diffs = Object.keys(patch).map((key) => ({
        key,
        label: WIKI_FIELD_META[key]?.label || key,
        before: Array.isArray(before[key]) ? before[key].join('、') : before[key] || '（原为空）',
        after: Array.isArray(patch[key]) ? patch[key].join('、') : patch[key]
      }));
      return { ...r, patch, before, diffs };
    });

  const corrections = db
    .prepare(
      `SELECT c.*, p.name AS pose_name
       FROM pose_corrections c
       JOIN poses p ON p.id = c.pose_id
       ${corrWhere}
       ORDER BY CASE WHEN c.status = '待处理' THEN 0 ELSE 1 END, c.created_at DESC
       LIMIT 80`
    )
    .all();

  return {
    pending: getWikiPendingCount(),
    revisions,
    corrections
  };
}

/** 全站多用户共建荣誉墙排行榜 */
export function getWikiLeaderboard() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT nickname, role_tag, points, accepted_revisions, accepted_corrections, annotations_count, updated_at
       FROM contributors
       WHERE points > 0 OR accepted_revisions > 0 OR accepted_corrections > 0 OR annotations_count > 0
       ORDER BY points DESC, accepted_revisions DESC, id ASC
       LIMIT 30`
    )
    .all()
    .map((r, idx) => ({
      rank: idx + 1,
      ...r,
      badge: getContributorBadge(r.points)
    }));

  const stats = {
    contributors: db.prepare('SELECT COUNT(*) AS n FROM contributors').get().n,
    approved_revisions: db.prepare(`SELECT COUNT(*) AS n FROM pose_revisions WHERE status = '已采纳'`).get().n,
    resolved_corrections: db.prepare(`SELECT COUNT(*) AS n FROM pose_corrections WHERE status = '已修复'`).get().n,
    annotations: db.prepare('SELECT COUNT(*) AS n FROM pose_annotations').get().n,
    pending: getWikiPendingCount()
  };

  return {
    stats,
    leaderboard: rows,
    correction_reasons: CORRECTION_REASONS,
    role_tags: ROLE_TAGS
  };
}
