import {
  clearAttachTarget, getAttachTarget, handleCoverUpload, renderBookDetail,
} from './book.js';
import { openDB } from './db.js';
import { renderHome } from './home.js';
import { renderListDetail } from './lists.js';
import { renderNotesCenter } from './notes.js';
import { BOOK_EXT } from './parser.js';
import { applyReaderPrefs, initReaderEvents, isReaderOpen } from './reader.js';
import { initGlobalSearch, openGlobalSearch } from './search.js';
import { handleBackupFile, renderSettings } from './settings.js';
import { importFile, importFiles, initShelfResize, renderShelf } from './shelf.js';
import {
  $, $$, applyAppAppearance, esc, loadAll, loadGoals, navigate, setRenderer,
  state, syncPrefsFromDB, toast, triggerRender, uiAlert,
} from './state.js';
import { renderStats } from './stats.js';

function navHighlightKey() {
  if (state.view === 'book' || state.view === 'list') return 'shelf';
  return state.view;
}

function render() {
  const activeKey = navHighlightKey();
  $$('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === activeKey));

  if (state.view === 'home') renderHome();
  else if (state.view === 'shelf') renderShelf();
  else if (state.view === 'book') renderBookDetail();
  else if (state.view === 'list') renderListDetail();
  else if (state.view === 'notes') renderNotesCenter();
  else if (state.view === 'stats') renderStats();
  else renderSettings();
}

setRenderer(render);

function showStorageError(err) {
  const isFile = location.protocol === 'file:';
  const msg = esc(err && err.message ? err.message : err);
  $('#main').innerHTML = `<div class="card empty-card" style="line-height:2">
    <b style="color:var(--text);font-size:16px">打不开本地存储</b><br>
    书屋的电子书、进度、摘录与书单都保存在浏览器的 IndexedDB 数据库中，当前窗口无法访问。<br><br>
    <span class="muted" style="font-size:12px;word-break:break-all">${msg}</span><br><br>
    ${
      isFile
        ? '你正在使用 <code>file://</code> 协议打开。请通过 <code>python -m http.server 8000</code> 或 GitHub Pages 访问。'
        : '请检查是否处于无痕/隐私模式，或浏览器设置里禁用了「Cookie 与网站数据」。'
    }
  </div>`;
}

function bindGlobalEvents() {
  $$('[data-nav]').forEach(btn => {
    btn.onclick = () => navigate(btn.dataset.nav);
  });

  $$('[data-open-search]').forEach(btn => {
    btn.onclick = () => openGlobalSearch();
  });

  $('#dlg').addEventListener('click', e => {
    if (e.target === $('#dlg')) $('#dlg').close();
  });

  $('#fileIn').onchange = e => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    if (files.length) importFiles(files);
  };

  $('#coverIn').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) await handleCoverUpload(f);
  };

  $('#attachIn').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    const target = getAttachTarget();
    clearAttachTarget();
    if (!f || !target) return;
    try {
      const b = await importFile(f, target);
      await loadAll();
      if ($('#dlg').open) $('#dlg').close();
      render();
      toast(`已关联电子书，共 ${b.chapterCount} 章`);
    } catch (err) {
      await uiAlert('导入失败：' + (err.message || err), '关联失败');
    }
  };

  $('#backupIn').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) await handleBackupFile(f);
  };

  // Flicker-free drag & drop overlay
  const hasFiles = e =>
    e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
  let dragDepth = 0;
  const mask = $('#dropMask');

  document.addEventListener('dragenter', e => {
    if (!hasFiles(e) || isReaderOpen()) return;
    e.preventDefault();
    dragDepth++;
    if (mask) mask.classList.add('show');
  });

  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = isReaderOpen() ? 'none' : 'copy';
  });

  document.addEventListener('dragleave', () => {
    if (dragDepth > 0) dragDepth--;
    if (dragDepth === 0 && mask) mask.classList.remove('show');
  });

  document.addEventListener('drop', e => {
    dragDepth = 0;
    if (mask) mask.classList.remove('show');
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (isReaderOpen()) {
      toast('请先退出阅读再拖入新书');
      return;
    }
    const files = Array.from(e.dataTransfer.files || []).filter(f => BOOK_EXT.test(f.name));
    if (!files.length) {
      toast('仅支持 TXT / MD / EPUB / ZIP 文件');
      return;
    }
    importFiles(files);
  });

  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.prefs.appTheme === 'auto') applyAppAppearance();
    });
  } catch (e) {}
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });

  navigator.serviceWorker
    .register('sw.js')
    .then(reg => {
      const promptUpdate = worker => {
        if (!worker) return;
        const bar = $('#updateBar');
        if (!bar) return;
        bar.classList.add('show');
        $('#updateReload').onclick = () => worker.postMessage({ type: 'SKIP_WAITING' });
        $('#updateDismiss').onclick = () => bar.classList.remove('show');
      };
      if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(nw);
        });
      });
    })
    .catch(() => {});
}

function initVisualViewportLock() {
  const vv = window.visualViewport;
  if (!vv || !window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
  const root = document.documentElement;
  const TEXT_INPUT = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';
  let raf = 0;
  let lastKey = '';
  let lastWidth = Math.round(vv.width || window.innerWidth || 0);
  let blurTimer = 0;

  const isTextInput = el => !!(el && el.matches && el.matches(TEXT_INPUT));

  const sync = () => {
    raf = 0;
    // Ignore pinch zoom; only track visible area & keyboard offset for overlays.
    if (Math.abs((vv.scale || 1) - 1) > 0.01) return;
    const height = Math.round(vv.height || 0);
    const top = Math.max(0, Math.round(vv.offsetTop || 0));
    const width = Math.round(vv.width || 0);
    if (height <= 0) return;

    const innerH = window.innerHeight || height;
    const rawKb = Math.max(0, Math.round(innerH - height));
    // Distinguish soft keyboard (>110px) from small browser address-bar height changes.
    const kb = rawKb > 110 ? rawKb : 0;

    const key = `${height}:${top}:${kb}`;
    if (key !== lastKey) {
      lastKey = key;
      root.style.setProperty('--vv-h', height + 'px');
      root.style.setProperty('--vv-top', top + 'px');
      root.style.setProperty('--kb-h', kb + 'px');
    }
    // Only dispatch window resize when layout width changes (e.g. rotation),
    // never on keyboard open/close so reader pagination & shelf stay rock-solid.
    if (width > 0 && width !== lastWidth) {
      lastWidth = width;
      window.dispatchEvent(new Event('resize'));
    }
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(sync);
  };

  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('orientationchange', schedule);

  document.addEventListener('focusin', e => {
    clearTimeout(blurTimer);
    if (isTextInput(e.target)) {
      root.classList.add('kb-open');
      schedule();
    }
  });
  document.addEventListener('focusout', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (!isTextInput(document.activeElement)) {
        root.classList.remove('kb-open');
        if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
        schedule();
      }
    }, 120);
  });
  for (const id of ['#dlg', '#searchDlg', '#confirmDlg']) {
    const el = $(id);
    if (el) {
      el.addEventListener('close', () => {
        if (!isTextInput(document.activeElement)) root.classList.remove('kb-open');
        setTimeout(() => {
          if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
          schedule();
        }, 80);
      });
    }
  }

  // Prevent dragging backdrop / non-scrollable modal areas from panning iOS visualViewport
  // (which causes violent jitter while the soft keyboard is open), while preserving native
  // smooth scrolling inside genuinely scrollable dialog regions (.gs-body, .dlg, .chk-list, textarea).
  let dlgTouchY = 0;
  const getOpenDialog = () => $('#searchDlg[open]') || $('#dlg[open]') || $('#confirmDlg[open]');
  const findModalScroller = (target, dlg) => {
    let el = target && target.nodeType === 1 ? target : target && target.parentElement;
    while (el && el !== dlg) {
      if (el.scrollHeight > el.clientHeight + 1) {
        const oy = getComputedStyle(el).overflowY;
        if (oy === 'auto' || oy === 'scroll') return el;
      }
      el = el.parentElement;
    }
    return null;
  };
  document.addEventListener('touchstart', e => {
    if (!getOpenDialog() || e.touches.length !== 1) return;
    dlgTouchY = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    const dlg = getOpenDialog();
    if (!dlg) return;
    if (e.touches.length !== 1) {
      if (e.cancelable) e.preventDefault();
      return;
    }
    const target = e.target;
    if (target && target.closest && target.closest('input[type="range"]')) return;
    const curY = e.touches[0].clientY;
    const dy = curY - dlgTouchY;
    dlgTouchY = curY;

    const scroller = findModalScroller(target, dlg);
    if (!scroller) {
      if (e.cancelable) e.preventDefault();
      return;
    }
    const atTop = scroller.scrollTop <= 0;
    const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if ((atTop && dy > 0) || (atBottom && dy < 0)) {
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  sync();
}

function initZoomGuard() {
  if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;

  // Leave normal interactive controls alone so quick taps on buttons/inputs/cards still work.
  const INTERACTIVE =
    'button, a, input, textarea, select, label, summary, [contenteditable="true"], ' +
    '[role="button"], mark.hl, .book, .rowc, .list-card, .sheet .item, .rs-item, .rs-note, .sr-item, .readrow, .recent';
  const isInteractive = target => !!(target && target.closest && target.closest(INTERACTIVE));

  let tracking = false;
  let moved = false;
  let startAt = 0;
  let startX = 0;
  let startY = 0;
  let lastTapAt = 0;
  let lastTapX = 0;
  let lastTapY = 0;

  const resetTap = () => {
    lastTapAt = 0;
  };

  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) {
      tracking = false;
      resetTap();
      return;
    }
    const t = e.changedTouches[0];
    tracking = true;
    moved = false;
    startAt = Date.now();
    startX = t.clientX;
    startY = t.clientY;
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!tracking) return;
    if (e.touches.length !== 1) {
      moved = true;
      resetTap();
      return;
    }
    const t = e.touches[0];
    if (Math.hypot(t.clientX - startX, t.clientY - startY) > 12) {
      moved = true;
      resetTap();
    }
  }, { passive: true });

  document.addEventListener('touchend', e => {
    if (!tracking) return;
    if (e.touches.length !== 0) return;
    tracking = false;
    const t = e.changedTouches[0];
    const now = Date.now();
    const isTap = t && !moved && now - startAt < 300;
    if (!isTap) {
      resetTap();
      return;
    }
    const isDouble = lastTapAt && now - lastTapAt < 350 &&
      Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 30;
    if (isDouble && !isInteractive(e.target)) {
      if (e.cancelable) e.preventDefault();
      resetTap();
      return;
    }
    lastTapAt = now;
    lastTapX = t.clientX;
    lastTapY = t.clientY;
  }, { passive: false });

  document.addEventListener('touchcancel', () => {
    tracking = false;
    resetTap();
  }, { passive: true });

  // Safari-specific pinch gesture events: second layer of protection alongside CSS.
  document.addEventListener('gesturestart', e => {
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  document.addEventListener('gesturechange', e => {
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  document.addEventListener('dblclick', e => {
    if (!isInteractive(e.target) && e.cancelable) e.preventDefault();
  }, { passive: false });
}

async function boot() {
  applyAppAppearance();
  bindGlobalEvents();
  initZoomGuard();
  initReaderEvents();
  initGlobalSearch();
  initShelfResize();
  initVisualViewportLock();
  try {
    await openDB();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    await syncPrefsFromDB();
    applyAppAppearance();
    applyReaderPrefs();
    await loadAll();
    await loadGoals();
    triggerRender();
  } catch (err) {
    showStorageError(err);
  }
  registerServiceWorker();
}

boot();
