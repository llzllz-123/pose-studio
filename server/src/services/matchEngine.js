/**
 * 确定性规则匹配引擎（说明书第 6 节 + v2.1「人物 × 道具 × 环境」三维匹配 + v2.2 实景优化）。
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

const OUTFIT_SYNONYMS = {
  汉服: ['汉服', '红黑汉服', '国风常服', '古装', '武侠劲装', '黑红长袍'],
  旗袍: ['旗袍', '新中式'],
  'JK/制服': ['jk/制服', 'jk', '制服', '学院', '校服', '水手服'],
  'Cosplay/幻想': ['cosplay/幻想', 'cosplay', '幻想', '二次元', '劲装', '侠客斗篷', '斗篷'],
  长裙: ['长裙', '连衣裙', '浅色裙装', '素色长裙', '白裙', '法式长裙', '礼服'],
  港风: ['港风', '复古', '皮衣', '牛仔'],
  西装: ['西装', '风衣', '大衣', '衬衫'],
  日常: ['日常', '日常休闲', '衬衫', '针织开衫', '休闲', '卫衣', '白t']
};

const STYLE_SYNONYMS = {
  古风: ['古风', '新中式', '江南', '武侠', '国风', '汉风', '东方'],
  现代: ['现代', '日常', '街头', '都市', '时尚', '飒爽', '酷飒', '高冷'],
  日系: ['日系', '温柔', '春夏', '松弛', '清新', '小清新', '治愈', '二次元'],
  法式: ['法式', '浪漫', '复古', '田园', '文艺'],
  港风: ['港风', '复古', '暗调', '霓虹'],
  电影感: ['电影感', '清冷', '情绪', '纪实', '黑白', '暗调', '故事感'],
  奇幻: ['奇幻', '幻想', '二次元', '魔幻', '史诗', '动漫']
};

function expandTerms(value, dict) {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  const out = new Set([lower]);
  for (const seg of lower.split(/[/、,，|]+/).map((s) => s.trim()).filter(Boolean)) {
    out.add(seg);
  }
  const syns = dict[raw];
  if (syns) {
    for (const s of syns) out.add(s.toLowerCase());
  }
  return [...out];
}

export function matchControlledTag(selected, candidateTags, dict) {
  if (!selected || !Array.isArray(candidateTags) || !candidateTags.length) return false;
  const targets = expandTerms(selected, dict);
  if (!targets.length) return false;
  const normalizedCandidates = candidateTags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean);
  for (const cand of normalizedCandidates) {
    if (targets.includes(cand)) return true;
    // 支持复合标签如 "红黑汉服" 命中 "汉服"、"浅色连衣裙" 命中 "连衣裙"
    for (const t of targets) {
      if (t.length >= 2 && cand.includes(t)) return true;
    }
  }
  return false;
}

function focalRange(focal) {
  const nums = (String(focal || '').match(/(\d{2,3})/g) || []).map(Number).filter((n) => n >= 14 && n <= 400);
  if (!nums.length) return null;
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

function focalMm(focal) {
  const range = focalRange(focal);
  return range ? range.max : 0;
}

function isGroundPosture(pose) {
  if (['坐', '卧'].includes(pose.posture_type)) return true;
  const text = `${pose.name || ''} ${pose.model_directive || ''} ${pose.leg_detail || ''}`;
  return /跪|席地|躺|仰卧|坐地|盘腿|草坪坐/.test(text);
}

export function dynamicPercentScale(elementCount, w) {
  const baseScale = Number(w?.percent?.scale || 8);
  if (elementCount === undefined || elementCount === null) return baseScale;
  if (elementCount <= 0) return r2(baseScale * 0.6);
  if (elementCount === 1) return r2(baseScale * 0.9);
  if (elementCount === 2) return baseScale;
  if (elementCount === 3) return r2(baseScale * 1.2);
  return r2(baseScale * 1.35);
}

export function toPercent(raw, w, elementCount) {
  const { min = 0, max = 99 } = w.percent || {};
  const scale = dynamicPercentScale(elementCount, w);
  if (raw <= 0) return min;
  return Math.min(max, Math.max(min, Math.round(min + (max - min) * (1 - Math.exp(-raw / scale)))));
}

function describeFit(score) {
  return { 3: '绝配', 2: '很搭', 1: '可以', 0: '一般', [-1]: '冲突' }[score] ?? '一般';
}

export function buildReason(pose, hits, bestFit, extras = {}) {
  const parts = [];
  if (pose.propName === FREEHAND) parts.push('空手通用动作');
  else parts.push(`你带了${pose.propName}`);
  if (hits.length) parts.push(`场景里有${hits.slice(0, 2).join('、')}`);
  if (bestFit && pose.propName !== FREEHAND) parts.push(`${pose.propName}×${bestFit.name}${describeFit(bestFit.score)}`);
  if (extras.lensHit) parts.push(`适配当前 ${extras.lensMm}mm 焦段`);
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

/** 识别全库高频泛化场景词（如覆盖 > 40% 动作的「草地/窗边/街道」），防止稀释特征场景的区分度 */
function computeGenericScenes(poses) {
  const generic = new Set();
  if (!Array.isArray(poses) || poses.length < 30) return generic;
  const counts = new Map();
  for (const p of poses) {
    for (const s of new Set(p.fitScenes || [])) {
      counts.set(s, (counts.get(s) || 0) + 1);
    }
  }
  const threshold = poses.length * 0.4;
  for (const [scene, cnt] of counts.entries()) {
    if (cnt > threshold) generic.add(scene);
  }
  return generic;
}

/**
 * @param {object} input { propNames:[], elements:[{name, confidence}], people:{experience, outfit, style},
 *                         sourcePref:'all'|'real'|'anime', light, depth, lensMm,
 *                         preferCarriedProps, avoidGroundPostures, excludePoseIds:[] }
 */
export function matchPoses(input, data, w) {
  const carriedProps = (input.propNames || []).filter((n) => n && n !== FREEHAND);
  const carriedPropSet = new Set(carriedProps);
  const propSet = new Set([...carriedProps, FREEHAND]);
  const elements = (input.elements || [])
    .filter((e) => e && e.name)
    .map((e) => ({ name: e.name, confidence: Math.min(1, Math.max(0, Number(e.confidence ?? 1))) }));
  const strongElements = elements.filter((e) => e.confidence >= w.confidenceThreshold);
  const strongNames = new Set(strongElements.map((e) => e.name));
  const people = input.people || {};
  const sourcePref = input.sourcePref || 'all';
  const lensMm = Number(input.lensMm || 0);
  const preferCarriedProps = Boolean(input.preferCarriedProps && carriedPropSet.size > 0);
  const avoidGroundPostures = Boolean(input.avoidGroundPostures);
  const excludeIdSet = new Set(Array.isArray(input.excludePoseIds) ? input.excludePoseIds : []);

  const genericScenes = computeGenericScenes(data.poses);
  const genericDamp = Number(w.genericSceneDampFactor ?? 0.65);

  const excluded = [];
  const scored = [];

  for (const p of data.poses) {
    // —— 第 1 步：硬筛（P0-1 口径：只认 image_kind='real' 真图） ——
    if (p.status !== '可用' || !hasRealImage(p)) continue;
    if (!propSet.has(p.propName)) continue;
    if (sourcePref === 'real' && p.dimension === '二次元') continue;
    if (excludeIdSet.has(p.id)) {
      excluded.push({ id: p.id, name: p.name, category: 'skipped', why: '已跳过（已在待拍清单或上一批已展示）' });
      continue;
    }

    if (avoidGroundPostures && isGroundPosture(p)) {
      excluded.push({ id: p.id, name: p.name, category: 'ground', why: '现场地面潮湿或不便坐/卧/跪姿，已自动过滤' });
      continue;
    }

    const unfitHit = (p.unfitScenes || []).find((s) => strongNames.has(s));
    if (unfitHit) {
      excluded.push({ id: p.id, name: p.name, category: 'conflict', why: `场景含「${unfitHit}」，该动作标注为不适配` });
      continue;
    }
    if (!p.allow_contrast) {
      const conflict = strongElements.find((e) => data.fitTable.get(`${p.propName}|${e.name}`) === -1);
      if (conflict) {
        excluded.push({ id: p.id, name: p.name, category: 'conflict', why: `${p.propName}×${conflict.name} 契合分为 -1（冲突）` });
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
      const distinctiveHits = hits.filter((s) => !genericScenes.has(s));
      const genericHits = hits.filter((s) => genericScenes.has(s));
      if (distinctiveHits.length) {
        const v = r2(distinctiveHits.length * w.fitSceneHitBonus);
        total += v;
        breakdown.push({ label: `适配场景命中 ${distinctiveHits.join('、')} × ${w.fitSceneHitBonus}`, value: v });
      }
      if (genericHits.length) {
        const unit = r2(w.fitSceneHitBonus * genericDamp);
        const v = r2(genericHits.length * unit);
        total += v;
        breakdown.push({ label: `泛化场景命中 ${genericHits.join('、')} × ${unit}（已抑权防淹没）`, value: v });
      }
    }

    const pr = p.personal_rating * w.personalRatingFactor;
    total += pr;
    breakdown.push({ label: `个人评分 ${p.personal_rating} × ${w.personalRatingFactor}`, value: r2(pr) });

    if (p.feedback_score) {
      const fb = p.feedback_score * w.feedbackFactor;
      total += fb;
      breakdown.push({ label: `拍摄反馈分 ${p.feedback_score} × ${w.feedbackFactor}`, value: r2(fb) });
    }

    if (preferCarriedProps && carriedPropSet.has(p.propName)) {
      const bonus = Number(w.carriedPropBonus ?? 1.5);
      total += bonus;
      breakdown.push({ label: `优先发挥所携道具「${p.propName}」`, value: bonus });
    }

    if (people.experience === 'novice' && p.difficulty >= 3) {
      total -= w.noviceDifficulty3Penalty;
      breakdown.push({ label: '新手模特 · 难度 3 惩罚', value: -w.noviceDifficulty3Penalty });
    }
    if (people.outfit && matchControlledTag(people.outfit, p.fit_outfits, OUTFIT_SYNONYMS)) {
      total += w.outfitMatchBonus;
      breakdown.push({ label: `穿搭「${people.outfit}」适配`, value: w.outfitMatchBonus });
    }
    if (people.style && matchControlledTag(people.style, p.fit_styles, STYLE_SYNONYMS)) {
      total += w.styleMatchBonus;
      breakdown.push({ label: `风格「${people.style}」适配`, value: w.styleMatchBonus });
    }
    if (input.depth === '狭窄' && p.shot_type === '全身' && focalMm(p.focal_length) >= 85) {
      total -= w.narrowLongLensPenalty;
      breakdown.push({ label: '空间狭窄 · 长焦全身退不开机位', value: -w.narrowLongLensPenalty });
    }

    // 现场镜头焦段适配（EXIF 自动读取或手动选择）
    let lensHit = false;
    if (lensMm > 0) {
      const range = focalRange(p.focal_length);
      if (range) {
        if (lensMm >= range.min - 10 && lensMm <= range.max + 15) {
          const bonus = Number(w.lensMatchBonus ?? 1.2);
          total += bonus;
          lensHit = true;
          breakdown.push({ label: `当前镜头 ${lensMm}mm 适配推荐焦段 ${p.focal_length}`, value: bonus });
        } else if ((lensMm <= 35 && range.min >= 85) || (lensMm >= 85 && range.max <= 35)) {
          const pen = Number(w.lensMismatchPenalty ?? 1.2);
          total -= pen;
          breakdown.push({ label: `当前 ${lensMm}mm 与建议焦段 ${p.focal_length} 跨度较大`, value: -pen });
        }
      }
    }

    const animeOutfitHit =
      people.outfit && (w.animeOutfits || []).some((ao) => matchControlledTag(ao, [people.outfit], OUTFIT_SYNONYMS));
    if (p.source_channel === '番剧' && (sourcePref === 'anime' || animeOutfitHit)) {
      total += w.animePreferenceBonus;
      breakdown.push({ label: '番剧灵感偏好加分', value: w.animePreferenceBonus });
    }
    const cinemaStyleHit =
      people.style && (w.cinemaStyles || []).some((cs) => matchControlledTag(cs, [people.style], STYLE_SYNONYMS));
    if (p.source_channel === '电影' && (w.cinemaLights || []).includes(input.light) && cinemaStyleHit) {
      total += w.cinemaLightBonus;
      breakdown.push({ label: `电影感光线「${input.light}」加分`, value: w.cinemaLightBonus });
    }

    const raw = r2(total);
    const matchPercent = toPercent(raw, w, strongElements.length);
    const minPercent = Number(w.minPercentToShow ?? 0);
    if (strongElements.length > 0 && minPercent > 0 && matchPercent < minPercent) {
      excluded.push({
        id: p.id,
        name: p.name,
        category: 'low_fit',
        why: `契合度 ${matchPercent}% 低于展示阈值 ${minPercent}%`
      });
      continue;
    }

    scored.push({
      pose: p,
      raw_score: raw,
      match_percent: matchPercent,
      hits,
      lensHit,
      reason: buildReason(p, hits, bestFit, { lensHit, lensMm }),
      breakdown
    });
  }

  // —— 第 3 步：排序 + 多维成片节奏多样性（Top N 窗口内同道具硬上限 + 同姿态/同景别软均衡） ——
  scored.sort((a, b) => b.raw_score - a.raw_score || b.pose.personal_rating - a.pose.personal_rating || a.pose.id.localeCompare(b.pose.id));
  const head = [];
  const rhythmOverflow = [];
  const propOverflow = [];
  const perProp = new Map();
  const perPosture = new Map();
  const perShot = new Map();
  const maxPosture = Number(w.diversityMaxPerPosture ?? 4);
  const maxShot = Number(w.diversityMaxPerShot ?? 5);

  for (const s of scored) {
    const propCount = perProp.get(s.pose.propName) || 0;
    if (head.length < w.diversityWindow) {
      if (propCount >= w.diversityMaxPerProp) {
        propOverflow.push(s);
        continue;
      }
      const postureKey = s.pose.posture_type || '站';
      const shotKey = s.pose.shot_type || '半身';
      const postureCount = perPosture.get(postureKey) || 0;
      const shotCount = perShot.get(shotKey) || 0;
      if ((maxPosture > 0 && postureCount >= maxPosture) || (maxShot > 0 && shotCount >= maxShot)) {
        rhythmOverflow.push(s);
        continue;
      }
      perProp.set(s.pose.propName, propCount + 1);
      perPosture.set(postureKey, postureCount + 1);
      perShot.set(shotKey, shotCount + 1);
      head.push(s);
    } else {
      rhythmOverflow.push(s);
    }
  }

  // 若软均衡后 head 未满 diversityWindow，优先从 rhythmOverflow 中按道具上限回填，确保 Top10 道具上限始终严格成立
  const finalTail = [];
  for (const s of rhythmOverflow) {
    const propCount = perProp.get(s.pose.propName) || 0;
    if (head.length < w.diversityWindow && propCount < w.diversityMaxPerProp) {
      perProp.set(s.pose.propName, propCount + 1);
      head.push(s);
    } else if (head.length < w.diversityWindow) {
      propOverflow.push(s);
    } else {
      finalTail.push(s);
    }
  }

  const ranked = [...head, ...finalTail, ...propOverflow].slice(0, w.topN);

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

  const top6 = ranked.slice(0, 6);
  const shotBreakdown = {};
  const postureBreakdown = {};
  for (const item of top6) {
    const sh = item.pose.shot_type || '半身';
    const po = item.pose.posture_type || '站';
    shotBreakdown[sh] = (shotBreakdown[sh] || 0) + 1;
    postureBreakdown[po] = (postureBreakdown[po] || 0) + 1;
  }

  return {
    results: ranked,
    excluded,
    totalCandidates: scored.length,
    rhythmSummary: { shots: shotBreakdown, postures: postureBreakdown }
  };
}
