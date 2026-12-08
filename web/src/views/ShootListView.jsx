import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, Trash2, ThumbsUp, Meh, ThumbsDown, Archive, History, ClipboardCheck, Route, ListOrdered, MapPin } from 'lucide-react';
import { api, precacheMediaUrlsInSW, prefetchPoseDetail } from '../api.js';

const SHOT_ORDER = { 全身: 0, 半身: 1, 特写: 2 };

export default function ShootListView({ session, onSessionUpdated, onOpenPose, onGoCatalog }) {
  const [subTab, setSubTab] = useState('active'); // active | history
  const [routeMode, setRouteMode] = useState(false); // 借鉴可颂 SPCollectionRouteController：智能拍摄动线分组
  const [history, setHistory] = useState([]);
  const [finishTitle, setFinishTitle] = useState('');

  useEffect(() => {
    if (subTab === 'history') {
      api('/api/sessions/history').then(setHistory).catch(() => {});
    }
  }, [subTab]);

  // 借鉴可颂离线预热：进入待拍清单立即通知 SW 静默预缓存全部高清大图，进山断网照样可放大精看
  useEffect(() => {
    const urls = [];
    if (session?.scene_image_path) urls.push(session.scene_image_path);
    for (const it of session?.items || []) {
      const p = it.pose;
      if (p?.cover?.large) urls.push(p.cover.large);
      if (p?.cover?.thumb) urls.push(p.cover.thumb);
      for (const im of p?.images || []) {
        if (im.large_path) urls.push(im.large_path);
      }
    }
    if (urls.length) precacheMediaUrlsInSW(urls);
  }, [session?.id, session?.total_count]);

  async function toggleDone(item) {
    const updated = await api(`/api/sessions/${session.id}/items/${item.pose_id}`, {
      method: 'PATCH',
      body: { done: !item.done }
    });
    onSessionUpdated(updated);
  }

  async function rateItem(item, rating) {
    const updated = await api(`/api/sessions/${session.id}/items/${item.pose_id}`, {
      method: 'PATCH',
      body: { rating, done: true }
    });
    onSessionUpdated(updated);
  }

  async function removeItem(poseId) {
    const updated = await api(`/api/sessions/${session.id}/items/${poseId}`, { method: 'DELETE' });
    onSessionUpdated(updated);
  }

  async function finishSession() {
    if (!session?.items?.length) return;
    const res = await api(`/api/sessions/${session.id}/finish`, {
      method: 'POST',
      body: { title: finishTitle.trim() || session.title }
    });
    onSessionUpdated(res.active);
    setFinishTitle('');
    setSubTab('history');
  }

  const items = session?.items || [];

  // 借鉴可颂 SPCollectionRouteController：按「未完成优先 → 主道具聚类 → 景别(全身→半身→特写)」串联顺手拍摄动线
  const routeGroups = useMemo(() => {
    if (!routeMode) return [];
    const map = new Map();
    const sorted = [...items].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const propCmp = String(a.pose?.prop || '').localeCompare(String(b.pose?.prop || ''), 'zh-CN');
      if (propCmp !== 0) return propCmp;
      const sa = SHOT_ORDER[a.pose?.shot_type] ?? 1;
      const sb = SHOT_ORDER[b.pose?.shot_type] ?? 1;
      return sa - sb;
    });
    for (const it of sorted) {
      const key = `${it.pose?.prop || '空手'} · ${it.pose?.shot_type || '半身'}`;
      if (!map.has(key)) map.set(key, { key, prop: it.pose?.prop || '空手', shot: it.pose?.shot_type || '半身', list: [] });
      map.get(key).list.push(it);
    }
    return [...map.values()];
  }, [items, routeMode]);

  const renderItemCard = (it) => {
    const p = it.pose;
    return (
      <div
        key={it.pose_id}
        onPointerDown={() => prefetchPoseDetail(p)}
        className={`rounded-[20px] bg-white border p-3.5 transition-opacity ${
          it.done ? 'border-[#D9E6DC] opacity-75' : 'border-[#EFEAE2]'
        }`}
      >
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => toggleDone(it)}
            aria-label="勾选完成"
            className="mt-1 w-8 h-8 shrink-0 flex items-center justify-center text-[#E8554D]"
          >
            {it.done ? <CheckCircle2 className="w-6 h-6" /> : <Circle className="w-6 h-6 text-[#C4B9AD]" />}
          </button>

          {p.cover?.thumb && (
            <img
              src={p.cover.thumb}
              alt={p.name}
              onClick={() => onOpenPose(it.pose_id, p)}
              className="w-20 h-26 rounded-xl object-cover shrink-0 cursor-pointer"
            />
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h4
                onClick={() => onOpenPose(it.pose_id, p)}
                className={`font-editorial text-base font-bold cursor-pointer ${
                  it.done ? 'line-through text-[#8A817A]' : 'text-[#221F1D]'
                }`}
              >
                {p.name}
              </h4>
              <button
                type="button"
                onClick={() => removeItem(it.pose_id)}
                className="w-8 h-8 rounded-full text-[#A69C93] hover:text-[#E8554D] flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <p className="mt-1 text-[13px] font-medium text-[#2B2623] bg-[#FAF7F2] rounded-xl px-2.5 py-1.5">
              🗣️ “{p.model_directive}”
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#7A716A]">
                {p.prop} · {p.focal_length} · {p.shot_type}
                {it.match_percent !== null && it.match_percent !== undefined ? ` · ${it.match_percent}% 契合` : ''}
              </span>

              {/* 拍完随手点一下反馈 */}
              <div className="flex items-center gap-1">
                {[
                  [1, '好用', ThumbsUp],
                  [0, '一般', Meh],
                  [-1, '不好用', ThumbsDown]
                ].map(([val, label, Icon]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => rateItem(it, val)}
                    className={`min-h-[32px] px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 border ${
                      it.rating === val
                        ? 'bg-[#E8554D] text-white border-[#E8554D]'
                        : 'bg-[#FAF7F2] text-[#5E554E] border-[#E7DFD4]'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-24">
      {/* 顶部切换：本次待拍清单 / 历史外拍复盘 */}
      <div className="flex items-center justify-between bg-white rounded-[20px] p-2 border border-[#EFEAE2]">
        {[
          ['active', `📋 本次待拍清单 (${session?.done_count || 0}/${session?.total_count || 0})`, ClipboardCheck],
          ['history', '🗂️ 历史拍摄复盘', History]
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`flex-1 min-h-[42px] rounded-[14px] text-xs sm:text-sm font-semibold transition-colors ${
              subTab === key ? 'bg-[#E8554D] text-white shadow-2xs' : 'text-[#6E655E] hover:text-[#221F1D]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'active' ? (
        items.length === 0 ? (
          <div className="rounded-[22px] bg-white border border-[#EFEAE2] p-10 text-center space-y-3">
            <div className="font-editorial text-xl font-bold text-[#221F1D]">本次待拍清单还是空的</div>
            <p className="text-xs text-[#7A716A] max-w-sm mx-auto leading-relaxed">
              在「动作大全」点卡片右下角 <b>+ 待拍</b>，或在「实景匹配」点 <b>一键套用全部姿势</b>，现场就算进山断网也能离线按清单逐个指挥模特！
            </p>
            <button
              type="button"
              onClick={onGoCatalog}
              className="min-h-[44px] px-6 rounded-full bg-[#E8554D] text-white text-xs font-semibold"
            >
              去挑选今天要拍的姿势
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* 现场环境与进度头卡 + 智能外拍动线切换 */}
            <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {session.scene_image_path && (
                    <img src={session.scene_image_path} alt="环境快照" className="w-14 h-14 rounded-xl object-cover" />
                  )}
                  <div>
                    <div className="font-editorial font-bold text-base text-[#221F1D]">{session.title}</div>
                    <div className="text-xs text-[#6E655E] mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>已完成 {session.done_count} / {session.total_count} 个动作 · 高清图离线预热已开启</span>
                      {session.scene?.exif?.gps && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-[10px]">
                          <MapPin className="w-3 h-3 text-[#E8554D]" />
                          {session.scene.exif.gps.lat}, {session.scene.exif.gps.lng}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <input
                    type="text"
                    value={finishTitle}
                    onChange={(e) => setFinishTitle(e.target.value)}
                    placeholder="本场备注名（如：东湖竹林汉服）"
                    className="flex-1 sm:w-48 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs"
                  />
                  <button
                    type="button"
                    onClick={finishSession}
                    className="min-h-[38px] px-3.5 rounded-full bg-[#221F1D] text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                  >
                    <Archive className="w-3.5 h-3.5" /> 收工归档
                  </button>
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#F5F1EB] flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="text-[#7A716A]">
                  {routeMode ? '已按「同道具 + 全身→半身→特写」聚合拍摄动线，少换镜少折腾' : '当前按加入清单先后顺序展示'}
                </span>
                <button
                  type="button"
                  onClick={() => setRouteMode((v) => !v)}
                  className={`min-h-[34px] px-3 rounded-full font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                    routeMode
                      ? 'bg-[#E8554D] text-white border-[#E8554D]'
                      : 'bg-[#FAF7F2] text-[#3B3531] border-[#E5DDD2] hover:border-[#E8554D]'
                  }`}
                >
                  {routeMode ? <ListOrdered className="w-3.5 h-3.5" /> : <Route className="w-3.5 h-3.5" />}
                  {routeMode ? '切回原始顺序' : '智能外拍动线分组'}
                </button>
              </div>
            </div>

            {/* 待拍动作逐项勾选卡片（支持原始顺序 / 智能外拍动线分组） */}
            {routeMode ? (
              <div className="space-y-4">
                {routeGroups.map((grp, gIdx) => (
                  <div key={grp.key} className="space-y-2">
                    <div className="flex items-center gap-2 px-1">
                      <span className="w-5 h-5 rounded-full bg-[#221F1D] text-white text-[11px] font-bold flex items-center justify-center">
                        {gIdx + 1}
                      </span>
                      <span className="font-editorial font-bold text-sm text-[#221F1D]">
                        第 {gIdx + 1} 站 · {grp.prop}（{grp.shot}组）
                      </span>
                      <span className="text-[11px] text-[#8A817A]">共 {grp.list.length} 个动作</span>
                    </div>
                    <div className="space-y-2.5">{grp.list.map(renderItemCard)}</div>
                  </div>
                ))}
              </div>
            ) : (
              items.map(renderItemCard)
            )}
          </div>
        )
      ) : (
        /* 拍摄历史复盘列表 */
        <div className="space-y-3">
          {history.length === 0 ? (
            <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-10 text-center text-xs text-[#7A716A]">
              暂无归档的拍摄历史。每次外拍收工点击「收工归档」后，这里会自动记录当天的场景照、所用动作与打分复盘。
            </div>
          ) : (
            history.map((h) => (
              <div key={h.id} className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {h.scene_image_path && (
                      <img src={h.scene_image_path} alt="历史环境图" className="w-12 h-12 rounded-xl object-cover" />
                    )}
                    <div>
                      <div className="font-editorial font-bold text-base">{h.title}</div>
                      <div className="text-[11px] text-[#8A817A]">
                        归档于 {h.finished_at || h.created_at} · 共执行 {h.done_count}/{h.total_count} 个动作
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {(h.items || []).map((it) => (
                    <button
                      key={it.pose_id}
                      type="button"
                      onClick={() => onOpenPose(it.pose_id)}
                      className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs inline-flex items-center gap-1"
                    >
                      <span>{it.pose?.name || it.pose_id}</span>
                      {it.rating === 1 && <span className="text-[#16A34A] font-bold">+1</span>}
                      {it.rating === -1 && <span className="text-[#DC2626] font-bold">-1</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
