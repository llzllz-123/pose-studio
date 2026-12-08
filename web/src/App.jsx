import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Camera, ClipboardList, Inbox, Settings, Trophy } from 'lucide-react';
import { api, loadOfflineSessionMirror, saveOfflineSessionMirror, prefetchApi, getContributorProfile } from './api.js';
import CatalogView from './views/CatalogView.jsx';
import MatchView from './views/MatchView.jsx';
import ShootListView from './views/ShootListView.jsx';
import InboxView from './views/InboxView.jsx';
import AdminView from './views/AdminView.jsx';
import PoseDetailModal from './components/PoseDetailModal.jsx';
import WikiLeaderboardModal from './components/WikiLeaderboardModal.jsx';

const SPLASH_SEEN_KEY = 'pose_studio_splash_seen';

export default function App() {
  // 说明书 13.4：极简暖白衬线体开场，首次 <= 1.2s，日常启动 <= 0.5s，随时可点击跳过，绝不用深色 HUD 动画
  const [showSplash, setShowSplash] = useState(true);
  const [tab, setTab] = useState('catalog'); // catalog | match | list | inbox | admin
  const [dicts, setDicts] = useState({ props: [], scenes: [], options: {}, inboxPending: 0 });
  const [health, setHealth] = useState(null);
  const [session, setSession] = useState(() => loadOfflineSessionMirror() || { items: [], done_count: 0, total_count: 0 });
  const [activePoseId, setActivePoseId] = useState(null);
  const [activePoseSeed, setActivePoseSeed] = useState(null);
  const [activeSceneElements, setActiveSceneElements] = useState([]);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [contributorProfile, setContributorProfile] = useState(() => getContributorProfile());

  function handleOpenPose(poseId, seedPose = null) {
    setActivePoseId(poseId);
    setActivePoseSeed(seedPose);
  }

  function handlePrefetchTab(tabKey) {
    if (tabKey === 'match') prefetchApi('/api/prop-presets');
    else if (tabKey === 'list') prefetchApi('/api/sessions/history');
    else if (tabKey === 'inbox') prefetchApi('/api/inbox?status=%E5%BE%85%E5%AE%A1');
  }

  useEffect(() => {
    const seen = sessionStorage.getItem(SPLASH_SEEN_KEY);
    const ms = seen ? 420 : 1050;
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    const timer = setTimeout(() => setShowSplash(false), ms);
    return () => clearTimeout(timer);
  }, []);

  async function refreshCore() {
    try {
      const [d, s, h] = await Promise.all([api('/api/dictionaries'), api('/api/sessions/active'), api('/api/health')]);
      setDicts(d);
      if (s) {
        setSession(s);
        saveOfflineSessionMirror(s);
      }
      setHealth(h);
    } catch {
      // 户外离线状态自动沿用 Service Worker 与 localStorage 镜像
    }
  }

  useEffect(() => {
    refreshCore();
  }, []);

  const shootPoseIds = useMemo(() => new Set((session?.items || []).map((i) => i.pose_id)), [session]);

  async function handleLikePose(pose) {
    return api(`/api/poses/${pose.id}/like`, { method: 'POST' });
  }

  async function handleToggleFav(pose) {
    if (pose.is_fav) return api(`/api/favorites/${pose.id}`, { method: 'DELETE' });
    return api(`/api/favorites/${pose.id}`, { method: 'POST' });
  }

  async function handleAddSingleShoot(poseId) {
    const updated = await api('/api/sessions/active/items', {
      method: 'POST',
      body: { pose_ids: [poseId] }
    });
    setSession(updated);
    saveOfflineSessionMirror(updated);
  }

  async function handleAddBatchShoot(payload) {
    const updated = await api('/api/sessions/active/items', {
      method: 'POST',
      body: payload
    });
    setSession(updated);
    saveOfflineSessionMirror(updated);
  }

  function handleSessionUpdated(next) {
    setSession(next);
    saveOfflineSessionMirror(next);
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221F1D]">
      {/* 极简浅色杂志开场（点击任意处立即跳过） */}
      {showSplash && (
        <div
          onClick={() => setShowSplash(false)}
          className="fixed inset-0 z-50 bg-[#FAF7F2] flex flex-col items-center justify-center px-6 text-center cursor-pointer transition-opacity"
        >
          <span className="text-[11px] tracking-[0.28em] uppercase text-[#9A8F85] mb-3">PORTRAIT POSING FIELD GUIDE</span>
          <h1 className="font-editorial text-3xl sm:text-4xl font-bold text-[#221F1D] tracking-wide">
            人像拍照动作大全
          </h1>
          <p className="font-editorial text-sm text-[#6E655E] mt-2.5">先选所携道具 · 再识现场光影 · 让每一帧都有章可循</p>
          <span className="mt-8 text-[11px] text-[#A89E94]">轻触跳过 →</span>
        </div>
      )}

      {/* 顶部杂志感导航头（手机精简 + 电脑完整导航） */}
      <header className="sticky top-0 z-30 bg-[#FAF7F2]/92 backdrop-blur-md border-b border-[#ECE5DB]">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button type="button" onClick={() => setTab('catalog')} className="flex items-baseline gap-2 text-left">
            <span className="font-editorial text-xl font-bold tracking-tight text-[#221F1D]">动作大全</span>
            <span className="hidden sm:inline text-xs text-[#8A817A]">摄影师外拍现场助手</span>
          </button>

          {/* 电脑端顶部中置导航 */}
          <nav className="hidden sm:flex items-center gap-1 bg-white p-1 rounded-full border border-[#EAE2D7]">
            {[
              ['catalog', '动作大全', BookOpen],
              ['match', '实景匹配', Camera],
              ['list', `待拍清单 (${session?.total_count || 0})`, ClipboardList]
            ].map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                data-flight-target={key === 'list' ? 'list' : undefined}
                onPointerDown={() => handlePrefetchTab(key)}
                onMouseEnter={() => handlePrefetchTab(key)}
                onClick={() => setTab(key)}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  tab === key ? 'bg-[#E8554D] text-white' : 'text-[#5E554E] hover:text-[#221F1D]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </nav>

          {/* 右上角：Wiki 荣誉墙 + 发现新图（带小红点计数）+ 后台管理入口（带共建待审红点） */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onPointerDown={() => prefetchApi('/api/wiki/leaderboard')}
              onClick={() => setLeaderboardOpen(true)}
              aria-label="Wiki 共建荣誉墙"
              className="min-h-[38px] px-2.5 sm:px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 border bg-white text-[#5E554E] border-[#E8E0D5] hover:border-[#E8554D] hover:text-[#221F1D] transition-colors"
            >
              <Trophy className="w-3.5 h-3.5 text-[#E8554D]" />
              <span className="hidden lg:inline">{contributorProfile.nickname || '荣誉墙'}</span>
            </button>

            <button
              type="button"
              onPointerDown={() => handlePrefetchTab('inbox')}
              onClick={() => setTab('inbox')}
              className={`relative min-h-[38px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                tab === 'inbox' ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#221F1D] border-[#E8E0D5]'
              }`}
            >
              <Inbox className="w-3.5 h-3.5" />
              <span>发现新图</span>
              {dicts.inboxPending > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    tab === 'inbox' ? 'bg-white text-[#E8554D]' : 'bg-[#FF2442] text-white'
                  }`}
                >
                  {dicts.inboxPending}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('admin')}
              aria-label="后台管理"
              className={`relative min-h-[38px] px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 border transition-colors ${
                tab === 'admin' ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-white text-[#5E554E] border-[#E8E0D5]'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden md:inline">库管理</span>
              {(health?.wikiPending || 0) > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-[#E8554D] text-white">
                  {health.wikiPending}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* 主体内容容器 */}
      <main className="max-w-6xl mx-auto px-3.5 sm:px-4 pt-3">
        {tab === 'catalog' && (
          <CatalogView
            dicts={dicts}
            shootPoseIds={shootPoseIds}
            onOpenPose={handleOpenPose}
            onLikePose={handleLikePose}
            onToggleFav={handleToggleFav}
            onAddShoot={handleAddSingleShoot}
            onGoMatch={() => setTab('match')}
          />
        )}

        {tab === 'match' && (
          <MatchView
            dicts={dicts}
            shootPoseIds={shootPoseIds}
            onOpenPose={handleOpenPose}
            onAddShootBatch={handleAddBatchShoot}
            onSceneContextChange={setActiveSceneElements}
          />
        )}

        {tab === 'list' && (
          <ShootListView
            session={session}
            onSessionUpdated={handleSessionUpdated}
            onOpenPose={handleOpenPose}
            onGoCatalog={() => setTab('catalog')}
          />
        )}

        {tab === 'inbox' && <InboxView dicts={dicts} onAccepted={refreshCore} />}

        {tab === 'admin' && (
          <AdminView dicts={dicts} health={health} onDataMutated={refreshCore} onOpenPose={handleOpenPose} />
        )}
      </main>

      {/* 手机端仿小红书底部三主入口导航栏 */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white/96 backdrop-blur-md border-t border-[#ECE5DB] px-2 pb-[env(safe-area-inset-bottom)]">
        <div className="h-14 grid grid-cols-3 items-center">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              tab === 'catalog' ? 'text-[#E8554D]' : 'text-[#766E67]'
            }`}
          >
            <BookOpen className="w-5 h-5" />
            <span>动作大全</span>
          </button>

          <button
            type="button"
            onPointerDown={() => handlePrefetchTab('match')}
            onClick={() => setTab('match')}
            className="h-full flex flex-col items-center justify-center"
          >
            <span
              className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1 shadow-xs ${
                tab === 'match' ? 'bg-[#221F1D] text-white' : 'bg-[#E8554D] text-white'
              }`}
            >
              <Camera className="w-4 h-4" />
              实景匹配
            </span>
          </button>

          <button
            type="button"
            data-flight-target="list"
            onPointerDown={() => handlePrefetchTab('list')}
            onClick={() => setTab('list')}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              tab === 'list' ? 'text-[#E8554D]' : 'text-[#766E67]'
            }`}
          >
            <ClipboardList className="w-5 h-5" />
            <span>待拍清单{session?.total_count ? `(${session.total_count})` : ''}</span>
          </button>
        </div>
      </nav>

      {/* 动作详情弹窗（四件套 + 5 维建议 + 实景贴纸 + 变体 + 现场打分，0ms Prepage 秒开） */}
      <PoseDetailModal
        poseId={activePoseId}
        initialPose={activePoseSeed}
        inShootList={activePoseId ? shootPoseIds.has(activePoseId) : false}
        activeSceneElements={activeSceneElements}
        onClose={() => {
          setActivePoseId(null);
          setActivePoseSeed(null);
        }}
        onSelectPose={handleOpenPose}
        onLikePose={handleLikePose}
        onToggleFav={handleToggleFav}
        onAddShoot={handleAddSingleShoot}
        onFeedbackSaved={refreshCore}
        onOpenLeaderboard={() => setLeaderboardOpen(true)}
      />

      {/* 全站 Wiki 共建荣誉墙弹窗 */}
      <WikiLeaderboardModal
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        onProfileSaved={setContributorProfile}
      />
    </div>
  );
}
