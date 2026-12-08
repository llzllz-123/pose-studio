import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshCw,
  Link2,
  Upload,
  Check,
  Trash2,
  Shuffle,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  AlertCircle,
  PlusCircle,
  LayoutGrid,
  Zap
} from 'lucide-react';
import { api, compressImageFile, formatCount } from '../api.js';

export default function InboxView({ dicts, onAccepted }) {
  const [items, setItems] = useState([]);
  const [missingPoses, setMissingPoses] = useState([]);
  const [allPoses, setAllPoses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tierFilter, setTierFilter] = useState('all'); // all | high | mid | low
  const [viewMode, setViewMode] = useState('focus'); // focus | grid
  const [activeIdx, setActiveIdx] = useState(0);
  const [previewImgIdx, setPreviewImgIdx] = useState(0);
  const [showIngestBar, setShowIngestBar] = useState(false);

  // 随手丢 / 手动云端同步
  const [syncChannel, setSyncChannel] = useState('获奖');
  const [syncKeyword, setSyncKeyword] = useState('SWPA 索尼世界摄影奖 2026');
  const [syncing, setSyncing] = useState(false);
  const [shareLink, setShareLink] = useState('');
  const [linkChannel, setLinkChannel] = useState('爆款');
  const [parsingLink, setParsingLink] = useState(false);
  const [msg, setMsg] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [manualPosePick, setManualPosePick] = useState({});
  const [showCreateNew, setShowCreateNew] = useState(false);
  const [draftEdits, setDraftEdits] = useState({});

  const uploadRef = useRef(null);
  const touchStartX = useRef(null);

  async function loadInbox({ shuffle = false } = {}) {
    if (shuffle) setRefreshing(true);
    else setLoading(true);
    try {
      const prevFirstId = filteredItems[activeIdx]?.id;
      const [list, missingRes, posesRes] = await Promise.all([
        api('/api/inbox?status=待审', { bypassCache: shuffle }),
        api('/api/missing-queue/summary', { bypassCache: shuffle }).catch(() => ({ items: [] })),
        api('/api/poses?size=200', { bypassCache: shuffle }).catch(() => ({ items: [] }))
      ]);
      let nextList = Array.isArray(list) ? [...list] : [];
      if (shuffle && nextList.length > 1) {
        // Fisher-Yates 随机打乱，确保每次点刷新优先推出不同的候选照片
        for (let i = nextList.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [nextList[i], nextList[j]] = [nextList[j], nextList[i]];
        }
        if (prevFirstId && nextList[0]?.id === prevFirstId) {
          const altIdx = nextList.findIndex((x) => x.id !== prevFirstId);
          if (altIdx > 0) {
            [nextList[0], nextList[altIdx]] = [nextList[altIdx], nextList[0]];
          }
        }
        setActiveIdx(0);
        setMsg(`🔄 已刷新并随机换出不同候选照片（共 ${nextList.length} 张待审）`);
      }
      setItems(nextList);
      setMissingPoses(missingRes?.items || []);
      setAllPoses(posesRes?.items || []);
      const map = {};
      for (const it of nextList) {
        map[it.id] = {
          name: it.draft?.name || `${it.source_channel}灵感动作`,
          main_prop: it.draft?.main_prop || '空手',
          model_directive: it.draft?.model_directive || '',
          adaptation_note: it.draft?.adaptation_note || ''
        };
      }
      setDraftEdits(map);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadInbox();
  }, []);

  const filteredItems = useMemo(() => {
    if (tierFilter === 'all') return items;
    return items.filter((it) => (it.match_tier || 'low') === tierFilter);
  }, [items, tierFilter]);

  useEffect(() => {
    if (activeIdx >= filteredItems.length) {
      setActiveIdx(Math.max(0, filteredItems.length - 1));
    }
  }, [filteredItems.length, activeIdx]);

  const currentItem = filteredItems[activeIdx] || null;
  const currentSetImages = useMemo(() => {
    if (!currentItem) return [];
    if (Array.isArray(currentItem.all_images) && currentItem.all_images.length) return currentItem.all_images;
    return currentItem.large_path || currentItem.thumb_path
      ? [{ thumb_path: currentItem.thumb_path, large_path: currentItem.large_path || currentItem.thumb_path }]
      : [];
  }, [currentItem]);

  useEffect(() => {
    setPreviewImgIdx(0);
  }, [currentItem?.id]);

  const counts = useMemo(
    () => ({
      all: items.length,
      high: items.filter((x) => x.match_tier === 'high').length,
      mid: items.filter((x) => x.match_tier === 'mid').length,
      low: items.filter((x) => !x.match_tier || x.match_tier === 'low').length
    }),
    [items]
  );

  async function handleCloudSync() {
    setSyncing(true);
    setMsg('');
    try {
      const res = await api('/api/inbox/sync', {
        method: 'POST',
        body: { channel: syncChannel, keyword: syncKeyword, limit: 3 }
      });
      setMsg(`已同步 ${res.count} 张「${syncChannel}」候选图进入快审台`);
      await loadInbox();
      onAccepted?.();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setSyncing(false);
    }
  }

  async function handleParseLink() {
    if (!shareLink.trim()) return;
    setParsingLink(true);
    setMsg('');
    try {
      const res = await api('/api/inbox/parse-link', {
        method: 'POST',
        body: { shareText: shareLink, source_channel: linkChannel }
      });
      setShareLink('');
      if (res.skipped) {
        setMsg(`未入台：${res.reason || '已拦截'}`);
      } else {
        setMsg('链接抓取并过完五关流水线，已加入快审台！');
      }
      await loadInbox();
      onAccepted?.();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setParsingLink(false);
    }
  }

  async function handleUploadImage(e) {
    const raw = e.target.files?.[0];
    if (!raw) return;
    setMsg('正在通过五关流水线（去重 → 质检 → 打标 → 压制 → 自动配对）…');
    try {
      const compressed = await compressImageFile(raw, 1600, 0.86);
      const fd = new FormData();
      fd.append('image', compressed);
      fd.append('source_channel', linkChannel);
      fd.append('source_platform', 'manual_upload');
      const res = await api('/api/inbox/upload', { method: 'POST', body: fd });
      if (res.skipped) {
        setMsg(`已被流水线拦截（${res.stage}）：${res.reason}`);
      } else {
        const tierLabel =
          res.match?.match_tier === 'high'
            ? `自动高分配对到 ${res.match.matched_pose_id}（${res.match.match_score}分）`
            : res.match?.match_tier === 'mid'
              ? `进入待指认区（最高 ${res.match.match_score}分）`
              : '已作为新图素材入台';
        setMsg(`入台成功：${tierLabel}`);
      }
      await loadInbox();
      onAccepted?.();
    } catch (err) {
      setMsg(err.message);
    } finally {
      e.target.value = '';
    }
  }

  async function handleSwap(item, targetPoseId) {
    const poseId = targetPoseId || item.matched_pose_id || manualPosePick[item.id];
    if (!poseId) {
      setMsg('请先选择要替换真图的目标草稿动作');
      return;
    }
    if (!item.source_valid) {
      setMsg(item.source_invalid_reason || '缺失来源信息，不允许直接换上');
      return;
    }
    setBusyId(item.id);
    try {
      await api(`/api/inbox/${item.id}/swap`, {
        method: 'POST',
        body: { pose_id: poseId }
      });
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setMissingPoses((prev) => prev.filter((p) => p.pose_id !== poseId));
      setMsg(`✅ 已为动作 ${poseId} 换上真图并立即转为「可用」！`);
      setShowCreateNew(false);
      onAccepted?.();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnassign(item) {
    setBusyId(item.id);
    try {
      await api(`/api/inbox/${item.id}/unassign`, { method: 'POST' });
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, matched_pose_id: null, match_tier: 'mid' } : x))
      );
      setMsg('🔀 已退回待人工指认区');
      if (tierFilter === 'high') {
        setActiveIdx((i) => Math.max(0, Math.min(i, filteredItems.length - 2)));
      } else {
        setActiveIdx((i) => Math.min(filteredItems.length - 1, i + 1));
      }
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(item) {
    setBusyId(item.id);
    try {
      await api(`/api/inbox/${item.id}/ignore`, { method: 'POST', body: { reason: '快审台手动不要' } });
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setMsg('🗑 已删除该图并写入感知哈希黑名单（下次绝不复抓）');
      setShowCreateNew(false);
      onAccepted?.();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const missingPoseIds = useMemo(() => new Set(missingPoses.map((mp) => mp.pose_id)), [missingPoses]);
  const otherPoses = useMemo(
    () => allPoses.filter((p) => !missingPoseIds.has(p.id)),
    [allPoses, missingPoseIds]
  );

  async function handleAcceptAsNew(item) {
    if (!item.source_valid) {
      setMsg(item.source_invalid_reason || '缺失来源信息，无法直接上架');
      return;
    }
    const edit = draftEdits[item.id] || {};
    setBusyId(item.id);
    try {
      const res = await api(`/api/inbox/${item.id}/accept`, { method: 'POST', body: edit });
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setMsg(`✨ 已直接添加为新动作 ${res?.pose_id || ''}《${edit.name || item.draft?.name || '新动作'}》并上架！`);
      setShowCreateNew(false);
      onAccepted?.();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusyId(null);
    }
  }

  // 键盘快捷键：←/→ 切换、Enter 换上（无旧图时直接添加为新动作）、R 配错了、Delete 不要
  useEffect(() => {
    if (viewMode !== 'focus' || !currentItem) return;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(filteredItems.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter') {
        const targetId = currentItem.matched_pose_id || manualPosePick[currentItem.id];
        if (currentItem.source_valid && !busyId) {
          e.preventDefault();
          if (targetId) handleSwap(currentItem, targetId);
          else handleAcceptAsNew(currentItem);
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!busyId) {
          e.preventDefault();
          handleReject(currentItem);
        }
      } else if ((e.key === 'r' || e.key === 'R') && currentItem.matched_pose_id && !busyId) {
        e.preventDefault();
        handleUnassign(currentItem);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, currentItem, filteredItems.length, manualPosePick, busyId, draftEdits]);

  const handleTouchStart = (e) => {
    touchStartX.current = e.touches?.[0]?.clientX ?? null;
  };
  const handleTouchEnd = (e) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches?.[0]?.clientX ?? touchStartX.current;
    const dx = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) < 60) return;
    if (dx < 0) setActiveIdx((i) => Math.min(filteredItems.length - 1, i + 1));
    else setActiveIdx((i) => Math.max(0, i - 1));
  };

  function renderSourceMeta(item) {
    const likes = Number(item.metrics?.likes || 0);
    const collects = Number(item.metrics?.collects || 0);
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6E655E]">
        <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#EAE2D7] font-medium">
          📍 {item.source_platform || '缺失来源'}
        </span>
        {item.source_url && (
          <a
            href={item.source_url}
            target="_blank"
            rel="noreferrer"
            className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#EAE2D7] hover:border-[#E8554D] text-[#3B3531] inline-flex items-center gap-1"
          >
            原帖链接 <ExternalLink className="w-3 h-3" />
          </a>
        )}
        {(likes > 0 || collects > 0) && (
          <span className="px-2 py-0.5 rounded-full bg-[#FFF7F5] text-[#B93830]">
            赞 {formatCount(likes)} · 藏 {formatCount(collects)}
          </span>
        )}
        {!item.source_valid && (
          <span className="px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#DC2626] font-semibold inline-flex items-center gap-1">
            <AlertCircle className="w-3 h-3" /> {item.source_invalid_reason}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      {/* 顶部快审控制台头部 */}
      <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-lg font-bold text-[#221F1D] flex items-center gap-2">
            ⚡ 候选真图快审台
            <span className="text-xs font-sans font-semibold px-2.5 py-0.5 rounded-full bg-[#FFF1F0] text-[#E8554D]">
              待审 {counts.all} · 高分配对 {counts.high}
            </span>
          </h2>
          <p className="text-xs text-[#7A716A] mt-0.5">
            缺图队列剩 <b>{missingPoses.length}</b> 个动作待补真图 · 快捷键：
            <kbd className="px-1.5 py-0.5 mx-0.5 rounded bg-[#FAF7F2] border border-[#E5DDD2] font-mono">←/→</kbd> 切换 ·
            <kbd className="px-1.5 py-0.5 mx-0.5 rounded bg-[#FAF7F2] border border-[#E5DDD2] font-mono">Enter</kbd> 换上/添加 ·
            <kbd className="px-1.5 py-0.5 mx-0.5 rounded bg-[#FAF7F2] border border-[#E5DDD2] font-mono">Del</kbd> 不要
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => loadInbox({ shuffle: true })}
            className="min-h-[40px] px-3.5 rounded-full bg-white hover:bg-[#FFF1F0] border border-[#E5DDD2] hover:border-[#E8554D] text-[#221F1D] hover:text-[#E8554D] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-55"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#E8554D]' : ''}`} />
            {refreshing ? '换图中…' : '刷新换一批'}
          </button>
          <button
            type="button"
            onClick={() => setShowIngestBar((v) => !v)}
            className="min-h-[40px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5 text-[#E8554D]" />
            {showIngestBar ? '收起进水入口' : '随手丢 / 手动同步'}
          </button>
          <div className="inline-flex bg-[#FAF7F2] p-1 rounded-full border border-[#E5DDD2]">
            <button
              type="button"
              onClick={() => setViewMode('focus')}
              className={`min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${
                viewMode === 'focus' ? 'bg-[#221F1D] text-white' : 'text-[#5E554E]'
              }`}
            >
              <Zap className="w-3.5 h-3.5" /> 连续快审
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${
                viewMode === 'grid' ? 'bg-[#221F1D] text-white' : 'text-[#5E554E]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> 列表
            </button>
          </div>
        </div>
      </div>

      {/* 可折叠进水入口（进水管 C 随手丢 + 手动云端同步） */}
      {showIngestBar && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
            <div className="text-sm font-bold text-[#221F1D] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#E8554D]" />
              进水管 C：分享链接秒抓 / 手机截图直传
            </div>
            <div className="flex gap-2 flex-wrap">
              <select
                value={linkChannel}
                onChange={(e) => setLinkChannel(e.target.value)}
                className="min-h-[44px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              >
                <option value="爆款">🔥 爆款</option>
                <option value="电影">🎬 电影</option>
                <option value="番剧">✨ 番剧</option>
                <option value="获奖">🏆 获奖</option>
              </select>
              <input
                type="text"
                value={shareLink}
                onChange={(e) => setShareLink(e.target.value)}
                placeholder="粘贴作品链接或图片直链 URL…"
                className="flex-1 min-w-[140px] min-h-[44px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              />
              <button
                type="button"
                onClick={handleParseLink}
                disabled={parsingLink}
                className="min-h-[44px] px-4 rounded-full bg-[#221F1D] text-white text-xs font-semibold"
              >
                秒抓
              </button>
              <input ref={uploadRef} type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
              <button
                type="button"
                onClick={() => uploadRef.current?.click()}
                className="min-h-[44px] px-4 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium inline-flex items-center gap-1"
              >
                <Upload className="w-3.5 h-3.5" /> 传截图
              </button>
            </div>
          </div>

          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
            <div className="text-sm font-bold text-[#221F1D] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#E8554D]" />
              进水管 A：手动云端拉取（过五关流水线）
            </div>
            <div className="flex gap-2 flex-wrap">
              <select
                value={syncChannel}
                onChange={(e) => {
                  const v = e.target.value;
                  setSyncChannel(v);
                  setSyncKeyword(v === '番剧' ? '葬送的芙莉莲' : v === '电影' ? '重庆森林' : v === '获奖' ? 'SWPA 索尼世界摄影奖 2026' : 'portrait pose');
                }}
                className="min-h-[44px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium"
              >
                <option value="获奖">🏆 国际获奖人像</option>
                <option value="番剧">✨ 二次元番剧</option>
                <option value="电影">🎬 电影剧照</option>
                <option value="图库">📷 公开图库按词搜</option>
              </select>
              <input
                type="text"
                value={syncKeyword}
                onChange={(e) => setSyncKeyword(e.target.value)}
                placeholder="输入关键词 / 作品名"
                className="flex-1 min-w-[140px] min-h-[44px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              />
              <button
                type="button"
                onClick={handleCloudSync}
                disabled={syncing}
                className="min-h-[44px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? '同步中…' : '立即拉取'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 分组过滤胶囊 */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {[
          ['all', `全部待审 (${counts.all})`],
          ['high', `🎯 高分自动配对 (${counts.high})`],
          ['mid', `🔍 待人工指认 (${counts.mid})`],
          ['low', `✨ 新图素材 (${counts.low})`]
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTierFilter(key);
              setActiveIdx(0);
            }}
            className={`min-h-[40px] px-4 rounded-full text-xs font-semibold whitespace-nowrap border ${
              tierFilter === key ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#4A433D] border-[#E7DFD4]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl bg-[#FFF4F2] border border-[#F2CECA] px-4 py-2.5 text-xs text-[#B93830] font-medium">
          {msg}
        </div>
      )}

      {loading ? (
        <div className="rounded-[20px] bg-white p-10 text-center text-xs text-[#7A716A]">加载快审候选池中…</div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-10 text-center space-y-2">
          <div className="font-editorial text-lg font-bold">当前分组已全部审完！</div>
          <p className="text-xs text-[#7A716A]">
            可点击右上角「随手丢 / 手动同步」进图，或运行本地脚本 <code className="px-1.5 py-0.5 rounded bg-[#FAF7F2]">scripts\collect_for_missing.bat</code> 按缺图队列批量补图。
          </p>
        </div>
      ) : viewMode === 'focus' && currentItem ? (
        /* —— 连续快审主卡片（并排对比新图 vs 插画 + 三大 ≥48px 按钮 + 滑动切换） —— */
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="rounded-[24px] bg-white border border-[#EFEAE2] shadow-[0_6px_24px_rgba(34,31,29,0.06)] overflow-hidden"
        >
          {/* 进度条 + 左右切换 */}
          <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#EFEAE2] flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[#221F1D]">
                第 {activeIdx + 1} / {filteredItems.length} 张
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  currentItem.match_tier === 'high'
                    ? 'bg-[#E8F5E9] text-[#2E7D32]'
                    : currentItem.match_tier === 'mid'
                      ? 'bg-[#FFF8E1] text-[#B26A00]'
                      : 'bg-[#F3F4F6] text-[#5E554E]'
                }`}
              >
                {currentItem.match_tier === 'high'
                  ? `🎯 自动高分配对 · ${currentItem.match_score}分`
                  : currentItem.match_tier === 'mid'
                    ? `🔍 待人工指认 · ${currentItem.match_score}分`
                    : '✨ 新图素材'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={activeIdx <= 0}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                className="min-h-[36px] min-w-[36px] rounded-full bg-white border border-[#E5DDD2] inline-flex items-center justify-center disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={activeIdx >= filteredItems.length - 1}
                onClick={() => setActiveIdx((i) => Math.min(filteredItems.length - 1, i + 1))}
                className="min-h-[36px] min-w-[36px] rounded-full bg-white border border-[#E5DDD2] inline-flex items-center justify-center disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 左：新抓候选真图（支持套图缩略图切换预览） */}
            <div className="lg:col-span-5 space-y-2">
              <div className="text-xs font-bold text-[#221F1D] flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  🆕 新抓候选真图
                  {currentSetImages.length > 1 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFF1F0] text-[#E8554D]">
                      📚 套图 {currentSetImages.length} 张（一键整套入库）
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-normal text-[#7A716A] shrink-0">
                  {currentItem.width}×{currentItem.height} · {currentItem.draft?.main_prop || '空手'} · {currentItem.draft?.posture_type || '站'}
                </span>
              </div>
              <div className="aspect-[3/4] max-h-[440px] w-full rounded-[18px] overflow-hidden bg-[#F2ECE4] relative">
                {currentSetImages[previewImgIdx]?.large_path || currentSetImages[0]?.thumb_path ? (
                  <img
                    src={currentSetImages[previewImgIdx]?.large_path || currentSetImages[previewImgIdx]?.thumb_path || currentSetImages[0]?.large_path}
                    alt="新候选真图"
                    className="w-full h-full object-contain bg-[#F7F3EC]"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#8A817A]">无图</div>
                )}
                <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full text-[11px] bg-black/55 text-white">
                  {currentItem.source_channel} · {currentItem.dimension_type}
                </span>
                {currentSetImages.length > 1 && (
                  <span className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-black/60 text-white">
                    {previewImgIdx + 1} / {currentSetImages.length}
                  </span>
                )}
              </div>
              {currentSetImages.length > 1 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {currentSetImages.map((img, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPreviewImgIdx(idx)}
                      className={`w-14 h-18 rounded-lg overflow-hidden shrink-0 border-2 transition-all ${
                        previewImgIdx === idx ? 'border-[#E8554D] scale-[1.03]' : 'border-transparent opacity-75 hover:opacity-100'
                      }`}
                    >
                      <img src={img.thumb_path || img.large_path} alt={`套图 ${idx + 1}`} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {renderSourceMeta(currentItem)}
            </div>

            {/* 中/右：目标草稿动作 + 当前插画占位图 + 配对理由 + 操作区 */}
            <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                {/* 并排目标动作信息 */}
                <div className="rounded-[18px] bg-[#FAF7F2] border border-[#EAE2D7] p-3.5 flex gap-3.5 items-start">
                  <div className="w-24 h-32 rounded-xl overflow-hidden bg-[#EFE8DD] shrink-0 flex items-center justify-center relative">
                    {currentItem.matched_pose_cover?.thumb ? (
                      <>
                        <img
                          src={currentItem.matched_pose_cover.thumb}
                          alt="当前占位图"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 inset-x-1 text-center py-0.5 rounded bg-black/60 text-white text-[9px]">
                          当前占位
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-[#8A817A] text-center px-2">暂无旧图<br />草稿动作</span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    {currentItem.matched_pose_id ? (
                      <>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs px-2 py-0.5 rounded bg-white border border-[#E5DDD2] text-[#6E655E]">
                            {currentItem.matched_pose_id}
                          </span>
                          <h3 className="font-editorial text-base font-bold text-[#221F1D]">
                            {currentItem.matched_pose_name}
                          </h3>
                        </div>
                        <div className="text-xs text-[#6E655E]">
                          主道具：<b>{currentItem.matched_prop_name}</b> · 姿态：{currentItem.matched_posture_type} · 景别：{currentItem.matched_shot_type}
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <div className="text-xs font-bold text-[#221F1D]">
                          {missingPoses.length > 0
                            ? '尚未锁定单一动作 · 可选动作换图，或直接添加为新动作'
                            : '当前暂无缺图草稿动作 · 可直接添加为新动作，或选已有动作追加/替换'}
                        </div>
                        <select
                          value={manualPosePick[currentItem.id] || ''}
                          onChange={(e) => setManualPosePick((m) => ({ ...m, [currentItem.id]: e.target.value }))}
                          className="w-full min-h-[40px] px-3 rounded-xl bg-white border border-[#E5DDD2] text-xs"
                        >
                          <option value="">
                            {missingPoses.length > 0
                              ? '-- 选择目标草稿/已有动作（留空可直接点下方「添加新动作」）--'
                              : '-- 缺图队列已空，可选已有动作追加/替换（或直接点「添加新动作」）--'}
                          </option>
                          {missingPoses.length > 0 && (
                            <optgroup label={`缺图草稿动作（${missingPoses.length}）`}>
                              {missingPoses.map((mp) => (
                                <option key={mp.pose_id} value={mp.pose_id}>
                                  [{mp.pose_id}] {mp.name}（{mp.prop_name} · {mp.posture_type}）
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {otherPoses.length > 0 && (
                            <optgroup label={`已有真图动作 · 追加/替换（${otherPoses.length}）`}>
                              {otherPoses.map((op) => (
                                <option key={op.id} value={op.id}>
                                  [{op.id}] {op.name}（{op.prop} · {op.posture_type}）
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>
                    )}

                    {/* 配对理由标签 */}
                    {currentItem.match_reason && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {currentItem.match_reason.split(' · ').map((tag, i) => (
                          <span key={i} className="px-2 py-0.5 rounded-full text-[11px] bg-white border border-[#E5DDD2] text-[#4A433D]">
                            ✓ {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Top-3 备选动作一键改绑（避免多走一次待指认区） */}
                {Array.isArray(currentItem.candidate_matches) && currentItem.candidate_matches.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#7A716A]">
                      💡 备选高相关草稿动作（点一下直接改配并转「可用」）：
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {currentItem.candidate_matches.map((cand) => (
                        <button
                          key={cand.pose_id}
                          type="button"
                          disabled={!currentItem.source_valid || busyId === currentItem.id}
                          onClick={() => handleSwap(currentItem, cand.pose_id)}
                          className={`min-h-[36px] px-3 rounded-full text-xs border inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                            cand.pose_id === currentItem.matched_pose_id
                              ? 'bg-[#FFF1F0] border-[#E8554D] text-[#B93830] font-semibold'
                              : 'bg-white border-[#E5DDD2] hover:border-[#E8554D] text-[#3B3531]'
                          }`}
                        >
                          <span>{cand.pose_id} {cand.pose_name}</span>
                          <span className="text-[10px] opacity-75">{cand.score}分</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 原帖正文内容（如有） + Gemini 打标摘要 */}
                {currentItem.note_content && (
                  <div className="rounded-xl bg-[#FFFDF9] border border-[#EAE2D7] p-3 text-xs space-y-1">
                    <div className="font-bold text-[#221F1D]">📝 原帖正文与拍摄干货</div>
                    <p className="text-[#4A433D] leading-relaxed whitespace-pre-line max-h-28 overflow-y-auto">
                      {currentItem.note_content}
                    </p>
                  </div>
                )}
                <div className="rounded-xl bg-[#FAF7F2]/70 border border-[#EFEAE2] p-3 text-xs space-y-1">
                  <div className="font-semibold text-[#4A433D]">
                    AI 打标草稿：{currentItem.draft?.main_prop || '空手'} · {currentItem.draft?.posture_type || '站'} · {currentItem.draft?.shot_type || '半身'}
                    {(currentItem.draft?.fit_scenes || []).length > 0 && ` · 场景：${currentItem.draft.fit_scenes.join('、')}`}
                  </div>
                  {currentItem.draft?.pose_description && (
                    <div className="text-[#6E655E]">姿态描述：{currentItem.draft.pose_description}</div>
                  )}
                </div>

                {/* 另建新动作折叠表单（适用于低分新图素材） */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowCreateNew((v) => !v)}
                    className="text-xs text-[#6E655E] hover:text-[#E8554D] inline-flex items-center gap-1 font-medium"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    {showCreateNew ? '收起另建新动作' : '这张图适合作为新动作？展开直接另建上架'}
                  </button>
                  {showCreateNew && (
                    <div className="mt-2 p-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2] space-y-2 text-xs">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={draftEdits[currentItem.id]?.name || ''}
                          onChange={(e) =>
                            setDraftEdits((m) => ({
                              ...m,
                              [currentItem.id]: { ...(m[currentItem.id] || {}), name: e.target.value }
                            }))
                          }
                          placeholder="新动作名称"
                          className="flex-1 min-h-[38px] px-3 rounded-lg bg-white border border-[#E5DDD2]"
                        />
                        <select
                          value={draftEdits[currentItem.id]?.main_prop || '空手'}
                          onChange={(e) =>
                            setDraftEdits((m) => ({
                              ...m,
                              [currentItem.id]: { ...(m[currentItem.id] || {}), main_prop: e.target.value }
                            }))
                          }
                          className="min-h-[38px] px-2.5 rounded-lg bg-white border border-[#E5DDD2]"
                        >
                          {(dicts.props || []).map((p) => (
                            <option key={p.id} value={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        rows={2}
                        value={draftEdits[currentItem.id]?.model_directive || ''}
                        onChange={(e) =>
                          setDraftEdits((m) => ({
                            ...m,
                            [currentItem.id]: { ...(m[currentItem.id] || {}), model_directive: e.target.value }
                          }))
                        }
                        placeholder="模特口令"
                        className="w-full p-2 rounded-lg bg-white border border-[#E5DDD2]"
                      />
                      <button
                        type="button"
                        disabled={!currentItem.source_valid || busyId === currentItem.id}
                        onClick={() => handleAcceptAsNew(currentItem)}
                        className="min-h-[40px] px-4 rounded-full bg-[#221F1D] text-white font-semibold disabled:opacity-50"
                      >
                        ✨ 另建新动作并直接上架
                      </button>
                    </div>
                  )}
                </div>
              </div>

                {/* 核心快审按钮（均 >= 48px 触控区；原无旧图可直接点击「添加新动作」一键上架） */}
              {(() => {
                const hasTargetPose = Boolean(currentItem.matched_pose_id || manualPosePick[currentItem.id]);
                return (
                  <div className="pt-2 border-t border-[#F3EEE6] grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      disabled={busyId === currentItem.id}
                      onClick={() => handleReject(currentItem)}
                      className="min-h-[48px] px-3 rounded-2xl bg-[#FAF7F2] hover:bg-[#FEE2E2] hover:text-[#B91C1C] border border-[#E5DDD2] text-[#5E554E] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" /> 不要
                    </button>

                    <button
                      type="button"
                      disabled={busyId === currentItem.id || !currentItem.matched_pose_id}
                      onClick={() => handleUnassign(currentItem)}
                      className="min-h-[48px] px-3 rounded-2xl bg-[#FFF8E1] hover:bg-[#FFECB3] border border-[#F0D38A] text-[#9A5B13] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 transition-colors"
                    >
                      <Shuffle className="w-4 h-4" /> 配错了
                    </button>

                    <button
                      type="button"
                      disabled={busyId === currentItem.id || !currentItem.source_valid}
                      onClick={() => handleAcceptAsNew(currentItem)}
                      className={`min-h-[48px] px-3 rounded-2xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 transition-colors ${
                        !hasTargetPose
                          ? 'bg-[#E8554D] hover:bg-[#D9463E] text-white shadow-xs'
                          : 'bg-[#221F1D] hover:bg-[#3A3532] text-white'
                      }`}
                    >
                      <PlusCircle className="w-4 h-4" /> {currentSetImages.length > 1 ? `整套添加 (${currentSetImages.length}张)` : '添加新动作'}
                    </button>

                    <button
                      type="button"
                      disabled={busyId === currentItem.id || !currentItem.source_valid || !hasTargetPose}
                      onClick={() => handleSwap(currentItem)}
                      className={`min-h-[48px] px-3 rounded-2xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 transition-colors ${
                        hasTargetPose
                          ? 'bg-[#E8554D] hover:bg-[#D9463E] text-white shadow-xs'
                          : 'bg-[#FAF7F2] border border-[#E5DDD2] text-[#8A817A]'
                      }`}
                    >
                      <Check className="w-4 h-4" /> {currentSetImages.length > 1 ? `换上这套 (${currentSetImages.length}张)` : '换上这张'}
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      ) : (
        /* —— 网格总览模式 —— */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredItems.map((it, idx) => (
            <div key={it.id} className="rounded-[20px] bg-white border border-[#EFEAE2] p-3.5 flex gap-3.5">
              <div
                onClick={() => {
                  setActiveIdx(idx);
                  setViewMode('focus');
                }}
                className="w-28 h-36 rounded-xl overflow-hidden bg-[#F2ECE4] shrink-0 cursor-pointer relative"
              >
                {it.thumb_path && <img src={it.thumb_path} alt="候选图" className="w-full h-full object-cover" />}
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px]">
                  {it.match_score}分
                </span>
                {Number(it.image_count || 1) > 1 && (
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#E8554D] text-white text-[10px] font-bold">
                    套图 {it.image_count}张
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-0 flex flex-col justify-between text-xs space-y-2">
                <div className="space-y-1">
                  <div className="font-bold text-[#221F1D] truncate">
                    {it.matched_pose_id ? `🎯 ${it.matched_pose_id} ${it.matched_pose_name}` : it.draft?.name || '待指认新图'}
                  </div>
                  <div className="text-[11px] text-[#7A716A] line-clamp-2">{it.match_reason}</div>
                  {renderSourceMeta(it)}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleReject(it)}
                    className="min-h-[44px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2] text-[#5E554E] font-semibold"
                  >
                    不要
                  </button>
                  {it.matched_pose_id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleUnassign(it)}
                        className="min-h-[44px] px-3 rounded-xl bg-[#FFF8E1] text-[#9A5B13] font-semibold"
                      >
                        配错了
                      </button>
                      <button
                        type="button"
                        disabled={!it.source_valid || busyId === it.id}
                        onClick={() => handleSwap(it)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#E8554D] text-white font-semibold disabled:opacity-45"
                      >
                        ✅ 换上这张
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!it.source_valid || busyId === it.id}
                      onClick={() => handleAcceptAsNew(it)}
                      className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#E8554D] text-white font-semibold disabled:opacity-45"
                    >
                      ＋ 直接添加
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
