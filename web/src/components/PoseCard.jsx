import React from 'react';
import { Heart, Bookmark, Plus, Check } from 'lucide-react';
import { formatCount, prefetchPoseDetail } from '../api.js';
import { spawnFlightParticle } from '../utils/masonryLayout.js';

const CHANNEL_BADGE = {
  爆款: { icon: '🔥', label: '爆款' },
  电影: { icon: '🎬', label: '电影' },
  获奖: { icon: '🏆', label: '获奖' },
  番剧: { icon: '✨', label: '番剧' },
  原创: { icon: '📷', label: '实拍' }
};

export default function PoseCard({ pose, matchPercent, inShootList, onOpen, onLike, onToggleFav, onAddShoot }) {
  const cover = pose.cover || {};
  const badge = CHANNEL_BADGE[pose.source_channel] || CHANNEL_BADGE['原创'];
  const badgeText =
    pose.source_channel === '电影' && pose.work_title
      ? `${badge.icon} 《${pose.work_title}》`
      : pose.source_channel === '番剧' && (pose.character_name || pose.work_title)
        ? `${badge.icon} ${pose.character_name || pose.work_title}`
        : `${badge.icon} ${badge.label}`;

  const ratio = cover.w && cover.h ? `${cover.w} / ${cover.h}` : '3 / 4';

  return (
    <article
      onClick={() => onOpen(pose.id, pose)}
      onPointerDown={() => prefetchPoseDetail(pose)}
      onMouseEnter={() => prefetchPoseDetail(pose)}
      className="masonry-card-item group mb-3 rounded-[18px] bg-white shadow-[0_2px_12px_rgba(34,31,29,0.05)] hover:shadow-[0_8px_24px_rgba(34,31,29,0.10)] transition-all cursor-pointer overflow-hidden border border-[#EFEAE2]"
    >
      {/* 缩略图区域（懒加载 + 固定宽高比防抖动 + 异步解码） */}
      <div className="relative w-full bg-[#F2ECE4] overflow-hidden" style={{ aspectRatio: ratio }}>
        {cover.thumb ? (
          <img
            src={cover.thumb}
            alt={pose.name}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-[#8C827A]">暂无参考图</div>
        )}

        {/* 左上角四大来源角标 */}
        <span className="absolute top-2.5 left-2.5 max-w-[72%] truncate px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/52 text-white backdrop-blur-xs">
          {badgeText}
        </span>

        {/* 右上角：匹配度徽章、二次元参考标识（保持独立不混淆）、以及草稿插画待替换角标 */}
        <div className="absolute top-2.5 right-2.5 flex flex-col items-end gap-1">
          {matchPercent !== undefined && matchPercent !== null ? (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E8554D] text-white shadow-xs">
              {matchPercent}% 契合
            </span>
          ) : cover.dimension === '二次元' ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/90 text-[#5B4FCF] border border-[#5B4FCF]/20">
              二次元参考
            </span>
          ) : null}

          {(cover.image_kind === 'illustration' || cover.placeholder === 1) && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FFF8E1]/95 text-[#9A5B13] border border-[#E5B85C] shadow-2xs">
              示意插画 · 待替换真图
            </span>
          )}
        </div>

        {/* 左下角道具与景别微胶囊 */}
        <div className="absolute bottom-2 left-2.5 flex items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/92 text-[#221F1D] shadow-2xs">
            {pose.prop}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] bg-black/45 text-white">
            {pose.shot_type}
          </span>
        </div>
      </div>

      {/* 杂志感标题、图片出处小标与口令摘要 */}
      <div className="p-3">
        <h3 className="font-editorial text-[15px] font-bold leading-snug text-[#221F1D] line-clamp-1">
          {pose.name}
        </h3>

        {/* 图片出处小标（清晰标明具体奖项 / 抖音作者 / 番剧官方或高赞同人） */}
        <div className="mt-1 flex items-center gap-1 text-[11px] text-[#8A7E74]">
          <span className="inline-block px-2 py-0.5 rounded-md bg-[#FAF7F2] border border-[#ECE4DA] truncate max-w-full">
            📍 {cover.platform || pose.source_channel}
            {cover.collected_at ? ` · ${String(cover.collected_at).slice(0, 7)}` : ''}
          </span>
        </div>

        <p className="mt-1.5 text-[12px] leading-relaxed text-[#6E655E] line-clamp-2">
          “{pose.model_directive}”
        </p>

        {/* 底部点赞(+1)/收藏(+1/-1) + 单手可达操作按钮 */}
        <div className="mt-2.5 pt-2 border-t border-[#F5F1EB] flex items-center justify-between text-[11px] text-[#7A716A]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLike?.(pose);
              }}
              aria-label="点赞动作"
              title="点击点赞 +1"
              className={`min-h-[36px] px-1.5 -ml-1.5 inline-flex items-center gap-1 rounded-full transition-colors ${
                Number(cover.likes || 0) > 0 ? 'text-[#E8554D] font-semibold' : 'hover:text-[#E8554D]'
              }`}
            >
              <Heart className="w-3.5 h-3.5" fill={Number(cover.likes || 0) > 0 ? '#E8554D' : 'none'} />
              <span>{formatCount(cover.likes)}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!pose.is_fav) spawnFlightParticle(e, '[data-flight-target="fav"]', '#E8554D');
                onToggleFav?.(pose);
              }}
              aria-label="收藏动作"
              title="点击收藏/取消收藏"
              className={`min-h-[36px] px-1.5 inline-flex items-center gap-0.5 rounded-full transition-colors ${
                pose.is_fav ? 'text-[#E8554D] font-semibold' : 'text-[#8A817A] hover:text-[#E8554D]'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" fill={pose.is_fav ? '#E8554D' : 'none'} />
              <span>{formatCount(cover.collects)}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!inShootList) spawnFlightParticle(e, '[data-flight-target="list"]', '#E8554D');
              onAddShoot?.(pose.id);
            }}
            className={`min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
              inShootList
                ? 'bg-[#FAF3F0] text-[#E8554D] border border-[#E8554D]/30'
                : 'bg-[#FAF7F2] text-[#3B3531] hover:bg-[#E8554D] hover:text-white border border-[#EAE3D9]'
            }`}
          >
            {inShootList ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
            {inShootList ? '已在清单' : '待拍'}
          </button>
        </div>
      </div>
    </article>
  );
}
