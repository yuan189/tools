import { panelCorners } from './render.js';

export function projectPoint(layer, x, y) {
  const angle = (layer.rotation || 0) * Math.PI / 180;
  return [layer.x + x * Math.cos(angle) - y * Math.sin(angle), layer.y + x * Math.sin(angle) + y * Math.cos(angle)];
}

function layerBounds(layer) {
  const corners = layer.kind === 'image' ? layer.corners : panelCorners;
  const points = corners.map(([x, y]) => projectPoint(layer, x * layer.w, y * layer.h));
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

const line = (bounds, anchor) => {
  if (anchor === 'center') return (bounds.left + bounds.right) / 2;
  if (anchor === 'middle') return (bounds.top + bounds.bottom) / 2;
  return bounds[anchor];
};

export function alignmentTargets(layers, page, anchor, reference) {
  const items = layers.map(layer => ({ layer, bounds: layerBounds(layer) }));
  const axis = ['left', 'center', 'right', 'across'].includes(anchor) ? 'x' : 'y';
  const [start, end] = axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];

  if (anchor === 'across' || anchor === 'down') {
    items.sort((a, b) => a.bounds[start] - b.bounds[start]);
    const widths = items.map(({ bounds }) => bounds[end] - bounds[start]);
    const span = items.at(-1).bounds[end] - items[0].bounds[start];
    const gap = (span - widths.reduce((total, width) => total + width, 0)) / (items.length - 1);
    let cursor = items[0].bounds[start];
    return items.map(({ layer, bounds }, index) => {
      const value = layer[axis] + cursor - bounds[start];
      cursor += widths[index] + gap;
      return { layer, axis, value };
    });
  }

  const referenceBounds = reference === 'page' ? { left: 0, top: 0, right: page.width, bottom: page.height }
    : reference === 'active' ? items.at(-1).bounds
    : {
      left: Math.min(...items.map(({ bounds }) => bounds.left)),
      right: Math.max(...items.map(({ bounds }) => bounds.right)),
      top: Math.min(...items.map(({ bounds }) => bounds.top)),
      bottom: Math.max(...items.map(({ bounds }) => bounds.bottom))
    };
  const target = line(referenceBounds, anchor);
  return items.map(({ layer, bounds }) => ({ layer, axis, value: layer[axis] + target - line(bounds, anchor) }));
}
