import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { getDb } from './db.js';
import { apiRouter } from './routes/api.js';
import { adminRouter } from './routes/admin.js';
import { startCloudSyncScheduler } from './services/schedulerService.js';

export function createApp() {
  getDb(); // 确保 SQLite 建表就绪
  const app = express();

  app.use(express.json({ limit: '10mb' }));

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

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('index.js')) {
  const app = createApp();
  startCloudSyncScheduler();
  app.listen(config.port, config.host, () => {
    console.log(`✨ 人像拍照动作大全服务已启动 -> http://127.0.0.1:${config.port}`);
  });
}
