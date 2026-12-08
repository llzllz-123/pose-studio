import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Sparkles,
  Plus,
  Check,
  ChevronDown,
  ChevronUp,
  BookmarkPlus,
  Trash2,
  Wand2,
  RefreshCw,
  SlidersHorizontal,
  Aperture,
  RotateCcw
} from 'lucide-react';
import { api, compressImageFile, extractQuickExif, prefetchPoseDetail } from '../api.js';

const MATCH_PREFS_KEY = 'pose_studio_match_prefs_v1';

const SCENE_PRESETS = [
  {
    key: 'old-town',
    label: '🏮 古镇雨巷',
    elements: [
      { name: '古墙', confidence: 0.94 },
      { name: '巷子', confidence: 0.9 },
      { name: '台阶', confidence: 0.85 }
    ],
    light: '阴天散射光',
    depth: '狭窄',
    standingPoints: ['古墙：斜靠斑驳墙面坐台阶，明暗质感极强', '巷子：优先 35mm/50mm 利用两侧墙面纵深']
  },
  {
    key: 'park-flower',
    label: '🌸 公园花树草地',
    elements: [
      { name: '花树', confidence: 0.94 },
      { name: '草地', confidence: 0.9 },
      { name: '花海', confidence: 0.85 }
    ],
    light: '顺光',
    depth: '开阔',
    standingPoints: ['花树：找低垂花枝做前景虚化，模特站在树下柔和散射光处']
  },
  {
    key: 'beach-sunset',
    label: '🌊 海边日落',
    elements: [
      { name: '沙滩', confidence: 0.95 },
      { name: '水面', confidence: 0.9 },
      { name: '岩石', confidence: 0.8 }
    ],
    light: '逆光',
    depth: '开阔',
    standingPoints: ['沙滩：贴近退潮湿沙拍倒影，日落逆光拍金色发丝光']
  },
  {
    key: 'cafe-window',
    label: '☕ 室内窗边咖啡',
    elements: [
      { name: '窗边', confidence: 0.95 },
      { name: '楼梯', confidence: 0.8 }
    ],
    light: '侧光',
    depth: '狭窄',
    standingPoints: ['窗边：关掉室内杂乱顶灯，模特侧对大窗保留自然光比']
  },
  {
    key: 'city-night',
    label: '🌃 城市夜景街角',
    elements: [
      { name: '街道', confidence: 0.94 },
      { name: '栏杆', confidence: 0.85 },
      { name: '巷子', confidence: 0.8 }
    ],
    light: '夜景灯光',
    depth: '适中',
    standingPoints: ['街道：利用霓虹车流做背景虚化，抓拍回眸或凭栏姿态']
  },
  {
    key: 'bamboo-pavilion',
    label: '🎋 竹林古建',
    elements: [
      { name: '竹林', confidence: 0.95 },
      { name: '长廊', confidence: 0.88 },
      { name: '亭子', confidence: 0.85 }
    ],
    light: '阴天散射光',
    depth: '适中',
    standingPoints: ['竹林：选竹竿疏密有致的夹道，长焦压缩纵深层次']
  }
];

const LENS_PRESETS = [
  { mm: 0, label: '不限焦段' },
  { mm: 24, label: '24mm 广角' },
  { mm: 35, label: '35mm 人文' },
  { mm: 50, label: '50mm 标头' },
  { mm: 85, label: '85mm 人像' },
  { mm: 135, label: '135mm 长焦' }
];

function loadSavedPrefs() {
  try {
    const raw = localStorage.getItem(MATCH_PREFS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseExifFocalMm(exifInfo) {
  if (!exifInfo) return 0;
  const raw = exifInfo.focalLength35 || exifInfo.focalLength || exifInfo.focal || '';
  const m = String(raw).match(/(\d{2,3})/);
  const n = m ? Number(m[1]) : 0;
  return n >= 14 && n <= 300 ? n : 0;
}

export default function MatchView({
  dicts,
  shootPoseIds,
  onOpenPose,
  onAddShootBatch,
  onSceneContextChange
}) {
  const savedPrefs = useMemo(() => loadSavedPrefs(), []);

  // —— 第 1 步状态：所带道具（硬约束，空手始终保留）+ 人物画像 + 镜头焦段（记忆上次配置） ——
  const [selectedProps, setSelectedProps] = useState(() => savedPrefs?.selectedProps || ['伞']);
  const [preferCarriedProps, setPreferCarriedProps] = useState(() => savedPrefs?.preferCarriedProps ?? true);
  const [presets, setPresets] = useState([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [people, setPeople] = useState(
    () =>
      savedPrefs?.people || {
        experience: 'novice',
        outfit: '汉服',
        style: '古风'
      }
  );
  const [sourcePref, setSourcePref] = useState(() => savedPrefs?.sourcePref || 'all');
  const [lensMm, setLensMm] = useState(() => Number(savedPrefs?.lensMm || 0));
  const [showProfilePanel, setShowProfilePanel] = useState(false);

  // —— 第 2 步状态：现场环境照识别 + 一键场景套餐 + 手动增删场景元素 ——
  const fileRef = useRef(null);
  const [recognizing, setRecognizing] = useState(false);
  const [sceneImage, setSceneImage] = useState('');
  const [sceneExif, setSceneExif] = useState(null);
  const [sceneNotice, setSceneNotice] = useState('');
  const [elements, setElements] = useState([
    { name: '古墙', confidence: 0.94 },
    { name: '台阶', confidence: 0.88 }
  ]);
  const [light, setLight] = useState('阴天散射光');
  const [depth, setDepth] = useState('适中');
  const [avoidGroundPostures, setAvoidGroundPostures] = useState(false);
  const [standingPoints, setStandingPoints] = useState(['古墙：斜靠斑驳墙面坐台阶，明暗质感极强']);
  const [showScenePicker, setShowScenePicker] = useState(false);

  // —— 第 3 步状态：确定性规则算分结果 + 同场景换一批 + 放宽挽救 ——
  const [polishReason, setPolishReason] = useState(false);
  const [skipInShootList, setSkipInShootList] = useState(false);
  const [rotatedExcludeIds, setRotatedExcludeIds] = useState([]);
  const [relaxedThreshold, setRelaxedThreshold] = useState(false);
  const [matching, setMatching] = useState(false);
  const [matchResp, setMatchResp] = useState({ items: [], excluded: [], totalCandidates: 0, rhythmSummary: null });
  const [expandedId, setExpandedId] = useState(null);
  const [applyToast, setApplyToast] = useState('');

  useEffect(() => {
    api('/api/prop-presets').then(setPresets).catch(() => {});
  }, []);

  // 持久化常用外拍配置，下次打开无需重复勾选
  useEffect(() => {
    try {
      localStorage.setItem(
        MATCH_PREFS_KEY,
        JSON.stringify({ selectedProps, preferCarriedProps, people, sourcePref, lensMm })
      );
    } catch {
      // ignore quota error
    }
  }, [selectedProps, preferCarriedProps, people, sourcePref, lensMm]);

  // 输入条件变化时重置「换一批」轮换记录与临时放宽开关
  useEffect(() => {
    setRotatedExcludeIds([]);
    setRelaxedThreshold(false);
  }, [selectedProps, elements, people, sourcePref, light, depth, lensMm, preferCarriedProps, avoidGroundPostures]);

  // 同步当前场景上下文给详情打分归因使用
  useEffect(() => {
    onSceneContextChange?.(elements.map((e) => e.name));
  }, [elements]);

  const effectiveExcludeIds = useMemo(() => {
    const set = new Set(rotatedExcludeIds);
    if (skipInShootList && shootPoseIds) {
      for (const id of shootPoseIds) set.add(id);
    }
    return [...set];
  }, [rotatedExcludeIds, skipInShootList, shootPoseIds]);

  // 任何输入变化自动重算确定性规则排序（0ms 幻觉，秒出结果）
  useEffect(() => {
    let cancelled = false;
    setMatching(true);
    api('/api/match', {
      method: 'POST',
      body: {
        propNames: selectedProps,
        elements,
        people,
        sourcePref,
        light,
        depth,
        lensMm,
        preferCarriedProps,
        avoidGroundPostures,
        excludePoseIds: effectiveExcludeIds,
        relaxedMinPercent: relaxedThreshold ? 0 : undefined,
        polish: polishReason
      }
    })
      .then((res) => {
        if (!cancelled) setMatchResp(res);
      })
      .finally(() => {
        if (!cancelled) setMatching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectedProps,
    elements,
    people,
    sourcePref,
    light,
    depth,
    lensMm,
    preferCarriedProps,
    avoidGroundPostures,
    effectiveExcludeIds,
    relaxedThreshold,
    polishReason
  ]);

  function toggleProp(name) {
    if (name === '空手') return; // 空手通用动作始终保留
    setSelectedProps((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  async function handleSavePreset() {
    const title = newPresetName.trim();
    if (!title) return;
    const saved = await api('/api/prop-presets', {
      method: 'POST',
      body: { name: title, prop_names: selectedProps }
    });
    setPresets((p) => [...p, saved]);
    setNewPresetName('');
  }

  async function handleDeletePreset(id) {
    await api(`/api/prop-presets/${id}`, { method: 'DELETE' });
    setPresets((p) => p.filter((x) => x.id !== id));
  }

  function applyScenePreset(preset) {
    setElements(preset.elements);
    setLight(preset.light);
    setDepth(preset.depth);
    setStandingPoints(preset.standingPoints);
    setSceneNotice(`已套用场景套餐「${preset.label}」，可根据实景微调下方标签`);
  }

  async function handleSceneUpload(e) {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    setRecognizing(true);
    setSceneNotice('');
    try {
      // 压缩上传前先提取原图 EXIF（焦距/光圈/机型/GPS 机位坐标）
      const [exifInfo, compressed] = await Promise.all([
        extractQuickExif(rawFile),
        compressImageFile(rawFile, 1280, 0.82)
      ]);
      const validExif = exifInfo?.hasExif ? exifInfo : null;
      setSceneExif(validExif);
      const detectedMm = parseExifFocalMm(validExif);
      if (detectedMm > 0) {
        setLensMm(detectedMm);
      }

      const fd = new FormData();
      fd.append('image', compressed);
      const res = await api('/api/scene/recognize', { method: 'POST', body: fd });
      setSceneImage(res.scene_image || '');
      if (res.elements?.length) setElements(res.elements);
      if (res.light) setLight(res.light);
      if (res.depth) setDepth(res.depth);
      if (res.ground_usable === false) {
        setAvoidGroundPostures(true);
      }
      if (res.standing_points?.length) setStandingPoints(res.standing_points);
      if (res.style_guess?.[0]) setPeople((p) => ({ ...p, style: res.style_guess[0] }));

      const tips = [];
      if (detectedMm > 0) tips.push(`已自动读取照片 EXIF 焦段 ${detectedMm}mm 并参与匹配`);
      if (res.ground_usable === false) tips.push('检测到地面不便坐卧，已自动过滤坐/跪姿');
      if (res.degraded) {
        tips.push(res.message || '可直接点选下方一键场景套餐或手动勾选场景标签');
        setShowScenePicker(true);
      }
      if (tips.length) setSceneNotice(tips.join('；'));
    } catch (err) {
      setSceneNotice(`上传识别失败（${err.message}），可直接点选下方场景套餐或手动选标签`);
      setShowScenePicker(true);
    } finally {
      setRecognizing(false);
      e.target.value = '';
    }
  }

  function toggleSceneElement(name) {
    setElements((prev) => {
      const exists = prev.some((e) => e.name === name);
      if (exists) return prev.filter((e) => e.name !== name);
      return [...prev, { name, confidence: 0.9 }];
    });
  }

  function handleRotateBatch() {
    if (!matchResp.items.length) {
      setRotatedExcludeIds([]);
      return;
    }
    const batchIds = matchResp.items.slice(0, 6).map((it) => it.pose_id);
    if (matchResp.totalCandidates <= 6) {
      // 剩余不足一轮时自动从头循环，并提示用户
      setRotatedExcludeIds([]);
      setApplyToast('已展示完本场景全部高契合姿势，已从头重新轮换');
      setTimeout(() => setApplyToast(''), 2200);
      return;
    }
    setRotatedExcludeIds((prev) => [...new Set([...prev, ...batchIds])]);
    setApplyToast(`已跳过上一组 ${batchIds.length} 个姿势，换出新一批推荐！`);
    setTimeout(() => setApplyToast(''), 2000);
  }

  async function handleApplyTopPoses(count = 6) {
    const targetItems = matchResp.items.slice(0, count);
    if (!targetItems.length) return;
    const matchMap = {};
    for (const it of targetItems) matchMap[it.pose_id] = it.match_percent;
    await onAddShootBatch({
      pose_ids: targetItems.map((it) => it.pose_id),
      match_map: matchMap,
      scene_image_path: sceneImage,
      scene: { elements, light, depth, standingPoints, exif: sceneExif, lensMm },
      props: selectedProps,
      people
    });
    setApplyToast(`已将前 ${targetItems.length} 个高契合姿势一键套用至「待拍清单」！`);
    setTimeout(() => setApplyToast(''), 2600);
  }

  // 分类排除列表：冲突/地面限制 vs 契合度低于阈值
  const excludedGroups = useMemo(() => {
    const conflict = [];
    const lowFit = [];
    for (const ex of matchResp.excluded || []) {
      if (ex.category === 'low_fit') lowFit.push(ex);
      else if (ex.category === 'conflict' || ex.category === 'ground') conflict.push(ex);
    }
    return { conflict, lowFit };
  }, [matchResp.excluded]);

  const rhythmText = useMemo(() => {
    const shots = matchResp.rhythmSummary?.shots;
    if (!shots) return '';
    return Object.entries(shots)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k} ${n}`)
      .join(' · ');
  }, [matchResp.rhythmSummary]);

  const profileSummary = [
    people.experience === 'novice' ? '🌱 新手' : '💃 熟手',
    people.outfit || '不限穿搭',
    people.style || '不限风格',
    lensMm > 0 ? `📷 ${lensMm}mm` : '焦段不限',
    sourcePref === 'real' ? '仅真人' : sourcePref === 'anime' ? '番剧优先' : '全图源'
  ].join(' · ');

  return (
    <div className="space-y-3.5 pb-28">
      {/* —— 第 1 步：选道具（硬约束）+ 紧凑人物/焦段摘要条（首屏一屏可达拍照按钮） —— */}
      <section className="rounded-[20px] bg-white border border-[#EFEAE2] p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="font-semibold text-sm text-[#221F1D]">今日所带道具</h3>
            <span className="text-[11px] text-[#8A817A] hidden sm:inline">（没带自动硬筛 · 空手常驻）</span>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5E554E] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={preferCarriedProps}
              onChange={(e) => setPreferCarriedProps(e.target.checked)}
              className="accent-[#E8554D]"
            />
            优先发挥所带道具
          </label>
        </div>

        {/* 常带道具组合快捷包 */}
        {presets.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-[#8A817A] shrink-0">常带包：</span>
            {presets.map((pr) => (
              <div key={pr.id} className="inline-flex items-center rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedProps(pr.prop_names)}
                  className="px-2.5 py-1 hover:text-[#E8554D] font-medium"
                >
                  {pr.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeletePreset(pr.id)}
                  title="删除该组合"
                  className="pr-2 text-[#9E948B] hover:text-[#E8554D]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 道具字典多选胶囊 */}
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          {(dicts.props || []).map((p) => {
            const isFreehand = p.name === '空手';
            const checked = isFreehand || selectedProps.includes(p.name);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggleProp(p.name)}
                className={`min-h-[38px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1 border transition-all ${
                  checked
                    ? 'bg-[#E8554D] text-white border-[#E8554D] shadow-2xs'
                    : 'bg-[#FAF7F2] text-[#4A433D] border-[#E7DFD4] hover:border-[#E8554D]/50'
                }`}
              >
                {checked && <Check className="w-3.5 h-3.5" />}
                {p.name}
                {isFreehand && <span className="text-[10px] opacity-85">常驻</span>}
              </button>
            );
          })}
        </div>

        {/* 一行紧凑摘要条：模特经验 / 穿搭 / 风格 / 镜头焦段（默认折叠省出首屏空间） */}
        <div className="pt-2 border-t border-[#F3EEE6]">
          <button
            type="button"
            onClick={() => setShowProfilePanel((v) => !v)}
            className="w-full min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] hover:bg-[#F3ECE2] border border-[#EAE2D7] flex items-center justify-between gap-2 text-xs text-left transition-colors"
          >
            <span className="flex items-center gap-1.5 min-w-0 truncate text-[#3B3531] font-medium">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#E8554D] shrink-0" />
              <span className="truncate">{profileSummary}</span>
            </span>
            <span className="text-[11px] text-[#E8554D] font-semibold inline-flex items-center gap-0.5 shrink-0">
              {showProfilePanel ? '收起设置' : '调整穿搭/镜头'}
              {showProfilePanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>

          {showProfilePanel && (
            <div className="mt-3 space-y-3 text-xs animate-soft-in">
              {/* 镜头焦段选择（可由拍照 EXIF 自动带入，也可手动点选） */}
              <div className="space-y-1.5">
                <span className="font-semibold text-[#5E554E] inline-flex items-center gap-1">
                  <Aperture className="w-3.5 h-3.5 text-[#E8554D]" /> 当前镜头焦段（拍照时自动读 EXIF，也可手选）
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {LENS_PRESETS.map((lp) => (
                    <button
                      key={lp.mm}
                      type="button"
                      onClick={() => setLensMm(lp.mm)}
                      className={`min-h-[34px] px-2.5 rounded-full border ${
                        lensMm === lp.mm
                          ? 'bg-[#221F1D] text-white border-[#221F1D] font-semibold'
                          : 'bg-[#FAF7F2] text-[#4A433D] border-[#E7DFD4]'
                      }`}
                    >
                      {lp.label}
                    </button>
                  ))}
                  {lensMm > 0 && !LENS_PRESETS.some((l) => l.mm === lensMm) && (
                    <span className="min-h-[34px] px-2.5 rounded-full bg-[#E8554D] text-white inline-flex items-center font-semibold">
                      EXIF {lensMm}mm
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="font-semibold text-[#5E554E]">模特拍摄经验</span>
                  <div className="flex gap-2">
                    {[
                      ['novice', '🌱 新手素模（难度3自动降权）'],
                      ['pro', '💃 表现力熟手']
                    ].map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setPeople((p) => ({ ...p, experience: k }))}
                        className={`flex-1 min-h-[36px] px-2.5 rounded-full border font-medium ${
                          people.experience === k ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-[#FAF7F2] text-[#4A433D] border-[#E7DFD4]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="font-semibold text-[#5E554E]">参考图源偏好</span>
                  <div className="flex gap-1.5">
                    {[
                      ['all', '全部图源'],
                      ['real', '仅真人实拍'],
                      ['anime', '✨ 番剧优先']
                    ].map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setSourcePref(k)}
                        className={`flex-1 min-h-[36px] px-2 rounded-full border font-medium ${
                          sourcePref === k ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-[#FAF7F2] text-[#4A433D] border-[#E7DFD4]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="font-semibold text-[#5E554E]">今日穿搭（支持同义词自动归并）</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(dicts.options?.outfits || []).map((o) => (
                      <button
                        key={o}
                        type="button"
                        onClick={() => setPeople((p) => ({ ...p, outfit: p.outfit === o ? '' : o }))}
                        className={`min-h-[34px] px-2.5 rounded-full border ${
                          people.outfit === o ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-[#FAF7F2] border-[#E7DFD4]'
                        }`}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="font-semibold text-[#5E554E]">期望影调风格</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(dicts.options?.styles || []).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setPeople((p) => ({ ...p, style: p.style === st ? '' : st }))}
                        className={`min-h-[34px] px-2.5 rounded-full border ${
                          people.style === st ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-[#FAF7F2] border-[#E7DFD4]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 保存当前勾选为常带道具组合 */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="把当前道具存为常带组合（如：周六森系包）"
                  className="flex-1 min-h-[36px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs focus:outline-none focus:border-[#E8554D]"
                />
                <button
                  type="button"
                  onClick={handleSavePreset}
                  className="min-h-[36px] px-3.5 rounded-full bg-[#FAF7F2] hover:bg-[#EFE9DF] border border-[#E5DDD2] text-xs font-medium inline-flex items-center gap-1"
                >
                  <BookmarkPlus className="w-3.5 h-3.5 text-[#E8554D]" /> 存组合
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* —— 第 2 步：拍/传环境照识别场景 + 6 个高频一键场景套餐 + 手动修正 —— */}
      <section className="rounded-[20px] bg-white border border-[#EFEAE2] overflow-hidden">
        {sceneImage && (
          <div className="relative h-44 w-full bg-[#221F1D]">
            <img src={sceneImage} alt="现场环境照" className="w-full h-full object-cover opacity-90" />
            <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
              <span className="px-2.5 py-1 rounded-full text-xs bg-black/55 text-white">
                📍 当前实拍环境照
              </span>
              {sceneExif?.hasExif && (
                <span className="px-2.5 py-1 rounded-full text-[11px] bg-black/60 text-white">
                  📷 {[sceneExif.camera, sceneExif.focalLength35 || sceneExif.focalLength, sceneExif.aperture].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">2</span>
              <h3 className="font-semibold text-sm text-[#221F1D]">现场环境（拍照秒识 / 一键套用场景）</h3>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleSceneUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={recognizing}
                className="min-h-[42px] px-4 rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                {recognizing ? '识别场景中…' : '拍/传现场环境照'}
              </button>
              <button
                type="button"
                onClick={() => setShowScenePicker((v) => !v)}
                className="min-h-[42px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium"
              >
                {showScenePicker ? '收起词表' : '+ 手动词表'}
              </button>
            </div>
          </div>

          {/* 弱网 / 无 Key 救场：6 个高频外拍一键场景套餐 */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-[#8A817A] shrink-0">一键场景：</span>
            {SCENE_PRESETS.map((sp) => (
              <button
                key={sp.key}
                type="button"
                onClick={() => applyScenePreset(sp)}
                className="min-h-[32px] px-2.5 rounded-full bg-[#FAF7F2] hover:bg-[#FFF1F0] border border-[#E7DFD4] hover:border-[#E8554D] text-[11px] font-medium text-[#3B3531] whitespace-nowrap transition-colors shrink-0"
              >
                {sp.label}
              </button>
            ))}
          </div>

          {recognizing && (
            <div className="flex gap-2 py-1">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-8 w-24 rounded-full bg-[#F0EAE1] animate-pulse" />
              ))}
            </div>
          )}

          {sceneNotice && (
            <div className="rounded-xl bg-[#FFF8F1] border border-[#F3DEC3] px-3 py-2 text-xs text-[#7C5828]">{sceneNotice}</div>
          )}

          {/* 已生效的场景元素胶囊 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {elements.length === 0 ? (
              <span className="text-xs text-[#8A817A]">未选场景元素（当前按所带道具与个人评分排序，可点上方一键场景或手动词表）</span>
            ) : (
              <>
                {elements.map((el) => (
                  <button
                    key={el.name}
                    type="button"
                    onClick={() => toggleSceneElement(el.name)}
                    className="min-h-[34px] px-3 rounded-full bg-[#FAF7F2] border border-[#E8554D]/45 text-xs font-semibold text-[#221F1D] inline-flex items-center gap-1.5 animate-soft-in"
                  >
                    <span>{el.name}</span>
                    <span className="text-[10px] text-[#E8554D]">{Math.round((el.confidence ?? 0.9) * 100)}%</span>
                    <span className="text-[#9E948B]">×</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setElements([])}
                  className="text-[11px] text-[#8A817A] hover:text-[#E8554D] px-2 py-1"
                >
                  清空元素
                </button>
              </>
            )}
          </div>

          {/* 手动点选全部 26 个受控场景元素词表 */}
          {showScenePicker && (
            <div className="rounded-[16px] bg-[#FAF7F2] p-3 border border-[#ECE5DB] space-y-2">
              <div className="text-[11px] font-semibold text-[#6E655E]">受控场景元素字典（点击增删，立即重算排序）：</div>
              <div className="flex flex-wrap gap-1.5">
                {(dicts.scenes || []).map((sc) => {
                  const on = elements.some((e) => e.name === sc.name);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => toggleSceneElement(sc.name)}
                      className={`min-h-[34px] px-2.5 rounded-full text-xs border transition-colors ${
                        on ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#4A433D] border-[#E5DDD2]'
                      }`}
                    >
                      {sc.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 现场光线 / 空间纵深 / 地面防湿开关 / 站位提示条 */}
          <div className="rounded-[16px] bg-[#FAF7F2] px-3 py-2.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#5E554E]">☀️ 光线：</span>
              <select
                value={light}
                onChange={(e) => setLight(e.target.value)}
                className="bg-white border border-[#E5DDD2] rounded-full px-2.5 py-1 text-xs"
              >
                {(dicts.options?.lights || []).map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>

              <span className="font-semibold text-[#5E554E]">📐 纵深：</span>
              <select
                value={depth}
                onChange={(e) => setDepth(e.target.value)}
                className="bg-white border border-[#E5DDD2] rounded-full px-2.5 py-1 text-xs"
              >
                {(dicts.options?.depths || []).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 ml-auto text-[11px] font-medium text-[#5E554E] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={avoidGroundPostures}
                  onChange={(e) => setAvoidGroundPostures(e.target.checked)}
                  className="accent-[#E8554D]"
                />
                地面湿/避开坐跪姿
              </label>
            </div>

            {standingPoints?.[0] && (
              <div className="text-[11px] text-[#6E655E]">💡 站位提示：{standingPoints.join('；')}</div>
            )}
          </div>
        </div>
      </section>

      {/* —— 第 3 步：规则算分排序结果列表（含成片节奏、同场景换一批、少结果一键挽救） —— */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1 flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="font-editorial text-base font-bold text-[#221F1D]">
              匹配推荐（{matchResp.items.length} / {matchResp.totalCandidates}{matching ? ' · 重算中…' : ''}）
            </h3>
            {rhythmText && (
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white border border-[#EAE2D7] text-[#6E655E]">
                前6组节奏：{rhythmText}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={handleRotateBatch}
              disabled={matching}
              className="min-h-[34px] px-3 rounded-full bg-white hover:bg-[#FFF1F0] border border-[#E5DDD2] hover:border-[#E8554D] text-[#3B3531] hover:text-[#E8554D] text-xs font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${matching ? 'animate-spin' : ''}`} />
              同场景换一批
            </button>

            <button
              type="button"
              onClick={() => setSkipInShootList((v) => !v)}
              className={`min-h-[34px] px-3 rounded-full text-xs border transition-colors ${
                skipInShootList ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-white text-[#6E655E] border-[#E5DDD2]'
              }`}
            >
              {skipInShootList ? '已隐藏待拍中动作' : '跳过待拍中'}
            </button>

            <button
              type="button"
              onClick={() => setPolishReason((v) => !v)}
              className={`min-h-[34px] px-3 rounded-full text-xs border inline-flex items-center gap-1 ${
                polishReason ? 'bg-[#FFF1F0] text-[#E8554D] border-[#E8554D]' : 'bg-white text-[#6E655E] border-[#E5DDD2]'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              {polishReason ? 'AI 润色已开' : '确定性理由'}
            </button>
          </div>
        </div>

        {/* 少结果（<3）一键放宽挽救条，避免外拍现场冷场 */}
        {!matching && matchResp.items.length < 3 && (
          <div className="rounded-[18px] bg-[#FFF8F1] border border-[#F2D5B0] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#7C5828] font-medium">
              {matchResp.items.length === 0
                ? '当前严格条件下没有高契合动作（已过滤低契合或冲突动作），可一键放宽条件挽救：'
                : '当前结果偏少，可以尝试放宽部分筛选条件获取更多备选姿势：'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {!relaxedThreshold && (
                <button
                  type="button"
                  onClick={() => setRelaxedThreshold(true)}
                  className="min-h-[32px] px-3 rounded-full bg-[#E8554D] text-white font-semibold"
                >
                  放宽匹配阈值查看全部
                </button>
              )}
              {(people.outfit || people.style) && (
                <button
                  type="button"
                  onClick={() => setPeople((p) => ({ ...p, outfit: '', style: '' }))}
                  className="min-h-[32px] px-3 rounded-full bg-white border border-[#E5DDD2] text-[#3B3531] font-medium"
                >
                  清除穿搭/风格限制
                </button>
              )}
              {rotatedExcludeIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRotatedExcludeIds([])}
                  className="min-h-[32px] px-3 rounded-full bg-white border border-[#E5DDD2] text-[#3B3531] font-medium inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> 恢复已换过的姿势
                </button>
              )}
            </div>
          </div>
        )}

        {/* 纵向白色圆角结果卡片列表 */}
        <div className="space-y-3">
          {matchResp.items.map((item, idx) => {
            const p = item.pose;
            if (!p) return null;
            const expanded = expandedId === item.pose_id;
            const inList = shootPoseIds.has(item.pose_id);
            return (
              <div
                key={item.pose_id}
                className="rounded-[20px] bg-white border border-[#EFEAE2] p-3.5 shadow-[0_2px_12px_rgba(34,31,29,0.04)] space-y-2.5"
              >
                <div
                  className="flex gap-3.5"
                  onPointerDown={() => prefetchPoseDetail(p)}
                  onMouseEnter={() => prefetchPoseDetail(p)}
                  onClick={() => onOpenPose(item.pose_id, p)}
                >
                  <div className="relative w-24 h-32 sm:w-28 sm:h-36 rounded-[14px] overflow-hidden bg-[#F2ECE4] shrink-0 cursor-pointer">
                    {p.cover?.thumb && <img src={p.cover.thumb} alt={p.name} loading="lazy" className="w-full h-full object-cover" />}
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-black/55 text-white">
                      #{idx + 1}
                    </span>
                    {p.cover?.dimension === '二次元' && (
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] bg-white/90 text-[#5B4FCF] font-medium">
                        二次元
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col justify-between cursor-pointer">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="font-editorial text-[16px] font-bold text-[#221F1D] leading-snug">{p.name}</h4>
                        <span className="shrink-0 px-2.5 py-1 rounded-full text-xs font-bold bg-[#E8554D] text-white">
                          {item.match_percent}% 匹配
                        </span>
                      </div>

                      <p className="mt-1 text-xs text-[#E8554D] font-medium">{item.reason}</p>
                      <p className="mt-1.5 text-[13px] text-[#2B2623] font-medium line-clamp-2 bg-[#FAF7F2] rounded-xl px-2.5 py-1.5">
                        🗣️ “{p.model_directive}”
                      </p>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7A716A]">
                      <div className="flex flex-wrap gap-1.5">
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F1EB] text-[#3B3531] font-medium">{p.prop}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            item.lens_hit ? 'bg-[#E8F5E9] text-[#2E7D32] font-semibold' : 'bg-[#F5F1EB]'
                          }`}
                        >
                          {item.lens_hit ? `📷 ${p.focal_length} 吻合` : p.focal_length}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F1EB]">{p.shot_type}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F1EB]">{p.posture_type}</span>
                        {item.variant && <span className="px-2 py-0.5 rounded-full bg-[#FFF4F2] text-[#B93830]">变体：{item.variant.name}</span>}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 底部：展开手算核对明细 + 单独加入清单 */}
                <div className="pt-2 border-t border-[#F5F1EB] flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : item.pose_id)}
                    className="inline-flex items-center gap-1 text-[#7A716A] hover:text-[#221F1D]"
                  >
                    {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    规则算分依据：原始总分 <b>{item.raw_score}</b>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onAddShootBatch({
                        pose_ids: [item.pose_id],
                        match_map: { [item.pose_id]: item.match_percent },
                        scene_image_path: sceneImage,
                        scene: { elements, light, depth, standingPoints, exif: sceneExif, lensMm },
                        props: selectedProps,
                        people
                      })
                    }
                    className={`min-h-[34px] px-3 rounded-full font-medium inline-flex items-center gap-1 ${
                      inList ? 'bg-[#FFF1F0] text-[#E8554D]' : 'bg-[#FAF7F2] text-[#221F1D] hover:bg-[#E8554D] hover:text-white'
                    }`}
                  >
                    {inList ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    {inList ? '已在待拍清单' : '加入待拍'}
                  </button>
                </div>

                {expanded && (
                  <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs space-y-1 text-[#4A433D]">
                    {item.breakdown.map((b, i) => (
                      <div key={i} className="flex justify-between gap-2">
                        <span>{b.label}</span>
                        <span className="font-mono font-semibold shrink-0">{b.value >= 0 ? `+${b.value}` : b.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 分类透明排除公示：场景冲突/地面限制 vs 低契合度过滤 */}
        {(excludedGroups.conflict.length > 0 || excludedGroups.lowFit.length > 0) && (
          <div className="space-y-2">
            {excludedGroups.conflict.length > 0 && (
              <details className="rounded-[16px] bg-[#FFF8F6] border border-[#F2D5D0] p-3 text-xs text-[#7C3A33]">
                <summary className="cursor-pointer font-medium">
                  ⛔ 已按硬约束排除 {excludedGroups.conflict.length} 个冲突 / 地面不宜动作（点击查看原因）
                </summary>
                <ul className="mt-2 space-y-1 pl-4 list-disc">
                  {excludedGroups.conflict.slice(0, 30).map((ex) => (
                    <li key={ex.id}>
                      <b>{ex.name}</b>：{ex.why}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {excludedGroups.lowFit.length > 0 && (
              <details className="rounded-[16px] bg-[#FAF7F2] border border-[#EAE2D7] p-3 text-xs text-[#6E655E]">
                <summary className="cursor-pointer font-medium">
                  📉 已过滤 {excludedGroups.lowFit.length} 个低契合度动作（低于推荐阈值，点击查看或放宽）
                </summary>
                <ul className="mt-2 space-y-1 pl-4 list-disc">
                  {excludedGroups.lowFit.slice(0, 30).map((ex) => (
                    <li key={ex.id}>
                      <b>{ex.name}</b>：{ex.why}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>

      {/* 底部主操作悬浮条：一键套用前 N 个高契合姿势 */}
      {matchResp.items.length > 0 && (
        <div className="fixed bottom-16 sm:bottom-4 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-2rem)] max-w-xl">
          <button
            type="button"
            onClick={() => handleApplyTopPoses(Math.min(6, matchResp.items.length))}
            className="w-full min-h-[48px] rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white text-sm font-bold shadow-[0_8px_24px_rgba(232,85,77,0.38)] flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            一键套用前 {Math.min(6, matchResp.items.length)} 个高契合姿势（加入本次待拍清单）
          </button>
        </div>
      )}

      {applyToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-black/85 text-white text-xs shadow-lg">
          {applyToast}
        </div>
      )}
    </div>
  );
}
