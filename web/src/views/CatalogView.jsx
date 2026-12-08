import React, { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal, Heart, Camera, X, RotateCcw, Sparkles, Clock, RefreshCw } from 'lucide-react';
import {
  api,
  prefetchApi,
  loadCatalogSnapshot,
  saveCatalogSnapshot,
  loadSmartFavHistory,
  pushSmartFavHistory,
  clearSmartFavHistory
} from '../api.js';
import { computeBalancedMasonryColumns } from '../utils/masonryLayout.js';
import PoseCard from '../components/PoseCard.jsx';

const TOP_CHANNELS = [
  { key: '全部', label: '推荐全部' },
  { key: '电影', label: '🎬 电影大片' },
  { key: '获奖', label: '🏆 获奖人像' },
  { key: '番剧', label: '✨ 番剧主角' }
];

const DEFAULT_SCENE_GROUPS = [
  '海边',
  '街道',
  '公园',
  '花海',
  '室内窗边',
  '古风建筑',
  '竹林森林',
  '咖啡馆',
  '校园',
  '夜景灯光',
  '影棚肖像'
];

const SMART_GROUP_TABS = [
  { key: 'props', label: '按道具', filterKey: 'prop' },
  { key: 'styles', label: '按风格', filterKey: 'style' },
  { key: 'scenes', label: '按场景', filterKey: 'scene' },
  { key: 'shots', label: '按景别', filterKey: 'shot' }
];

function getResponsiveColCount() {
  if (typeof window === 'undefined') return 2;
  if (window.innerWidth >= 1024) return 4;
  if (window.innerWidth >= 768) return 3;
  return 2;
}

export default function CatalogView({ dicts, shootPoseIds, onOpenPose, onLikePose, onToggleFav, onAddShoot, onGoMatch }) {
  const initialSnap = useMemo(() => loadCatalogSnapshot(), []);
  const [channel, setChannel] = useState('全部');
  const [prop, setProp] = useState('全部');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filters, setFilters] = useState({
    outfit: '',
    style: '',
    shot: '',
    scene: '',
    difficulty: '',
    dimension: '',
    fav: false
  });
  const [poses, setPoses] = useState(() => initialSnap?.items || []);
  const [total, setTotal] = useState(() => initialSnap?.total || 0);
  const [loading, setLoading] = useState(() => !(initialSnap?.items?.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [colCount, setColCount] = useState(getResponsiveColCount);

  // 借鉴可颂 SmartCollection：智能收藏夹自动分组 + 收藏内搜索历史
  const [smartFav, setSmartFav] = useState({ total: 0, groups: { props: [], styles: [], scenes: [], shots: [] } });
  const [smartGroupTab, setSmartGroupTab] = useState('props');
  const [favHistory, setFavHistory] = useState(() => loadSmartFavHistory());

  useEffect(() => {
    const onResize = () => setColCount(getResponsiveColCount());
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = q.trim();
      setDebouncedQ(trimmed);
      if (filters.fav && trimmed.length >= 2) {
        setFavHistory(pushSmartFavHistory(trimmed));
      }
    }, 220);
    return () => clearTimeout(t);
  }, [q, filters.fav]);

  const isDefaultHomeQuery =
    channel === '全部' &&
    prop === '全部' &&
    !debouncedQ &&
    !filters.outfit &&
    !filters.style &&
    !filters.shot &&
    !filters.scene &&
    !filters.difficulty &&
    !filters.dimension &&
    !filters.fav;

  function buildQueryParams({ randomize = false } = {}) {
    const params = new URLSearchParams({ size: '160' });
    if (channel !== '全部') params.set('channel', channel);
    if (prop !== '全部') params.set('prop', prop);
    if (debouncedQ) params.set('q', debouncedQ);
    if (filters.outfit) params.set('outfit', filters.outfit);
    if (filters.style) params.set('style', filters.style);
    if (filters.shot) params.set('shot', filters.shot);
    if (filters.scene) params.set('scene', filters.scene);
    if (filters.difficulty) params.set('difficulty', filters.difficulty);
    if (filters.dimension) params.set('dimension', filters.dimension);
    if (filters.fav) params.set('fav', '1');
    if (randomize) {
      params.set('sort', 'random');
      const excludeCount = Math.min(20, Math.floor(poses.length / 2));
      if (excludeCount > 0) {
        params.set(
          'exclude_top',
          poses
            .slice(0, excludeCount)
            .map((p) => p.id)
            .join(',')
        );
      }
    }
    return params;
  }

  async function fetchList() {
    if (!isDefaultHomeQuery || poses.length === 0) setLoading(true);
    try {
      const params = buildQueryParams();
      const res = await api(`/api/poses?${params.toString()}`);
      const items = res.items || [];
      setPoses(items);
      setTotal(res.total || 0);
      if (isDefaultHomeQuery && items.length > 0) {
        saveCatalogSnapshot(items, res.total || items.length);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleRefreshBatch() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const params = buildQueryParams({ randomize: true });
      const res = await api(`/api/poses?${params.toString()}`, { bypassCache: true });
      const items = res.items || [];
      setPoses(items);
      setTotal(res.total || 0);
      if (isDefaultHomeQuery && items.length > 0) {
        saveCatalogSnapshot(items, res.total || items.length);
      }
      if (typeof window !== 'undefined' && window.scrollY > 240) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    fetchList();
  }, [channel, prop, debouncedQ, filters]);

  // 开启收藏态时拉取智能收藏夹自动分组统计
  useEffect(() => {
    if (!filters.fav) return;
    api('/api/favorites/smart-summary')
      .then((res) => {
        if (res?.groups) setSmartFav(res);
      })
      .catch(() => {});
  }, [filters.fav, poses.length]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  // 借鉴可颂 calc-height.js：确定性最短列优先均衡瀑布流，保持自然从左到右阅读顺序且杜绝跨栏抖动
  const masonryColumns = useMemo(() => {
    const colWidth = colCount === 4 ? 260 : colCount === 3 ? 240 : 180;
    return computeBalancedMasonryColumns(poses, colCount, colWidth);
  }, [poses, colCount]);

  async function handleCardLike(pose) {
    const res = await onLikePose(pose);
    setPoses((prev) =>
      prev.map((p) => (p.id === pose.id ? { ...p, cover: { ...(p.cover || {}), likes: res.likes } } : p))
    );
  }

  async function handleCardFav(pose) {
    const res = await onToggleFav(pose);
    setPoses((prev) => {
      const next = prev.map((p) =>
        p.id === pose.id
          ? { ...p, is_fav: res.is_fav, cover: { ...(p.cover || {}), collects: res.collects } }
          : p
      );
      return filters.fav && !res.is_fav ? next.filter((p) => p.id !== pose.id) : next;
    });
    if (filters.fav) {
      api('/api/favorites/smart-summary', { bypassCache: true }).then(setSmartFav).catch(() => {});
    }
  }

  function handleSmartGroupClick(groupKey, itemName) {
    if (groupKey === 'props') {
      setProp((cur) => (cur === itemName ? '全部' : itemName));
    } else if (groupKey === 'styles') {
      setFilters((f) => ({ ...f, style: f.style === itemName ? '' : itemName }));
    } else if (groupKey === 'scenes') {
      setFilters((f) => ({ ...f, scene: f.scene === itemName ? '' : itemName }));
    } else if (groupKey === 'shots') {
      setFilters((f) => ({ ...f, shot: f.shot === itemName ? '' : itemName }));
    }
  }

  function isSmartChipActive(groupKey, itemName) {
    if (groupKey === 'props') return prop === itemName;
    if (groupKey === 'styles') return filters.style === itemName;
    if (groupKey === 'scenes') return filters.scene === itemName;
    if (groupKey === 'shots') return filters.shot === itemName;
    return false;
  }

  const activeSmartChips = smartFav?.groups?.[smartGroupTab] || [];

  return (
    <div className="space-y-3 pb-24">
      {/* 仿小红书顶部一级频道栏（触碰即预加载对应频道） */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-[#ECE5DB] pb-2">
        {TOP_CHANNELS.map((c) => {
          const active = channel === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onPointerDown={() => {
                if (c.key !== channel) {
                  const qs = c.key === '全部' ? 'size=160' : `size=160&channel=${encodeURIComponent(c.key)}`;
                  prefetchApi(`/api/poses?${qs}`);
                }
              }}
              onClick={() => setChannel(c.key)}
              className={`min-h-[40px] px-3.5 rounded-full text-[14px] whitespace-nowrap transition-all ${
                active
                  ? 'font-bold text-[#221F1D] bg-white shadow-2xs border border-[#E8DFD3]'
                  : 'text-[#766E67] hover:text-[#221F1D]'
              }`}
            >
              {c.label}
              {active && <span className="block mx-auto mt-0.5 w-4 h-0.5 rounded-full bg-[#E8554D]" />}
            </button>
          );
        })}
      </div>

      {/* 搜索框（普通/收藏内双模式）+ 智能收藏夹快捷态 + 高级筛选 */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8D837B] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              filters.fav
                ? '在已收藏的姿势中秒搜（如：逆光 / 汉服 / 坐 / 伞）'
                : '搜动作、道具、电影或番剧角色（如：芙莉莲 / 卧虎藏龙 / 回眸）'
            }
            className="w-full min-h-[44px] pl-10 pr-8 rounded-full bg-white border border-[#E8E0D5] text-sm placeholder:text-[#9D938B] focus:outline-none focus:border-[#E8554D]"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#F2ECE4] flex items-center justify-center text-[#6E655E]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          data-flight-target="fav"
          onPointerDown={() => prefetchApi('/api/favorites/smart-summary')}
          onClick={() => setFilters((f) => ({ ...f, fav: !f.fav }))}
          aria-label="仅看智能收藏夹"
          className={`min-h-[44px] px-3.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
            filters.fav ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#3B3531] border-[#E8E0D5]'
          }`}
        >
          <Heart className="w-3.5 h-3.5" fill={filters.fav ? '#FFFFFF' : 'none'} />
          {filters.fav ? '智能收藏' : '收藏'}
        </button>

        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className={`min-h-[44px] px-3.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
            activeFilterCount > (filters.fav ? 1 : 0)
              ? 'bg-[#FFF1F0] text-[#E8554D] border-[#E8554D]'
              : 'bg-white text-[#3B3531] border-[#E8E0D5]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          筛选{activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
        </button>
      </div>

      {/* 借鉴可颂 SmartCollection：智能收藏夹自动多维分组 + 收藏内搜索历史 */}
      {filters.fav && (
        <section className="rounded-[18px] bg-white border border-[#F0D8D3] p-3.5 space-y-2.5 animate-soft-in">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#221F1D]">
              <Sparkles className="w-3.5 h-3.5 text-[#E8554D]" />
              <span>智能收藏夹 · 自动归类（共 {smartFav.total || total} 个）</span>
            </div>
            <div className="flex items-center gap-1">
              {SMART_GROUP_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSmartGroupTab(t.key)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                    smartGroupTab === t.key ? 'bg-[#221F1D] text-white' : 'bg-[#FAF7F2] text-[#6E655E]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {activeSmartChips.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {activeSmartChips.map((chip) => {
                const active = isSmartChipActive(smartGroupTab, chip.name);
                return (
                  <button
                    key={chip.name}
                    type="button"
                    onClick={() => handleSmartGroupClick(smartGroupTab, chip.name)}
                    className={`min-h-[32px] px-3 rounded-full text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-[#E8554D] text-white border-[#E8554D]'
                        : 'bg-[#FAF7F2] text-[#3B3531] border-[#EAE2D7] hover:border-[#E8554D]'
                    }`}
                  >
                    {chip.name} <span className="opacity-75">({chip.count})</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-[#8A817A]">
              点击任意动作卡片左下角 🔖 收藏后，这里会自动按道具、风格、场景与景别归类，外拍现场 1 秒找回。
            </div>
          )}

          {favHistory.length > 0 && (
            <div className="pt-2 border-t border-[#F5F1EB] flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
              <Clock className="w-3 h-3 text-[#9E948B] shrink-0" />
              <span className="text-[#9E948B] shrink-0">最近搜过：</span>
              {favHistory.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  onClick={() => setQ(kw)}
                  className="px-2.5 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-[#5E554E] whitespace-nowrap hover:border-[#E8554D]"
                >
                  {kw}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFavHistory(clearSmartFavHistory())}
                className="ml-auto text-[#A69C93] hover:text-[#E8554D] shrink-0"
              >
                清空
              </button>
            </div>
          )}
        </section>
      )}

      {/* 二级道具筛选横向胶囊栏（说明书 13.3：选中态为珊瑚红填充） */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
        {['全部', ...(dicts.props || []).map((p) => p.name)].map((pName) => {
          const active = prop === pName;
          return (
            <button
              key={pName}
              type="button"
              onClick={() => setProp(pName)}
              className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#E8554D] text-white shadow-2xs'
                  : 'bg-white text-[#4A433D] border border-[#EAE2D7] hover:border-[#E8554D]/50'
              }`}
            >
              {pName === '全部' ? '全部道具' : pName}
            </button>
          );
        })}
      </div>

      {/* 三级场景筛选横向胶囊栏（外拍大场景快速筛选，与筛选抽屉 scene 联动） */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
        {['全部', ...(dicts.sceneGroups?.length ? dicts.sceneGroups.map((s) => s.name) : DEFAULT_SCENE_GROUPS)].map((sName) => {
          const active = sName === '全部' ? !filters.scene : filters.scene === sName;
          return (
            <button
              key={sName}
              type="button"
              onClick={() => setFilters((f) => ({ ...f, scene: sName === '全部' ? '' : f.scene === sName ? '' : sName }))}
              className={`min-h-[36px] px-3.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#E8554D] text-white shadow-2xs'
                  : 'bg-white text-[#4A433D] border border-[#EAE2D7] hover:border-[#E8554D]/50'
              }`}
            >
              {sName === '全部' ? '全部场景' : sName}
            </button>
          );
        })}
      </div>

      {/* 突出的「拍实景找动作」现场引导横幅卡片 */}
      <div className="rounded-[18px] bg-gradient-to-r from-[#FFF3F1] via-white to-[#FAF3EB] border border-[#F2D5D0] p-3.5 flex items-center justify-between gap-3">
        <div>
          <div className="font-editorial text-[15px] font-bold text-[#221F1D]">到了外拍现场不知道怎么摆？</div>
          <div className="text-xs text-[#6E655E] mt-0.5">先勾所带道具 → 拍一张环境照（自动读 EXIF 焦段/GPS）→ 秒配高契合动作</div>
        </div>
        <button
          type="button"
          onClick={onGoMatch}
          className="min-h-[42px] px-4 rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 shadow-xs"
        >
          <Camera className="w-3.5 h-3.5" />
          拍场景找动作
        </button>
      </div>

      {/* 结果统计提示 + 一键刷新换一批 */}
      <div className="flex items-center justify-between gap-2 text-xs text-[#7A716A] px-1">
        <span>共 {total} 个可实拍动作（点击秒开四件套与 5 维拍摄建议）</span>
        <div className="flex items-center gap-2 shrink-0">
          {(q || prop !== '全部' || channel !== '全部' || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={() => {
                setChannel('全部');
                setProp('全部');
                setQ('');
                setFilters({ outfit: '', style: '', shot: '', scene: '', difficulty: '', dimension: '', fav: false });
              }}
              className="inline-flex items-center gap-1 text-[#E8554D] font-medium"
            >
              <RotateCcw className="w-3 h-3" /> 重置筛选
            </button>
          )}
          <button
            type="button"
            onClick={handleRefreshBatch}
            disabled={refreshing || loading}
            className="min-h-[34px] px-3 rounded-full bg-white hover:bg-[#FFF1F0] border border-[#E7DFD4] hover:border-[#E8554D] text-[#3B3531] hover:text-[#E8554D] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-55 shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#E8554D]' : ''}`} />
            {refreshing ? '换图中…' : '刷新换一批'}
          </button>
        </div>
      </div>

      {/* 确定性算高均衡瀑布流（手机 2 列，平板 3 列，宽屏电脑 4 列，从左到右自然顺序 + 零跳动） */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 items-start">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="rounded-[18px] bg-white p-3 border border-[#EFEAE2]">
              <div className="w-full h-52 rounded-xl bg-[#F0EAE1] animate-pulse" />
              <div className="h-4 w-2/3 bg-[#F0EAE1] rounded mt-3 animate-pulse" />
              <div className="h-3 w-full bg-[#F5F0E9] rounded mt-2 animate-pulse" />
            </div>
          ))}
        </div>
      ) : poses.length === 0 ? (
        <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-10 text-center space-y-2">
          <div className="font-editorial text-lg font-bold text-[#221F1D]">
            {filters.fav ? '当前收藏分组下暂无动作' : '当前筛选下暂无动作'}
          </div>
          <p className="text-xs text-[#7A716A]">
            {filters.fav ? '试试清空收藏内搜索词，或先浏览动作大全点 🔖 收藏心仪姿势' : '试试切换上方频道胶囊，或点右上角「发现新图」联网同步新动作'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 items-start">
          {masonryColumns.map((colItems, colIdx) => (
            <div key={colIdx} className="min-w-0">
              {colItems.map((pose) => (
                <PoseCard
                  key={pose.id}
                  pose={pose}
                  inShootList={shootPoseIds.has(pose.id)}
                  onOpen={onOpenPose}
                  onLike={handleCardLike}
                  onToggleFav={handleCardFav}
                  onAddShoot={onAddShoot}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {/* 悬浮快捷刷新换一批按钮（浏览到页面下方也能随手换新图） */}
      {poses.length > 1 && (
        <button
          type="button"
          onClick={handleRefreshBatch}
          disabled={refreshing || loading}
          aria-label="刷新换一批照片"
          title="刷新换一批不同照片"
          className="fixed bottom-20 sm:bottom-6 right-4 sm:right-6 z-30 min-h-[44px] px-4 rounded-full bg-[#221F1D]/92 hover:bg-[#E8554D] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-[0_8px_24px_rgba(34,31,29,0.22)] backdrop-blur-xs transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? '换图中…' : '换一批'}</span>
        </button>
      )}

      {/* 多维筛选抽屉 */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={() => setDrawerOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#FAF7F2] h-full p-5 overflow-y-auto flex flex-col justify-between animate-soft-in"
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="font-editorial text-lg font-bold">多维动作筛选</h3>
                <button type="button" onClick={() => setDrawerOpen(false)} className="w-9 h-9 rounded-full bg-white flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {[
                ['模特穿搭', 'outfit', dicts.options?.outfits || []],
                ['画面风格', 'style', dicts.options?.styles || []],
                ['拍摄景别', 'shot', dicts.options?.shots || []],
                ['参考图维度', 'dimension', ['三次元', '二次元']],
                ['常见场景元素', 'scene', (dicts.scenes || []).slice(0, 14).map((s) => s.name)]
              ].map(([title, key, list]) => (
                <div key={key} className="space-y-2">
                  <div className="text-xs font-semibold text-[#5E554E]">{title}</div>
                  <div className="flex flex-wrap gap-2">
                    {list.map((val) => {
                      const active = filters[key] === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setFilters((f) => ({ ...f, [key]: active ? '' : val }))}
                          className={`min-h-[36px] px-3 rounded-full text-xs border ${
                            active ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#3B3531] border-[#E7DFD4]'
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#5E554E]">动作难度上限</div>
                <div className="flex gap-2">
                  {[
                    ['1', '仅看 1 星（新手友好）'],
                    ['2', '1~2 星'],
                    ['', '不限难度']
                  ].map(([val, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setFilters((f) => ({ ...f, difficulty: val }))}
                      className={`min-h-[36px] px-3 rounded-full text-xs border ${
                        filters.difficulty === val
                          ? 'bg-[#E8554D] text-white border-[#E8554D]'
                          : 'bg-white text-[#3B3531] border-[#E7DFD4]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E8E0D5] flex gap-3">
              <button
                type="button"
                onClick={() => setFilters({ outfit: '', style: '', shot: '', scene: '', difficulty: '', dimension: '', fav: false })}
                className="min-h-[44px] px-5 rounded-full bg-white border border-[#E5DDD2] text-sm font-medium"
              >
                清空
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="flex-1 min-h-[44px] rounded-full bg-[#E8554D] text-white text-sm font-semibold"
              >
                查看 {total} 个动作
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
