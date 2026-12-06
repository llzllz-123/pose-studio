import React, { useEffect, useState } from 'react';
import { Search, SlidersHorizontal, Heart, Camera, X, RotateCcw } from 'lucide-react';
import { api } from '../api.js';
import PoseCard from '../components/PoseCard.jsx';

const TOP_CHANNELS = [
  { key: '全部', label: '推荐全部' },
  { key: '爆款', label: '🔥 实时爆款' },
  { key: '电影', label: '🎬 电影大片' },
  { key: '获奖', label: '🏆 获奖人像' },
  { key: '番剧', label: '✨ 番剧主角' },
  { key: '原创', label: '📷 原创样片' }
];

export default function CatalogView({ dicts, shootPoseIds, onOpenPose, onLikePose, onToggleFav, onAddShoot, onGoMatch }) {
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
  const [poses, setPoses] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 220);
    return () => clearTimeout(t);
  }, [q]);

  async function fetchList() {
    setLoading(true);
    try {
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
      const res = await api(`/api/poses?${params.toString()}`);
      setPoses(res.items || []);
      setTotal(res.total || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchList();
  }, [channel, prop, debouncedQ, filters]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  async function handleCardLike(pose) {
    const res = await onLikePose(pose);
    setPoses((prev) =>
      prev.map((p) => (p.id === pose.id ? { ...p, cover: { ...(p.cover || {}), likes: res.likes } } : p))
    );
  }

  async function handleCardFav(pose) {
    const res = await onToggleFav(pose);
    setPoses((prev) =>
      prev.map((p) =>
        p.id === pose.id
          ? { ...p, is_fav: res.is_fav, cover: { ...(p.cover || {}), collects: res.collects } }
          : p
      )
    );
  }

  return (
    <div className="space-y-3 pb-24">
      {/* 仿小红书顶部一级频道栏 */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-[#ECE5DB] pb-2">
        {TOP_CHANNELS.map((c) => {
          const active = channel === c.key;
          return (
            <button
              key={c.key}
              type="button"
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

      {/* 搜索框（支持搜动作/道具/电影名/番剧主角名）+ 收藏快捷态 + 高级筛选 */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8D837B] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜动作、道具、电影或番剧角色（如：芙莉莲 / 卧虎藏龙 / 回眸）"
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
          onClick={() => setFilters((f) => ({ ...f, fav: !f.fav }))}
          aria-label="仅看收藏"
          className={`min-h-[44px] px-3.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
            filters.fav ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-white text-[#3B3531] border-[#E8E0D5]'
          }`}
        >
          <Heart className="w-3.5 h-3.5" fill={filters.fav ? '#FFFFFF' : 'none'} />
          收藏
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

      {/* 突出的「拍实景找动作」现场引导横幅卡片 */}
      <div className="rounded-[18px] bg-gradient-to-r from-[#FFF3F1] via-white to-[#FAF3EB] border border-[#F2D5D0] p-3.5 flex items-center justify-between gap-3">
        <div>
          <div className="font-editorial text-[15px] font-bold text-[#221F1D]">到了外拍现场不知道怎么摆？</div>
          <div className="text-xs text-[#6E655E] mt-0.5">先勾所带道具 → 拍一张环境照 → 规则引擎秒配高契合动作</div>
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

      {/* 结果统计提示 */}
      <div className="flex items-center justify-between text-xs text-[#7A716A] px-1">
        <span>共 {total} 个可实拍动作（无需匹配环境，点击卡片看四件套指令）</span>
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
      </div>

      {/* 双列错落瀑布流（手机 2 列，平板 3 列，宽屏电脑 4 列） */}
      {loading ? (
        <div className="columns-2 md:columns-3 lg:columns-4 gap-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="mb-3 break-inside-avoid rounded-[18px] bg-white p-3 border border-[#EFEAE2]">
              <div className="w-full h-52 rounded-xl bg-[#F0EAE1] animate-pulse" />
              <div className="h-4 w-2/3 bg-[#F0EAE1] rounded mt-3 animate-pulse" />
              <div className="h-3 w-full bg-[#F5F0E9] rounded mt-2 animate-pulse" />
            </div>
          ))}
        </div>
      ) : poses.length === 0 ? (
        <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-10 text-center space-y-2">
          <div className="font-editorial text-lg font-bold text-[#221F1D]">当前筛选下暂无动作</div>
          <p className="text-xs text-[#7A716A]">试试切换上方频道胶囊，或点右上角「发现新图」联网同步新动作</p>
        </div>
      ) : (
        <div className="columns-2 md:columns-3 lg:columns-4 gap-3">
          {poses.map((pose) => (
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
