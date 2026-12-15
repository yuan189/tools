import { clamp, bubbleBounds, drawBubble, drawPage, makeCanvas, png, textRect } from './render.js?v=lang1';
import { builtInFont, localized, readTextStyle } from './typography.js?v=lang1';

const encoder = new TextEncoder();
const crcTable = new Uint32Array(256).map((_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function header(size, entries) {
  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  for (const [offset, value, bits] of entries) {
    if (bits === 32) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
  }
  return buffer;
}

async function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  let indexSize = 0;
  if (files.length > 65535) throw new Error('素材包内的文件过多');
  for (const [name, blob] of files) {
    const path = encoder.encode(name);
    const size = blob.size;
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    if (offset + 30 + path.length + size > 0xffffffff) throw new Error('素材包超过 4 GB');
    local.push(header(30, [
      [0, 0x04034b50, 32], [4, 20], [6, 0x800], [12, 33], [14, crc, 32],
      [18, size, 32], [22, size, 32], [26, path.length]
    ]), path, blob);
    central.push(header(46, [
      [0, 0x02014b50, 32], [4, 20], [6, 20], [8, 0x800], [14, 33], [16, crc, 32],
      [20, size, 32], [24, size, 32], [28, path.length], [42, offset, 32]
    ]), path);
    offset += 30 + path.length + size;
    indexSize += 46 + path.length;
  }
  if (offset + indexSize + 22 > 0xffffffff) throw new Error('素材包超过 4 GB');
  return new Blob([...local, ...central, header(22, [
    [0, 0x06054b50, 32], [8, files.length], [10, files.length], [12, indexSize, 32], [16, offset, 32]
  ])], { type: 'application/zip' });
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function pagePng(page, project, images, locale, baseOnly = false) {
  if (!baseOnly && page.layers.some(layer => localized(layer,locale).font === builtInFont.id)) {
    await document.fonts.load('32px "' + builtInFont.id + '"');
  }
  const surface = makeCanvas(page.width, page.height);
  drawPage(surface.getContext('2d'), page, project, images, { locale, baseOnly });
  return png(surface);
}

function textMetadata(layer) {
  const rect = textRect(layer);
  const style = readTextStyle(layer);
  return {
    id: layer.id,
    text_rect: { ...rect, x: rect.x + layer.x, y: rect.y + layer.y },
    font: layer.font || null,
    font_size: layer.fontSize,
    text_color: layer.textColor,
    text_alignment: layer.align,
    typography: {
      bold: style.bold, italic: style.italic, underline: style.underline, strike: style.strike,
      auto_fit: style.autoFit, center_symbols: style.centerSymbols, vertical: style.vertical, column_direction: style.columns ?? "rtl", vertical_alignment: style.vAlign,
      tracking: style.tracking, line_height: style.lineHeight / 100, opacity: style.textOpacity / 100,
      stroke_color: style.textStroke, stroke_width: style.textStrokeWidth,
      shadow_color: style.shadowColor, shadow_blur: style.shadowBlur, shadow_offset: [style.shadowX, style.shadowY]
    }
  };
}

async function fetchBlob(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('素材读取失败：' + new URL(url).pathname.split('/').at(-1));
  return response.blob();
}

async function exportBubble(layer, page, locale, fonts) {
  const full = bubbleBounds(layer);
  const x = clamp(Math.floor(full.x), 0, page.width - 1);
  const y = clamp(Math.floor(full.y), 0, page.height - 1);
  const bounds = { x, y,
    w: Math.max(1, Math.min(page.width, Math.ceil(full.x + full.w)) - x),
    h: Math.max(1, Math.min(page.height, Math.ceil(full.y + full.h)) - y)
  };
  const surface = makeCanvas(bounds.w, bounds.h);
  const ctx = surface.getContext('2d');
  ctx.translate(-bounds.x, -bounds.y);
  drawBubble(ctx, layer, locale, locale, fonts, false);
  return { bounds, blob: await png(surface) };
}

export async function gamePackage(project, images, data) {
  const locale = project.locales[0];
  const fonts = {};
  const pages = [];
  const files = [];
  const translations = [['keys', ...project.locales]];
  const usedFonts = new Set(project.pages.flatMap(page => page.layers.flatMap(layer => project.locales.map(lang => localized(layer,lang).font))));
  if (usedFonts.has(builtInFont.id)) {
    const path = 'fonts/comic-hei.woff2';
    const license = 'fonts/OFL.txt';
    fonts[builtInFont.id] = { name: builtInFont.name, file: path, license };
    files.push([path, await fetchBlob(builtInFont.file)], [license, await fetchBlob(builtInFont.license)]);
  }
  for (const [id, font] of Object.entries(project.fonts)) {
    if (!usedFonts.has(id)) continue;
    const path = 'fonts/' + id + '.' + font.extension;
    fonts[id] = { name: font.name, file: path };
    files.push([path, await fetchBlob(data.get(id))]);
  }
  for (const page of project.pages) {
    const baseImage = 'pages/' + page.id + '.png';
    files.push([baseImage, await pagePng(page, project, images, locale, true)]);
    const bubbles = [];
    const textLayers = [];
    const drawOrder = [];
    for (const layer of page.layers.filter(item => item.kind !== 'image')) {
      const metadata = textMetadata(localized(layer,locale));
      if (layer.layouts) {
        metadata.locale_styles = Object.fromEntries(Object.keys(layer.layouts).map(lang =>
          [lang,textMetadata(localized(layer,lang))]));
      }
      if (layer.kind === 'bubble') {
        const image = 'bubbles/' + layer.id + '.png';
        const { bounds, blob } = await exportBubble(layer, page, locale, project.fonts);
        files.push([image, blob]);
        bubbles.push({ ...metadata, image, bounds });
      } else {
        textLayers.push({ ...metadata, rotation: layer.rotation, pivot: [layer.x, layer.y], reveal: layer.reveal });
      }
      drawOrder.push(layer.id);
      translations.push([layer.id, ...project.locales.map(language => layer.texts[language] || '')]);
    }
    pages.push({
      id: page.id, title: page.name, width: page.width, height: page.height,
      base_image: baseImage, bubbles, text_layers: textLayers, draw_order: drawOrder, reveal_order: page.order
    });
  }
  const csv = translations.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',')).join('\r\n');
  files.push(['dialogue.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' })]);
  files.push(['comic.json', new Blob([JSON.stringify({
    version: 2, default_locale: locale, locales: project.locales, dialogue: 'dialogue.csv', fonts, pages
  }, null, 2)], { type: 'application/json' })]);
  return zip(files);
}
