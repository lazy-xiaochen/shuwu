import { dbDel, dbPut } from './db.js';
import { getReadingMemories, markMemoryReviewed } from './memories.js';
import { openReader } from './reader.js';
import {
  $, $$, HL_COLORS, bumpMark, downloadText, esc, loadAll, mdForNotesBundle,
  navigate, relativeDate, state, tagsOf, toast, triggerRender, uiConfirm, uid,
} from './state.js';

const nFilter = {
  tab: 'all', // 'all' | 'thoughts' | 'standalone'
  q: '',
  bookId: '',
  author: '',
  color: '',
  tag: '',
  range: 'all', // 'all' | '7d' | '30d' | 'year'
};

export function openStandaloneNoteModal(existing = null) {
  const isNew = !existing;
  const d = existing
    ? { ...existing }
    : { id: uid(), title: '', body: '', tags: '', bookId: '', created: Date.now() };

  $('#dlgBody').innerHTML = `
    <h3>${isNew ? '新建独立笔记 / 创作随笔' : '编辑独立笔记'}</h3>
    <label class="f">标题<input id="snTitle" value="${esc(d.title)}" placeholder="例如：关于月光与流动的意象记录"></label>
    <div class="two">
      <label class="f">标签<input id="snTags" value="${esc(d.tags)}" placeholder="如：灵感, 写作, 意象"></label>
      <label class="f">关联书籍（可选）<select id="snBook">
        <option value="">不关联特定书籍</option>
        ${state.books
          .map(b => `<option value="${b.id}" ${d.bookId === b.id ? 'selected' : ''}>《${esc(b.title)}》</option>`)
          .join('')}
      </select></label>
    </div>
    <label class="f">正文<textarea id="snBody" style="min-height:170px" placeholder="写下阅读联想、词句摘编或创作素材…">${esc(
      d.body
    )}</textarea></label>
    <div class="acts">
      ${!isNew ? '<button type="button" class="btn danger" id="snDel">删除</button>' : ''}
      <button type="button" class="btn" id="snCancel">取消</button>
      <button type="button" class="btn primary" id="snSave">保存笔记</button>
    </div>`;

  $('#snCancel').onclick = () => $('#dlg').close();
  $('#snSave').onclick = async () => {
    const body = $('#snBody').value.trim();
    const title = $('#snTitle').value.trim();
    if (!title && !body) {
      toast('请先写一点内容');
      return;
    }
    d.title = title || body.slice(0, 24);
    d.body = body;
    d.tags = $('#snTags').value.trim();
    d.bookId = $('#snBook').value;
    d.updated = Date.now();
    await dbPut('notes', d);
    await loadAll();
    $('#dlg').close();
    triggerRender();
    toast(isNew ? '已新建独立笔记' : '笔记已更新');
  };

  if ($('#snDel')) {
    $('#snDel').onclick = async () => {
      const ok = await uiConfirm(`确定删除独立笔记「${d.title}」吗？`, {
        title: '删除笔记',
        confirmText: '删除',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await dbDel('notes', d.id);
      await loadAll();
      $('#dlg').close();
      triggerRender();
      toast('已删除笔记');
    };
  }

  $('#dlg').showModal();
}

function collectUnifiedItems() {
  const bookMap = new Map(state.books.map(b => [b.id, b]));
  const items = [];

  for (const m of state.marks) {
    if (m.type !== 'ex') continue;
    const bk = bookMap.get(m.bookId);
    items.push({
      kind: 'mark',
      id: m.id,
      raw: m,
      bookId: m.bookId,
      bookTitle: bk?.title || '未知书籍',
      author: bk?.author || '',
      hasFile: !!bk?.hasFile,
      ch: m.ch || 0,
      chTitle: m.chTitle || '',
      color: m.color || 'amber',
      text: m.text || '',
      note: m.note || '',
      tags: bk ? tagsOf(bk.tags) : [],
      created: m.created || 0,
    });
  }

  for (const n of state.notes) {
    const bk = n.bookId ? bookMap.get(n.bookId) : null;
    items.push({
      kind: 'note',
      id: n.id,
      raw: n,
      bookId: n.bookId || '',
      bookTitle: bk?.title || '',
      author: bk?.author || '',
      hasFile: !!bk?.hasFile,
      title: n.title || '无题随笔',
      body: n.body || '',
      tags: tagsOf(n.tags),
      created: n.updated || n.created || 0,
    });
  }

  return items.sort((a, b) => b.created - a.created);
}

function withinRange(ts, range) {
  if (range === 'all') return true;
  const now = Date.now();
  if (range === '7d') return now - ts <= 7 * 86400000;
  if (range === '30d') return now - ts <= 30 * 86400000;
  if (range === 'year') return new Date(ts).getFullYear() === new Date().getFullYear();
  return true;
}

let currentFiltered = [];

function getFilteredItems(allItems) {
  return allItems.filter(it => {
    if (nFilter.tab === 'thoughts' && !(it.kind === 'mark' && it.note)) return false;
    if (nFilter.tab === 'standalone' && it.kind !== 'note') return false;
    if (nFilter.bookId && it.bookId !== nFilter.bookId) return false;
    if (nFilter.author && it.author !== nFilter.author) return false;
    if (nFilter.color && (it.kind !== 'mark' || it.color !== nFilter.color)) return false;
    if (nFilter.tag && !it.tags.includes(nFilter.tag)) return false;
    if (!withinRange(it.created, nFilter.range)) return false;
    if (nFilter.q.trim()) {
      const kw = nFilter.q.trim().toLowerCase();
      const hay = [it.text, it.note, it.title, it.body, it.bookTitle, it.author, it.chTitle, it.tags.join(' ')]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function renderNotesStream(allItems) {
  const stream = $('#ncStream');
  if (!stream) return;
  const items = allItems || collectUnifiedItems();
  const filtered = getFilteredItems(items);
  currentFiltered = filtered;

  // Sync tab/tag active states & toolbar buttons without touching #ncSearch DOM
  $$('[data-ntab]').forEach(b => b.classList.toggle('on', b.dataset.ntab === nFilter.tab));
  $$('[data-ntag]').forEach(b => b.classList.toggle('on', b.dataset.ntag === nFilter.tag));

  const expBtn = $('#ncExport');
  if (expBtn) expBtn.disabled = !filtered.length;

  const resetBtn = $('#nfReset');
  if (resetBtn) {
    const hasFilter = !!(
      nFilter.bookId || nFilter.author || nFilter.color || nFilter.tag || nFilter.range !== 'all' || nFilter.q
    );
    resetBtn.hidden = !hasFilter;
  }

  const memHost = $('#ncMemHost');
  if (memHost) {
    memHost.hidden = !!(nFilter.q || nFilter.tab !== 'all');
  }

  stream.innerHTML = filtered.length
    ? filtered
        .map(it => {
          if (it.kind === 'note') {
            return `<article class="card nc-card nc-standalone" data-note-card="${esc(it.id)}">
              <div class="nc-card-head">
                <span class="nc-kind-dot note"></span>
                <b>${esc(it.title)}</b>
              </div>
              <div class="nc-body">${esc(it.body).replace(/\n/g, '<br>')}</div>
              <div class="nc-card-foot">
                <span>${
                  it.bookTitle ? `<button class="link-btn" data-ncbook="${esc(it.bookId)}">《${esc(it.bookTitle)}》</button> · ` : ''
                }${relativeDate(it.created)}${it.tags.length ? ' · ' + it.tags.map(t => '#' + esc(t)).join(' ') : ''}</span>
                <span>
                  <button class="link-btn" data-editnote="${esc(it.id)}">编辑</button>
                  <button class="link-btn danger-txt" data-delnote="${esc(it.id)}">删除</button>
                </span>
              </div>
            </article>`;
          }
          return `<article class="card nc-card">
            <div class="nc-quote hl-bg-${esc(it.color)}">${esc(it.text)}</div>
            ${it.note ? `<div class="nc-thought">${esc(it.note)}</div>` : ''}
            <div class="nc-card-foot">
              <span>
                <button class="link-btn" data-ncbook="${esc(it.bookId)}">《${esc(it.bookTitle)}》</button>
                ${it.chTitle ? ` · ${esc(it.chTitle)}` : ''}
                · ${relativeDate(it.created)}
              </span>
              <span>
                ${
                  it.hasFile
                    ? `<button class="link-btn" data-ncjump="${esc(it.id)}" data-ncb="${esc(it.bookId)}" data-ncc="${it.ch}">跳转原文</button>`
                    : ''
                }
                <button class="link-btn danger-txt" data-delmark="${esc(it.id)}" data-delmb="${esc(it.bookId)}">删除</button>
              </span>
            </div>
          </article>`;
        })
        .join('')
    : `<div class="card empty-card">
        <b style="font-size:15px">没有找到匹配的摘录或笔记</b>
        <div class="muted" style="margin-top:6px">在阅读时划选句子高亮，或点击右上角「新建笔记」沉淀你的灵感素材。</div>
      </div>`;

  stream.querySelectorAll('[data-ncbook]').forEach(b => {
    b.onclick = () => navigate('book', { bookId: b.dataset.ncbook });
  });
  stream.querySelectorAll('[data-ncjump]').forEach(b => {
    b.onclick = () => openReader(b.dataset.ncb, { ch: +b.dataset.ncc || 0, markId: b.dataset.ncjump });
  });
  stream.querySelectorAll('[data-editnote]').forEach(b => {
    b.onclick = () => {
      const n = state.notes.find(x => x.id === b.dataset.editnote);
      if (n) openStandaloneNoteModal(n);
    };
  });
  stream.querySelectorAll('[data-delnote]').forEach(b => {
    b.onclick = async () => {
      const ok = await uiConfirm('确定删除这篇独立笔记吗？', {
        title: '删除笔记',
        confirmText: '删除',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await dbDel('notes', b.dataset.delnote);
      await loadAll();
      renderNotesCenter();
      toast('已删除笔记');
    };
  });
  stream.querySelectorAll('[data-delmark]').forEach(b => {
    b.onclick = async () => {
      await dbDel('marks', b.dataset.delmark);
      bumpMark(b.dataset.delmb, -1);
      await loadAll();
      renderNotesCenter();
      toast('已删除摘录');
    };
  });
}

export function renderNotesCenter() {
  const focusNoteId = state.focusNoteId;
  if (focusNoteId) {
    state.focusNoteId = null;
    Object.assign(nFilter, {
      tab: 'standalone',
      q: '',
      bookId: '',
      author: '',
      color: '',
      tag: '',
      range: 'all',
    });
  }

  const allItems = collectUnifiedItems();

  // Tag counts across all notes + marked books
  const tagMap = new Map();
  for (const it of allItems) {
    for (const t of it.tags) tagMap.set(t, (tagMap.get(t) || 0) + 1);
  }
  const topTags = Array.from(tagMap.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  const authors = Array.from(new Set(state.books.map(b => (b.author || '').trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'zh')
  );

  const memory = getReadingMemories(1)[0] || null;
  const markCnt = allItems.filter(x => x.kind === 'mark').length;
  const thoughtCnt = allItems.filter(x => x.kind === 'mark' && x.note).length;
  const noteCnt = allItems.filter(x => x.kind === 'note').length;

  $('#main').innerHTML = `
    <div class="shelf-head">
      <div class="tab-bar" role="tablist">
        <button class="tab-btn ${nFilter.tab === 'all' ? 'on' : ''}" data-ntab="all">全部摘录 (${markCnt + noteCnt})</button>
        <button class="tab-btn ${nFilter.tab === 'thoughts' ? 'on' : ''}" data-ntab="thoughts">我的想法 (${thoughtCnt})</button>
        <button class="tab-btn ${nFilter.tab === 'standalone' ? 'on' : ''}" data-ntab="standalone">独立笔记 (${noteCnt})</button>
      </div>
      <div class="shelf-head-acts">
        <input class="search sm-search" id="ncSearch" type="search" placeholder="搜索摘录、想法、随笔…" value="${esc(nFilter.q)}">
        <button class="btn" id="ncExport">导出 MD</button>
        <button class="btn primary" id="ncNewNote">＋ 新建笔记</button>
      </div>
    </div>

    <div class="nc-filters">
      <select class="sel" id="nfBook">
        <option value="">全部书籍</option>
        ${state.books.map(b => `<option value="${esc(b.id)}" ${nFilter.bookId === b.id ? 'selected' : ''}>《${esc(b.title)}》</option>`).join('')}
      </select>
      <select class="sel" id="nfAuthor">
        <option value="">全部作者</option>
        ${authors.map(a => `<option value="${esc(a)}" ${nFilter.author === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
      </select>
      <select class="sel" id="nfColor">
        <option value="">全部颜色</option>
        ${HL_COLORS.map(c => `<option value="${c.id}" ${nFilter.color === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
      </select>
      <select class="sel" id="nfRange">
        <option value="all" ${nFilter.range === 'all' ? 'selected' : ''}>全部时间</option>
        <option value="7d" ${nFilter.range === '7d' ? 'selected' : ''}>近 7 天</option>
        <option value="30d" ${nFilter.range === '30d' ? 'selected' : ''}>近 30 天</option>
        <option value="year" ${nFilter.range === 'year' ? 'selected' : ''}>今年</option>
      </select>
      <button class="btn sm" id="nfReset" hidden>重置筛选</button>
    </div>

    ${
      memory
        ? `<div class="nc-mem-banner" id="ncMemHost">
            <span class="mem-badge">${esc(memory.badge)}</span>
            <span class="nc-mem-text">${esc(memory.headline)}${memory.quote ? '：' + esc(memory.quote.slice(0, 48)) + (memory.quote.length > 48 ? '…' : '') : ''}</span>
            ${
              memory.mark && memory.book?.hasFile
                ? `<button class="link-btn" id="ncMemJump">重温原文 →</button>`
                : memory.book
                  ? `<button class="link-btn" id="ncMemBook">查看本书 →</button>`
                  : ''
            }
          </div>`
        : ''
    }

    <div class="nc-layout">
      <aside class="card nc-tags-panel">
        <div class="sec-head" style="margin-bottom:8px">
          <h3>我的标签 (${topTags.length})</h3>
        </div>
        <div class="nc-tag-list">
          <button class="nc-tag-item ${!nFilter.tag ? 'on' : ''}" data-ntag="">
            <span># 全部内容</span><small>${allItems.length}</small>
          </button>
          ${topTags
            .slice(0, 24)
            .map(
              ([t, c]) => `<button class="nc-tag-item ${nFilter.tag === t ? 'on' : ''}" data-ntag="${esc(t)}">
                <span># ${esc(t)}</span><small>${c}</small>
              </button>`
            )
            .join('')}
        </div>
      </aside>

      <section class="nc-stream" id="ncStream"></section>
    </div>`;

  // Bind controls once; filter changes only re-render #ncStream so #ncSearch never loses focus
  $$('[data-ntab]').forEach(b => {
    b.onclick = () => {
      nFilter.tab = b.dataset.ntab;
      renderNotesStream(allItems);
    };
  });
  $('#ncSearch').oninput = e => {
    nFilter.q = e.target.value;
    renderNotesStream(allItems);
  };
  $('#nfBook').onchange = e => {
    nFilter.bookId = e.target.value;
    renderNotesStream(allItems);
  };
  $('#nfAuthor').onchange = e => {
    nFilter.author = e.target.value;
    renderNotesStream(allItems);
  };
  $('#nfColor').onchange = e => {
    nFilter.color = e.target.value;
    renderNotesStream(allItems);
  };
  $('#nfRange').onchange = e => {
    nFilter.range = e.target.value;
    renderNotesStream(allItems);
  };
  $('#nfReset').onclick = () => {
    Object.assign(nFilter, { q: '', bookId: '', author: '', color: '', tag: '', range: 'all' });
    $('#ncSearch').value = '';
    $('#nfBook').value = '';
    $('#nfAuthor').value = '';
    $('#nfColor').value = '';
    $('#nfRange').value = 'all';
    renderNotesStream(allItems);
  };
  $$('[data-ntag]').forEach(b => {
    b.onclick = () => {
      nFilter.tag = b.dataset.ntag;
      renderNotesStream(allItems);
    };
  });
  $('#ncNewNote').onclick = () => openStandaloneNoteModal(null);
  $('#ncExport').onclick = () => {
    if (!currentFiltered.length) return;
    downloadText(`书屋笔记合集-${new Date().toISOString().slice(0, 10)}.md`, mdForNotesBundle(currentFiltered));
    toast(`已导出 ${currentFiltered.length} 条记录为 Markdown`);
  };

  if ($('#ncMemJump') && memory?.mark && memory?.book) {
    $('#ncMemJump').onclick = async () => {
      await markMemoryReviewed(memory.mark);
      openReader(memory.book.id, { ch: memory.mark.ch || 0, markId: memory.mark.id });
    };
  }
  if ($('#ncMemBook') && memory?.book) {
    $('#ncMemBook').onclick = () => navigate('book', { bookId: memory.book.id });
  }

  renderNotesStream(allItems);

  if (focusNoteId) {
    const card = $(`[data-note-card="${CSS.escape(focusNoteId)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.remove('hl-pulse');
      void card.offsetWidth;
      card.classList.add('hl-pulse');
    }
  }
}
