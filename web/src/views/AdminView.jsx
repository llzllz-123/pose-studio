import React, { useEffect, useRef, useState } from 'react';
import { Plus, Upload, Download, AlertTriangle, Check, Trash2, KeyRound, ImagePlus } from 'lucide-react';
import { api, compressImageFile, getAdminPassword, setAdminPassword } from '../api.js';

export default function AdminView({ dicts, health, onDataMutated, onOpenPose }) {
  const [section, setSection] = useState('poses'); // poses | wiki | missing | fits | dicts | backup
  const [pwdInput, setPwdInput] = useState(getAdminPassword());
  const [poses, setPoses] = useState([]);
  const [missingQueue, setMissingQueue] = useState([]);
  const [wikiQueue, setWikiQueue] = useState({ pending: { revisions: 0, corrections: 0, total: 0 }, revisions: [], corrections: [] });
  const [wikiFilter, setWikiFilter] = useState('pending'); // pending | all
  const [pipelineStats, setPipelineStats] = useState(null);
  const [runningCloudSync, setRunningCloudSync] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [fitScores, setFitScores] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [notice, setNotice] = useState('');

  // 新增草稿动作快捷表单
  const [newPose, setNewPose] = useState({
    name: '',
    prop: '空手',
    source_channel: '原创',
    shot_type: '半身',
    focal_length: '50mm',
    model_directive: '',
    variant_tip: ''
  });

  // 新增道具 / 场景元素
  const [newPropName, setNewPropName] = useState('');
  const [newSceneName, setNewSceneName] = useState('');
  const [newSceneTip, setNewSceneTip] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiBaseUrl, setGeminiBaseUrl] = useState(health?.geminiBaseUrl || 'https://generativelanguage.googleapis.com');

  const excelInputRef = useRef(null);
  const [generatePhOnImport, setGeneratePhOnImport] = useState(false);

  async function refreshAdmin() {
    try {
      const [poseRes, fitsRes, sugRes, mqRes, statsRes, wikiRes] = await Promise.all([
        api(`/api/admin/poses?size=100${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`),
        api('/api/admin/fit-scores'),
        api('/api/feedback/suggestions'),
        api('/api/admin/missing-queue').catch(() => ({ items: [] })),
        api('/api/admin/pipeline/stats?days=7').catch(() => null),
        api(`/api/admin/wiki/queue?status=${encodeURIComponent(wikiFilter)}`).catch(() => ({
          pending: { revisions: 0, corrections: 0, total: 0 },
          revisions: [],
          corrections: []
        }))
      ]);
      setPoses(poseRes.items || []);
      setFitScores(fitsRes || []);
      setSuggestions(sugRes || []);
      setMissingQueue(mqRes?.items || []);
      setPipelineStats(statsRes);
      if (wikiRes) setWikiQueue(wikiRes);
    } catch (e) {
      setNotice(e.message);
    }
  }

  useEffect(() => {
    refreshAdmin();
  }, [statusFilter, wikiFilter]);

  async function handleReviewRevision(id, action) {
    try {
      const res = await api(`/api/admin/wiki/revisions/${id}/review`, {
        method: 'POST',
        body: { action }
      });
      flash(
        action === 'approve'
          ? `已采纳并自动合并到动作 ${res.pose_id}，贡献者获得 +${res.points_awarded || 15} 荣誉分！`
          : `已驳回修订提案 #${id}`
      );
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleReviewCorrection(id, action) {
    try {
      const res = await api(`/api/admin/wiki/corrections/${id}/review`, {
        method: 'POST',
        body: { action }
      });
      flash(
        action === 'resolve'
          ? `已标记纠错 #${id} 为「已修复」，贡献者获得 +${res.points_awarded || 10} 荣誉分！`
          : `已忽略纠错工单 #${id}`
      );
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    }
  }

  function flash(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3200);
  }

  async function handleCreatePose(e) {
    e.preventDefault();
    if (!newPose.name.trim()) return;
    try {
      const created = await api('/api/admin/poses', { method: 'POST', body: newPose });
      setNewPose({ name: '', prop: '空手', source_channel: '原创', shot_type: '半身', focal_length: '50mm', model_directive: '', variant_tip: '' });
      flash(`已新建动作 ${created.id}（无参考图默认存为「草稿」，上传参考图后自动转为「可用」）`);
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleUploadPoseImage(poseId, file) {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1600, 0.86);
      const fd = new FormData();
      fd.append('image', compressed);
      await api(`/api/admin/poses/${poseId}/images`, { method: 'POST', body: fd });
      flash(`动作 ${poseId} 参考图已转双档 WebP 并设为「可用」！`);
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleTogglePoseStatus(pose) {
    const next = pose.status === '可用' ? '停用' : '可用';
    try {
      await api(`/api/admin/poses/${pose.id}`, { method: 'PUT', body: { status: next } });
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleDeletePose(id) {
    await api(`/api/admin/poses/${id}`, { method: 'DELETE' });
    await refreshAdmin();
    onDataMutated?.();
  }

  async function handleUpdateFitScore(row, score) {
    await api('/api/admin/fit-scores', {
      method: 'PUT',
      body: { prop_id: row.prop_id, scene_element_id: row.scene_element_id, score, reason: row.reason }
    });
    flash(`已更新「${row.prop_name} × ${row.scene_name}」契合分为 ${score}（下次匹配立即生效）`);
    await refreshAdmin();
  }

  async function handleExcelImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('generate_placeholder', String(generatePhOnImport));
      const res = await api('/api/admin/import/excel', { method: 'POST', body: fd });
      flash(
        `Excel 四表导入成功：动作 ${res.stats.poses} 条、道具 ${res.stats.props} 个、场景 ${res.stats.scenes} 个、契合分 ${res.stats.fitScores} 条！`
      );
      await refreshAdmin();
      onDataMutated?.();
    } catch (err) {
      flash(err.message);
    } finally {
      e.target.value = '';
    }
  }

  async function handleAddProp() {
    if (!newPropName.trim()) return;
    await api('/api/admin/props', { method: 'POST', body: { name: newPropName.trim() } });
    setNewPropName('');
    flash('已新增道具字典项（选道具界面自动生效，无需改代码）');
    onDataMutated?.();
  }

  async function handleAddScene() {
    if (!newSceneName.trim()) return;
    await api('/api/admin/scenes', {
      method: 'POST',
      body: { name: newSceneName.trim(), standing_tip: newSceneTip.trim() }
    });
    setNewSceneName('');
    setNewSceneTip('');
    flash('已新增场景元素（AI 识别受控词表已同步更新）');
    onDataMutated?.();
  }

  async function handleDownloadProtected(url, fallbackName) {
    try {
      const headers = {};
      const adminPwd = getAdminPassword();
      if (adminPwd) headers['x-admin-password'] = adminPwd;
      const resp = await fetch(url, { headers });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `导出失败 (${resp.status})`);
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      flash(err.message);
    }
  }

  return (
    <div className="space-y-4 pb-24">
      {/* 顶部运行状态条与后台口令解锁 */}
      <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-lg font-bold text-[#221F1D]">动作库与规则引擎管理后台</h2>
          <div className="text-xs text-[#6E655E] mt-0.5">
            可用动作 <b>{health?.poseCount ?? 0}</b> · 草稿 <b>{health?.draftCount ?? 0}</b> · 本地双档 WebP 占用{' '}
            <b>{health?.mediaMB ?? 0} MB</b> · Gemini API：{health?.geminiConfigured ? '✅ 已连接' : '⚪ 手动选场景降级模式'}
          </div>
        </div>

        {health?.adminProtected && (
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#E8554D]" />
            <input
              type="password"
              value={pwdInput}
              onChange={(e) => setPwdInput(e.target.value)}
              placeholder="输入 ADMIN_PASSWORD"
              className="min-h-[36px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
            />
            <button
              type="button"
              onClick={() => {
                setAdminPassword(pwdInput);
                refreshAdmin();
              }}
              className="min-h-[36px] px-3.5 rounded-full bg-[#221F1D] text-white text-xs font-medium"
            >
              解锁
            </button>
          </div>
        )}
      </div>

      {/* 在线配置 GEMINI_API_KEY（自动写入根目录 .env 并热生效，开启现场拍环境照自动识场景） */}
      <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs space-y-0.5">
          <div className="font-bold text-[#221F1D]">
            📷 现场拍环境照自动识场景（Gemini API 配置 · {health?.geminiConfigured ? '✅ 已启用' : '⚪ 待填入 Key，当前为手动选词表降级模式'}）
          </div>
          <div className="text-[#7A716A]">保存后自动写入项目根目录 <code className="px-1 rounded bg-[#FAF7F2]">.env</code> 并即时生效，无需重启服务。</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <input
            type="password"
            value={geminiKey}
            onChange={(e) => setGeminiKey(e.target.value)}
            placeholder={health?.geminiConfigured ? '已配置 GEMINI_API_KEY（输入新值可覆盖）' : '在此粘贴你的 GEMINI_API_KEY'}
            className="flex-1 sm:w-64 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
          />
          <input
            type="text"
            value={geminiBaseUrl}
            onChange={(e) => setGeminiBaseUrl(e.target.value)}
            placeholder="API 地址（默认官方或填中转地址）"
            className="flex-1 sm:w-60 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
          />
          <button
            type="button"
            onClick={async () => {
              try {
                await api('/api/admin/gemini-config', {
                  method: 'POST',
                  body: { apiKey: geminiKey || undefined, baseUrl: geminiBaseUrl }
                });
                setGeminiKey('');
                flash('Gemini API 配置已写入 .env 并立即生效！');
                onDataMutated?.();
              } catch (err) {
                flash(err.message);
              }
            }}
            className="min-h-[38px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold shrink-0"
          >
            保存启用
          </button>
        </div>
      </div>

      {/* 拍摄反馈触发的契合分调优提示（说明书第 10 节：用户确认后才改表） */}
      {suggestions.length > 0 && (
        <div className="rounded-[20px] bg-[#FFF8F1] border border-[#F2D5B0] p-4 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#9A5B13]">
            <AlertTriangle className="w-4 h-4" />
            实拍反馈归因提醒（检测到以下「道具×场景元素」组合需要人工确认调分）：
          </div>
          {suggestions.map((s) => (
            <div key={`${s.prop_id}-${s.scene_element_id}`} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white rounded-xl p-2.5 border border-[#F3E2C7]">
              <span>
                <b>{s.prop_name} × {s.scene_name}</b>：{s.reason}
              </span>
              <button
                type="button"
                onClick={() =>
                  handleUpdateFitScore(
                    { prop_id: s.prop_id, prop_name: s.prop_name, scene_element_id: s.scene_element_id, scene_name: s.scene_name, reason: '依据实拍反馈确认调整' },
                    s.suggested_score
                  )
                }
                className="min-h-[32px] px-3 rounded-full bg-[#E8554D] text-white font-semibold inline-flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" /> 确认改为 {s.suggested_score} 分
              </button>
            </div>
          ))}
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-[#FFF4F2] border border-[#F2CECA] px-4 py-2.5 text-xs text-[#B93830] font-medium">
          {notice}
        </div>
      )}

      {/* 二级管理导航标签 */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {[
          ['poses', '📸 动作主表维护'],
          ['wiki', `🤝 共建与纠错审核 (${wikiQueue.pending?.total || 0})`],
          ['missing', `🎯 缺图清单 & 管线 (${missingQueue.length})`],
          ['fits', '🧠 道具×场景契合表'],
          ['dicts', '📚 道具 & 场景字典'],
          ['backup', '📦 Excel 四表导入 / 脱敏导出']
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSection(k)}
            className={`min-h-[40px] px-4 rounded-full text-xs font-semibold whitespace-nowrap border ${
              section === k ? 'bg-[#221F1D] text-white border-[#221F1D]' : 'bg-white text-[#4A433D] border-[#E7DFD4]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. 动作主表高密度表格 + 新建草稿 + 传图转正 */}
      {section === 'poses' && (
        <div className="space-y-4">
          <form onSubmit={handleCreatePose} className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <div className="text-xs font-bold text-[#221F1D]">➕ 快速录入新动作（未传参考图前自动存为「草稿」）</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <input
                type="text"
                required
                value={newPose.name}
                onChange={(e) => setNewPose((p) => ({ ...p, name: e.target.value }))}
                placeholder="动作名称（如：持伞倚栏低眉）"
                className="min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
              />
              <select
                value={newPose.prop}
                onChange={(e) => setNewPose((p) => ({ ...p, prop: e.target.value }))}
                className="min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
              >
                {(dicts.props || []).map((pr) => (
                  <option key={pr.id} value={pr.name}>主道具：{pr.name}</option>
                ))}
              </select>
              <select
                value={newPose.source_channel}
                onChange={(e) => setNewPose((p) => ({ ...p, source_channel: e.target.value }))}
                className="min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
              >
                {['原创', '爆款', '电影', '获奖', '番剧'].map((c) => (
                  <option key={c} value={c}>频道：{c}</option>
                ))}
              </select>
              <select
                value={newPose.shot_type}
                onChange={(e) => setNewPose((p) => ({ ...p, shot_type: e.target.value }))}
                className="min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
              >
                {['全身', '半身', '特写'].map((s) => (
                  <option key={s} value={s}>景别：{s}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <input
                type="text"
                value={newPose.model_directive}
                onChange={(e) => setNewPose((p) => ({ ...p, model_directive: e.target.value }))}
                placeholder="给模特念的一句话动作指令"
                className="min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPose.variant_tip}
                  onChange={(e) => setNewPose((p) => ({ ...p, variant_tip: e.target.value }))}
                  placeholder="同场景备选变体微调说明"
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E5DDD2]"
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-4 rounded-xl bg-[#E8554D] text-white font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> 保存草稿
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-[20px] bg-white border border-[#EFEAE2] overflow-hidden">
            <div className="p-3 border-b border-[#F3EEE6] flex items-center justify-between flex-wrap gap-2 text-xs">
              <span className="font-semibold">动作列表（共 {poses.length} 条）</span>
              <div className="flex gap-1.5">
                {[
                  ['', '全部状态'],
                  ['可用', '仅看可用'],
                  ['草稿', '仅看草稿（缺真图）'],
                  ['停用', '已停用']
                ].map(([st, lbl]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1 rounded-full border ${
                      statusFilter === st ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-[#FAF7F2] border-[#E5DDD2]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF7F2] text-[#6E655E]">
                  <tr>
                    <th className="p-3">ID / 缩略图</th>
                    <th className="p-3">动作名 / 出处</th>
                    <th className="p-3">道具 / 景别</th>
                    <th className="p-3">模特口令摘要</th>
                    <th className="p-3">状态</th>
                    <th className="p-3">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F5F1EB]">
                  {poses.map((p) => (
                    <tr key={p.id} className="hover:bg-[#FAF7F2]/60">
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[#7A716A]">{p.id}</span>
                          {p.cover?.thumb ? (
                            <div className="relative shrink-0">
                              <img
                                src={p.cover.thumb}
                                alt={p.name}
                                onClick={() => onOpenPose(p.id)}
                                className="w-9 h-12 rounded-md object-cover cursor-pointer"
                              />
                              {(p.cover.image_kind === 'illustration' || p.cover.placeholder === 1 || p.has_illustration_only) && (
                                <span className="absolute -bottom-1 -right-1 px-1 py-0.2 rounded bg-[#FFF8E1] border border-[#E5B85C] text-[#9A5B13] text-[9px] font-bold">
                                  插画
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="px-2 py-1 rounded bg-[#FFF3CD] text-[#856404] text-[10px]">缺参考图</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-medium">
                        <button type="button" onClick={() => onOpenPose(p.id)} className="hover:text-[#E8554D] text-left font-semibold">
                          {p.name}
                        </button>
                        <div className="text-[11px] text-[#8A817A]">
                          {p.source_channel} {p.work_title ? `· 《${p.work_title}》` : ''}
                        </div>
                      </td>
                      <td className="p-3">
                        {p.prop} · {p.shot_type}
                      </td>
                      <td className="p-3 max-w-xs truncate text-[#5E554E]">{p.model_directive}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              p.status === '可用'
                                ? 'bg-[#E8F5E9] text-[#2E7D32]'
                                : p.status === '草稿'
                                  ? 'bg-[#FFF8E1] text-[#B26A00]'
                                  : 'bg-[#F3F4F6] text-[#6B7280]'
                            }`}
                          >
                            {p.status}
                          </span>
                          {(p.cover?.image_kind === 'illustration' || p.cover?.placeholder === 1 || p.has_illustration_only) && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FFF8E1] text-[#9A5B13] border border-[#E5B85C]">
                              示意插画 · 待替换真图
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <label className="px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] hover:border-[#E8554D] cursor-pointer inline-flex items-center gap-1">
                            <ImagePlus className="w-3 h-3 text-[#E8554D]" />
                            传图
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => handleUploadPoseImage(p.id, e.target.files?.[0])}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => handleTogglePoseStatus(p)}
                            className="px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-[#E5DDD2]"
                          >
                            {p.status === '可用' ? '停用' : '启用'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePose(p.id)}
                            className="text-[#A69C93] hover:text-[#DC2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 1.5 缺图清单 & 关键词导出 & 管线 7 天漏斗统计 */}
      {section === 'missing' && (
        <div className="space-y-4">
          {/* 管线漏斗概览 */}
          {pipelineStats && (
            <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-[#221F1D]">📊 近 {pipelineStats.days} 天自动补图管线漏斗</div>
                <div className="text-[11px] text-[#7A716A]">
                  拒绝哈希黑名单：<b>{pipelineStats.rejectedHashCount}</b> 条 · 后台队列待处理：<b>{pipelineStats.workerQueue?.pending || 0}</b>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center text-xs">
                {[
                  ['进水总量', pipelineStats.ingested, 'bg-[#FAF7F2] text-[#221F1D]'],
                  ['去重拦截', pipelineStats.dedupRejected, 'bg-[#F3F4F6] text-[#4B5563]'],
                  ['本地质检淘汰', pipelineStats.localQualityRejected, 'bg-[#FFF8E1] text-[#9A5B13]'],
                  ['视觉质检淘汰', pipelineStats.aiQualityRejected, 'bg-[#FFF1F0] text-[#B93830]'],
                  ['入台待审', pipelineStats.matchedPassed, 'bg-[#EEF2FF] text-[#3730A3]'],
                  ['快审换上真图', pipelineStats.approvedSwap, 'bg-[#E8F5E9] text-[#2E7D32]']
                ].map(([label, val, cls]) => (
                  <div key={label} className={`rounded-xl p-2.5 ${cls}`}>
                    <div className="text-lg font-bold font-mono">{val}</div>
                    <div className="text-[11px] opacity-80">{label}</div>
                  </div>
                ))}
              </div>
              {pipelineStats.topRejectReasons?.length > 0 && (
                <div className="text-[11px] text-[#6E655E] flex flex-wrap gap-1.5">
                  <span className="font-semibold">常见淘汰原因：</span>
                  {pipelineStats.topRejectReasons.slice(0, 5).map((r, i) => (
                    <span key={i} className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#EAE2D7]">
                      [{r.stage}] {r.reason} ×{r.n}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 缺图清单 + 一键导出关键词 + 触发云端按缺图同步 */}
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] overflow-hidden">
            <div className="p-4 border-b border-[#F3EEE6] flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div>
                <div className="font-bold text-sm text-[#221F1D]">🎯 缺图任务队列（共 {missingQueue.length} 个动作待补真图）</div>
                <div className="text-[11px] text-[#7A716A]">
                  优先级排序：个人评分高 → 所在道具组真图少 → 入库时间早（本地脚本 <code className="px-1 rounded bg-[#FAF7F2]">collect_for_missing.bat</code> 可直接拉取）
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/admin/missing-queue/keywords?format=json&download=1&respect_cooldown=0"
                  className="min-h-[38px] px-3.5 rounded-full bg-[#221F1D] text-white font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> 导出关键词 JSON
                </a>
                <a
                  href="/api/admin/missing-queue/keywords?format=csv&respect_cooldown=0"
                  className="min-h-[38px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> 导出 CSV
                </a>
                <button
                  type="button"
                  disabled={runningCloudSync}
                  onClick={async () => {
                    setRunningCloudSync(true);
                    try {
                      const res = await api('/api/admin/pipeline/run-cloud-sync', { method: 'POST', body: { limitPerSource: 6 } });
                      flash(`云端按缺图队列同步完成：新增候选 ${res.totalImported ?? 0} 张！`);
                      await refreshAdmin();
                      onDataMutated?.();
                    } catch (e) {
                      flash(e.message);
                    } finally {
                      setRunningCloudSync(false);
                    }
                  }}
                  className="min-h-[38px] px-3.5 rounded-full bg-[#E8554D] text-white font-semibold disabled:opacity-60"
                >
                  {runningCloudSync ? '云端同步中…' : '☁ 立即按缺图跑一次云端同步'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF7F2] text-[#6E655E]">
                  <tr>
                    <th className="p-3">#</th>
                    <th className="p-3">草稿动作</th>
                    <th className="p-3">道具 / 评分</th>
                    <th className="p-3">自动拼装关键词（中 / 英）</th>
                    <th className="p-3">状态 / 候选数</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F5F1EB]">
                  {missingQueue.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-[#7A716A]">
                        🎉 太棒了！当前所有动作都已具备真实参考图，缺图队列为空。
                      </td>
                    </tr>
                  ) : (
                    missingQueue.map((m) => (
                      <tr key={m.pose_id} className="hover:bg-[#FAF7F2]/60">
                        <td className="p-3 font-mono text-[#7A716A]">{m.priority_rank}</td>
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            {m.cover?.thumb ? (
                              <img src={m.cover.thumb} alt={m.name} className="w-8 h-10 rounded object-cover" />
                            ) : (
                              <span className="w-8 h-10 rounded bg-[#FFF3CD] text-[#856404] text-[10px] flex items-center justify-center">
                                无图
                              </span>
                            )}
                            <div>
                              <button
                                type="button"
                                onClick={() => onOpenPose(m.pose_id)}
                                className="font-semibold text-[#221F1D] hover:text-[#E8554D] text-left"
                              >
                                {m.pose_id} · {m.name}
                              </button>
                              <div className="text-[11px] text-[#8A817A]">
                                {m.posture_type} · {m.shot_type} · {m.pose_status}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold">{m.prop_name}（现有真图 {m.prop_real_count}）</div>
                          <div className="text-[11px] text-[#8A817A]">评分 ★{m.personal_rating}</div>
                        </td>
                        <td className="p-3 space-y-1 max-w-md">
                          <div className="text-[#221F1D] font-medium">
                            🇨🇳 {m.keywords_zh}
                            {m.relaxed_keywords && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FFF8E1] text-[#9A5B13] text-[10px]">已自动放宽</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#7A716A] font-mono">🌐 {m.keywords_en}</div>
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              m.task_status === '已有候选'
                                ? 'bg-[#E8F5E9] text-[#2E7D32]'
                                : 'bg-[#FFF8E1] text-[#B26A00]'
                            }`}
                          >
                            {m.task_status}（{m.candidate_count}）
                          </span>
                          {m.in_cooldown && (
                            <div className="text-[10px] text-[#8A817A] mt-1">冷却中至 {String(m.cooldown_until).slice(0, 10)}</div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. 道具 × 场景契合表在线调分 */}
      {section === 'fits' && (
        <div className="rounded-[20px] bg-white border border-[#EFEAE2] overflow-hidden">
          <div className="p-4 border-b border-[#F3EEE6] text-xs text-[#6E655E]">
            契合分定义：<b>3 绝配</b> / <b>2 可以</b> / <b>1 一般</b> / <b>0 不搭</b> / <b>-1 冲突（硬筛直接排除）</b>。点击分值立即生效。
          </div>
          <div className="overflow-x-auto max-h-[65vh]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF7F2] sticky top-0">
                <tr>
                  <th className="p-3">道具</th>
                  <th className="p-3">场景元素</th>
                  <th className="p-3">契合分（点击调整）</th>
                  <th className="p-3">契合理由</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F5F1EB]">
                {fitScores.map((r) => (
                  <tr key={`${r.prop_id}-${r.scene_element_id}`}>
                    <td className="p-3 font-semibold">{r.prop_name}</td>
                    <td className="p-3">{r.scene_name}</td>
                    <td className="p-3">
                      <div className="inline-flex gap-1">
                        {[-1, 0, 1, 2, 3].map((sc) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => handleUpdateFitScore(r, sc)}
                            className={`w-7 h-7 rounded-full font-mono font-bold border ${
                              r.score === sc
                                ? sc === -1
                                  ? 'bg-[#DC2626] text-white border-[#DC2626]'
                                  : 'bg-[#E8554D] text-white border-[#E8554D]'
                                : 'bg-[#FAF7F2] text-[#5E554E] border-[#E5DDD2]'
                            }`}
                          >
                            {sc}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="p-3 text-[#6E655E]">{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. 受控字典管理 */}
      {section === 'dicts' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <h3 className="font-semibold text-sm">道具受控字典（{(dicts.props || []).length} 项）</h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={newPropName}
                onChange={(e) => setNewPropName(e.target.value)}
                placeholder="新增道具（如：琵琶 / 泡泡机）"
                className="flex-1 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              />
              <button type="button" onClick={handleAddProp} className="min-h-[38px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold">
                添加
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {(dicts.props || []).map((p) => (
                <span key={p.id} className="px-3 py-1.5 rounded-full bg-[#FAF7F2] border border-[#EAE2D7] text-xs">
                  <b>{p.name}</b>（{p.pose_count} 动作）
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <h3 className="font-semibold text-sm">场景元素受控字典（{(dicts.scenes || []).length} 项）</h3>
            <div className="flex gap-2 flex-wrap">
              <input
                type="text"
                value={newSceneName}
                onChange={(e) => setNewSceneName(e.target.value)}
                placeholder="元素名（如：竹筏）"
                className="w-32 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              />
              <input
                type="text"
                value={newSceneTip}
                onChange={(e) => setNewSceneTip(e.target.value)}
                placeholder="典型站位提示"
                className="flex-1 min-h-[38px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
              />
              <button type="button" onClick={handleAddScene} className="min-h-[38px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold">
                添加
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-60 overflow-y-auto">
              {(dicts.scenes || []).map((s) => (
                <span key={s.id} title={s.standing_tip} className="px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-[#EAE2D7] text-xs">
                  {s.name}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 1.5 多用户 Wiki 众包共建与纠错审核流 */}
      {section === 'wiki' && (
        <div className="space-y-4">
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-editorial font-bold text-base text-[#221F1D]">🤝 多用户 Wiki 共建与纠错审核台</h3>
              <p className="text-xs text-[#6E655E] mt-0.5">
                待审共建提案 <b>{wikiQueue.pending?.revisions || 0}</b> 条 · 待处理纠错工单 <b>{wikiQueue.pending?.corrections || 0}</b> 条（采纳后原子合并回主表并自动发放荣誉积分）
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              {[
                ['pending', '仅看待处理'],
                ['all', '全部审核记录']
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setWikiFilter(k)}
                  className={`min-h-[34px] px-3 rounded-full border font-semibold ${
                    wikiFilter === k ? 'bg-[#E8554D] text-white border-[#E8554D]' : 'bg-[#FAF7F2] text-[#5E554E] border-[#E7DFD4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* A. Wiki 共建修订提案 Diff 审核 */}
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <div className="text-xs font-bold text-[#221F1D]">✏️ Wiki 共建修订提案（{wikiQueue.revisions?.length || 0}）</div>
            {(!wikiQueue.revisions || wikiQueue.revisions.length === 0) ? (
              <div className="py-6 text-center text-xs text-[#8A817A]">当前没有待审核的 Wiki 共建提案。</div>
            ) : (
              <div className="space-y-3">
                {wikiQueue.revisions.map((rev) => (
                  <div key={rev.id} className="rounded-[16px] bg-[#FAF7F2] border border-[#EAE2D7] p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenPose?.(rev.pose_id)}
                          className="font-bold text-[#221F1D] hover:text-[#E8554D] underline"
                        >
                          {rev.pose_id} · {rev.pose_name}
                        </button>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-[#E7DFD4] text-[11px] font-medium">
                          {rev.contributor_name}（{rev.contributor_role}）
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            rev.status === '待审'
                              ? 'bg-[#FFF8E1] text-[#9A5B13]'
                              : rev.status === '已采纳'
                                ? 'bg-[#DCFCE7] text-[#15803D]'
                                : 'bg-[#F3F4F6] text-[#6B7280]'
                          }`}
                        >
                          {rev.status}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#8A817A]">{rev.created_at}</span>
                    </div>

                    {rev.summary && <div className="text-[#5E554E]">📝 说明：{rev.summary}</div>}

                    {/* 逐字段 Diff 对比卡片 */}
                    <div className="space-y-1.5">
                      {(rev.diffs || []).map((d) => (
                        <div key={d.key} className="rounded-xl bg-white border border-[#EFEAE2] p-2.5 space-y-1">
                          <div className="text-[11px] font-bold text-[#5E554E]">{d.label}</div>
                          <div className="text-[11px] text-[#8A817A] line-through">原：{d.before}</div>
                          <div className="text-xs text-[#15803D] font-medium">新：{d.after}</div>
                        </div>
                      ))}
                    </div>

                    {rev.status === '待审' && (
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleReviewRevision(rev.id, 'reject')}
                          className="min-h-[34px] px-3.5 rounded-full bg-white border border-[#E5DDD2] text-[#6E655E] hover:border-[#221F1D] font-medium"
                        >
                          驳回
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewRevision(rev.id, 'approve')}
                          className="min-h-[34px] px-4 rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> 采纳并合并入库
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* B. 纠错工单审核 */}
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-3">
            <div className="text-xs font-bold text-[#221F1D]">🚩 动作纠错工单（{wikiQueue.corrections?.length || 0}）</div>
            {(!wikiQueue.corrections || wikiQueue.corrections.length === 0) ? (
              <div className="py-6 text-center text-xs text-[#8A817A]">当前没有待处理的纠错工单。</div>
            ) : (
              <div className="space-y-2.5">
                {wikiQueue.corrections.map((c) => (
                  <div key={c.id} className="rounded-[16px] bg-[#FAF7F2] border border-[#EAE2D7] p-3.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenPose?.(c.pose_id)}
                          className="font-bold text-[#221F1D] hover:text-[#E8554D] underline"
                        >
                          {c.pose_id} · {c.pose_name}
                        </button>
                        <span className="px-2 py-0.5 rounded-full bg-[#FFF1F0] text-[#C83E37] font-semibold text-[11px]">
                          {c.reason_type}
                        </span>
                        <span className="text-[#6E655E]">提报人：{c.contributor_name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            c.status === '待处理'
                              ? 'bg-[#FFF8E1] text-[#9A5B13]'
                              : c.status === '已修复'
                                ? 'bg-[#DCFCE7] text-[#15803D]'
                                : 'bg-[#F3F4F6] text-[#6B7280]'
                          }`}
                        >
                          {c.status}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#8A817A]">{c.created_at}</span>
                    </div>

                    <div className="rounded-xl bg-white border border-[#EFEAE2] p-2.5 text-[#3B3531]">{c.detail}</div>

                    {c.status === '待处理' && (
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleReviewCorrection(c.id, 'ignore')}
                          className="min-h-[32px] px-3 rounded-full bg-white border border-[#E5DDD2] text-[#6E655E]"
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewCorrection(c.id, 'resolve')}
                          className="min-h-[32px] px-3.5 rounded-full bg-[#221F1D] text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> 确认已修复 (+10分)
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. Excel 四表导入 / 版权脱敏导出 */}
      {section === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-5 space-y-3">
            <h3 className="font-editorial font-bold text-base">📥 导入四表 Excel（兼容《动作库表格模板.xlsx》）</h3>
            <p className="text-xs text-[#6E655E] leading-relaxed">
              一次读取「动作主表 / 道具字典 / 场景元素字典 / 道具×场景契合表」四张工作表。按规范，无真实参考图的新动作一律存为「草稿」；可勾选自动生成示意插画作占位（仍保持草稿，替换真图后转可用）。
            </p>
            <label className="flex items-center gap-2 text-xs text-[#4A433D]">
              <input
                type="checkbox"
                checked={generatePhOnImport}
                onChange={(e) => setGeneratePhOnImport(e.target.checked)}
              />
              对表格中尚无本地图片的新动作自动生成示意插画占位（保持「草稿」状态，待替换真图）
            </label>
            <input ref={excelInputRef} type="file" accept=".xlsx" onChange={handleExcelImport} className="hidden" />
            <button
              type="button"
              onClick={() => excelInputRef.current?.click()}
              className="min-h-[44px] px-5 rounded-full bg-[#E8554D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Upload className="w-4 h-4" /> 选择 .xlsx 四表文件导入
            </button>
          </div>

          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-5 space-y-3">
            <h3 className="font-editorial font-bold text-base">📤 全库导出与个人自用版权隔离</h3>
            <p className="text-xs text-[#6E655E] leading-relaxed">
              严格执行说明书第 11 节版权边界：默认分享导出会自动剔除带「自用标记」的外部参考原图路径与私链，仅保留动作结构、口令与契合表，未来商用替换自有实拍图零返工。
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => handleDownloadProtected('/api/admin/export/excel', '动作库导出_已脱敏自用图.xlsx')}
                className="min-h-[42px] px-4 rounded-full bg-[#221F1D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> 导出脱敏 Excel 四表
              </button>
              <button
                type="button"
                onClick={() => handleDownloadProtected('/api/admin/export/json', 'pose-studio-export.json')}
                className="min-h-[42px] px-4 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> 导出脱敏 JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
