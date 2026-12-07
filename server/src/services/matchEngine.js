/**
 * 确定性规则匹配引擎（说明书第 6 节 + v2.1「人物 × 道具 × 环境」三维匹配）。
 * 纯函数：不访问数据库、不调用大模型，输入相同则输出完全相同，可单测、可手算核对。
 *
 * poses[i] 结构：{ id, name, propName, status, hasImage, dimension, source_channel, work_title,
 *   character_name, fitScenes[], unfitScenes[], fit_styles[], fit_outfits[], allow_contrast,
 *   difficulty, personal_rating, feedback_score, shot_type, focal_length, posture_type, variant_pose_id }
 * fitTable: Map<"道具|场景元素", score(-1..3)>
 * elementWeights: Map<场景元素, 权重>（缺省取 weights.elementWeightDefault）
 */

export const FREEHAND = '空手';

const r2 = (n) => Math.round(n * 100) / 100;

function focalMm(focal) {
  const m = String(focal || '').match(/(\d{2,3})/g);
  return m ? Math.max(...m.map(Number)) : 0;
}

export function toPercent(raw, w) {
  const { min = 0, max = 99, scale = 8 } = w.percent || {};
  if (raw <= 0) return min;
  return Math.min(max, Math.max(min, Math.round(min + (max - min) * (1 - Math.exp(-raw / scale)))));
}

function describeFit(score) {
  return { 3: '绝配', 2: '很搭', 1: '可以', 0: '一般', [-1]: '冲突' }[score] ?? '一般';
}

export function buildReason(pose, hits, bestFit) {
  const parts = [];
  if (pose.propName === FREEHAND) parts.push('空手通用动作');
  else parts.push(`你带了${pose.propName}`);
  if (hits.length) parts.push(`场景里有${hits.slice(0, 2).join('、')}`);
  if (bestFit && pose.propName !== FREEHAND) parts.push(`${pose.propName}×${bestFit.name}${describeFit(bestFit.score)}`);
  let s = parts.join('，');
  if (pose.work_title) s += `，致敬《${pose.work_title}》${pose.character_name ? pose.character_name : ''}`;
  return s;
}

function hasRealImage(p) {
  if (Array.isArray(p.images)) {
    return p.images.some((im) => (im.image_kind ?? (im.is_placeholder ? 'illustration' : 'real')) === 'real' && !im.is_placeholder);
  }
  if (p.image_kind !== undefined) {
    return p.image_kind === 'real' && p.hasImage !== false;
  }
  return Boolean(p.hasImage);
}

/**
 * @param {object} input { propNames:[], elements:[{name, confidence}], people:{experience, outfit, style},
 *                         sourcePref:'all'|'real'|'anime', light, depth }
 */
export function matchPoses(input, data, w) {
  const propSet = new Set([...(input.propNames || []), FREEHAND]);
  const elements = (input.elements || [])
    .filter((e) => e && e.name)
    .map((e) => ({ name: e.name, confidence: Math.min(1, Math.max(0, Number(e.confidence ?? 1))) }));
  const strongElements = elements.filter((e) => e.confidence >= w.confidenceThreshold);
  const strongNames = new Set(strongElements.map((e) => e.name));
  const people = input.people || {};
  const sourcePref = input.sourcePref || 'all';

  const excluded = [];
  const scored = [];

  for (const p of data.poses) {
    // —— 第 1 步：硬筛（P0-1 口径：只认 image_kind='real' 真图） ——
    if (p.status !== '可用' || !hasRealImage(p)) continue;
    if (!propSet.has(p.propName)) continue;
    if (sourcePref === 'real' && p.dimension === '二次元') continue;

    const unfitHit = (p.unfitScenes || []).find((s) => strongNames.has(s));
    if (unfitHit) {
      excluded.push({ id: p.id, name: p.name, why: `场景含「${unfitHit}」，该动作标注为不适配` });
      continue;
    }
    if (!p.allow_contrast) {
      const conflict = strongElements.find((e) => data.fitTable.get(`${p.propName}|${e.name}`) === -1);
      if (conflict) {
        excluded.push({ id: p.id, name: p.name, why: `${p.propName}×${conflict.name} 契合分为 -1（冲突）` });
        continue;
      }
    }

    // —— 第 2 步：算分（仅置信度 >= confidenceThreshold 的有效场景元素参与算分） ——
    const breakdown = [];
    let total = 0;
    let bestFit = null;

    for (const e of strongElements) {
      const fit = data.fitTable.get(`${p.propName}|${e.name}`);
      if (fit === undefined || fit === 0) continue;
      const weight = data.elementWeights.get(e.name) ?? w.elementWeightDefault;
      const v = fit * e.confidence * weight;
      total += v;
      breakdown.push({ label: `${p.propName}×${e.name} 契合 ${fit} × 置信 ${r2(e.confidence)} × 权重 ${weight}`, value: r2(v) });
      if (!bestFit || fit > bestFit.score) bestFit = { name: e.name, score: fit };
    }

    const hits = (p.fitScenes || []).filter((s) => strongNames.has(s));
    if (hits.length) {
      const v = hits.length * w.fitSceneHitBonus;
      total += v;
      breakdown.push({ label: `适配场景命中 ${hits.join('、')} × ${w.fitSceneHitBonus}`, value: v });
    }

    const pr = p.personal_rating * w.personalRatingFactor;
    total += pr;
    breakdown.push({ label: `个人评分 ${p.personal_rating} × ${w.personalRatingFactor}`, value: r2(pr) });

    if (p.feedback_score) {
      const fb = p.feedback_score * w.feedbackFactor;
      total += fb;
      breakdown.push({ label: `拍摄反馈分 ${p.feedback_score} × ${w.feedbackFactor}`, value: r2(fb) });
    }

    if (people.experience === 'novice' && p.difficulty >= 3) {
      total -= w.noviceDifficulty3Penalty;
      breakdown.push({ label: '新手模特 · 难度 3 惩罚', value: -w.noviceDifficulty3Penalty });
    }
    if (people.outfit && (p.fit_outfits || []).includes(people.outfit)) {
      total += w.outfitMatchBonus;
      breakdown.push({ label: `穿搭「${people.outfit}」适配`, value: w.outfitMatchBonus });
    }
    if (people.style && (p.fit_styles || []).includes(people.style)) {
      total += w.styleMatchBonus;
      breakdown.push({ label: `风格「${people.style}」适配`, value: w.styleMatchBonus });
    }
    if (input.depth === '狭窄' && p.shot_type === '全身' && focalMm(p.focal_length) >= 85) {
      total -= w.narrowLongLensPenalty;
      breakdown.push({ label: '空间狭窄 · 长焦全身退不开机位', value: -w.narrowLongLensPenalty });
    }
    if (p.source_channel === '番剧' && (sourcePref === 'anime' || (w.animeOutfits || []).includes(people.outfit))) {
      total += w.animePreferenceBonus;
      breakdown.push({ label: '番剧灵感偏好加分', value: w.animePreferenceBonus });
    }
    if (
      p.source_channel === '电影' &&
      (w.cinemaLights || []).includes(input.light) &&
      (w.cinemaStyles || []).includes(people.style)
    ) {
      total += w.cinemaLightBonus;
      breakdown.push({ label: `电影感光线「${input.light}」加分`, value: w.cinemaLightBonus });
    }

    const raw = r2(total);
    const matchPercent = toPercent(raw, w);
    const minPercent = Number(w.minPercentToShow ?? 0);
    if (strongElements.length > 0 && minPercent > 0 && matchPercent < minPercent) {
      excluded.push({
        id: p.id,
        name: p.name,
        why: `契合度 ${matchPercent}% 低于展示阈值 ${minPercent}%`
      });
      continue;
    }

    scored.push({
      pose: p,
      raw_score: raw,
      match_percent: matchPercent,
      hits,
      reason: buildReason(p, hits, bestFit),
      breakdown
    });
  }

  // —— 第 3 步：排序 + 多样性（Top N 窗口内同道具最多 K 个） ——
  scored.sort((a, b) => b.raw_score - a.raw_score || b.pose.personal_rating - a.pose.personal_rating || a.pose.id.localeCompare(b.pose.id));
  const head = [];
  const overflow = [];
  const perProp = new Map();
  for (const s of scored) {
    const n = perProp.get(s.pose.propName) || 0;
    if (head.length < w.diversityWindow && n >= w.diversityMaxPerProp) {
      overflow.push(s);
      continue;
    }
    perProp.set(s.pose.propName, n + 1);
    head.push(s);
  }
  const ranked = [...head, ...overflow].slice(0, w.topN);

  // —— 变体：优先显式关联，其次同道具、不同姿态、共享适配场景的候选 ——
  const byId = new Map(scored.map((s) => [s.pose.id, s]));
  for (const s of ranked) {
    let v = s.pose.variant_pose_id ? byId.get(s.pose.variant_pose_id) : null;
    if (!v) {
      v = scored.find(
        (o) =>
          o.pose.id !== s.pose.id &&
          o.pose.propName === s.pose.propName &&
          o.pose.posture_type !== s.pose.posture_type &&
          (o.pose.fitScenes || []).some((x) => (s.pose.fitScenes || []).includes(x))
      );
    }
    s.variant = v ? { id: v.pose.id, name: v.pose.name } : null;
  }

  return { results: ranked, excluded, totalCandidates: scored.length };
}
