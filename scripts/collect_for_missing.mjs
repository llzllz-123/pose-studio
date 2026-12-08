#!/usr/bin/env node
/**
 * 进水管 B：缺图队列驱动的本地低频采集 + 自动推送总入口脚本
 *
 * 合规护栏：
 *  - 仅在本地电脑低频运行，使用用户本人扫码登录态，个人自用；
 *  - 不包含任何绕过登录墙、验证码或付费墙的逻辑；
 *  - 每个关键词上限 9 张，词间强制间隔，且自动回写服务端冷却时间防止重复抓。
 *
 * 用法示例：
 *   node scripts/collect_for_missing.mjs --server http://127.0.0.1:3000 --platform xhs --limit 8
 *   node scripts/collect_for_missing.mjs --keywords-file ./missing-keywords.json --platform dy
 *   node scripts/collect_for_missing.mjs --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function loadEnvFallback() {
  const envPath = path.join(PROJECT_ROOT, '.env');
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const envFile = loadEnvFallback();
const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--') && argv[i + 1] && !argv[i + 1].startsWith('--')) {
    args[argv[i].slice(2)] = argv[i + 1];
  }
}

const server = (args.server || process.env.POSE_SERVER || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const password = args.password || process.env.ADMIN_PASSWORD || envFile.ADMIN_PASSWORD || '';
const platform = (args.platform || 'xhs').toLowerCase(); // xhs | dy
const limit = Math.min(30, Math.max(1, Number(args.limit || 8)));
const maxPerKeyword = Math.min(9, Math.max(1, Number(args['max-per-keyword'] || 9)));
const minLikes = Math.max(0, Number(args['min-likes'] ?? 1000));
const delaySec = Math.max(5, Number(args['delay-sec'] || 10));
const keywordsFile = args['keywords-file'] ? path.resolve(args['keywords-file']) : '';
const dryRun = flags.has('--dry-run');
const asyncPush = flags.has('--async');

const crawlerDir = path.join(PROJECT_ROOT, 'tools', 'MediaCrawler');
const stagingRoot = path.join(PROJECT_ROOT, 'tools', 'crawler_staging');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseCsvKeywords(raw) {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const splitCsvLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = splitCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h.trim()] = vals[idx] || '';
    });
    return obj;
  });
}

async function loadKeywords() {
  if (keywordsFile) {
    if (!fs.existsSync(keywordsFile)) {
      throw new Error(`指定的关键词文件不存在：${keywordsFile}`);
    }
    const raw = fs.readFileSync(keywordsFile, 'utf8');
    if (keywordsFile.toLowerCase().endsWith('.csv')) {
      return parseCsvKeywords(raw).slice(0, limit);
    }
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : parsed.items || [];
    return list.slice(0, limit);
  }

  const url = `${server}/api/admin/missing-queue/keywords?limit=${limit}&format=json`;
  const resp = await fetch(url, {
    headers: password ? { 'x-admin-password': password } : {}
  });
  if (!resp.ok) {
    throw new Error(`拉取缺图关键词失败（HTTP ${resp.status}），请确认服务已启动或传入 --keywords-file`);
  }
  const data = await resp.json();
  return data.items || [];
}

/** 扫描目录下图片，提取最新一批（上限 maxPerKeyword 张）复制到暂存目录并生成 metadata.json */
function collectImagesFromCrawlerOutput(sourceDir, targetDir, kwItem, startedAtMs) {
  if (!fs.existsSync(sourceDir)) return 0;
  fs.mkdirSync(targetDir, { recursive: true });

  const imgFiles = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(jpe?g|png|webp)$/i.test(ent.name)) {
        const stat = fs.statSync(full);
        if (stat.mtimeMs >= startedAtMs - 5000) {
          imgFiles.push({ full, name: ent.name, mtimeMs: stat.mtimeMs });
        }
      }
    }
  };
  walk(sourceDir);
  imgFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

  // 尝试读取 MediaCrawler 导出的 json 元数据以回填原帖链接与赞藏数
  const jsonMetaRecords = [];
  const walkJson = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walkJson(full);
      else if (ent.name.endsWith('.json') && fs.statSync(full).mtimeMs >= startedAtMs - 10000) {
        try {
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
          if (Array.isArray(parsed)) jsonMetaRecords.push(...parsed);
        } catch {
          // ignore malformed json
        }
      }
    }
  };
  walkJson(sourceDir);

  const platformName = platform === 'dy' ? '抖音' : '小红书';
  const picked = imgFiles.slice(0, maxPerKeyword);
  const metadata = [];
  picked.forEach((f, idx) => {
    const destName = `${kwItem.pose_id}_${idx + 1}${path.extname(f.name)}`;
    fs.copyFileSync(f.full, path.join(targetDir, destName));
    const rec = jsonMetaRecords[idx] || {};
    metadata.push({
      filename: destName,
      source_channel: '爆款',
      source_platform: platformName,
      title: rec.title || rec.desc || `${kwItem.name} 采集参考`,
      source_url: rec.note_url || rec.aweme_url || rec.url || (platform === 'dy' ? 'https://www.douyin.com/' : 'https://www.xiaohongshu.com/'),
      author: rec.nickname || rec.author || '',
      likes: Number(rec.liked_count || rec.digg_count || 0) || 0,
      collects: Number(rec.collected_count || rec.collect_count || 0) || 0,
      main_prop: kwItem.prop_name || ''
    });
  });

  if (metadata.length) {
    fs.writeFileSync(path.join(targetDir, 'metadata.json'), JSON.stringify(metadata, null, 2), 'utf8');
  }
  return metadata.length;
}

function checkCrawlerBackend() {
  const mainPy = path.join(crawlerDir, 'main.py');
  if (fs.existsSync(mainPy)) {
    const browserDataDir = path.join(crawlerDir, 'browser_data');
    const hasLoginState = fs.existsSync(browserDataDir) && fs.readdirSync(browserDataDir).length > 0;
    return { ok: true, mode: 'mediacrawler', hasLoginState };
  }
  const localPy = path.join(__dirname, 'local_browser_collect.py');
  if (fs.existsSync(localPy)) {
    const profileDir = path.join(PROJECT_ROOT, 'tools', `browser_profile_${platform}`);
    const hasLoginState = fs.existsSync(profileDir) && fs.readdirSync(profileDir).length > 0;
    return { ok: true, mode: 'playwright_local', hasLoginState };
  }
  return {
    ok: false,
    mode: 'none',
    reason: `未找到 ${mainPy} 或 ${localPy}。`
  };
}

async function reportCrawled(poseIds) {
  if (!poseIds.length) return;
  try {
    await fetch(`${server}/api/admin/missing-queue/crawled`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(password ? { 'x-admin-password': password } : {})
      },
      body: JSON.stringify({ pose_ids: poseIds })
    });
  } catch (err) {
    console.warn(`[警告] 回写关键词冷却时间失败：${err.message}`);
  }
}

async function main() {
  console.log('====================================================================');
  console.log(`  Pose Studio · 缺图队列驱动本地低频采集 (${platform.toUpperCase()})`);
  console.log(`  服务地址: ${server} | 每词上限: ${maxPerKeyword} 张 | 词间间隔: ${delaySec}s`);
  console.log('====================================================================');

  const keywords = await loadKeywords();
  if (!keywords.length) {
    console.log('✅ 当前缺图队列为空或全部在冷却期内，本次无需采集。');
    return;
  }

  console.log(`📋 本轮待采集 ${keywords.length} 个缺图动作关键词：`);
  keywords.forEach((k, i) => {
    console.log(`  ${i + 1}. [${k.pose_id}] ${k.name} -> "${k.keywords_zh}"`);
  });

  const envCheck = checkCrawlerBackend();
  if (!envCheck.ok) {
    console.error(`❌ ${envCheck.reason}`);
    if (!dryRun) process.exit(1);
  } else {
    console.log(`🔧 采集引擎：${envCheck.mode === 'mediacrawler' ? 'MediaCrawler' : '本地可见浏览器（Playwright 扫码登录模式）'}`);
    if (!envCheck.hasLoginState) {
      console.warn('⚠️  [登录态预检提示] 尚未检测到历史登录态，首次运行时浏览器窗口会弹出二维码，请手机扫码登录。');
    }
  }

  if (dryRun) {
    console.log('\n🧪 --dry-run 模式：已完成关键词拉取与环境预检，未发起真实爬虫请求。');
    return;
  }

  const crawledPoseIds = [];
  const batchStagingDir = path.join(stagingRoot, `run_${Date.now().toString(36)}`);
  fs.mkdirSync(batchStagingDir, { recursive: true });

  for (let idx = 0; idx < keywords.length; idx++) {
    const kw = keywords[idx];
    const startedAt = Date.now();
    const kwOutDir = path.join(batchStagingDir, kw.pose_id);
    console.log(`\n[${idx + 1}/${keywords.length}] 采集关键词：${kw.keywords_zh}（目标动作 ${kw.pose_id}）`);

    let copied = 0;
    if (envCheck.mode === 'mediacrawler') {
      const pyArgs = [
        'main.py',
        '--platform',
        platform,
        '--lt',
        'qrcode',
        '--type',
        'search',
        '--keywords',
        kw.keywords_zh,
        '--get_comment',
        'false',
        '--save_data_option',
        'json'
      ];
      const res = spawnSync('python', pyArgs, {
        cwd: crawlerDir,
        stdio: 'inherit',
        env: { ...process.env, CRAWLER_MAX_NOTES_COUNT: String(maxPerKeyword) }
      });
      if (res.status !== 0) {
        console.warn(`⚠️  关键词「${kw.keywords_zh}」采集进程退出码 ${res.status}（可能是登录态过期或风控限流），中止后续采集以保护账号。`);
        break;
      }
      copied = collectImagesFromCrawlerOutput(path.join(crawlerDir, 'data'), kwOutDir, kw, startedAt);
    } else {
      const pyArgs = [
        path.join(__dirname, 'local_browser_collect.py'),
        '--platform',
        platform,
        '--keyword',
        kw.keywords_zh,
        '--pose-id',
        kw.pose_id,
        '--prop-name',
        kw.prop_name || '',
        '--out-dir',
        kwOutDir,
        '--max-items',
        String(maxPerKeyword),
        '--min-likes',
        String(minLikes)
      ];
      const res = spawnSync('python', pyArgs, { cwd: PROJECT_ROOT, stdio: 'inherit' });
      if (res.status !== 0) {
        console.warn(`⚠️  关键词「${kw.keywords_zh}」本地采集退出码 ${res.status}（如未完成扫码可重新运行）。`);
        break;
      }
      copied = fs.existsSync(kwOutDir)
        ? fs.readdirSync(kwOutDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).length
        : 0;
    }

    console.log(`   -> 捕获新图片 ${copied} 张`);
    crawledPoseIds.push(kw.pose_id);

    if (copied > 0) {
      const pushArgs = [
        path.join(__dirname, 'push_local_crawler.mjs'),
        '--dir',
        kwOutDir,
        '--server',
        server,
        '--channel',
        '爆款',
        ...(password ? ['--password', password] : []),
        ...(asyncPush ? ['--async'] : [])
      ];
      spawnSync(process.execPath, pushArgs, { cwd: PROJECT_ROOT, stdio: 'inherit' });
    }

    if (idx < keywords.length - 1) {
      const jitterMs = Math.floor(Math.random() * 5000);
      const waitMs = delaySec * 1000 + jitterMs;
      console.log(`   ⏳ 低频间隔等待 ${(waitMs / 1000).toFixed(1)} 秒…`);
      await sleep(waitMs);
    }
  }

  await reportCrawled(crawledPoseIds);
  console.log(`\n🎉 本轮采集完成！已回写 ${crawledPoseIds.length} 个动作的冷却状态，请打开网页「发现新图」快审台一键确认。`);
}

main().catch((err) => {
  console.error('❌ 执行出错:', err.message);
  process.exit(1);
});
