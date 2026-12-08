import React, { useEffect, useState } from 'react';
import { X, Trophy, Award, Users, CheckCircle2, Sparkles } from 'lucide-react';
import { api, getContributorProfile, saveContributorProfile } from '../api.js';

const ROLES = ['摄影师', '模特', '后期师', '灯光/布景', '灵感策展'];

export default function WikiLeaderboardModal({ open, onClose, onProfileSaved }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState(() => getContributorProfile());
  const [savedTip, setSavedTip] = useState('');

  useEffect(() => {
    if (!open) return;
    setProfile(getContributorProfile());
    setLoading(true);
    api('/api/wiki/leaderboard', { bypassCache: true })
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  function handleSaveProfile(e) {
    e.preventDefault();
    const next = saveContributorProfile(profile);
    onProfileSaved?.(next);
    setSavedTip(next.nickname ? `已设置共建身份：${next.nickname}（${next.role_tag}）` : '已清空本地昵称');
    setTimeout(() => setSavedTip(''), 2200);
  }

  const stats = data?.stats || {};
  const list = data?.leaderboard || [];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#FAF7F2] rounded-t-[24px] sm:rounded-[24px] max-h-[90vh] overflow-y-auto shadow-2xl animate-soft-in"
      >
        <div className="sticky top-0 z-10 bg-[#FAF7F2]/95 backdrop-blur-xs border-b border-[#EAE2D7] px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-[#E8554D]" />
            <div>
              <h3 className="font-editorial text-lg font-bold text-[#221F1D]">Wiki 共建荣誉墙</h3>
              <p className="text-[11px] text-[#7A716A]">像维基一样共同打磨每个动作口令、机位与实景贴纸</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭荣誉墙"
            className="w-9 h-9 rounded-full bg-white border border-[#E7DFD4] flex items-center justify-center text-[#5E554E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* 当前共建者身份卡（免注册轻量署名） */}
          <form onSubmit={handleSaveProfile} className="rounded-[18px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#221F1D] inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#E8554D]" /> 我的共建者署名
              </span>
              <span className="text-[11px] text-[#8A817A]">采纳修订 +15~20 分 · 贴纸 +8 分 · 纠错 +10 分</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={profile.nickname}
                onChange={(e) => setProfile((p) => ({ ...p, nickname: e.target.value }))}
                placeholder="输入昵称（如：阿泽·人像摄影）"
                maxLength={20}
                className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs focus:outline-none focus:border-[#E8554D]"
              />
              <select
                value={profile.role_tag}
                onChange={(e) => setProfile((p) => ({ ...p, role_tag: e.target.value }))}
                className="min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] text-xs"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold"
              >
                保存署名
              </button>
            </div>
            {savedTip && <div className="text-[11px] text-[#16A34A] font-medium">{savedTip}</div>}
          </form>

          {/* 全站共建数据概览 */}
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-[16px] bg-white border border-[#EFEAE2] p-3">
              <div className="text-lg font-bold text-[#221F1D]">{stats.contributors ?? 0}</div>
              <div className="text-[11px] text-[#7A716A] mt-0.5 inline-flex items-center gap-1">
                <Users className="w-3 h-3" /> 共建成员
              </div>
            </div>
            <div className="rounded-[16px] bg-white border border-[#EFEAE2] p-3">
              <div className="text-lg font-bold text-[#E8554D]">{stats.approved_revisions ?? 0}</div>
              <div className="text-[11px] text-[#7A716A] mt-0.5 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> 已采纳修订
              </div>
            </div>
            <div className="rounded-[16px] bg-white border border-[#EFEAE2] p-3">
              <div className="text-lg font-bold text-[#221F1D]">{(stats.annotations ?? 0) + (stats.resolved_corrections ?? 0)}</div>
              <div className="text-[11px] text-[#7A716A] mt-0.5 inline-flex items-center gap-1">
                <Award className="w-3 h-3" /> 贴纸与纠错
              </div>
            </div>
          </div>

          {/* 排行榜列表 */}
          <div className="rounded-[18px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-[#221F1D]">
              <span>🏆 全站贡献排行榜</span>
              <span className="text-[11px] font-normal text-[#8A817A]">≥25 分晋升「关键共建人」 · ≥80 分「首席共建官」</span>
            </div>

            {loading ? (
              <div className="py-8 text-center text-xs text-[#8A817A]">加载荣誉墙中…</div>
            ) : list.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <div className="text-sm font-semibold text-[#221F1D]">荣誉墙虚位以待</div>
                <p className="text-xs text-[#7A716A]">打开任意动作详情页，补充一条手部细节、机位贴纸或提交纠错，成为首位上榜共建人！</p>
              </div>
            ) : (
              <div className="space-y-2">
                {list.map((c) => (
                  <div
                    key={c.nickname}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-[14px] bg-[#FAF7F2] border border-[#EFEAE2]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                          c.rank === 1
                            ? 'bg-[#F59E0B] text-white'
                            : c.rank === 2
                              ? 'bg-[#94A3B8] text-white'
                              : c.rank === 3
                                ? 'bg-[#B45309] text-white'
                                : 'bg-white text-[#6E655E] border border-[#E5DDD2]'
                        }`}
                      >
                        {c.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-[#221F1D] truncate">{c.nickname}</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-white border border-[#E7DFD4] text-[#6E655E]">
                            {c.role_tag}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full border font-medium ${c.badge?.color || ''}`}>
                            {c.badge?.title}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8A817A] mt-0.5">
                          修订 {c.accepted_revisions} · 贴纸 {c.annotations_count} · 纠错 {c.accepted_corrections}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-[#E8554D]">{c.points}</div>
                      <div className="text-[10px] text-[#8A817A]">贡献分</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
