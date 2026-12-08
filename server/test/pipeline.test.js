import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'node:http';
import sharp from 'sharp';
import { createApp } from '../src/index.js';
import { getDb } from '../src/db.js';
import { loadWeights } from '../src/config.js';
import { listPoses, getPoseDetail, loadMatchData } from '../src/services/poseRepo.js';
import { matchPoses } from '../src/services/matchEngine.js';
import { processImage, removeMedia } from '../src/services/imageService.js';
import { listMissingQueue, getExportKeywords, formatKeywordsCsv, markKeywordsCrawled } from '../src/services/missingQueueService.js';
import {
  scorePoseMatch,
  runPipelineForBuffer,
  applyInboxToPose,
  unassignInboxMatch,
  rejectInboxItem,
  getPipelineFunnelStats
} from '../src/services/pipelineService.js';
import { acceptInboxItem } from '../src/services/discoveryService.js';

/** 生成具有清晰纹理与非对称结构的测试 PNG（可通过清晰度检测且具有独特 dHash） */
async function makeSharpPatternPng(seed = 1, width = 600, height = 800) {
  const shapes = [];
  for (let i = 0; i < 18; i++) {
    const x = ((i * 73 + seed * 47) % (width - 120)) + 20;
    const y = ((i * 97 + seed * 61) % (height - 140)) + 20;
    const w = 40 + ((i * 29 + seed * 13) % 90);
    const h = 50 + ((i * 31 + seed * 17) % 110);
    const hue = (i * 37 + seed * 83) % 360;
    shapes.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="hsl(${hue},70%,42%)" stroke="#111" stroke-width="4"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#f4efe6"/>
    ${shapes.join('')}
    <line x1="20" y1="20" x2="${width - 20}" y2="${height - 20}" stroke="#000" stroke-width="6"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function makeBlurryPng(width = 600, height = 800) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 180, g: 175, b: 170 } }
  })
    .png()
    .toBuffer();
}

function apiCall(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = request.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // keep text for CSV
          }
          resolve({ status: res.statusCode, body: parsed, raw: text });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('管线测试 1：P0-1 真图/插画分层、缺图队列优先级排序与关键词 JSON/CSV 导出', async () => {
  const db = getDb();
  const poseId = 'PTEST901';
  const swordProp = db.prepare(`SELECT id FROM props WHERE name = '剑'`).get();
  const bambooScene = db.prepare(`SELECT id FROM scene_elements WHERE name = '竹林'`).get();
  const createdMedia = [];

  try {
    db.prepare(
      `INSERT INTO poses (
        id, name, source_channel, main_prop_id, prop_usage, posture_type, shot_type,
        model_directive, camera_setup, focal_length, fit_styles, variant_tip, personal_rating, status
      ) VALUES (?, '持剑回眸测试', '原创', ?, '单手斜持剑', '回眸', '半身',
        '右手斜持长剑垂于身侧，回眸看镜头', '平拍半身', '85mm', '["古风"]', '备选低头看剑', 5, '草稿')`
    ).run(poseId, swordProp.id);
    db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(poseId, bambooScene.id);

    // 只挂一张插画图（image_kind = 'illustration'）
    const illuBuf = await makeSharpPatternPng(101);
    const proc = await processImage(illuBuf, { sub: 'poses', prefix: 'ptest_illu' });
    createdMedia.push(proc.thumb_path, proc.large_path);
    db.prepare(
      `INSERT INTO pose_images (pose_id, thumb_path, large_path, width, height, image_type, image_kind, is_placeholder, phash, phash_flip)
       VALUES (?, ?, ?, ?, ?, '示意插画', 'illustration', 1, ?, ?)`
    ).run(poseId, proc.thumb_path, proc.large_path, proc.width, proc.height, proc.phash, proc.phash_flip);

    // P0-1：仅有插画的草稿动作不得出现在公开动作大全与匹配推荐中
    assert.equal(loadMatchData().poses.some((p) => p.id === poseId), false, '仅有插画的草稿动作不得进匹配池');
    assert.equal(listPoses({ q: '持剑回眸测试' }).items.some((p) => p.id === poseId), false, '仅有插画的草稿动作不得进公开列表');

    // 应进入缺图清单并自动拼装中英文关键词
    const queue = listMissingQueue();
    const item = queue.find((x) => x.pose_id === poseId);
    assert.ok(item, '草稿/仅插画动作应进入缺图清单');
    assert.match(item.keywords_zh, /剑/);
    assert.match(item.keywords_zh, /古风/);
    assert.match(item.keywords_en, /sword/i);
    assert.match(item.keywords_en, /looking back/i);

    const kws = getExportKeywords({ limit: 20, respectCooldown: false });
    assert.ok(kws.some((k) => k.pose_id === poseId));
    const csv = formatKeywordsCsv(kws);
    assert.ok(csv.includes(poseId) && csv.includes('keywords_zh'));

    // 冷却回写测试：连续 2 轮无候选后自动放宽关键词
    markKeywordsCrawled([poseId]);
    markKeywordsCrawled([poseId]);
    const relaxedTask = db.prepare('SELECT crawl_attempts, relaxed_keywords FROM missing_queue_tasks WHERE pose_id = ?').get(poseId);
    assert.equal(relaxedTask.crawl_attempts, 2);
    assert.equal(relaxedTask.relaxed_keywords, 1);
  } finally {
    db.prepare('DELETE FROM poses WHERE id = ?').run(poseId);
    for (const p of createdMedia) removeMedia(p);
  }
});

test('管线测试 2：去重关（原图 + 镜像翻转 + 拒绝哈希黑名单）与质量关（低清/模糊/自拍拦截 + 字典外场景词丢弃）', async () => {
  const db = getDb();
  const createdInboxIds = [];
  const createdMedia = [];
  const beforeRejCount = db.prepare('SELECT COUNT(*) AS n FROM rejected_hashes').get().n;

  try {
    // 0) 小红书/抖音低于 1000 赞硬门槛拦截
    const lowLikeBuf = await makeSharpPatternPng(200);
    const lowLikeOut = await runPipelineForBuffer(lowLikeBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-low-likes',
      metrics: { likes: 350, collects: 50 }
    });
    assert.equal(lowLikeOut.skipped, true);
    assert.equal(lowLikeOut.stage, 'quality_local');
    assert.match(lowLikeOut.reason, /点赞不足/);

    // 1) 低分辨率拦截
    const lowResBuf = await makeSharpPatternPng(201, 200, 260);
    const lowResOut = await runPipelineForBuffer(lowResBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-lowres',
      metrics: { likes: 1500, collects: 300 }
    });
    assert.equal(lowResOut.skipped, true);
    assert.equal(lowResOut.stage, 'quality_local');

    // 2) 模糊图拦截
    const blurBuf = await makeBlurryPng(600, 800);
    const blurOut = await runPipelineForBuffer(blurBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-blur',
      metrics: { likes: 1500, collects: 300 }
    });
    assert.equal(blurOut.skipped, true);
    assert.equal(blurOut.stage, 'quality_local');

    // 3) 视觉质检：只露脸自拍图拦截
    const selfieBuf = await makeSharpPatternPng(202);
    const selfieOut = await runPipelineForBuffer(selfieBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-selfie',
      metrics: { likes: 2200, collects: 400 },
      _mockVision: {
        name: '大头自拍',
        main_prop: '空手',
        posture_type: '站',
        shot_type: '特写仅露脸',
        dimension_type: '三次元',
        is_face_only_selfie: true,
        pose_clarity_score: 1,
        quality_score: 4,
        fit_scenes: ['街道'],
        model_directive: '对着镜头微笑'
      }
    });
    assert.equal(selfieOut.skipped, true);
    assert.equal(selfieOut.stage, 'quality_ai');

    // 4) 合格图入台 + 字典外场景词被丢弃（保留字典内词）
    const goodBuf = await makeSharpPatternPng(203);
    const goodOut = await runPipelineForBuffer(goodBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-good-1',
      metrics: { likes: 3800, collects: 900 },
      _mockVision: {
        name: '竹林持剑回眸',
        main_prop: '剑',
        posture_type: '回眸',
        shot_type: '半身',
        dimension_type: '三次元',
        is_face_only_selfie: false,
        pose_clarity_score: 5,
        quality_score: 4.5,
        subject_region: 'east_asian',
        fit_scenes: ['竹林', '火星基地自创词', '古墙'],
        fit_styles: ['古风'],
        pose_description: '侧身持剑回眸看镜头',
        model_directive: '右手持剑自然垂落，回头看向镜头'
      }
    });
    assert.equal(goodOut.skipped, false);
    createdInboxIds.push(goodOut.id);
    assert.deepEqual(goodOut.draft.fit_scenes.sort(), ['古墙', '竹林']);
    assert.ok(goodOut.draft.dropped_scene_terms.includes('火星基地自创词'));

    const inboxRow = db.prepare('SELECT thumb_path, large_path FROM discovery_inbox WHERE id = ?').get(goodOut.id);
    if (inboxRow) createdMedia.push(inboxRow.thumb_path, inboxRow.large_path);

    // 5) 重复原图推送 -> 去重关拦截
    const dupSame = await runPipelineForBuffer(goodBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-good-dup'
    });
    assert.equal(dupSame.skipped, true);
    assert.equal(dupSame.stage, 'dedup');

    // 6) 水平翻转镜像图推送 -> 去重关拦截
    const flippedBuf = await sharp(goodBuf).flop().png().toBuffer();
    const dupFlip = await runPipelineForBuffer(flippedBuf, {
      source_pipe: 'B',
      source_platform: '抖音',
      source_url: 'https://www.douyin.com/note/test-flip'
    });
    assert.equal(dupFlip.skipped, true);
    assert.equal(dupFlip.stage, 'dedup');

    // 7) 快审台点「🗑 不要」 -> 删图并写拒绝哈希黑名单，再次推送仍被拦截
    const rejRes = rejectInboxItem(goodOut.id, '测试淘汰');
    assert.equal(rejRes.ok, true);
    assert.equal(rejRes.recordedHash, true);

    const dupAfterReject = await runPipelineForBuffer(goodBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-after-reject'
    });
    assert.equal(dupAfterReject.skipped, true);
    assert.equal(dupAfterReject.stage, 'dedup');
    assert.equal(dupAfterReject.duplicate.where, 'rejected_hashes');

    // 验证漏斗统计能读取到淘汰记录
    const funnel = getPipelineFunnelStats(7);
    assert.ok(funnel.dedupRejected >= 3);
    assert.ok(funnel.localQualityRejected >= 2);
    assert.ok(funnel.aiQualityRejected >= 1);
  } finally {
    for (const id of createdInboxIds) {
      db.prepare('DELETE FROM discovery_inbox WHERE id = ?').run(id);
    }
    db.prepare(`DELETE FROM rejected_hashes WHERE reason = '测试淘汰'`).run();
    db.prepare(`DELETE FROM pipeline_logs WHERE source_platform IN ('小红书','抖音') AND (reason LIKE '%测试%' OR reason LIKE '%分辨率%' OR reason LIKE '%模糊%' OR reason LIKE '%自拍%' OR reason LIKE '%重复%' OR reason LIKE '%黑名单%' OR reason LIKE '%点赞不足%')`).run();
    for (const m of createdMedia) removeMedia(m);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rejected_hashes').get().n, beforeRejCount);
  }
});

test('管线测试 3：自动配对打分规则与快审台「换上这张」转可用全闭环', async () => {
  const db = getDb();
  const poseId = 'PTEST902';
  const swordProp = db.prepare(`SELECT id FROM props WHERE name = '剑'`).get();
  const bambooScene = db.prepare(`SELECT id FROM scene_elements WHERE name = '竹林'`).get();
  const createdMedia = [];
  let createdInboxId = null;
  let badSourceInboxId = null;

  try {
    // 道具不一致硬约束测试
    const mismatchScore = scorePoseMatch(
      { main_prop: '伞', posture_type: '回眸', fit_scenes: ['竹林'], fit_styles: ['古风'] },
      { prop_name: '剑', posture_type: '回眸', fit_scenes: ['竹林'], fit_styles: ['古风'] }
    );
    assert.equal(mismatchScore.score, 0, '主道具不一致必须得 0 分');

    // 创建带插画占位图的草稿动作 PTEST902
    db.prepare(
      `INSERT INTO poses (
        id, name, source_channel, main_prop_id, prop_usage, posture_type, shot_type,
        model_directive, camera_setup, focal_length, fit_styles, variant_tip, personal_rating, status
      ) VALUES (?, '竹林持剑回眸测试', '原创', ?, '单手斜持长剑', '回眸', '半身',
        '侧身站在竹林间，右手斜持长剑，转头回眸', '平拍半身', '85mm', '["古风"]', '备选背影看远方', 5, '草稿')`
    ).run(poseId, swordProp.id);
    db.prepare(`INSERT OR IGNORE INTO pose_scenes (pose_id, scene_element_id, kind) VALUES (?, ?, 'fit')`).run(poseId, bambooScene.id);

    const illuBuf = await makeSharpPatternPng(301);
    const illuProc = await processImage(illuBuf, { sub: 'poses', prefix: 'ptest902_illu' });
    createdMedia.push(illuProc.thumb_path, illuProc.large_path);
    db.prepare(
      `INSERT INTO pose_images (pose_id, thumb_path, large_path, width, height, image_type, image_kind, is_placeholder, phash, phash_flip, sort_order)
       VALUES (?, ?, ?, ?, ?, '示意插画', 'illustration', 1, ?, ?, 0)`
    ).run(poseId, illuProc.thumb_path, illuProc.large_path, illuProc.width, illuProc.height, illuProc.phash, illuProc.phash_flip);

    // 外部来源缺失 source_url 时不允许点「换上」
    const badBuf = await makeSharpPatternPng(302);
    const badOut = await runPipelineForBuffer(badBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: '',
      metrics: { likes: 1600, collects: 300 },
      _mockVision: {
        name: '竹林持剑回眸',
        main_prop: '剑',
        posture_type: '回眸',
        shot_type: '半身',
        dimension_type: '三次元',
        is_face_only_selfie: false,
        pose_clarity_score: 5,
        quality_score: 5,
        fit_scenes: ['竹林'],
        fit_styles: ['古风'],
        pose_description: '竹林持剑回眸'
      }
    });
    assert.equal(badOut.skipped, false);
    badSourceInboxId = badOut.id;
    const badRow = db.prepare('SELECT thumb_path, large_path FROM discovery_inbox WHERE id = ?').get(badSourceInboxId);
    if (badRow) createdMedia.push(badRow.thumb_path, badRow.large_path);
    assert.throws(() => applyInboxToPose(badSourceInboxId, poseId), /原帖链接/);

    // 完整来源元数据的候选真图自动高分配对到 PTEST902
    const realBuf = await makeSharpPatternPng(303);
    const realOut = await runPipelineForBuffer(realBuf, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/sword-test-real',
      author: '摄影师小测试',
      metrics: { likes: 1200, collects: 3600 },
      _mockVision: {
        name: '竹林持剑回眸实拍',
        main_prop: '剑',
        prop_usage: '单手斜持长剑',
        posture_type: '回眸',
        shot_type: '半身',
        dimension_type: '三次元',
        is_face_only_selfie: false,
        pose_clarity_score: 5,
        quality_score: 4.8,
        fit_scenes: ['竹林'],
        fit_styles: ['古风'],
        pose_description: '侧身站在竹林间，右手斜持长剑回眸'
      }
    });
    assert.equal(realOut.skipped, false);
    createdInboxId = realOut.id;
    const realRow = db.prepare('SELECT thumb_path, large_path FROM discovery_inbox WHERE id = ?').get(createdInboxId);
    if (realRow) createdMedia.push(realRow.thumb_path, realRow.large_path);

    assert.equal(realOut.match.match_tier, 'high', `期望高分配对，实际得分 ${realOut.match.match_score}`);
    assert.equal(realOut.match.matched_pose_id, poseId);

    // 验证「配错了」可退回待指认，再重新指定换上
    unassignInboxMatch(createdInboxId);
    const afterUnassign = db.prepare('SELECT matched_pose_id, match_tier FROM discovery_inbox WHERE id = ?').get(createdInboxId);
    assert.equal(afterUnassign.matched_pose_id, null);
    assert.equal(afterUnassign.match_tier, 'mid');

    // 通过 HTTP 接口执行快审台「✅ 换上这张」
    const app = createApp();
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = srv.address();
    try {
      const swapResp = await apiCall(port, 'POST', `/api/inbox/${createdInboxId}/swap`, { pose_id: poseId });
      assert.equal(swapResp.status, 200);
      assert.equal(swapResp.body.pose.status, '可用');
      assert.equal(swapResp.body.pose.cover.image_kind, 'real');
      assert.equal(swapResp.body.pose.cover.placeholder, 0);

      // 立刻出现在匹配推荐中
      const matchRes = matchPoses(
        {
          propNames: ['剑'],
          elements: [{ name: '竹林', confidence: 0.95 }],
          people: { experience: 'pro', style: '古风' }
        },
        loadMatchData(),
        { ...loadWeights(), topN: 100 }
      );
      assert.ok(matchRes.results.some((r) => r.pose.id === poseId), '换上真图转可用后必须立即进入匹配推荐');

      // 原插画降级为备份，缺图任务自动关闭
      const detail = getPoseDetail(poseId);
      assert.equal(detail.images[0].image_kind, 'real');
      assert.equal(detail.images[1].image_kind, 'illustration');
      assert.equal(detail.images[1].sort_order, 999);

      const taskRow = db.prepare('SELECT status FROM missing_queue_tasks WHERE pose_id = ?').get(poseId);
      assert.equal(taskRow.status, '已补图');
      assert.equal(listMissingQueue().some((m) => m.pose_id === poseId), false, '补图后应移出缺图清单');
    } finally {
      srv.close();
    }
  } finally {
    if (createdInboxId) db.prepare('DELETE FROM discovery_inbox WHERE id = ?').run(createdInboxId);
    if (badSourceInboxId) db.prepare('DELETE FROM discovery_inbox WHERE id = ?').run(badSourceInboxId);
    db.prepare('DELETE FROM poses WHERE id = ?').run(poseId);
    db.prepare(`DELETE FROM pipeline_logs WHERE matched_pose_id = ?`).run(poseId);
    for (const m of createdMedia) removeMedia(m);
  }
});

test('管线测试 4：整帖多图套图 + 正文内容一键入库与多图轮播上架', async () => {
  const db = getDb();
  let inboxId = null;
  let newPoseId = null;
  const createdMedia = [];

  try {
    const img1 = await makeSharpPatternPng(401);
    const img2 = await makeSharpPatternPng(402);
    const img3 = await makeSharpPatternPng(403);

    const out = await runPipelineForBuffer(img1, {
      source_pipe: 'B',
      source_platform: '小红书',
      source_url: 'https://www.xiaohongshu.com/explore/test-full-set',
      author: '套图测试博主',
      title: '逆光废墟整套姿势合集',
      note_content: '下午四点逆光在废墟草地连拍三张，转身回眸最自然！#逆光拍照 #废墟',
      metrics: { likes: 5600, collects: 1200 },
      extraBuffers: [{ buffer: img2 }, { buffer: img3 }]
    });

    assert.equal(out.skipped, false);
    assert.equal(out.imageCount, 3, '应完整保留封面 + 2 张内页套图共 3 张');
    inboxId = out.id;

    const inboxRow = db.prepare('SELECT thumb_path, large_path, extra_images_json, note_content FROM discovery_inbox WHERE id = ?').get(inboxId);
    createdMedia.push(inboxRow.thumb_path, inboxRow.large_path);
    const extras = JSON.parse(inboxRow.extra_images_json);
    assert.equal(extras.length, 2);
    for (const ex of extras) createdMedia.push(ex.thumb_path, ex.large_path);
    assert.match(inboxRow.note_content, /下午四点逆光/);

    // 整套采纳另建新动作 -> 3 张图全部写入 pose_images 轮播
    const accepted = acceptInboxItem(inboxId);
    newPoseId = accepted.pose_id;
    const detail = getPoseDetail(newPoseId);
    assert.equal(detail.images.length, 3, '上架后的新动作应包含整套 3 张轮播图');
    assert.equal(detail.images[0].image_type, '原参考图');
    assert.equal(detail.images[1].image_type, '多图连拍变体');
    assert.equal(detail.images[2].image_type, '多图连拍变体');
  } finally {
    if (newPoseId) db.prepare('DELETE FROM poses WHERE id = ?').run(newPoseId);
    if (inboxId) db.prepare('DELETE FROM discovery_inbox WHERE id = ?').run(inboxId);
    for (const m of createdMedia) removeMedia(m);
  }
});
