import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { config } from '../config.js';

/** 两档 WebP：瀑布流缩略图 480px 宽 / 详情高清图 长边 1440px */
export const IMAGE_SPEC = {
  thumbWidth: 480,
  thumbQuality: 72,
  largeLongEdge: 1440,
  largeQuality: 80
};

function ensureDir(sub) {
  const dir = path.join(config.mediaDir, sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 感知哈希（dHash 64 位），用于联网采集与导入去重 */
function bitsFrom9x8(data) {
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
    }
  }
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}

export async function dHash(input) {
  const { data } = await sharp(input, { failOn: 'none' })
    .rotate()
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return bitsFrom9x8(data);
}

/** 同时计算原图与水平翻转图的 dHash（防镜像搬运图重复入库） */
export async function dHashPair(input) {
  const base = sharp(input, { failOn: 'none' }).rotate().grayscale();
  const [normal, flipped] = await Promise.all([
    base.clone().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true }),
    base.clone().flop().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  ]);
  return {
    phash: bitsFrom9x8(normal.data),
    phash_flip: bitsFrom9x8(flipped.data)
  };
}

/**
 * 本地零成本质量初筛：分辨率下限 + 极端宽高比 + 拉普拉斯方差模糊检测。
 * 返回 { ok, reason, width, height, aspectRatio, sharpness }
 */
export async function inspectImageQuality(input, cfg = {}) {
  const minWidth = Number(cfg.minWidth ?? 360);
  const minHeight = Number(cfg.minHeight ?? 360);
  const maxAspectRatio = Number(cfg.maxAspectRatio ?? 3.5);
  const minSharpness = Number(cfg.minSharpness ?? 18);

  const base = sharp(input, { failOn: 'none' }).rotate();
  const meta = await base.metadata();
  const width = Number(meta.width || 0);
  const height = Number(meta.height || 0);
  if (!width || !height) {
    return { ok: false, reason: '无法解析图片尺寸', width, height, aspectRatio: 0, sharpness: 0 };
  }
  if (width < minWidth || height < minHeight) {
    return {
      ok: false,
      reason: `分辨率过低（${width}×${height}，下限 ${minWidth}×${minHeight}）`,
      width,
      height,
      aspectRatio: Math.round((Math.max(width / height, height / width)) * 100) / 100,
      sharpness: 0
    };
  }
  const aspectRatio = Math.round(Math.max(width / height, height / width) * 100) / 100;
  if (aspectRatio > maxAspectRatio) {
    return {
      ok: false,
      reason: `宽高比异常（${aspectRatio}:1，疑似长截图或拼接图）`,
      width,
      height,
      aspectRatio,
      sharpness: 0
    };
  }

  // 拉普拉斯方差近似评估清晰度（缩放到长边 256 灰度图计算，毫秒级）
  const { data, info } = await base
    .clone()
    .grayscale()
    .resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap =
        4 * data[idx] -
        data[idx - 1] -
        data[idx + 1] -
        data[idx - w] -
        data[idx + w];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? Math.max(0, sumSq / count - mean * mean) : 0;
  const sharpness = Math.round(variance * 10) / 10;

  if (sharpness < minSharpness) {
    return {
      ok: false,
      reason: `画面明显模糊（清晰度 ${sharpness} < ${minSharpness}）`,
      width,
      height,
      aspectRatio,
      sharpness
    };
  }

  return { ok: true, reason: '', width, height, aspectRatio, sharpness };
}

/** 供 Gemini 视觉质检/打标使用的轻量内存缩略图（不落盘） */
export async function makeAiThumbnail(input, maxEdge = 768) {
  return sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}

export function hamming(a, b) {
  if (!a || !b || a.length !== b.length) return 64;
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/**
 * 处理上传/采集图片：自动旋正 → 生成双档 WebP → 计算 dHash。
 * @returns {{thumb_path, large_path, width, height, phash, bytes}}
 */
export async function processImage(input, { sub = 'poses', prefix = 'img' } = {}) {
  const dir = ensureDir(sub);
  const id = `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const base = sharp(input, { failOn: 'none' }).rotate();
  const meta = await base.metadata();

  const largeBuf = await base
    .clone()
    .resize({ width: IMAGE_SPEC.largeLongEdge, height: IMAGE_SPEC.largeLongEdge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: IMAGE_SPEC.largeQuality })
    .toBuffer({ resolveWithObject: true });

  const thumbBuf = await base
    .clone()
    .resize({ width: IMAGE_SPEC.thumbWidth, withoutEnlargement: true })
    .webp({ quality: IMAGE_SPEC.thumbQuality })
    .toBuffer({ resolveWithObject: true });

  fs.writeFileSync(path.join(dir, `${id}_l.webp`), largeBuf.data);
  fs.writeFileSync(path.join(dir, `${id}_t.webp`), thumbBuf.data);

  const hashes = await dHashPair(input);
  return {
    thumb_path: `/media/${sub}/${id}_t.webp`,
    large_path: `/media/${sub}/${id}_l.webp`,
    width: largeBuf.info.width || meta.width,
    height: largeBuf.info.height || meta.height,
    phash: hashes.phash,
    phash_flip: hashes.phash_flip,
    bytes: largeBuf.data.length + thumbBuf.data.length
  };
}

/** 场景照：只保留一档 1280px JPEG，用于识别与历史记录 */
export async function saveSceneImage(input) {
  const dir = ensureDir('scenes');
  const id = `scene_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const buf = await sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  fs.writeFileSync(path.join(dir, `${id}.jpg`), buf);
  return { path: `/media/scenes/${id}.jpg`, buffer: buf, mime: 'image/jpeg' };
}

export function removeMedia(webPath) {
  if (!webPath || !webPath.startsWith('/media/')) return;
  const abs = path.join(config.mediaDir, webPath.slice('/media/'.length));
  if (abs.startsWith(config.mediaDir)) fs.rmSync(abs, { force: true });
}

export function mediaAbsPath(webPath) {
  return path.join(config.mediaDir, webPath.slice('/media/'.length));
}

const PALETTES = {
  空手: ['#F6D7C9', '#E9A68F'],
  剑: ['#CFE0D3', '#7FA88C'],
  伞: ['#F3D2CE', '#D9776B'],
  花: ['#F8DDE6', '#E79AB4'],
  扇子: ['#EFE1C6', '#C9A56A'],
  书: ['#DCE3EE', '#8EA2C2'],
  法杖: ['#E3DDF3', '#9D8FD1']
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 无真实参考图时生成「示意占位图」（标记 is_placeholder=1，后台可一键替换为真实照片）。
 */
export function placeholderSvg({ name, prop, channel, posture, directive }) {
  const [c1, c2] = PALETTES[prop] || ['#EEE7DE', '#C8B8A6'];
  const lines = [];
  const text = directive || '';
  for (let i = 0; i < text.length && lines.length < 3; i += 14) lines.push(text.slice(i, i + 14));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1280" viewBox="0 0 960 1280">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="960" height="1280" fill="url(#g)"/>
  <circle cx="480" cy="430" r="92" fill="#ffffff" fill-opacity="0.55"/>
  <path d="M480 530 C380 540 340 640 350 820 L360 1010 L430 1010 L450 860 L510 860 L530 1010 L600 1010 L610 820 C620 640 580 540 480 530 Z" fill="#ffffff" fill-opacity="0.45"/>
  <text x="480" y="1110" text-anchor="middle" font-family="Noto Serif SC, Songti SC, SimSun, serif" font-size="64" font-weight="700" fill="#3B2F2A">${esc(name)}</text>
  <text x="480" y="1170" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#5B4A42">${esc(prop)} · ${esc(posture)} · ${esc(channel)}</text>
  ${lines.map((l, i) => `<text x="480" y="${150 + i * 46}" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#3B2F2A" fill-opacity="0.8">${esc(l)}</text>`).join('')}
  <rect x="300" y="1205" width="360" height="44" rx="22" fill="#ffffff" fill-opacity="0.7"/>
  <text x="480" y="1236" text-anchor="middle" font-family="sans-serif" font-size="24" fill="#8A6F64">示意图 · 待替换真实参考图</text>
</svg>`;
}
