import React, { useEffect, useRef, useState } from 'react';
import { Camera, Sparkles, Plus, Check, ChevronDown, ChevronUp, BookmarkPlus, Trash2, Wand2 } from 'lucide-react';
import { api, compressImageFile, extractQuickExif, prefetchPoseDetail } from '../api.js';

export default function MatchView({
  dicts,
  shootPoseIds,
  onOpenPose,
  onAddShootBatch,
  onSceneContextChange
}) {
  // —— 第 1 步状态：所带道具（硬约束，空手始终保留）+ 人物三维属性 ——
  const [selectedProps, setSelectedProps] = useState(['伞']);
  const [presets, setPresets] = useState([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [people, setPeople] = useState({
    experience: 'novice',
    outfit: '汉服',
    style: '古风'
  });
  const [sourcePref, setSourcePref] = useState('all');

  // —— 第 2 步状态：现场环境照识别 & 手动增删场景元素标签 ——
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
  const [standingPoints, setStandingPoints] = useState(['古墙：斜靠斑驳墙面坐台阶，明暗质感极强']);
  const [showScenePicker, setShowScenePicker] = useState(false);

  // —— 第 3 步状态：确定性规则算分结果 ——
  const [polishReason, setPolishReason] = useState(false);
  const [matching, setMatching] = useState(false);
  const [matchResp, setMatchResp] = useState({ items: [], excluded: [], totalCandidates: 0 });
  const [expandedId, setExpandedId] = useState(null);
  const [applyToast, setApplyToast] = useState('');

  useEffect(() => {
    api('/api/prop-presets').then(setPresets).catch(() => {});
  }, []);

  // 同步当前场景上下文给详情打分归因使用
  useEffect(() => {
    onSceneContextChange?.(elements.map((e) => e.name));
  }, [elements]);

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
  }, [selectedProps, elements, people, sourcePref, light, depth, polishReason]);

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

  async function handleSceneUpload(e) {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    setRecognizing(true);
    setSceneNotice('');
    try {
      // 借鉴可颂 SPCreateMapImageLocationExp：压缩上传前先提取原图 EXIF（焦距/光圈/机型/GPS 机位坐标）
      const [exifInfo, compressed] = await Promise.all([
        extractQuickExif(rawFile),
        compressImageFile(rawFile, 1280, 0.82)
      ]);
      setSceneExif(exifInfo?.hasExif ? exifInfo : null);
      const fd = new FormData();
      fd.append('image', compressed);
      const res = await api('/api/scene/recognize', { method: 'POST', body: fd });
      setSceneImage(res.scene_image || '');
      if (res.elements?.length) setElements(res.elements);
      if (res.light) setLight(res.light);
      if (res.depth) setDepth(res.depth);
      if (res.standing_points?.length) setStandingPoints(res.standing_points);
      if (res.style_guess?.[0]) setPeople((p) => ({ ...p, style: res.style_guess[0] }));
      if (res.degraded) {
        setSceneNotice(res.message || '请手动点选下方现场元素标签');
        setShowScenePicker(true);
      }
    } catch (err) {
      setSceneNotice(`上传识别失败（${err.message}），已切换为手动选场景标签`);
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

  async function handleApplyTopPoses(count = 6) {
    const targetItems = matchResp.items.slice(0, count);
    if (!targetItems.length) return;
    const matchMap = {};
    for (const it of targetItems) matchMap[it.pose_id] = it.match_percent;
    await onAddShootBatch({
      pose_ids: targetItems.map((it) => it.pose_id),
      match_map: matchMap,
      scene_image_path: sceneImage,
      scene: { elements, light, depth, standingPoints, exif: sceneExif },
      props: selectedProps,
      people
    });
    setApplyToast(`已将前 ${targetItems.length} 个高契合姿势一键套用至「待拍清单」！`);
    setTimeout(() => setApplyToast(''), 2600);
  }

  return (
    <div className="space-y-4 pb-28">
      {/* 流程说明顶栏 */}
      <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-1">
        <div className="flex items-center justify-between">
          <h2 className="font-editorial text-lg font-bold text-[#221F1D]">人物 × 道具 × 环境 实景匹配</h2>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#7A716A] font-medium">
            确定性规则算分 · 零编造动作
          </span>
        </div>
        <p className="text-xs text-[#6E655E]">严格按实战顺序：① 选所带道具与模特穿搭 → ② 拍环境照识场景（可手改） → ③ 按契合度指挥拍摄</p>
      </div>

      {/* —— 第 1 步：选道具（硬约束）+ 人物画像 —— */}
      <section className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="font-semibold text-sm text-[#221F1D]">今天带了哪些道具？（没带的道具自动硬筛排除）</h3>
          </div>
          <span className="text-[11px] text-[#8A817A]">「空手」通用动作始终保留</span>
        </div>

        {/* 常带道具组合快捷包 */}
        {presets.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-[#8A817A] shrink-0">常带包：</span>
            {presets.map((pr) => (
              <div key={pr.id} className="inline-flex items-center rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedProps(pr.prop_names)}
                  className="px-3 py-1 hover:text-[#E8554D] font-medium"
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
        <div className="flex flex-wrap gap-2">
          {(dicts.props || []).map((p) => {
            const isFreehand = p.name === '空手';
            const checked = isFreehand || selectedProps.includes(p.name);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggleProp(p.name)}
                className={`min-h-[42px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-all ${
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

        {/* 保存当前勾选为常带道具组合 */}
        <div className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            placeholder="把当前道具存为常带组合（如：周六森系包）"
            className="flex-1 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs focus:outline-none focus:border-[#E8554D]"
          />
          <button
            type="button"
            onClick={handleSavePreset}
            className="min-h-[38px] px-3.5 rounded-full bg-[#FAF7F2] hover:bg-[#EFE9DF] border border-[#E5DDD2] text-xs font-medium inline-flex items-center gap-1"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-[#E8554D]" /> 存组合
          </button>
        </div>

        {/* 人物维度（模特经验 + 今日穿搭 + 风格偏好 + 图源偏好） */}
        <div className="pt-3 border-t border-[#F3EEE6] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <span className="font-semibold text-[#5E554E]">模特拍摄经验</span>
            <div className="flex gap-2">
              {[
                ['novice', '🌱 新手素模（高难动作自动 -3 降权）'],
                ['pro', '💃 表现力熟手']
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPeople((p) => ({ ...p, experience: k }))}
                  className={`flex-1 min-h-[38px] px-2.5 rounded-full border font-medium ${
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
                  className={`flex-1 min-h-[38px] px-2 rounded-full border font-medium ${
                    sourcePref === k ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-[#FAF7F2] text-[#4A433D] border-[#E7DFD4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-[#5E554E]">今日穿搭</span>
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
      </section>

      {/* —— 第 2 步：拍/传环境照识别场景 + 手动修正 —— */}
      <section className="rounded-[20px] bg-white border border-[#EFEAE2] overflow-hidden">
        {/* 若已拍环境照，作顶部沉浸横幅呈现（说明书 13.3） */}
        {sceneImage && (
          <div className="relative h-44 w-full bg-[#221F1D]">
            <img src={sceneImage} alt="现场环境照" className="w-full h-full object-cover opacity-90" />
            <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
              <span className="px-2.5 py-1 rounded-full text-xs bg-black/55 text-white">
                📍 当前实拍环境照（已前端压缩上传）
              </span>
              {sceneExif?.hasExif && (
                <span className="px-2.5 py-1 rounded-full text-[11px] bg-[#E8554D]/90 text-white font-medium">
                  {[
                    sceneExif.model,
                    sceneExif.focalLength,
                    sceneExif.fNumber,
                    sceneExif.gps ? `GPS ${sceneExif.gps.lat}, ${sceneExif.gps.lng}` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">2</span>
              <h3 className="font-semibold text-sm text-[#221F1D]">识别现场场景元素（AI 自动提取 + 可手动增删）</h3>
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
                className="min-h-[42px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium"
              >
                {showScenePicker ? '收起词表' : '+ 手动选场景'}
              </button>
            </div>
          </div>

          {/* 识别等待轻量骨架屏（不做科幻扫描线特效，符合说明书 13.3） */}
          {recognizing && (
            <div className="flex gap-2 py-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-8 w-24 rounded-full bg-[#F0EAE1] animate-pulse" />
              ))}
            </div>
          )}

          {sceneNotice && (
            <div className="rounded-xl bg-[#FFF8F1] border border-[#F3DEC3] px-3 py-2 text-xs text-[#7C5828]">{sceneNotice}</div>
          )}

          {/* 已生效的场景元素白色圆角胶囊 */}
          <div className="flex flex-wrap items-center gap-2">
            {elements.length === 0 ? (
              <span className="text-xs text-[#8A817A]">尚未选择场景元素（当前仅按道具基础分推荐，建议拍照或点选右侧元素）</span>
            ) : (
              elements.map((el) => (
                <button
                  key={el.name}
                  type="button"
                  onClick={() => toggleSceneElement(el.name)}
                  className="min-h-[38px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E8554D]/45 text-xs font-semibold text-[#221F1D] inline-flex items-center gap-1.5 animate-soft-in"
                >
                  <span>{el.name}</span>
                  <span className="text-[10px] text-[#E8554D]">{Math.round((el.confidence ?? 0.9) * 100)}%</span>
                  <span className="text-[#9E948B] ml-0.5">×</span>
                </button>
              ))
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

          {/* 现场光线 / 空间纵深 / 站位提示条（参与狭窄长焦降权与大片光线加分） */}
          <div className="rounded-[16px] bg-[#FAF7F2] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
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

              <span className="font-semibold text-[#5E554E] ml-1">📐 空间纵深：</span>
              <select
                value={depth}
                onChange={(e) => setDepth(e.target.value)}
                className="bg-white border border-[#E5DDD2] rounded-full px-2.5 py-1 text-xs"
              >
                {(dicts.options?.depths || []).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            {standingPoints?.[0] && (
              <div className="text-[11px] text-[#6E655E]">💡 站位提示：{standingPoints.join('；')}</div>
            )}
          </div>
        </div>
      </section>

      {/* —— 第 3 步：规则算分排序结果列表 —— */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-[#E8554D] text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="font-editorial text-base font-bold text-[#221F1D]">
              匹配推荐结果（共 {matchResp.items.length} 个{matching ? ' · 重算中…' : ''}）
            </h3>
          </div>

          <button
            type="button"
            onClick={() => setPolishReason((v) => !v)}
            className={`min-h-[34px] px-3 rounded-full text-xs border inline-flex items-center gap-1 ${
              polishReason ? 'bg-[#FFF1F0] text-[#E8554D] border-[#E8554D]' : 'bg-white text-[#6E655E] border-[#E5DDD2]'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5" />
            {polishReason ? 'AI 润色推荐语已开' : '默认 0ms 确定性理由'}
          </button>
        </div>

        {/* 纵向白色圆角结果卡片列表（说明书 13.3：缩略图 + 动作名 + 珊瑚红匹配度徽章） */}
        <div className="space-y-3">
          {!matching && matchResp.items.length === 0 && (
            <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-8 text-center space-y-2">
              <div className="font-editorial text-base font-bold text-[#221F1D]">当前道具与场景暂无高契合推荐动作</div>
              <p className="text-xs text-[#7A716A]">
                低于展示阈值的低契合动作已被过滤（不再强行凑数）。你可以增选携带道具、调整现场元素，或展开下方查看被过滤原因。
              </p>
            </div>
          )}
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
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F1EB]">{p.focal_length}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F1EB]">{p.shot_type}</span>
                        {p.cover?.platform && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-[#6E655E]">
                            📍 {p.cover.platform}
                          </span>
                        )}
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
                        scene: { elements, light, depth, standingPoints, exif: sceneExif },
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
                      <div key={i} className="flex justify-between">
                        <span>{b.label}</span>
                        <span className="font-mono font-semibold">{b.value >= 0 ? `+${b.value}` : b.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 被冲突规则自动排除的动作透明公示（方便摄影师理解为什么没推某动作） */}
        {matchResp.excluded?.length > 0 && (
          <details className="rounded-[16px] bg-[#FAF7F2] border border-[#EAE2D7] p-3 text-xs text-[#6E655E]">
            <summary className="cursor-pointer font-medium">
              已按硬约束自动排除 {matchResp.excluded.length} 个场景冲突动作（点击查看原因）
            </summary>
            <ul className="mt-2 space-y-1 pl-4 list-disc">
              {matchResp.excluded.map((ex) => (
                <li key={ex.id}>
                  <b>{ex.name}</b>：{ex.why}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 底部主操作悬浮条：一键套用全部高契合姿势（说明书 13.3 核心按钮） */}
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
