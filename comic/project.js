import { makeCanvas, panelCorners } from './render.js';
import { builtInFont, layoutKeys, textDefaults, textRanges } from './typography.js?v=lang1';

export const id = prefix => prefix + '_' + crypto.randomUUID().replaceAll('-', '');
export const makePage = () => ({
  id: id('page'), name: '新页面', width: 900, height: 1200, color: '#f5ead5', layers: [], order: []
});
export const makeProject = () => ({ version: 1, locales: ['zh_CN', 'en'], fonts: {}, pages: [makePage()] });
export const localePattern = /^[A-Za-z]{2,3}(?:_[A-Za-z0-9]{2,8})*$/;
export const makeImage = (asset, name, x, y, w, h) => ({
  id: id('panel'), kind: 'image', asset, name, x, y, w, h,
  corners: panelCorners.map(point => [...point]), fit: 'cover', zoom: 100,
  offsetX: 0, offsetY: 0, flipX: false, flipY: false, rotation: 0, stroke: '#30241d', strokeWidth: 5
});
export const makeBubble = (x, y, w, h) => ({
  id: id('line'), kind: 'bubble', name: '对白', x, y, w, h, texts: {},
  shape: 'rounded', fill: '#fff9e9', stroke: '#33261f', strokeWidth: 4,
  textColor: '#33261f', font: '', fontSize: 32, align: 'center', padding: 16,
  corner: 33, tail: 'bottom', tailAnchor: 72, tailWidth: 48, tailBend: 0, tailX: w * .83, tailY: h + 53
});

export const makeText = (x, y, w, h, locale) => ({
  id: id('text'), kind: 'text', name: '文字', x, y, w, h,
  texts: { [locale]: locale.startsWith('zh') ? '在这里输入文字' : 'Type your text here' },
  textColor: '#33261f', font: builtInFont.id, fontSize: 48, align: 'center', padding: 14,
  rotation: 0, reveal: false, ...textDefaults
});
export const isRevealed = layer => layer.kind === 'bubble' || (layer.kind === 'text' && layer.reveal);

export function readData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export function loadImage(dataURL) {
  const image = new Image();
  image.src = dataURL;
  return image.decode().then(() => image);
}

export async function loadFont(key, dataURL) {
  const face = await new FontFace(key, 'url("' + dataURL + '")').load();
  document.fonts.add(face);
  return face;
}

export function pack(project, data) {
  const keys = new Set(Object.keys(project.fonts));
  for (const page of project.pages) {
    for (const { asset } of page.layers) if (asset) keys.add(asset);
  }
  return { project, data: Object.fromEntries([...keys].map(key => [key, data.get(key)])) };
}

function validLocale(locale) {
  if (typeof locale !== 'string' || !localePattern.test(locale)) return false;
  try {
    return Intl.getCanonicalLocales(locale.replaceAll('_', '-')).length === 1;
  } catch {
    return false;
  }
}

const validId = value => typeof value === 'string' && /^[a-z_]+[0-9a-f]{32}$/.test(value);
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && value.length <= 240;
const isImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|webp|avif|gif|bmp|x-ms-bmp);base64,/i.test(value);
const isFont = value => typeof value === 'string' && /^data:(?:font\/(?:ttf|otf)|application\/(?:octet-stream|x-font-ttf|x-font-opentype|font-sfnt));base64,/i.test(value);

export function validate(bundle) {
  const { project, data } = bundle ?? {};
  const fail = () => { throw new Error('无法打开工程：文件格式或项目数据无效'); };
  if (!object(project) || !object(data) || project.version !== 1 || !object(project.fonts) ||
      !Array.isArray(project.locales) || !project.locales.length || !project.locales.every(validLocale) ||
      new Set(project.locales).size !== project.locales.length || !Array.isArray(project.pages) || !project.pages.length) fail();
  for (const [key, font] of Object.entries(project.fonts)) {
    if (!validId(key) || !object(font) || !name(font.name) || !['ttf', 'otf'].includes(font.extension) || !isFont(data[key])) fail();
  }
  const ids = new Set();
  const pages = [...project.pages];
  if ('bubblePresets' in project) {
    const templates = project.bubblePresets;
    if (!Array.isArray(templates) || templates.some(l => !object(l) || l.kind !== 'bubble')) fail();
    // Validate templates with the same dimensions, font and style checks as regular bubbles.
    pages.push({...makePage(), layers:templates, order:templates.map(l => l.id)});
  }
  // Validate localized text with the same rules as ordinary text layers.
  const variants = makePage();
  for (const page of pages) {
    if (!Array.isArray(page?.layers)) fail();
    for (const layer of page.layers) {
      if (layer?.layouts === undefined) continue;
      if (!object(layer.layouts) || layer.kind === 'image') fail();
      for (const [lang,layout] of Object.entries(layer.layouts)) {
        if (!project.locales.includes(lang) || !object(layout) ||
            Object.keys(layout).some(key => !layoutKeys.includes(key))) fail();
        const variant = {...layer,...layout,id:id('variant')};
        variants.layers.push(variant);
        if (isRevealed(variant)) variants.order.push(variant.id);
      }
    }
  }
  if (variants.layers.length) pages.push(variants);
  for (const page of pages) {
    if (!object(page) || !validId(page.id) || ids.has(page.id) || !name(page.name) || !color(page.color) ||
        !Number.isInteger(page.width) || !finite(page.width, 256, 4096) || !Number.isInteger(page.height) ||
        !finite(page.height, 256, 4096) || !Array.isArray(page.layers) || !Array.isArray(page.order)) fail();
    if ('serial' in page && !Number.isSafeInteger(page.serial)) fail();
    ids.add(page.id);
    const sequence = new Set();
    let hasText = false;
    for (const layer of page.layers) {
      if (!object(layer) || !validId(layer.id) || ids.has(layer.id) || !name(layer.name) ||
          !finite(layer.x, -8192, 8192) || !finite(layer.y, -8192, 8192) ||
          !finite(layer.w, 24, 4096) || !finite(layer.h, 24, 4096)) fail();
      if (('rank' in layer && !Number.isSafeInteger(layer.rank)) ||
          ('seconds' in layer && !finite(layer.seconds,.2,60)) ||
          ('effect' in layer && !['pop','fade','instant','left','right','up','zoom'].includes(layer.effect)) ||
          ('columns' in layer && !['ltr','rtl'].includes(layer.columns))) fail();
      ids.add(layer.id);
      if (layer.kind === 'image') {
        if (hasText || !color(layer.stroke) || !finite(layer.strokeWidth, 0, 40) || !validId(layer.asset) || !isImage(data[layer.asset]) || !['cover', 'contain'].includes(layer.fit) ||
            [layer.flipX, layer.flipY].some(value => value !== undefined && typeof value !== "boolean") ||
            !finite(layer.zoom, 10, 500) || !finite(layer.offsetX, -8192, 8192) || !finite(layer.offsetY, -8192, 8192) ||
            !finite(layer.rotation, -180, 180) || !Array.isArray(layer.corners) || layer.corners.length !== 4 ||
            !layer.corners.every(point => Array.isArray(point) && point.length === 2 &&
              point.every(coordinate => finite(coordinate, 0, 1)))) fail();
        continue;
      }
      hasText = true;
      if (!['bubble', 'text'].includes(layer.kind) || !object(layer.texts) || !Object.entries(layer.texts).every(([locale, text]) =>
        project.locales.includes(locale) && typeof text === 'string' && text.length <= 4000) ||
        (layer.font !== '' && layer.font !== builtInFont.id && !Object.hasOwn(project.fonts, layer.font)) ||
        !['left', 'center', 'right'].includes(layer.align) || !color(layer.textColor)) fail();
      for (const [key, [min, max]] of Object.entries(textRanges)) {
        if (!finite(layer[key] ?? textDefaults[key], min, max)) fail();
      }
      for (const [key, value] of Object.entries(textDefaults)) {
        if (typeof value === 'boolean' && key in layer && typeof layer[key] !== 'boolean') fail();
      }
      if (!['top', 'middle', 'bottom'].includes(layer.vAlign ?? textDefaults.vAlign) ||
          !color(layer.textStroke ?? textDefaults.textStroke) || !color(layer.shadowColor ?? textDefaults.shadowColor)) fail();
      if (layer.kind === 'text') {
        if (!finite(layer.rotation, -180, 180) || typeof layer.reveal !== 'boolean') fail();
      } else if (!['square', 'rounded', 'inset', 'ellipse'].includes(layer.shape) ||
        !['none', 'top', 'left', 'right', 'bottom'].includes(layer.tail) ||
        !color(layer.fill) || !color(layer.stroke) || !finite(layer.strokeWidth, 0, 40) ||
        !finite(layer.corner, 0, 400) || !finite(layer.tailAnchor, 0, 100) || !finite(layer.tailWidth, 0, 400) ||
        !finite(layer.tailBend ?? 0, -80, 80) || !finite(layer.tailX, -4096, 8192) || !finite(layer.tailY, -4096, 8192)) fail();
      if (isRevealed(layer)) sequence.add(layer.id);
    }
    if (page.order.length !== sequence.size || page.order.some(key => !sequence.delete(key))) fail();
  }
  return bundle;
}

function cache(method, value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('zenwu-comic-editor', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('projects');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('projects', method === 'put' ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('projects');
      const request = method === 'put' ? store.put(value, 'current') : store.get('current');
      transaction.oncomplete = () => { db.close(); resolve(request.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

export const readCache = () => cache('get');
export const writeCache = value => cache('put', value);

function sampleArt(scene) {
  const canvas = makeCanvas(800, 520);
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, 520);
  sky.addColorStop(0, scene ? '#191f31' : '#343047');
  sky.addColorStop(1, scene ? '#674743' : '#cc795b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 800, 520);
  ctx.fillStyle = scene ? '#b98165' : '#f2b382';
  ctx.beginPath();
  ctx.arc(scene ? 640 : 182, scene ? 235 : 185, scene ? 58 : 105, 0, Math.PI * 2);
  ctx.fill();
  for (let band = 0; band < 4; band++) {
    ctx.fillStyle = ['#624a57', '#49394a', '#362a3c', '#252333'][band];
    ctx.beginPath();
    ctx.moveTo(0, 520);
    for (let x = 0; x <= 800; x += 25) {
      const y = 270 + band * 53 + Math.sin(x / 75 + band + scene) * (25 + band * 4) +
        Math.cos(x / 35 - band) * (10 + band * 2);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(800, 520);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#201e2a';
  const buildings = [[10, 360, 93, 160], [76, 391, 73, 129], [155, 430, 98, 90],
    [517, 401, 56, 119], [572, 373, 76, 147], [653, 425, 48, 95], [706, 365, 94, 155]];
  for (const [x, y, w, h] of buildings) {
    ctx.fillStyle = '#24212e';
    ctx.fillRect(x, y, w, h);
    for (let row = y + 19; row < y + h - 10; row += 23) {
      for (let col = x + 10; col < x + w - 10; col += 15) {
        if ((col + row) % 7 > 2) {
          ctx.fillStyle = (col + row) % 3 ? '#c38d64' : '#865855';
          ctx.fillRect(col, row, 5, 7);
        }
      }
    }
  }

  if (scene) {
    ctx.fillStyle = '#211c26';
    ctx.beginPath();
    ctx.moveTo(132, 520);
    ctx.bezierCurveTo(159, 341, 265, 358, 291, 320);
    ctx.bezierCurveTo(244, 245, 280, 124, 389, 122);
    ctx.bezierCurveTo(493, 121, 525, 233, 475, 318);
    ctx.bezierCurveTo(510, 352, 618, 354, 665, 520);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#9c695e';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(299, 311);
    ctx.bezierCurveTo(259, 226, 294, 145, 389, 135);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(319, 369);
    ctx.lineTo(374, 424);
    ctx.lineTo(467, 367);
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#302635';
    ctx.lineWidth = 5;
    for (const x of [59, 118, 702, 739]) {
      ctx.beginPath();
      ctx.moveTo(x, 353);
      ctx.lineTo(x + 11, 200);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(70, 202);
    ctx.bezierCurveTo(280, 278, 515, 302, 750, 201);
    ctx.stroke();
  }
  ctx.globalAlpha = .20;
  for (let i = 0; i < 3500; i++) {
    const x = (i * 23681 % 8000) / 10;
    const y = (i * 9209 % 5201) / 10;
    ctx.fillStyle = i % 2 ? '#ffd3a2' : '#18131a';
    ctx.fillRect(x, y, 1.4, 1.4);
  }
  return canvas.toDataURL('image/png');
}

export function demoProject() {
  const project = makeProject();
  const page = project.pages[0];
  page.name = '暮色 · 示例页';
  const first = id('art');
  const second = id('art');
  const images = { [first]: sampleArt(0), [second]: sampleArt(1) };
  const a = makeImage(first, '黄昏街景', 34, 34, 832, 518);
  const b = makeImage(second, '街口剪影', 34, 510, 832, 655);
  a.corners = [[0, 0], [1, 0], [1, .86], [0, 1]];
  b.corners = [[0, .103], [1, 0], [1, 1], [0, 1]];
  const one = makeBubble(73, 113, 316, 132);
  const two = makeBubble(520, 824, 313, 143);
  Object.assign(one, { name: '天快黑了', texts: { zh_CN: '天快黑了。', en: 'It’s getting dark.' }, tailX: 281, tailY: 163 });
  Object.assign(two, {
    name: '再等一下', texts: { zh_CN: '再等一下。\n她说过会来的。', en: 'Wait a little longer.\nShe said she’d come.' },
    shape: 'inset', tail: 'left', tailAnchor: 45, tailX: -64, tailY: 54
  });
  page.layers.push(a, b, one, two);
  page.order.push(one.id, two.id);
  return { project, data: images };
}
