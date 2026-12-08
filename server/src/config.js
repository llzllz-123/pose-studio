import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

// 优先读取项目根目录 .env，其次 server/.env
dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const dataDir = path.resolve(SERVER_ROOT, process.env.DATA_DIR || 'data');
const runtimeEnvPath = path.join(dataDir, 'runtime.env');
if (fs.existsSync(runtimeEnvPath)) {
  dotenv.config({ path: runtimeEnvPath, override: true });
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: (process.env.HOST || '127.0.0.1').trim(),
  localDebug: process.env.LOCAL_DEBUG === '1' || process.env.LOCAL_DEBUG === 'true',
  dataDir,
  dbFile: path.join(dataDir, 'pose-studio.db'),
  mediaDir: path.join(dataDir, 'media'),
  webDist: path.resolve(PROJECT_ROOT, 'web', 'dist'),
  adminPassword: (process.env.ADMIN_PASSWORD ?? 'change-me').trim(),
  sitePassword: (process.env.SITE_PASSWORD || '').trim(),
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    // 国内机房（如阿里云杭州 ECS）填 Cloudflare Worker 等中转地址；海外机房保持默认
    baseUrl: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 20000)
  }
};

const weightsFile = path.join(SERVER_ROOT, 'config', 'match-weights.json');
const pipelineConfigFile = path.join(SERVER_ROOT, 'config', 'pipeline-config.json');

/** 匹配权重放配置文件，不硬编码；每次读取以便调参后无需重启 */
export function loadWeights() {
  return JSON.parse(fs.readFileSync(weightsFile, 'utf8'));
}

export function saveWeights(weights) {
  fs.writeFileSync(weightsFile, JSON.stringify(weights, null, 2) + '\n', 'utf8');
}

/** 管线阈值放配置文件，每次读取实时生效；支持 .env 覆盖定时同步开关 */
export function loadPipelineConfig() {
  const base = fs.existsSync(pipelineConfigFile)
    ? JSON.parse(fs.readFileSync(pipelineConfigFile, 'utf8'))
    : {};
  return {
    dedupMaxHamming: 5,
    minWidth: 360,
    minHeight: 360,
    maxAspectRatio: 3.5,
    minSharpness: 18,
    minSocialLikes: 1000,
    preferEastAsian: true,
    eastAsianBonus: 8,
    minPoseClarityScore: 3,
    minQualityScore: 2.5,
    matchHighThreshold: 65,
    matchMidThreshold: 40,
    maxCandidatesPerPose: 5,
    cooldownDays: 7,
    workerConcurrency: 2,
    cloudSyncEnabled: false,
    cloudSyncHour: 3,
    cloudSyncLimitPerSource: 30,
    ...base,
    ...(process.env.CLOUD_SYNC_ENABLED !== undefined
      ? { cloudSyncEnabled: process.env.CLOUD_SYNC_ENABLED === 'true' || process.env.CLOUD_SYNC_ENABLED === '1' }
      : {}),
    ...(process.env.CLOUD_SYNC_HOUR !== undefined ? { cloudSyncHour: Number(process.env.CLOUD_SYNC_HOUR) } : {}),
    ...(process.env.CLOUD_SYNC_LIMIT !== undefined ? { cloudSyncLimitPerSource: Number(process.env.CLOUD_SYNC_LIMIT) } : {})
  };
}

export function savePipelineConfig(nextCfg) {
  fs.writeFileSync(pipelineConfigFile, JSON.stringify(nextCfg, null, 2) + '\n', 'utf8');
}

/** 在线更新 GEMINI_API_KEY / GEMINI_BASE_URL / GEMINI_MODEL 并立即热生效（容器内写入持久化数据卷 runtime.env） */
export function saveGeminiEnv({ apiKey, baseUrl, model }) {
  const projectEnvPath = path.join(PROJECT_ROOT, '.env');
  const targetEnvPath = fs.existsSync(projectEnvPath) ? projectEnvPath : runtimeEnvPath;
  let content = fs.existsSync(targetEnvPath) ? fs.readFileSync(targetEnvPath, 'utf8') : '';
  const upsert = (key, val) => {
    if (val === undefined) return;
    const line = `${key}=${String(val).trim()}`;
    const re = new RegExp(`^${key}=.*$`, 'm');
    content = re.test(content) ? content.replace(re, line) : `${content.trimEnd()}\n${line}\n`;
  };
  if (apiKey !== undefined) {
    config.gemini.apiKey = String(apiKey).trim();
    upsert('GEMINI_API_KEY', config.gemini.apiKey);
  }
  if (baseUrl !== undefined && String(baseUrl).trim()) {
    config.gemini.baseUrl = String(baseUrl).trim().replace(/\/+$/, '');
    upsert('GEMINI_BASE_URL', config.gemini.baseUrl);
  }
  if (model !== undefined && String(model).trim()) {
    config.gemini.model = String(model).trim();
    upsert('GEMINI_MODEL', config.gemini.model);
  }
  fs.mkdirSync(path.dirname(targetEnvPath), { recursive: true });
  fs.writeFileSync(targetEnvPath, content, 'utf8');
}

for (const dir of [config.dataDir, config.mediaDir]) {
  fs.mkdirSync(dir, { recursive: true });
}
