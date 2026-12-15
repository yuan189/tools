export const builtInFont = {
  id: 'comic-hei',
  name: '漫画黑体',
  file: new URL('./fonts/comic-hei.woff2', import.meta.url).href,
  license: new URL('./fonts/OFL.txt', import.meta.url).href
};

export const textDefaults = {
  bold: false, italic: false, underline: false, strike: false, autoFit: true,
  centerSymbols: false, vertical: false, vAlign: 'middle', tracking: 0, lineHeight: 127, textOpacity: 100,
  textStroke: '#ffffff', textStrokeWidth: 0, shadowColor: '#2b201b', shadowBlur: 0,
  shadowX: 0, shadowY: 0
};

export const textRanges = {
  fontSize: [8, 240], padding: [0, 400], tracking: [-10, 50], lineHeight: [75, 300],
  textOpacity: [0, 100], textStrokeWidth: [0, 24], shadowBlur: [0, 80],
  shadowX: [-100, 100], shadowY: [-100, 100]
};

export function readTextStyle(layer) {
  return { ...textDefaults, ...layer };
}

const segmenters = new Map();
function segmenter(locale, granularity) {
  const key = locale + ':' + granularity;
  if (!segmenters.has(key)) {
    segmenters.set(key, new Intl.Segmenter(locale.replaceAll('_', '-'), { granularity }));
  }
  return segmenters.get(key);
}

function wrap(ctx, text, width, locale) {
  const result = [];
  const words = segmenter(locale, 'word');
  const glyphs = segmenter(locale, 'grapheme');
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const { segment } of words.segment(paragraph)) {
      if (ctx.measureText(line + segment).width <= width) {
        line += segment;
      } else {
        if (line.trim()) result.push(line.trimEnd());
        line = '';
        if (!segment.trim()) continue;
        if (ctx.measureText(segment).width <= width) line = segment;
        else {
          for (const { segment: glyph } of glyphs.segment(segment)) {
            if (line && ctx.measureText(line + glyph).width > width) {
              result.push(line);
              line = '';
            }
            line += glyph;
          }
        }
      }
    }
    result.push(line.trimEnd());
  }
  return result;
}

const verticalPunctuation = new Map(Object.entries({
  '（': '︵', '）': '︶', '「': '﹁', '」': '﹂', '『': '﹃', '』': '﹄',
  '【': '︻', '】': '︼', '《': '︽', '》': '︾', '…': '︙', '—': '︱'
}));

function verticalColumns(text, height, step, locale) {
  const glyphs = segmenter(locale, 'grapheme');
  const perColumn = Math.max(1, Math.floor(height / step));
  const columns = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const row = Array.from(glyphs.segment(paragraph), ({ segment }) => verticalPunctuation.get(segment) || segment);
    if (!row.length) columns.push([]);
    for (let i = 0; i < row.length; i += perColumn) columns.push(row.slice(i, i + perColumn));
  }
  return columns;
}

function alignment(space, mode, start, end) {
  const available = Math.max(0, space);
  return mode === start ? 0 : mode === end ? available : available / 2;
}

export function drawText(ctx, layer, region, locale, defaultLocale, fonts) {
  const text = layer.texts[locale] || layer.texts[defaultLocale] || '';
  if (!text.trim()) return;

  const style = readTextStyle(layer);
  const family = layer.font === builtInFont.id || fonts[layer.font] ? '"' + layer.font + '", sans-serif' : 'sans-serif';
  let size = style.fontSize;
  let lines, lineStep, glyphStep;
  do {
    ctx.font = (style.italic ? 'italic ' : '') + (style.bold ? '700 ' : '400 ') + size + 'px ' + family;
    ctx.letterSpacing = style.tracking + 'px';
    lineStep = size * style.lineHeight / 100;
    glyphStep = Math.max(2, size + style.tracking);
    lines = style.vertical ? verticalColumns(text, region.h, glyphStep, locale) : wrap(ctx, text, region.w, locale);
    const blockSize = (lines.length - 1) * lineStep + size;
    if (!style.autoFit || size <= 8 || (style.vertical
      ? blockSize <= region.w && size <= region.h
      : blockSize <= region.h && lines.every(line => ctx.measureText(line).width <= region.w))) break;
    size = Math.max(8, size - Math.max(1, Math.floor(size / 14)));
  } while (true);

  ctx.beginPath();
  ctx.rect(region.x, region.y, region.w, region.h);
  ctx.clip();
  ctx.globalAlpha *= style.textOpacity / 100;
  ctx.fillStyle = style.textColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = style.textStrokeWidth * 2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = style.textStroke;
  const transform = ctx.getTransform();
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur * Math.hypot(transform.a, transform.b);
  ctx.shadowOffsetX = transform.a * style.shadowX + transform.c * style.shadowY;
  ctx.shadowOffsetY = transform.b * style.shadowX + transform.d * style.shadowY;

  function paint(content, x, y) {
    if (style.textStrokeWidth) ctx.strokeText(content, x, y);
    ctx.fillText(content, x, y);
  }

  // Center the ink, not the advance box. Full-width punctuation often has
  // asymmetric side bearings, especially with CJK fonts.
  function paintSymbol(glyph, cx, cy, metrics = ctx.measureText(glyph)) {
    const {actualBoundingBoxLeft:left, actualBoundingBoxRight:right,
      actualBoundingBoxAscent:above, actualBoundingBoxDescent:below} = metrics;
    paint(glyph, cx + (left-right)/2, cy + (above-below)/2);
  }
  const symbol = /^[\p{P}\p{S}]/u;
  const blockSize = (lines.length - 1) * lineStep + size;
  if (style.vertical) {
    const right = region.x + alignment(region.w - blockSize, style.align, 'left', 'right') + blockSize;
    ctx.textAlign = 'center';
    ctx.letterSpacing = '0px';
    lines.forEach((column, index) => {
      const columnIndex = style.columns === 'ltr' ? lines.length-1-index : index;
      const x = right - columnIndex * lineStep - size / 2;
      const top = region.y + alignment(region.h - column.length * glyphStep, style.vAlign, 'top', 'bottom');
      column.forEach((glyph, row) => {
        const y = top + (row + .5) * glyphStep;
        if (style.centerSymbols && symbol.test(glyph)) paintSymbol(glyph, x, y);
        else paint(glyph, x, y);
      });
      const thickness = Math.max(1, size / 16);
      if (style.underline) ctx.fillRect(x + size * .51, top, thickness, column.length * glyphStep);
      if (style.strike) ctx.fillRect(x - thickness / 2, top, thickness, column.length * glyphStep);
    });
    return;
  }

  const top = region.y + alignment(region.h - blockSize, style.vAlign, 'top', 'bottom');
  lines.forEach((line, index) => {
    const width = ctx.measureText(line).width;
    const x = region.x + alignment(region.w - width, style.align, 'left', 'right');
    const y = top + index * lineStep + size / 2;
    if (style.centerSymbols && /[\p{P}\p{S}]/u.test(line)) {
      let cursor = x, start = 0;
      for (const {segment, index} of segmenter(locale,'grapheme').segment(line)) {
        if (!symbol.test(segment)) continue;
        if (index > start) {
          const run = line.slice(start,index);
          paint(run,cursor,y);
          cursor += ctx.measureText(run).width;
        }
        const metrics = ctx.measureText(segment);
        paintSymbol(segment,cursor + (metrics.width-style.tracking)/2,y,metrics);
        cursor += metrics.width;
        start = index+segment.length;
      }
      if (start < line.length) paint(line.slice(start),cursor,y);
    } else paint(line, x, y);
    const thickness = Math.max(1, size / 16);
    if (style.underline) ctx.fillRect(x, y + size * .42, width, thickness);
    if (style.strike) ctx.fillRect(x, y, width, thickness);
  });
}

// Keep geometry and dialogue IDs shared. Each translated version owns its typesetting.
export const layoutKeys = ['font','fontSize','align','columns','padding','textColor',...Object.keys(textDefaults)];
export function layoutFor(layer,locale) {
  const style = {columns:'rtl', ...readTextStyle(layer), ...layer.layouts?.[locale]};
  return Object.fromEntries(layoutKeys.map(key => [key,style[key]]));
}
export function localized(layer,locale) {
  const layout = layer.layouts?.[locale];
  return layout ? {...layer,...layout} : layer;
}
