const CACHE_SHELL = 'pose-studio-shell-v1';
const CACHE_MEDIA = 'pose-studio-media-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(['/', '/manifest.webmanifest', '/icon.svg'])).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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

  // 字典、动作列表与当前待拍清单：Network-First + 离线回退缓存
  if (
    url.pathname.startsWith('/api/dictionaries') ||
    url.pathname.startsWith('/api/poses') ||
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
