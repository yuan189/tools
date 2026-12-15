import { bubbleGeometry, bubblePath } from './bubble.js';
import { drawText, localized } from './typography.js?v=lang1';
export const panelCorners = [[0, 0], [1, 0], [1, 1], [0, 1]];
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function makeCanvas(w, h) {
  const surface = document.createElement('canvas');
  surface.width = w;
  surface.height = h;
  return surface;
}

export function png(surface) {
  return new Promise((resolve, reject) => {
    surface.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成 PNG')), 'image/png');
  });
}

export function imagePath(layer) {
  const path = new Path2D();
  layer.corners.forEach(([x, y], index) => {
    if (index) path.lineTo(x * layer.w, y * layer.h);
    else path.moveTo(x * layer.w, y * layer.h);
  });
  path.closePath();
  return path;
}

export function textRect(layer) {
  const insetX = layer.shape === 'ellipse' ? layer.w * .15 : 0;
  const insetY = layer.shape === 'ellipse' ? layer.h * .15 : 0;
  const x = Math.round(Math.min(layer.w * .42, insetX + layer.padding));
  const y = Math.round(Math.min(layer.h * .42, insetY + layer.padding));
  return { x, y, w: layer.w - 2 * x, h: layer.h - 2 * y };
}

export function drawBubble(ctx, layer, locale, defaultLocale, fonts, includeText = true) {
  const shape = bubblePath(bubbleGeometry(layer));
  ctx.save();
  ctx.translate(layer.x, layer.y);
  ctx.lineWidth = layer.strokeWidth;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = layer.stroke;
  ctx.fillStyle = layer.fill;
  ctx.fill(shape);
  if (layer.strokeWidth) ctx.stroke(shape);
  if (includeText) drawText(ctx, layer, textRect(layer), locale, defaultLocale, fonts);
  ctx.restore();
}

export function drawPage(ctx, page, project, images, { locale, visible, animate, baseOnly = false } = {}) {
  ctx.fillStyle = page.color;
  ctx.fillRect(0, 0, page.width, page.height);
  for (const original of page.layers) {
    const layer = localized(original,locale);
    if (animate) ctx.save();
    try {
      if (animate && !animate(original)) continue;
      if (layer.kind !== 'image') {
        if (baseOnly || (visible && (layer.kind === 'bubble' || layer.reveal) && !visible.has(layer.id))) continue;
        if (layer.kind === 'bubble') {
          drawBubble(ctx, layer, locale, project.locales[0], project.fonts);
        } else {
          ctx.save();
          ctx.translate(layer.x, layer.y);
          ctx.rotate(layer.rotation * Math.PI / 180);
          drawText(ctx, layer, textRect(layer), locale, project.locales[0], project.fonts);
          ctx.restore();
        }
        continue;
      }
      const bitmap = images.get(layer.asset);
      if (!bitmap) continue;
      const path = imagePath(layer);
      ctx.save();
      ctx.translate(layer.x, layer.y);
      ctx.rotate(layer.rotation * Math.PI / 180);
      ctx.save();
      ctx.clip(path);
      const scale = (layer.fit === 'contain' ? Math.min : Math.max)(layer.w / bitmap.naturalWidth, layer.h / bitmap.naturalHeight) * layer.zoom / 100;
      const w = bitmap.naturalWidth * scale;
      const h = bitmap.naturalHeight * scale;
      ctx.translate(layer.w / 2 + layer.offsetX, layer.h / 2 + layer.offsetY);
      ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
      ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
      ctx.restore();
      if (layer.strokeWidth) {
        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = layer.strokeWidth;
        ctx.lineJoin = 'round';
        ctx.stroke(path);
      }
      ctx.restore();
    } finally {
      if (animate) ctx.restore();
    }
  }
}

export function bubbleBounds(layer) {
  const geometry = bubbleGeometry(layer);
  const tail = geometry.curves ? [geometry.tip, ...geometry.curves] : [];
  const xs = [0, layer.w, ...tail.map(([x]) => x)];
  const ys = [0, layer.h, ...tail.map(([, y]) => y)];
  const margin = Math.ceil(layer.strokeWidth / 2) + 2;
  const x = Math.floor(Math.min(...xs)) - margin;
  const y = Math.floor(Math.min(...ys)) - margin;
  const right = Math.ceil(Math.max(...xs)) + margin;
  const bottom = Math.ceil(Math.max(...ys)) + margin;
  return { x: layer.x + x, y: layer.y + y, w: right - x, h: bottom - y };
}
