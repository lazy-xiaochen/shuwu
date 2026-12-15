import { dbDel, dbDeleteBookAtomic, dbMarksByBook, dbPut } from './db.js';
import { imageToCover, parseTxt, readEbook } from './parser.js';
import { openReader } from './reader.js';
import { installSampleBook, SAMPLE_TITLE } from './sample.js';
import {
  $, $$, STATUS, bumpMark, coverStyle, downloadText, esc, formatDuration,
  loadAll, mdForBook, savePrefs, state, today, toast, triggerRender,
  uiAlert, uiConfirm, uid,
} from './state.js';

const SORTS = [
  ['recent', '最近在看'],
  ['title', '书名'],
  ['author', '作者'],
  ['rating', '评分'],
  ['finish', '读完日期'],
];

let attachTarget = null;
let dlgMarks = [];
let coverDlg = null;
let lastCols = 0;

export function getAttachTarget() {
  return attachTarget;
}
export function clearAttachTarget() {
  attachTarget = null;
}
export function getCoverDlg() {
  return coverDlg;
}

function calcShelfCols() {
  const w = Math.min(1060, window.innerWidth) - 44;
  if (w >= 860) return 6;
  if (w >= 680) return 5;
  if (w >= 480) return 4;
  return 3;
}

function sortBooks(arr, mode) {
  const a = arr.slice();
  if (mode === 'title') a.sort((x, y) => (x.title || '').localeCompare(y.title || '', 'zh'));
  else if (mode === 'author') a.sort((x, y) => (x.author || '').localeCompare(y.author || '', 'zh'));
  else if (mode === 'rating') a.sort((x, y) => (y.rating || 0) - (x.rating || 0) || (y.updated || 0) - (x.updated || 0));
  else if (mode === 'finish') a.sort((x, y) => (y.finish || '').localeCompare(x.finish || '') || (y.updated || 0) - (x.updated || 0));
  else a.sort((x, y) => (y.updated || y.created || 0) - (x.updated || x.created || 0));
  return a;
}

function tagsOf(b) {
  return String(b.tags || '')
    .split(/[,，;；、\s]+/)
    .filter(Boolean);
}

function allTags() {
  const m = new Map();
  state.books.forEach(b => tagsOf(b).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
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

export function bindOpen(sel, cb) {
  $$(sel).forEach(el => {
    el.onclick = () => cb(el);
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        cb(el);
      }
    };
  });
}

function sinkOf(id) {
  let h = 0;
  for (const ch of String(id || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 7;
}

export function bkLabel(b) {
  const pct = Math.round((b.progress || 0) * 100);
  return `《${b.title || '未命名'}》${b.author ? '，' + b.author : ''}，${STATUS[b.status] || ''}${
    b.hasFile && pct > 0 ? '，读到 ' + pct + '%' : ''
  }`;
}

function bkHtml(b) {
  const st = b.status;
  const pct = Math.round((b.progress || 0) * 100);
  const bar = b.hasFile
    ? `<span class="st${st === 'done' ? ' done' : st === 'want' ? ' want' : ''}"><i style="width:${pct}%"></i></span>`
    : '';
  return `<div class="bk" data-id="${b.id}" role="button" tabindex="0" aria-label="${esc(bkLabel(b))}" style="--sink:${sinkOf(
    b.id
  )}px">
    <div class="cv" style="${coverStyle(b)}">
      ${
        b.cover
          ? `<img class="cvi" src="${esc(b.cover)}" alt="">`
          : `<div class="tx"><div class="ct">${esc(b.title)}</div><div class="rule"></div><div class="ca">${esc(
              b.author
            )}</div></div>`
      }
      ${state.markCount[b.id] ? `<span class="mb">摘${state.markCount[b.id]}</span>` : ''}
      ${bar}
    </div>
    ${st === 'reading' ? '<span class="rb"></span>' : ''}
  </div>`;
}

function capHtml(b, q) {
  const st = b.status;
  const dot = st === 'reading' ? ' reading' : st === 'done' ? ' done' : '';
  const pct = b.hasFile ? Math.round((b.progress || 0) * 100) : 0;
  return `<div class="cap" data-id="${b.id}" tabindex="0" role="button" aria-label="${esc(bkLabel(b))}"><div class="t"><span class="dot${dot}"></span>${hl(
    b.title,
    q
  )}</div>
    <div class="bar"><i style="width:${pct}%"></i></div></div>`;
}

function shelfHtml(list, q) {
  const cols = calcShelfCols();
  lastCols = cols;
  let out = `<div class="shelf" style="--cols:${cols}">`;
  for (let i = 0; i < list.length; i += cols) {
    const g = list.slice(i, i + cols);
    out += '<div class="shelfRow"><div class="bks">' + g.map(bkHtml).join('') + '</div>';
    out += '<div class="plank"></div>';
    out += '<div class="caps">' + g.map(b => capHtml(b, q)).join('') + '</div></div>';
  }
  return out + '</div>';
}

function rowHtml(b, q) {
  const fmt = (b.fileType || '').toUpperCase();
  const dur = b.readSec ? formatDuration(b.readSec) : '';
  return `<div class="rowc" data-id="${b.id}" role="button" tabindex="0" aria-label="${esc(bkLabel(b))}">
    <div class="mc" style="${coverStyle(b)}">${
    b.cover ? `<img src="${esc(b.cover)}" alt="">` : esc((b.title || '').slice(0, 4))
  }</div>
    <div class="mi">
      <div class="t">${hl(b.title, q)}</div>
      <div class="s">
        <span class="badge s-${b.status}">${STATUS[b.status]}</span>
        ${b.author ? `<span>${esc(b.author)}</span>` : ''}
        ${b.rating ? `<span style="color:#e0a43a">${'★'.repeat(b.rating)}</span>` : ''}
        ${fmt ? `<span>${fmt}</span>` : ''}
        ${dur ? `<span>已读 ${dur}</span>` : ''}
      </div>
      ${b.hasFile ? `<div class="bar"><i style="width:${Math.round((b.progress || 0) * 100)}%"></i></div>` : ''}
    </div>
  </div>`;
}

export function renderShelf() {
  const p = state.prefs;
  $('#main').innerHTML = `
    <div class="toolbar">
      <input class="search" id="q" type="search" placeholder="搜书名、作者、标签、笔记" value="${esc(state.query)}">
      <button class="btn" id="addBtn">＋ 记一本书</button>
      <button class="btn primary" id="impBtn">导入电子书</button>
      <button class="btn" id="pasteBtn">粘贴文本</button>
      <select class="sel" id="sortSel" title="排序">${SORTS.map(
        ([k, l]) => `<option value="${k}" ${(p.sort || 'recent') === k ? 'selected' : ''}>${l}</option>`
      ).join('')}</select>
      <button class="btn" id="viewBtn" title="${p.view === 'list' ? '切换成木架视图' : '切换成列表视图'}">${
    p.view === 'list' ? '▦' : '☰'
  }</button>
    </div>
    <div class="chips" id="chips"></div>
    <div class="chips tags" id="tags"></div>
    <div id="list"></div>`;

  $('#q').oninput = e => {
    state.query = e.target.value;
    renderList();
  };
  $('#addBtn').onclick = () => openEdit(null);
  $('#impBtn').onclick = () => $('#fileIn').click();
  $('#pasteBtn').onclick = openPaste;
  $('#sortSel').onchange = e => {
    state.prefs.sort = e.target.value;
    savePrefs();
    renderList();
  };
  $('#viewBtn').onclick = () => {
    state.prefs.view = state.prefs.view === 'list' ? 'grid' : 'list';
    savePrefs();
    renderShelf();
  };
  renderList();
}

export function renderList() {
  const f = state.prefs.filter;
  const q = state.query.trim().toLowerCase();
  const tag = state.prefs.tag || '';
  const match = b => f === 'all' || b.status === f || (f === 'ebook' && b.hasFile);
  const hit = b => !q || [b.title, b.author, b.tags, b.notes].join(' ').toLowerCase().includes(q);
  const list = sortBooks(
    state.books.filter(b => match(b) && hit(b) && (!tag || tagsOf(b).includes(tag))),
    state.prefs.sort || 'recent'
  );
  const cnt = k =>
    k === 'all'
      ? state.books.length
      : k === 'ebook'
        ? state.books.filter(b => b.hasFile).length
        : state.books.filter(b => b.status === k).length;

  $('#chips').innerHTML = [
    ['all', '全部'],
    ['reading', '在读'],
    ['want', '想读'],
    ['done', '读过'],
    ['ebook', '有电子书'],
  ]
    .map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-f="${k}">${l} ${cnt(k)}</button>`)
    .join('');

  $$('#chips .chip').forEach(c => {
    c.onclick = () => {
      state.prefs.filter = c.dataset.f;
      savePrefs();
      renderList();
    };
  });

  const tags = allTags();
  const tagBox = $('#tags');
  if (tagBox) {
    tagBox.style.display = tags.length || tag ? '' : 'none';
    tagBox.innerHTML =
      tags
        .slice(0, 16)
        .map(t => `<button class="chip ${tag === t ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`)
        .join('') + (tag ? '<button class="chip" data-tag="">× 清除</button>' : '');
    tagBox.querySelectorAll('.chip').forEach(c => {
      c.onclick = () => {
        state.prefs.tag = c.dataset.tag || '';
        savePrefs();
        renderList();
      };
    });
  }

  const cols = calcShelfCols();
  $('#list').innerHTML = list.length
    ? state.prefs.view === 'list'
      ? `<div class="rows">${list.map(b => rowHtml(b, q)).join('')}</div>`
      : shelfHtml(list, q)
    : state.books.length
      ? '<div class="empty">没有符合当前筛选条件的书</div>'
      : `<div class="shelf" style="--cols:${Math.min(cols, 4)};margin-top:4px"><div class="shelfRow"><div class="bks">` +
        Array.from({ length: Math.min(cols, 4) })
          .map(() => '<div class="bk"><div class="cv slot"><div class="tx"><div class="ct">＋</div></div></div></div>')
          .join('') +
        `</div><div class="plank"></div></div></div>
        <div class="empty">
          <b style="color:var(--text);font-size:15px">书架还是空的</b><br>
          <span style="font-size:12.5px;color:var(--muted)">拖拽或导入 TXT / Markdown / EPUB / ZIP，或者先放进一本内置示例书试试阅读器。</span>
          <div class="empty-acts">
            <button class="btn accent" id="demoBookBtn">一键体验示例书</button>
            <button class="btn primary" id="emptyImpBtn">导入电子书</button>
          </div>
        </div>`;

  if ($('#demoBookBtn')) {
    $('#demoBookBtn').onclick = async () => {
      await loadSampleBookAndOpen(true);
    };
  }
  if ($('#emptyImpBtn')) {
    $('#emptyImpBtn').onclick = () => $('#fileIn').click();
  }

  bindOpen('.bk[data-id],.cap[data-id],.rowc[data-id]', el => {
    const bk = state.books.find(b => b.id === el.dataset.id);
    if (bk) openEdit(bk);
  });
}

export async function loadSampleBookAndOpen(openNow = false) {
  const existing = state.books.find(b => b.isSample || b.title === SAMPLE_TITLE);
  if (existing) {
    if (openNow) openReader(existing.id);
    else toast('示例书已经在你的书架上了');
    return existing;
  }
  const bk = await installSampleBook();
  await loadAll();
  state.prefs.filter = 'all';
  state.prefs.tag = '';
  savePrefs();
  triggerRender();
  toast('已载入示例书《' + bk.title + '》');
  if (openNow) openReader(bk.id);
  return bk;
}

/* ---------- Book Editor Dialog ---------- */

function mkRowHtml(m) {
  const meta = `<div class="q"><span>${esc(m.chTitle || '')} · ${new Date(m.created).toLocaleDateString(
    'zh-CN'
  )}</span><span><button data-mkdel="${m.id}">删除</button></span></div>`;
  if (m.type === 'bm') {
    return `<div class="mk"><b>🔖 书签</b>${meta}</div>`;
  }
  const color = m.color || 'amber';
  return `<div class="mk">
    <div class="mk-quote c-${esc(color)}">${esc((m.text || '').slice(0, 200))}${
    (m.text || '').length > 200 ? '…' : ''
  }</div>
    ${m.note ? `<div class="mk-note">${esc(m.note)}</div>` : ''}
    ${meta}
  </div>`;
}

export async function openEdit(b) {
  const isNew = !b;
  const d = b
    ? { ...b }
    : {
        id: uid(),
        title: '',
        author: '',
        status: 'want',
        rating: 0,
        tags: '',
        notes: '',
        start: '',
        finish: '',
        created: Date.now(),
      };
  dlgMarks = [];
  if (!isNew) {
    try {
      dlgMarks = (await dbMarksByBook(d.id)).sort((x, y) => y.created - x.created);
    } catch (e) {}
  }

  const metaBits = [];
  if (d.hasFile) {
    metaBits.push(`${(d.fileType || 'txt').toUpperCase()} · ${d.chapterCount} 章 · 读到 ${Math.round((d.progress || 0) * 100)}%`);
  }
  if (d.readSec) {
    metaBits.push(`累计阅读 ${formatDuration(d.readSec)}`);
  }

  $('#dlgBody').innerHTML = `
    <h3>${isNew ? '记一本书' : esc(d.title)}</h3>
    ${metaBits.length ? `<div class="muted" style="margin-bottom:12px">${esc(metaBits.join(' · '))}</div>` : ''}
    <div class="covrow">
      <div class="covbox" id="eCovBox" style="${coverStyle(d)}">${
    d.cover ? `<img src="${esc(d.cover)}" alt="">` : esc((d.title || '封面').slice(0, 6))
  }</div>
      <div class="acts">
        <button class="btn sm" id="eCovPick">${d.cover ? '换封面' : '上传封面'}</button>
        <button class="btn danger sm" id="eCovDel" ${d.cover ? '' : 'hidden'}>移除</button>
      </div>
    </div>
    <label class="f">书名<input id="eTitle" value="${esc(d.title)}"></label>
    <label class="f">作者<input id="eAuthor" value="${esc(d.author)}"></label>
    <div class="two">
      <label class="f">状态<select id="eStatus">${Object.entries(STATUS)
        .map(([k, l]) => `<option value="${k}" ${d.status === k ? 'selected' : ''}>${l}</option>`)
        .join('')}</select></label>
      <label class="f">标签<input id="eTags" value="${esc(d.tags)}" placeholder="如：小说, 历史"></label>
    </div>
    <div class="two">
      <label class="f">开始日期<input type="date" id="eStart" value="${esc(d.start)}"></label>
      <label class="f">读完日期<input type="date" id="eFinish" value="${esc(d.finish)}"></label>
    </div>
    <div class="f">评分<div class="stars" id="eStars">${[1, 2, 3, 4, 5]
      .map(i => `<button type="button" data-s="${i}" class="${i <= d.rating ? 'on' : ''}" aria-label="${i}星">★</button>`)
      .join('')}</div></div>
    <label class="f">书评 / 总笔记<textarea id="eNotes">${esc(d.notes)}</textarea></label>
    ${
      dlgMarks.length
        ? `<div class="f">摘录与书签（${dlgMarks.length}）<div class="mklist" id="eMkList">${dlgMarks
            .map(mkRowHtml)
            .join('')}</div>
      <div style="margin-top:8px"><button class="btn sm" id="eMkExp">导出 Markdown</button></div></div>`
        : ''
    }
    <div class="acts">
      ${!isNew ? '<button class="btn danger" id="eDel">删除</button>' : ''}
      ${!isNew ? `<button class="btn" id="eAttach">${d.hasFile ? '换电子书' : '关联电子书'}</button>` : ''}
      <button class="btn" id="eCancel">取消</button>
      ${d.hasFile ? '<button class="btn accent" id="eRead">开始阅读</button>' : ''}
      <button class="btn primary" id="eSave">保存</button>
    </div>`;

  let rating = d.rating || 0;
  $$('#eStars button').forEach(s => {
    s.onclick = () => {
      const v = +s.dataset.s;
      rating = rating === v ? 0 : v;
      $$('#eStars button').forEach(x => x.classList.toggle('on', +x.dataset.s <= rating));
    };
  });

  $('#eStatus').onchange = e => {
    if (e.target.value === 'done' && !$('#eFinish').value) $('#eFinish').value = today();
    if (e.target.value === 'reading' && !$('#eStart').value) $('#eStart').value = today();
  };

  const refreshCover = () => {
    const box = $('#eCovBox');
    if (!box) return;
    box.style.cssText = coverStyle(d);
    box.innerHTML = d.cover ? `<img src="${esc(d.cover)}" alt="">` : esc((d.title || '封面').slice(0, 6));
    const del = $('#eCovDel');
    if (del) del.hidden = !d.cover;
    const pick = $('#eCovPick');
    if (pick) pick.textContent = d.cover ? '换封面' : '上传封面';
  };

  $('#eCovPick').onclick = () => {
    coverDlg = { d, refresh: refreshCover };
    $('#coverIn').click();
  };
  $('#eCovDel').onclick = () => {
    d.cover = '';
    refreshCover();
    toast('已移除封面，保存后生效');
  };
  $('#eTitle').oninput = () => {
    if (!d.cover) {
      const box = $('#eCovBox');
      if (box) box.textContent = ($('#eTitle').value.trim() || '封面').slice(0, 6);
    }
  };

  const collect = () =>
    Object.assign(d, {
      title: $('#eTitle').value.trim(),
      author: $('#eAuthor').value.trim(),
      status: $('#eStatus').value,
      tags: $('#eTags').value.trim(),
      start: $('#eStart').value,
      finish: $('#eFinish').value,
      rating,
      notes: $('#eNotes').value,
      updated: Date.now(),
    });

  $('#eSave').onclick = async () => {
    collect();
    if (!d.title) {
      toast('请先填写书名');
      return;
    }
    await dbPut('books', d);
    await loadAll();
    $('#dlg').close();
    triggerRender();
    toast('已保存');
  };

  $('#eCancel').onclick = () => $('#dlg').close();

  if ($('#eMkExp')) {
    $('#eMkExp').onclick = () => {
      if (!dlgMarks.length) return;
      downloadText(
        `《${d.title}》摘录.md`,
        mdForBook(d, dlgMarks.slice().sort((a, b) => a.created - b.created))
      );
      toast('已导出 Markdown');
    };
  }

  $('#dlgBody')
    .querySelectorAll('[data-mkdel]')
    .forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.mkdel;
        try {
          await dbDel('marks', id);
        } catch (e) {
          toast('删除失败');
          return;
        }
        dlgMarks = dlgMarks.filter(m => m.id !== id);
        bumpMark(d.id, -1);
        const row = btn.closest('.mk');
        const host = btn.closest('.mklist');
        if (row) row.remove();
        if (host && !host.children.length && host.parentElement) host.parentElement.remove();
        toast('已删除');
      };
    });

  if ($('#eRead')) {
    $('#eRead').onclick = async () => {
      collect();
      if (d.title) await dbPut('books', d);
      await loadAll();
      $('#dlg').close();
      openReader(d.id);
    };
  }

  if ($('#eDel')) {
    $('#eDel').onclick = async () => {
      const ok = await uiConfirm(
        `确定要彻底删除《${d.title}》吗？\n电子书正文、笔记、高亮摘录与书签都将一并删除，无法恢复。`,
        { title: '删除书籍', confirmText: '彻底删除', cancelText: '取消', danger: true }
      );
      if (!ok) return;
      try {
        const removed = await dbDeleteBookAtomic(d.id);
        bumpMark(d.id, -removed);
      } catch (e) {
        await uiAlert('删除失败：' + (e.message || e), '操作失败');
        return;
      }
      await loadAll();
      $('#dlg').close();
      triggerRender();
      toast('已删除');
    };
  }

  if ($('#eAttach')) {
    $('#eAttach').onclick = () => {
      collect();
      attachTarget = d;
      $('#attachIn').click();
    };
  }

  $('#dlg').showModal();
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
        `书架上已经有《${t}》了。\n\n选择「覆盖正文」会用新文件替换内容（保留笔记、评分和封面，阅读进度重置）；选择「跳过」则保留原书。`,
        { title: '发现同名书籍', confirmText: '覆盖正文', cancelText: '跳过' }
      );
      if (!ok) return null;
      existing = dup;
    }
  }
  const book = existing || {
    id: uid(),
    title: info.title || name,
    author: info.author || '',
    status: 'want',
    rating: 0,
    tags: info.tags || '',
    notes: '',
    start: '',
    finish: '',
    cover: '',
    created: Date.now(),
    readSec: 0,
  };
  if (existing && !book.author && info.author) book.author = info.author;
  if (existing && !book.tags && info.tags) book.tags = info.tags;
  if (info.cover) book.cover = info.cover;
  book.hasFile = true;
  book.fileType = info.type;
  book.chapterCount = info.chapters.length;
  book.pos = { ch: 0, r: 0 };
  book.progress = 0;
  book.updated = Date.now();
  await dbPut('content', { id: book.id, chapters: info.chapters, vols: info.vols || [] });
  await dbPut('books', book);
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
  state.prefs.filter = 'all';
  state.prefs.tag = '';
  savePrefs();
  state.view = 'shelf';
  triggerRender();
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
    <label class="f">书名（留空则自动取第一行）<input id="pT" placeholder="例如：某本小说或长文"></label>
    <label class="f">格式<select id="pFmt"><option value="txt">纯文本（按「第X章」自动分章）</option><option value="md">Markdown（支持标题分章与样式）</option></select></label>
    <label class="f">正文<textarea id="pB" style="min-height:220px" placeholder="把文章或整本书的文字粘贴到这里…"></textarea></label>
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
    if (!title) title = (text.split('\n').find(l => l.trim()) || '').replace(/^#+\s*/, '').trim().slice(0, 30) || '粘贴文本';
    try {
      const parsed = parseTxt(text, isMd);
      const book = {
        id: uid(),
        title,
        author: '',
        status: 'reading',
        rating: 0,
        tags: '',
        notes: '',
        start: today(),
        finish: '',
        cover: '',
        created: Date.now(),
        updated: Date.now(),
        hasFile: true,
        fileType: isMd ? 'md' : 'txt',
        chapterCount: parsed.chapters.length,
        pos: { ch: 0, r: 0 },
        progress: 0,
        readSec: 0,
      };
      await dbPut('content', { id: book.id, chapters: parsed.chapters, vols: parsed.vols });
      await dbPut('books', book);
      await loadAll();
      $('#dlg').close();
      state.prefs.filter = 'all';
      savePrefs();
      triggerRender();
      toast(`已导入《${book.title}》，${parsed.chapters.length} 章`);
    } catch (err) {
      await uiAlert('导入失败：' + (err.message || err), '导入失败');
    }
  };
  $('#dlg').showModal();
}

export async function handleCoverUpload(file) {
  if (!file || !coverDlg || !$('#eCovBox')) return;
  try {
    const url = await imageToCover(file);
    coverDlg.d.cover = url;
    coverDlg.refresh();
    toast('封面已更新，点击「保存」生效');
  } catch (err) {
    await uiAlert('这张图片无法使用：' + (err.message || err), '封面处理失败');
  }
}

export function initShelfResize() {
  let raf = 0;
  window.addEventListener('resize', () => {
    if (state.view !== 'shelf' || state.prefs.view === 'list') return;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (state.view === 'shelf' && state.prefs.view !== 'list' && calcShelfCols() !== lastCols) {
        renderList();
      }
    });
  });
}
