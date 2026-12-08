import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { config } from './config.js';
import { getDb } from './db.js';
import { apiRouter } from './routes/api.js';
import { adminRouter } from './routes/admin.js';
import { startCloudSyncScheduler } from './services/schedulerService.js';
import {
  validateStartupSecurity,
  timingSafeEqualStr,
  isSiteRequestAuthenticated,
  setSiteSessionCookie,
  clearSiteSessionCookie,
  sanitizeNextPath,
  renderLoginPage
} from './security.js';

export function createApp({ configOverride } = {}) {
  getDb(); // 确保 SQLite 建表就绪
  const app = express();
  const appConfig = configOverride ? { ...config, ...configOverride } : config;
  app.locals.config = appConfig;

  // 适配 Caddy 等反向代理，正确识别 HTTPS (X-Forwarded-Proto)
  app.set('trust proxy', 1);

  // 原生 Brotli/Gzip 响应压缩中间件（借鉴可颂弱网省流：零外部依赖压缩 JSON/HTML/JS/CSS）
  app.use((req, res, next) => {
    const ae = String(req.headers['accept-encoding'] || '');
    const algo = ae.includes('br') ? 'br' : ae.includes('gzip') ? 'gzip' : '';
    if (!algo || req.path.startsWith('/media/')) return next();

    const origJson = res.json.bind(res);
    res.json = (body) => {
      const jsonStr = JSON.stringify(body);
      if (typeof jsonStr !== 'string' || jsonStr.length < 1024) return origJson(body);
      const buf = Buffer.from(jsonStr, 'utf8');
      const compressed =
        algo === 'br'
          ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
          : zlib.gzipSync(buf, { level: 6 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', algo);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      return res.send(compressed);
    };
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: false }));

  // —— P0-2：全站访问口令（SITE_PASSWORD）登录与会话接口 ——
  app.get('/login', (req, res) => {
    const cfg = req.app.locals.config || config;
    const nextPath = sanitizeNextPath(req.query.next);
    if (!cfg.sitePassword || isSiteRequestAuthenticated(req, cfg.sitePassword)) {
      return res.redirect(302, nextPath);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(renderLoginPage({ next: nextPath }));
  });

  app.get('/api/auth/status', (req, res) => {
    const cfg = req.app.locals.config || config;
    res.json({
      siteProtected: Boolean(cfg.sitePassword),
      authenticated: isSiteRequestAuthenticated(req, cfg.sitePassword)
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const cfg = req.app.locals.config || config;
    const nextPath = sanitizeNextPath(req.body?.next || req.query?.next);
    if (!cfg.sitePassword) {
      return res.json({ ok: true, next: nextPath });
    }
    const given = String(req.body?.password || '');
    if (!timingSafeEqualStr(given, cfg.sitePassword)) {
      const wantsJson = req.is('application/json') || String(req.headers.accept || '').includes('application/json');
      if (wantsJson) {
        return res.status(401).json({ error: '站点访问口令错误，请重试' });
      }
      return res.status(401).type('html').send(renderLoginPage({ error: '站点访问口令错误，请重试', next: nextPath }));
    }
    setSiteSessionCookie(req, res, cfg.sitePassword);
    const wantsJson = req.is('application/json') || String(req.headers.accept || '').includes('application/json');
    if (wantsJson) {
      return res.json({ ok: true, next: nextPath });
    }
    return res.redirect(302, nextPath);
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSiteSessionCookie(req, res);
    res.json({ ok: true });
  });

  // 全站访问门禁：设置 SITE_PASSWORD 后，除 /api/health、/login、/api/auth/* 外全部需先登录
  app.use((req, res, next) => {
    const cfg = req.app.locals.config || config;
    if (!cfg.sitePassword) return next();
    if (
      req.path === '/api/health' ||
      req.path === '/login' ||
      req.path.startsWith('/api/auth/')
    ) {
      return next();
    }
    if (isSiteRequestAuthenticated(req, cfg.sitePassword)) return next();

    if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) {
      return res.status(401).json({ error: '请先输入站点访问口令（SITE_PASSWORD）', loginRequired: true });
    }
    const nextPath = sanitizeNextPath(req.originalUrl || '/');
    const qs = nextPath && nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
    return res.redirect(302, `/login${qs}`);
  });

  // 静态图片服务（双档 WebP 强缓存，弱网二次打开秒读本地缓存）
  app.use(
    '/media',
    express.static(config.mediaDir, {
      maxAge: '30d',
      immutable: true
    })
  );

  app.use('/api', apiRouter);
  app.use('/api/admin', adminRouter);

  // 生产环境托管前端静态构建产物（PWA 单端口一体化部署，适配 99元 ECS 公网IP:3000 直连与 Caddy 反代）
  if (fs.existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { maxAge: '1h' }));
    app.get(/^(?!\/api|\/media).*/, (_req, res) => {
      res.sendFile(path.join(config.webDist, 'index.html'));
    });
  }

  // 统一错误处理
  app.use((err, _req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(err.status || 500).json({ error: err.message || '服务器内部错误' });
  });

  return app;
}

if (import.meta.url === `file://${(process.argv[1] || '').replace(/\\/g, '/')}` || process.argv[1]?.endsWith('index.js')) {
  const sec = validateStartupSecurity(config);
  if (!sec.ok) {
    console.error(sec.message);
    process.exit(1);
  }
  const app = createApp();
  startCloudSyncScheduler();
  app.listen(config.port, config.host, () => {
    console.log(`✨ 人像拍照动作大全服务已启动 -> http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`);
  });
}
