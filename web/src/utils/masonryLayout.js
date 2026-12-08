/**
 * 借鉴可颂 assets/offline/morphling_high/.../calc-height.js 的确定性算高思路：
 * 在渲染双/三/四列瀑布流之前，根据图片真实宽高比 (w/h) 与文本区估算高度做最短列优先贪心分配，
 * 既保持「从左到右」的自然阅读顺序，又彻底消除 CSS columns 异步加载时的跨栏跳动。
 */
export function estimatePoseCardHeight(pose, columnWidth = 220) {
  const cover = pose?.cover || {};
  const w = Number(cover.w || 0);
  const h = Number(cover.h || 0);
  const aspectRatio = w > 0 && h > 0 ? Math.min(2.1, Math.max(0.55, h / w)) : 4 / 3;
  const imgHeight = Math.round(columnWidth * aspectRatio);

  // 考虑系统/浏览器字体放大因子（与可颂 calc-height.js 一致）
  let fontScale = 1;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    fontScale = Math.min(1.25, Math.max(1, rootSize / 16));
  }

  // 标题 (1 行) + 出处标 + 口令 (最多 2 行) + 底部操作栏 + 卡片间距
  const directiveLen = String(pose?.model_directive || '').length;
  const directiveLines = directiveLen > 18 ? 2 : 1;
  const textHeight = Math.round((30 + 24 + directiveLines * 19 + 46 + 18) * fontScale);
  return imgHeight + textHeight + 12;
}

export function computeBalancedMasonryColumns(items = [], colCount = 2, columnWidth = 220) {
  const count = Math.max(1, Math.min(4, colCount));
  const columns = Array.from({ length: count }, () => []);
  const heights = new Array(count).fill(0);

  for (const item of items) {
    let shortestIdx = 0;
    for (let i = 1; i < count; i++) {
      if (heights[i] < heights[shortestIdx]) shortestIdx = i;
    }
    columns[shortestIdx].push(item);
    heights[shortestIdx] += estimatePoseCardHeight(item, columnWidth);
  }
  return columns;
}

/**
 * 借鉴可颂 SicilyCollectDropManager$installFlightAnimator：
 * 点击「收藏」或「+ 待拍」时，发射一枚轻盈的珊瑚红微粒沿二次贝塞尔曲线飞入目标入口，强化单手操作正反馈。
 */
export function spawnFlightParticle(originEvent, targetSelector, color = '#E8554D') {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;

  const targetEl = document.querySelector(targetSelector);
  if (!targetEl) return;

  const targetRect = targetEl.getBoundingClientRect();
  if (targetRect.width === 0 && targetRect.height === 0) return;

  let startX = window.innerWidth / 2;
  let startY = window.innerHeight / 2;
  if (originEvent?.currentTarget?.getBoundingClientRect) {
    const r = originEvent.currentTarget.getBoundingClientRect();
    startX = r.left + r.width / 2;
    startY = r.top + r.height / 2;
  } else if (typeof originEvent?.clientX === 'number') {
    startX = originEvent.clientX;
    startY = originEvent.clientY;
  }

  const endX = targetRect.left + targetRect.width / 2;
  const endY = targetRect.top + targetRect.height / 2;
  const ctrlX = (startX + endX) / 2;
  const ctrlY = Math.min(startY, endY) - 70;

  const dot = document.createElement('div');
  dot.style.cssText = `
    position: fixed;
    left: 0;
    top: 0;
    width: 12px;
    height: 12px;
    border-radius: 9999px;
    background: ${color};
    box-shadow: 0 2px 10px rgba(232, 85, 77, 0.45);
    pointer-events: none;
    z-index: 9999;
    will-change: transform, opacity;
  `;
  document.body.appendChild(dot);

  const duration = 420;
  const startTime = performance.now();

  function step(now) {
    const t = Math.min(1, (now - startTime) / duration);
    const ease = 1 - Math.pow(1 - t, 3);
    const inv = 1 - ease;
    const x = inv * inv * startX + 2 * inv * ease * ctrlX + ease * ease * endX;
    const y = inv * inv * startY + 2 * inv * ease * ctrlY + ease * ease * endY;
    const scale = 1 - ease * 0.45;
    dot.style.transform = `translate3d(${x - 6}px, ${y - 6}px, 0) scale(${scale})`;
    dot.style.opacity = String(1 - ease * 0.35);

    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      dot.remove();
      targetEl.animate?.(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
        { duration: 220, easing: 'ease-out' }
      );
    }
  }

  requestAnimationFrame(step);
}
