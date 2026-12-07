const ADMIN_PWD_KEY = 'pose_studio_admin_pwd';
const OFFLINE_SESSION_KEY = 'pose_studio_offline_session';

export function getAdminPassword() {
  return localStorage.getItem(ADMIN_PWD_KEY) || '';
}

export function setAdminPassword(pwd) {
  localStorage.setItem(ADMIN_PWD_KEY, pwd || '');
}

export async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const adminPwd = getAdminPassword();
  if (adminPwd) headers['x-admin-password'] = adminPwd;
  if (options.body && !(options.body instanceof FormData) && typeof options.body === 'object') {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const resp = await fetch(path, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401 && data.loginRequired && typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    const err = new Error(data.error || `请求失败 (${resp.status})`);
    err.status = resp.status;
    throw err;
  }
  return data;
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

export function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}
