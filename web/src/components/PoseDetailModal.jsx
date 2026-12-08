import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Heart,
  Bookmark,
  Plus,
  Check,
  Camera,
  Sparkles,
  ThumbsUp,
  Meh,
  ThumbsDown,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  ZoomIn,
  ZoomOut,
  MapPin,
  Eye,
  EyeOff,
  Wand2,
  Trash2
} from 'lucide-react';
import { api, formatCount, prefetchPoseDetail, getContributorProfile } from '../api.js';
import PoseWikiSection from './PoseWikiSection.jsx';

const ANNOTATION_KINDS = [
  { kind: 'model', label: '模特站位', icon: '🧍', bg: 'bg-[#E8554D] text-white border-white' },
  { kind: 'camera', label: '摄影师机位', icon: '📷', bg: 'bg-[#221F1D] text-white border-white' },
  { kind: 'arrow', label: '视线/引导箭头', icon: '➔', bg: 'bg-[#2563EB] text-white border-white' },
  { kind: 'light', label: '主光方向', icon: '☀️', bg: 'bg-[#D97706] text-white border-white' }
];

const ANN_STYLE_MAP = Object.fromEntries(ANNOTATION_KINDS.map((k) => [k.kind, k]));

export default function PoseDetailModal({
  poseId,
  initialPose = null,
  inShootList,
  activeSceneElements = [],
  onClose,
  onSelectPose,
  onLikePose,
  onToggleFav,
  onAddShoot,
  onFeedbackSaved,
  onOpenLeaderboard
}) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [imgIdx, setImgIdx] = useState(0);
  const [ratedVal, setRatedVal] = useState(null);
  const [toast, setToast] = useState('');

  // 借鉴可颂 SimplePinchActivity：构图精看缩放 + 三分法参考线
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(false);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, pinchDist: 0, origZoom: 1 });
  const imgBoxRef = useRef(null);

  // 借鉴可颂 lynx_shoot_position_supply：实景站位贴纸（模特/摄影师/箭头/主光）
  const [showStickers, setShowStickers] = useState(true);
  const [editStickers, setEditStickers] = useState(false);
  const [activeStickerKind, setActiveStickerKind] = useState('model');
  const [stickerLabel, setStickerLabel] = useState('');

  // 借鉴可颂 AIShootSuggestion 5 维拍摄建议选项卡 + AI 润色 + 质量投票
  const [activeGuideTab, setActiveGuideTab] = useState('location_guide');
  const [refreshingGuide, setRefreshingGuide] = useState(false);
  const [votedDims, setVotedDims] = useState({});

  useEffect(() => {
    if (!poseId) return;
    setImgIdx(0);
    setRatedVal(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setEditStickers(false);
    setActiveGuideTab('location_guide');
    setVotedDims({});

    // 借鉴可颂 detail_header_card_use_prepage_data：
    // 若上一页传入了卡片数据，0ms 立即用预置头图和口令渲染首屏，无白屏闪烁！
    if (initialPose && initialPose.id === poseId) {
      setDetail({
        ...initialPose,
        images: initialPose.images?.length
          ? initialPose.images
          : initialPose.cover
            ? [
                {
                  id: 'prepage',
                  thumb_path: initialPose.cover.thumb,
                  large_path: initialPose.cover.large || initialPose.cover.thumb,
                  dimension_type: initialPose.cover.dimension,
                  source_platform: initialPose.cover.platform,
                  author: initialPose.cover.author,
                  likes: initialPose.cover.likes,
                  collects: initialPose.cover.collects,
                  collected_at: initialPose.cover.collected_at,
                  source_url: initialPose.cover.source_url,
                  is_placeholder: initialPose.cover.placeholder,
                  image_kind: initialPose.cover.image_kind
                }
              ]
            : [],
        _isPrepageHydrating: true
      });
      setLoading(false);
    } else {
      setDetail(null);
      setLoading(true);
    }

    let cancelled = false;
    api(`/api/poses/${poseId}`)
      .then((full) => {
        if (!cancelled) setDetail(full);
      })
      .catch((e) => {
        if (!cancelled) showToast(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [poseId]);

  if (!poseId) return null;

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 2300);
  }

  const images = detail?.images || [];
  const curImg = images[imgIdx] || {};
  const annotations = (detail?.annotations || []).filter((a) => Number(a.image_index || 0) === imgIdx);
  const guideDims = detail?.shoot_guide?.dimensions || [];
  const currentGuideDim = guideDims.find((d) => d.key === activeGuideTab) || guideDims[0] || null;

  function resetZoom() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function handleImageBoxClick(e) {
    if (!editStickers || !detail || detail._isPrepageHydrating) return;
    const rect = imgBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    const kindMeta = ANN_STYLE_MAP[activeStickerKind] || ANNOTATION_KINDS[0];
    const profile = getContributorProfile();
    api(`/api/poses/${detail.id}/annotations`, {
      method: 'POST',
      body: {
        image_index: imgIdx,
        kind: activeStickerKind,
        x,
        y,
        label: stickerLabel.trim() || kindMeta.label,
        contributor_name: profile.nickname || '',
        contributor_role: profile.role_tag || '摄影师'
      }
    })
      .then((created) => {
        setDetail((d) => ({ ...d, annotations: [...(d.annotations || []), created] }));
        setStickerLabel('');
        setShowStickers(true);
        showToast(`已添加「${created.label}」实景贴纸`);
      })
      .catch((err) => showToast(err.message));
  }

  async function handleDeleteAnnotation(annId, e) {
    e.stopPropagation();
    if (!detail) return;
    try {
      await api(`/api/poses/${detail.id}/annotations/${annId}`, { method: 'DELETE' });
      setDetail((d) => ({ ...d, annotations: (d.annotations || []).filter((a) => a.id !== annId) }));
    } catch (err) {
      showToast(err.message);
    }
  }

  function handleTouchStart(e) {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      dragRef.current.pinchDist = Math.hypot(dx, dy);
      dragRef.current.origZoom = zoom;
    } else if (e.touches.length === 1 && zoom > 1) {
      dragRef.current.active = true;
      dragRef.current.startX = e.touches[0].clientX;
      dragRef.current.startY = e.touches[0].clientY;
      dragRef.current.origX = pan.x;
      dragRef.current.origY = pan.y;
    }
  }

  function handleTouchMove(e) {
    if (e.touches.length === 2 && dragRef.current.pinchDist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = Math.min(3, Math.max(1, dragRef.current.origZoom * (dist / dragRef.current.pinchDist)));
      setZoom(Number(next.toFixed(2)));
      if (next <= 1.02) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && dragRef.current.active && zoom > 1) {
      const dx = e.touches[0].clientX - dragRef.current.startX;
      const dy = e.touches[0].clientY - dragRef.current.startY;
      setPan({ x: Math.max(-180, Math.min(180, dragRef.current.origX + dx)), y: Math.max(-180, Math.min(180, dragRef.current.origY + dy)) });
    }
  }

  function handleTouchEnd() {
    dragRef.current.active = false;
    dragRef.current.pinchDist = 0;
  }

  async function handleRefreshGuide() {
    if (!detail || refreshingGuide) return;
    setRefreshingGuide(true);
    try {
      const nextGuide = await api(`/api/poses/${detail.id}/guide/refresh`, { method: 'POST' });
      setDetail((d) => ({ ...d, shoot_guide: nextGuide }));
      showToast(nextGuide.message || '5 维外拍建议已刷新');
    } catch (err) {
      showToast(err.message);
    } finally {
      setRefreshingGuide(false);
    }
  }

  async function handleVoteGuide(dimKey, vote) {
    if (!detail) return;
    try {
      const res = await api(`/api/poses/${detail.id}/guide/vote`, {
        method: 'POST',
        body: { dimension: dimKey, vote }
      });
      setVotedDims((prev) => ({ ...prev, [dimKey]: vote }));
      setDetail((d) => ({
        ...d,
        shoot_guide: {
          ...d.shoot_guide,
          dimensions: (d.shoot_guide?.dimensions || []).map((item) =>
            item.key === dimKey ? { ...item, votes: { up: res.up, down: res.down } } : item
          )
        }
      }));
      showToast(vote === 1 ? '已标记该维度建议「实用 +1」' : '已反馈该维度待优化');
    } catch (err) {
      showToast(err.message);
    }
  }

  async function handleRate(val) {
    if (!detail) return;
    try {
      const res = await api('/api/feedback', {
        method: 'POST',
        body: { pose_id: detail.id, rating: val, scene_elements: activeSceneElements }
      });
      setRatedVal(val);
      setDetail((d) => ({ ...d, feedback_score: res.feedback_score }));
      onFeedbackSaved?.();
      showToast(val === 1 ? '已记为「好用 +1」' : val === 0 ? '已记为「一般」' : '已记录「不好用 -1」，后续将提示调优契合表');
    } catch (e) {
      showToast(e.message);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-center items-end sm:items-center overflow-y-auto"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl bg-[#FAF7F2] sm:rounded-[24px] rounded-t-[24px] max-h-[96vh] overflow-y-auto shadow-2xl animate-soft-in"
      >
        {/* 顶部悬浮关闭按钮（触控目标 >= 44px） */}
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          className="fixed sm:absolute top-4 right-4 z-30 w-11 h-11 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70"
        >
          <X className="w-5 h-5" />
        </button>

        {loading && !detail ? (
          <div className="h-[65vh] flex items-center justify-center text-sm text-[#7A716A]">加载动作四件套中…</div>
        ) : (
          <>
            {/* 第一件：全幅参考大图轮播区 + 构图精看缩放 + 三分法参考线 + 实景站位贴纸 */}
            <div
              ref={imgBoxRef}
              onClick={handleImageBoxClick}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className={`relative w-full min-h-[54vh] max-h-[64vh] bg-[#1F1C1A] flex items-center justify-center overflow-hidden select-none ${
                editStickers ? 'cursor-crosshair' : ''
              }`}
            >
              {curImg.large_path || curImg.thumb_path ? (
                <img
                  src={curImg.large_path || curImg.thumb_path}
                  alt={detail.name}
                  style={{
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                    transition: dragRef.current.active ? 'none' : 'transform 0.18s ease-out'
                  }}
                  className="w-full max-h-[64vh] object-contain pointer-events-none"
                />
              ) : (
                <div className="text-white/70 text-sm">无参考大图</div>
              )}

              {/* 构图三分法辅助网格（借鉴摄影工具构图精看） */}
              {showGrid && (
                <div className="absolute inset-0 pointer-events-none z-10">
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/35" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/35" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
                </div>
              )}

              {/* 可颂同款：实景站位贴纸叠加层（模特站位 / 摄影师机位 / 视线箭头 / 主光方向） */}
              {showStickers && annotations.length > 0 && (
                <div className="absolute inset-0 pointer-events-none z-15">
                  {annotations.map((ann) => {
                    const st = ANN_STYLE_MAP[ann.kind] || ANNOTATION_KINDS[0];
                    return (
                      <div
                        key={ann.id}
                        style={{ left: `${ann.x}%`, top: `${ann.y}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 pointer-events-auto inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold border shadow-md ${st.bg}`}
                      >
                        <span>{st.icon}</span>
                        <span>{ann.label}</span>
                        {editStickers && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteAnnotation(ann.id, e)}
                            aria-label="删除贴纸"
                            className="ml-0.5 hover:opacity-80"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="absolute top-4 left-4 z-20 flex flex-col items-start gap-1.5">
                {curImg.dimension_type === '二次元' && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-white/92 text-[#5B4FCF]">
                    ✨ 二次元构图参考 · 请按下方真人口令执行
                  </span>
                )}
                {(curImg.image_kind === 'illustration' || curImg.is_placeholder === 1) && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-[#FFF8E1]/95 text-[#9A5B13] border border-[#E5B85C] shadow-xs">
                    🎨 示意插画 · 待替换真图
                  </span>
                )}
                {editStickers && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-[#E8554D] text-white shadow-sm">
                    📍 轻点画面任意位置放置「{ANN_STYLE_MAP[activeStickerKind]?.label}」贴纸
                  </span>
                )}
              </div>

              {/* 底部右上浮工具条：构图缩放 + 三分线 + 实景站位贴纸 */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-7 right-3 z-20 flex items-center gap-1.5"
              >
                <button
                  type="button"
                  onClick={() => setShowGrid((g) => !g)}
                  title="切换三分法构图网格"
                  className={`h-8 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 backdrop-blur-xs border transition-colors ${
                    showGrid ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-black/50 text-white border-white/20'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">三分线</span>
                </button>
                <button
                  type="button"
                  onClick={() => (zoom > 1 ? resetZoom() : setZoom(1.85))}
                  title="放大精看构图（手机支持双指捏合）"
                  className={`h-8 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 backdrop-blur-xs border transition-colors ${
                    zoom > 1 ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-black/50 text-white border-white/20'
                  }`}
                >
                  {zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                  <span>{zoom > 1 ? `${zoom.toFixed(1)}x` : '精看'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditStickers((v) => !v)}
                  title="在参考图上标注模特站位/摄影师机位/光线贴纸"
                  className={`h-8 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 backdrop-blur-xs border transition-colors ${
                    editStickers ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-black/50 text-white border-white/20'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{editStickers ? '完成标点' : `标站位${annotations.length ? `(${annotations.length})` : ''}`}</span>
                </button>
                {annotations.length > 0 && !editStickers && (
                  <button
                    type="button"
                    onClick={() => setShowStickers((v) => !v)}
                    title={showStickers ? '隐藏站位贴纸' : '显示站位贴纸'}
                    className="h-8 w-8 rounded-full bg-black/50 text-white border border-white/20 flex items-center justify-center"
                  >
                    {showStickers ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      resetZoom();
                      setImgIdx((i) => (i - 1 + images.length) % images.length);
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 text-white flex items-center justify-center"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      resetZoom();
                      setImgIdx((i) => (i + 1) % images.length);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 text-white flex items-center justify-center"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                  <div className="absolute bottom-7 left-1/2 -translate-x-1/2 z-20 flex gap-1.5">
                    {images.map((im, idx) => (
                      <span
                        key={im.id || idx}
                        className={`h-1.5 rounded-full transition-all ${idx === imgIdx ? 'w-5 bg-[#E8554D]' : 'w-1.5 bg-white/60'}`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* 实景站位贴纸快捷编辑条（仅开启「标站位」时显示） */}
            {editStickers && (
              <div className="bg-[#221F1D] text-white px-4 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ANNOTATION_KINDS.map((k) => (
                    <button
                      key={k.kind}
                      type="button"
                      onClick={() => setActiveStickerKind(k.kind)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        activeStickerKind === k.kind
                          ? 'bg-[#E8554D] text-white border-[#E8554D]'
                          : 'bg-white/10 text-white/85 border-white/20'
                      }`}
                    >
                      {k.icon} {k.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={stickerLabel}
                    onChange={(e) => setStickerLabel(e.target.value)}
                    placeholder={`自定义贴纸说明（留空默认“${ANN_STYLE_MAP[activeStickerKind]?.label}”，再点上方图片放置）`}
                    className="flex-1 h-8 px-3 rounded-full bg-white/12 border border-white/20 text-xs text-white placeholder:text-white/55 focus:outline-none focus:border-[#E8554D]"
                  />
                </div>
              </div>
            )}

            {/* 下方上浮衔接白色圆角卡片（说明书 13.3） */}
            <div className="relative -mt-5 rounded-t-[24px] bg-white px-5 pt-5 pb-28 space-y-4">
              {/* 编号 + 出处小标 */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#6E655E] font-mono">{detail.id}</span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#FFF1F0] text-[#E8554D] font-semibold">
                  {detail.source_channel} · 主道具：{detail.prop}
                </span>
                {curImg.source_platform && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-[#4A433D] font-medium">
                    📍 出处：{curImg.source_platform}
                    {curImg.collected_at ? ` (${String(curImg.collected_at).slice(0, 7)})` : ''}
                  </span>
                )}
                {(detail.work_title || detail.character_name) && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F4F2FF] text-[#5B4FCF] font-medium">
                    #{detail.work_title || '角色灵感'}
                    {detail.character_name ? ` · ${detail.character_name}` : ''}
                  </span>
                )}
                {(curImg.image_kind === 'illustration' || curImg.is_placeholder === 1) && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#FFF8E1] border border-[#E5B85C] text-[#9A5B13] font-semibold">
                    示意插画 · 待替换真图
                  </span>
                )}
              </div>

              {/* 大号衬线体动作名（视觉锚点） */}
              <h2 className="font-editorial text-2xl sm:text-[26px] font-bold text-[#221F1D] tracking-tight">
                {detail.name}
              </h2>

              {/* 第二件：给模特直接念的动作指令（强光高对比高亮卡片） */}
              <div className="rounded-[18px] bg-[#FAF7F2] border-l-4 border-[#E8554D] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E8554D] mb-1">
                  🗣️ 直接念给模特听的口令
                </div>
                <p className="text-[16px] sm:text-[17px] font-semibold leading-relaxed text-[#1A1816]">
                  “{detail.model_directive}”
                </p>
              </div>

              {/* 借鉴可颂 AIShootSuggestion：5 维结构化外拍建议卡 + AI 润色 + 质量投票闭环 */}
              {guideDims.length > 0 && currentGuideDim && (
                <div className="rounded-[18px] bg-[#FAF7F2] border border-[#ECE5DB] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#221F1D]">
                      <Sparkles className="w-3.5 h-3.5 text-[#E8554D]" />
                      <span>外拍 5 维执行建议</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-[#E7DFD4] text-[#6E655E]">
                        {detail.shoot_guide?.source === 'ai' ? 'AI 智能提炼' : '确定性规则提炼'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={refreshingGuide}
                      onClick={handleRefreshGuide}
                      className="min-h-[30px] px-2.5 rounded-full bg-white border border-[#E5DDD2] hover:border-[#E8554D] text-[11px] font-medium text-[#4A433D] inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Wand2 className="w-3 h-3 text-[#E8554D]" />
                      {refreshingGuide ? '生成中…' : 'AI 润色建议'}
                    </button>
                  </div>

                  {/* 5 维横向胶囊切换 */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    {guideDims.map((d) => {
                      const active = d.key === currentGuideDim.key;
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => setActiveGuideTab(d.key)}
                          className={`min-h-[34px] px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                            active
                              ? 'bg-[#221F1D] text-white'
                              : 'bg-white text-[#5E554E] border border-[#E7DFD4] hover:border-[#E8554D]/50'
                          }`}
                        >
                          {d.icon} {d.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* 当前维度结构化详情 + 有用/待优化反馈 */}
                  <div className="rounded-[14px] bg-white border border-[#EFEAE2] p-3.5 space-y-2">
                    <div className="text-[13px] font-semibold text-[#221F1D] leading-snug">{currentGuideDim.summary}</div>
                    <ul className="space-y-1.5 text-xs text-[#544C46]">
                      {(currentGuideDim.bullets || []).map((b, i) => (
                        <li key={i} className="flex items-start gap-1.5 leading-relaxed">
                          <span className="text-[#E8554D] font-bold">•</span>
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="pt-2 border-t border-[#F5F1EB] flex items-center justify-between text-[11px] text-[#8A817A]">
                      <span>这条「{currentGuideDim.label}」现场好用吗？</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleVoteGuide(currentGuideDim.key, 1)}
                          className={`min-h-[28px] px-2.5 rounded-full border inline-flex items-center gap-1 transition-colors ${
                            votedDims[currentGuideDim.key] === 1
                              ? 'bg-[#FFF1F0] text-[#E8554D] border-[#E8554D]'
                              : 'bg-[#FAF7F2] text-[#5E554E] border-[#E7DFD4]'
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" /> 实用 {currentGuideDim.votes?.up > 0 ? currentGuideDim.votes.up : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleVoteGuide(currentGuideDim.key, -1)}
                          className={`min-h-[28px] px-2.5 rounded-full border inline-flex items-center gap-1 transition-colors ${
                            votedDims[currentGuideDim.key] === -1
                              ? 'bg-[#221F1D] text-white border-[#221F1D]'
                              : 'bg-[#FAF7F2] text-[#5E554E] border-[#E7DFD4]'
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" /> 待优化 {currentGuideDim.votes?.down > 0 ? currentGuideDim.votes.down : ''}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 二次元转真人 / 电影大片布光还原要点（v2.1 核心字段） */}
              {detail.adaptation_note && (
                <div className="rounded-[16px] bg-[#FFF8F6] border border-[#F5D6D1] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#B93830] mb-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    真人实拍还原 & 现场光影要点
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#423A35]">{detail.adaptation_note}</p>
                </div>
              )}

              {/* 第三件：摄影师机位 + 焦段 + 景别参数胶囊 */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <span className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#F6F3EE] text-[#221F1D]">
                    🔭 建议焦段：{detail.focal_length || '50mm'}
                  </span>
                  <span className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#F6F3EE] text-[#221F1D]">
                    🖼️ 景别：{detail.shot_type}
                  </span>
                  <span className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#F6F3EE] text-[#221F1D]">
                    🧘 姿态：{detail.posture_type} · {detail.body_angle || '自然朝向'}
                  </span>
                  <span className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#F6F3EE] text-[#221F1D]">
                    ⭐ 难度：{detail.difficulty === 1 ? '1 星（新手可做）' : detail.difficulty === 2 ? '2 星（适中）' : '3 星（需表现力）'}
                  </span>
                </div>

                <div className="rounded-[16px] border border-[#EFEAE2] p-3.5 text-[13px] space-y-1.5 text-[#3F3934]">
                  <div className="flex items-start gap-2">
                    <Camera className="w-4 h-4 text-[#E8554D] shrink-0 mt-0.5" />
                    <span>
                      <b>摄影师机位：</b>
                      {detail.camera_setup || '眼平或胸口高度平拍'}
                    </span>
                  </div>
                  {detail.hand_detail && (
                    <div>
                      <b>手部与道具：</b>
                      {detail.hand_detail}（{detail.prop_position || detail.prop_usage}）
                    </div>
                  )}
                  {detail.leg_detail && (
                    <div>
                      <b>腿部与重心：</b>
                      {detail.leg_detail}
                    </div>
                  )}
                  {detail.fit_scenes?.length > 0 && (
                    <div>
                      <b>适配场景元素：</b>
                      {detail.fit_scenes.join(' · ')}
                    </div>
                  )}
                </div>
              </div>

              {/* 第四件：变体动作（微调说明 + 同道具备选动作跳转，四件套齐全！） */}
              <div className="rounded-[18px] bg-[#FAF7F2] p-4 space-y-2.5 border border-[#ECE5DB]">
                <div className="text-xs font-bold text-[#221F1D]">🔄 同机位备选变体（拍完顺手多出 1 张）</div>
                <p className="text-[13px] text-[#4A433D] leading-relaxed">
                  {detail.variant_tip || '保持机位不变，让模特轻轻闭眼或转头回看镜头抓拍一张特写。'}
                </p>
                {detail.variant && (
                  <button
                    type="button"
                    onPointerDown={() => prefetchPoseDetail(detail.variant)}
                    onClick={() => onSelectPose?.(detail.variant.id, detail.variant)}
                    className="w-full min-h-[48px] flex items-center justify-between gap-3 p-2.5 rounded-[14px] bg-white border border-[#E7DFD3] hover:border-[#E8554D] transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {detail.variant.cover?.thumb && (
                        <img src={detail.variant.cover.thumb} alt={detail.variant.name} className="w-10 h-12 rounded-lg object-cover shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#221F1D] truncate">关联变体：{detail.variant.name}</div>
                        <div className="text-[11px] text-[#7A716A] truncate">{detail.variant.prop} · {detail.variant.shot_type} · 点击切换查看</div>
                      </div>
                    </div>
                    <span className="text-xs text-[#E8554D] font-medium shrink-0">看变体 →</span>
                  </button>
                )}
              </div>

              {/* 现场拍完立即打分（闭环回流 poses.feedback_score） */}
              <div className="rounded-[16px] border border-[#EFEAE2] p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[#5E554E]">
                  现场实拍反馈（当前累计 <b>{(detail.feedback_score ?? 0) >= 0 ? `+${detail.feedback_score ?? 0}` : detail.feedback_score}</b> 分）：
                </div>
                <div className="flex items-center gap-2">
                  {[
                    [1, '好用 +1', ThumbsUp],
                    [0, '一般', Meh],
                    [-1, '不好用 -1', ThumbsDown]
                  ].map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => handleRate(val)}
                      className={`min-h-[40px] px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 border transition-colors ${
                        ratedVal === val
                          ? 'bg-[#E8554D] text-white border-[#E8554D]'
                          : 'bg-[#FAF7F2] text-[#3B3531] border-[#E6DFD5] hover:border-[#E8554D]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 可颂同款：多用户 Wiki 众包共建 + 三级荣誉墙 + 纠错提报 */}
              <PoseWikiSection
                detail={detail}
                onToast={showToast}
                onOpenLeaderboard={onOpenLeaderboard}
                onSubmitted={() => {
                  onFeedbackSaved?.();
                  api(`/api/poses/${detail.id}`, { bypassCache: true }).then(setDetail).catch(() => {});
                }}
              />

              {/* 来源出处与个人自用声明 */}
              <div className="text-[11px] text-[#8E857D] flex flex-wrap items-center justify-between gap-2 pt-1">
                <span>
                  图源：{curImg.source_platform || '本地库'} · {curImg.author || '佚名'} · 赞 {formatCount(curImg.likes)} / 藏 {formatCount(curImg.collects)}
                  {curImg.is_self_use_only ? ' · 仅供个人自用（导出自动脱敏）' : ''}
                </span>
                {curImg.source_url && !curImg.source_url.includes('example.local') && (
                  <a href={curImg.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#E8554D]">
                    原帖回溯 <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>

            {/* 底部固定单手操作栏（点赞 +1 / 收藏 +1 / 加入待拍清单） */}
            <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur-xs border-t border-[#EFEAE2] px-4 py-3 flex items-center gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  const res = await onLikePose?.(detail);
                  if (res) {
                    setDetail((d) => ({
                      ...d,
                      images: (d.images || []).map((im, i) => (i === 0 ? { ...im, likes: res.likes } : im))
                    }));
                  }
                }}
                className="min-h-[46px] px-4 rounded-full border bg-[#FAF7F2] border-[#E5DDD2] hover:border-[#E8554D] text-[#221F1D] text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Heart className="w-4 h-4 text-[#E8554D]" fill={Number(curImg.likes || 0) > 0 ? '#E8554D' : 'none'} />
                <span>赞 {formatCount(curImg.likes)}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const res = await onToggleFav?.(detail);
                  if (res) {
                    setDetail((d) => ({
                      ...d,
                      is_fav: res.is_fav,
                      images: (d.images || []).map((im, i) => (i === 0 ? { ...im, collects: res.collects } : im))
                    }));
                  }
                }}
                className={`min-h-[46px] px-4 rounded-full border text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  detail.is_fav
                    ? 'bg-[#FFF1F0] border-[#E8554D] text-[#E8554D]'
                    : 'bg-[#FAF7F2] border-[#E5DDD2] text-[#221F1D]'
                }`}
              >
                <Bookmark className="w-4 h-4" fill={detail.is_fav ? '#E8554D' : 'none'} />
                {detail.is_fav ? `已收藏 ${formatCount(curImg.collects)}` : `收藏 ${formatCount(curImg.collects)}`}
              </button>

              <button
                type="button"
                onClick={() => onAddShoot?.(detail.id)}
                className="flex-1 min-h-[46px] rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm"
              >
                {inShootList ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {inShootList ? '已在待拍清单' : '加入待拍清单'}
              </button>
            </div>

            {toast && (
              <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-black/80 text-white text-xs shadow-lg">
                {toast}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
