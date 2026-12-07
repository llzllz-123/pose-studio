import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWeights } from '../src/config.js';
import { matchPoses, toPercent, FREEHAND } from '../src/services/matchEngine.js';

function makePose(overrides = {}) {
  return {
    id: 'T001',
    name: '测试动作',
    propName: FREEHAND,
    status: '可用',
    hasImage: true,
    dimension: '三次元',
    source_channel: '原创',
    work_title: '',
    character_name: '',
    fitScenes: [],
    unfitScenes: [],
    fit_styles: [],
    fit_outfits: [],
    allow_contrast: false,
    difficulty: 1,
    personal_rating: 4,
    feedback_score: 0,
    shot_type: '半身',
    focal_length: '50mm',
    posture_type: '站',
    variant_pose_id: null,
    ...overrides
  };
}

function makeData(poses, fitEntries = [], weightEntries = []) {
  return {
    poses,
    fitTable: new Map(fitEntries),
    elementWeights: new Map(weightEntries)
  };
}

test('P1-4 (1)：契合分 -1 的道具×场景组合被硬筛排除（allow_contrast=true 时保留）', () => {
  const weights = loadWeights();
  const data = makeData(
    [
      makePose({ id: 'S01', name: '常规持剑', propName: '剑', fitScenes: ['竹林'], personal_rating: 5 }),
      makePose({ id: 'S02', name: '反差街拍持剑', propName: '剑', allow_contrast: true, fitScenes: ['街道'], personal_rating: 5 }),
      makePose({ id: 'F01', name: '街角空手漫步', propName: FREEHAND, fitScenes: ['街道'], personal_rating: 5 })
    ],
    [
      ['剑|街道', -1],
      ['空手|街道', 3]
    ]
  );

  const res = matchPoses(
    {
      propNames: ['剑'],
      elements: [{ name: '街道', confidence: 0.9 }],
      people: { experience: 'pro' }
    },
    data,
    { ...weights, minPercentToShow: 0 }
  );

  const ids = res.results.map((r) => r.pose.id);
  assert.equal(ids.includes('S01'), false, '契合分 -1 的普通持剑动作必须被排除');
  assert.equal(ids.includes('S02'), true, '显式开启 allow_contrast=true 的反差动作允许保留');
  assert.equal(ids.includes('F01'), true, '无冲突的空手动作应保留');
  assert.ok(
    res.excluded.some((ex) => ex.id === 'S01' && ex.why.includes('-1')),
    '被排除的冲突动作应记录在 excluded 列表中'
  );
});

test('P1-4 (2)：同一道具在 Top10 中不超过 diversityMaxPerProp（4 个）', () => {
  const weights = loadWeights();
  // 构造 6 个超高分「伞」+ 4 个次高分「花」+ 4 个保底「空手」（3 类道具足够填满 Top10 窗口）
  const umbrellaPoses = Array.from({ length: 6 }, (_, i) =>
    makePose({
      id: `U0${i + 1}`,
      name: `高分持伞 #${i + 1}`,
      propName: '伞',
      fitScenes: ['古墙', '台阶'],
      personal_rating: 5
    })
  );
  const flowerPoses = Array.from({ length: 4 }, (_, i) =>
    makePose({
      id: `H0${i + 1}`,
      name: `持花推荐 #${i + 1}`,
      propName: '花',
      fitScenes: ['古墙'],
      personal_rating: 4
    })
  );
  const freehandPoses = Array.from({ length: 4 }, (_, i) =>
    makePose({
      id: `F0${i + 1}`,
      name: `空手保底 #${i + 1}`,
      propName: FREEHAND,
      fitScenes: ['古墙'],
      personal_rating: 4
    })
  );

  const data = makeData(
    [...umbrellaPoses, ...flowerPoses, ...freehandPoses],
    [
      ['伞|古墙', 3],
      ['伞|台阶', 3],
      ['花|古墙', 3],
      ['花|台阶', 2],
      ['空手|古墙', 3],
      ['空手|台阶', 2]
    ]
  );

  const res = matchPoses(
    {
      propNames: ['伞', '花'],
      elements: [
        { name: '古墙', confidence: 0.95 },
        { name: '台阶', confidence: 0.9 }
      ],
      people: { experience: 'pro' }
    },
    data,
    weights
  );

  assert.equal(res.results.length, 14);
  const top10 = res.results.slice(0, weights.diversityWindow);
  const umbrellaInTop10 = top10.filter((r) => r.pose.propName === '伞').length;
  assert.ok(
    umbrellaInTop10 <= 4,
    `Top10 中同一道具「伞」出现 ${umbrellaInTop10} 次，超过了上限 4（diversityMaxPerProp=${weights.diversityMaxPerProp}）`
  );
  assert.equal(umbrellaInTop10, 4, '应精确截断为 4 个同道具动作，多余的顺延到 Top10 之后');
});

test('P1-4 (3)：置信度低于 confidenceThreshold 的场景元素不参与算分也不触发冲突排除', () => {
  const weights = loadWeights();
  const data = makeData(
    [
      makePose({ id: 'P01', name: '竹林持剑', propName: '剑', fitScenes: ['竹林', '古墙'], personal_rating: 4 })
    ],
    [
      ['剑|竹林', 3],
      ['剑|古墙', 3],
      ['剑|街道', -1]
    ]
  );

  const baseRes = matchPoses(
    {
      propNames: ['剑'],
      elements: [{ name: '竹林', confidence: 0.9 }],
      people: { experience: 'pro' }
    },
    data,
    weights
  );

  // 追加一个高契合但低置信度的「古墙(0.3)」和一个 -1 冲突但低置信度的「街道(0.2)」
  const withLowConfRes = matchPoses(
    {
      propNames: ['剑'],
      elements: [
        { name: '竹林', confidence: 0.9 },
        { name: '古墙', confidence: Math.max(0.1, weights.confidenceThreshold - 0.2) },
        { name: '街道', confidence: Math.max(0.05, weights.confidenceThreshold - 0.3) }
      ],
      people: { experience: 'pro' }
    },
    data,
    weights
  );

  assert.equal(baseRes.results.length, 1);
  assert.equal(withLowConfRes.results.length, 1, '低置信度冲突元素不应触发硬筛排除');
  assert.equal(
    withLowConfRes.results[0].raw_score,
    baseRes.results[0].raw_score,
    '低于 confidenceThreshold 的场景元素不得参与算分'
  );
  assert.deepEqual(
    withLowConfRes.results[0].hits,
    ['竹林'],
    '低于 confidenceThreshold 的场景元素不得计入适配场景命中'
  );
});

test('P1-4 (4)：新手模式下难度 3 动作被惩罚并排序靠后，熟手模式不惩罚', () => {
  const weights = loadWeights();
  const data = makeData(
    [
      makePose({ id: 'D3', name: '高难腾空撑伞', propName: '伞', difficulty: 3, personal_rating: 5, fitScenes: ['古墙'] }),
      makePose({ id: 'D1', name: '新手轻松撑伞', propName: '伞', difficulty: 1, personal_rating: 4, fitScenes: ['古墙'] })
    ],
    [['伞|古墙', 3]]
  );

  const noviceRes = matchPoses(
    {
      propNames: ['伞'],
      elements: [{ name: '古墙', confidence: 0.9 }],
      people: { experience: 'novice' }
    },
    data,
    weights
  );

  assert.equal(noviceRes.results[0].pose.id, 'D1', '新手模式下难度 1 动作应排在难度 3 动作之前');
  assert.equal(noviceRes.results[1].pose.id, 'D3', '新手模式下难度 3 动作应排序靠后');
  assert.ok(
    noviceRes.results[1].breakdown.some((b) => b.value === -weights.noviceDifficulty3Penalty),
    '算分明细应体现新手难度 3 扣分'
  );

  const proRes = matchPoses(
    {
      propNames: ['伞'],
      elements: [{ name: '古墙', confidence: 0.9 }],
      people: { experience: 'pro' }
    },
    data,
    weights
  );
  assert.equal(proRes.results[0].pose.id, 'D3', '熟手模式下难度 3 动作不受惩罚，凭高个人评分排第一');
});

test('P1-4 (5)：无场景元素输入时按道具 + 个人评分排序、不报错且不返回空', () => {
  const weights = loadWeights();
  const data = makeData([
    makePose({ id: 'R3', name: '空手3星', propName: FREEHAND, personal_rating: 3 }),
    makePose({ id: 'R5', name: '持伞5星', propName: '伞', personal_rating: 5 }),
    makePose({ id: 'R4', name: '持伞4星', propName: '伞', personal_rating: 4 }),
    makePose({ id: 'OTHER', name: '未携带的剑', propName: '剑', personal_rating: 5 })
  ]);

  const resEmpty = matchPoses({ propNames: ['伞'], elements: [] }, data, weights);
  assert.deepEqual(
    resEmpty.results.map((r) => r.pose.id),
    ['R5', 'R4', 'R3'],
    '无场景元素时应按所带道具+空手并按个人评分降序排列'
  );

  const resOmitted = matchPoses({ propNames: ['伞'] }, data, weights);
  assert.equal(resOmitted.results.length, 3, '省略 elements 字段也不应报错');
});

test('P1-4 (6)：只有插画的动作绝不进入推荐（与 P0-1 联动）', () => {
  const weights = loadWeights();
  const data = makeData(
    [
      makePose({ id: 'REAL_OK', name: '真图可用动作', propName: '伞', status: '可用', hasImage: true, image_kind: 'real', fitScenes: ['古墙'], personal_rating: 5 }),
      makePose({ id: 'ILLU_FLAG', name: '插画动作（hasImage=false）', propName: '伞', status: '可用', hasImage: false, fitScenes: ['古墙'], personal_rating: 5 }),
      makePose({ id: 'ILLU_KIND', name: '插画动作（image_kind=illustration）', propName: '伞', status: '可用', hasImage: true, image_kind: 'illustration', fitScenes: ['古墙'], personal_rating: 5 }),
      makePose({
        id: 'ILLU_ARRAY',
        name: '插画动作（images 仅含插画）',
        propName: '伞',
        status: '可用',
        hasImage: true,
        images: [{ image_kind: 'illustration', is_placeholder: 1 }],
        fitScenes: ['古墙'],
        personal_rating: 5
      }),
      makePose({ id: 'DRAFT_ILLU', name: '草稿插画动作', propName: '伞', status: '草稿', hasImage: false, image_kind: 'illustration', fitScenes: ['古墙'], personal_rating: 5 })
    ],
    [['伞|古墙', 3]]
  );

  const res = matchPoses(
    {
      propNames: ['伞'],
      elements: [{ name: '古墙', confidence: 0.95 }],
      people: { experience: 'pro' }
    },
    data,
    weights
  );

  assert.deepEqual(
    res.results.map((r) => r.pose.id),
    ['REAL_OK'],
    '无论通过哪种字段标记，只有插画或草稿的动作都绝不能进入推荐列表'
  );
});

test('P1-4 (7)：空间狭窄长焦全身降权、仅真人偏好过滤二次元、诚实低百分比映射', () => {
  const weights = loadWeights();
  assert.equal(toPercent(-2, weights), 0);
  assert.equal(toPercent(0, weights), 0);
  assert.ok(toPercent(4, weights) > 0 && toPercent(4, weights) < 60);

  const data = makeData(
    [
      makePose({ id: 'WIDE', name: '35mm窄巷全身', propName: '伞', shot_type: '全身', focal_length: '35mm', fitScenes: ['巷子'], personal_rating: 5 }),
      makePose({ id: 'TELE', name: '85mm长焦全身', propName: '伞', shot_type: '全身', focal_length: '85mm', fitScenes: ['巷子'], personal_rating: 5 }),
      makePose({ id: 'ANIME', name: '二次元持伞', propName: '伞', dimension: '二次元', fitScenes: ['巷子'], personal_rating: 5 })
    ],
    [['伞|巷子', 3]]
  );

  const res = matchPoses(
    {
      propNames: ['伞'],
      elements: [{ name: '巷子', confidence: 0.9 }],
      depth: '狭窄',
      sourcePref: 'real'
    },
    data,
    weights
  );

  assert.deepEqual(res.results.map((r) => r.pose.id), ['WIDE', 'TELE'], '仅真人模式过滤二次元，狭窄空间长焦全身降权排后');
  assert.ok(res.results[0].raw_score > res.results[1].raw_score);
});
