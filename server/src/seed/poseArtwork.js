/**
 * 为种子动作生成具有杂志感、错落画幅比例（3:4 / 4:5 / 2:3）与清晰道具姿态构图的高清插画 SVG，
 * 再经 sharp 压制为真实 480px / 1440px 双档 WebP 文件，使瀑布流呈现真实错落视觉效果。
 */

const THEMES = {
  bamboo: { bg1: '#DCE7DC', bg2: '#7EA185', accent: '#2E4A36', sun: '#F4F7EE', skin: '#F6DFD2', dress: '#F7F8F4' },
  redwall: { bg1: '#E59A8E', bg2: '#9E3329', accent: '#42120E', sun: '#FCE5C8', skin: '#F7E1D4', dress: '#262322' },
  alley: { bg1: '#E5E7EB', bg2: '#9CA3AF', accent: '#C84B31', sun: '#FFFFFF', skin: '#F6DFD2', dress: '#ECE6DC' },
  water: { bg1: '#D7E6EC', bg2: '#7C9FB0', accent: '#365363', sun: '#F8FAFC', skin: '#F5DDD0', dress: '#E6EEF2' },
  flower: { bg1: '#FCE4EC', bg2: '#E899B5', accent: '#8C3B5A', sun: '#FFF9FB', skin: '#F8E2D6', dress: '#FFFDF9' },
  window: { bg1: '#F4E6D4', bg2: '#B9926B', accent: '#4A3525', sun: '#FFF7E8', skin: '#F6DDD0', dress: '#EDE0D1' },
  reed: { bg1: '#F9E0B7', bg2: '#C78A44', accent: '#4E3117', sun: '#FFF3D1', skin: '#F4D8C8', dress: '#D8C2A6' },
  neon: { bg1: '#2A1F3D', bg2: '#9E2A47', accent: '#FF5E7E', sun: '#39D2C0', skin: '#F2D2C4', dress: '#C82333' },
  snow: { bg1: '#EEF3F8', bg2: '#B7C9DC', accent: '#2B3A4A', sun: '#FFFFFF', skin: '#F7E3D8', dress: '#2F3640' },
  meadow: { bg1: '#DCEBF7', bg2: '#89B89E', accent: '#5A4FCF', sun: '#FFFDF2', skin: '#F8E6DC', dress: '#FAF8F5' },
  garden: { bg1: '#EAE4F8', bg2: '#A390D4', accent: '#4B3B78', sun: '#FFFDF9', skin: '#F8E6DC', dress: '#F3EFFC' },
  beach: { bg1: '#D4EEF7', bg2: '#6FB6D6', accent: '#235978', sun: '#FFFBE8', skin: '#F6DDD0', dress: '#FFFFFF' },
  steps: { bg1: '#EFECE6', bg2: '#BEB5A7', accent: '#4A433B', sun: '#FAF8F5', skin: '#F6DFD2', dress: '#F2A7B5' }
};

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function sceneDecor(themeKey, w, h, t) {
  if (themeKey === 'bamboo') {
    return `
      <g opacity="0.32" stroke="${t.accent}" stroke-width="14" stroke-linecap="round">
        <line x1="${w * 0.14}" y1="0" x2="${w * 0.17}" y2="${h}"/>
        <line x1="${w * 0.26}" y1="0" x2="${w * 0.24}" y2="${h}"/>
        <line x1="${w * 0.82}" y1="0" x2="${w * 0.79}" y2="${h}"/>
        <line x1="${w * 0.91}" y1="0" x2="${w * 0.89}" y2="${h}"/>
      </g>`;
  }
  if (themeKey === 'window') {
    return `
      <polygon points="0,${h * 0.12} ${w * 0.72},${h * 0.28} ${w * 0.72},${h * 0.92} 0,${h * 0.78}" fill="${t.sun}" opacity="0.38"/>
      <rect x="${w * 0.08}" y="${h * 0.1}" width="${w * 0.34}" height="${h * 0.52}" fill="none" stroke="${t.accent}" stroke-width="8" opacity="0.28"/>`;
  }
  if (themeKey === 'neon') {
    return `
      <circle cx="${w * 0.2}" cy="${h * 0.24}" r="95" fill="#FF2E63" opacity="0.35"/>
      <circle cx="${w * 0.82}" cy="${h * 0.3}" r="110" fill="#08D9D6" opacity="0.28"/>
      <circle cx="${w * 0.75}" cy="${h * 0.72}" r="75" fill="#FF9A3C" opacity="0.3"/>`;
  }
  if (themeKey === 'flower') {
    return `
      <g fill="${t.sun}" opacity="0.55">
        <circle cx="${w * 0.18}" cy="${h * 0.22}" r="28"/><circle cx="${w * 0.84}" cy="${h * 0.18}" r="36"/>
        <circle cx="${w * 0.14}" cy="${h * 0.78}" r="48"/><circle cx="${w * 0.86}" cy="${h * 0.76}" r="54"/>
      </g>`;
  }
  if (themeKey === 'steps') {
    return `
      <g fill="${t.accent}" opacity="0.14">
        <rect x="0" y="${h * 0.62}" width="${w}" height="${h * 0.1}"/>
        <rect x="0" y="${h * 0.74}" width="${w}" height="${h * 0.11}"/>
        <rect x="0" y="${h * 0.87}" width="${w}" height="${h * 0.13}"/>
      </g>`;
  }
  return `<circle cx="${w * 0.76}" cy="${h * 0.22}" r="${w * 0.2}" fill="${t.sun}" opacity="0.36"/>`;
}

function propGraphic(prop, cx, cy, t) {
  switch (prop) {
    case '剑':
      return `<g transform="translate(${cx},${cy}) rotate(-28)">
        <rect x="-5" y="-210" width="10" height="360" rx="4" fill="#E8EEF2" stroke="#475569" stroke-width="3"/>
        <rect x="-32" y="-50" width="64" height="12" rx="5" fill="#B45309"/>
        <rect x="-7" y="-110" width="14" height="60" rx="4" fill="#78350F"/>
      </g>`;
    case '伞':
      return `<g transform="translate(${cx},${cy - 150})">
        <path d="M-210,10 Q0,-155 210,10 Z" fill="#D94E41" fill-opacity="0.9" stroke="#7F1D1D" stroke-width="5"/>
        <line x1="0" y1="-68" x2="12" y2="230" stroke="#5C3A21" stroke-width="8" stroke-linecap="round"/>
      </g>`;
    case '花':
      return `<g transform="translate(${cx - 55},${cy - 20})">
        <line x1="0" y1="90" x2="26" y2="5" stroke="#3F6212" stroke-width="7"/>
        <circle cx="24" cy="-4" r="24" fill="#F472B6"/><circle cx="52" cy="8" r="20" fill="#FB7185"/>
        <circle cx="4" cy="14" r="19" fill="#FBBF24"/><circle cx="32" cy="22" r="18" fill="#F9A8D4"/>
      </g>`;
    case '扇子':
      return `<g transform="translate(${cx - 42},${cy - 45})">
        <circle cx="0" cy="0" r="64" fill="#FFFBEB" stroke="#92400E" stroke-width="5"/>
        <circle cx="14" cy="-8" r="16" fill="#F43F5E" opacity="0.5"/>
        <line x1="0" y1="64" x2="0" y2="125" stroke="#78350F" stroke-width="7" stroke-linecap="round"/>
      </g>`;
    case '书':
      return `<g transform="translate(${cx - 60},${cy + 15}) rotate(-8)">
        <polygon points="-70,-28 0,-12 0,48 -70,32" fill="#FFFBEB" stroke="#78350F" stroke-width="4"/>
        <polygon points="70,-28 0,-12 0,48 70,32" fill="#FEF3C7" stroke="#78350F" stroke-width="4"/>
      </g>`;
    case '法杖':
      return `<g transform="translate(${cx + 88},${cy - 90}) rotate(8)">
        <line x1="0" y1="-190" x2="0" y2="330" stroke="#92400E" stroke-width="11" stroke-linecap="round"/>
        <path d="M-38,-190 C-38,-245 38,-245 38,-190 C22,-175 -22,-175 -38,-190 Z" fill="none" stroke="#F59E0B" stroke-width="8"/>
        <circle cx="0" cy="-205" r="16" fill="#EF4444"/>
      </g>`;
    case '灯笼':
      return `<g transform="translate(${cx - 95},${cy - 20})">
        <line x1="0" y1="-70" x2="55" y2="-45" stroke="#5C3A21" stroke-width="6"/>
        <ellipse cx="0" cy="12" rx="40" ry="52" fill="#FCA5A5" stroke="#B91C1C" stroke-width="4"/>
        <circle cx="0" cy="12" r="20" fill="#FEF08A" opacity="0.85"/>
      </g>`;
    default:
      return `<circle cx="${cx - 68}" cy="${cy - 10}" r="10" fill="${t.accent}" opacity="0.22"/>`;
  }
}

function figureSilhouette(posture, cx, cy, t, isAnime) {
  const hairColor = isAnime ? '#E5E7F0' : '#2B2523';
  if (posture === '坐') {
    return `
      <g>
        <ellipse cx="${cx}" cy="${cy - 135}" rx="56" ry="62" fill="${hairColor}"/>
        <circle cx="${cx + 6}" cy="${cy - 130}" r="44" fill="${t.skin}"/>
        <path d="M${cx - 58},${cy - 70} Q${cx},${cy - 85} ${cx + 62},${cy - 55} L${cx + 88},${cy + 115} Q${cx},${cy + 145} ${cx - 78},${cy + 115} Z" fill="${t.dress}"/>
        <path d="M${cx - 52},${cy + 95} Q${cx + 42},${cy + 55} ${cx + 92},${cy + 195} L${cx + 35},${cy + 210} Z" fill="${t.dress}" opacity="0.9"/>
      </g>`;
  }
  const tilt = posture === '动态抓拍' ? 'rotate(-7 ' + cx + ' ' + cy + ')' : '';
  return `
    <g transform="${tilt}">
      <path d="M${cx - 54},${cy - 185} C${cx - 88},${cy - 110} ${cx - 92},${cy - 20} ${cx - 65},${cy + 30} L${cx + 58},${cy + 20} C${cx + 72},${cy - 80} ${cx + 68},${cy - 165} ${cx - 54},${cy - 185} Z" fill="${hairColor}"/>
      <circle cx="${cx + 4}" cy="${cy - 148}" r="45" fill="${t.skin}"/>
      <rect x="${cx - 12}" y="${cy - 108}" width="24" height="28" rx="8" fill="${t.skin}"/>
      <path d="M${cx - 66},${cy - 82} Q${cx},${cy - 98} ${cx + 68},${cy - 80} L${cx + 118},${cy + 280} Q${cx},${cy + 315} ${cx - 114},${cy + 278} Z" fill="${t.dress}"/>
      <path d="M${cx - 64},${cy - 72} Q${cx - 112},${cy + 10} ${cx - 58},${cy + 68}" fill="none" stroke="${t.skin}" stroke-width="24" stroke-linecap="round"/>
      <path d="M${cx + 64},${cy - 72} Q${cx + 108},${cy + 8} ${cx + 52},${cy + 62}" fill="none" stroke="${t.skin}" stroke-width="24" stroke-linecap="round"/>
    </g>`;
}

export function renderSeedPoseSvg(pose) {
  const ratios = [
    [960, 1280], // 3:4
    [960, 1200], // 4:5
    [900, 1320]  // ~2:3 错落高度
  ];
  const idx = Number(String(pose.id).replace(/\D/g, '') || 1) % ratios.length;
  const [w, h] = ratios[idx];
  const themeKey = pose.theme || 'window';
  const t = THEMES[themeKey] || THEMES.window;
  const isDark = themeKey === 'neon';
  const textMain = isDark ? '#FFF5F7' : '#2B2420';
  const textSub = isDark ? '#FBCFE8' : '#57493F';
  const cx = Math.round(w * 0.5);
  const cy = Math.round(h * 0.52);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.85" y2="1">
      <stop offset="0%" stop-color="${t.bg1}"/>
      <stop offset="100%" stop-color="${t.bg2}"/>
    </linearGradient>
    <linearGradient id="fade" x1="0" y1="0.58" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#181311" stop-opacity="0.56"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  ${sceneDecor(themeKey, w, h, t)}
  <!-- 三分法取景参考细线 -->
  <g stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1.5">
    <line x1="${w / 3}" y1="40" x2="${w / 3}" y2="${h - 40}"/>
    <line x1="${(w * 2) / 3}" y1="40" x2="${(w * 2) / 3}" y2="${h - 40}"/>
    <line x1="40" y1="${h / 3}" x2="${w - 40}" y2="${h / 3}"/>
  </g>
  ${figureSilhouette(pose.posture_type, cx, cy, t, pose.dimension_type === '二次元')}
  ${propGraphic(pose.prop, cx, cy, t)}
  <rect width="${w}" height="${h}" fill="url(#fade)"/>
  <text x="${w - 56}" y="82" text-anchor="end" font-family="sans-serif" font-size="25" font-weight="600" fill="${textSub}" opacity="0.82">${esc(pose.id)} · ${esc(pose.focal_length)}</text>
  <text x="56" y="${h - 148}" font-family="Noto Serif SC, Songti SC, SimSun, serif" font-size="52" font-weight="700" fill="#FFFFFF">${esc(pose.name)}</text>
  <text x="56" y="${h - 96}" font-family="sans-serif" font-size="26" fill="#F5EFEA" opacity="0.88">${esc(pose.body_angle || pose.posture_type)} · ${esc(pose.eye_direction || '自然视线')}</text>
  <text x="${w + 999}" y="0">${esc(textMain)}</text>
</svg>`;
}
