import crypto from 'node:crypto';

export const SITE_SESSION_COOKIE = 'pose_studio_site_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 天

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return LOOPBACK_HOSTS.has(h);
}

export function isWeakAdminPassword(pwd) {
  const s = String(pwd || '').trim();
  return !s || s === 'change-me';
}

export function isAdminAuthRequired(cfg) {
  if (!isLoopbackHost(cfg?.host) && !cfg?.localDebug) return true;
  return !isWeakAdminPassword(cfg?.adminPassword);
}

/**
 * P0-2 启动安全检查：
 * 公网监听模式（HOST 非本机回环地址且未显式开启 LOCAL_DEBUG=1）下，
 * 若 ADMIN_PASSWORD 缺失或仍为默认值 change-me，拒绝启动并打印明确原因与改法。
 */
export function validateStartupSecurity(cfg) {
  const host = String(cfg?.host || '').trim();
  if (!isLoopbackHost(host) && !cfg?.localDebug && isWeakAdminPassword(cfg?.adminPassword)) {
    return {
      ok: false,
      message: [
        '❌ [安全拦截] 拒绝以公网模式启动 Pose Studio：',
        `   原因：当前监听地址 HOST=${host || '(空)'}（非本机 127.0.0.1），但 ADMIN_PASSWORD 未设置或仍为默认值 "change-me"。`,
        '   风险：公网暴露免密后台会导致任何人可修改动作库、改写 Gemini API Key 或导出数据。',
        '   改法（任选其一）：',
        '     1. 公网部署：在 .env 或环境变量中设置强口令，例如 ADMIN_PASSWORD=你的强密码（强烈建议同时设置 SITE_PASSWORD 保护全站）；',
        '     2. 仅本机调试：设置 HOST=127.0.0.1（或本地临时调试设置 LOCAL_DEBUG=1）。'
      ].join('\n')
    };
  }
  return { ok: true };
}

export function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function signSessionExpiry(expSec, sitePassword) {
  return crypto
    .createHmac('sha256', String(sitePassword))
    .update(`pose-studio-site-v1:${expSec}`)
    .digest('hex');
}

export function createSiteSessionToken(sitePassword, nowSec = Math.floor(Date.now() / 1000)) {
  const expSec = nowSec + SESSION_TTL_SECONDS;
  const sig = signSessionExpiry(expSec, sitePassword);
  return `${expSec}.${sig}`;
}

export function verifySiteSessionToken(token, sitePassword, nowSec = Math.floor(Date.now() / 1000)) {
  if (!token || !sitePassword) return false;
  const dot = String(token).indexOf('.');
  if (dot <= 0) return false;
  const expStr = String(token).slice(0, dot);
  const sig = String(token).slice(dot + 1);
  const expSec = Number(expStr);
  if (!Number.isFinite(expSec) || expSec <= nowSec) return false;
  const expected = signSessionExpiry(expSec, sitePassword);
  return timingSafeEqualStr(sig, expected);
}

export function sanitizeNextPath(nextRaw) {
  const s = String(nextRaw || '/').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/login')) return '/';
  return s;
}

export function isSiteRequestAuthenticated(req, sitePassword) {
  if (!sitePassword) return true;
  const cookies = parseCookies(req.headers?.cookie);
  if (verifySiteSessionToken(cookies[SITE_SESSION_COOKIE], sitePassword)) return true;
  const headerPwd = req.headers?.['x-site-password'];
  if (headerPwd && timingSafeEqualStr(headerPwd, sitePassword)) return true;
  return false;
}

function isSecureRequest(req) {
  if (req.secure) return true;
  const xfProto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return xfProto === 'https';
}

export function setSiteSessionCookie(req, res, sitePassword) {
  const token = createSiteSessionToken(sitePassword);
  const parts = [
    `${SITE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSiteSessionCookie(req, res) {
  const parts = [
    `${SITE_SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

const escHtml = (s) =>
  String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderLoginPage({ error = '', next = '/' } = {}) {
  const safeNext = sanitizeNextPath(next);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>访问验证 · 人像拍照动作大全</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: #FAF7F2;
      color: #221F1D;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .card {
      width: 100%;
      max-width: 380px;
      background: #FFFFFF;
      border: 1px solid #EFEAE2;
      border-radius: 24px;
      padding: 28px 24px;
      box-shadow: 0 12px 32px rgba(34, 31, 29, 0.06);
    }
    .eyebrow {
      font-size: 11px;
      letter-spacing: 0.22em;
      color: #9A8F85;
      text-transform: uppercase;
      margin-bottom: 8px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 24px;
      font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
    }
    p {
      margin: 0 0 20px;
      font-size: 13px;
      color: #6E655E;
      line-height: 1.6;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 6px;
      color: #4A433D;
    }
    input[type="password"] {
      width: 100%;
      min-height: 46px;
      padding: 10px 16px;
      border-radius: 999px;
      border: 1px solid #E5DDD2;
      background: #FAF7F2;
      font-size: 15px;
      color: #221F1D;
      outline: none;
    }
    input[type="password"]:focus {
      border-color: #E8554D;
      background: #FFFFFF;
    }
    button {
      margin-top: 14px;
      width: 100%;
      min-height: 46px;
      border: none;
      border-radius: 999px;
      background: #E8554D;
      color: #FFFFFF;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #D9463E; }
    .err {
      margin-top: 12px;
      padding: 10px 14px;
      border-radius: 12px;
      background: #FFF1F0;
      border: 1px solid #F2CECA;
      color: #B93830;
      font-size: 12px;
      display: ${error ? 'block' : 'none'};
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="eyebrow">POSE STUDIO · PRIVATE ACCESS</div>
    <h1>人像拍照动作大全</h1>
    <p>当前站点已启用访问口令保护（单用户自用）。请输入口令进入外拍动作库。</p>
    <form id="login-form" method="POST" action="/api/auth/login">
      <input type="hidden" name="next" value="${escHtml(safeNext)}" />
      <label for="pwd">访问口令</label>
      <input id="pwd" name="password" type="password" autocomplete="current-password" placeholder="请输入站点访问口令" required autofocus />
      <button type="submit">验证并进入</button>
      <div id="err" class="err">${escHtml(error)}</div>
    </form>
  </main>
  <script>
    const form = document.getElementById('login-form');
    const errBox = document.getElementById('err');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.style.display = 'none';
      const pwd = document.getElementById('pwd').value;
      const next = form.querySelector('input[name="next"]').value || '/';
      try {
        const resp = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ password: pwd, next })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          errBox.textContent = data.error || '口令错误，请重试';
          errBox.style.display = 'block';
          return;
        }
        window.location.href = data.next || next || '/';
      } catch {
        errBox.textContent = '网络异常，请稍后重试';
        errBox.style.display = 'block';
      }
    });
  </script>
</body>
</html>`;
}
