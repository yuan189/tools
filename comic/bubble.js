const limit = (value, min, max) => Math.max(min, Math.min(max, value));
const subtract = ([x, y], [u, v]) => [x - u, y - v];
const cross = ([x, y], [u, v]) => x * v - y * u;
const dot = ([x, y], [u, v]) => x * u + y * v;
const offset = ([x, y], [u, v], factor) => [x + u * factor, y + v * factor];
const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v);
const unit = ([x, y]) => {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
};

function outline({ w, h, shape, corner }) {
  const points = [];
  const arc = (x, y, rx, ry, start, end) => {
    const steps = Math.max(8, Math.ceil((end - start) * Math.sqrt(Math.max(rx, ry) / .6)));
    for (let index = 0; index <= steps; index++) {
      const angle = start + (end - start) * index / steps;
      points.push([x + Math.cos(angle) * rx, y + Math.sin(angle) * ry]);
    }
  };
  if (shape === 'ellipse') {
    arc(w / 2, h / 2, w / 2, h / 2, -Math.PI / 2, Math.PI * 1.5);
    points.pop();
    return points;
  }

  const r = Math.min(w / 3, h / 3, corner);
  if (shape === 'square' || !r) return [[0, 0], [w, 0], [w, h], [0, h]];
  if (shape === 'rounded') {
    arc(w - r, r, r, r, -Math.PI / 2, 0);
    arc(w - r, h - r, r, r, 0, Math.PI / 2);
    arc(r, h - r, r, r, Math.PI / 2, Math.PI);
    arc(r, r, r, r, Math.PI, Math.PI * 1.5);
    return points;
  }

  const corners = [
    [[w - r, 0], [w - r, r], [w, r]], [[w, h - r], [w - r, h - r], [w - r, h]],
    [[r, h], [r, h - r], [0, h - r]], [[0, r], [r, r], [r, 0]]
  ];
  for (const [start, control, end] of corners) {
    const steps = Math.max(6, Math.ceil(Math.sqrt(r / .3)));
    for (let index = 0; index <= steps; index++) {
      const t = index / steps;
      const a = offset(start, subtract(control, start), t);
      const b = offset(control, subtract(end, control), t);
      points.push(offset(a, subtract(b, a), t));
    }
  }
  return points;
}

function measure(points) {
  const marks = [0];
  const segments = points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    const vector = subtract(next, point);
    const length = Math.hypot(...vector);
    marks.push(marks.at(-1) + length);
    return { point, vector, length };
  });
  return { points, segments, marks, length: marks.at(-1) };
}

function pointAt(outline, position) {
  const s = ((position % outline.length) + outline.length) % outline.length;
  const index = outline.segments.findIndex((_, index) => outline.marks[index + 1] > s);
  const segment = outline.segments[index];
  return offset(segment.point, segment.vector, (s - outline.marks[index]) / segment.length);
}

function rayHit(outline, center, target) {
  const direction = subtract(target, center);
  let best = null;
  outline.segments.forEach(({ point, vector, length }, index) => {
    const toPoint = subtract(point, center);
    const d = cross(direction, vector);
    if (Math.abs(d) < 1e-7) return;
    const ray = cross(toPoint, vector) / d;
    const edge = cross(toPoint, direction) / d;
    if (ray <= 0 || edge < -1e-6 || edge > 1 + 1e-6 || (best && ray >= best.ray)) return;
    best = { ray, s: outline.marks[index] + length * limit(edge, 0, 1) };
  });
  return best;
}

function anchorTarget({ w, h, tail, tailAnchor }) {
  const t = tailAnchor / 100;
  if (tail === 'left') return [0, h * t];
  if (tail === 'right') return [w, h * t];
  return [w * t, tail === 'top' ? 0 : h];
}

export function moveTailRoot(layer, [x, y]) {
  const u = 2 * x / layer.w - 1;
  const v = 2 * y / layer.h - 1;
  if (Math.max(Math.abs(u), Math.abs(v)) < .001) return;
  const sideways = Math.abs(u) > Math.abs(v);
  layer.tail = sideways ? (u < 0 ? 'left' : 'right') : (v < 0 ? 'top' : 'bottom');
  const proportion = sideways ? v / Math.abs(u) : u / Math.abs(v);
  layer.tailAnchor = Math.round((proportion + 1) * 5000) / 100;
}

export function bubbleGeometry(layer) {
  const perimeter = measure(outline(layer));
  if (layer.tail === 'none') return { perimeter };
  const center = [layer.w / 2, layer.h / 2];
  const { s } = rayHit(perimeter, center, anchorTarget(layer));
  const root = pointAt(perimeter, s);
  const tip = [layer.tailX, layer.tailY];
  const perimeterTangent = unit(subtract(pointAt(perimeter, s + .75), pointAt(perimeter, s - .75)));
  const normal = [perimeterTangent[1], -perimeterTangent[0]];
  const vector = subtract(tip, root);
  const reach = dot(vector, normal);
  const bendDirection = unit([-vector[1], vector[0]]);
  const midpoint = offset(root, vector, .5);
  const bendScale = Math.min(200, distance(tip, root) * .65, Math.max(layer.w, layer.h) * .35);
  const bend = offset(midpoint, bendDirection, bendScale * (layer.tailBend || 0) / 100);
  const widthLimit = Math.min(200, perimeter.length / 8);
  const halfWidth = Math.min(layer.tailWidth / 2, widthLimit);
  const start = pointAt(perimeter, s - halfWidth);
  const end = pointAt(perimeter, s + halfWidth);
  const tipRay = rayHit(perimeter, center, tip);
  const outside = tipRay && tipRay.ray < 1 - 1e-6;
  const controls = { root, tip, normal, bend, midpoint, bendDirection, bendScale, width: end, start, end, s, widthLimit };
  if (!outside || reach <= 1 || halfWidth < .5) return { perimeter, ...controls, outside };

  // Replace the short arc between the two bases with two curves that share the same tip.
  const bow = subtract(bend, midpoint);
  const effectiveBow = offset([0, 0], bow, Math.min(1, reach * .65 / (Math.hypot(...bow) || 1)));
  const departure = Math.min(halfWidth * .45, reach * .4);
  const startTangent = unit(subtract(pointAt(perimeter, s - halfWidth + .5), start));
  const endTangent = unit(subtract(end, pointAt(perimeter, s + halfWidth - .5)));
  const outgoing = offset(offset(start, startTangent, departure), normal, reach * .17);
  const incoming = offset(offset(end, endTangent, -departure), normal, reach * .17);
  const nearTip = base => offset(offset(tip, subtract(base, tip), .42), effectiveBow, 1.3);
  const curves = [outgoing, nearTip(start), nearTip(end), incoming];
  return { perimeter, ...controls, outside, curves, halfWidth };
}

export function keepTailOutside(layer, original) {
  const current = bubbleGeometry(layer);
  if (!original.curves || current.curves) return;
  const vector = subtract(original.tip, original.root);
  const side = cross(original.normal, vector);
  const reach = dot(original.normal, vector);
  const [nx, ny] = current.normal;
  const [x, y] = offset(offset(current.root, current.normal, reach), [-ny, nx], side);
  layer.tailX = limit(Math.round(x), -4096, 8192);
  layer.tailY = limit(Math.round(y), -4096, 8192);
}

export function moveTailWidth(layer, geometry, point) {
  let nearest = null;
  const { perimeter, s, widthLimit } = geometry;
  perimeter.segments.forEach(({ point: lineStart, vector, length }, index) => {
    if (!length) return;
    const t = limit(dot(subtract(point, lineStart), vector) / (length * length), 0, 1);
    const projected = offset(lineStart, vector, t);
    const error = distance(projected, point);
    if (nearest && error >= nearest.error) return;
    const delta = Math.abs(perimeter.marks[index] + t * length - s);
    nearest = { error, span: Math.min(delta, perimeter.length - delta) };
  });
  if (nearest) layer.tailWidth = Math.round(2 * limit(nearest.span, 1, widthLimit));
}

export function moveTailBend(layer, { midpoint, bendDirection, bendScale }, point) {
  if (bendScale) {
    layer.tailBend = limit(Math.round(dot(subtract(point, midpoint), bendDirection) / bendScale * 100), -80, 80);
  }
}

export function bubblePath(geometry) {
  const path = new Path2D();
  const { perimeter, curves } = geometry;
  if (!curves) {
    perimeter.points.forEach((point, index) => {
      if (index) path.lineTo(...point);
      else path.moveTo(...point);
    });
  } else {
    const { start, end, tip, s, halfWidth } = geometry;
    path.moveTo(...start);
    path.bezierCurveTo(...curves[0], ...curves[1], ...tip);
    path.bezierCurveTo(...curves[2], ...curves[3], ...end);
    const from = ((s + halfWidth) % perimeter.length + perimeter.length) % perimeter.length;
    const until = from + perimeter.length - halfWidth * 2;
    for (let lap = 0; lap <= 1; lap++) {
      perimeter.points.forEach((point, index) => {
        const mark = perimeter.marks[index] + lap * perimeter.length;
        if (mark > from && mark < until) path.lineTo(...point);
      });
    }
  }
  path.closePath();
  return path;
}
