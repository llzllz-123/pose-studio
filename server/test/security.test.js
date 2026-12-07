import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SERVER_ROOT } from '../src/config.js';
import { createApp } from '../src/index.js';
import { validateStartupSecurity, isAdminAuthRequired } from '../src/security.js';

function rawRequest(port, method, reqPath, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-JSON response (HTML / redirect)
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function withServer(configOverride, fn) {
  const app = createApp({ configOverride });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = srv.address();
  try {
    await fn(port);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
}

test('P0-2 启动检查：公网模式 + 默认或空 ADMIN_PASSWORD 拒绝启动并打印清晰原因和改法', () => {
  const resDefault = validateStartupSecurity({ host: '0.0.0.0', localDebug: false, adminPassword: 'change-me' });
  assert.equal(resDefault.ok, false);
  assert.match(resDefault.message, /ADMIN_PASSWORD/);
  assert.match(resDefault.message, /127\.0\.0\.1/);

  const resEmpty = validateStartupSecurity({ host: '0.0.0.0', localDebug: false, adminPassword: '' });
  assert.equal(resEmpty.ok, false);

  // 本地 127.0.0.1 调试保持免密便利
  const resLocal = validateStartupSecurity({ host: '127.0.0.1', localDebug: false, adminPassword: 'change-me' });
  assert.equal(resLocal.ok, true);
  assert.equal(isAdminAuthRequired({ host: '127.0.0.1', localDebug: false, adminPassword: 'change-me' }), false);

  // 公网 + 强口令通过启动检查
  const resStrong = validateStartupSecurity({ host: '0.0.0.0', localDebug: false, adminPassword: 'Strong!Password#2026' });
  assert.equal(resStrong.ok, true);
  assert.equal(isAdminAuthRequired({ host: '0.0.0.0', localDebug: false, adminPassword: 'Strong!Password#2026' }), true);

  // 真实子进程启动验证：公网 + 默认口令进程必须非零退出
  const child = spawnSync(process.execPath, [path.join(SERVER_ROOT, 'src', 'index.js')], {
    cwd: SERVER_ROOT,
    env: { ...process.env, HOST: '0.0.0.0', ADMIN_PASSWORD: 'change-me', LOCAL_DEBUG: '' },
    encoding: 'utf8',
    timeout: 8000
  });
  assert.notEqual(child.status, 0, '公网模式默认口令下服务应拒绝启动并退出非零状态');
  assert.match(child.stderr, /拒绝以公网模式启动|ADMIN_PASSWORD/);
});

test('P0-2 后台鉴权：公网强口令模式下，未带口令访问后台与 Gemini Key 保存接口均返回 401', async () => {
  await withServer(
    { host: '0.0.0.0', localDebug: false, adminPassword: 'MyStrongAdmin!Password', sitePassword: '' },
    async (port) => {
      const health = await rawRequest(port, 'GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json.adminProtected, true);

      // 无口令访问后台列表 -> 401
      const unauthList = await rawRequest(port, 'GET', '/api/admin/poses');
      assert.equal(unauthList.status, 401);

      // 无口令写入 Gemini API Key -> 401（杜绝免密可写 Key 路径）
      const unauthGemini = await rawRequest(port, 'POST', '/api/admin/gemini-config', {
        body: { apiKey: 'should-not-write' }
      });
      assert.equal(unauthGemini.status, 401);

      // 错误口令 -> 401
      const wrongPwd = await rawRequest(port, 'GET', '/api/admin/poses', {
        headers: { 'x-admin-password': 'wrong-password' }
      });
      assert.equal(wrongPwd.status, 401);

      // 正确口令 -> 200
      const okList = await rawRequest(port, 'GET', '/api/admin/poses', {
        headers: { 'x-admin-password': 'MyStrongAdmin!Password' }
      });
      assert.equal(okList.status, 200);
      assert.ok(Array.isArray(okList.json.items));
    }
  );
});

test('P0-2 全站口令（SITE_PASSWORD）：健康检查放行、未登录拦截到口令页、登录拿 Cookie 后正常使用', async () => {
  await withServer(
    { host: '127.0.0.1', localDebug: false, adminPassword: 'change-me', sitePassword: 'SiteSecret#2026' },
    async (port) => {
      // 1. 健康检查不受 SITE_PASSWORD 拦截
      const health = await rawRequest(port, 'GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json.ok, true);
      assert.equal(health.json.siteProtected, true);

      // 2. 未登录访问首页 -> 302 跳转到 /login
      const homeUnauth = await rawRequest(port, 'GET', '/');
      assert.equal(homeUnauth.status, 302);
      assert.equal(homeUnauth.headers.location, '/login');

      // 3. /login 渲染口令输入页
      const loginPage = await rawRequest(port, 'GET', '/login');
      assert.equal(loginPage.status, 200);
      assert.match(loginPage.text, /访问口令/);

      // 4. 未登录访问业务 API -> 401 且带 loginRequired
      const apiUnauth = await rawRequest(port, 'GET', '/api/poses');
      assert.equal(apiUnauth.status, 401);
      assert.equal(apiUnauth.json.loginRequired, true);

      // 5. 错口令登录 -> 401
      const badLogin = await rawRequest(port, 'POST', '/api/auth/login', {
        body: { password: 'wrong' },
        headers: { Accept: 'application/json' }
      });
      assert.equal(badLogin.status, 401);

      // 6. 正确口令登录 -> 200 + 下发 HttpOnly Cookie
      const okLogin = await rawRequest(port, 'POST', '/api/auth/login', {
        body: { password: 'SiteSecret#2026' },
        headers: { Accept: 'application/json' }
      });
      assert.equal(okLogin.status, 200);
      const setCookie = Array.isArray(okLogin.headers['set-cookie'])
        ? okLogin.headers['set-cookie'][0]
        : okLogin.headers['set-cookie'];
      assert.ok(setCookie && setCookie.includes('pose_studio_site_session=') && setCookie.includes('HttpOnly'));
      const cookiePair = setCookie.split(';')[0];

      // 7. 携带 Cookie 后首页与 API 均正常访问
      const apiAuthed = await rawRequest(port, 'GET', '/api/poses', { headers: { Cookie: cookiePair } });
      assert.equal(apiAuthed.status, 200);
      assert.ok(Array.isArray(apiAuthed.json.items));

      const homeAuthed = await rawRequest(port, 'GET', '/', { headers: { Cookie: cookiePair } });
      assert.notEqual(homeAuthed.status, 302);

      // 8. 请求头 x-site-password 也可用于脚本推送鉴权
      const headerAuthed = await rawRequest(port, 'GET', '/api/poses', {
        headers: { 'x-site-password': 'SiteSecret#2026' }
      });
      assert.equal(headerAuthed.status, 200);

      // 9. 退出登录清除 Cookie
      const logoutRes = await rawRequest(port, 'POST', '/api/auth/logout', { headers: { Cookie: cookiePair } });
      assert.equal(logoutRes.status, 200);
    }
  );
});
