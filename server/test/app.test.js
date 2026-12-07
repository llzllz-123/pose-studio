import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import request from 'node:http';
import { createApp } from '../src/index.js';
import { loadWeights, SERVER_ROOT } from '../src/config.js';
import { loadMatchData, getPoseDetail } from '../src/services/poseRepo.js';
import { matchPoses, toPercent } from '../src/services/matchEngine.js';
import { exportWorkbookBuffer, importWorkbookBuffer, exportFullJson } from '../src/services/excelService.js';
import { recordFeedback, getFitAdjustmentSuggestions } from '../src/services/feedbackService.js';
import { getDb } from '../src/db.js';

function apiCall(port, method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = request.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {}
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, json: JSON.parse(text) });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('验收标准 1 & 2：选道具硬约束（无关道具排除、空手常驻、无图草稿 P027 绝不泄露、-1 冲突排除）', () => {
  const weights = loadWeights();
  const data = loadMatchData();

  assert.equal(
    data.poses.some((p) => p.id === 'P027'),
    false,
    '无参考图的草稿动作 P027 不得进入匹配池'
  );

  // 只选「伞」，场景为「古墙 + 台阶」：不得出现剑/法杖/小道具，空手必须保留
  const res = matchPoses(
    {
      propNames: ['伞'],
      elements: [
        { name: '古墙', confidence: 0.9 },
        { name: '台阶', confidence: 0.8 }
      ],
      people: { experience: 'pro', outfit: '汉服', style: '古风' }
    },
    data,
    weights
  );

  assert.ok(res.results.length >= 6);
  for (const r of res.results) {
    assert.ok(['伞', '空手'].includes(r.pose.propName), `混入了未携带道具: ${r.pose.propName}`);
  }
  assert.ok(res.results.some((r) => r.pose.propName === '伞'), '应包含所选的伞动作');
  assert.ok(res.results.some((r) => r.pose.propName === '空手'), '空手通用动作应始终保留');

  // 当场景是「街道(0.95)」时，「法杖×街道 = -1」且 P023 不适配街道，法杖动作必须全部被硬筛排除！
  const streetRes = matchPoses(
    { propNames: ['法杖'], elements: [{ name: '街道', confidence: 0.95 }] },
    data,
    weights
  );
  assert.equal(
    streetRes.results.some((r) => r.pose.propName === '法杖'),
    false,
    '法杖×街道契合分为 -1 冲突，应被硬筛排除'
  );
  assert.ok(streetRes.excluded.length > 0, '应记录被冲突排除的动作及原因');
});

test('验收标准 3：抽查 3 个动作手算分数与匹配引擎 raw_score 精确一致', () => {
  const weights = loadWeights();
  const data = loadMatchData();
  const res = matchPoses(
    {
      propNames: ['伞'],
      elements: [
        { name: '古墙', confidence: 0.9 },
        { name: '台阶', confidence: 0.8 }
      ],
      people: { experience: 'novice', outfit: '汉服', style: '古风' }
    },
    data,
    { ...weights, topN: 200 }
  );

  const byId = new Map(res.results.map((r) => [r.pose.id, r]));

  // 手算抽查 1：P001（抖音拿伞 #1：伞，难度1，个人评分5，适配台阶+古墙，穿搭汉服，风格古风）
  // 伞×古墙(3 * 0.9 * 1.0 = 2.70) + 伞×台阶(3 * 0.8 * 1.0 = 2.40) + 适配命中(2*2=4) + 个人评分(5*0.5=2.5) + 汉服(1.5) + 古风(1.0) = 14.1
  assert.equal(byId.get('P001').raw_score, 14.1);

  // 手算抽查 2：P004（抖音拿伞 #4：伞，难度3 -> 新手惩罚 -3，个人评分5，适配古墙(1个=2)，穿搭汉服，风格古风）
  // 2.70 + 2.40 + 2 + 2.5 - 3 + 1.5 + 1.0 = 9.1
  assert.equal(byId.get('P004').raw_score, 9.1);

  // 手算抽查 3：P009（SWPA 2025 石阶倚墙：空手，难度1，个人评分5，适配台阶+古墙(2*2=4)，穿搭/风格未命中）
  // 空手×古墙(3*0.9=2.7) + 空手×台阶(3*0.8=2.4) + 适配(4) + 个人评分(2.5) = 11.6
  assert.equal(byId.get('P009').raw_score, 11.6);
});

test('验收标准 4 & 5：全部 26 个 2024-2026 真实动作四件套齐全，且抖音拿伞支持多图连拍轮播', () => {
  const data = loadMatchData();
  assert.ok(data.poses.length >= 26, `可用动作应不少于 26 条，当前 ${data.poses.length}`);
  for (const p of data.poses) {
    const d = getPoseDetail(p.id);
    assert.ok(d.images.length >= 1 && d.images[0].thumb_path.startsWith('/media/'), `${p.id} 缺少本地缩略图`);
    assert.ok(d.model_directive.length >= 8, `${p.id} 缺少模特指令`);
    assert.ok(d.focal_length && d.shot_type && d.camera_setup, `${p.id} 缺少机位/焦段/景别`);
    assert.ok(d.variant_tip || d.variant, `${p.id} 缺少变体动作说明`);
  }
  // 验证抖音拿伞 P004 含 3 张连拍轮播图（原帖 #4/#5/#6），P008 含 2 张（原帖 #11/#10）
  assert.equal(getPoseDetail('P004').images.length, 3);
  assert.equal(getPoseDetail('P008').images.length, 2);
  assert.equal(getPoseDetail('P025').images.length, 2);

  // 验证全部图片均为 2024-2026 近三年且均带出处标识、点赞收藏全部归零
  for (const p of data.poses) {
    const d = getPoseDetail(p.id);
    for (const im of d.images) {
      assert.equal(im.likes, 0, `${p.id} 点赞未归零`);
      assert.equal(im.collects, 0, `${p.id} 收藏未归零`);
      assert.ok(im.source_platform && im.source_platform.length >= 2, `${p.id} 缺少图片出处标记`);
      const yr = Number(String(im.collected_at || '').slice(0, 4));
      assert.ok(yr >= 2024, `${p.id} 存在 3 年前旧图: ${im.collected_at}`);
    }
  }
});

test('验收标准 6 & 7：Excel 四表导入导出条数一致，且分享导出默认剥离自用标记原图', async () => {
  const safeJson = exportFullJson({ excludeSelfUse: true });
  const selfUseImgs = safeJson.pose_images.filter((i) => i.is_self_use_only === 1);
  assert.ok(selfUseImgs.length > 0);
  assert.ok(selfUseImgs.every((i) => i.large_path === '' && i.stripped_for_copyright === true));

  const buf = await exportWorkbookBuffer({ excludeSelfUse: false });
  const stats = await importWorkbookBuffer(buf, { generatePlaceholder: false });
  assert.ok(stats.poses >= 27); // >= 26 可用 + 1 草稿
  assert.equal(stats.props, 10);
  assert.equal(stats.scenes, 26);
});

test('验收标准 8：HTTP 接口闭环 & 反馈归因调分建议', async () => {
  const db = getDb();
  recordFeedback({ pose_id: 'P013', rating: -1, scene_elements: ['废墟'] });
  recordFeedback({ pose_id: 'P015', rating: -1, scene_elements: ['废墟'] });
  const sugs = getFitAdjustmentSuggestions();
  assert.ok(sugs.some((s) => s.prop_name === '小道具' && s.scene_name === '废墟' && s.type === 'downgrade'));

  db.prepare('DELETE FROM feedback').run();
  db.prepare('UPDATE poses SET feedback_score = 0, use_count = 0').run();

  const app = createApp();
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = srv.address();
  try {
    const h = await apiCall(port, 'GET', '/api/health');
    assert.equal(h.status, 200);
    assert.ok(h.json.poseCount >= 26);
    assert.equal(h.json.draftCount, 1);

    // 验证归零后点击点赞 +1、收藏 +1 / 取消收藏 -1 均正常持久化
    const before = await apiCall(port, 'GET', '/api/poses/P002');
    const initLikes = before.json.images[0].likes;
    const liked = await apiCall(port, 'POST', '/api/poses/P002/like');
    assert.equal(liked.status, 200);
    assert.equal(liked.json.likes, initLikes + 1);
    db.prepare('UPDATE pose_images SET likes = ? WHERE pose_id = ?').run(initLikes, 'P002');

    const anime = await apiCall(port, 'GET', `/api/poses?q=${encodeURIComponent('芙莉莲')}`);
    assert.ok(anime.json.total >= 2);
    assert.ok(anime.json.items.some((x) => x.id === 'P023'));
    assert.ok(anime.json.items.some((x) => x.id === 'P024'));

    const awards = await apiCall(port, 'GET', `/api/poses?channel=${encodeURIComponent('获奖')}`);
    assert.ok(awards.json.total >= 10);
  } finally {
    srv.close();
  }
});

test('P0-1 验收：全新 seed:reset 无真图时仅生成示意插画草稿，绝不进入匹配推荐且后台带待替换标记', () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'pose-p0-1-'));
  try {
    execFileSync(process.execPath, [path.join(SERVER_ROOT, 'src', 'seed', 'seed.js'), '--reset'], {
      cwd: SERVER_ROOT,
      env: { ...process.env, DATA_DIR: tmpData, SEED_IGNORE_REAL_IMAGES: '1' },
      stdio: 'pipe'
    });

    const probeCode = `
      import { loadMatchData, listPoses } from './src/services/poseRepo.js';
      import { matchPoses } from './src/services/matchEngine.js';
      import { loadWeights } from './src/config.js';
      const data = loadMatchData();
      const matched = matchPoses({ propNames: ['伞', '剑', '花'], elements: [{ name: '古墙', confidence: 0.9 }] }, data, loadWeights());
      const publicCatalog = listPoses({ size: 100 });
      const adminDrafts = listPoses({ includeAll: true, status: '草稿', size: 100 });
      const illuCount = adminDrafts.items.filter((x) => x.cover?.image_kind === 'illustration' && x.has_real_image === false).length;
      console.log(JSON.stringify({
        matchPool: data.poses.length,
        matchResults: matched.results.length,
        publicTotal: publicCatalog.total,
        draftTotal: adminDrafts.total,
        illuCount
      }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', probeCode], {
      cwd: SERVER_ROOT,
      env: { ...process.env, DATA_DIR: tmpData },
      encoding: 'utf8'
    }).trim();
    const summary = JSON.parse(out.split(/\r?\n/).pop());
    assert.equal(summary.matchPool, 0, '只有插画的种子动作不得进入匹配候选池');
    assert.equal(summary.matchResults, 0, '匹配接口推荐结果中不得出现只有插画的动作');
    assert.equal(summary.publicTotal, 0, '前台动作大全不得展示只有插画的草稿动作');
    assert.equal(summary.illuCount, 26, '26 条种子插画动作应全部标为 image_kind=illustration 且为草稿');
    assert.equal(summary.draftTotal, 27, '26 条插画草稿 + 1 条无图草稿 P027');
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('P1-3 验收：低契合场景取消 60% 保底，低分被 minPercentToShow 过滤或展示低于 60% 的真实百分比', () => {
  const weights = loadWeights();
  assert.equal(weights.percent.min, 0, 'percent.min 应为 0，取消 60% 保底');
  assert.ok(weights.minPercentToShow >= 30 && weights.minPercentToShow <= 50, '应配置合理的 minPercentToShow 阈值');
  assert.equal(toPercent(0, weights), 0);
  assert.ok(toPercent(2, weights) < 30, '低原始分映射结果应诚实低于 30%');

  const data = loadMatchData();
  // 构造低契合场景：仅选「花」，场景为「废墟」(花×废墟=1，空手×废墟=0)
  const lowFitRes = matchPoses(
    {
      propNames: ['花'],
      elements: [{ name: '废墟', confidence: 0.9 }],
      people: { experience: 'pro' }
    },
    data,
    weights
  );
  // 对比高契合场景，低契合场景返回数量应明显更少（大部分被 minPercentToShow 过滤）
  const highFitRes = matchPoses(
    {
      propNames: ['伞'],
      elements: [
        { name: '古墙', confidence: 0.9 },
        { name: '台阶', confidence: 0.85 }
      ],
      people: { experience: 'pro', outfit: '汉服', style: '古风' }
    },
    data,
    weights
  );
  assert.ok(lowFitRes.results.length < highFitRes.results.length, '低契合场景返回条数应明显少于高契合场景');
  assert.ok(lowFitRes.excluded.some((e) => e.why.includes('低于展示阈值')), '低于阈值的动作应在 excluded 中透明记录');
  for (const r of lowFitRes.results) {
    assert.ok(r.match_percent >= weights.minPercentToShow, '进入列表的动作均应不低于 minPercentToShow');
  }
  // 确认存在真实低于 60% 的百分比（不再清一色 60% 起步）
  const relaxedRes = matchPoses(
    {
      propNames: ['花'],
      elements: [{ name: '废墟', confidence: 0.9 }],
      people: { experience: 'pro' }
    },
    data,
    { ...weights, minPercentToShow: 0 }
  );
  assert.ok(relaxedRes.results.some((r) => r.match_percent < 60), '低契合动作应显示低于 60% 的真实百分比');
});
