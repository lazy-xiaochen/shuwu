import { dbDel, dbGet, dbMarksByBook, dbPut, dbRecordReading } from './db.js';
import {
  $, $$, HL_COLORS, bumpMark, downloadText, esc, formatChars, loadAll,
  mdForBook, plainLen, savePrefs, state, today, toast, triggerRender,
  uiConfirm, uiDialog, uid,
} from './state.js';

const FONTS = {
  song: '"Songti SC","Noto Serif CJK SC","Source Han Serif SC",serif',
  hei: '-apple-system,"PingFang SC","Microsoft YaHei",sans-serif',
  sys: 'inherit',
};

const SHEETS = ['#rToc', '#rMarks', '#rSearch', '#rNoteSheet', '#rSet'];
const READING_CPM = 400;
const IDLE_LIMIT_MS = 90000;

let R = null;
let saveT = 0;
let progRaf = 0;
let lastTop = 0;
let selT = 0;
let G = null;
let rzT = 0;
let seekRaf = 0;
let seekX = 0;
let pendingSel = null;

/* Reading timer state */
let timerInterval = 0;
let lastTickMs = 0;
let lastActiveMs = 0;
let unFlushedSec = 0;
let flushCounter = 0;

export function isReaderOpen() {
  return !!R;
}

function isWideDesktop() {
  return window.innerWidth >= 1024;
}

/* ---------- Theme & Prefs ---------- */

function themeName() {
  const th = state.prefs.th;
  return th === 'auto'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'sepia'
    : th;
}

export function applyReaderPrefs() {
  const p = state.prefs;
  const rd = $('#reader');
  const c = $('#rcontent');
  if (!rd || !c) return;
  ['th-light', 'th-sepia', 'th-green', 'th-dark'].forEach(k => rd.classList.remove(k));
  rd.classList.add('th-' + themeName());
  c.style.setProperty('--rfs', p.fs + 'px');
  c.style.setProperty('--rlh', String(p.lh));
  c.style.setProperty('--rpg', String(p.pg));
  c.style.setProperty('--rff', FONTS[p.ff] || FONTS.song);
  $('#fsVal').textContent = p.fs;
  const pv = $('#pvText');
  if (pv) {
    pv.style.fontSize = Math.max(12, p.fs - 5) + 'px';
    pv.style.lineHeight = p.lh;
  }
  $('#lhIn').value = p.lh;
  $('#pgIn').value = p.pg;
  $$('#rSet .sw').forEach(s => s.classList.toggle('on', s.dataset.th === p.th));
  $$('#rSet [data-pad]').forEach(b => b.classList.toggle('on', +b.dataset.pad === +p.pad));
  $$('#rSet [data-ff]').forEach(b => b.classList.toggle('on', b.dataset.ff === p.ff));
  $$('#rSet [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === p.mode));
  $$('#rSet [data-spread]').forEach(b => b.classList.toggle('on', b.dataset.spread === (p.spread || 'auto')));
  const sr = $('#spreadRow');
  if (sr) sr.style.display = p.mode === 'paged' ? '' : 'none';
  const spBtn = $('#rSpreadBtn');
  if (spBtn) spBtn.classList.toggle('on', p.mode === 'paged' && (p.spread || 'auto') === 'auto');
}

function syncSidebarsClass() {
  const rd = $('#reader');
  if (!rd) return;
  const wide = isWideDesktop();
  const showL = wide && !!state.prefs.sideToc;
  const showR = wide && !!state.prefs.sideNotes;
  rd.classList.toggle('side-l', showL);
  rd.classList.toggle('side-r', showR);
  if ($('#rTocBtn')) $('#rTocBtn').classList.toggle('on', showL);
  if ($('#rMarkBtn')) $('#rMarkBtn').classList.toggle('on', showR);
}

function measureBars() {
  const rd = $('#reader');
  const t = $('#rTop');
  const b = $('#rBottom');
  if (!rd || !t || !b) return;
  rd.style.setProperty('--rtop', t.offsetHeight + 'px');
  rd.style.setProperty('--rbot', b.offsetHeight + 'px');
}

function setBars(show) {
  $('#reader').classList.toggle('bars-hide', !show);
}

function closeSheets() {
  SHEETS.forEach(s => {
    const el = $(s);
    if (el) el.classList.remove('open');
  });
}

function anySheet() {
  return SHEETS.some(s => $(s)?.classList.contains('open'));
}

/* ---------- Reading Time Tracker ---------- */

function markActive() {
  lastActiveMs = Date.now();
}

async function flushReadingTime() {
  if (!R || unFlushedSec < 1) return;
  const sec = Math.floor(unFlushedSec);
  unFlushedSec -= sec;
  R.book.readSec = (R.book.readSec || 0) + sec;
  try {
    await dbRecordReading(today(), R.book.id, sec);
    await dbPut('books', R.book);
  } catch (e) {}
}

function startTimer() {
  stopTimer();
  lastTickMs = Date.now();
  lastActiveMs = lastTickMs;
  unFlushedSec = 0;
  flushCounter = 0;
  timerInterval = setInterval(() => {
    const now = Date.now();
    const dt = (now - lastTickMs) / 1000;
    lastTickMs = now;
    if (R && document.visibilityState === 'visible' && now - lastActiveMs < IDLE_LIMIT_MS && dt > 0 && dt < 10) {
      unFlushedSec += dt;
      flushCounter++;
      if (flushCounter >= 15) {
        flushCounter = 0;
        flushReadingTime();
      }
    }
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = 0;
  }
}

/* ---------- Persistent Highlight Engine ---------- */

function getTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeValue && n.nodeValue.length) nodes.push(n);
  }
  return nodes;
}

function computeSelectionOffset(range, root) {
  if (!root || !root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  const nodes = getTextNodes(root);
  let acc = 0;
  let startOff = -1;
  let endOff = -1;
  for (const node of nodes) {
    if (node === range.startContainer) startOff = acc + range.startOffset;
    if (node === range.endContainer) endOff = acc + range.endOffset;
    acc += node.nodeValue.length;
  }
  if (startOff < 0 || endOff < 0) {
    try {
      const pre = document.createRange();
      pre.selectNodeContents(root);
      pre.setEnd(range.startContainer, range.startOffset);
      startOff = pre.toString().length;
      endOff = startOff + range.toString().length;
    } catch (e) {
      return null;
    }
  }
  if (endOff <= startOff) return null;
  return { offset: startOff, length: endOff - startOff };
}

function wrapRangeByOffset(root, start, length, className, attrs = {}) {
  const end = start + length;
  const nodes = getTextNodes(root);
  let pos = 0;
  const targets = [];
  for (const node of nodes) {
    const len = node.nodeValue.length;
    const ns = pos;
    const ne = pos + len;
    if (ne > start && ns < end) {
      targets.push({
        node,
        s: Math.max(0, start - ns),
        e: Math.min(len, end - ns),
      });
    }
    pos = ne;
    if (pos >= end) break;
  }
  let firstEl = null;
  for (let i = targets.length - 1; i >= 0; i--) {
    const { node, s, e } = targets[i];
    if (s >= e) continue;
    let mid = node;
    if (e < mid.nodeValue.length) mid.splitText(e);
    if (s > 0) mid = mid.splitText(s);
    const mark = document.createElement('mark');
    mark.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (v != null) mark.setAttribute(k, String(v));
    }
    mid.parentNode.insertBefore(mark, mid);
    mark.appendChild(mid);
    firstEl = mark;
  }
  return firstEl;
}

function applyChapterHighlights() {
  if (!R) return;
  const body = $('#rbody');
  if (!body) return;
  const chMarks = R.marks
    .filter(m => m.type === 'ex' && m.ch === R.ch)
    .slice()
    .sort((a, b) => (b.offset ?? -1) - (a.offset ?? -1));

  if (!chMarks.length) return;
  const fullText = body.textContent || '';
  const used = [];
  const overlaps = (s, e) => used.some(([us, ue]) => s < ue && e > us);

  for (const m of chMarks) {
    let off = typeof m.offset === 'number' && m.offset >= 0 ? m.offset : -1;
    let len = typeof m.length === 'number' && m.length > 0 ? m.length : (m.text || '').length;
    if (off < 0 || fullText.slice(off, off + len).trim() !== (m.text || '').trim()) {
      const idx = m.text ? fullText.indexOf(m.text) : -1;
      if (idx >= 0) {
        off = idx;
        len = m.text.length;
      } else {
        continue;
      }
    }
    if (overlaps(off, off + len)) continue;
    used.push([off, off + len]);
    const color = m.color || 'amber';
    const cls = `hl hl-${color}${m.note ? ' has-note' : ''}`;
    wrapRangeByOffset(body, off, len, cls, {
      'data-mid': m.id,
      title: m.note ? `想法：${m.note}` : '点击查看或添加想法',
    });
  }
}

function scrollOrFlipToElement(el, pulse = true) {
  if (!R || !el) return;
  if (state.prefs.mode === 'paged') {
    const c = $('#rcontent');
    const cRect = c.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const relX = eRect.left - cRect.left;
    const targetPage = Math.max(0, Math.min(R.pageCount - 1, Math.floor(relX / Math.max(1, R.pitch))));
    R.page = targetPage;
    applyPage(true);
  } else {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  if (pulse) {
    el.classList.remove('hl-pulse');
    void el.offsetWidth;
    el.classList.add('hl-pulse');
  }
}

/* ---------- Paged & Wide-Screen Dual-Spread Layout ---------- */

function clearPaged() {
  const sc = $('#rscroll');
  const c = $('#rcontent');
  $('#reader').classList.remove('spread');
  sc.style.paddingLeft = '';
  sc.style.paddingRight = '';
  c.style.width = '';
  c.style.height = '';
  c.style.padding = '';
  c.style.columnWidth = '';
  c.style.columnGap = '';
  c.style.columnFill = '';
  c.style.transform = '';
  c.classList.remove('pg');
}

function safeAreaInsets() {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;' +
    'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const insets = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return insets;
}

function layoutPaged() {
  if (!R) return;
  const rd = $('#reader');
  const sc = $('#rscroll');
  const c = $('#rcontent');
  const VW = sc.clientWidth || window.innerWidth;
  const VH = sc.clientHeight;
  if (!VW || !VH) {
    R.pageCount = 1;
    R.pitch = Math.max(1, VW);
    R.colsPerPage = 1;
    return;
  }

  const useSpread = (state.prefs.spread || 'auto') === 'auto' && VW >= 760;
  rd.classList.toggle('spread', useSpread);

  const PADX = Math.round(Math.max(16, Math.min(54, VW * (+state.prefs.pad || 0.065))));
  const safe = safeAreaInsets();
  sc.style.paddingLeft = PADX + safe.left + 'px';
  sc.style.paddingRight = PADX + safe.right + 'px';

  const innerVW = Math.max(120, VW - PADX * 2 - safe.left - safe.right);
  const padT = 14;
  const padB = 18;

  let colW;
  let gap;
  let pitch;
  if (useSpread) {
    gap = Math.max(44, Math.min(72, Math.round(PADX * 1.4)));
    colW = Math.max(160, Math.floor((innerVW - gap) / 2));
    pitch = (colW + gap) * 2;
    R.colsPerPage = 2;
  } else {
    colW = innerVW;
    gap = PADX * 2;
    pitch = colW + gap;
    R.colsPerPage = 1;
  }

  R.pitch = pitch;
  const colStep = colW + gap;
  c.style.padding = padT + 'px 0 ' + padB + 'px';
  c.style.columnWidth = colW + 'px';
  c.style.columnGap = gap + 'px';
  c.style.columnFill = 'auto';

  c.style.width = colW + 'px';
  c.style.height = 'auto';
  const naturalH = Math.max(0, c.scrollHeight - padT - padB);
  const pageInner = Math.max(60, VH - padT - padB);

  c.style.height = VH + 'px';
  const sw = Number(c.scrollWidth) || 0;
  let totalCols = Math.round((sw + gap) / colStep);
  if (!isFinite(totalCols) || totalCols < 1) totalCols = 1;

  if (totalCols <= 1 && naturalH > pageInner + 4) {
    totalCols = Math.max(1, Math.ceil(naturalH / (pageInner * 0.94)));
  }
  totalCols = Math.min(totalCols, 4000);

  for (let i = 0; i < 4; i++) {
    const w = totalCols * colStep - gap;
    c.style.width = w + 'px';
    const over = (Number(c.scrollWidth) || 0) - w;
    if (!(over > 2)) break;
    totalCols = Math.min(4000, totalCols + Math.max(1, Math.ceil(over / colStep)));
  }

  R.pageCount = Math.max(1, Math.ceil(totalCols / R.colsPerPage));
}

function applyPage(anim) {
  if (!R) return;
  const c = $('#rcontent');
  c.classList.toggle('pg', !!anim);
  c.style.transform = 'translateX(' + -R.page * R.pitch + 'px)';
  if (anim) {
    setTimeout(() => {
      const el = $('#rcontent');
      if (el) el.classList.remove('pg');
    }, 240);
  }
  updateProg();
  savePos();
}

/* ---------- Docked Sidebars (Desktop 3-Pane Mode) ---------- */

function renderSideToc() {
  if (!R) return;
  const host = $('#rSideLeftBody');
  if (!host) return;
  const hasVol = (R.vols || []).length > 0;
  let html = '';
  let lastVol = null;
  R.chapters.forEach((c, i) => {
    const v = typeof c.vol === 'number' ? c.vol : -1;
    if (hasVol && v !== lastVol) {
      html += `<div class="volhead">${esc(v >= 0 ? R.vols[v] || '未命名卷' : '卷外')}</div>`;
      lastVol = v;
    }
    html += `<div class="rs-item ${i === R.ch ? 'cur' : ''}" data-sich="${i}" role="button" tabindex="0">${esc(
      c.title || '第 ' + (i + 1) + ' 节'
    )}</div>`;
  });
  host.innerHTML = html;
  host.querySelectorAll('[data-sich]').forEach(el => {
    const go = () => showChapter(+el.dataset.sich, 0);
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
  const cur = host.querySelector('.cur');
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
}

function renderSideNotes() {
  if (!R) return;
  const host = $('#rSideRightBody');
  const cntEl = $('#rSideRightCnt');
  if (cntEl) cntEl.textContent = String(R.marks.length);
  if (!host) return;
  if (!R.marks.length) {
    host.innerHTML = `<div class="muted" style="text-align:center;padding:24px 8px;line-height:1.8">选中正文即可高亮写想法，或点上方「＋ 书签」。</div>`;
    return;
  }
  host.innerHTML = R.marks
    .map(m => {
      const color = m.color || 'amber';
      if (m.type === 'bm') {
        return `<div class="rs-note" data-rsgo="${esc(m.id)}" role="button" tabindex="0">
          <div class="rs-note-t">🔖 书签</div>
          <div class="rs-note-meta">${esc(m.chTitle || '')} · ${new Date(m.created).toLocaleDateString('zh-CN')}</div>
        </div>`;
      }
      return `<div class="rs-note" data-rsgo="${esc(m.id)}" role="button" tabindex="0">
        <div class="rs-note-q c-${esc(color)}">${esc((m.text || '').slice(0, 120))}${(m.text || '').length > 120 ? '…' : ''}</div>
        ${m.note ? `<div class="rs-note-b">${esc(m.note)}</div>` : ''}
        <div class="rs-note-meta">
          <span>${m.note ? '想法' : '高亮'} · ${esc(m.chTitle || '')}</span>
          <button class="link-btn" data-rsedit="${esc(m.id)}">编辑</button>
        </div>
      </div>`;
    })
    .join('');

  host.querySelectorAll('[data-rsgo]').forEach(el => {
    const go = () => {
      const m = R.marks.find(x => x.id === el.dataset.rsgo);
      if (!m) return;
      if (m.type === 'bm') showChapter(m.ch || 0, m.r || 0);
      else showChapter(m.ch || 0, m.r || 0, { markId: m.id });
    };
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
  host.querySelectorAll('[data-rsedit]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const m = R.marks.find(x => x.id === btn.dataset.rsedit);
      if (m) openNoteSheet(m);
    };
  });
}

function refreshDockPanels() {
  if (!R) return;
  if (isWideDesktop()) {
    if (state.prefs.sideToc) renderSideToc();
    if (state.prefs.sideNotes) renderSideNotes();
  }
}

/* ---------- Chapter Rendering ---------- */

function hookImgs() {
  if (!R) return;
  $('#rcontent')
    .querySelectorAll('img')
    .forEach(img => {
      if (img.complete) return;
      img.addEventListener(
        'load',
        () => {
          if (!R) return;
          if (state.prefs.mode === 'paged') {
            const p = R.page;
            layoutPaged();
            R.page = Math.min(p, R.pageCount - 1);
            applyPage(false);
          } else if (Date.now() < (R.restoreUntil || 0)) {
            const sc = $('#rscroll');
            sc.scrollTop = R.anchor * (sc.scrollHeight - sc.clientHeight);
          }
        },
        { once: true }
      );
    });
}

function showChapter(i, ratio, opts = {}) {
  if (!R) return;
  markActive();
  ratio = Math.max(0, Math.min(1, Number(ratio) || 0));
  i = Math.max(0, Math.min(R.chapters.length - 1, i | 0));
  R.ch = i;
  const ch = R.chapters[i] || { title: '', html: '' };
  const isLast = i === R.chapters.length - 1;
  const box = $('#rcontent');
  const capText =
    typeof ch.vol === 'number' && ch.vol >= 0 && R.vols && R.vols[ch.vol]
      ? R.vols[ch.vol]
      : '第 ' + (i + 1) + ' 章 / 共 ' + R.chapters.length + ' 章';

  box.innerHTML =
    `<div class="chcap">${esc(capText)}</div>` +
    `<div id="rbody">${ch.html}</div>` +
    '<div class="endmark"><i></i><b></b><i></i></div>' +
    `<div class="rnav"><button id="inPrev" ${i === 0 ? 'disabled' : ''}>上一章</button><button id="inNext">${
      isLast ? '读完了' : '下一章'
    }</button></div>`;

  $('#inPrev').onclick = () => showChapter(R.ch - 1, 0);
  $('#inNext').onclick = () => {
    if (R.ch === R.chapters.length - 1) finishBook();
    else showChapter(R.ch + 1, 0);
  };

  applyChapterHighlights();

  let focusEl = null;
  if (opts.markId) {
    focusEl = box.querySelector(`mark[data-mid="${CSS.escape(opts.markId)}"]`);
  } else if (opts.search) {
    const body = $('#rbody');
    const full = body ? body.textContent || '' : '';
    let off = typeof opts.search.offset === 'number' ? opts.search.offset : -1;
    let len = opts.search.length || (opts.search.query ? opts.search.query.length : 0);
    if (opts.search.query) {
      const q = opts.search.query.toLowerCase();
      if (off < 0 || full.slice(off, off + len).toLowerCase() !== q) {
        const found = full.toLowerCase().indexOf(q);
        if (found >= 0) {
          off = found;
          len = q.length;
        }
      }
    }
    if (body && off >= 0 && len > 0) {
      focusEl = wrapRangeByOffset(body, off, len, 'search-hit');
    }
  }

  $('#rTitle').textContent = R.book.title || '';
  $('#rBotCh').textContent = ch.title || '第 ' + (i + 1) + ' 节';
  closeSheets();
  hideSelBar();
  R.anchor = ratio;

  const rd = $('#reader');
  if (state.prefs.mode === 'paged') {
    rd.classList.add('paged');
    box.style.transform = 'translateX(0px)';
    layoutPaged();
    if (focusEl) {
      scrollOrFlipToElement(focusEl, true);
    } else {
      R.page = Math.round(ratio * Math.max(0, R.pageCount - 1));
      applyPage(false);
    }
  } else {
    rd.classList.remove('paged');
    clearPaged();
    const sc = $('#rscroll');
    sc.scrollTop = 0;
    R.restoreUntil = Date.now() + 1600;
    requestAnimationFrame(() => {
      if (!R) return;
      if (focusEl) {
        scrollOrFlipToElement(focusEl, true);
      } else {
        sc.scrollTop = ratio * (sc.scrollHeight - sc.clientHeight);
      }
      updateProg();
      savePos();
    });
  }
  updateProg();
  refreshDockPanels();
  hookImgs();
  savePos();
}

/* ---------- Progress & ETA ---------- */

function curRatio() {
  const sc = $('#rscroll');
  const max = sc.scrollHeight - sc.clientHeight;
  return max > 0 ? Math.min(1, Math.max(0, sc.scrollTop / max)) : 1;
}

function inChapterRatio() {
  if (!R) return 0;
  if (state.prefs.mode === 'paged') {
    return R.pageCount > 1 ? R.page / (R.pageCount - 1) : 0;
  }
  const sc = $('#rscroll');
  const max = sc.scrollHeight - sc.clientHeight;
  return max > 0 ? Math.min(1, Math.max(0, sc.scrollTop / max)) : 0;
}

function updateProg() {
  if (!R) return 0;
  const L = R.lens;
  const n = L.length;
  let before = 0;
  for (let i = 0; i < R.ch; i++) before += L[i] || 0;
  const total = L.reduce((a, b) => a + (b || 0), 0) || 1;
  const within =
    state.prefs.mode === 'paged'
      ? Math.min(1, (R.page + 1) / Math.max(1, R.pageCount))
      : curRatio();
  const readChars = before + within * (L[R.ch] || 0);
  const p = Math.min(1, readChars / total);
  const remMin = Math.max(1, Math.round(Math.max(0, total - readChars) / READING_CPM));
  const eta = p >= 0.995 ? '即将读完' : remMin >= 60 ? `约剩 ${(remMin / 60).toFixed(1)}h` : `约剩 ${remMin}m`;

  $('#rProg').textContent =
    `${R.ch + 1}/${n} 章 · ${Math.round(p * 100)}%` +
    (state.prefs.mode === 'paged' ? ` · ${R.page + 1}/${R.pageCount}页` : '') +
    ` · ${eta}`;
  $('#rFill').style.width = (p * 100).toFixed(2) + '%';
  const trackEl = $('#rTrack');
  if (trackEl) trackEl.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  const botMeta = $('#rBotMeta');
  if (botMeta) botMeta.textContent = `${Math.round(p * 100)}% (${formatChars(Math.round(readChars))} / ${formatChars(total)})`;
  $('#rPrev').disabled = R.ch === 0;
  $('#rNext').textContent = R.ch === n - 1 ? '读完' : '下一章';
  R.prog = p;
  return p;
}

function savePos() {
  if (!R) return;
  const p = updateProg();
  R.book.pos = { ch: R.ch, r: inChapterRatio() };
  R.book.progress = R.finished ? 1 : p;
  R.book.updated = Date.now();
  R.book.lastReadAt = Date.now();
  const bk = R.book;
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    dbPut('books', bk).catch(() => {});
  }, 400);
}

async function finishBook() {
  if (!R) return;
  if (R.book.status === 'done') {
    toast('这本已经读完啦');
    return;
  }
  const ok = await uiConfirm('恭喜读完最后一页！要把这本书标记为「读过」吗？', {
    title: '读完啦',
    confirmText: '标记为读过',
    cancelText: '稍后再说',
  });
  if (!ok || !R) return;
  R.book.status = 'done';
  R.book.finish = R.book.finish || today();
  R.book.progress = 1;
  R.finished = true;
  clearTimeout(saveT);
  try {
    await dbPut('books', R.book);
  } catch (e) {}
  updateProg();
  toast('已标记为读过，去书籍详情页写段读后感吧');
}

/* ---------- Turning & Mode Switching ---------- */

function pageTurn(d) {
  if (!R) return;
  markActive();
  const n = R.page + d;
  if (n < 0) {
    if (R.ch > 0) showChapter(R.ch - 1, 1);
    return;
  }
  if (n >= R.pageCount) {
    if (R.ch < R.chapters.length - 1) showChapter(R.ch + 1, 0);
    else finishBook();
    return;
  }
  R.page = n;
  applyPage(true);
}

function scrollStep(d) {
  if (!R) return;
  markActive();
  const sc = $('#rscroll');
  const vh = sc.clientHeight;
  const max = sc.scrollHeight - vh;
  if (d > 0) {
    if (sc.scrollTop >= max - 24) {
      if (R.ch < R.chapters.length - 1) showChapter(R.ch + 1, 0);
      else finishBook();
    } else {
      sc.scrollBy({ top: vh * 0.9, behavior: 'smooth' });
    }
  } else {
    if (sc.scrollTop <= 24) {
      if (R.ch > 0) showChapter(R.ch - 1, 1);
    } else {
      sc.scrollBy({ top: -vh * 0.9, behavior: 'smooth' });
    }
  }
}

function turn(d) {
  if (!R) return;
  if (state.prefs.mode === 'paged') pageTurn(d);
  else scrollStep(d);
}

function applyModeAt(ratio) {
  if (!R) return;
  const rd = $('#reader');
  ratio = Math.max(0, Math.min(1, Number(ratio) || 0));
  if (state.prefs.mode === 'paged') {
    rd.classList.add('paged');
    layoutPaged();
    R.page = Math.round(ratio * Math.max(0, R.pageCount - 1));
    applyPage(false);
  } else {
    rd.classList.remove('paged');
    clearPaged();
    const sc = $('#rscroll');
    R.anchor = ratio;
    R.restoreUntil = Date.now() + 900;
    sc.scrollTop = ratio * (sc.scrollHeight - sc.clientHeight);
    updateProg();
    savePos();
  }
}

function setMode(m) {
  if (m === state.prefs.mode) return;
  const ratio = R ? inChapterRatio() : 0;
  state.prefs.mode = m;
  savePrefs();
  applyReaderPrefs();
  if (R) applyModeAt(ratio);
}

function keepPos(fn) {
  const ratio = R ? inChapterRatio() : 0;
  fn();
  savePrefs();
  applyReaderPrefs();
  syncSidebarsClass();
  if (R) applyModeAt(ratio);
}

/* ---------- Open / Close Reader ---------- */

export async function openReader(id, jumpOpts = null) {
  // If jumping within the currently open book, avoid reloading or double-counting readCount
  if (R && R.book && R.book.id === id && jumpOpts && typeof jumpOpts.ch === 'number') {
    showChapter(jumpOpts.ch, jumpOpts.r || 0, {
      markId: jumpOpts.markId,
      search: jumpOpts.search,
    });
    return;
  }

  // If switching directly from another open book, flush its reading time & position first
  if (R) {
    stopTimer();
    await flushReadingTime();
    savePos();
    clearTimeout(saveT);
    try {
      await dbPut('books', R.book);
    } catch (e) {}
  }

  const b = state.books.find(x => x.id === id);
  const c = await dbGet('content', id);
  if (!b || !c || !c.chapters || !c.chapters.length) {
    toast('找不到这本书的电子书正文');
    if (R) startTimer();
    return;
  }
  let marks = [];
  try {
    marks = await dbMarksByBook(id);
  } catch (e) {}
  marks.sort((x, y) => y.created - x.created);

  const lens = c.chapters.map(x => plainLen(x.html));
  const totalWords = lens.reduce((a, x) => a + x, 0);
  if (!b.wordCount && totalWords) b.wordCount = totalWords;
  b.readCount = (b.readCount || 0) + 1;
  b.lastReadAt = Date.now();
  if (b.status === 'want') {
    b.status = 'reading';
    if (!b.start) b.start = today();
  }

  R = {
    book: b,
    chapters: c.chapters,
    ch: 0,
    page: 0,
    pageCount: 1,
    colsPerPage: 1,
    pitch: 1,
    anchor: 0,
    restoreUntil: 0,
    marks,
    prog: 0,
    finished: b.status === 'done',
    vols: c.vols || [],
    lens,
    searchQuery: '',
  };

  $('#reader').classList.add('open');
  hideSelBar();
  setBars(true);
  document.body.style.overflow = 'hidden';
  syncSidebarsClass();
  measureBars();
  applyReaderPrefs();
  if (!history.state || !history.state.reader) history.pushState({ reader: 1 }, '');

  const pos = b.pos || { ch: 0, r: 0 };
  if (jumpOpts && typeof jumpOpts.ch === 'number') {
    showChapter(jumpOpts.ch, jumpOpts.r || 0, {
      markId: jumpOpts.markId,
      search: jumpOpts.search,
    });
  } else {
    showChapter(pos.ch || 0, pos.r || 0);
  }
  startTimer();
}

export async function closeReader(fromPop) {
  if (!R) return;
  stopTimer();
  await flushReadingTime();
  savePos();
  clearTimeout(saveT);
  try {
    await dbPut('books', R.book);
  } catch (e) {}
  const rd = $('#reader');
  rd.classList.remove('open', 'bars-hide', 'paged', 'spread', 'side-l', 'side-r');
  hideSelBar();
  closeSheets();
  document.body.style.overflow = '';
  clearPaged();
  R = null;
  await loadAll();
  triggerRender();
  if (!fromPop && history.state && history.state.reader) history.back();
}

/* ---------- Highlights, Notes & Bookmarks ---------- */

function hideSelBar() {
  const btn = $('#selBar');
  if (btn) btn.classList.remove('show');
  pendingSel = null;
}

function updateSelBtn() {
  const bar = $('#selBar');
  if (!bar) return;
  if (!R) {
    hideSelBar();
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    hideSelBar();
    return;
  }
  const txt = String(sel).trim();
  if (txt.length < 2) {
    hideSelBar();
    return;
  }
  const rng = sel.getRangeAt(0);
  const body = $('#rbody');
  if (!body || !body.contains(rng.commonAncestorContainer)) {
    hideSelBar();
    return;
  }
  const pos = computeSelectionOffset(rng, body);
  let rect = null;
  try {
    const rs = rng.getClientRects();
    rect = rs && rs.length ? rs[rs.length - 1] : rng.getBoundingClientRect();
  } catch (e) {}
  if (!rect) {
    hideSelBar();
    return;
  }
  pendingSel = {
    text: txt.slice(0, 2000),
    offset: pos ? pos.offset : -1,
    length: pos ? pos.length : txt.length,
  };
  bar.classList.add('show');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const bw = bar.offsetWidth || 240;
  const bh = bar.offsetHeight || 44;
  const half = Math.min(vw / 2, bw / 2 + 4);
  let x = rect.left + rect.width / 2;
  x = Math.min(vw - half, Math.max(half, x));
  let y = rect.bottom + 10;
  if (y + bh > vh - 8) y = Math.max(8, rect.top - bh - 10);
  bar.style.left = x + 'px';
  bar.style.top = y + 'px';
}

async function createHighlight(color = 'amber', openNoteAfter = false) {
  if (!R || !pendingSel) return;
  const selData = pendingSel;
  const m = {
    id: uid(),
    bookId: R.book.id,
    type: 'ex',
    ch: R.ch,
    chTitle: R.chapters[R.ch].title || '',
    r: inChapterRatio(),
    offset: selData.offset,
    length: selData.length,
    color,
    text: selData.text,
    note: '',
    created: Date.now(),
  };
  try {
    await dbPut('marks', m);
  } catch (e) {
    toast('保存摘录失败');
    return;
  }
  R.marks.unshift(m);
  bumpMark(R.book.id, 1);
  try {
    window.getSelection().removeAllRanges();
  } catch (e) {}
  hideSelBar();

  const ratio = inChapterRatio();
  const body = $('#rbody');
  if (body) {
    body.innerHTML = R.chapters[R.ch].html;
    applyChapterHighlights();
    if (state.prefs.mode === 'paged') {
      layoutPaged();
      R.page = Math.min(R.page, R.pageCount - 1);
      applyPage(false);
    } else {
      const sc = $('#rscroll');
      sc.scrollTop = ratio * (sc.scrollHeight - sc.clientHeight);
    }
  }

  refreshDockPanels();
  if ($('#rMarks').classList.contains('open')) renderMarksSheet();
  if (openNoteAfter) openNoteSheet(m);
  else toast('已高亮摘录，点击高亮可添加想法');
}

function openNoteSheet(mark) {
  if (!R || !mark) return;
  closeSheets();
  const sheet = $('#rNoteSheet');
  let curColor = mark.color || 'amber';
  sheet.innerHTML = `
    <div class="srow" style="justify-content:space-between;margin-top:0">
      <b style="width:auto">摘录与想法</b>
      <button id="noteClose">关闭</button>
    </div>
    <div class="mk-quote c-${esc(curColor)}" id="noteQuote" style="font-size:13px;line-height:1.65;margin:8px 0">${esc(
      mark.text || ''
    )}</div>
    <div class="note-colors" id="noteColors">
      ${HL_COLORS.map(
        c =>
          `<button data-c="${c.id}" class="${c.id === curColor ? 'on' : ''}" style="background:${c.hex}" title="${c.name}"></button>`
      ).join('')}
    </div>
    <textarea class="note-ta" id="noteInput" placeholder="记下此刻的想法或批注…">${esc(mark.note || '')}</textarea>
    <div class="acts">
      <button class="btn danger sm" id="noteDel">删除高亮</button>
      <button class="btn sm" id="noteCopy">复制原文</button>
      <button class="btn primary sm" id="noteSave">保存想法</button>
    </div>`;

  $('#noteClose').onclick = () => sheet.classList.remove('open');
  sheet.querySelectorAll('#noteColors button').forEach(btn => {
    btn.onclick = () => {
      curColor = btn.dataset.c;
      sheet.querySelectorAll('#noteColors button').forEach(x => x.classList.toggle('on', x.dataset.c === curColor));
      const q = $('#noteQuote');
      if (q) q.className = `mk-quote c-${curColor}`;
    };
  });
  $('#noteCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(mark.text || '');
      toast('已复制摘录文字');
    } catch (e) {
      toast('复制失败');
    }
  };
  $('#noteSave').onclick = async () => {
    mark.color = curColor;
    mark.note = $('#noteInput').value.trim();
    try {
      await dbPut('marks', mark);
    } catch (e) {
      toast('保存失败');
      return;
    }
    sheet.classList.remove('open');
    const body = $('#rbody');
    if (body && mark.ch === R.ch) {
      body.innerHTML = R.chapters[R.ch].html;
      applyChapterHighlights();
    }
    refreshDockPanels();
    toast('想法已保存');
  };
  $('#noteDel').onclick = async () => {
    try {
      await dbDel('marks', mark.id);
    } catch (e) {
      toast('删除失败');
      return;
    }
    R.marks = R.marks.filter(x => x.id !== mark.id);
    bumpMark(R.book.id, -1);
    sheet.classList.remove('open');
    const body = $('#rbody');
    if (body && mark.ch === R.ch) {
      body.innerHTML = R.chapters[R.ch].html;
      applyChapterHighlights();
    }
    refreshDockPanels();
    toast('已删除高亮');
  };
  sheet.classList.add('open');
  $('#noteInput').focus();
}

function mkItemHtml(m) {
  const q = `<div class="q">
    <span>${esc(m.chTitle || '')} · ${new Date(m.created).toLocaleDateString('zh-CN')}</span>
    <span>
      ${m.type === 'ex' ? `<button data-edit="${m.id}">想法</button>` : ''}
      <button data-go="${m.id}">定位</button>
      <button data-del="${m.id}">删除</button>
    </span>
  </div>`;
  if (m.type === 'bm') return `<div class="mk"><b>🔖 书签</b>${q}</div>`;
  const color = m.color || 'amber';
  return `<div class="mk">
    <div class="mk-quote c-${esc(color)}">${esc((m.text || '').slice(0, 220))}${
    (m.text || '').length > 220 ? '…' : ''
  }</div>
    ${m.note ? `<div class="mk-note">${esc(m.note)}</div>` : ''}
    ${q}
  </div>`;
}

function renderMarksSheet() {
  if (!R) return;
  const t = $('#rMarks');
  t.innerHTML = `<div class="srow" style="justify-content:space-between;margin-top:0">
      <b style="width:auto">书签与摘录（${R.marks.length}）</b>
      <span><button id="mkAdd">＋ 此处书签</button><button id="mkExp">导出 MD</button></span>
    </div>
    <div class="mkl">${
      R.marks.length
        ? R.marks.map(mkItemHtml).join('')
        : '<div class="muted" style="text-align:center;padding:22px 0;line-height:1.9">还没有书签或摘录。<br>选中正文文字即可高亮写想法，或点上方「＋ 此处书签」。</div>'
    }</div>`;

  $('#mkAdd').onclick = addBookmark;
  $('#mkExp').onclick = exportMarksOfBook;
  t.querySelectorAll('[data-edit]').forEach(b => {
    b.onclick = () => {
      const m = R.marks.find(x => x.id === b.dataset.edit);
      if (m) openNoteSheet(m);
    };
  });
  t.querySelectorAll('[data-go]').forEach(b => {
    b.onclick = () => {
      const m = R.marks.find(x => x.id === b.dataset.go);
      if (!m) return;
      t.classList.remove('open');
      if (m.type === 'bm') showChapter(m.ch || 0, m.r || 0);
      else showChapter(m.ch || 0, m.r || 0, { markId: m.id });
    };
  });
  t.querySelectorAll('[data-del]').forEach(b => {
    b.onclick = async () => {
      const m = R.marks.find(x => x.id === b.dataset.del);
      if (!m) return;
      try {
        await dbDel('marks', m.id);
      } catch (e) {
        toast('删除失败');
        return;
      }
      R.marks = R.marks.filter(x => x.id !== m.id);
      bumpMark(R.book.id, -1);
      if (m.type === 'ex' && m.ch === R.ch) {
        const body = $('#rbody');
        if (body) {
          body.innerHTML = R.chapters[R.ch].html;
          applyChapterHighlights();
        }
      }
      renderMarksSheet();
      refreshDockPanels();
      toast('已删除');
    };
  });
}

async function addBookmark() {
  if (!R) return;
  const m = {
    id: uid(),
    bookId: R.book.id,
    type: 'bm',
    ch: R.ch,
    chTitle: R.chapters[R.ch].title || '',
    r: inChapterRatio(),
    text: '',
    note: '',
    created: Date.now(),
  };
  try {
    await dbPut('marks', m);
  } catch (e) {
    toast('保存失败');
    return;
  }
  R.marks.unshift(m);
  bumpMark(R.book.id, 1);
  if ($('#rMarks').classList.contains('open')) renderMarksSheet();
  refreshDockPanels();
  toast('已添加书签');
}

function exportMarksOfBook() {
  if (!R) return;
  if (!R.marks.length) {
    toast('还没有摘录或书签');
    return;
  }
  downloadText(
    `《${R.book.title}》摘录.md`,
    mdForBook(R.book, R.marks.slice().sort((a, b) => a.created - b.created))
  );
  toast('已导出 Markdown');
}

/* ---------- In-Book Full-Text Search ---------- */

function stripHtmlPlain(html) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  return div.textContent || '';
}

function runBookSearch(query) {
  if (!R) return [];
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits = [];
  const MAX_HITS = 120;
  for (let i = 0; i < R.chapters.length && hits.length < MAX_HITS; i++) {
    const ch = R.chapters[i];
    if (ch._plain == null) ch._plain = stripHtmlPlain(ch.html);
    const plain = ch._plain;
    const lower = plain.toLowerCase();
    let idx = 0;
    let perCh = 0;
    while (hits.length < MAX_HITS && perCh < 8) {
      const pos = lower.indexOf(q, idx);
      if (pos < 0) break;
      const start = Math.max(0, pos - 22);
      const end = Math.min(plain.length, pos + q.length + 34);
      hits.push({
        ch: i,
        chTitle: ch.title || `第 ${i + 1} 节`,
        offset: pos,
        length: q.length,
        before: (start > 0 ? '…' : '') + plain.slice(start, pos),
        match: plain.slice(pos, pos + q.length),
        after: plain.slice(pos + q.length, end) + (end < plain.length ? '…' : ''),
      });
      idx = pos + q.length;
      perCh++;
    }
  }
  return hits;
}

function openSearchSheet() {
  if (!R) return;
  const s = $('#rSearch');
  if (s.classList.contains('open')) {
    s.classList.remove('open');
    return;
  }
  closeSheets();
  s.innerHTML = `
    <div class="srow" style="justify-content:space-between;margin-top:0">
      <b style="width:auto">本书全文搜索</b>
      <span id="srCount" style="font-size:11.5px;opacity:.65"></span>
    </div>
    <input class="sheet-input" id="srInput" type="search" placeholder="输入关键词搜索本书正文…" value="${esc(
      R.searchQuery || ''
    )}">
    <div class="mkl" id="srList"></div>`;

  let srT = 0;
  const renderResults = q => {
    R.searchQuery = q;
    const list = $('#srList');
    const cnt = $('#srCount');
    if (!q.trim()) {
      cnt.textContent = '';
      list.innerHTML = '<div class="muted" style="text-align:center;padding:20px 0">输入人名、意象或片段，跨章节精准定位。</div>';
      return;
    }
    const hits = runBookSearch(q);
    cnt.textContent = hits.length >= 120 ? '找到 120+ 处' : `找到 ${hits.length} 处`;
    if (!hits.length) {
      list.innerHTML = '<div class="muted" style="text-align:center;padding:20px 0">本书未找到匹配内容</div>';
      return;
    }
    list.innerHTML = hits
      .map(
        (h, idx) => `<div class="sr-item" data-idx="${idx}">
          <div class="sr-ch">${esc(h.chTitle)}</div>
          <div class="sr-snip">${esc(h.before)}<mark>${esc(h.match)}</mark>${esc(h.after)}</div>
        </div>`
      )
      .join('');
    list.querySelectorAll('.sr-item').forEach(el => {
      el.onclick = () => {
        const h = hits[+el.dataset.idx];
        if (!h) return;
        s.classList.remove('open');
        showChapter(h.ch, 0, { search: { offset: h.offset, length: h.length, query: h.match } });
      };
    });
  };

  $('#srInput').oninput = e => {
    clearTimeout(srT);
    const val = e.target.value;
    srT = setTimeout(() => renderResults(val), 140);
  };
  s.classList.add('open');
  renderResults(R.searchQuery || '');
  $('#srInput').focus();
}

/* ---------- Seek (Progress Bar) ---------- */

function seekToRatio(f) {
  if (!R) return;
  f = Math.max(0, Math.min(1, f));
  const L = R.lens;
  const total = L.reduce((a, b) => a + (b || 0), 0) || 1;
  const target = f * total;
  let acc = 0;
  for (let i = 0; i < L.length; i++) {
    const len = L[i] || 0;
    if (target <= acc + len || i === L.length - 1) {
      seekTo(i, len ? Math.min(1, Math.max(0, (target - acc) / len)) : 0);
      return;
    }
    acc += len;
  }
}

function seekTo(ch, ratio) {
  if (!R) return;
  if (ch !== R.ch) {
    showChapter(ch, ratio);
    return;
  }
  if (state.prefs.mode === 'paged') {
    R.page = Math.round(ratio * Math.max(0, R.pageCount - 1));
    applyPage(false);
  } else {
    const sc = $('#rscroll');
    R.anchor = ratio;
    R.restoreUntil = Date.now() + 700;
    sc.scrollTop = ratio * (sc.scrollHeight - sc.clientHeight);
    updateProg();
    savePos();
  }
}

/* ---------- TOC Sheet ---------- */

function openTocSheet() {
  if (!R) return;
  const t = $('#rToc');
  if (t.classList.contains('open')) {
    t.classList.remove('open');
    return;
  }
  closeSheets();
  t.innerHTML = `
    <div class="srow" style="justify-content:space-between;margin-top:0">
      <b style="width:auto">目录（共 ${R.chapters.length} 章）</b>
    </div>
    ${R.chapters.length > 10 ? '<input class="sheet-input" id="tocFilter" type="search" placeholder="快速筛选章节名…">' : ''}
    <div class="mkl" id="tocList"></div>`;

  const renderTocItems = filter => {
    const kw = (filter || '').trim().toLowerCase();
    const hasVol = (R.vols || []).length > 0 && !kw;
    let html = '';
    let lastVol = null;
    R.chapters.forEach((c, i) => {
      const title = c.title || '第 ' + (i + 1) + ' 节';
      if (kw && !title.toLowerCase().includes(kw)) return;
      const v = typeof c.vol === 'number' ? c.vol : -1;
      if (hasVol && v !== lastVol) {
        html += `<div class="volhead">${esc(v >= 0 ? R.vols[v] || '未命名卷' : '卷外')}</div>`;
        lastVol = v;
      }
      html += `<div class="item ${i === R.ch ? 'cur' : ''}" data-i="${i}">${esc(title)}</div>`;
    });
    const list = $('#tocList');
    list.innerHTML = html || '<div class="muted" style="text-align:center;padding:18px 0">没有匹配的章节</div>';
    list.querySelectorAll('.item').forEach(it => {
      it.onclick = () => showChapter(+it.dataset.i, 0);
    });
  };

  renderTocItems('');
  if ($('#tocFilter')) $('#tocFilter').oninput = e => renderTocItems(e.target.value);
  t.classList.add('open');
  const cur = t.querySelector('.cur');
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'center' });
}

function toggleToc() {
  if (!R) return;
  if (isWideDesktop()) {
    keepPos(() => {
      state.prefs.sideToc = !state.prefs.sideToc;
    });
    if (state.prefs.sideToc) renderSideToc();
  } else {
    openTocSheet();
  }
}

function toggleMarks() {
  if (!R) return;
  if (isWideDesktop()) {
    keepPos(() => {
      state.prefs.sideNotes = !state.prefs.sideNotes;
    });
    if (state.prefs.sideNotes) renderSideNotes();
  } else {
    const t = $('#rMarks');
    if (t.classList.contains('open')) {
      t.classList.remove('open');
      return;
    }
    closeSheets();
    renderMarksSheet();
    t.classList.add('open');
  }
}

function showShortcutHelp() {
  uiDialog({
    title: '阅读器快捷键',
    html: `<div class="kbd-grid">
      <kbd>←</kbd> / <kbd>PageUp</kbd><span>上一页 / 向上翻屏</span>
      <kbd>→</kbd> / <kbd>PageDown</kbd> / <kbd>Space</kbd><span>下一页 / 向下翻屏</span>
      <kbd>/</kbd> 或 <kbd>F</kbd><span>打开本书全文搜索</span>
      <kbd>T</kbd><span>展开 / 收起目录</span>
      <kbd>M</kbd><span>展开 / 收起笔记批注栏</span>
      <kbd>B</kbd><span>快速添加当前位置书签</span>
      <kbd>A</kbd><span>打开 / 关闭排版设置</span>
      <kbd>?</kbd><span>显示此快捷键面板</span>
      <kbd>Esc</kbd><span>收起面板或退出阅读</span>
    </div>`,
    confirmText: '知道了',
  });
}

/* ---------- Bind Reader Events Once ---------- */

export function initReaderEvents() {
  $('#rBack').onclick = () => closeReader(false);
  window.addEventListener('popstate', () => {
    if (R) closeReader(true);
  });
  $('#rPrev').onclick = () => showChapter(R.ch - 1, 0);
  $('#rNext').onclick = () => {
    if (!R) return;
    if (R.ch === R.chapters.length - 1) finishBook();
    else showChapter(R.ch + 1, 0);
  };
  $('#rSearchBtn').onclick = openSearchSheet;
  $('#rTocBtn').onclick = toggleToc;
  $('#rMarkBtn').onclick = toggleMarks;
  if ($('#rBmBtn')) $('#rBmBtn').onclick = addBookmark;
  if ($('#rSpreadBtn')) {
    $('#rSpreadBtn').onclick = () => {
      if (state.prefs.mode !== 'paged') {
        state.prefs.spread = 'auto';
        setMode('paged');
      } else {
        keepPos(() => {
          state.prefs.spread = (state.prefs.spread || 'auto') === 'auto' ? 'single' : 'auto';
        });
      }
    };
  }
  if ($('#rSideAddBm')) $('#rSideAddBm').onclick = addBookmark;
  if ($('#rSideExp')) $('#rSideExp').onclick = exportMarksOfBook;
  if ($('#rSideCloseL')) {
    $('#rSideCloseL').onclick = () => keepPos(() => { state.prefs.sideToc = false; });
  }
  if ($('#rSideCloseR')) {
    $('#rSideCloseR').onclick = () => keepPos(() => { state.prefs.sideNotes = false; });
  }

  $('#rSetBtn').onclick = () => {
    const s = $('#rSet');
    const o = s.classList.contains('open');
    closeSheets();
    if (!o) s.classList.add('open');
  };
  $('#kbdHelpBtn').onclick = showShortcutHelp;

  $('#fsUp').onclick = () => keepPos(() => { state.prefs.fs = Math.min(32, state.prefs.fs + 1); });
  $('#fsDown').onclick = () => keepPos(() => { state.prefs.fs = Math.max(13, state.prefs.fs - 1); });
  $('#lhIn').oninput = e => keepPos(() => { state.prefs.lh = +e.target.value; });
  $('#pgIn').oninput = e => keepPos(() => { state.prefs.pg = +e.target.value; });
  $$('#rSet [data-pad]').forEach(b => (b.onclick = () => keepPos(() => { state.prefs.pad = +b.dataset.pad; })));
  $$('#rSet [data-ff]').forEach(b => (b.onclick = () => keepPos(() => { state.prefs.ff = b.dataset.ff; })));
  $$('#rSet .sw').forEach(s => (s.onclick = () => keepPos(() => { state.prefs.th = s.dataset.th; })));
  $$('#rSet [data-mode]').forEach(b => (b.onclick = () => setMode(b.dataset.mode)));
  $$('#rSet [data-spread]').forEach(
    b => (b.onclick = () => keepPos(() => { state.prefs.spread = b.dataset.spread; }))
  );

  $$('#selBar [data-hl]').forEach(btn => {
    btn.onclick = () => createHighlight(btn.dataset.hl, false);
  });
  $('#selNoteBtn').onclick = () => createHighlight('amber', true);
  $('#selCopyBtn').onclick = async () => {
    if (!pendingSel) return;
    try {
      await navigator.clipboard.writeText(pendingSel.text);
      toast('已复制到剪贴板');
    } catch (e) {
      toast('复制失败');
    }
    try {
      window.getSelection().removeAllRanges();
    } catch (e) {}
    hideSelBar();
  };

  document.addEventListener('selectionchange', () => {
    clearTimeout(selT);
    selT = setTimeout(updateSelBtn, 160);
  });
  $('#rcontent').addEventListener('mouseup', () => setTimeout(updateSelBtn, 30));
  $('#rcontent').addEventListener(
    'touchend',
    () => {
      clearTimeout(selT);
      selT = setTimeout(updateSelBtn, 280);
    },
    { passive: true }
  );

  $('#rcontent').addEventListener('click', e => {
    const hl = e.target.closest('mark.hl[data-mid]');
    if (!hl || !R) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim().length > 1) return;
    e.stopPropagation();
    const m = R.marks.find(x => x.id === hl.dataset.mid);
    if (m) openNoteSheet(m);
  });

  $('#rscroll').addEventListener(
    'scroll',
    () => {
      if (!R) return;
      markActive();
      const y = $('#rscroll').scrollTop;
      if (state.prefs.mode === 'scroll' && !isWideDesktop()) {
        if (y > lastTop + 10 && y > 120) setBars(false);
        else if (y < lastTop - 10) setBars(true);
      }
      lastTop = y;
      if (!progRaf) {
        progRaf = requestAnimationFrame(() => {
          progRaf = 0;
          if (R) savePos();
        });
      }
    },
    { passive: true }
  );

  $('#rscroll').addEventListener(
    'pointerdown',
    e => {
      if (!R) return;
      markActive();
      if (e.target.closest('button, a, mark.hl')) {
        G = null;
        return;
      }
      G = { x: e.clientX, y: e.clientY, t: Date.now() };
    },
    { passive: true }
  );

  $('#rscroll').addEventListener('pointerup', e => {
    if (!R || !G) return;
    const g = G;
    G = null;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const dt = Date.now() - g.t;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim().length > 1) return;
    if (anySheet()) {
      closeSheets();
      return;
    }
    if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (state.prefs.mode === 'paged') pageTurn(dx < 0 ? 1 : -1);
      else {
        const d = dx < 0 ? 1 : -1;
        if (d < 0 && R.ch === 0) return;
        if (d > 0 && R.ch === R.chapters.length - 1) {
          finishBook();
          return;
        }
        showChapter(R.ch + d, 0);
      }
      return;
    }
    if (Math.abs(dx) > 14 || Math.abs(dy) > 14 || dt > 800) return;
    const rc = $('#rscroll').getBoundingClientRect();
    const relX = e.clientX - rc.left;
    if (relX < rc.width * 0.28) turn(-1);
    else if (relX > rc.width * 0.72) turn(1);
    else setBars($('#reader').classList.contains('bars-hide'));
  });

  const track = $('#rTrack');
  const trackSeek = clientX => {
    if (!R) return;
    const rc = track.getBoundingClientRect();
    seekToRatio((clientX - rc.left) / (rc.width || 1));
  };
  track.addEventListener('pointerdown', e => {
    if (!R) return;
    try {
      track.setPointerCapture(e.pointerId);
    } catch (err) {}
    track.dataset.drag = '1';
    trackSeek(e.clientX);
  });
  track.addEventListener('pointermove', e => {
    if (!track.dataset.drag) return;
    seekX = e.clientX;
    if (!seekRaf) {
      seekRaf = requestAnimationFrame(() => {
        seekRaf = 0;
        if (R && track.dataset.drag) trackSeek(seekX);
      });
    }
  });
  track.addEventListener('pointerup', e => {
    delete track.dataset.drag;
    if (R) trackSeek(e.clientX);
  });
  track.addEventListener('pointercancel', () => {
    delete track.dataset.drag;
  });
  track.addEventListener('keydown', e => {
    if (!R) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      seekToRatio((R.prog || 0) + 0.02);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      seekToRatio((R.prog || 0) - 0.02);
    } else if (e.key === 'Home') {
      e.preventDefault();
      seekToRatio(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      seekToRatio(1);
    }
  });

  document.addEventListener('keydown', e => {
    if (!R) return;
    markActive();
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) {
      if (e.key === 'Escape') {
        document.activeElement.blur();
        closeSheets();
      }
      return;
    }
    if ($('#confirmDlg')?.open || $('#searchDlg')?.open) return;
    if (e.key === 'Escape') {
      if (anySheet()) closeSheets();
      else closeReader(false);
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      turn(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      turn(-1);
    } else if (e.key === '/' || (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey)) {
      e.preventDefault();
      openSearchSheet();
    } else if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleToc();
    } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleMarks();
    } else if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      $('#rSetBtn').click();
    } else if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      addBookmark();
    } else if (e.key === '?') {
      e.preventDefault();
      showShortcutHelp();
    }
  });

  window.addEventListener('resize', () => {
    if (!R) return;
    clearTimeout(rzT);
    rzT = setTimeout(() => {
      if (!R) return;
      const ratio = inChapterRatio();
      syncSidebarsClass();
      measureBars();
      applyModeAt(ratio);
      refreshDockPanels();
    }, 160);
  });

  window.addEventListener('pagehide', () => {
    if (R) flushReadingTime();
  });

  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (R && state.prefs.th === 'auto') applyReaderPrefs();
    });
  } catch (e) {}
}
