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
export async function dHash(input) {
  const { data } = await sharp(input)
    .rotate()
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
    }
  }
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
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

  return {
    thumb_path: `/media/${sub}/${id}_t.webp`,
    large_path: `/media/${sub}/${id}_l.webp`,
    width: largeBuf.info.width || meta.width,
    height: largeBuf.info.height || meta.height,
    phash: await dHash(input),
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
