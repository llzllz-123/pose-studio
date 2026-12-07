import { loadPipelineConfig } from '../config.js';
import { runCloudSyncForMissingQueue } from './discoveryService.js';

let timer = null;
let lastRunDate = '';
let lastResult = null;
let running = false;

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function tick() {
  const cfg = loadPipelineConfig();
  if (!cfg.cloudSyncEnabled || running) return;
  const now = new Date();
  const today = localDateKey(now);
  const targetHour = Number(cfg.cloudSyncHour ?? 3);
  if (now.getHours() === targetHour && lastRunDate !== today) {
    running = true;
    lastRunDate = today;
    try {
      console.log(`[CloudSync Scheduler] 触发每日云端按缺图同步（每源上限 ${cfg.cloudSyncLimitPerSource}）...`);
      lastResult = await runCloudSyncForMissingQueue({ limitPerSource: cfg.cloudSyncLimitPerSource });
      console.log(`[CloudSync Scheduler] 完成：新增候选 ${lastResult.totalImported} 张`);
    } catch (err) {
      console.error('[CloudSync Scheduler] 同步失败:', err.message);
      lastResult = { ranAt: new Date().toISOString(), error: err.message };
    } finally {
      running = false;
    }
  }
}

export function startCloudSyncScheduler() {
  if (timer) return;
  // 每 15 分钟检查一次是否到达每日同步时间点；unref 防止阻止进程退出
  timer = setInterval(tick, 15 * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
}

export function stopCloudSyncScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function getSchedulerStatus() {
  const cfg = loadPipelineConfig();
  return {
    enabled: Boolean(cfg.cloudSyncEnabled),
    hour: Number(cfg.cloudSyncHour ?? 3),
    limitPerSource: Number(cfg.cloudSyncLimitPerSource ?? 30),
    running,
    lastRunDate: lastRunDate || null,
    lastResult
  };
}
