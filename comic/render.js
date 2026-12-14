import { drawText } from './typography.js';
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

function bubbleBody(layer) {
  const { w, h, shape } = layer;
  const radius = Math.min(w / 3, h / 3, layer.corner);
  const path = new Path2D();

  if (shape === 'ellipse') {
    path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (shape === 'inset') {
    path.moveTo(radius, 0);
    path.lineTo(w - radius, 0);
    path.quadraticCurveTo(w - radius, radius, w, radius);
    path.lineTo(w, h - radius);
    path.quadraticCurveTo(w - radius, h - radius, w - radius, h);
    path.lineTo(radius, h);
    path.quadraticCurveTo(radius, h - radius, 0, h - radius);
    path.lineTo(0, radius);
    path.quadraticCurveTo(radius, radius, radius, 0);
    path.closePath();
  } else {
    path.roundRect(0, 0, w, h, shape === 'rounded' ? radius : 0);
  }
  return path;
}

function bubbleTail(layer) {
  const { w, h, tail, tailAnchor, tailWidth, tailX, tailY } = layer;
  const path = new Path2D();
  if (tail === 'none') return path;

  const horizontal = tail === 'top' || tail === 'bottom';
  const span = horizontal ? w : h;
  const halfWidth = Math.min(tailWidth / 2, span * .18);
  const anchor = clamp(span * tailAnchor / 100, halfWidth, span - halfWidth);
  const edge = tail === 'bottom' ? h : tail === 'right' ? w : 0;
  const seam = tail === 'left' || tail === 'top' ? edge + 1 : edge - 1;
  const base = horizontal ? [anchor, seam] : [seam, anchor];
  const [dx, dy] = horizontal ? [halfWidth, 0] : [0, halfWidth];
  path.moveTo(base[0] - dx, base[1] - dy);
  path.quadraticCurveTo(base[0] - dx + (tailX - base[0]) * .32,
    base[1] - dy + (tailY - base[1]) * .36, tailX, tailY);
  path.quadraticCurveTo(base[0] + dx + (tailX - base[0]) * .15,
    base[1] + dy + (tailY - base[1]) * .17, base[0] + dx, base[1] + dy);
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
  const body = bubbleBody(layer);
  const tail = bubbleTail(layer);
  ctx.save();
  ctx.translate(layer.x, layer.y);
  ctx.lineWidth = layer.strokeWidth;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = layer.stroke;
  ctx.fillStyle = layer.fill;
  if (layer.strokeWidth) ctx.stroke(tail);
  ctx.fill(tail);
  if (layer.strokeWidth) ctx.stroke(body);
  ctx.fill(body);
  ctx.fill(tail);
  if (includeText) drawText(ctx, layer, textRect(layer), locale, defaultLocale, fonts);
  ctx.restore();
}

export function drawPage(ctx, page, project, images, { locale, visible, baseOnly = false } = {}) {
  ctx.fillStyle = page.color;
  ctx.fillRect(0, 0, page.width, page.height);
  for (const layer of page.layers) {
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
    ctx.drawImage(bitmap, (layer.w - w) / 2 + layer.offsetX, (layer.h - h) / 2 + layer.offsetY, w, h);
    ctx.restore();
    if (layer.strokeWidth) {
      ctx.strokeStyle = layer.stroke;
      ctx.lineWidth = layer.strokeWidth;
      ctx.lineJoin = 'round';
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

export function bubbleBounds(layer) {
  const margin = Math.ceil(layer.strokeWidth / 2) + 2;
  const x = Math.floor(Math.min(0, layer.tail === 'none' ? 0 : layer.tailX)) - margin;
  const y = Math.floor(Math.min(0, layer.tail === 'none' ? 0 : layer.tailY)) - margin;
  const right = Math.ceil(Math.max(layer.w, layer.tail === 'none' ? 0 : layer.tailX)) + margin;
  const bottom = Math.ceil(Math.max(layer.h, layer.tail === 'none' ? 0 : layer.tailY)) + margin;
  return { x: layer.x + x, y: layer.y + y, w: right - x, h: bottom - y };
}
