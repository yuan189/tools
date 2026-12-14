import { clamp } from './render.js';

export function imageTransform({ zoom, offsetX, offsetY }) {
  return { zoom, offsetX, offsetY };
}

export function transformImage(frame, initial, zoom, from, to = from) {
  const targetZoom = clamp(Math.round(zoom), 10, 500);
  const ratio = targetZoom / initial.zoom;
  const centerX = frame.w / 2;
  const centerY = frame.h / 2;
  return {
    zoom: targetZoom,
    offsetX: clamp(Math.round(to[0] - centerX + (centerX + initial.offsetX - from[0]) * ratio), -8192, 8192),
    offsetY: clamp(Math.round(to[1] - centerY + (centerY + initial.offsetY - from[1]) * ratio), -8192, 8192)
  };
}

export function gestureAnchor(points) {
  const [first, second] = points.values();
  if (!second) return { point: first, span: 1 };
  return {
    point: [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2],
    span: Math.max(1, Math.hypot(first[0] - second[0], first[1] - second[1]))
  };
}
