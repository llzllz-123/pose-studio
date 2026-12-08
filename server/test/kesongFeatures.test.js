import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { createApp } from '../src/index.js';
import { getDb } from '../src/db.js';
import { getPoseDetailsBatch } from '../src/services/poseRepo.js';

function httpJson(port, method, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...extraHeaders,
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = res.headers['content-encoding'];
          if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
          else if (enc === 'gzip') buf = zlib.gunzipSync(buf);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: JSON.parse(buf.toString('utf8'))
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('可颂迁移特性验收：5维拍摄建议、投票、实景站位贴纸、智能收藏分组、批量查询与 Brotli 压缩', async () => {
  const db = getDb();
  const app = createApp();
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = srv.address();

  try {
    // 1. 批量详情查询去 N+1 验证
    const batch = getPoseDetailsBatch(['P001', 'P002', 'P004']);
    assert.equal(batch.size, 3);
    assert.ok(batch.get('P004').images.length >= 1);

    // 2. GET /api/poses/:id 返回 5 维拍摄建议与 annotations 数组
    const detailRes = await httpJson(port, 'GET', '/api/poses/P001');
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.json.shoot_guide.dimensions.length, 5);
    assert.deepEqual(
      detailRes.json.shoot_guide.dimensions.map((d) => d.key),
      ['location_guide', 'pose_prop', 'device_param', 'dress_style', 'post_light']
    );
    assert.ok(Array.isArray(detailRes.json.annotations));

    // 3. 建议投票持久化
    const voteRes = await httpJson(port, 'POST', '/api/poses/P001/guide/vote', { dimension: 'location_guide', vote: 1 });
    assert.equal(voteRes.status, 200);
    assert.ok(voteRes.json.up >= 1);

    // 4. 实景站位贴纸增查删闭环
    const annAdd = await httpJson(port, 'POST', '/api/poses/P001/annotations', {
      image_index: 0,
      kind: 'model',
      x: 42.5,
      y: 66.2,
      label: '模特侧身站位'
    });
    assert.equal(annAdd.status, 200);
    assert.equal(annAdd.json.kind, 'model');
    assert.equal(annAdd.json.label, '模特侧身站位');

    const afterAnn = await httpJson(port, 'GET', '/api/poses/P001');
    assert.ok(afterAnn.json.annotations.some((a) => a.id === annAdd.json.id));

    const annDel = await httpJson(port, 'DELETE', `/api/poses/P001/annotations/${annAdd.json.id}`);
    assert.equal(annDel.status, 200);
    assert.equal(annDel.json.ok, true);

    // 5. 智能收藏夹自动聚合
    const prevFav = db.prepare('SELECT 1 FROM favorites WHERE pose_id = ?').get('P001');
    if (!prevFav) {
      await httpJson(port, 'POST', '/api/favorites/P001');
    }
    const smart = await httpJson(port, 'GET', '/api/favorites/smart-summary');
    assert.equal(smart.status, 200);
    assert.ok(smart.json.total >= 1);
    assert.ok(smart.json.groups.props.length >= 1);
    assert.ok(smart.json.groups.shots.length >= 1);
    if (!prevFav) {
      await httpJson(port, 'DELETE', '/api/favorites/P001');
    }

    // 6. 原生 Brotli 压缩大 JSON 响应验证
    const compressed = await httpJson(port, 'GET', '/api/poses?size=40', null, { 'Accept-Encoding': 'br, gzip' });
    assert.equal(compressed.status, 200);
    assert.equal(compressed.headers['content-encoding'], 'br');
    assert.ok(Array.isArray(compressed.json.items) && compressed.json.items.length >= 20);
  } finally {
    db.prepare('DELETE FROM pose_guide_votes WHERE pose_id = ?').run('P001');
    srv.close();
  }
});

test('多用户 Wiki 众包共建、三级荣誉墙与纠错审核全闭环验收', async () => {
  const db = getDb();
  const origP001 = db.prepare('SELECT hand_detail, leg_detail FROM poses WHERE id = ?').get('P001');
  const testUserA = '测试摄影师A';
  const testUserB = '测试模特B';

  const app = createApp({ configOverride: { host: '127.0.0.1', adminPassword: '', sitePassword: '' } });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = srv.address();

  let revId;
  let corrId;
  try {
    // 1. 贡献者 A 提交 Wiki 共建修订提案
    const revSub = await httpJson(port, 'POST', '/api/poses/P001/revisions', {
      contributor_name: testUserA,
      contributor_role: '摄影师',
      patch: {
        hand_detail: '右手轻扶伞柄中段，左手自然提起裙摆一角',
        leg_detail: '后脚承重，前脚微迈半步显身姿修长'
      },
      summary: '补充实拍手部和重心细节'
    });
    assert.equal(revSub.status, 200);
    assert.equal(revSub.json.ok, true);
    revId = revSub.json.revision.id;

    // 2. 贡献者 B 提交动作纠错工单
    const corrSub = await httpJson(port, 'POST', '/api/poses/P001/corrections', {
      contributor_name: testUserB,
      contributor_role: '模特',
      reason_type: '机位焦段有误',
      detail: '狭窄古巷建议 35mm 比 85mm 更容易带出建筑纵深'
    });
    assert.equal(corrSub.status, 200);
    assert.equal(corrSub.json.ok, true);
    corrId = corrSub.json.correction.id;

    // 3. 后台队列可见待审 Diff 与待处理纠错
    const queue = await httpJson(port, 'GET', '/api/admin/wiki/queue?status=pending');
    assert.equal(queue.status, 200);
    const queuedRev = queue.json.revisions.find((r) => r.id === revId);
    assert.ok(queuedRev, '待审队列应包含刚提交的修订提案');
    assert.equal(queuedRev.diffs.length, 2);
    assert.ok(queue.json.corrections.some((c) => c.id === corrId));

    // 4. 后台采纳修订提案 -> 原子合并回主表 + 荣誉墙计分
    const revApprove = await httpJson(port, 'POST', `/api/admin/wiki/revisions/${revId}/review`, {
      action: 'approve',
      review_note: '细节很实用，采纳'
    });
    assert.equal(revApprove.status, 200);
    assert.equal(revApprove.json.status, '已采纳');
    assert.equal(revApprove.json.points_awarded, 15);
    assert.equal(revApprove.json.pose.hand_detail, '右手轻扶伞柄中段，左手自然提起裙摆一角');

    // 5. 后台确认纠错已修复 -> 奖励 +10 分
    const corrResolve = await httpJson(port, 'POST', `/api/admin/wiki/corrections/${corrId}/review`, {
      action: 'resolve',
      review_note: '已核查修正'
    });
    assert.equal(corrResolve.status, 200);
    assert.equal(corrResolve.json.status, '已修复');
    assert.equal(corrResolve.json.points_awarded, 10);

    // 6. 验证单动作荣誉墙与全站荣誉排行榜
    const poseWiki = await httpJson(port, 'GET', '/api/poses/P001/wiki');
    assert.equal(poseWiki.status, 200);
    assert.ok(poseWiki.json.completeness.percent >= 75);
    const allWall = [...poseWiki.json.honors.key_contributors, ...poseWiki.json.honors.other_contributors];
    assert.ok(allWall.some((c) => c.nickname === testUserA));
    assert.ok(allWall.some((c) => c.nickname === testUserB));

    const board = await httpJson(port, 'GET', '/api/wiki/leaderboard');
    assert.equal(board.status, 200);
    const entryA = board.json.leaderboard.find((c) => c.nickname === testUserA);
    const entryB = board.json.leaderboard.find((c) => c.nickname === testUserB);
    assert.ok(entryA && entryA.points >= 15 && entryA.accepted_revisions >= 1);
    assert.ok(entryB && entryB.points >= 10 && entryB.accepted_corrections >= 1);
  } finally {
    // 清理测试数据并还原 P001 原始字段，保证本地真实库不受污染
    db.prepare('UPDATE poses SET hand_detail = ?, leg_detail = ? WHERE id = ?').run(origP001.hand_detail, origP001.leg_detail, 'P001');
    if (revId) db.prepare('DELETE FROM pose_revisions WHERE id = ?').run(revId);
    if (corrId) db.prepare('DELETE FROM pose_corrections WHERE id = ?').run(corrId);
    db.prepare('DELETE FROM contributors WHERE nickname IN (?, ?)').run(testUserA, testUserB);
    srv.close();
  }
});
