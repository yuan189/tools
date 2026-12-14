import { panelCorners } from './render.js';

export function projectPoint(layer, x, y) {
  const angle = (layer.rotation || 0) * Math.PI / 180;
  return [layer.x + x * Math.cos(angle) - y * Math.sin(angle), layer.y + x * Math.sin(angle) + y * Math.cos(angle)];
}

export function layerCorners(layer) {
  const points = layer.kind === 'image' ? layer.corners : panelCorners;
  return points.map(([x, y]) => projectPoint(layer, x * layer.w, y * layer.h));
}

export function snapCorners(moving, reference, tolerance) {
  const matches = [null, null];
  moving.forEach((point, index) => {
    for (const target of reference) {
      for (const axis of [0, 1]) {
        const offset = target[axis] - point[axis];
        const error = Math.abs(offset);
        if (error > tolerance) continue;
        const span = Math.abs(target[1 - axis] - point[1 - axis]);
        const match = matches[axis];
        if (!match || error < match.error - 1e-6 || (Math.abs(error - match.error) < 1e-6 && span < match.span)) {
          matches[axis] = { axis, target, index, offset, error, span };
        }
      }
    }
  });
  return { offset: matches.map(match => match?.offset ?? 0), matches: matches.filter(Boolean) };
}

export function snapGuides(matches, actual, tolerance) {
  return matches.flatMap(({ axis, target, index }) => {
    const source = actual[index];
    return Math.abs(source[axis] - target[axis]) > tolerance ? [] : [{ axis, source, target }];
  });
}
