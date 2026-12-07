import React, { useEffect, useState } from 'react';
import { X, Heart, Bookmark, Plus, Check, Camera, Sparkles, ThumbsUp, Meh, ThumbsDown, ExternalLink, ChevronLeft, ChevronRight } from 'lucide-react';
import { api, formatCount } from '../api.js';

export default function PoseDetailModal({ poseId, inShootList, activeSceneElements = [], onClose, onSelectPose, onLikePose, onToggleFav, onAddShoot, onFeedbackSaved }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [imgIdx, setImgIdx] = useState(0);
  const [ratedVal, setRatedVal] = useState(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (!poseId) return;
    setLoading(true);
    setImgIdx(0);
    setRatedVal(null);
    api(`/api/poses/${poseId}`)
      .then(setDetail)
      .catch((e) => setToast(e.message))
      .finally(() => setLoading(false));
  }, [poseId]);

  if (!poseId) return null;

  const images = detail?.images || [];
  const curImg = images[imgIdx] || {};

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
      setToast(val === 1 ? '已记为「好用 +1」' : val === 0 ? '已记为「一般」' : '已记录「不好用 -1」，后续将提示调优契合表');
      setTimeout(() => setToast(''), 2200);
    } catch (e) {
      setToast(e.message);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-center items-end sm:items-center overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-[#FAF7F2] sm:rounded-[24px] rounded-t-[24px] max-h-[96vh] overflow-y-auto shadow-2xl animate-soft-in">
        {/* 顶部悬浮关闭按钮（触控目标 >= 44px） */}
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          className="fixed sm:absolute top-4 right-4 z-30 w-11 h-11 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70"
        >
          <X className="w-5 h-5" />
        </button>

        {loading || !detail ? (
          <div className="h-[65vh] flex items-center justify-center text-sm text-[#7A716A]">加载动作四件套中…</div>
        ) : (
          <>
            {/* 第一件：全幅参考大图轮播区（占屏 55% 以上） */}
            <div className="relative w-full min-h-[54vh] max-h-[64vh] bg-[#1F1C1A] flex items-center justify-center overflow-hidden">
              {curImg.large_path ? (
                <img src={curImg.large_path} alt={detail.name} className="w-full max-h-[64vh] object-contain" />
              ) : (
                <div className="text-white/70 text-sm">无参考大图</div>
              )}

              <div className="absolute top-4 left-4 flex flex-col items-start gap-1.5">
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
              </div>

              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setImgIdx((i) => (i - 1 + images.length) % images.length)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/45 text-white flex items-center justify-center"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImgIdx((i) => (i + 1) % images.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/45 text-white flex items-center justify-center"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                  <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-1.5">
                    {images.map((im, idx) => (
                      <span
                        key={im.id}
                        className={`h-1.5 rounded-full transition-all ${idx === imgIdx ? 'w-5 bg-[#E8554D]' : 'w-1.5 bg-white/60'}`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>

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
                    onClick={() => onSelectPose?.(detail.variant.id)}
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
                  现场实拍反馈（当前累计 <b>{detail.feedback_score >= 0 ? `+${detail.feedback_score}` : detail.feedback_score}</b> 分）：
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
