import { openTranslation } from './translate.js?v=lang1';
import { openMovie, nameNew, sortText } from './motion.js?v=lang1';
import { clamp, drawPage, imagePath, panelCorners } from './render.js?v=lang1';
import { layerCorners, projectPoint, snapCorners, snapGuides } from './alignment.js';
import { bubbleGeometry, bubblePath, keepTailOutside, moveTailBend, moveTailRoot, moveTailWidth } from './bubble.js';
import { builtInFont, layoutFor, readTextStyle, textDefaults, textRanges } from './typography.js?v=lang1';
import { download, gamePackage, pagePng } from './export.js?v=lang1';
import { gestureAnchor, imageTransform, transformImage } from './image-content.js';
import {
  demoProject, id, isRevealed, loadFont, loadImage, localePattern, makeBubble, makeImage, makePage,
  makeProject, makeText, pack, readCache, readData, validate, writeCache
} from './project.js?v=lang1';

const $ = key => document.getElementById(key);
const canvas = $('page-canvas');
const canvasArea = $('canvas-area');
const editor = document.querySelector('.editor');
const topbar = document.querySelector('.topbar');
const workspace = document.querySelector('.workspace');
const drawerLayout = matchMedia('(max-width: 1024px), (any-pointer: coarse)');
let drawer = null;
let drawerTrigger = null;
const ctx = canvas.getContext('2d');
const data = new Map();
const images = new Map();
const loadedFonts = new Map();
const past = [];
const future = [];
let project;
let pageId;
let selection = [];
let multiSelect = false;
let cornerSnap = true;
try {
  cornerSnap = localStorage.getItem('comic-corner-snap') !== 'off';
} catch {
  // Keep alignment available when local storage is disabled.
}
const openDetails = new Set();
let locale;
let drag;
let imageEditId = null;
let imageGesture = null;
let wheelEdit = null;
let manualSaveTimer;
let busy = false;

const currentPage = () => project.pages.find(page => page.id === pageId) || project.pages[0];
const activeLayer = () => currentPage().layers.find(layer => layer.id === selection.at(-1));
function selectedImage() {
  if (selection.length !== 1) return null;
  const layer = activeLayer();
  return layer?.kind === 'image' ? layer : null;
}
const editingImage = () => imageEditId ? selectedImage() : null;
const selectedLayers = () => selection.map(key => currentPage().layers.find(layer => layer.id === key)).filter(Boolean);
const setSelection = key => { selection = key ? [key] : []; };
const status = message => { $('status').textContent = message; };
const snapshot = () => structuredClone({ project, pageId, selection, locale });
const labelFor = language => {
  const names = { zh_CN: '简体中文', zh_TW: '繁體中文', en: 'English', ja: '日本語', ko: '한국어' };
  return names[language] || language;
};

function autoSave() {
  clearTimeout(manualSaveTimer);
  manualSaveTimer = setTimeout(async () => {
    try {
      await writeCache(pack(project, data));
    } catch {
      status('浏览器自动保存不可用，请下载工程文件。');
    }
  }, 500);
}

function remember(previous) {
  wheelEdit = null;
  past.push(previous);
  if (past.length > 60) past.shift();
  future.length = 0;
  autoSave();
}

function change(update, message) {
  remember(snapshot());
  update();
  if (message) status(message);
  render();
}

function restore(state) {
  wheelEdit = null;
  ({ project, pageId, selection, locale } = state);
  autoSave();
  render();
}

function undo() {
  if (busy || drag || imageGesture || !past.length) return;
  future.push(snapshot());
  restore(past.pop());
  status('已撤销');
}

function redo() {
  if (busy || drag || imageGesture || !future.length) return;
  past.push(snapshot());
  restore(future.pop());
  status('已重做');
}

function chooseLayer(layerId, toggle = false) {
  if (toggle && layerId) {
    selection = selection.includes(layerId) ? selection.filter(key => key !== layerId) : [...selection, layerId];
  } else setSelection(layerId);
  render();
}

function choosePage(page) {
  pageId = page.id;
  setSelection(null);
  render();
}

function makeNode(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function button(label, fn, className, ariaLabel) {
  const element = makeNode('button', className, label);
  element.type = 'button';
  if (ariaLabel) element.setAttribute('aria-label', ariaLabel);
  element.addEventListener('click', fn);
  return element;
}

function entry(label, kind, current, onClick) {
  const element = button('', onClick, 'entry');
  element.setAttribute('aria-current', String(current));
  element.title = label;
  element.append(makeNode('span', 'item-kind', kind), makeNode('span', '', label));
  return element;
}

function shiftList(list, index, direction) {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
}

function removeLayers(ids = selection) {
  if (busy || drag || imageGesture || !ids.length) return;
  const removed = new Set(ids);
  change(() => {
    const page = currentPage();
    page.layers = page.layers.filter(l => !removed.has(l.id));
    page.order = page.order.filter(id => !removed.has(id));
    selection = selection.filter(id => !removed.has(id));
  }, '已删除 ' + removed.size + ' 层，可以撤销。');
}

function trashButton(label, action) {
  const control = button('', action, 'remove-layer', label);
  control.title = label;
  control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>';
  return control;
}

function renderLists() {
  const page = currentPage();
  const current = activeLayer();
  const currentIndex = page.layers.indexOf(current);
  const pageIndex = project.pages.indexOf(page);
  $('pages').replaceChildren(...project.pages.map((item, index) =>
    entry(item.name, String(index + 1).padStart(2, '0'), item === page, () => choosePage(item))));
  $('layers').replaceChildren(...[...page.layers].reverse().map(item => {
    const kind = { image: '分镜', bubble: '气泡', text: '文字' }[item.kind];
    const itemEntry = entry(item.name, kind, selection.includes(item.id),
      event => chooseLayer(item.id, multiSelect || event.shiftKey));
    if (selection.length > 1 && item === current) itemEntry.dataset.primary = 'true';
    itemEntry.dataset.layer = item.id;
    const row = makeNode('div', 'layer-row');
    row.append(itemEntry, trashButton('删除' + item.name, () => removeLayers([item.id])));
    return row;
  }));
  if (!page.layers.length) $('layers').append(makeNode('p', 'empty', '导入图片或添加气泡。'));
  $('layer-count').textContent = page.layers.length + ' 层';
  $('delete-layer').disabled = !current;
  $('multi-select').setAttribute('aria-pressed', String(multiSelect));
  const canMove = direction => selection.length === 1 && page.layers[currentIndex + direction] &&
    (current.kind === 'image') === (page.layers[currentIndex + direction].kind === 'image');
  $('layer-front').disabled = !canMove(1);
  $('layer-back').disabled = !canMove(-1);
  $('delete-page').disabled = project.pages.length < 2;
  $('page-up').disabled = pageIndex <= 0;
  $('page-down').disabled = pageIndex >= project.pages.length - 1;
  $('sync-order').disabled = page.order.length < 2;
  $('dialogue-order').replaceChildren(...page.order.map((key, index) => {
    const item = page.layers.find(layer => layer.id === key);
    const row = makeNode('li', 'order-row');
    const up = button('↑', () => change(() => shiftList(page.order, index, -1)), '', '对白上移');
    const down = button('↓', () => change(() => shiftList(page.order, index, 1)), '', '对白下移');
    up.disabled = index === 0;
    down.disabled = index === page.order.length - 1;
    const title = item.texts[locale] || item.texts[project.locales[0]] || item.name;
    const dialogueEntry = entry(title, String(index + 1), item === current, () => chooseLayer(item.id));
    dialogueEntry.dataset.dialogue = item.id;
    row.append(dialogueEntry, up, down);
    return row;
  }));
  if (!page.order.length) $('dialogue-order').append(makeNode('li', 'empty', '本页还没有对白。'));
}

function field(label, input) {
  const node = makeNode('label', 'field');
  input.setAttribute('aria-label', label);
  node.append(makeNode('span', '', label), input);
  return node;
}

function inputField(target, key, title, type, min, max, fallback) {
  const input = makeNode(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  if (type === 'number') {
    input.min = min;
    input.max = max;
  } else if (type !== 'color') {
    input.maxLength = type === 'textarea' ? 4000 : 80;
  }
  input.value = target[key] ?? fallback ?? '';
  input.dataset.property = key;
  let firstEdit;
  if (type === 'textarea') {
    input.id = 'text-content';
    input.addEventListener('input', () => {
      if (!firstEdit) {
        remember(snapshot());
        firstEdit = true;
        $('undo').disabled = false;
        $('redo').disabled = true;
      }
      target[key] = input.value;
      autoSave();
      draw();
    });
  }
  input.addEventListener('change', () => {
    const value = type === 'number' ? clamp(Math.round(input.valueAsNumber || 0), min, max) : input.value;
    if (!firstEdit && target[key] === value) return;
    if (!firstEdit) remember(snapshot());
    firstEdit = false;
    target[key] = value;
    if (type === 'number') input.value = value;
    const layer = activeLayer();
    if (layer) {
      const layerEntry = $('layers').querySelector('[data-layer="' + layer.id + '"]');
      const dialogueEntry = $('dialogue-order').querySelector('[data-dialogue="' + layer.id + '"]');
      if (layerEntry) layerEntry.lastElementChild.textContent = layerEntry.title = layer.name;
      if (dialogueEntry) {
        dialogueEntry.lastElementChild.textContent = dialogueEntry.title =
          layer.texts[locale] || layer.texts[project.locales[0]] || layer.name;
      }
    }
    $('undo').disabled = false;
    $('redo').disabled = true;
    draw();
  });
  return field(title, input);
}

function options(pairs) {
  return pairs.map(([key, label]) => {
    const option = makeNode('option', '', label);
    option.value = key;
    return option;
  });
}

function selectField(target, key, title, pairs, after, fallback) {
  const choose = makeNode('select');
  choose.replaceChildren(...options(pairs));
  choose.dataset.property = key;
  choose.value = target[key] ?? fallback;
  choose.addEventListener('change', () => change(() => {
    target[key] = choose.value;
    after?.();
  }));
  return field(title, choose);
}

function grid(...children) {
  const wrapper = makeNode('div', 'field-grid');
  wrapper.append(...children);
  return wrapper;
}

function checkField(title, checked, onChange) {
  const input = makeNode('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const label = field(title, input);
  label.classList.add('check');
  label.prepend(input);
  return label;
}

function details(title, ...contents) {
  const node = makeNode('details', 'inspector-details');
  node.open = openDetails.has(title);
  node.addEventListener('toggle', () => {
    if (!node.isConnected) return;
    if (node.open) openDetails.add(title);
    else openDetails.delete(title);
  });
  node.append(makeNode('summary', '', title), ...contents);
  return node;
}

function renderTextInspector(inspector, current) {
  const style = layoutFor(current,locale);
  const target = locale === project.locales[0] && !current.layouts?.[locale] ? current : new Proxy(style,{
    set(obj,key,value) {
      obj[key] = value;
      current.layouts ??= {};
      current.layouts[locale] = obj;
      return true;
    }
  });
  const textProp = (key, title, type = 'number') => {
    const [min, max] = textRanges[key] || [];
    return inputField(target, key, title, type, min, max, style[key]);
  };
  const set = (key, value) => change(() => { target[key] = value; });
  const format = makeNode('div', 'format-buttons');
  for (const [key, label] of [['bold', '加粗'], ['italic', '斜体'], ['underline', '下划线'], ['strike', '删除线']]) {
    const control = button(({bold:'B', italic:'I', underline:'U', strike:'S'})[key], () => set(key, !style[key]), key, label);
    control.title = label;
    control.setAttribute('aria-pressed', String(style[key]));
    format.append(control);
  }
  const translation = inputField(current.texts, locale, labelFor(locale) + (current.kind === 'text' ? '文字' : '对白'), 'textarea');
  if (locale !== project.locales[0]) translation.querySelector('textarea').placeholder = '留空时使用默认语言';
  const fontOptions = [['', '系统默认'], [builtInFont.id, builtInFont.name],
    ...Object.entries(project.fonts).map(([key, font]) => [key, font.name])];
  inspector.append(translation,
    selectField(target, 'font', '字体', fontOptions), format,
    grid(textProp('fontSize', '字号'), textProp('textColor', '文字颜色', 'color')),
    grid(selectField(target, 'align', '水平对齐', [['left', '靠左'], ['center', '居中'], ['right', '靠右']]),
      selectField(target, 'vAlign', '垂直对齐', [['top', '靠上'], ['middle', '居中'], ['bottom', '靠下']], null, style.vAlign)),
    grid(textProp('tracking', '字距'), textProp('lineHeight', '行距 %')),
    grid(checkField('竖排', style.vertical, checked => set('vertical', checked)),
      checkField('自动缩小适配', style.autoFit, checked => set('autoFit', checked))),
    checkField('符号居中', style.centerSymbols, checked => set('centerSymbols', checked)),
    selectField(target, 'columns', '竖排列序', [['rtl','从右往左'],['ltr','从左往右']], null, 'rtl'),
    details('文字效果', grid(textProp('padding', '文字内边距'), textProp('textOpacity', '文字不透明度 %')),
      grid(textProp('textStroke', '文字描边颜色', 'color'), textProp('textStrokeWidth', '文字描边宽度')),
      grid(textProp('shadowColor', '文字阴影颜色', 'color'), textProp('shadowBlur', '阴影模糊')),
      grid(textProp('shadowX', '阴影偏移 X'), textProp('shadowY', '阴影偏移 Y'))));
}

let tool = null;
let dockLayer = null;
function syncDockLayout() {
  const mobile = drawerLayout.matches;
  $('paper-menu').hidden = !mobile;
  $('page-menu').open = !mobile;
  const paper = $('paper-settings');
  if (mobile) {
    $('paper-menu').lastElementChild.append(paper);
    $('popover').append($('inspector'));
  } else {
    $('left-drawer').append(paper, $('inspector'));
  }
  showTool(null);
}

// Each menu exposes the original inspector inputs, preserving undo and live editing.
function toggleMirror(layer, key) {
  const offset = key === 'flipX' ? 'offsetX' : 'offsetY';
  change(() => {
    layer[key] = !layer[key];
    // Reflect the current crop around the frame center, keeping drag axes screen-oriented.
    layer[offset] = -layer[offset];
  });
}

const groups = {
  replace: ['替换分镜图片', 'M12 4H3v16h18V10M3 17l6-6 5 5 3-3 4 4M15 6h7m-3-3 3 3-3 3'],
  flipX: ['水平翻转', 'M12 2v20M9 5L2 19h7zM15 5l7 14h-7z'],
  flipY: ['垂直翻转', 'M2 12h20M5 9L19 2v7zM5 15l14 7v-7z'],
  content: ['编辑文字', 'M4 5h10M4 10h6M4 15h3M10 20l1-4 9-9 3 3-9 9z'],
  size: ['字号', 'M2 6h12M8 6v14M15 11h7M18.5 11v9M5 20h6', 'fontSize'],
  ink: ['文字颜色', 'M6 16l6-13 6 13M8 12h8M3 21h18', 'textColor'],
  face: ['字体', 'Aa', 'font'],
  fill: ['底色', 'M4 2l13 13M10 5l-8 8 8 8 8-8zM21 16q-4 6 0 6t0-6', 'fill'],
  border: ['边框', 'M3 4h18v16H3zM7 8h10v8H7z', 'stroke strokeWidth'],
  shape: ['气泡形状', 'M8 4h8a6 6 0 016 6v2a6 6 0 01-6 6H9l-5 4 1-5A6 6 0 012 12v-2a6 6 0 016-6z', 'shape corner'],
  tail: ['气泡尾巴', 'M2 4h6Q8 14 20 21Q14 10 15 4h7', 'tail tailAnchor tailWidth tailX tailY tailBend'],
  align: ['排版与对齐', 'M3 5h18M6 10h12M3 15h18M6 20h12', 'align vAlign columns'],
  space: ['字距与行距', 'M3 6h18M3 18h18M9 10l-3 2 3 2M15 10l3 2-3 2M6 12h12', 'tracking lineHeight'],
  effect: ['文字效果', 'M10 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2zM19 2v6M16 5h6'],
  crop: ['图片缩放与裁切', 'M3 2v16h18M1 6h16v16M10 14L22 2M16 2h6v6', 'zoom offsetX offsetY fit'],
  move: ['调整框内图片', 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3'],
  rotate: ['旋转', 'M4 10a8 8 0 118 10M4 4v6h6', 'rotation'],
  geometry: ['位置与尺寸', 'M3 3h18v18H3zM7 17L17 7M11 7h6v6M7 11v6h6', 'x y w h'],
  more: ['全部属性', '•••']
};

function showTool(key) {
  tool = key;
  $('popover').hidden = !key;
  for (const item of $('dock').children) {
    if (item.dataset.tool) item.setAttribute('aria-expanded', String(item.dataset.tool === key));
  }
  if (!key) return;
  const [title,, properties = ''] = groups[key];
  const panel = $('inspector');
  $('tool-title').textContent = key === 'more' ? panel.querySelector('h2').textContent : title;
  for (const field of panel.querySelectorAll('.field')) {
    const input = field.querySelector('input,textarea,select');
    field.hidden = !(key === 'more' || (key === 'content' && input.id === 'text-content') ||
      (key === 'align' && input.type === 'checkbox') || (key === 'effect' && field.closest('details')) ||
      (input.id !== 'text-content' && properties.split(' ').includes(input.dataset.property)));
  }
  for (const node of panel.children) {
    node.hidden = node.matches('.section-heading') ||
      (key !== 'more' && !node.matches('.field:not([hidden])') && !node.querySelector('.field:not([hidden])') &&
      !(key === 'crop' && node.matches('button,p')));
    if (key === 'effect' && node.matches('details')) node.open = true;
  }
  $('popover').scrollTop = 0;
}

// A preset is a text-free bubble template. Only style fields may be applied.
function bubbleStyle(source) {
  const style = {columns:'rtl', tailBend:0, seconds:1.5, effect:'pop', ...readTextStyle(source)};
  const keys = ['w','h','shape','fill','stroke','strokeWidth','textColor','font','fontSize',
    'align','padding','corner','tail','tailAnchor','tailWidth','tailBend','tailX','tailY',
    'columns','seconds','effect',...Object.keys(textDefaults)];
  return Object.fromEntries(keys.map(key => [key,style[key]]));
}

function togglePresets(open) {
  $('preset-panel').hidden = !open;
  $('presets').setAttribute('aria-expanded', String(open));
}

function insertBubble(source, duplicate) {
  const page = currentPage();
  const layer = makeBubble(0,0,source.w,source.h);
  Object.assign(layer,bubbleStyle(source));
  if (duplicate) {
    layer.texts = structuredClone(source.texts);
    if (source.layouts) layer.layouts = structuredClone(source.layouts);
  }
  const offset = (start,size,limit) => {
    if (!duplicate) return Math.round((limit-size)/2);
    const step = Math.max(18,Math.round(limit*.04));
    return clamp(start + (start+size+step > limit ? -step : step),-8192,8192);
  };
  layer.x = offset(source.x,source.w,page.width);
  layer.y = offset(source.y,source.h,page.height);
  nameNew(page,layer);
  page.layers.push(layer);
  page.order.push(layer.id);
  return layer.id;
}

function bubbleTargets() {
  return selectedLayers().filter(l => l.kind === 'bubble');
}

function renderPresets() {
  const targets = bubbleTargets();
  const presets = project.bubblePresets || [];
  $('bubble-actions').hidden = !targets.length && (selection.length > 0 || !presets.length);
  $('duplicate').hidden = !targets.length;
  $('save-style').disabled = targets.length !== 1;
  togglePresets(false);
  const strip = $('preset-strip'), list = $('preset-list');
  strip.replaceChildren();
  list.replaceChildren();
  for (const preset of presets) {
    const create = () => change(() => setSelection(insertBubble(preset,false)));
    const apply = () => {
      if (!targets.length) return create();
      change(() => {
        for (const layer of targets) {
          const style = bubbleStyle(preset);
          if (locale !== project.locales[0] || layer.layouts?.[locale]) {
            layer.layouts ??= {};
            layer.layouts[locale] = layoutFor(preset,locale);
            for (const key of Object.keys(layer.layouts[locale])) delete style[key];
          }
          Object.assign(layer,style);
        }
      });
    };
    const chip = () => {
      const b = button('',apply,'preset-chip',preset.name);
      const swatch = makeNode('i');
      Object.assign(swatch.style,{backgroundColor:preset.fill,borderColor:preset.stroke,
        borderRadius:preset.shape === 'ellipse' ? '50%' : preset.shape === 'square' ? '0' : '5px'});
      b.append(swatch,makeNode('span','',preset.name));
      return b;
    };
    strip.append(chip());
    const row = makeNode('div');
    row.append(chip(),button('＋',create,'','用预设新建气泡'),
      trashButton('删除预设'+preset.name,() => change(() => presets.splice(presets.indexOf(preset),1))));
    list.append(row);
  }
}

function bindPresets() {
  on('presets','click',() => togglePresets($('preset-panel').hidden));
  on('save-style','click',() => {
    const [source] = bubbleTargets();
    if (!source) return;
    const label = prompt('气泡预设名称','预设'+((project.bubblePresets?.length || 0)+1))?.trim().slice(0,32);
    if (!label) return;
    const existing = project.bubblePresets?.find(p => p.name === label);
    if (existing && !confirm('覆盖同名预设？')) return;
    change(() => {
      const preset = {...makeBubble(0,0,source.w,source.h),...bubbleStyle(source),...layoutFor(source,locale),name:label};
      project.bubblePresets ??= [];
      if (existing) project.bubblePresets.splice(project.bubblePresets.indexOf(existing),1);
      project.bubblePresets.unshift(preset);
    });
    $('preset-strip').scrollLeft = 0;
  });
  on('duplicate','click',() => {
    const targets = bubbleTargets();
    if (targets.length) change(() => { selection = targets.map(l => insertBubble(l,true)); });
  });
  document.addEventListener('pointerdown',e => {
    if (!e.target.closest('#bubble-actions')) togglePresets(false);
  });
}

function renderDock() {
  const dock = $('dock');
  const layer = activeLayer();
  dock.hidden = !drawerLayout.matches || !layer;
  if (dock.hidden || dockLayer !== layer) {
    showTool(null);
    dock.scrollLeft = 0;
    dockLayer = layer;
  }
  if (dock.hidden) return;
  const trash = trashButton('删除选中图层', () => removeLayers());
  if (selection.length > 1) {
    showTool(null);
    dock.setAttribute('aria-label', '多选操作');
    dock.replaceChildren(trash);
    return;
  }
  const order = {
    bubble: 'content size ink fill border tail shape format face align space effect geometry more',
    text: 'content size face ink format align space effect rotate geometry more',
    image: 'move replace crop flipX flipY border geometry rotate more'
  };
  const buttons = [];
  for (const key of order[layer.kind].split(' ')) {
    if (key === 'format') {
      buttons.push(...$('inspector').querySelectorAll('.format-buttons button'));
      continue;
    }
    const mirror = key === 'flipX' || key === 'flipY';
    const [title, icon] = groups[key];
    const item = button('', () => {
      if (key === 'replace') return pickReplacement();
      if (mirror) { showTool(null); return toggleMirror(layer, key); }
      if (key === 'move') { showTool(null); return $('edit-image').click(); }
      showTool(tool === key ? null : key);
      if (tool === 'content') $('text-content').focus();
    }, '', title);
    item.title = title;
    if (icon.startsWith('M')) item.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icon + '"/></svg>';
    else item.textContent = icon;
    if (key === 'move') item.setAttribute('aria-pressed', String(imageEditId === layer.id));
    else if (mirror) item.setAttribute('aria-pressed', String(Boolean(layer[key])));
    else if (key !== 'replace') item.dataset.tool = key;
    buttons.push(item);
  }
  dock.setAttribute('aria-label', $('inspector').querySelector('h2').textContent);
  dock.replaceChildren(...buttons, trash);
  showTool(tool);
}

function renderInspector() {
  const current = activeLayer();
  const inspector = $('inspector');
  const heading = makeNode('div', 'section-heading');
  const names = { bubble: '气泡属性', text: '文字属性', image: '分镜属性' };
  heading.append(makeNode('h2', '', selection.length === 1 ? names[current.kind] : '图层属性'));
  inspector.replaceChildren(heading);
  if (!current || selection.length > 1) {
    inspector.append(makeNode('p', 'empty', selection.length > 1 ? '可一起拖动，开启边角对齐可吸附其他图层。' : '在画布或图层列表中选中一层。'));
    return;
  }

  const prop = (key, title, min, max) => inputField(current, key, title, 'number', min, max);
  inspector.append(inputField(current, 'name', '图层名称', 'text'),
    grid(prop('x', 'X', -8192, 8192), prop('y', 'Y', -8192, 8192)),
    grid(prop('w', '宽度', 24, 4096), prop('h', '高度', 24, 4096)));

  if (current.kind === 'image') {
    inspector.append(button('替换分镜图片', pickReplacement, 'wide'), grid(prop('rotation', '旋转 °', -180, 180), prop('zoom', '图片缩放 %', 10, 500)),
      grid(prop('offsetX', '裁切偏移 X', -8192, 8192), prop('offsetY', '裁切偏移 Y', -8192, 8192)),
      grid(...['flipX', 'flipY'].map(key => checkField(groups[key][0], Boolean(current[key]), () => toggleMirror(current, key)))),
      selectField(current, 'fit', '填充方式', [['cover', '填满裁切框'], ['contain', '显示整张图片']]),
      grid(inputField(current, 'stroke', '边框颜色', 'color'), prop('strokeWidth', '边框宽度', 0, 40)),
      makeNode('p', 'empty', '拖动四个控制点可调整分镜边缘。'),
      button('重置裁切框', () => change(() => { current.corners = panelCorners.map(point => [...point]); }), 'wide'));
    return;
  }

  renderTextInspector(inspector, current);
  if (current.kind === 'text') {
    inspector.append(prop('rotation', '旋转 °', -180, 180),
      checkField('加入游戏对白顺序', current.reveal, reveal => change(() => {
        current.reveal = reveal;
        const page = currentPage();
        if (reveal) page.order.push(current.id);
        else page.order = page.order.filter(key => key !== current.id);
      })));
    return;
  }

  inspector.append(selectField(current, 'shape', '气泡形状', [['rounded', '外凸圆角'], ['inset', '内凹圆角'], ['square', '直角'], ['ellipse', '椭圆']]),
    grid(prop('corner', '圆角大小', 0, 400), prop('strokeWidth', '描边宽度', 0, 40)),
    grid(inputField(current, 'fill', '底色', 'color'), inputField(current, 'stroke', '描边颜色', 'color')),
    selectField(current, 'tail', '尾巴位置', [['bottom', '下'], ['top', '上'], ['left', '左'], ['right', '右'], ['none', '无']], () => setTailTip(current)));
  if (current.tail !== 'none') {
    inspector.append(grid(prop('tailAnchor', '尾巴起点 %', 0, 100), prop('tailWidth', '尾巴宽度', 0, 400)),
      grid(prop('tailX', '尾尖 X', -4096, 8192), prop('tailY', '尾尖 Y', -4096, 8192)),
      inputField(current, 'tailBend', '尾巴弯曲', 'number', -80, 80, 0),
      makeNode('p', 'empty', '在画布拖动尾根、尾尖、宽度或弯曲控制点。'));
  }
}

function setTailTip(layer) {
  const { tail, w, h } = layer;
  layer.tailX = tail === 'left' ? -50 : tail === 'right' ? w + 50 : Math.round(w * .82);
  layer.tailY = tail === 'top' ? -50 : tail === 'bottom' ? h + 50 : Math.round(h * .82);
}

function render() {
  const page = currentPage();
  renderLists();
  $('language').replaceChildren(...options(project.locales.map(key => [key, labelFor(key)])));
  $('language').value = locale;
  $('quick-locale').replaceChildren(...options(project.locales.map(key => [key,labelFor(key)])));
  $('quick-locale').value = locale;
  $('page-name').value = page.name;
  $('page-summary').textContent = page.name;
  $('language-summary').textContent = labelFor(locale);
  $('page-width').value = page.width;
  $('page-height').value = page.height;
  $('page-color').value = page.color;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  $('corner-snap').setAttribute('aria-pressed', String(cornerSnap));
  $('dimensions').textContent = page.width + ' × ' + page.height + ' px';
  renderInspector();
  renderDock();
  renderPresets();
  updateImageTools();
  draw();
}

function updateImageTools() {
  const layer = selectedImage();
  if (layer?.id !== imageEditId) imageEditId = null;
  const editing = Boolean(imageEditId);
  $('edit-image').disabled = !layer;
  $('edit-image').setAttribute('aria-pressed', String(editing));
  $('image-tools').hidden = !editing;
  canvas.classList.toggle('is-editing-image', editing);
  canvas.setAttribute('aria-label', editing ? '拖动框内图片，使用滚轮或双指缩放' : '拖动图层移动，拖动控制点调整形状');
  if (editing) updateImageValues(layer);
}

function updateImageValues(layer) {
  $('image-zoom-value').textContent = layer.zoom + '%';
  $('image-zoom-out').disabled = layer.zoom <= 10;
  $('image-zoom-in').disabled = layer.zoom >= 500;
  for (const key of ['zoom', 'offsetX', 'offsetY']) {
    const control = $('inspector').querySelector('[data-property="' + key + '"]');
    if (control && control !== document.activeElement) control.value = layer[key];
  }
}

function layerPoint(layer, x, y) {
  const angle = -(layer.rotation || 0) * Math.PI / 180;
  const dx = x - layer.x;
  const dy = y - layer.y;
  return [dx * Math.cos(angle) - dy * Math.sin(angle), dx * Math.sin(angle) + dy * Math.cos(angle)];
}

function handles(layer) {
  if (layer.kind === 'image') {
    return layer.corners.map(([x, y], key) => ({ key, point: projectPoint(layer, x * layer.w, y * layer.h) }))
      .concat({ key: 'size', point: projectPoint(layer, layer.w, layer.h / 2) });
  }
  const points = [{ key: 'size', point: projectPoint(layer, layer.w, layer.h) }];
  if (layer.kind === 'bubble' && layer.tail !== 'none') {
    const geometry = bubbleGeometry(layer);
    for (const key of ['root', 'tip', 'width', 'bend']) {
      points.push({ key: 'tail-' + key, point: projectPoint(layer, ...geometry[key]) });
    }
  }
  return points;
}

function draw() {
  if (!project) return;
  const page = currentPage();
  const gutter = drawerLayout.matches ? 12 : 34;
  const availableWidth = Math.max(1, canvasArea.clientWidth - gutter);
  const availableHeight = Math.max(1, canvasArea.clientHeight - gutter);
  const scale = Math.min(availableWidth / page.width, availableHeight / page.height);
  const width = Math.max(1, Math.round(scale * page.width));
  const height = Math.max(1, Math.round(scale * page.height));
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(width * density);
  const pixelHeight = Math.round(height * density);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
  }
  ctx.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);
  drawPage(ctx, page, project, images, { locale });
  for (const layer of selectedLayers()) drawSelection(layer, scale);
  if (drag?.guides?.length) drawGuides(drag.guides, scale);
}

function drawGuides(guides, scale) {
  ctx.save();
  ctx.lineWidth = 1.5 / scale;
  ctx.strokeStyle = '#007f92';
  ctx.fillStyle = '#007f92';
  ctx.setLineDash([5 / scale, 4 / scale]);
  for (const { axis, source, target } of guides) {
    const coordinate = target[axis];
    const start = Math.min(source[1 - axis], target[1 - axis]) - 16 / scale;
    const end = Math.max(source[1 - axis], target[1 - axis]) + 16 / scale;
    ctx.beginPath();
    ctx.moveTo(...(axis === 0 ? [coordinate, start] : [start, coordinate]));
    ctx.lineTo(...(axis === 0 ? [coordinate, end] : [end, coordinate]));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(...target, 2.5 / scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSelection(layer, scale) {
  ctx.beginPath();
  layerCorners(layer).forEach((position, index) => {
    if (index) ctx.lineTo(...position);
    else ctx.moveTo(...position);
  });
  ctx.closePath();
  const editing = layer.id === imageEditId;
  ctx.lineWidth = 1.5 / scale;
  ctx.strokeStyle = '#fff1ce';
  ctx.stroke();
  ctx.setLineDash([5 / scale, 4 / scale]);
  ctx.strokeStyle = editing ? '#126f7c' : '#d65a30';
  ctx.stroke();
  ctx.setLineDash([]);
  if (editing || selection.length > 1) return;
  const controls = handles(layer);
  const tail = new Map(controls.filter(({ key }) => String(key).startsWith('tail-'))
    .map(({ key, point }) => [key.slice(5), point]));
  if (tail.size) {
    ctx.save();
    ctx.setLineDash([3 / scale, 3 / scale]);
    ctx.strokeStyle = '#126f7c';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    ctx.moveTo(...tail.get('root'));
    ctx.lineTo(...tail.get('bend'));
    ctx.lineTo(...tail.get('tip'));
    ctx.stroke();
    ctx.restore();
  }

  for (const { key, point: [x, y] } of controls) {
    const r = 5 / scale;
    if (String(key).startsWith('tail-')) {
      ctx.save();
      ctx.lineWidth = 1.4 / scale;
      ctx.strokeStyle = '#126f7c';
      ctx.fillStyle = key === 'tail-tip' ? '#126f7c' : '#fffdf4';
      ctx.beginPath();
      if (key === 'tail-root') {
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.closePath();
      } else if (key === 'tail-width') ctx.rect(x - r, y - r, r * 2, r * 2);
      else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      continue;
    }
    ctx.fillStyle = key === 'size' ? '#aa3e23' : '#fff7e7';
    ctx.strokeStyle = '#aa3e23';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.strokeRect(x - r, y - r, r * 2, r * 2);
  }
}

function eventPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  const page = currentPage();
  return [(event.clientX - bounds.left) * page.width / bounds.width,
    (event.clientY - bounds.top) * page.height / bounds.height];
}

function layerContains(layer, x, y) {
  const [localX, localY] = layerPoint(layer, x, y);
  if (layer.kind === 'text') return localX >= 0 && localX <= layer.w && localY >= 0 && localY <= layer.h;
  ctx.save();
  ctx.resetTransform();
  const path = layer.kind === 'image' ? imagePath(layer) : bubblePath(bubbleGeometry(layer));
  const hit = ctx.isPointInPath(path, localX, localY);
  ctx.restore();
  return hit;
}

function hitLayer(x, y) {
  return [...currentPage().layers].reverse().find(layer => layerContains(layer, x, y));
}

function rebaseImageGesture() {
  imageGesture.origin = gestureAnchor(imageGesture.points);
  imageGesture.initial = imageTransform(imageGesture.layer);
}

function startImageGesture(event, layer, pagePoint) {
  if (!imageGesture) {
    imageGesture = { layer, points: new Map(), original: imageTransform(layer), before: snapshot() };
  }
  if (imageGesture.points.size >= 2) return;
  imageGesture.points.set(event.pointerId, layerPoint(layer, ...pagePoint));
  rebaseImageGesture();
  canvas.setPointerCapture(event.pointerId);
  canvas.style.cursor = 'grabbing';
}

function moveImageGesture(event) {
  if (!imageGesture?.points.has(event.pointerId)) return false;
  const { layer, points, origin, initial } = imageGesture;
  points.set(event.pointerId, layerPoint(layer, ...eventPoint(event)));
  const focus = gestureAnchor(points);
  const transform = transformImage(layer, initial, initial.zoom * focus.span / origin.span, origin.point, focus.point);
  Object.assign(layer, transform);
  updateImageValues(layer);
  draw();
  return true;
}

function endImageGesture(event, cancelled) {
  if (!imageGesture?.points.has(event.pointerId)) return false;
  const { layer, points, original, before } = imageGesture;
  points.delete(event.pointerId);
  if (!cancelled && points.size) {
    rebaseImageGesture();
    return true;
  }
  imageGesture = null;
  if (cancelled) {
    Object.assign(layer, original);
    for (const pointer of points.keys()) {
      if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    }
  } else if (Object.keys(original).some(key => layer[key] !== original[key])) remember(before);
  canvas.style.cursor = '';
  render();
  return true;
}

function nudgeImageZoom(factor) {
  const layer = editingImage();
  if (!layer || busy || imageGesture) return;
  const target = transformImage(layer, imageTransform(layer), layer.zoom * factor, [layer.w / 2, layer.h / 2]);
  if (target.zoom !== layer.zoom) change(() => Object.assign(layer, target));
}

canvas.addEventListener('wheel', event => {
  if (!project || busy || drag || imageGesture || !event.deltaY) return;
  const layer = editingImage();
  if (!layer || !layerContains(layer, ...eventPoint(event))) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
  const time = performance.now();
  const edit = wheelEdit?.id === layer.id && time - wheelEdit.time < 280
    ? wheelEdit : { id: layer.id, zoom: layer.zoom, before: null };
  edit.time = time;
  edit.zoom = clamp(edit.zoom * Math.exp(-clamp(event.deltaY * unit, -180, 180) * .0025), 10, 500);
  const target = transformImage(layer, imageTransform(layer), edit.zoom, layerPoint(layer, ...eventPoint(event)));
  if (target.zoom !== layer.zoom) {
    if (!edit.before) {
      edit.before = snapshot();
      remember(edit.before);
    }
    Object.assign(layer, target);
    $('undo').disabled = false;
    $('redo').disabled = true;
    updateImageValues(layer);
    draw();
  }
  wheelEdit = edit;
}, { passive: false });

canvas.addEventListener('pointerdown', event => {
  if (!project || busy || drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
  const [x, y] = eventPoint(event);
  const editing = editingImage();
  if (imageGesture || (editing && !event.shiftKey && layerContains(editing, x, y))) {
    startImageGesture(event, imageGesture?.layer || editing, [x, y]);
    return;
  }
  const current = activeLayer();
  const hitRadius = (event.pointerType === 'touch' ? 14 : 9) * currentPage().width / canvas.getBoundingClientRect().width;
  const handle = !editing && selection.length === 1 && current && handles(current).map(handle => ({
    ...handle, distance: Math.hypot(handle.point[0] - x, handle.point[1] - y)
  })).sort((a, b) => a.distance - b.distance).find(item => item.distance <= hitRadius);
  const layer = handle ? current : hitLayer(x, y);
  if (!layer) {
    chooseLayer(null);
    return;
  }
  if (event.shiftKey || (multiSelect && !selection.includes(layer.id))) {
    chooseLayer(layer.id, true);
    return;
  }
  if (!selection.includes(layer.id)) chooseLayer(layer.id);
  const group = selectedLayers().map(item => [item, structuredClone(item)]);
  const original = structuredClone(layer);
  const reference = currentPage().layers.filter(item => !selection.includes(item.id)).flatMap(layerCorners);
  // A dragged crop vertex can align with any fixed vertex in the same frame.
  if (layer.kind === 'image' && Number.isInteger(handle?.key)) {
    reference.push(...layerCorners(original).filter((_, i) => i !== handle.key));
  }
  drag = { layer, original, group, x, y, key: handle?.key ?? 'move', handle: handle?.point, reference,
    tail: layer.kind === 'bubble' && layer.tail !== 'none' ? bubbleGeometry(original) : null,
    before: snapshot(), pointer: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
  canvas.style.cursor = 'grabbing';
});

function dragSnap(points) {
  if (!cornerSnap) return { offset: [0, 0], matches: [] };
  const tolerance = 7 * currentPage().width / canvas.getBoundingClientRect().width;
  return snapCorners(points, drag.reference, tolerance);
}

function updateTailDrag(layer, key, cursor, delta) {
  const { original, tail } = drag;
  if (key === 'tail-tip') {
    layer.tailX = clamp(Math.round(original.tailX + delta[0]), -4096, 8192);
    layer.tailY = clamp(Math.round(original.tailY + delta[1]), -4096, 8192);
    layer.tail = original.tail;
    layer.tailAnchor = original.tailAnchor;
    const geometry = bubbleGeometry(layer);
    if (geometry.outside && !geometry.curves && layer.tailWidth > 0) moveTailRoot(layer, geometry.tip);
  } else if (key === 'tail-root') {
    layer.tailX = original.tailX;
    layer.tailY = original.tailY;
    moveTailRoot(layer, [tail.root[0] + delta[0], tail.root[1] + delta[1]]);
    keepTailOutside(layer, tail);
  } else if (key === 'tail-width') {
    moveTailWidth(layer, tail, cursor);
  } else {
    moveTailBend(layer, tail, [tail.bend[0] + delta[0], tail.bend[1] + delta[1]]);
  }
}

canvas.addEventListener('pointermove', event => {
  if (moveImageGesture(event)) return;
  if (!drag || drag.pointer !== event.pointerId) return;
  const [x, y] = eventPoint(event);
  const { layer, original, key } = drag;
  const delta = [x - drag.x, y - drag.y];
  if (Math.hypot(...delta) < 1 && !drag.edited) return;
  drag.edited = true;
  drag.guides = [];

  if (key === 'move') {
    const moving = drag.group.flatMap(([, start]) => layerCorners(start)).map(([px, py]) => [px + delta[0], py + delta[1]]);
    const snap = dragSnap(moving);
    for (const [item, start] of drag.group) {
      item.x = clamp(Math.round(start.x + delta[0] + snap.offset[0]), -8192, 8192);
      item.y = clamp(Math.round(start.y + delta[1] + snap.offset[1]), -8192, 8192);
    }
    drag.guides = snapGuides(snap.matches, drag.group.flatMap(([item]) => layerCorners(item)), .51);
  } else if (String(key).startsWith('tail-')) {
    const cursor = layerPoint(original, x, y);
    const start = layerPoint(original, drag.x, drag.y);
    updateTailDrag(layer, key, cursor, [cursor[0] - start[0], cursor[1] - start[1]]);
  } else {
    const desired = [drag.handle[0] + delta[0], drag.handle[1] + delta[1]];
    const snap = key === 'size' && layer.kind === 'image' ? { offset: [0, 0], matches: [] } : dragSnap([desired]);
    const position = layerPoint(original, desired[0] + snap.offset[0], desired[1] + snap.offset[1]);
    let actual;
    if (key === 'size') {
      const width = position[0];
      const height = layer.kind === 'image' ? position[1] + original.h / 2 : position[1];
      layer.w = clamp(Math.round(width), 24, 4096);
      layer.h = clamp(Math.round(height), 24, 4096);
      if (drag.tail) {
        const { root } = bubbleGeometry(layer);
        layer.tailX = clamp(Math.round(original.tailX + root[0] - drag.tail.root[0]), -4096, 8192);
        layer.tailY = clamp(Math.round(original.tailY + root[1] - drag.tail.root[1]), -4096, 8192);
      }
      actual = projectPoint(layer, layer.w, layer.h);
    } else {
      layer.corners[key] = [clamp(position[0] / layer.w, 0, 1), clamp(position[1] / layer.h, 0, 1)];
      actual = layerCorners(layer)[key];
    }
    drag.guides = snapGuides(snap.matches, [actual], Math.max(1, layer.w * .0008, layer.h * .0008));
  }
  draw();
});

function endDrag(event, cancelled) {
  if (endImageGesture(event, cancelled)) return;
  if (!drag || event.pointerId !== drag.pointer) return;
  if (cancelled) for (const [item, start] of drag.group) Object.assign(item, start);
  else if (drag.edited) remember(drag.before);
  drag = null;
  canvas.style.cursor = '';
  render();
}

canvas.addEventListener('pointerup', event => endDrag(event, false));
canvas.addEventListener('pointercancel', event => endDrag(event, true));
canvas.addEventListener('lostpointercapture', event => endDrag(event, true));

async function install(bundle) {
  validate(bundle);
  const newImages = new Map();
  const newFonts = new Map();
  try {
    for (const [key, value] of Object.entries(bundle.data)) {
      if (value.startsWith('data:image/')) newImages.set(key, await loadImage(value));
      else if (Object.hasOwn(bundle.project.fonts, key)) newFonts.set(key, await loadFont(key, value));
    }
  } catch (error) {
    for (const face of newFonts.values()) document.fonts.delete(face);
    throw error;
  }
  for (const face of loadedFonts.values()) document.fonts.delete(face);
  loadedFonts.clear();
  for (const [key, value] of newFonts) loadedFonts.set(key, value);
  data.clear();
  images.clear();
  for (const [key, value] of Object.entries(bundle.data)) data.set(key, value);
  for (const [key, image] of newImages) images.set(key, image);
  project = bundle.project;
  locale = project.locales[0];
  pageId = project.pages[0].id;
  setSelection(null);
  past.length = 0;
  future.length = 0;
  autoSave();
  render();
}

function updateEditorAccess() {
  const modal = drawerLayout.matches && drawer !== null;
  topbar.inert = modal;
  workspace.inert = modal;
  $('drawer-backdrop').hidden = !modal;
  for (const side of ['left', 'right']) {
    const panel = $(side + '-drawer');
    const active = modal && drawer === side;
    panel.inert = busy || (drawerLayout.matches && !active);
    $('open-' + side + '-drawer')?.setAttribute('aria-expanded', String(active));
    if (active) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
    }
  }
  for (const region of ['.stage', '.toolbar', '.stage-footer']) {
    document.querySelector(region).inert = busy;
  }
}

function openDrawer(side, trigger = $('open-' + side + '-drawer'), focusHeading = true) {
  if (!drawerLayout.matches) return;
  showTool(null);
  drawer = side;
  drawerTrigger = trigger;
  editor.dataset.drawer = side;
  updateEditorAccess();
  if (focusHeading) $('close-' + side + '-drawer').focus({ preventScroll: true });
}

function closeDrawer(restoreFocus = true) {
  if (!drawer) return;
  const trigger = drawerTrigger;
  drawer = null;
  drawerTrigger = null;
  delete editor.dataset.drawer;
  updateEditorAccess();
  if (restoreFocus && trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
}

function focusText(select = false) {
  const control = $('text-content');
  if (!control) return;
  if (drawerLayout.matches) showTool('content');
  control.focus();
  if (select) control.select();
}

async function run(work) {
  if (busy || !project) return;
  busy = true;
  updateEditorAccess();
  try {
    await work();
  } catch (error) {
    status(error.message || '操作失败');
  } finally {
    busy = false;
    updateEditorAccess();
  }
}

function pickReplacement() {
  const layer = selectedImage();
  if (!layer || busy || drag || imageGesture) return;
  showTool(null);
  const input = $('image-input').cloneNode();
  input.removeAttribute('id');
  input.multiple = false;
  input.onchange = () => {
    const file = input.files[0];
    if (file && selectedImage() === layer) run(() => importImages([file], layer));
  };
  input.click();
}

async function importImages(files, replacement = null) {
  if (!files.length) return;
  const target = currentPage().id;
  status(replacement ? '正在替换图片…' : '正在导入分镜…');
  const ready = [];
  for (const file of files) {
    try {
      const raw = await readData(file);
      if (!/^data:image\/(png|jpeg|webp|avif|gif|bmp|x-ms-bmp);base64,/i.test(raw)) continue;
      ready.push([file, raw, await loadImage(raw)]);
    } catch {
      continue;
    }
  }
  if (replacement) {
    if (!ready.length) {
      status('图片读取失败，已保留原图。');
      alert('无法读取这张图片，原图已保留。');
      return;
    }
    if (selectedImage() !== replacement) return;
    const [, raw, bitmap] = ready[0];
    // Older snapshots and other frames may still reference the original asset.
    const key = id('art');
    data.set(key, raw);
    images.set(key, bitmap);
    change(() => { replacement.asset = key; }, '已替换分镜图片，可以撤销。');
    return;
  }
  if (!ready.length) throw new Error('没有可读取的图片。支持 PNG、JPEG、WebP、AVIF、GIF 和 BMP。');
  change(() => {
    const destination = project.pages.find(page => page.id === target);
    if (!destination) return;
    for (const [index, [file, raw, bitmap]] of ready.entries()) {
      const key = id('art');
      data.set(key, raw);
      images.set(key, bitmap);
      const ratio = Math.min(destination.width * .86 / bitmap.naturalWidth, destination.height * .58 / bitmap.naturalHeight);
      const width = Math.max(24, Math.round(bitmap.naturalWidth * ratio));
      const height = Math.max(24, Math.round(bitmap.naturalHeight * ratio));
      const layer = makeImage(key, '',
        Math.round((destination.width - width) / 2) + (index % 6) * 12,
        Math.round((destination.height - height) / 2) + (index % 6) * 12, width, height);
      nameNew(destination, layer);
      const bubbleIndex = destination.layers.findIndex(item => item.kind !== 'image');
      destination.layers.splice(bubbleIndex < 0 ? destination.layers.length : bubbleIndex, 0, layer);
      if (target === currentPage().id) setSelection(layer.id);
    }
  }, '已导入 ' + ready.length + ' 张分镜' + (ready.length < files.length ? '，有文件无法读取。' : ''));
}

async function importFonts(files) {
  if (!files.length) return;
  status('正在载入字体…');
  const entries = [];
  for (const file of files) {
    const extension = file.name.split('.').at(-1).toLowerCase();
    if (!['ttf', 'otf'].includes(extension)) continue;
    const key = id('font');
    try {
      const raw = (await readData(file)).replace(/^data:[^;]*/, 'data:font/' + extension);
      const face = await loadFont(key, raw);
      entries.push([key, raw, face, { name: file.name.slice(0, 80), extension }]);
    } catch {
      continue;
    }
  }
  if (!entries.length) throw new Error('字体载入失败，请选择可用的 TTF 或 OTF 文件。');
  change(() => {
    for (const [key, raw, face, meta] of entries) {
      data.set(key, raw);
      loadedFonts.set(key, face);
      project.fonts[key] = meta;
    }
    const layer = activeLayer();
    if (layer && layer.kind !== 'image') {
      if (locale === project.locales[0] && !layer.layouts?.[locale]) layer.font = entries[0][0];
      else {
        layer.layouts ??= {};
        layer.layouts[locale] = {...layoutFor(layer,locale),font:entries[0][0]};
      }
    }
  }, '已导入 ' + entries.length + ' 个字体' + (entries.length < files.length ? '，有文件无法读取。' : ''));
}

function on(id, event, handler) {
  $(id).addEventListener(event, handler);
}

function filePicker(buttonId, inputId, handler) {
  on(buttonId, 'click', () => { if (!busy) $(inputId).click(); });
  on(inputId, 'change', event => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length) run(() => handler(files));
  });
}

function nameFile(label) {
  return label.replace(/[\\/:*?"<>|]/g, '_').trim() || 'comic';
}

function bind() {
  bindPresets();
  for (const side of ['left', 'right']) {
    if (side === 'right') on('open-' + side + '-drawer', 'click', event => openDrawer(side, event.currentTarget));
    on('close-' + side + '-drawer', 'click', () => closeDrawer());
  }
  on('drawer-backdrop', 'click', () => closeDrawer());
  syncDockLayout();
  on('dismiss-tool', 'click', () => showTool(null));
  document.addEventListener('pointerdown', event => {
    if (tool && !event.target.closest('#dock, #popover')) showTool(null);
  });
  document.addEventListener('keydown', event => {
    if (tool && event.key === 'Escape') {
      event.stopImmediatePropagation();
      showTool(null);
    }
  }, true);
  drawerLayout.addEventListener('change', () => {
    if (!drawerLayout.matches) closeDrawer(false);
    syncDockLayout();
    if (project) render();
    updateEditorAccess();
    draw();
  });
  updateEditorAccess();
  on('new-project', 'click', () => run(async () => {
    if (!confirm('新建工程会替换当前自动保存。确认已保留需要的工程文件？')) return;
    await install({ project: makeProject(), data: {} });
    status('已新建工程');
  }));
  filePicker('open-project', 'project-input', async ([file]) => {
    const bundle = validate(JSON.parse(await file.text()));
    if (!confirm('打开此工程并替换当前自动保存？')) return;
    await install(bundle);
    status('已打开 ' + file.name);
  });
  filePicker('import-images', 'image-input', importImages);
  filePicker('import-font', 'font-input', importFonts);
  on('save-project', 'click', () => run(async () => {
    const json = new Blob([JSON.stringify(pack(project, data))], { type: 'application/json' });
    download(json, nameFile(project.pages[0].name) + '.comic.json');
    status('已导出可继续编辑的工程文件。');
  }));
  on('export-png', 'click', () => run(async () => {
    const page = currentPage();
    status('正在导出 PNG…');
    const blob = await pagePng(page, structuredClone(project), images, locale);
    download(blob, nameFile(page.name) + '-' + locale + '.png');
    status('已导出本页 PNG · ' + labelFor(locale));
  }));
  on('export-game', 'click', () => run(async () => {
    status('正在生成 Godot 素材包…');
    const source = structuredClone(project);
    const blob = await gamePackage(source, images, data);
    download(blob, nameFile(source.pages[0].name) + '-godot.zip');
    status('已导出 ' + source.pages.length + ' 页 Godot 素材。');
  }));
  on('add-page', 'click', () => change(() => {
    const base = currentPage();
    const page = { ...makePage(), name: '第 ' + (project.pages.length + 1) + ' 页', width: base.width, height: base.height };
    project.pages.push(page);
    pageId = page.id;
    setSelection(null);
  }));
  on('delete-page', 'click', () => {
    if (project.pages.length < 2) return;
    change(() => {
      const index = project.pages.indexOf(currentPage());
      project.pages.splice(index, 1);
      pageId = project.pages[Math.min(index, project.pages.length - 1)].id;
      setSelection(null);
    }, '已删除页面，可以撤销。');
  });
  on('page-up', 'click', () => change(() => shiftList(project.pages, project.pages.indexOf(currentPage()), -1)));
  on('page-down', 'click', () => change(() => shiftList(project.pages, project.pages.indexOf(currentPage()), 1)));
  on('add-bubble', 'click', () => change(() => {
    const page = currentPage();
    const w = Math.round(page.width * .36);
    const h = Math.round(page.height * .135);
    const layer = makeBubble(Math.round(page.width * .32), Math.round(page.height * .38), w, h);
    layer.font = builtInFont.id;
    layer.fontSize = clamp(Math.round(page.width / 28), 20, 72);
    nameNew(page, layer);
    page.layers.push(layer);
    page.order.push(layer.id);
    setSelection(layer.id);
  }));
  on('add-text', 'click', () => {
    change(() => {
      const page = currentPage();
      const layer = makeText(Math.round(page.width * .2), Math.round(page.height * .4),
        Math.round(page.width * .6), Math.round(page.height * .14), locale);
      nameNew(page, layer);
      page.layers.push(layer);
      setSelection(layer.id);
    });
    focusText(true);
  });
  on('multi-select', 'click', () => {
    multiSelect = !multiSelect;
    if (multiSelect) imageEditId = null;
    render();
  });
  on('edit-image', 'click', () => {
    const layer = selectedImage();
    if (!layer || busy || drag || imageGesture) return;
    imageEditId = imageEditId === layer.id ? null : layer.id;
    if (imageEditId) multiSelect = false;
    render();
  });
  on('image-zoom-out', 'click', () => nudgeImageZoom(1 / 1.15));
  on('image-zoom-in', 'click', () => nudgeImageZoom(1.15));
  on('corner-snap', 'click', () => {
    cornerSnap = !cornerSnap;
    $('corner-snap').setAttribute('aria-pressed', String(cornerSnap));
    try {
      localStorage.setItem('comic-corner-snap', cornerSnap ? 'on' : 'off');
    } catch {
      // The current session still keeps the setting.
    }
  });
  canvas.addEventListener('dblclick', () => {
    if (selection.length === 1) focusText();
  });
  on('delete-layer', 'click', () => removeLayers());
  for (const [key, direction] of [['layer-front', 1], ['layer-back', -1]]) {
    on(key, 'click', () => change(() => {
      const list = currentPage().layers;
      shiftList(list, list.indexOf(activeLayer()), direction);
    }));
  }
  for (const [key,sign] of [['read-left',1],['read-right',-1]]) {
    on(key,'click',() => change(() => sortText(currentPage(),sign)));
  }
  on('sync-order', 'click', () => change(() => {
    const page = currentPage();
    page.order = [...page.layers].reverse().filter(isRevealed).map(layer => layer.id);
  }, '已按图层列表从上到下排列对白。'));
  for (const [key, prop] of [['page-name', 'name'], ['page-width', 'width'], ['page-height', 'height'], ['page-color', 'color']]) {
    on(key, 'change', event => {
      const input = event.target;
      const value = input.type === 'number' ? clamp(Math.round(input.valueAsNumber || 256), 256, 4096) : input.value;
      if (currentPage()[prop] !== value) change(() => { currentPage()[prop] = value; });
      else input.value = value;
    });
  }
  on('translate-open','click',() => openTranslation(project,currentPage(),labelFor,change,lang => { locale = lang; }));
  on('quick-locale','change', event => { locale = event.target.value; render(); });
  on('language', 'change', event => { locale = event.target.value; render(); });
  on('add-language', 'click', () => { $('locale-input').value = ''; $('language-dialog').showModal(); });
  on('cancel-language', 'click', () => $('language-dialog').close());
  on('language-form', 'submit', event => {
    event.preventDefault();
    const input = $('locale-input');
    try {
      const raw = input.value.trim().replaceAll('-', '_');
      if (!localePattern.test(raw)) throw new Error();
      const code = Intl.getCanonicalLocales(raw.replaceAll('_', '-'))[0].replaceAll('-', '_');
      if (!project.locales.includes(code)) {
        change(() => { project.locales.push(code); locale = code; }, '已添加 ' + labelFor(code));
      } else {
        locale = code;
        render();
      }
      $('language-dialog').close();
    } catch {
      input.setCustomValidity('请输入有效的语言代码，例如 ja 或 zh_TW。');
      input.reportValidity();
    }
  });
  on('locale-input', 'input', event => event.target.setCustomValidity(''));
  on('undo', 'click', undo);
  on('redo', 'click', redo);
  on('preview','click',() => openMovie(project,currentPage(),images,locale,change));
  document.addEventListener('keydown', event => {
    if ($('translate-dialog').open || $('language-dialog').open || $('movie').open) return;
    if (drawer && event.key === 'Escape') {
      event.preventDefault();
      closeDrawer();
      return;
    }
    if (event.target.matches('input, textarea, select') || drawer) return;
    const command = event.ctrlKey || event.metaKey;
    if (event.key === 'Delete' && !event.repeat && selection.length) {
      event.preventDefault();
      removeLayers();
    } else if (command && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (command && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redo();
    } else if (imageEditId && !imageGesture && event.key === 'Escape') {
      imageEditId = null;
      render();
    }
  });
  new ResizeObserver(draw).observe(canvasArea);
}

async function start() {
  let saved;
  try {
    saved = await readCache();
    if (saved) await install(saved);
  } catch {
    saved = null;
  }
  if (!saved) await install(demoProject());
  bind();
  document.fonts.load('32px "' + builtInFont.id + '"').then(draw, () => {});
  status(saved ? '已恢复上次编辑。' : '已载入示例，可新建工程或直接试排。');
}

start().catch(error => status(error.message || '编辑台加载失败'));
