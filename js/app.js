import { openDB } from './db.js';
import { handleBackupFile, renderData } from './backup.js';
import { BOOK_EXT } from './parser.js';
import { applyReaderPrefs, initReaderEvents, isReaderOpen } from './reader.js';
import {
  clearAttachTarget, getAttachTarget, handleCoverUpload, importFile,
  importFiles, initShelfResize, renderShelf,
} from './shelf.js';
import {
  $, $$, esc, loadAll, loadGoal, setRenderer, state, syncPrefsFromDB,
  toast, triggerRender, uiAlert,
} from './state.js';
import { renderStats } from './stats.js';

function render() {
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === state.view));
  if (state.view === 'shelf') renderShelf();
  else if (state.view === 'stats') renderStats();
  else renderData();
}

setRenderer(render);

function showStorageError(err) {
  const isFile = location.protocol === 'file:';
  const msg = esc(err && err.message ? err.message : err);
  $('#main').innerHTML = `<div class="empty" style="line-height:2">
    <b style="color:var(--text)">打不开本地存储</b><br>
    书屋的电子书、阅读进度、摘录与笔记都保存在浏览器的 IndexedDB 数据库里，当前窗口无法访问。<br><br>
    <span class="muted" style="font-size:12px;word-break:break-all">${msg}</span><br><br>
    ${
      isFile
        ? '你正在直接双击打开本地文件（file:// 协议）。请使用本地静态服务器（如 <code>python -m http.server 8000</code>）或部署到 GitHub Pages 打开。'
        : '请检查是否处于无痕/隐私模式，或浏览器设置里禁用了「Cookie 与网站数据」。'
    }
  </div>`;
}

function bindGlobalEvents() {
  // Navigation
  $$('nav button').forEach(b => {
    b.onclick = () => {
      state.view = b.dataset.v;
      render();
      window.scrollTo(0, 0);
    };
  });

  // Close main dialog when clicking backdrop
  $('#dlg').addEventListener('click', e => {
    if (e.target === $('#dlg')) $('#dlg').close();
  });

  // File inputs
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
      $('#dlg').close();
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

  // Flicker-free full-screen drag & drop overlay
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
        $('#updateReload').onclick = () => {
          worker.postMessage({ type: 'SKIP_WAITING' });
        };
        $('#updateDismiss').onclick = () => {
          bar.classList.remove('show');
        };
      };

      if (reg.waiting && navigator.serviceWorker.controller) {
        promptUpdate(reg.waiting);
      }
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            promptUpdate(nw);
          }
        });
      });
    })
    .catch(() => {});
}

async function boot() {
  bindGlobalEvents();
  initReaderEvents();
  initShelfResize();
  try {
    await openDB();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    await syncPrefsFromDB();
    applyReaderPrefs();
    await loadAll();
    await loadGoal();
    triggerRender();
  } catch (err) {
    showStorageError(err);
  }
  registerServiceWorker();
}

boot();
