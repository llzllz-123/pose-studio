const ADMIN_PWD_KEY = 'pose_studio_admin_pwd';
const OFFLINE_SESSION_KEY = 'pose_studio_offline_session';
const CATALOG_SNAPSHOT_KEY = 'pose_studio_catalog_snapshot_v1';
const SMART_FAV_HISTORY_KEY = 'pose_studio_smart_fav_history_v1';
const CONTRIBUTOR_PROFILE_KEY = 'pose_studio_contributor_profile_v1';

// 借鉴可颂 KMP 统一请求层：DefaultInFlightRegistry（在途去重）+ DefaultMemoryRawCacheStore（TTL 内存缓存）
const inFlightMap = new Map();
const memoryCache = new Map();
const preloadedImages = new Set();
const touchPrefetchStamp = new Map();
const TOUCH_PREFETCH_COOLDOWN_MS = 2500;

export function getAdminPassword() {
  return localStorage.getItem(ADMIN_PWD_KEY) || '';
}

export function setAdminPassword(pwd) {
  localStorage.setItem(ADMIN_PWD_KEY, pwd || '');
}

function getCachedValue(key) {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedValue(key, data, ttlMs) {
  if (!ttlMs || ttlMs <= 0) return;
  if (memoryCache.size > 180) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export function invalidateCache(prefixes = []) {
  if (!prefixes.length) {
    memoryCache.clear();
    return;
  }
  for (const key of [...memoryCache.keys()]) {
    if (prefixes.some((p) => key.startsWith(p))) {
      memoryCache.delete(key);
    }
  }
}

function defaultTtlForPath(path) {
  if (path.startsWith('/api/dictionaries')) return 60000;
  if (path.startsWith('/api/wiki/leaderboard')) return 15000;
  if (path.startsWith('/api/favorites/smart-summary')) return 20000;
  if (path.startsWith('/api/poses/')) return 30000;
  if (path.startsWith('/api/poses')) return 15000;
  if (path.startsWith('/api/prop-presets')) return 30000;
  return 0;
}

function invalidateForMutation(path) {
  if (path.includes('/favorites')) {
    invalidateCache(['/api/poses', '/api/favorites/']);
  } else if (path.includes('/poses/')) {
    const posePrefix = path.split('/').slice(0, 4).join('/');
    invalidateCache([posePrefix, '/api/poses?', '/api/poses', '/api/wiki/', '/api/health']);
  } else if (path.includes('/sessions')) {
    invalidateCache(['/api/sessions']);
  } else if (path.includes('/prop-presets')) {
    invalidateCache(['/api/prop-presets']);
  } else if (path.includes('/inbox') || path.includes('/admin')) {
    invalidateCache(['/api/poses', '/api/dictionaries', '/api/health', '/api/inbox', '/api/favorites', '/api/wiki/']);
  } else if (path.includes('/feedback')) {
    invalidateCache(['/api/poses', '/api/feedback']);
  }
}

export async function api(path, options = {}) {
  const { ttlMs, bypassCache = false, ...fetchOpts } = options;
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const effectiveTtl = isGet ? (ttlMs ?? defaultTtlForPath(path)) : 0;

  if (isGet && !bypassCache) {
    const cached = getCachedValue(path);
    if (cached !== null) return cached;
    if (inFlightMap.has(path)) return inFlightMap.get(path);
  }

  const headers = { ...(fetchOpts.headers || {}) };
  const adminPwd = getAdminPassword();
  if (adminPwd) headers['x-admin-password'] = adminPwd;
  let body = fetchOpts.body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  const promise = fetch(path, { ...fetchOpts, method, body, headers })
    .then(async (resp) => {
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (resp.status === 401 && data.loginRequired && typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        }
        const err = new Error(data.error || `请求失败 (${resp.status})`);
        err.status = resp.status;
        throw err;
      }
      if (isGet && effectiveTtl > 0) setCachedValue(path, data, effectiveTtl);
      if (!isGet) invalidateForMutation(path);
      return data;
    })
    .finally(() => {
      if (isGet) inFlightMap.delete(path);
    });

  if (isGet) inFlightMap.set(path, promise);
  return promise;
}

/** 借鉴可颂 TabTouchPreloadValidDuration：带冷却窗口的静默预请求，失败不影响交互 */
export function prefetchApi(path, { ttlMs } = {}) {
  const now = Date.now();
  const last = touchPrefetchStamp.get(path) || 0;
  if (now - last < TOUCH_PREFETCH_COOLDOWN_MS) return;
  if (getCachedValue(path) !== null || inFlightMap.has(path)) return;
  touchPrefetchStamp.set(path, now);
  api(path, { ttlMs }).catch(() => {});
}

/** 预解码高清大图，点击瞬间零闪烁出图 */
export function preloadImageUrl(url) {
  if (!url || typeof Image === 'undefined' || preloadedImages.has(url)) return;
  if (preloadedImages.size > 120) {
    const first = preloadedImages.values().next().value;
    if (first) preloadedImages.delete(first);
  }
  preloadedImages.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}

/** 卡片手指按下 / 悬停时同时预请求详情 JSON 与高清大图 */
export function prefetchPoseDetail(pose) {
  if (!pose?.id) return;
  prefetchApi(`/api/poses/${pose.id}`, { ttlMs: 30000 });
  const large = pose.cover?.large || pose.images?.[0]?.large_path;
  if (large) preloadImageUrl(large);
}

/** 通知 Service Worker 后台静默缓存当前待拍清单的全部高清大图，确保进山断网可精看构图 */
export function precacheMediaUrlsInSW(urls = []) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return;
  const clean = [...new Set(urls.filter((u) => typeof u === 'string' && u.startsWith('/media/')))];
  if (!clean.length) return;
  try {
    navigator.serviceWorker.controller.postMessage({ type: 'PRECACHE_MEDIA', urls: clean });
  } catch {
    // ignore
  }
}

/**
 * 借鉴可颂 SPCreateMapImageLocationExp：
 * 纯原生 DataView 轻量解析 JPEG EXIF（焦距 / 光圈 / 机型 / GPS 经纬度），零外部依赖。
 */
export async function extractQuickExif(file) {
  const empty = { hasExif: false, make: '', model: '', focalLength: '', fNumber: '', gps: null };
  if (!file || typeof file.slice !== 'function') return empty;
  try {
    const buf = await file.slice(0, 131072).arrayBuffer();
    const view = new DataView(buf);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) return empty;

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const len = view.getUint16(offset, false);
        if (offset + 8 > view.byteLength) break;
        const hdr = String.fromCharCode(
          view.getUint8(offset + 2),
          view.getUint8(offset + 3),
          view.getUint8(offset + 4),
          view.getUint8(offset + 5)
        );
        if (hdr !== 'Exif') {
          offset += len;
          continue;
        }
        const tiffStart = offset + 8;
        const little = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, little);

        const readStr = (valOff, count) => {
          const start = tiffStart + valOff;
          if (start < 0 || start + count > view.byteLength) return '';
          let s = '';
          for (let i = 0; i < count; i++) {
            const c = view.getUint8(start + i);
            if (c === 0) break;
            s += String.fromCharCode(c);
          }
          return s.trim();
        };

        const readRational = (valOff) => {
          const start = tiffStart + valOff;
          if (start < 0 || start + 8 > view.byteLength) return null;
          const num = view.getUint32(start, little);
          const den = view.getUint32(start + 4, little);
          return den ? num / den : null;
        };

        const parseIfd = (ifdRel) => {
          const map = new Map();
          const base = tiffStart + ifdRel;
          if (base < 0 || base + 2 > view.byteLength) return map;
          const entries = view.getUint16(base, little);
          for (let i = 0; i < entries; i++) {
            const pos = base + 2 + i * 12;
            if (pos + 12 > view.byteLength) break;
            const tag = view.getUint16(pos, little);
            const type = view.getUint16(pos + 2, little);
            const count = view.getUint32(pos + 4, little);
            const valOffset = view.getUint32(pos + 8, little);
            map.set(tag, { type, count, valOffset, rawPos: pos + 8 });
          }
          return map;
        };

        const ifd0 = parseIfd(firstIfdOffset);
        const res = { ...empty };
        if (ifd0.has(0x010f)) {
          const e = ifd0.get(0x010f);
          res.make = e.count <= 4 ? readStr(e.rawPos - tiffStart, e.count) : readStr(e.valOffset, e.count);
        }
        if (ifd0.has(0x0110)) {
          const e = ifd0.get(0x0110);
          res.model = e.count <= 4 ? readStr(e.rawPos - tiffStart, e.count) : readStr(e.valOffset, e.count);
        }

        if (ifd0.has(0x8769)) {
          const exifIfd = parseIfd(ifd0.get(0x8769).valOffset);
          if (exifIfd.has(0x920a)) {
            const fl = readRational(exifIfd.get(0x920a).valOffset);
            if (fl) res.focalLength = `${Math.round(fl)}mm`;
          }
          if (exifIfd.has(0x829d)) {
            const fn = readRational(exifIfd.get(0x829d).valOffset);
            if (fn) res.fNumber = `f/${fn.toFixed(1).replace(/\.0$/, '')}`;
          }
        }

        if (ifd0.has(0x8825)) {
          const gpsIfd = parseIfd(ifd0.get(0x8825).valOffset);
          const readDms = (entry) => {
            if (!entry) return null;
            const d = readRational(entry.valOffset);
            const m = readRational(entry.valOffset + 8);
            const s = readRational(entry.valOffset + 16);
            if (d === null || m === null || s === null) return null;
            return d + m / 60 + s / 3600;
          };
          const lat = readDms(gpsIfd.get(0x0002));
          const lng = readDms(gpsIfd.get(0x0004));
          if (lat !== null && lng !== null) {
            const latRef = gpsIfd.has(0x0001) ? String.fromCharCode(view.getUint8(gpsIfd.get(0x0001).rawPos)) : 'N';
            const lngRef = gpsIfd.has(0x0003) ? String.fromCharCode(view.getUint8(gpsIfd.get(0x0003).rawPos)) : 'E';
            res.gps = {
              lat: Number(((latRef === 'S' ? -1 : 1) * lat).toFixed(5)),
              lng: Number(((lngRef === 'W' ? -1 : 1) * lng).toFixed(5))
            };
          }
        }

        res.hasExif = Boolean(res.model || res.focalLength || res.fNumber || res.gps);
        return res;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const size = view.getUint16(offset, false);
        offset += size;
      }
    }
  } catch {
    // 非 JPEG 或无 EXIF，静默忽略
  }
  return empty;
}

/**
 * 手机现场拍环境照后，前端 Canvas 先压到长边 <= 1280px (JPEG 0.82)，
 * 把几 MB 的手机原图压到 ~180KB 再上传，户外 4G 弱网也能 1 秒传完！
 */
export async function compressImageFile(file, maxEdge = 1280, quality = 0.82) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxEdge || height > maxEdge) {
        if (width >= height) {
          height = Math.round((height * maxEdge) / width);
          width = maxEdge;
        } else {
          width = Math.round((width * maxEdge) / height);
          height = maxEdge;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          resolve(blob ? new File([blob], 'scene.jpg', { type: 'image/jpeg' }) : file);
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export function saveOfflineSessionMirror(session) {
  try {
    if (session) localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota
  }
}

export function loadOfflineSessionMirror() {
  try {
    const raw = localStorage.getItem(OFFLINE_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** 借鉴可颂 SicilyBitmapCacheManager：持久化首屏热门动作前 24 条快照，冷启动首帧零等待 */
export function saveCatalogSnapshot(items, total) {
  try {
    if (!Array.isArray(items) || !items.length) return;
    localStorage.setItem(
      CATALOG_SNAPSHOT_KEY,
      JSON.stringify({ items: items.slice(0, 24), total: Number(total || items.length), savedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function loadCatalogSnapshot() {
  try {
    const raw = localStorage.getItem(CATALOG_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 借鉴可颂 SmartCollectionSearchHistoryStore：收藏内搜索历史本地持久化 */
export function loadSmartFavHistory() {
  try {
    const raw = localStorage.getItem(SMART_FAV_HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function pushSmartFavHistory(keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return loadSmartFavHistory();
  const next = [kw, ...loadSmartFavHistory().filter((x) => x !== kw)].slice(0, 8);
  try {
    localStorage.setItem(SMART_FAV_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearSmartFavHistory() {
  try {
    localStorage.removeItem(SMART_FAV_HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}

export function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

/** 轻量多用户共建者身份本地持久化（免繁琐注册，外拍现场直接署名共建） */
export function getContributorProfile() {
  try {
    const raw = localStorage.getItem(CONTRIBUTOR_PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        nickname: String(parsed?.nickname || '').trim(),
        role_tag: String(parsed?.role_tag || '摄影师')
      };
    }
  } catch {
    // ignore
  }
  return { nickname: '', role_tag: '摄影师' };
}

export function saveContributorProfile(profile) {
  const next = {
    nickname: String(profile?.nickname || '').trim().slice(0, 20),
    role_tag: String(profile?.role_tag || '摄影师')
  };
  try {
    localStorage.setItem(CONTRIBUTOR_PROFILE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
