import { dbAll } from './db.js';
import { closeReader, isReaderOpen, openReader } from './reader.js';
import { $, esc, navigate, state } from './state.js';

let worker = null;
let workerIndexedIds = new Set();
let reqSeq = 0;
let lastRenderedHits = [];
let searchDebounce = 0;
let currentQuery = '';

function ensureWorker() {
  if (worker) return worker;
  if (typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('./search-worker.js', import.meta.url));
    worker.onmessage = e => {
      const msg = e.data || {};
      if (msg.type === 'results' && msg.reqId === reqSeq) {
        renderPassageResults(msg.hits || []);
      }
    };
    worker.onerror = () => {
      worker = null;
    };
  } catch (e) {
    worker = null;
  }
  return worker;
}

export function invalidateSearchIndex(bookId = null) {
  if (bookId) workerIndexedIds.delete(bookId);
  else workerIndexedIds.clear();
  if (worker) worker.postMessage({ type: 'invalidate', bookId });
}

async function syncContentToWorker() {
  const w = ensureWorker();
  if (!w) return false;
  const needBooks = state.books.filter(b => b.hasFile && !workerIndexedIds.has(b.id));
  if (!needBooks.length) return true;
  try {
    const contents = await dbAll('content');
    const cMap = new Map(contents.map(c => [c.id, c]));
    const batch = [];
    for (const b of needBooks) {
      const c = cMap.get(b.id);
      if (c && c.chapters) {
        batch.push({ id: b.id, title: b.title, chapters: c.chapters });
        workerIndexedIds.add(b.id);
      }
    }
    if (batch.length) w.postMessage({ type: 'index', books: batch });
    return true;
  } catch (e) {
    return false;
  }
}

function hlSnippet(text, q) {
  const s = String(text || '');
  const idx = s.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return esc(s.slice(0, 120));
  const start = Math.max(0, idx - 22);
  const end = Math.min(s.length, idx + q.length + 46);
  return (
    (start > 0 ? '…' : '') +
    esc(s.slice(start, idx)) +
    '<mark>' +
    esc(s.slice(idx, idx + q.length)) +
    '</mark>' +
    esc(s.slice(idx + q.length, end)) +
    (end < s.length ? '…' : '')
  );
}

function searchMetadataSync(q) {
  const ql = q.toLowerCase();
  const bookMap = new Map(state.books.map(b => [b.id, b]));

  const books = state.books
    .filter(b => [b.title, b.author, b.tags, b.intro, b.notes].join(' ').toLowerCase().includes(ql))
    .slice(0, 8);

  const lists = state.lists
    .filter(l => [l.name, l.desc].join(' ').toLowerCase().includes(ql))
    .slice(0, 6);

  const marks = state.marks
    .filter(m => m.type === 'ex' && [m.text, m.note, m.chTitle].join(' ').toLowerCase().includes(ql))
    .slice(0, 12)
    .map(m => ({ ...m, bookTitle: bookMap.get(m.bookId)?.title || '未知书籍' }));

  const notes = state.notes
    .filter(n => [n.title, n.body, n.tags].join(' ').toLowerCase().includes(ql))
    .slice(0, 10);

  return { books, lists, marks, notes };
}

function renderPassageResults(hits) {
  lastRenderedHits = hits;
  const box = $('#gsPassages');
  if (!box) return;
  if (!currentQuery.trim()) {
    box.innerHTML = '';
    return;
  }
  if (!hits.length) {
    box.innerHTML = `<div class="gs-sec-head">全库正文段落<span>0 条命中</span></div>
      <div class="muted" style="padding:8px 4px">各书正文中未找到匹配段落</div>`;
    return;
  }
  box.innerHTML = `
    <div class="gs-sec-head">全库正文段落<span>Web Worker 命中 ${hits.length} 处</span></div>
    ${hits
      .map(
        (h, i) => `<button class="gs-item" data-pidx="${i}">
          <div class="gs-it-top"><b>《${esc(h.bookTitle)}》</b><span>${esc(h.chTitle)}</span></div>
          <div class="gs-it-sub">${esc(h.before)}<mark>${esc(h.match)}</mark>${esc(h.after)}</div>
        </button>`
      )
      .join('')}`;

  box.querySelectorAll('[data-pidx]').forEach(btn => {
    btn.onclick = () => {
      const h = lastRenderedHits[+btn.dataset.pidx];
      if (!h) return;
      closeGlobalSearch();
      openReader(h.bookId, {
        ch: h.ch,
        search: { offset: h.offset, length: h.length, query: h.match },
      });
    };
  });
}

async function runGlobalQuery(q) {
  currentQuery = q;
  const body = $('#gsBody');
  if (!body) return;
  const trimmed = q.trim();

  if (!trimmed) {
    body.innerHTML = `
      <div class="gs-empty">
        <div class="gs-hint-title">检索整座书屋的知识空间</div>
        <div class="gs-hint-sub">输入书名、作者、意象词或笔记片段，将同步检索全部书籍、自定义书单、摘录批注、独立笔记以及全库电子书正文（由 Web Worker 后台异步执行，不卡顿）。</div>
      </div>`;
    return;
  }

  const { books, lists, marks, notes } = searchMetadataSync(trimmed);
  const metaTotal = books.length + lists.length + marks.length + notes.length;

  let html = '';

  if (books.length) {
    html += `<div class="gs-sec-head">书籍<span>${books.length} 本</span></div>`;
    html += books
      .map(
        b => `<button class="gs-item" data-gbook="${b.id}">
          <div class="gs-it-top"><b>${hlSnippet(b.title, trimmed)}</b><span>${esc(b.author || '')}</span></div>
          ${b.tags || b.intro ? `<div class="gs-it-sub">${hlSnippet(b.intro || b.tags, trimmed)}</div>` : ''}
        </button>`
      )
      .join('');
  }

  if (lists.length) {
    html += `<div class="gs-sec-head">自定义书单<span>${lists.length} 个</span></div>`;
    html += lists
      .map(
        l => `<button class="gs-item" data-glist="${l.id}">
          <div class="gs-it-top"><b>${hlSnippet(l.name, trimmed)}</b><span>${(l.bookIds || []).length} 本书</span></div>
          ${l.desc ? `<div class="gs-it-sub">${hlSnippet(l.desc, trimmed)}</div>` : ''}
        </button>`
      )
      .join('');
  }

  if (marks.length) {
    html += `<div class="gs-sec-head">摘录与批注<span>${marks.length} 条</span></div>`;
    html += marks
      .map(
        m => `<button class="gs-item" data-gmark="${m.id}" data-gb="${m.bookId}" data-gch="${m.ch || 0}">
          <div class="gs-it-top"><b>《${esc(m.bookTitle)}》</b><span>${esc(m.chTitle || '')}</span></div>
          <div class="gs-it-sub">${hlSnippet(m.text || m.note, trimmed)}</div>
        </button>`
      )
      .join('');
  }

  if (notes.length) {
    html += `<div class="gs-sec-head">独立笔记<span>${notes.length} 篇</span></div>`;
    html += notes
      .map(
        n => `<button class="gs-item" data-gnote="${n.id}">
          <div class="gs-it-top"><b>${hlSnippet(n.title || '无题随笔', trimmed)}</b><span>${esc(n.tags || '')}</span></div>
          <div class="gs-it-sub">${hlSnippet(n.body, trimmed)}</div>
        </button>`
      )
      .join('');
  }

  html += `<div id="gsPassages"><div class="gs-sec-head">全库正文段落<span>正在后台检索…</span></div></div>`;
  if (!metaTotal) {
    html = `<div id="gsPassages"><div class="gs-sec-head">全库正文段落<span>正在后台检索…</span></div></div>`;
  }

  body.innerHTML = html;

  const exitReaderIfOpen = async () => {
    if (isReaderOpen()) await closeReader(false);
  };

  body.querySelectorAll('[data-gbook]').forEach(btn => {
    btn.onclick = async () => {
      const bookId = btn.dataset.gbook;
      closeGlobalSearch();
      await exitReaderIfOpen();
      navigate('book', { bookId });
    };
  });

  body.querySelectorAll('[data-glist]').forEach(btn => {
    btn.onclick = async () => {
      const listId = btn.dataset.glist;
      closeGlobalSearch();
      await exitReaderIfOpen();
      navigate('list', { listId });
    };
  });

  body.querySelectorAll('[data-gmark]').forEach(btn => {
    btn.onclick = () => {
      closeGlobalSearch();
      openReader(btn.dataset.gb, { ch: +btn.dataset.gch || 0, markId: btn.dataset.gmark });
    };
  });

  body.querySelectorAll('[data-gnote]').forEach(btn => {
    btn.onclick = async () => {
      const noteId = btn.dataset.gnote;
      closeGlobalSearch();
      await exitReaderIfOpen();
      navigate('notes', { noteId });
    };
  });

  // Trigger off-main-thread Web Worker full-text scan
  const myReq = ++reqSeq;
  const ready = await syncContentToWorker();
  if (myReq !== reqSeq) return;
  if (ready && worker) {
    worker.postMessage({ type: 'search', reqId: myReq, query: trimmed, limit: 36 });
  } else {
    renderPassageResults([]);
  }
}

export function openGlobalSearch(initialQuery = '') {
  const dlg = $('#searchDlg');
  if (!dlg) return;
  if (!dlg.open) dlg.showModal();
  const inp = $('#gsInput');
  if (inp) {
    if (initialQuery) inp.value = initialQuery;
    inp.focus();
    inp.select();
    runGlobalQuery(inp.value);
  }
  syncContentToWorker();
}

export function closeGlobalSearch() {
  const dlg = $('#searchDlg');
  if (dlg && dlg.open) dlg.close();
}

export function initGlobalSearch() {
  const dlg = $('#searchDlg');
  const inp = $('#gsInput');
  const closeBtn = $('#gsClose');
  if (!dlg || !inp) return;

  dlg.addEventListener('click', e => {
    if (e.target === dlg) closeGlobalSearch();
  });
  if (closeBtn) closeBtn.onclick = closeGlobalSearch;

  inp.oninput = e => {
    clearTimeout(searchDebounce);
    const val = e.target.value;
    searchDebounce = setTimeout(() => runGlobalQuery(val), 130);
  };

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (dlg.open) closeGlobalSearch();
      else openGlobalSearch();
    }
  });
}
