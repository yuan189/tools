import { drawPage } from './render.js?v=center1';
import { download } from './export.js?v=center1';

const effects = { pop:'弹出', fade:'淡入', instant:'直接出现', left:'左侧滑入', right:'右侧滑入', up:'向上浮入', zoom:'缩放淡入' };
const $ = id => document.getElementById(id);
const effect = layer => layer.effect ?? (layer.kind === 'image' ? 'fade' : 'pop');

export function ordered(page) {
  const layers = [...page.layers].sort((a,b) => (a.rank ?? 0) - (b.rank ?? 0));
  const lines = new Map(page.order.map((id,i) => [id,i]));
  const spoken = layers.filter(l => lines.has(l.id)).sort((a,b) => lines.get(a.id)-lines.get(b.id));
  let n = 0;
  return layers.map(l => lines.has(l.id) ? spoken[n++] : l);
}

function sequence(page, layers) {
  layers.forEach((l,i) => { l.rank = i+1; });
  const spoken = new Set(page.order);
  page.order = layers.filter(l => spoken.has(l.id)).map(l => l.id);
}

export function nameNew(page, layer) {
  const n = Math.max(page.layers.length, page.serial || 0) + 1;
  page.serial = n;
  layer.name = ({image:'分镜',bubble:'气泡',text:'文字'})[layer.kind] + n;
  layer.rank = Math.max(0,...page.layers.map(l => l.rank || 0)) + 1;
}

export function sortText(page, sign) {
  const layers = ordered(page);
  const text = layers.filter(l => l.kind !== 'image').sort((a,b) => a.y+a.h/2-b.y-b.h/2);
  const rows = [];
  for (const l of text) {
    const y = l.y+l.h/2;
    let row = rows.at(-1);
    if (!row || y-row.y > Math.min(l.h,row.h)*.6) {
      row = {y,h:l.h,items:[]};
      rows.push(row);
    }
    row.items.push(l);
  }
  const sorted = rows.flatMap(r => r.items.sort((a,b) => sign*(a.x+a.w/2-b.x-b.w/2)));
  let i = 0;
  sequence(page, layers.map(l => l.kind === 'image' ? l : sorted[i++]));
}

function timeline(pages) {
  let end = 0;
  const shots = pages.map(page => {
    const starts = new Map();
    for (const layer of ordered(page)) {
      starts.set(layer,end);
      end += (layer.seconds ?? 1.5)*1000;
    }
    if (!starts.size) end += 1500;
    return {page, starts, end};
  });
  return {shots,end};
}

function paint(ctx, plan, time, project, images, locale) {
  const {page, starts} = plan.shots.find(s => time < s.end) || plan.shots.at(-1);
  const {width:w,height:h} = ctx.canvas;
  const scale = Math.min(w/page.width,h/page.height);
  ctx.fillStyle = '#201d19';
  ctx.fillRect(0,0,w,h);
  ctx.save();
  ctx.translate((w-page.width*scale)/2,(h-page.height*scale)/2);
  ctx.scale(scale,scale);
  ctx.beginPath();
  ctx.rect(0,0,page.width,page.height);
  ctx.clip();
  drawPage(ctx,page,project,images,{locale, animate(layer) {
    const elapsed = time-starts.get(layer);
    if (elapsed < 0) return false;
    const mode = effect(layer);
    const t = Math.min(1,elapsed/Math.min(550,(layer.seconds ?? 1.5)*700));
    if (t === 1 || mode === 'instant') return true;
    const q = 1-t;
    ctx.globalAlpha = 1-q*q;
    if (mode === 'pop' || mode === 'zoom') {
      const x = layer.x+layer.w/2, y = layer.y+layer.h/2;
      const z = mode === 'pop' ? 1+1.4*q*q-2.2*q*q*q : 1-.4*q*q;
      ctx.translate(x,y);
      ctx.scale(z,z);
      ctx.translate(-x,-y);
    } else if (mode === 'up') ctx.translate(0,layer.h*.45*q*q);
    else if (mode !== 'fade') ctx.translate((mode === 'left' ? -1 : 1)*layer.w*.5*q*q,0);
    return true;
  }});
  ctx.restore();
}

export function openMovie(project, page, images, locale, change) {
  const dialog = $('movie'), canvas = $('movie-canvas'), ctx = canvas.getContext('2d');
  const seek = $('movie-time'), play = $('movie-play'), msg = $('movie-msg');
  let frame, start, plan, recording = false, recorder, stream;
  function draw(ms) {
    seek.value = Math.min(plan.end,ms);
    paint(ctx,plan,+seek.value,project,images,locale);
    msg.textContent = (recording ? '导出中 ' : '') + (+seek.value/1000).toFixed(1)+' / '+(plan.end/1000).toFixed(1)+' 秒';
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = null;
    play.textContent = plan && +seek.value >= plan.end ? '重播' : '播放';
  }
  function tick(now) {
    draw(now-start);
    if (now-start < plan.end) frame = requestAnimationFrame(tick);
    else {
      stop();
      if (recording && recorder.state === 'recording') recorder.stop();
    }
  }
  function begin() {
    stop();
    if (+seek.value >= plan.end) draw(0);
    start = performance.now()-Number(seek.value);
    play.textContent = '暂停';
    frame = requestAnimationFrame(tick);
  }
  function refresh() {
    stop();
    const pages = $('movie-all').checked ? project.pages : [page];
    plan = timeline(pages);
    const factor = Math.min(1,1920/Math.max(pages[0].width,pages[0].height));
    canvas.width = 2*Math.round(pages[0].width*factor/2);
    canvas.height = 2*Math.round(pages[0].height*factor/2);
    seek.max = plan.end;
    draw(plan.end);
    stop();
  }
  function edit(fn) {
    change(fn);
    refresh();
    rows();
  }
  function rows() {
    const layers = ordered(page);
    $('movie-rows').replaceChildren(...layers.map((l,i) => {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = (i+1)+' · '+l.name;
      label.title = l.texts?.[locale] || l.name;
      const select = document.createElement('select');
      for (const [value,title] of Object.entries(effects)) select.add(new Option(title,value));
      select.value = effect(l);
      select.setAttribute('aria-label',l.name+'出场效果');
      select.onchange = () => edit(() => { l.effect = select.value; });
      const seconds = document.createElement('input');
      Object.assign(seconds,{type:'number',min:'0.2',max:'60',step:'0.1',value:l.seconds ?? 1.5});
      seconds.setAttribute('aria-label',l.name+'时长（秒）');
      seconds.onchange = () => {
        const value = Math.min(60,Math.max(.2,Math.round((seconds.valueAsNumber || 1.5)*10)/10));
        change(() => { l.seconds = value; });
        seconds.value = value;
        refresh();
      };
      row.append(label,select,seconds);
      for (const d of [-1,1]) {
        const b = document.createElement('button');
        b.textContent = d<0 ? '↑' : '↓';
        b.disabled = !layers[i+d];
        b.onclick = () => edit(() => {
          [layers[i],layers[i+d]] = [layers[i+d],layers[i]];
          sequence(page,layers);
        });
        row.append(b);
      }
      return row;
    }));
  }
  function cleanup() {
    stream?.getTracks().forEach(t => t.stop());
    recording = false;
    $('movie-settings').disabled = false;
    $('movie-close').textContent = '关闭';
  }
  $('movie-export').onclick = () => {
    stop();
    try {
      const mime = ['video/mp4;codecs=avc1.420028','video/webm;codecs=vp8','video/webm'].find(m => window.MediaRecorder?.isTypeSupported(m));
      if (!mime || !canvas.captureStream) throw Error('当前浏览器不支持视频导出，请使用新版 Chrome。');
      draw(0);
      stream = canvas.captureStream(30);
      recorder = new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:6000000});
      const parts = [];
      recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      recorder.onerror = () => { stop(); cleanup(); msg.textContent='编码失败，请尝试单页导出。'; };
      recorder.onstop = () => {
        if (!recording) return;
        cleanup();
        if (!parts.length) { msg.textContent='未录到画面，请重试'; return; }
        const ext = mime.includes('mp4') ? 'mp4' : 'webm';
        download(new Blob(parts,{type:mime}), 'comic-'+locale+'.'+ext);
        msg.textContent = '已导出 '+ext.toUpperCase();
      };
      recorder.start(1000);
      recording = true;
      $('movie-settings').disabled = true;
      $('movie-close').textContent = '取消导出';
      begin();
    } catch (err) { cleanup(); msg.textContent = err.message; }
  };
  $("movie-ltr").onclick = () => edit(() => sortText(page,1));
  $("movie-rtl").onclick = () => edit(() => sortText(page,-1));
  play.onclick = () => frame ? stop() : begin();
  seek.oninput = () => { stop(); draw(+seek.value); };
  $('movie-all').checked = false;
  $('movie-all').onchange = refresh;
  $('movie-close').onclick = () => dialog.close();
  dialog.onclose = () => {
    stop();
    if (recording && recorder.state === 'recording') recorder.stop();
    cleanup();
  };
  rows();
  refresh();
  dialog.showModal();
  begin();
}
