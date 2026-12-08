const CACHE_SHELL = 'pose-studio-shell-v2';
const CACHE_MEDIA = 'pose-studio-media-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(['/', '/manifest.webmanifest', '/icon.svg'])).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_SHELL && k !== CACHE_MEDIA && k.startsWith('pose-studio-'))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// 借鉴可颂离线预热：前端进入「待拍清单」时发消息主动预缓存本场全部高清 large_path
self.addEventListener('message', (event) => {
  if (event.data?.type === 'PRECACHE_MEDIA' && Array.isArray(event.data.urls)) {
    const urls = event.data.urls.slice(0, 40);
    event.waitUntil(
      caches.open(CACHE_MEDIA).then(async (cache) => {
        for (const u of urls) {
          try {
            const hit = await cache.match(u);
            if (!hit) {
              const resp = await fetch(u);
              if (resp.ok && !resp.redirected) await cache.put(u, resp);
            }
          } catch {
            // 弱网单张失败不阻断其他图缓存
          }
        }
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // 本地 WebP 参考图：Cache-First，户外山里弱网/断网秒出已浏览缩略图与详情图
  if (url.pathname.startsWith('/media/')) {
    event.respondWith(
      caches.open(CACHE_MEDIA).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const resp = await fetch(request);
        if (resp.ok && !resp.redirected) cache.put(request, resp.clone());
        return resp;
      })
    );
    return;
  }

  // 字典、动作列表、智能收藏摘要与当前待拍清单：Network-First + 离线回退缓存
  if (
    url.pathname.startsWith('/api/dictionaries') ||
    url.pathname.startsWith('/api/poses') ||
    url.pathname.startsWith('/api/favorites/smart-summary') ||
    url.pathname.startsWith('/api/sessions/active')
  ) {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp.ok && !resp.redirected) {
            const copy = resp.clone();
            caches.open(CACHE_SHELL).then((c) => c.put(request, copy));
          }
          return resp;
        })
        .catch(() => caches.match(request))
    );
  }
});
