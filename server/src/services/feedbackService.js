import { getDb, tx, parseJson } from '../db.js';

/**
 * 记录现场拍摄打分（好用 +1 / 一般 0 / 不好用 -1），累计回 poses.feedback_score，
 * 并附带场景元素快照，供后续生成「道具 × 场景元素」契合分调整提示（说明书第 10 节）。
 */
export function recordFeedback({ pose_id, session_id = null, rating, scene_elements = [] }) {
  const r = Number(rating);
  if (![-1, 0, 1].includes(r)) throw new Error('rating 只能为 1（好用）/ 0（一般）/ -1（不好用）');

  return tx((db) => {
    const pose = db.prepare('SELECT id, main_prop_id FROM poses WHERE id = ?').get(pose_id);
    if (!pose) throw new Error(`动作不存在: ${pose_id}`);

    const cleanScenes = (Array.isArray(scene_elements) ? scene_elements : [])
      .map((s) => (typeof s === 'string' ? s : s?.name))
      .filter(Boolean);

    db.prepare(
      `INSERT INTO feedback (pose_id, session_id, prop_id, rating, scene_snapshot)
       VALUES (?, ?, ?, ?, ?)`
    ).run(pose_id, session_id, pose.main_prop_id, r, JSON.stringify(cleanScenes));

    if (session_id) {
      db.prepare('UPDATE shoot_items SET rating = ?, done = 1 WHERE session_id = ? AND pose_id = ?').run(r, session_id, pose_id);
    }

    const agg = db
      .prepare('SELECT COALESCE(SUM(rating), 0) AS sum_score, COUNT(*) AS cnt FROM feedback WHERE pose_id = ?')
      .get(pose_id);

    db.prepare(`UPDATE poses SET feedback_score = ?, use_count = MAX(use_count, ?), updated_at = datetime('now','localtime') WHERE id = ?`).run(
      agg.sum_score,
      agg.cnt,
      pose_id
    );

    return { pose_id, feedback_score: agg.sum_score, feedback_count: agg.cnt };
  });
}

/**
 * 契合分下调/上调建议（说明书第 10 节）：
 * 同一「道具 × 场景元素」组合下，若累计多次负向反馈（avg <= -0.4 且样本 >= 2），
 * 提示用户在后台确认后下调契合表分数（绝不自动偷偷改表）。
 */
export function getFitAdjustmentSuggestions() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT f.prop_id, pr.name AS prop_name, f.rating, f.scene_snapshot, f.pose_id
       FROM feedback f JOIN props pr ON pr.id = f.prop_id`
    )
    .all();

  const bucket = new Map();
  for (const row of rows) {
    const scenes = parseJson(row.scene_snapshot, []);
    for (const scName of scenes) {
      const key = `${row.prop_id}|${scName}`;
      if (!bucket.has(key)) {
        bucket.set(key, { prop_id: row.prop_id, prop_name: row.prop_name, scene_name: scName, total: 0, sum: 0, poses: new Set() });
      }
      const b = bucket.get(key);
      b.total += 1;
      b.sum += row.rating;
      b.poses.add(row.pose_id);
    }
  }

  const sceneMap = new Map(db.prepare('SELECT name, id FROM scene_elements').all().map((s) => [s.name, s.id]));
  const fitMap = new Map(
    db.prepare('SELECT prop_id, scene_element_id, score FROM fit_scores').all().map((r) => [`${r.prop_id}|${r.scene_element_id}`, r.score])
  );

  const suggestions = [];
  for (const b of bucket.values()) {
    const sceneId = sceneMap.get(b.scene_name);
    if (!sceneId || b.total < 2) continue;
    const avg = b.sum / b.total;
    const currentScore = fitMap.get(`${b.prop_id}|${sceneId}`) ?? 0;
    if (avg <= -0.4 && currentScore > -1) {
      suggestions.push({
        type: 'downgrade',
        prop_id: b.prop_id,
        prop_name: b.prop_name,
        scene_element_id: sceneId,
        scene_name: b.scene_name,
        sample_count: b.total,
        pose_count: b.poses.size,
        avg_rating: Math.round(avg * 100) / 100,
        current_score: currentScore,
        suggested_score: Math.max(-1, currentScore - 1),
        reason: `实拍反馈 ${b.total} 次（涉及 ${b.poses.size} 个动作），平均得分 ${avg.toFixed(2)}，建议将契合分从 ${currentScore} 下调至 ${Math.max(-1, currentScore - 1)}`
      });
    } else if (avg >= 0.7 && b.total >= 3 && currentScore < 3) {
      suggestions.push({
        type: 'upgrade',
        prop_id: b.prop_id,
        prop_name: b.prop_name,
        scene_element_id: sceneId,
        scene_name: b.scene_name,
        sample_count: b.total,
        pose_count: b.poses.size,
        avg_rating: Math.round(avg * 100) / 100,
        current_score: currentScore,
        suggested_score: Math.min(3, currentScore + 1),
        reason: `实拍反馈 ${b.total} 次表现极佳（均分 +${avg.toFixed(2)}），可考虑将契合分从 ${currentScore} 上调至 ${Math.min(3, currentScore + 1)}`
      });
    }
  }
  return suggestions;
}
