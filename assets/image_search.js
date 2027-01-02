/* Client-side Find Font by Image (seproDev/fontrec ONNX + IndexedDB cache) */
const DB_NAME = 'fontlab-image-search';
const STORE_NAME = 'cache';

function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, val) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function f16ToF32(u16) {
  const s = (u16 & 0x8000) >> 15;
  const e = (u16 & 0x7c00) >> 10;
  const f = u16 & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1f) return f ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

const state = {
  loaded: false,
  loading: false,
  session: null,
  ort: null,
  index: null,
  vectors: null, // Uint16Array (float16)
  img: null,
  rotCanvas: null,
  rotDeg: 0,
  crop: null, // {x, y, w, h} in rotated image coords
  dragging: false,
  dragStart: null,
  fontMap: null,
  threshVal: 128,
  colorRangeVal: 60,
  pickedColor: { r: 0, g: 0, b: 0 },
  pickingColor: false,
  showGrid: false,
  processedCanvas: null,
};

const $ = (id) => document.getElementById(id);

function setStatus(msg) {
  const el = $('ff-status');
  if (el) el.textContent = msg;
}

async function fetchWithProgressAndRetry(url, label, maxAttempts = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const suffix = attempt > 1 ? ` (retry ${attempt}/${maxAttempts})` : '';
      setStatus(`Downloading ${label}${suffix}...`);
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const total = Number(res.headers.get('content-length')) || 0;
      if (!res.body || typeof res.body.getReader !== 'function') {
        return await res.arrayBuffer();
      }
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      let lastReport = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const now = performance.now();
        if (now - lastReport > 200) {
          lastReport = now;
          const mb = (received / 1048576).toFixed(1);
          if (total > 0) {
            const totalMb = (total / 1048576).toFixed(1);
            const pct = Math.min(100, Math.round((received * 100) / total));
            setStatus(`Downloading ${label}${suffix}... ${mb} / ${totalMb} MB (${pct}%)`);
          } else {
            setStatus(`Downloading ${label}${suffix}... ${mb} MB`);
          }
        }
      }
      const out = new Uint8Array(received);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
      }
      return out.buffer;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        setStatus(`Download interrupted (${err.message}). Retrying (${attempt + 1}/${maxAttempts})...`);
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  throw lastErr;
}

async function ensureLoaded() {
  if (state.loaded || state.loading) return;
  state.loading = true;
  try {
    setStatus('Reading manifest...');
    const manifest = await (await fetch('./manifest.json')).json();
    const cfg = manifest.image_search;
    if (!cfg || !cfg.vectors_file || !cfg.index_file) {
      setStatus('Image search is not exported yet. Build image vectors in Font Lab first.');
      state.loading = false;
      return;
    }
    if (!cfg.model_url) {
      setStatus('No ONNX model configured. Enable "Bundle ONNX model in export" or set an ONNX model (Hugging Face) in Font Lab Settings, then export again.');
      state.loading = false;
      return;
    }

    let cached = null;
    try {
      cached = await idbGet('bundle');
    } catch {}

    let indexObj, vecBuf, modelBuf;
    if (cached && cached.version === cfg.version && cached.model_url === cfg.model_url) {
      setStatus('Loaded vectors & model from IndexedDB cache.');
      indexObj = cached.index;
      vecBuf = cached.vectors;
      modelBuf = cached.model;
    } else {
      setStatus('Downloading vector index...');
      indexObj = await (await fetch('./' + cfg.index_file)).json();
      setStatus(`Downloading font vectors (${cfg.count.toLocaleString()} entries)...`);
      vecBuf = await (await fetch('./' + cfg.vectors_file)).arrayBuffer();
      const modelFetchUrl = /^https?:\/\//i.test(cfg.model_url) ? cfg.model_url : './' + cfg.model_url;
      modelBuf = await fetchWithProgressAndRetry(modelFetchUrl, `FontRec ONNX (${cfg.model_dtype})`);
      try {
        await idbSet('bundle', { version: cfg.version, model_url: cfg.model_url, index: indexObj, vectors: vecBuf, model: modelBuf });
      } catch {}
    }

    state.index = indexObj;
    state.vectors = new Uint16Array(vecBuf);

    // Populate key selector
    const sel = $('ff-key-select');
    sel.innerHTML = '<option value="__all__">All keys (best)</option>';
    (indexObj.keys || []).forEach((k, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${k.key} (${k.text.slice(0, 24)})${k.is_primary ? ' ★' : ''}`;
      if (k.is_primary) opt.selected = true;
      sel.appendChild(opt);
    });

    // Load font metadata lookup from shards (for displaying name/family/preview)
    if (!state.fontMap) {
      const map = new Map();
      for (const s of manifest.shards || []) {
        const docs = await (await fetch('./' + s.file)).json();
        for (const d of docs) map.set(d.id, d);
      }
      state.fontMap = map;
    }

    setStatus('Initializing ONNX Runtime...');
    const ortMod = await import('./ort.webgpu.min.mjs');
    const ort = ortMod.default || ortMod;
    ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href;
    ort.env.wasm.numThreads = 1;
    state.ort = ort;
    try {
      state.session = await ort.InferenceSession.create(modelBuf, { executionProviders: ['webgpu', 'wasm'] });
    } catch {
      state.session = await ort.InferenceSession.create(modelBuf, { executionProviders: ['wasm'] });
    }

    state.loaded = true;
    $('ff-search-btn').disabled = !state.img;
    setStatus(`Ready · ${indexObj.entries.length.toLocaleString()} vectors (${cfg.model_dtype})`);
  } catch (err) {
    setStatus('Failed to initialize image search: ' + err.message);
  } finally {
    state.loading = false;
  }
}

function getRotatedCanvas() {
  if (!state.img) return null;
  const rad = (state.rotDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = Math.max(1, Math.round(state.img.width * cos + state.img.height * sin));
  const h = Math.max(1, Math.round(state.img.width * sin + state.img.height * cos));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rad);
  ctx.drawImage(state.img, -state.img.width / 2, -state.img.height / 2);
  return c;
}

function normalizeAngle(deg) {
  let a = (((deg + 180) % 360) + 360) % 360 - 180;
  if (a === -180 && deg > 0) a = 180;
  return a;
}

function setRotation(deg) {
  state.rotDeg = normalizeAngle(deg);
  const slider = $('ff-rot');
  const valEl = $('ff-rot-val');
  if (slider) slider.value = String(state.rotDeg);
  if (valEl) valEl.textContent = state.rotDeg + '°';
  state.crop = null;
  drawEditor();
}

function rgbToHex({ r, g, b }) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function updateColorSwatch() {
  const swatch = $('ff-color-swatch');
  if (!swatch) return;
  const hex = rgbToHex(state.pickedColor);
  swatch.style.backgroundColor = hex;
  swatch.title = `Picked color: ${hex} (click to pick from image)`;
}

function setPickingColor(active) {
  state.pickingColor = Boolean(active);
  const swatch = $('ff-color-swatch');
  const canvas = $('ff-canvas');
  const hint = $('ff-hint');
  if (swatch) swatch.classList.toggle('active', state.pickingColor);
  if (canvas) canvas.classList.toggle('picking', state.pickingColor);
  if (hint) {
    hint.textContent = state.pickingColor
      ? 'Click on the image to pick a color (Esc to cancel).'
      : 'Drag on image to crop 1 line of text.';
  }
}

function syncThresholdSlider() {
  const useColor = Boolean($('ff-color-on')?.checked);
  const labelEl = $('ff-thresh-label');
  const slider = $('ff-thresh');
  const valEl = $('ff-thresh-val');
  const val = useColor ? state.colorRangeVal : state.threshVal;
  if (labelEl) labelEl.textContent = useColor ? 'Color Range' : 'Threshold';
  if (slider) slider.value = String(val);
  if (valEl) valEl.textContent = String(val);
}

function setShowGrid(active) {
  state.showGrid = Boolean(active);
  const btn = $('ff-grid-toggle');
  if (btn) {
    btn.setAttribute('aria-pressed', String(state.showGrid));
    btn.textContent = state.showGrid ? 'Hide Grid' : 'Show Grid';
  }
  drawEditor();
}

function drawGrid(ctx, width, height) {
  const baseStep = Math.max(24, Math.round(Math.min(width, height) / 10));
  const stepY = Math.max(16, Math.round((baseStep * 2) / 3)); // 3/2x denser horizontal lines
  const stepX = Math.max(48, Math.round(baseStep * 3));       // 2/3 fewer vertical lines (1/3 density)
  const cx = width / 2;
  const cy = height / 2;
  const lw = Math.max(1, Math.round(Math.max(width, height) / 500));
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let x = cx; x < width; x += stepX) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let x = cx - stepX; x > 0; x -= stepX) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = cy; y < height; y += stepY) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  for (let y = cy - stepY; y > 0; y -= stepY) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawEditor() {
  const rotCanvas = getRotatedCanvas();
  const canvas = $('ff-canvas');
  if (!rotCanvas || !canvas) return;
  state.rotCanvas = rotCanvas;
  canvas.width = rotCanvas.width;
  canvas.height = rotCanvas.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(rotCanvas, 0, 0);

  if (!state.crop) {
    state.crop = { x: 0, y: 0, w: rotCanvas.width, h: rotCanvas.height };
  }
  const { x, y, w, h } = state.crop;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, canvas.width, y);
  ctx.fillRect(0, y + h, canvas.width, canvas.height - (y + h));
  ctx.fillRect(0, y, x, h);
  ctx.fillRect(x + w, y, canvas.width - (x + w), h);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = Math.max(2, Math.round(canvas.width / 300));
  ctx.strokeRect(x, y, w, h);
  ctx.restore();

  if (state.showGrid) {
    drawGrid(ctx, canvas.width, canvas.height);
  }

  updateProcessedPreview(rotCanvas);
}

function getProcessedCropCanvas(rotCanvas) {
  const c = state.crop || { x: 0, y: 0, w: rotCanvas.width, h: rotCanvas.height };
  const cw = Math.max(1, Math.round(c.w));
  const ch = Math.max(1, Math.round(c.h));
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const ctx = out.getContext('2d');
  ctx.drawImage(rotCanvas, c.x, c.y, cw, ch, 0, 0, cw, ch);

  const useThresh = Boolean($('ff-thresh-on')?.checked);
  const useColor = Boolean($('ff-color-on')?.checked);
  const invert = Boolean($('ff-invert')?.checked);
  if (useColor) {
    const range = state.colorRangeVal;
    const { r: pr, g: pg, b: pb } = state.pickedColor;
    const imgData = ctx.getImageData(0, 0, cw, ch);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const dr = d[i] - pr;
      const dg = d[i + 1] - pg;
      const db = d[i + 2] - pb;
      const dist = Math.sqrt((dr * dr + dg * dg + db * db) / 3);
      let lum = dist <= range ? 0 : 255;
      if (invert) lum = 255 - lum;
      d[i] = d[i + 1] = d[i + 2] = lum;
    }
    ctx.putImageData(imgData, 0, 0);
  } else if (useThresh || invert) {
    const thresh = state.threshVal;
    const imgData = ctx.getImageData(0, 0, cw, ch);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (invert) lum = 255 - lum;
      if (useThresh) lum = lum >= thresh ? 255 : 0;
      d[i] = d[i + 1] = d[i + 2] = lum;
    }
    ctx.putImageData(imgData, 0, 0);
  }
  return out;
}

function updateProcessedPreview(rotCanvas) {
  const proc = getProcessedCropCanvas(rotCanvas);
  state.processedCanvas = proc;
  const prev = $('ff-preview');
  const scale = 128 / proc.height;
  prev.height = 128;
  prev.width = Math.max(1, Math.round(proc.width * scale));
  prev.getContext('2d').drawImage(proc, 0, 0, prev.width, 128);
  const box = $('ff-preview-box');
  if (box) box.classList.add('has-image');
  const dlg = $('ff-preview-dialog');
  const dlgImg = $('ff-preview-dialog-img');
  if (dlg?.open && dlgImg) {
    dlgImg.src = proc.toDataURL('image/png');
  }
}

function openPreviewDialog() {
  if (!state.img || !state.processedCanvas) return;
  const dlg = $('ff-preview-dialog');
  const dlgImg = $('ff-preview-dialog-img');
  if (!dlg || !dlgImg) return;
  dlgImg.src = state.processedCanvas.toDataURL('image/png');
  if (!dlg.open) dlg.showModal();
}

function buildWindows(procCanvas) {
  const H = 128;
  const W = 512;
  let src = procCanvas;
  if (src.height > 1.4 * src.width) {
    const rot = document.createElement('canvas');
    rot.width = src.height;
    rot.height = src.width;
    const rctx = rot.getContext('2d');
    rctx.translate(rot.width / 2, rot.height / 2);
    rctx.rotate(-Math.PI / 2);
    rctx.drawImage(src, -src.width / 2, -src.height / 2);
    src = rot;
  }
  const nw = Math.max(1, Math.round((src.width * H) / src.height));
  const scaled = document.createElement('canvas');
  scaled.width = nw;
  scaled.height = H;
  scaled.getContext('2d').drawImage(src, 0, 0, nw, H);
  const sData = scaled.getContext('2d').getImageData(0, 0, nw, H).data;

  const winList = [];
  if (nw <= W) {
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
    for (let x = 0; x < nw; x++) {
      for (const y of [0, H - 1]) {
        const idx = (y * nw + x) * 4;
        rSum += sData[idx]; gSum += sData[idx + 1]; bSum += sData[idx + 2]; cnt++;
      }
    }
    for (let y = 0; y < H; y++) {
      for (const x of [0, nw - 1]) {
        const idx = (y * nw + x) * 4;
        rSum += sData[idx]; gSum += sData[idx + 1]; bSum += sData[idx + 2]; cnt++;
      }
    }
    const mr = Math.round(rSum / cnt), mg = Math.round(gSum / cnt), mb = Math.round(bSum / cnt);
    const buf = new Uint8Array(H * W * 3);
    for (let i = 0; i < H * W; i++) {
      buf[i * 3] = mr; buf[i * 3 + 1] = mg; buf[i * 3 + 2] = mb;
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < nw; x++) {
        const si = (y * nw + x) * 4;
        const di = (y * W + x) * 3;
        buf[di] = sData[si]; buf[di + 1] = sData[si + 1]; buf[di + 2] = sData[si + 2];
      }
    }
    winList.push(buf);
  } else {
    const n = Math.ceil((nw - W) / (W / 2)) + 1;
    for (let k = 0; k < n; k++) {
      const startX = n === 1 ? 0 : Math.floor((k * (nw - W)) / (n - 1));
      const buf = new Uint8Array(H * W * 3);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const si = (y * nw + (startX + x)) * 4;
          const di = (y * W + x) * 3;
          buf[di] = sData[si]; buf[di + 1] = sData[si + 1]; buf[di + 2] = sData[si + 2];
        }
      }
      winList.push(buf);
    }
  }
  return winList;
}

function downloadURL(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

async function runImageSearch() {
  if (!state.loaded || !state.img) return;
  const btn = $('ff-search-btn');
  const defaultLabel = btn.dataset.defaultLabel || btn.textContent || 'Find Matching Fonts';
  btn.dataset.defaultLabel = defaultLabel;
  btn.disabled = true;
  btn.textContent = 'Finding, please wait…';
  setStatus('Embedding cropped line...');
  // Let the browser paint the loading label before running canvas/ONNX work.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    const rotCanvas = getRotatedCanvas();
    const proc = getProcessedCropCanvas(rotCanvas);
    const wins = buildWindows(proc);
    const dim = state.index.dim || 512;
    const sumVec = new Float32Array(dim);

    for (const wBuf of wins) {
      const tensor = new state.ort.Tensor('uint8', wBuf, [1, 128, 512, 3]);
      const out = await state.session.run({ image: tensor });
      const emb = out.embedding.data;
      for (let i = 0; i < dim; i++) sumVec[i] += emb[i];
    }
    let norm = 0;
    for (let i = 0; i < dim; i++) norm += sumVec[i] * sumVec[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < dim; i++) sumVec[i] /= norm;

    const selKey = $('ff-key-select').value;
    const entries = state.index.entries;
    const vecs = state.vectors;
    const bestByFont = new Map();

    for (let e = 0; e < entries.length; e++) {
      const [fid, kIdx] = entries[e];
      if (selKey !== '__all__' && String(kIdx) !== selKey) continue;
      let dot = 0;
      const base = e * dim;
      for (let i = 0; i < dim; i++) dot += sumVec[i] * f16ToF32(vecs[base + i]);
      const prev = bestByFont.get(fid);
      if (prev === undefined || dot > prev) bestByFont.set(fid, dot);
    }

    const top = Array.from(bestByFont.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24);

    const resEl = $('ff-results');
    resEl.innerHTML = '';
    for (const [fid, score] of top) {
      const doc = state.fontMap?.get(fid);
      const card = document.createElement('article');
      card.className = 'card';
      const head = document.createElement('div');
      head.className = 'card-head';
      const titleWrap = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = doc ? doc.name : 'Font #' + fid;
      titleWrap.appendChild(strong);
      if (doc?.family) {
        const fam = document.createElement('span');
        fam.className = 'muted';
        fam.textContent = ' ' + doc.family;
        titleWrap.appendChild(fam);
      }
      const href = downloadURL(doc?.url);
      if (href) {
        const link = document.createElement('a');
        link.className = 'ff-download-link';
        link.href = href;
        link.download = '';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Download';
        link.setAttribute('aria-label', 'Download ' + (doc?.name || 'Font #' + fid));
        titleWrap.appendChild(link);
      }
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = `${(score * 100).toFixed(1)}%`;
      head.append(titleWrap, badge);
      card.appendChild(head);
      if (doc?.img) {
        const img = document.createElement('img');
        img.className = 'preview';
        img.loading = 'lazy';
        img.src = './' + doc.img;
        img.alt = doc.name || '';
        card.appendChild(img);
      }
      resEl.appendChild(card);
    }
    setStatus(`Found ${top.length} closest fonts (${wins.length} window${wins.length > 1 ? 's' : ''}).`);
  } catch (err) {
    setStatus('Search error: ' + err.message);
  } finally {
    btn.textContent = defaultLabel;
    btn.disabled = false;
  }
}

function loadImageFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    state.img = img;
    state.rotDeg = 0;
    state.crop = null;
    $('ff-rot').value = '0';
    $('ff-rot-val').textContent = '0°';
    drawEditor();
    if (state.loaded) $('ff-search-btn').disabled = false;
  };
  img.src = url;
}

function bindUI() {
  const panel = $('find-font-panel');
  if (!panel) return;

  updateColorSwatch();
  syncThresholdSlider();
  ensureLoaded();

  $('ff-file').addEventListener('change', (e) => loadImageFile(e.target.files?.[0]));
  document.addEventListener('paste', (e) => {
    if (panel.hidden) return;
    const item = Array.from(e.clipboardData?.items || []).find((x) => x.type.startsWith('image/'));
    if (item) loadImageFile(item.getAsFile());
  });

  $('ff-rot').addEventListener('input', (e) => {
    setRotation(Number(e.target.value));
  });
  $('ff-rot-m90').addEventListener('click', () => {
    setRotation(state.rotDeg - 90);
  });
  $('ff-rot-p90').addEventListener('click', () => {
    setRotation(state.rotDeg + 90);
  });
  $('ff-reset-rot')?.addEventListener('click', () => {
    setRotation(0);
  });
  $('ff-reset-crop').addEventListener('click', () => {
    state.crop = null;
    drawEditor();
  });
  $('ff-grid-toggle')?.addEventListener('click', () => {
    setShowGrid(!state.showGrid);
  });
  $('ff-preview-box')?.addEventListener('click', openPreviewDialog);
  const previewDlg = $('ff-preview-dialog');
  $('ff-preview-dialog-close')?.addEventListener('click', () => previewDlg?.close());
  if (previewDlg) {
    previewDlg.addEventListener('click', (ev) => {
      if (ev.target === previewDlg) previewDlg.close();
    });
  }

  const threshOn = $('ff-thresh-on');
  const colorOn = $('ff-color-on');
  threshOn.addEventListener('change', () => {
    if (threshOn.checked) {
      if (colorOn) colorOn.checked = false;
      setPickingColor(false);
    }
    syncThresholdSlider();
    drawEditor();
  });
  if (colorOn) {
    colorOn.addEventListener('change', () => {
      if (colorOn.checked) {
        threshOn.checked = false;
      } else {
        setPickingColor(false);
      }
      syncThresholdSlider();
      drawEditor();
    });
  }
  const colorSwatch = $('ff-color-swatch');
  if (colorSwatch) {
    colorSwatch.addEventListener('click', () => {
      setPickingColor(!state.pickingColor);
    });
  }

  $('ff-thresh').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (colorOn?.checked) {
      state.colorRangeVal = val;
    } else {
      state.threshVal = val;
    }
    $('ff-thresh-val').textContent = String(val);
    drawEditor();
  });
  $('ff-invert').addEventListener('change', drawEditor);
  $('ff-search-btn').addEventListener('click', runImageSearch);

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.pickingColor) {
      setPickingColor(false);
    }
  });

  const canvas = $('ff-canvas');
  const toCoords = (ev) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, ((ev.clientX - rect.left) * canvas.width) / rect.width)),
      y: Math.max(0, Math.min(canvas.height, ((ev.clientY - rect.top) * canvas.height) / rect.height)),
    };
  };
  canvas.addEventListener('mousedown', (ev) => {
    if (!state.img) return;
    if (state.pickingColor) {
      const p = toCoords(ev);
      const src = state.rotCanvas || getRotatedCanvas();
      if (src) {
        const px = Math.min(src.width - 1, Math.max(0, Math.floor(p.x)));
        const py = Math.min(src.height - 1, Math.max(0, Math.floor(p.y)));
        const data = src.getContext('2d').getImageData(px, py, 1, 1).data;
        state.pickedColor = { r: data[0], g: data[1], b: data[2] };
        updateColorSwatch();
      }
      setPickingColor(false);
      if (colorOn) colorOn.checked = true;
      threshOn.checked = false;
      syncThresholdSlider();
      drawEditor();
      return;
    }
    state.dragging = true;
    state.dragStart = toCoords(ev);
  });
  window.addEventListener('mousemove', (ev) => {
    if (!state.dragging || !state.dragStart) return;
    const p = toCoords(ev);
    const x = Math.min(state.dragStart.x, p.x);
    const y = Math.min(state.dragStart.y, p.y);
    const w = Math.max(4, Math.abs(p.x - state.dragStart.x));
    const h = Math.max(4, Math.abs(p.y - state.dragStart.y));
    state.crop = { x, y, w, h };
    drawEditor();
  });
  window.addEventListener('mouseup', () => {
    state.dragging = false;
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindUI);
} else {
  bindUI();
}
