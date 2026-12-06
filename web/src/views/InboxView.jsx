import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Link2, Upload, Check, X, Sparkles } from 'lucide-react';
import { api, compressImageFile } from '../api.js';

export default function InboxView({ dicts, onAccepted }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncChannel, setSyncChannel] = useState('获奖');
  const [syncKeyword, setSyncKeyword] = useState('SWPA 索尼世界摄影奖 2026');
  const [syncing, setSyncing] = useState(false);

  const [shareLink, setShareLink] = useState('');
  const [linkChannel, setLinkChannel] = useState('爆款');
  const [parsingLink, setParsingLink] = useState(false);
  const [msg, setMsg] = useState('');
  const uploadRef = useRef(null);

  // 当前焦点卡片的可编辑草稿字段
  const [draftEdits, setDraftEdits] = useState({});

  async function loadInbox() {
    setLoading(true);
    try {
      const list = await api('/api/inbox?status=待审');
      setItems(list);
      const map = {};
      for (const it of list) {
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
    }
  }

  useEffect(() => {
    loadInbox();
  }, []);

  async function handleCloudSync() {
    setSyncing(true);
    setMsg('');
    try {
      const res = await api('/api/inbox/sync', {
        method: 'POST',
        body: { channel: syncChannel, keyword: syncKeyword, limit: 2 }
      });
      setMsg(`已同步 ${res.count} 张「${syncChannel}」新灵感进入待审池`);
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
      await api('/api/inbox/parse-link', {
        method: 'POST',
        body: { shareText: shareLink, source_channel: linkChannel }
      });
      setShareLink('');
      setMsg('链接解析并压缩入待审池成功！');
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
    setMsg('正在压缩并生成动作拆解草稿…');
    try {
      const compressed = await compressImageFile(raw, 1600, 0.86);
      const fd = new FormData();
      fd.append('image', compressed);
      fd.append('source_channel', linkChannel);
      const res = await api('/api/inbox/upload', { method: 'POST', body: fd });
      setMsg(res.skipped ? '检测到重复图片（感知哈希已拦截）' : '已加入待审池并自动预填模特口令！');
      await loadInbox();
      onAccepted?.();
    } catch (err) {
      setMsg(err.message);
    } finally {
      e.target.value = '';
    }
  }

  async function handleAccept(item) {
    const edit = draftEdits[item.id] || {};
    await api(`/api/inbox/${item.id}/accept`, {
      method: 'POST',
      body: edit
    });
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    setMsg(`已采纳《${edit.name}》上架至正式动作库！`);
    onAccepted?.();
  }

  async function handleIgnore(item) {
    await api(`/api/inbox/${item.id}/ignore`, { method: 'POST' });
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    setMsg('已忽略并清理临时图片文件');
    onAccepted?.();
  }

  return (
    <div className="space-y-4 pb-24">
      {/* 顶部三大采集入库通道（云端订阅 + 分享链接秒抓 + 截图直传） */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
          <div className="text-sm font-bold text-[#221F1D] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#E8554D]" />
            云端联网拉取（番剧主角 / 电影大片 / 获奖人像）
          </div>
          <div className="flex gap-2 flex-wrap">
            <select
              value={syncChannel}
              onChange={(e) => {
                const v = e.target.value;
                setSyncChannel(v);
                setSyncKeyword(v === '番剧' ? '葬送的芙莉莲' : v === '电影' ? '重庆森林' : v === '获奖' ? 'Sony Portrait' : '春日写真');
              }}
              className="min-h-[40px] px-3 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium"
            >
              <option value="番剧">✨ 二次元番剧主角</option>
              <option value="电影">🎬 电影大片剧照</option>
              <option value="获奖">🏆 国际获奖人像</option>
              <option value="爆款">🔥 当季高藏趋势</option>
            </select>
            <input
              type="text"
              value={syncKeyword}
              onChange={(e) => setSyncKeyword(e.target.value)}
              placeholder="输入番剧名 / 电影名（如：葬送的芙莉莲）"
              className="flex-1 min-w-[150px] min-h-[40px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
            />
            <button
              type="button"
              onClick={handleCloudSync}
              disabled={syncing}
              className="min-h-[40px] px-4 rounded-full bg-[#E8554D] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? '拉取中…' : '联网同步'}
            </button>
          </div>
          {syncChannel === '获奖' && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                'SWPA 索尼世界摄影奖 2026',
                'Monochrome 黑白人像奖 2025',
                'IPA 国际摄影奖 2025',
                'Taylor Wessing 泰勒·韦辛',
                'LensCulture 人像奖',
                'HIPA 哈姆丹人像奖',
                'IPPA 手机人像奖'
              ].map((aw) => (
                <button
                  key={aw}
                  type="button"
                  onClick={() => setSyncKeyword(aw)}
                  className={`px-2.5 py-1 rounded-full text-[11px] border ${
                    syncKeyword === aw ? 'bg-[#FFF1F0] text-[#E8554D] border-[#E8554D]' : 'bg-[#FAF7F2] text-[#6E655E] border-[#E7DFD4]'
                  }`}
                >
                  🏆 {aw}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 space-y-2.5">
          <div className="text-sm font-bold text-[#221F1D] flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-[#E8554D]" />
            爆款分享链接秒抓 / 手机截图直传（防风控不伤服务器）
          </div>
          <div className="flex gap-2 flex-wrap">
            <select
              value={linkChannel}
              onChange={(e) => setLinkChannel(e.target.value)}
              className="min-h-[40px] px-2.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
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
              className="flex-1 min-w-[140px] min-h-[40px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs"
            />
            <button
              type="button"
              onClick={handleParseLink}
              disabled={parsingLink}
              className="min-h-[40px] px-3.5 rounded-full bg-[#221F1D] text-white text-xs font-semibold"
            >
              秒抓
            </button>
            <input ref={uploadRef} type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="min-h-[40px] px-3.5 rounded-full bg-[#FAF7F2] border border-[#E5DDD2] text-xs font-medium inline-flex items-center gap-1"
            >
              <Upload className="w-3.5 h-3.5" /> 传截图
            </button>
          </div>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl bg-[#FFF4F2] border border-[#F2CECA] px-4 py-2.5 text-xs text-[#B93830] font-medium">
          {msg}
        </div>
      )}

      {/* 待审发现池快审卡片列表（支持微调口令后一键采纳上架，或忽略自动删废图省硬盘） */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-[#6E655E] px-1">
          📥 待审发现池（剩余 {items.length} 张 · 采纳后立即进入「动作大全」与「实景匹配」，忽略则自动清理释放硬盘）
        </div>

        {loading ? (
          <div className="rounded-[20px] bg-white p-8 text-center text-xs text-[#7A716A]">加载待审池中…</div>
        ) : items.length === 0 ? (
          <div className="rounded-[20px] bg-white border border-[#EFEAE2] p-10 text-center space-y-2">
            <div className="font-editorial text-lg font-bold">待审池已全部审完！</div>
            <p className="text-xs text-[#7A716A]">可在上方输入新番剧/电影名点击「联网同步」，或上传手机保存的高赞姿势截图。</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {items.map((it) => {
              const ed = draftEdits[it.id] || {};
              return (
                <div key={it.id} className="rounded-[20px] bg-white border border-[#EFEAE2] p-4 flex flex-col sm:flex-row gap-4">
                  <div className="w-full sm:w-40 h-56 sm:h-auto rounded-[16px] overflow-hidden bg-[#F2ECE4] shrink-0 relative">
                    {it.thumb_path && <img src={it.thumb_path} alt={ed.name} className="w-full h-full object-cover" />}
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[11px] bg-black/55 text-white">
                      {it.source_channel} · {it.dimension_type}
                    </span>
                  </div>

                  <div className="flex-1 flex flex-col justify-between space-y-2.5 text-xs">
                    <div className="space-y-2">
                      {(it.work_title || it.character_name || it.source_platform) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7A716A]">
                          <span className="px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#EAE2D7]">
                            {it.source_platform || '联网发现'}
                          </span>
                          {(it.work_title || it.character_name) && (
                            <span className="px-2 py-0.5 rounded-full bg-[#F4F2FF] text-[#5B4FCF] font-medium">
                              #{it.work_title || '角色灵感'}
                              {it.character_name ? ` · ${it.character_name}` : ''}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={ed.name || ''}
                          onChange={(e) => setDraftEdits((m) => ({ ...m, [it.id]: { ...ed, name: e.target.value } }))}
                          className="flex-1 min-h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4] font-semibold text-sm"
                        />
                        <select
                          value={ed.main_prop || '空手'}
                          onChange={(e) => setDraftEdits((m) => ({ ...m, [it.id]: { ...ed, main_prop: e.target.value } }))}
                          className="min-h-[36px] px-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4]"
                        >
                          {(dicts.props || []).map((p) => (
                            <option key={p.id} value={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-[#7A716A] mb-0.5">模特动作口令（可微调）：</label>
                        <textarea
                          rows={2}
                          value={ed.model_directive || ''}
                          onChange={(e) => setDraftEdits((m) => ({ ...m, [it.id]: { ...ed, model_directive: e.target.value } }))}
                          className="w-full p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E7DFD4] leading-relaxed"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-[#7A716A] mb-0.5">真人实拍还原 / 光影要点：</label>
                        <textarea
                          rows={2}
                          value={ed.adaptation_note || ''}
                          onChange={(e) => setDraftEdits((m) => ({ ...m, [it.id]: { ...ed, adaptation_note: e.target.value } }))}
                          className="w-full p-2.5 rounded-xl bg-[#FFF8F6] border border-[#F2D5D0] leading-relaxed"
                        />
                      </div>
                    </div>

                    <div className="pt-2 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleIgnore(it)}
                        className="min-h-[40px] px-4 rounded-full bg-[#FAF7F2] hover:bg-[#EFE9DF] text-[#5E554E] font-medium inline-flex items-center gap-1"
                      >
                        <X className="w-4 h-4" /> 忽略淘汰
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAccept(it)}
                        className="flex-1 min-h-[40px] rounded-full bg-[#E8554D] hover:bg-[#D9463E] text-white font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Check className="w-4 h-4" /> 采纳上架
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
