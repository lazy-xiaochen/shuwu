import { openBookEditModal } from './book.js';
import { dbPut } from './db.js';
import { openListEditor, renderListCardsGrid } from './lists.js';
import { parseTxt, readEbook } from './parser.js';
import { openReader } from './reader.js';
import { installSampleBook, SAMPLE_TITLE } from './sample.js';
import { invalidateSearchIndex } from './search.js';
import {
  $, $$, STATUS, coverStyle, esc, formatDuration, hashStr, loadAll, navigate,
  plainLen, renderBookCoverInner, safeImageUrl, savePrefs, state, tagsOf, today,
  toast, triggerRender, uiAlert, uiConfirm, uid,
} from './state.js';

const SORTS = [
  ['recent', '最近阅读'],
  ['created', '按添加时间'],
  ['finish', '按读完日期'],
  ['title', '按书名'],
  ['author', '按作者'],
  ['rating', '按评分'],
];

let lastCols = 0;

function calcShelfCols() {
  const mainEl = $('#main');
  const w = mainEl ? mainEl.clientWidth : Math.min(1100, window.innerWidth) - 48;
  if (w >= 900) return 6;
  if (w >= 720) return 5;
  if (w >= 520) return 4;
  return 3;
}

function sortBooks(arr, mode) {
  const a = arr.slice();
  if (mode === 'created') a.sort((x, y) => (y.created || 0) - (x.created || 0));
  else if (mode === 'finish') a.sort((x, y) => (y.finish || '').localeCompare(x.finish || '') || (y.updated || 0) - (x.updated || 0));
  else if (mode === 'title') a.sort((x, y) => (x.title || '').localeCompare(y.title || '', 'zh'));
  else if (mode === 'author') a.sort((x, y) => (x.author || '').localeCompare(y.author || '', 'zh'));
  else if (mode === 'rating') a.sort((x, y) => (y.rating || 0) - (x.rating || 0) || (y.updated || 0) - (x.updated || 0));
  else a.sort((x, y) => (y.lastReadAt || y.updated || y.created || 0) - (x.lastReadAt || x.updated || x.created || 0));
  return a;
}

function allTags() {
  const m = new Map();
  state.books.forEach(b => tagsOf(b.tags).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
  return Array.from(m.keys()).sort((a, b) => m.get(b) - m.get(a) || a.localeCompare(b, 'zh'));
}

function hl(s, q) {
  s = String(s == null ? '' : s);
  if (!q) return esc(s);
  const l = s.toLowerCase();
  if (l.indexOf(q) < 0) return esc(s);
  let out = '';
  let i = 0;
  while (i <= s.length) {
    const j = l.indexOf(q, i);
    if (j < 0) {
      out += esc(s.slice(i));
      break;
    }
    out += esc(s.slice(i, j)) + '<mark>' + esc(s.slice(j, j + q.length)) + '</mark>';
    i = j + q.length;
  }
  return out;
}

export function bkLabel(b) {
  const pct = Math.round((b.progress || 0) * 100);
  return `《${b.title || '未命名'}》${b.author ? '，' + b.author : ''}，${STATUS[b.status] || ''}${
    b.hasFile && pct > 0 ? '，读到 ' + pct + '%' : ''
  }`;
}

function bkCabinetHtml(b, q) {
  const st = b.status;
  const pct = Math.round((b.progress || 0) * 100);
  const sink = hashStr(b.id) % 5;
  const hasCustomCover = !!safeImageUrl(b.cover);
  const showCap = hasCustomCover || !!q;
  return `<div class="cab-bk" data-id="${esc(b.id)}" role="button" tabindex="0" aria-label="${esc(bkLabel(b))}" style="--sink:${sink}px">
    <div class="cab-cv" style="${coverStyle(b)}">
      ${renderBookCoverInner(b, false)}
      ${state.markCount[b.id] ? `<span class="cab-mb">摘${state.markCount[b.id]}</span>` : ''}
      ${showCap ? `<div class="cab-cap">${hl(b.title, q)}</div>` : ''}
      ${
        b.hasFile
          ? `<span class="cab-st${st === 'done' ? ' done' : ''}"><i style="width:${pct}%"></i></span>`
          : ''
      }
    </div>
    ${st === 'reading' ? '<span class="cab-rb" aria-hidden="true"></span>' : ''}
  </div>`;
}

function cabinetHtml(list, q) {
  const cols = calcShelfCols();
  lastCols = cols;
  let rows = '';
  for (let i = 0; i < list.length; i += cols) {
    const g = list.slice(i, i + cols);
    rows += `<div class="cab-row">
      <div class="cab-bks" style="--cols:${cols}">${g.map(b => bkCabinetHtml(b, q)).join('')}</div>
      <div class="cab-plank"></div>
    </div>`;
  }
  return `<div class="cabinet">${rows}</div>`;
}

function rowHtml(b, q) {
  const fmt = (b.fileType || '').toUpperCase();
  const dur = b.readSec ? formatDuration(b.readSec) : '';
  return `<div class="rowc" data-id="${b.id}" role="button" tabindex="0" aria-label="${esc(bkLabel(b))}">
    <div class="mc" style="${coverStyle(b)}">${renderBookCoverInner(b, true)}</div>
    <div class="mi">
      <div class="t">${hl(b.title, q)}</div>
      <div class="s">
        <span class="badge s-${b.status}">${STATUS[b.status]}</span>
        ${b.author ? `<span>${esc(b.author)}</span>` : ''}
        ${b.rating ? `<span style="color:#D8A24A">${'★'.repeat(b.rating)}</span>` : ''}
        ${fmt ? `<span>${fmt}</span>` : ''}
        ${dur ? `<span>已读 ${dur}</span>` : ''}
        ${state.markCount[b.id] ? `<span>摘录 ${state.markCount[b.id]}</span>` : ''}
      </div>
      ${b.hasFile ? `<div class="bar"><i style="width:${Math.round((b.progress || 0) * 100)}%"></i></div>` : ''}
    </div>
    ${b.hasFile ? `<button class="btn sm" data-quickread="${b.id}">阅读</button>` : ''}
  </div>`;
}

export function renderShelf() {
  const p = state.prefs;
  const tab = state.shelfTab || 'all';
  const tabs = [
    ['all', `我的书架 (${state.books.length})`],
    ['lists', `自定义书单 (${state.lists.length})`],
    ['reading', `正在阅读 (${state.books.filter(b => b.status === 'reading').length})`],
    ['done', `已读 (${state.books.filter(b => b.status === 'done').length})`],
    ['want', `想读 (${state.books.filter(b => b.status === 'want').length})`],
  ];

  $('#main').innerHTML = `
    <div class="shelf-head">
      <div class="tab-bar" role="tablist">
        ${tabs.map(([k, l]) => `<button class="tab-btn ${tab === k ? 'on' : ''}" data-stab="${k}">${l}</button>`).join('')}
      </div>
      <div class="shelf-head-acts">
        <input class="search sm-search" id="shelfQ" type="search" placeholder="筛选书名、作者、标签…" value="${esc(state.query)}">
        ${
          tab === 'lists'
            ? '<button class="btn primary" id="newListBtn">＋ 新建书单</button>'
            : `<button class="btn" id="pasteBtn" title="粘贴长文或 Markdown">粘贴</button>
               <button class="btn" id="addBtn" title="手动登记纸质书或书单">＋ 记书</button>
               <button class="btn primary" id="impBtn">＋ 导入书籍</button>`
        }
      </div>
    </div>

    ${
      tab !== 'lists'
        ? `<div class="shelf-subbar">
            <div class="seg" role="group" aria-label="视图切换">
              <button class="${p.view !== 'list' ? 'on' : ''}" data-vmode="grid">木架视图</button>
              <button class="${p.view === 'list' ? 'on' : ''}" data-vmode="list">列表视图</button>
            </div>
            <div class="shelf-filters">
              <select class="sel" id="fmtSel" title="按文件类型筛选">
                <option value="all" ${(p.fileFilter || 'all') === 'all' ? 'selected' : ''}>全部类型</option>
                <option value="ebook" ${p.fileFilter === 'ebook' ? 'selected' : ''}>有电子书</option>
                <option value="record" ${p.fileFilter === 'record' ? 'selected' : ''}>纯书单记录</option>
              </select>
              <select class="sel" id="tagSel" title="按标签筛选">
                <option value="">全部标签</option>
                ${allTags()
                  .map(t => `<option value="${esc(t)}" ${p.tag === t ? 'selected' : ''}>#${esc(t)}</option>`)
                  .join('')}
              </select>
              <select class="sel" id="sortSel" title="排序方式">
                ${SORTS.map(([k, l]) => `<option value="${k}" ${(p.sort || 'recent') === k ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
          </div>`
        : ''
    }

    <div id="shelfBody"></div>`;

  $$('[data-stab]').forEach(btn => {
    btn.onclick = () => {
      state.shelfTab = btn.dataset.stab;
      renderShelf();
    };
  });

  if ($('#shelfQ')) {
    $('#shelfQ').oninput = e => {
      state.query = e.target.value;
      renderShelfBody();
    };
  }
  if ($('#newListBtn')) $('#newListBtn').onclick = () => openListEditor(null);
  if ($('#impBtn')) $('#impBtn').onclick = () => $('#fileIn').click();
  if ($('#pasteBtn')) $('#pasteBtn').onclick = openPaste;
  if ($('#addBtn')) $('#addBtn').onclick = () => openBookEditModal(null);

  $$('[data-vmode]').forEach(btn => {
    btn.onclick = () => {
      state.prefs.view = btn.dataset.vmode;
      savePrefs();
      renderShelf();
    };
  });

  if ($('#fmtSel')) {
    $('#fmtSel').onchange = e => {
      state.prefs.fileFilter = e.target.value;
      savePrefs();
      renderShelfBody();
    };
  }

  if ($('#tagSel')) {
    $('#tagSel').onchange = e => {
      state.prefs.tag = e.target.value;
      savePrefs();
      renderShelfBody();
    };
  }

  if ($('#sortSel')) {
    $('#sortSel').onchange = e => {
      state.prefs.sort = e.target.value;
      savePrefs();
      renderShelfBody();
    };
  }

  renderShelfBody();
}

export function renderShelfBody() {
  const host = $('#shelfBody');
  if (!host) return;
  const tab = state.shelfTab || 'all';
  const q = state.query.trim().toLowerCase();

  if (tab === 'lists') {
    const filtered = state.lists.filter(l => !q || [l.name, l.desc].join(' ').toLowerCase().includes(q));
    renderListCardsGrid(filtered, '#shelfBody');
    return;
  }

  const tag = state.prefs.tag || '';
  const ff = state.prefs.fileFilter || 'all';
  const list = sortBooks(
    state.books.filter(b => {
      if (tab !== 'all' && b.status !== tab) return false;
      if (ff === 'ebook' && !b.hasFile) return false;
      if (ff === 'record' && b.hasFile) return false;
      if (tag && !tagsOf(b.tags).includes(tag)) return false;
      if (q && ![b.title, b.author, b.tags, b.intro, b.notes].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }),
    state.prefs.sort || 'recent'
  );

  if (!list.length) {
    if (state.books.length) {
      host.innerHTML = `<div class="card empty-card">当前筛选条件下没有书籍</div>`;
    } else {
      host.innerHTML = `
        <div class="cabinet">
          <div class="cab-row">
            <div class="cab-bks" style="--cols:4">
              ${[0, 1, 2, 3].map(() => '<div class="cab-bk"><div class="cab-cv slot"><span>＋</span></div></div>').join('')}
            </div>
            <div class="cab-plank"></div>
          </div>
        </div>
        <div class="empty">
          <b style="color:var(--text);font-size:15px">书柜还是空的</b><br>
          <span class="muted">拖入 TXT / Markdown / EPUB / ZIP 文件，或一键放入内置示例书单与读本完整体验。</span>
          <div class="empty-acts">
            <button class="btn primary" id="demoBookBtn">一键体验示例书</button>
            <button class="btn" id="emptyImpBtn">导入电子书</button>
          </div>
        </div>`;
      if ($('#demoBookBtn')) $('#demoBookBtn').onclick = () => loadSampleBookAndOpen(false);
      if ($('#emptyImpBtn')) $('#emptyImpBtn').onclick = () => $('#fileIn').click();
    }
    return;
  }

  host.innerHTML =
    state.prefs.view === 'list'
      ? `<div class="rows">${list.map(b => rowHtml(b, q)).join('')}</div>`
      : cabinetHtml(list, q);

  host.querySelectorAll('[data-quickread]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openReader(btn.dataset.quickread);
    };
  });

  host.querySelectorAll('.cab-bk[data-id], .rowc[data-id]').forEach(el => {
    const go = () => navigate('book', { bookId: el.dataset.id });
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
}

export async function loadSampleBookAndOpen(openNow = false) {
  const existing = state.books.find(b => b.isSample || b.title === SAMPLE_TITLE);
  if (existing) {
    if (openNow) openReader(existing.id);
    else toast('示例书套件已经在你的书屋里了');
    return existing;
  }
  const bk = await installSampleBook();
  state.hasSampleSeed = true;
  invalidateSearchIndex();
  await loadAll();
  state.prefs.tag = '';
  savePrefs();
  triggerRender();
  toast('已载入示例书屋（随时可在「设置」一键清除）');
  if (openNow) openReader(bk.id);
  return bk;
}

/* ---------- Import Pipeline ---------- */

export async function importFile(file, existing) {
  const name = file.name.replace(/\.[^.]+$/, '');
  const info = await readEbook(file, (done, total) => {
    toast(`正在解析《${name}》(${done}/${total})…`, 1800);
  });
  if (!existing) {
    const t = (info.title || name).trim();
    const dup = state.books.find(x => (x.title || '').trim() === t && x.id);
    if (dup) {
      const ok = await uiConfirm(
        `书架上已经有《${t}》了。\n\n选择「覆盖正文」会替换文件内容（保留笔记、评分和封面，阅读进度重置）；选择「跳过」则保留原书。`,
        { title: '发现同名书籍', confirmText: '覆盖正文', cancelText: '跳过' }
      );
      if (!ok) return null;
      existing = dup;
    }
  }
  const words = info.chapters.reduce((s, c) => s + plainLen(c.html), 0);
  const book = existing || {
    id: uid(),
    title: info.title || name,
    author: info.author || '',
    intro: '',
    status: 'want',
    rating: 0,
    tags: info.tags || '',
    notes: '',
    start: '',
    finish: '',
    cover: '',
    created: Date.now(),
    readSec: 0,
    readCount: 0,
  };
  if (existing && !book.author && info.author) book.author = info.author;
  if (existing && !book.tags && info.tags) book.tags = info.tags;
  if (info.cover) book.cover = info.cover;
  book.hasFile = true;
  book.fileType = info.type;
  book.chapterCount = info.chapters.length;
  book.wordCount = words;
  book.pos = { ch: 0, r: 0 };
  book.progress = 0;
  book.updated = Date.now();
  await dbPut('content', { id: book.id, chapters: info.chapters, vols: info.vols || [] });
  await dbPut('books', book);
  invalidateSearchIndex(book.id);
  return book;
}

export async function importFiles(files) {
  let ok = 0;
  let skip = 0;
  let last = null;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      toast(files.length > 1 ? `正在导入 ${i + 1}/${files.length}：《${f.name}》` : `正在导入《${f.name}》…`, 5000);
      const bk = await importFile(f);
      if (!bk) {
        skip++;
        continue;
      }
      last = bk;
      ok++;
      await loadAll();
    } catch (err) {
      await uiAlert(`《${f.name}》导入失败：\n${err.message || err}`, '导入失败');
    }
  }
  await loadAll();
  state.prefs.tag = '';
  savePrefs();
  navigate('shelf', { shelfTab: 'all' });
  if (ok) {
    toast(
      ok === 1
        ? `已导入《${last.title}》，共 ${last.chapterCount} 章`
        : `已导入 ${ok} 本${skip ? '，跳过 ' + skip + ' 本' : ''}`
    );
  } else if (skip) {
    toast('已跳过全部重名书籍');
  }
}

export function openPaste() {
  $('#dlgBody').innerHTML = `
    <h3>粘贴文本导入</h3>
    <label class="f">书名（留空则自动取第一行）<input id="pT" placeholder="例如：某篇长文或小说"></label>
    <label class="f">格式<select id="pFmt"><option value="txt">纯文本（按「第X章」自动分章）</option><option value="md">Markdown（支持标题分章与语义排版）</option></select></label>
    <label class="f">正文<textarea id="pB" style="min-height:200px" placeholder="将文章或整本书粘贴到这里…"></textarea></label>
    <div class="acts"><button class="btn" id="pC">取消</button><button class="btn primary" id="pS">导入</button></div>`;
  $('#pC').onclick = () => $('#dlg').close();
  $('#pS').onclick = async () => {
    const text = $('#pB').value;
    if (!text.trim()) {
      toast('正文还是空的');
      return;
    }
    const isMd = $('#pFmt').value === 'md';
    let title = $('#pT').value.trim();
    if (!title) {
      title = (text.split('\n').find(l => l.trim()) || '').replace(/^#+\s*/, '').trim().slice(0, 30) || '粘贴文本';
    }
    try {
      const parsed = parseTxt(text, isMd);
      const words = parsed.chapters.reduce((s, c) => s + plainLen(c.html), 0);
      const book = {
        id: uid(),
        title,
        author: '',
        intro: '',
        status: 'reading',
        rating: 0,
        tags: '',
        notes: '',
        start: today(),
        finish: '',
        cover: '',
        created: Date.now(),
        updated: Date.now(),
        lastReadAt: Date.now(),
        hasFile: true,
        fileType: isMd ? 'md' : 'txt',
        chapterCount: parsed.chapters.length,
        wordCount: words,
        pos: { ch: 0, r: 0 },
        progress: 0,
        readSec: 0,
        readCount: 0,
      };
      await dbPut('content', { id: book.id, chapters: parsed.chapters, vols: parsed.vols });
      await dbPut('books', book);
      invalidateSearchIndex(book.id);
      await loadAll();
      $('#dlg').close();
      navigate('book', { bookId: book.id });
      toast(`已导入《${book.title}》，${parsed.chapters.length} 章`);
    } catch (err) {
      await uiAlert('导入失败：' + (err.message || err), '导入失败');
    }
  };
  $('#dlg').showModal();
}

export function initShelfResize() {
  let raf = 0;
  window.addEventListener('resize', () => {
    if (state.view !== 'shelf' || state.shelfTab === 'lists' || state.prefs.view === 'list') return;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (state.view === 'shelf' && state.shelfTab !== 'lists' && state.prefs.view !== 'list' && calcShelfCols() !== lastCols) {
        renderShelfBody();
      }
    });
  });
}
