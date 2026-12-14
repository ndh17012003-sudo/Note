'use strict';

/* ------------------------------------------------------------------
 * Note – giấy nháp ghim góc màn hình.
 * Chạy trong Tauri (window.__TAURI__) hoặc mở thẳng trong trình duyệt
 * để xem thử (khi đó dữ liệu lưu vào localStorage).
 * ------------------------------------------------------------------ */

const TAURI = window.__TAURI__;
const invoke = TAURI ? TAURI.core.invoke : null;
const listen = TAURI ? TAURI.event.listen : null;

const W = 390, H = 470, ANGLE = -1.2 * Math.PI / 180;
const OFF = { x: -W - 60, y: H - 90 };
const CORNER = { x: W, y: H };

const PAPERS = [
  { name: 'Giấy vở kem', rgb: [247, 238, 212], ink: '#26304f', line: [70, 110, 170, .28], margin: 'rgba(200,70,60,.40)', a: '#fffaea', b: '#d8c79c', back: '#efe4c4' },
  { name: 'Giấy kraft', rgb: [206, 170, 120], ink: '#2b1d10', line: [80, 50, 20, .20], margin: 'rgba(80,50,20,.22)', a: '#e4c79c', b: '#9e7a48', back: '#c29c68' },
  { name: 'Giấy bạc hà', rgb: [222, 238, 224], ink: '#1c3326', line: [40, 100, 80, .24], margin: 'rgba(200,70,60,.35)', a: '#f4fbf5', b: '#b6cfba', back: '#d2e4d4' },
  { name: 'Giấy hồng', rgb: [250, 226, 222], ink: '#4a1d24', line: [160, 70, 80, .22], margin: 'rgba(160,70,80,.35)', a: '#fff4f2', b: '#d9b5b0', back: '#f0d4cf' },
  { name: 'Bảng phấn', rgb: [42, 47, 44], ink: '#eef0e4', line: [255, 255, 255, .08], margin: 'rgba(255,255,255,.14)', a: '#4a514d', b: '#1c201e', back: '#353b37', dark: true }
];
const SCRAP_TILT = [-6, 4, -2, 7, -4];

const WELCOME = [
  'Chào mừng đến với Note!',
  '– Gõ gì cũng được, tự lưu ngay.',
  '– Kéo góc dưới phải để lật tờ.',
  '– Ctrl+Alt+T: trong suốt',
  '– Ctrl+Alt+X: thao tác xuyên qua',
  '– Ctrl+Alt+N: cất / mở tờ giấy'
].join('\n');

const $ = (id) => document.getElementById(id);
const body = document.body;

/* ---------- Trạng thái ---------- */
let st = { v: 1, pages: [{ text: WELCOME, created: Date.now() }], cur: 0, paper: 0, glass: false, opacity: 0, collapsed: false };
let through = false;
let flip = null;            // null | 'fwd' | 'back'
let P = { ...CORNER };      // điểm góc giấy đang bị kéo, toạ độ trong tờ giấy
let drag = null, raf = 0;
let layers = null;          // { top, under, shade } khi đang lật

/* ---------- Lưu / tải ---------- */
let saveTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 350);
}
async function saveNow() {
  clearTimeout(saveTimer);
  const data = JSON.stringify(st);
  try {
    if (invoke) await invoke('save_data', { data });
    else localStorage.setItem('note-data', data);
    const s = $('stamp');
    s.classList.remove('hit'); void s.offsetWidth; s.classList.add('hit');
  } catch (e) { console.error('Không lưu được', e); }
}
async function load() {
  try {
    const raw = invoke ? await invoke('load_data') : localStorage.getItem('note-data');
    if (raw) {
      const d = JSON.parse(raw);
      if (d && Array.isArray(d.pages) && d.pages.length) st = { ...st, ...d };
    }
  } catch (e) { console.error('Không đọc được dữ liệu', e); }
  st.cur = Math.min(Math.max(0, st.cur | 0), st.pages.length - 1);
  st.paper = Math.min(Math.max(0, st.paper | 0), PAPERS.length - 1);
}

/* ---------- Giao diện ---------- */
function fmtDate(t) {
  const d = new Date(t || Date.now());
  const days = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  return days[d.getDay()] + ', ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
}

function applyTheme() {
  const p = PAPERS[st.paper];
  const a = st.glass ? st.opacity / 100 : 1;
  const r = document.documentElement.style;
  r.setProperty('--paper', `rgba(${p.rgb.join(',')},${a})`);
  r.setProperty('--paper-solid', `rgb(${p.rgb.join(',')})`);
  r.setProperty('--ink', p.ink);
  r.setProperty('--a', a);
  r.setProperty('--line', a < .08 ? 'transparent' : `rgba(${p.line[0]},${p.line[1]},${p.line[2]},${p.line[3] * Math.max(a, .35)})`);
  r.setProperty('--margin', p.margin);
  r.setProperty('--grain', ((p.dark ? .5 : .28) * a).toFixed(3));
  r.setProperty('--flapA', p.a);
  r.setProperty('--flapB', p.b);
  r.setProperty('--halo', st.glass && a < .5
    ? (p.dark ? '0 0 1px #000,0 0 2px #000,0 0 4px rgba(0,0,0,.8)' : '0 0 1px #fff,0 0 2px #fff,0 0 3px #fff,0 0 5px rgba(255,255,255,.7)')
    : 'none');
  body.classList.toggle('glass', st.glass);
  body.classList.toggle('clear', st.glass && a < .1);
  $('btn-glass').classList.toggle('on', st.glass);
  $('opacity').value = st.opacity;
  $('opacity-val').textContent = st.opacity + '%';
  [...$('papers').children].forEach((b, i) => b.classList.toggle('on', i === st.paper));
}

function updatePager() {
  const total = st.pages.length;
  $('page-label').textContent = (st.cur + 1) + '/' + total;
  $('btn-prev').disabled = st.cur === 0;
  $('peek-sub').textContent = 'Tờ ' + (st.cur + 1) + ' / ' + total + ' · bấm để mở';
  body.classList.toggle('has-prev', st.cur > 0);
}

function pageEl(i, editable) {
  const page = st.pages[i] || { text: '', created: Date.now() };
  const el = document.createElement('div');
  el.className = 'page';
  el.innerHTML =
    '<div class="margin"></div>' +
    '<header data-tauri-drag-region><span class="title" data-tauri-drag-region>Giấy nháp</span>' +
    '<span class="label" data-tauri-drag-region></span></header>' +
    '<textarea spellcheck="false" aria-label="Nội dung ghi chú" placeholder="Tờ mới tinh…"></textarea>' +
    '<div class="shade"></div>';
  el.querySelector('.label').textContent = 'Tờ ' + (i + 1) + ' · ' + fmtDate(page.created);
  const ta = el.querySelector('textarea');
  ta.value = page.text;
  if (editable) {
    ta.addEventListener('input', () => {
      if (!st.pages[i]) st.pages[i] = { text: '', created: Date.now() };
      st.pages[i].text = ta.value;
      scheduleSave();
    });
  } else {
    ta.readOnly = true;
    ta.tabIndex = -1;
  }
  return el;
}

function buildIdle() {
  const stack = $('stack');
  stack.replaceChildren();
  const el = pageEl(st.cur, true);
  el.classList.add('dog');
  stack.append(el);
  layers = null;
  updatePager();
}

function buildFlip(topIdx) {
  const stack = $('stack');
  const scrollTop = stack.querySelector('textarea')?.scrollTop || 0;
  const under = pageEl(topIdx + 1, false);
  const top = pageEl(topIdx, false);
  if (topIdx === st.cur) top.querySelector('textarea').scrollTop = scrollTop;
  stack.replaceChildren(under, top);
  layers = { top, under, shade: under.querySelector('.shade') };
}

/* ---------- Hình học lật giấy ---------- */
function clipPoly(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length], fa = f(A), fb = f(B);
    if (fa >= 0) out.push(A);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t });
    }
  }
  return out;
}
const polyCss = (poly) => poly.length < 3 ? 'polygon(0 0,0 0,0 0)'
  : 'polygon(' + poly.map((p) => p.x.toFixed(1) + 'px ' + p.y.toFixed(1) + 'px').join(',') + ')';
function gline(u) {
  const th = Math.atan2(u.x, -u.y);
  const L = Math.abs(W * Math.sin(th)) + Math.abs(H * Math.cos(th));
  return { deg: th * 180 / Math.PI, t: (X) => (((X.x - W / 2) * u.x + (X.y - H / 2) * u.y) / L + .5) * 100 };
}

function drawFlip() {
  if (!layers) return;
  const p = PAPERS[st.paper];
  const flap = $('flap');
  const d = { x: W - P.x, y: H - P.y }, len = Math.hypot(d.x, d.y);
  if (len < 1) {
    layers.top.style.clipPath = 'none';
    layers.under.style.clipPath = 'polygon(0 0,0 0,0 0)';
    layers.shade.style.background = 'none';
    flap.style.clipPath = 'polygon(0 0,0 0,0 0)';
    return;
  }
  const n = { x: d.x / len, y: d.y / len }, M = { x: (W + P.x) / 2, y: (H + P.y) / 2 };
  const side = (X) => (X.x - M.x) * n.x + (X.y - M.y) * n.y;
  const rect = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const keep = clipPoly(rect, (X) => -side(X));
  const cut = clipPoly(rect, side);
  const flapPoly = cut.map((X) => { const k = 2 * side(X); return { x: X.x - k * n.x, y: X.y - k * n.y }; });

  layers.top.style.clipPath = polyCss(keep);
  // Tờ dưới chỉ lộ ra ở phần đã bị lật lên (quan trọng khi giấy trong suốt).
  layers.under.style.clipPath = polyCss(cut);

  const g1 = gline({ x: -n.x, y: -n.y }), t0 = g1.t(M), t1 = g1.t(P);
  flap.style.clipPath = polyCss(flapPoly);
  flap.style.background = `linear-gradient(${g1.deg.toFixed(1)}deg, ${p.b} ${t0.toFixed(1)}%, ${p.a} ${(t0 + (t1 - t0) * .22).toFixed(1)}%, ${p.back} ${t1.toFixed(1)}%)`;
  const a = st.glass ? Math.max(st.opacity / 100, .25) : 1;
  $('flap-wrap').style.opacity = (a * Math.max(0, Math.min(1, (P.x + W + 60) / (W * .55)))).toFixed(3);

  const g2 = gline(n), u0 = g2.t(M);
  layers.shade.style.background = `linear-gradient(${g2.deg.toFixed(1)}deg, rgba(0,0,0,${(.38 * a).toFixed(2)}) ${u0.toFixed(1)}%, rgba(0,0,0,0) ${(u0 + 9).toFixed(1)}%)`;
  layers.shade.style.clipPath = polyCss(cut);
}

function startFlip(mode, startP) {
  const topIdx = mode === 'fwd' ? st.cur : st.cur - 1;
  if (mode === 'fwd' && st.cur >= st.pages.length - 1) {
    // Lật qua tờ cuối: thêm sẵn một tờ trắng ở dưới.
    st.pages.push({ text: '', created: Date.now() });
  }
  flip = mode;
  body.classList.add('flipping');
  buildFlip(topIdx);
  P = { ...startP };
  drawFlip();
}

function animateTo(to, done) {
  cancelAnimationFrame(raf);
  const from = { ...P }, t0 = performance.now();
  const dur = Math.max(260, Math.min(560, Math.hypot(to.x - from.x, to.y - from.y) * .75));
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    P = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * 28 };
    drawFlip();
    if (k < 1) raf = requestAnimationFrame(step); else done();
  };
  raf = requestAnimationFrame(step);
}

function endFlip(dir) {
  if (dir) st.cur += dir;
  // Không giữ những tờ trắng ở cuối xấp (ví dụ khi lật ngược lại từ tờ mới).
  while (st.pages.length - 1 > st.cur && !st.pages[st.pages.length - 1].text.trim()) st.pages.pop();
  flip = null;
  body.classList.remove('flipping');
  $('flap-wrap').style.opacity = '';
  P = { ...CORNER };
  buildIdle();
  scheduleSave();
  if (dir) setTimeout(() => $('stack').querySelector('textarea')?.focus({ preventScroll: true }), 10);
}

function goNext() {
  if (flip) return;
  startFlip('fwd', CORNER);
  animateTo(OFF, () => endFlip(1));
}
function goPrev() {
  if (flip || st.cur === 0) return;
  startFlip('back', OFF);
  animateTo(CORNER, () => endFlip(-1));
}

/* Đổi toạ độ màn hình sang toạ độ trong tờ giấy (tờ giấy đang nghiêng). */
function localPoint(e) {
  const r = $('note').getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const dx = e.clientX - cx, dy = e.clientY - cy;
  const c = Math.cos(-ANGLE), s = Math.sin(-ANGLE);
  return { x: dx * c - dy * s + W / 2, y: dx * s + dy * c + H / 2 };
}
function dragPoint(e) {
  const l = localPoint(e);
  const x = drag.mode === 'fwd' ? l.x : 2 * l.x - W;
  return { x: Math.max(-W - 60, Math.min(W, x)), y: Math.max(H * .25, Math.min(H + 30, l.y)) };
}

function onGrabDown(e, mode) {
  if (flip || (mode === 'back' && st.cur === 0) || e.button !== 0) return;
  e.preventDefault();
  cancelAnimationFrame(raf);
  e.currentTarget.setPointerCapture(e.pointerId);
  drag = { mode, x0: e.clientX, y0: e.clientY, moved: false };
  startFlip(mode, mode === 'fwd' ? CORNER : dragPoint(e));
}
function onGrabMove(e) {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) drag.moved = true;
  P = dragPoint(e);
  drawFlip();
}
function onGrabUp() {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.mode === 'fwd') {
    if (!d.moved || P.x < W * .4) animateTo(OFF, () => endFlip(1));
    else animateTo(CORNER, () => endFlip(0));
  } else {
    if (!d.moved || P.x > -W * .3) animateTo(CORNER, () => endFlip(-1));
    else animateTo(OFF, () => endFlip(0));
  }
}
for (const [id, mode] of [['grab-next', 'fwd'], ['grab-prev', 'back']]) {
  const g = $(id);
  g.addEventListener('pointerdown', (e) => onGrabDown(e, mode));
  g.addEventListener('pointermove', onGrabMove);
  g.addEventListener('pointerup', onGrabUp);
  g.addEventListener('pointercancel', onGrabUp);
}
// Dự phòng: nếu tay nắm mất "pointer capture", vẫn theo dõi chuột trên cả cửa sổ.
window.addEventListener('pointermove', (e) => { if (drag && e.target.className !== 'grab') onGrabMove(e); });
window.addEventListener('pointerup', onGrabUp);

/* ---------- Trong suốt / xuyên qua / thu nhỏ ---------- */
function toggleGlass() {
  st.glass = !st.glass;
  applyTheme();
  scheduleSave();
}

function setThrough(on) {
  through = on;
  body.classList.toggle('through', on);
  $('btn-through').classList.toggle('on', on);
}

async function toggleThrough() {
  const on = !through;
  setThrough(on);
  if (invoke) await invoke('set_click_through', { on });
}

let collapsing = false;
async function setCollapsed(collapsed) {
  if (collapsing || flip) return;
  collapsing = true;
  st.collapsed = collapsed;
  scheduleSave();
  if (collapsed) {
    // Tab thu nhỏ phải bấm được, nên tắt xuyên qua khi cất tờ giấy.
    if (through) { setThrough(false); if (invoke) await invoke('set_click_through', { on: false }); }
    body.classList.add('closing');
    await new Promise((r) => setTimeout(r, 240));
    if (invoke) await invoke('set_collapsed', { collapsed: true });
    body.classList.remove('closing');
    body.classList.add('collapsed');
  } else {
    if (invoke) await invoke('set_collapsed', { collapsed: false });
    body.classList.remove('collapsed');
    body.classList.add('opening');
    setTimeout(() => body.classList.remove('opening'), 450);
    setTimeout(() => $('stack').querySelector('textarea')?.focus({ preventScroll: true }), 50);
  }
  collapsing = false;
}

/* ---------- Gắn sự kiện ---------- */
function buildPapers() {
  const box = $('papers');
  PAPERS.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'scrap';
    b.title = p.name;
    b.setAttribute('aria-label', p.name);
    b.style.background = `rgb(${p.rgb.join(',')})`;
    b.style.transform = `rotate(${SCRAP_TILT[i]}deg)`;
    b.addEventListener('click', () => { st.paper = i; applyTheme(); scheduleSave(); });
    box.append(b);
  });
}

$('btn-glass').addEventListener('click', toggleGlass);
$('btn-through').addEventListener('click', toggleThrough);
$('btn-collapse').addEventListener('click', () => setCollapsed(true));
$('peek').addEventListener('click', () => setCollapsed(false));
$('btn-prev').addEventListener('click', goPrev);
$('btn-next').addEventListener('click', goNext);
$('opacity').addEventListener('input', (e) => { st.opacity = Number(e.target.value); applyTheme(); scheduleSave(); });

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'PageDown') { e.preventDefault(); goNext(); }
  else if (e.ctrlKey && e.key === 'PageUp') { e.preventDefault(); goPrev(); }
});
window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

/* ---------- Khởi động ---------- */
(async function init() {
  buildPapers();
  await load();
  applyTheme();
  buildIdle();
  if (listen) {
    await listen('click-through', (ev) => setThrough(!!ev.payload));
    await listen('toggle-glass', () => toggleGlass());
    await listen('toggle-collapse', () => setCollapsed(!st.collapsed));
    await listen('before-quit', () => saveNow());
    setThrough(await invoke('get_click_through'));
  }
  if (st.collapsed) {
    if (invoke) await invoke('set_collapsed', { collapsed: true });
    body.classList.add('collapsed');
  }
})();
