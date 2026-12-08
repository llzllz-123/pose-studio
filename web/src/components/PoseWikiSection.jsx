import React, { useEffect, useState } from 'react';
import { Users, Edit3, Flag, Award, History, ChevronDown, ChevronUp, Send } from 'lucide-react';
import { api, getContributorProfile, saveContributorProfile } from '../api.js';

const CORRECTION_REASONS = [
  '口令描述不清',
  '机位焦段有误',
  '动作重复',
  '场景/道具不匹配',
  '参考图异常',
  '其他建议'
];

const ROLE_TAGS = ['摄影师', '模特', '后期师', '灯光/布景', '灵感策展'];

export default function PoseWikiSection({ detail, onToast, onOpenLeaderboard, onSubmitted }) {
  const [panel, setPanel] = useState('none'); // none | edit | correct
  const [showHistory, setShowHistory] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [nickname, setNickname] = useState(() => getContributorProfile().nickname);
  const [roleTag, setRoleTag] = useState(() => getContributorProfile().role_tag);

  // Wiki 众包修订草稿字段
  const [draft, setDraft] = useState({});
  const [summary, setSummary] = useState('');

  // 纠错工单字段
  const [reasonType, setReasonType] = useState(CORRECTION_REASONS[0]);
  const [corrDetail, setCorrDetail] = useState('');

  useEffect(() => {
    if (!detail) return;
    setPanel('none');
    setShowHistory(false);
    setSummary('');
    setCorrDetail('');
    setDraft({
      model_directive: detail.model_directive || '',
      camera_setup: detail.camera_setup || '',
      focal_length: detail.focal_length || '',
      adaptation_note: detail.adaptation_note || '',
      hand_detail: detail.hand_detail || '',
      leg_detail: detail.leg_detail || '',
      variant_tip: detail.variant_tip || ''
    });
  }, [detail?.id]);

  const wiki = detail?.wiki;
  if (!wiki) return null;

  const comp = wiki.completeness || { percent: 0, missing: [] };
  const honors = wiki.honors || { creator: { nickname: '策展人' }, key_contributors: [], other_contributors: [] };

  async function handleSubmitRevision(e) {
    e.preventDefault();
    if (!nickname.trim()) {
      onToast?.('请先填写你的共建昵称（方便写入荣誉墙署名）');
      return;
    }
    setSubmitting(true);
    try {
      saveContributorProfile({ nickname, role_tag: roleTag });
      await api(`/api/poses/${detail.id}/revisions`, {
        method: 'POST',
        body: {
          contributor_name: nickname.trim(),
          contributor_role: roleTag,
          patch: draft,
          summary: summary.trim()
        }
      });
      setPanel('none');
      setSummary('');
      onToast?.('已提交共建修订提案，管理员审核采纳后将自动合并并计入荣誉墙！');
      onSubmitted?.();
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitCorrection(e) {
    e.preventDefault();
    if (!nickname.trim()) {
      onToast?.('请先填写你的昵称');
      return;
    }
    setSubmitting(true);
    try {
      saveContributorProfile({ nickname, role_tag: roleTag });
      await api(`/api/poses/${detail.id}/corrections`, {
        method: 'POST',
        body: {
          contributor_name: nickname.trim(),
          contributor_role: roleTag,
          reason_type: reasonType,
          detail: corrDetail.trim()
        }
      });
      setPanel('none');
      setCorrDetail('');
      onToast?.('纠错工单已提交至审核流，确认修复后将为你计入 +10 贡献分！');
      onSubmitted?.();
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-[18px] bg-[#FAF7F2] border border-[#ECE5DB] p-4 space-y-3">
      {/* 头部：完善度诊断 + 荣誉墙入口 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-xs font-bold text-[#221F1D]">
          <Users className="w-3.5 h-3.5 text-[#E8554D]" />
          <span>Wiki 众包共建 · 完善度 {comp.percent}%</span>
          {(wiki.pending_revisions > 0 || wiki.pending_corrections > 0) && (
            <span className="px-2 py-0.2 rounded-full bg-[#FFF8E1] border border-[#E5B85C] text-[10px] text-[#9A5B13]">
              待审 {wiki.pending_revisions + wiki.pending_corrections}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onOpenLeaderboard?.()}
          className="text-[11px] font-semibold text-[#E8554D] hover:underline inline-flex items-center gap-1"
        >
          <Award className="w-3.5 h-3.5" /> 全站荣誉墙 →
        </button>
      </div>

      {/* 完善度进度条 + 缺失项提示（借鉴可颂 ShootPositionSelfOptimizingInfo） */}
      <div className="space-y-1.5">
        <div className="h-1.5 w-full rounded-full bg-[#EAE2D7] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#E8554D] transition-all"
            style={{ width: `${Math.max(8, comp.percent)}%` }}
          />
        </div>
        {comp.missing?.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7A716A]">
            <span>待共建补全：</span>
            {comp.missing.map((m) => (
              <span key={m.key} className="px-2 py-0.5 rounded-full bg-white border border-[#E7DFD4] text-[#5E554E]">
                + {m.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 三级共建者荣誉墙（借鉴可颂 cooperate_user_popup：创建人 / 关键共建人 / 其他共建人） */}
      <div className="rounded-[14px] bg-white border border-[#EFEAE2] p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#8A817A]">👑 创建人：</span>
          <span className="px-2.5 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E7DFD4] font-semibold text-[#221F1D]">
            {honors.creator?.nickname || '主理人'}
          </span>
        </div>

        {honors.key_contributors?.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#8A817A]">⭐ 关键共建人：</span>
            {honors.key_contributors.map((c) => (
              <span
                key={c.nickname}
                className="px-2.5 py-0.5 rounded-full bg-[#FFF1F0] border border-[#E8554D]/30 text-[#C83E37] font-semibold"
              >
                {c.nickname} · {c.score}分
              </span>
            ))}
          </div>
        )}

        {honors.other_contributors?.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#8A817A]">🌱 其他共建人：</span>
            {honors.other_contributors.map((c) => (
              <span
                key={c.nickname}
                className="px-2 py-0.5 rounded-full bg-[#F6F3EE] text-[#4A433D] font-medium"
              >
                {c.nickname}
              </span>
            ))}
          </div>
        )}

        {honors.total_contributors === 0 && (
          <div className="text-[11px] text-[#8A817A]">
            还没有社区共建记录，补充一次实拍口令/机位经验即可登上该动作的荣誉墙署名！
          </div>
        )}
      </div>

      {/* 两个核心操作按钮：参与共建补充 / 动作纠错 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'edit' ? 'none' : 'edit'))}
          className={`min-h-[38px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
            panel === 'edit'
              ? 'bg-[#221F1D] text-white border-[#221F1D]'
              : 'bg-white text-[#221F1D] border-[#E5DDD2] hover:border-[#E8554D]'
          }`}
        >
          <Edit3 className="w-3.5 h-3.5 text-[#E8554D]" />
          {panel === 'edit' ? '收起共建编辑' : '参与共建补充 (+15分)'}
        </button>

        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'correct' ? 'none' : 'correct'))}
          className={`min-h-[38px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
            panel === 'correct'
              ? 'bg-[#E8554D] text-white border-[#E8554D]'
              : 'bg-white text-[#5E554E] border-[#E5DDD2] hover:border-[#E8554D]'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          {panel === 'correct' ? '收起纠错' : '动作纠错 (+10分)'}
        </button>

        {wiki.revisions?.length > 0 && (
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="ml-auto text-[11px] text-[#7A716A] hover:text-[#221F1D] inline-flex items-center gap-1"
          >
            <History className="w-3.5 h-3.5" />
            修订记录 ({wiki.revisions.length})
            {showHistory ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        )}
      </div>

      {/* 面板 1：Wiki 众包共建表单 */}
      {panel === 'edit' && (
        <form onSubmit={handleSubmitRevision} className="rounded-[16px] bg-white border border-[#E7DFD4] p-3.5 space-y-2.5 text-xs animate-soft-in">
          <div className="font-bold text-[#221F1D]">✏️ 补充或优化该动作字段（只改你想完善的项，提交后进入后台审核）</div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="你的共建昵称 *"
              required
              className="flex-1 min-w-[140px] min-h-[36px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4]"
            />
            <select
              value={roleTag}
              onChange={(e) => setRoleTag(e.target.value)}
              className="min-h-[36px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4]"
            >
              {ROLE_TAGS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#6E655E]">摄影师机位与站位</span>
              <input
                type="text"
                value={draft.camera_setup || ''}
                onChange={(e) => setDraft((d) => ({ ...d, camera_setup: e.target.value }))}
                className="w-full min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#6E655E]">建议焦段</span>
              <input
                type="text"
                value={draft.focal_length || ''}
                onChange={(e) => setDraft((d) => ({ ...d, focal_length: e.target.value }))}
                className="w-full min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#6E655E]">手部与道具细节</span>
              <input
                type="text"
                value={draft.hand_detail || ''}
                onChange={(e) => setDraft((d) => ({ ...d, hand_detail: e.target.value }))}
                placeholder="如：右手虚扶帽檐，左手自然垂落提裙摆"
                className="w-full min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#6E655E]">腿部与重心细节</span>
              <input
                type="text"
                value={draft.leg_detail || ''}
                onChange={(e) => setDraft((d) => ({ ...d, leg_detail: e.target.value }))}
                placeholder="如：重心放后脚，前脚脚尖轻点地面拉长线条"
                className="w-full min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#6E655E]">给模特念的口令</span>
            <textarea
              rows={2}
              value={draft.model_directive || ''}
              onChange={(e) => setDraft((d) => ({ ...d, model_directive: e.target.value }))}
              className="w-full p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#6E655E]">真人实拍还原 & 现场光影要点</span>
            <textarea
              rows={2}
              value={draft.adaptation_note || ''}
              onChange={(e) => setDraft((d) => ({ ...d, adaptation_note: e.target.value }))}
              className="w-full p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
            />
          </label>

          <input
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="一句话说明本次补充的实拍心得（选填）"
            className="w-full min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-full bg-[#E8554D] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? '提交中…' : '提交共建提案'}
            </button>
          </div>
        </form>
      )}

      {/* 面板 2：动作纠错表单（借鉴可颂 error_correction_reason） */}
      {panel === 'correct' && (
        <form onSubmit={handleSubmitCorrection} className="rounded-[16px] bg-white border border-[#F2CECA] p-3.5 space-y-2.5 text-xs animate-soft-in">
          <div className="font-bold text-[#B93830]">🚩 提交动作纠错（帮助团队保持高质量动作库）</div>
          <div className="flex flex-wrap gap-1.5">
            {CORRECTION_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReasonType(r)}
                className={`min-h-[30px] px-2.5 rounded-full border text-[11px] font-medium ${
                  reasonType === r
                    ? 'bg-[#E8554D] text-white border-[#E8554D]'
                    : 'bg-[#FAF7F2] text-[#5E554E] border-[#E7DFD4]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="你的昵称 *"
            required
            className="w-full min-h-[36px] px-3 rounded-full bg-[#FAF7F2] border border-[#E7DFD4]"
          />

          <textarea
            rows={2}
            value={corrDetail}
            onChange={(e) => setCorrDetail(e.target.value)}
            placeholder="请具体描述哪里有误，或建议如何修正（至少 3 个字）*"
            required
            className="w-full p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-full bg-[#221F1D] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Flag className="w-3.5 h-3.5" />
              {submitting ? '提交中…' : '提交纠错工单'}
            </button>
          </div>
        </form>
      )}

      {/* 历史已采纳 Wiki 修订日志 */}
      {showHistory && wiki.revisions?.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {wiki.revisions.map((r) => (
            <div key={r.id} className="rounded-xl bg-white border border-[#EFEAE2] px-3 py-2 text-[11px] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-[#221F1D]">{r.contributor_name}</span>
                <span className="text-[#8A817A]">（{r.contributor_role}）优化了 </span>
                <span className="text-[#E8554D] font-medium">{(r.fields || []).join('、')}</span>
                {r.summary && <span className="text-[#6E655E]"> · {r.summary}</span>}
              </div>
              <span className="text-[#9E948B] shrink-0">{String(r.reviewed_at || r.created_at || '').slice(0, 10)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
