import { dbDel, dbPut } from './db.js';
import { imageToCover } from './parser.js';
import {
  $, $$, STATUS, coverStyle, esc, loadAll, navigate, renderBookCoverInner,
  safeImageUrl, state, toast, triggerRender, uiAlert, uiConfirm, uid,
} from './state.js';

export const LIST_TEMPLATES = [
  { name: '古典文学', desc: '诗词、古文、古典小说与传世典籍', accent: 'forest' },
  { name: '现代文学', desc: '现当代散文、小说与文学作品', accent: 'sage' },
  { name: '计算机科学', desc: '编程、算法、系统架构与机器学习', accent: 'slate' },
  { name: '创作素材', desc: '词句优美、意象丰沛、值得反复重读的作品', accent: 'ochre' },
  { name: '年度阅读计划', desc: '今年计划重点读完的案头书单', accent: 'terracotta' },
  { name: '私人珍藏', desc: '百读不厌、最珍爱的私人典藏', accent: 'plum' },
];

export const LIST_ACCENTS = [
  { id: 'forest', label: '松林', bg: 'linear-gradient(135deg,#2D4A38,#4E7358)' },
  { id: 'sage', label: '青苔', bg: 'linear-gradient(135deg,#4E6E58,#85A88C)' },
  { id: 'ochre', label: '秋檀', bg: 'linear-gradient(135deg,#8B6239,#C19660)' },
  { id: 'slate', label: '墨青', bg: 'linear-gradient(135deg,#2F4554,#557485)' },
  { id: 'terracotta', label: '暖陶', bg: 'linear-gradient(135deg,#8E4936,#C27257)' },
  { id: 'plum', label: '绛紫', bg: 'linear-gradient(135deg,#5E3A4D,#8B5D74)' },
];

export function listAccentBg(accent) {
  return (LIST_ACCENTS.find(a => a.id === accent) || LIST_ACCENTS[0]).bg;
}

export function listsContainingBook(bookId) {
  return state.lists.filter(l => Array.isArray(l.bookIds) && l.bookIds.includes(bookId));
}

export function openListEditor(existing = null, onSaved = null) {
  const isNew = !existing;
  const d = existing
    ? { ...existing, bookIds: [...(existing.bookIds || [])] }
    : { id: uid(), name: '', desc: '', accent: 'forest', cover: '', bookIds: [], created: Date.now() };

  $('#dlgBody').innerHTML = `
    <h3>${isNew ? '新建自定义书单' : '编辑书单'}</h3>
    ${
      isNew
        ? `<div class="f">快捷模板（点击填入）
            <div class="chips" style="margin:6px 0 2px">${LIST_TEMPLATES.map(
              (t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t.name)}</button>`
            ).join('')}</div>
          </div>`
        : ''
    }
    <div class="covrow">
      <div class="covbox" id="lCovBox" style="background:${listAccentBg(d.accent)};color:#F5F0E6">
        ${safeImageUrl(d.cover) ? `<img src="${esc(safeImageUrl(d.cover))}" alt="">` : esc((d.name || '书单').slice(0, 4))}
      </div>
      <div class="acts">
        <button type="button" class="btn sm" id="lCovPick">${d.cover ? '换封面' : '上传封面'}</button>
        <button type="button" class="btn danger sm" id="lCovDel" ${d.cover ? '' : 'hidden'}>移除</button>
      </div>
    </div>
    <label class="f">书单名称<input id="lName" value="${esc(d.name)}" placeholder="例如：古典文学、创作素材"></label>
    <label class="f">简介与用途<textarea id="lDesc" style="min-height:68px" placeholder="记录这份书单的主题与阅读意图…">${esc(
      d.desc
    )}</textarea></label>
    <div class="f">主题色<div class="note-colors" id="lAccents">${LIST_ACCENTS.map(
      a =>
        `<button type="button" data-ac="${a.id}" class="${a.id === d.accent ? 'on' : ''}" style="background:${a.bg}" title="${a.label}"></button>`
    ).join('')}</div></div>
    <div class="acts">
      ${!isNew ? '<button type="button" class="btn danger" id="lDel">删除书单</button>' : ''}
      <button type="button" class="btn" id="lCancel">取消</button>
      <button type="button" class="btn primary" id="lSave">保存</button>
    </div>`;

  const refreshBox = () => {
    const box = $('#lCovBox');
    if (!box) return;
    const safeCov = safeImageUrl(d.cover);
    box.style.background = listAccentBg(d.accent);
    box.innerHTML = safeCov ? `<img src="${esc(safeCov)}" alt="">` : esc((d.name || '书单').slice(0, 4));
    $('#lCovDel').hidden = !safeCov;
    $('#lCovPick').textContent = safeCov ? '换封面' : '上传封面';
  };

  $$('#dlgBody [data-tpl]').forEach(btn => {
    btn.onclick = () => {
      const tpl = LIST_TEMPLATES[+btn.dataset.tpl];
      if (!tpl) return;
      d.name = tpl.name;
      d.desc = tpl.desc;
      d.accent = tpl.accent;
      $('#lName').value = tpl.name;
      $('#lDesc').value = tpl.desc;
      $$('#lAccents button').forEach(x => x.classList.toggle('on', x.dataset.ac === d.accent));
      refreshBox();
    };
  });

  $$('#lAccents button').forEach(btn => {
    btn.onclick = () => {
      d.accent = btn.dataset.ac;
      $$('#lAccents button').forEach(x => x.classList.toggle('on', x.dataset.ac === d.accent));
      refreshBox();
    };
  });

  $('#lName').oninput = () => {
    d.name = $('#lName').value.trim();
    if (!d.cover) refreshBox();
  };

  $('#lCovPick').onclick = () => {
    const tmp = document.createElement('input');
    tmp.type = 'file';
    tmp.accept = 'image/*';
    tmp.onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        d.cover = await imageToCover(f, 360, 240, 0.78);
        refreshBox();
      } catch (err) {
        await uiAlert('图片无法读取：' + (err.message || err), '封面失败');
      }
    };
    tmp.click();
  };

  $('#lCovDel').onclick = () => {
    d.cover = '';
    refreshBox();
  };

  $('#lCancel').onclick = () => $('#dlg').close();

  $('#lSave').onclick = async () => {
    d.name = $('#lName').value.trim();
    d.desc = $('#lDesc').value.trim();
    if (!d.name) {
      toast('请填写书单名称');
      return;
    }
    d.updated = Date.now();
    await dbPut('lists', d);
    await loadAll();
    $('#dlg').close();
    if (onSaved) onSaved(d);
    else triggerRender();
    toast(isNew ? `已创建书单「${d.name}」` : '书单已更新');
  };

  if ($('#lDel')) {
    $('#lDel').onclick = async () => {
      const ok = await uiConfirm(`确定删除书单「${d.name}」吗？书单里的书籍文件不会被删除。`, {
        title: '删除书单',
        confirmText: '删除书单',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await dbDel('lists', d.id);
      await loadAll();
      $('#dlg').close();
      if (state.view === 'list' && state.activeListId === d.id) {
        navigate('shelf', { shelfTab: 'lists' });
      } else {
        triggerRender();
      }
      toast('已删除书单');
    };
  }

  $('#dlg').showModal();
}

export function openBookMembershipModal(book) {
  if (!book) return;
  const renderModal = () => {
    $('#dlgBody').innerHTML = `
      <h3>将《${esc(book.title)}》加入书单</h3>
      <div class="muted" style="margin-bottom:12px">同一本书可以同时属于多个书单，不会重复占用空间。</div>
      <div class="chk-list">
        ${
          state.lists.length
            ? state.lists
                .map(l => {
                  const checked = (l.bookIds || []).includes(book.id);
                  return `<label class="chk-row">
                    <input type="checkbox" data-lid="${l.id}" ${checked ? 'checked' : ''}>
                    <span class="chk-dot" style="background:${listAccentBg(l.accent)}"></span>
                    <span class="chk-main"><b>${esc(l.name)}</b><small>${(l.bookIds || []).length} 本书</small></span>
                  </label>`;
                })
                .join('')
            : '<div class="muted" style="padding:18px 0;text-align:center">还没有自定义书单，点下方新建一个吧。</div>'
        }
      </div>
      <div class="acts" style="justify-content:space-between">
        <button type="button" class="btn sm" id="bmNew">＋ 新建书单</button>
        <button type="button" class="btn primary" id="bmDone">完成</button>
      </div>`;

    $$('#dlgBody [data-lid]').forEach(cb => {
      cb.onchange = async () => {
        const list = state.lists.find(l => l.id === cb.dataset.lid);
        if (!list) return;
        const set = new Set(list.bookIds || []);
        if (cb.checked) set.add(book.id);
        else set.delete(book.id);
        list.bookIds = Array.from(set);
        list.updated = Date.now();
        await dbPut('lists', list);
        await loadAll();
        triggerRender();
      };
    });

    $('#bmNew').onclick = () => {
      openListEditor(null, () => {
        openBookMembershipModal(book);
      });
    };
    $('#bmDone').onclick = () => {
      $('#dlg').close();
      triggerRender();
    };
  };

  renderModal();
  $('#dlg').showModal();
}

export function openListBooksModal(list) {
  if (!list) return;
  const selected = new Set(list.bookIds || []);
  $('#dlgBody').innerHTML = `
    <h3>管理「${esc(list.name)}」中的书籍</h3>
    <div class="chk-list" style="max-height:48vh">
      ${
        state.books.length
          ? state.books
              .map(
                b => `<label class="chk-row">
                  <input type="checkbox" data-bid="${b.id}" ${selected.has(b.id) ? 'checked' : ''}>
                  <span class="chk-main"><b>${esc(b.title)}</b><small>${esc(b.author || STATUS[b.status])}</small></span>
                </label>`
              )
              .join('')
          : '<div class="muted" style="padding:18px 0;text-align:center">书架上还没有书，先导入几本吧。</div>'
      }
    </div>
    <div class="acts">
      <button type="button" class="btn" id="lbCancel">取消</button>
      <button type="button" class="btn primary" id="lbSave">保存</button>
    </div>`;

  $('#lbCancel').onclick = () => $('#dlg').close();
  $('#lbSave').onclick = async () => {
    const ids = [];
    $$('#dlgBody [data-bid]').forEach(cb => {
      if (cb.checked) ids.push(cb.dataset.bid);
    });
    list.bookIds = ids;
    list.updated = Date.now();
    await dbPut('lists', list);
    await loadAll();
    $('#dlg').close();
    triggerRender();
    toast(`已更新书单（共 ${ids.length} 本书）`);
  };
  $('#dlg').showModal();
}

export function renderListCardsGrid(lists, containerSelector) {
  const host = $(containerSelector);
  if (!host) return;
  if (!lists.length) {
    host.innerHTML = `<div class="card empty-card">
      <b style="font-size:15px">还没有自定义书单</b>
      <div class="muted" style="margin-top:6px">把古典文学、现代文学、计算机科学或创作素材整理成专属书单。</div>
      <div class="empty-acts"><button class="btn primary" id="emptyNewList">＋ 创建第一个书单</button></div>
    </div>`;
    if ($('#emptyNewList')) $('#emptyNewList').onclick = () => openListEditor(null);
    return;
  }

  const bookMap = new Map(state.books.map(b => [b.id, b]));
  host.innerHTML = `<div class="list-grid">${lists
    .map(l => {
      const bks = (l.bookIds || []).map(id => bookMap.get(id)).filter(Boolean);
      const cov = safeImageUrl(l.cover);
      return `<article class="list-card" data-openlist="${esc(l.id)}" tabindex="0" role="button">
        <div class="list-banner" style="background:${listAccentBg(l.accent)}">
          ${cov ? `<img src="${esc(cov)}" alt="">` : ''}
          <span class="list-cnt">${bks.length} 本</span>
        </div>
        <div class="list-body">
          <div class="list-name">${esc(l.name)}</div>
          <div class="list-desc">${esc(l.desc || '暂无简介')}</div>
          <div class="list-thumbs">${
            bks.length
              ? bks
                  .slice(0, 4)
                  .map(b => `<span class="mini-tag">${esc(b.title.slice(0, 10))}</span>`)
                  .join('')
              : '<span class="muted" style="font-size:11px">点击添加书籍</span>'
          }</div>
        </div>
      </article>`;
    })
    .join('')}</div>`;

  host.querySelectorAll('[data-openlist]').forEach(el => {
    const go = () => navigate('list', { listId: el.dataset.openlist });
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
}

export function renderListDetail() {
  const list = state.lists.find(l => l.id === state.activeListId);
  if (!list) {
    navigate('shelf', { shelfTab: 'lists' });
    return;
  }
  const bookMap = new Map(state.books.map(b => [b.id, b]));
  const books = (list.bookIds || []).map(id => bookMap.get(id)).filter(Boolean);

  $('#main').innerHTML = `
    <div class="sub-topbar">
      <button class="btn-ghost" id="ldBack">‹ 返回书架</button>
      <div style="display:flex;gap:8px">
        <button class="btn sm" id="ldManage">＋ 添加 / 移除书籍</button>
        <button class="btn sm" id="ldEdit">编辑书单</button>
      </div>
    </div>

    <section class="list-hero card">
      <div class="list-hero-cov" style="background:${listAccentBg(list.accent)}">
        ${safeImageUrl(list.cover) ? `<img src="${esc(safeImageUrl(list.cover))}" alt="">` : `<span>${esc(list.name.slice(0, 2))}</span>`}
      </div>
      <div class="list-hero-info">
        <h1>${esc(list.name)}</h1>
        <p>${esc(list.desc || '暂无书单简介，点击右上角「编辑书单」补充你的整理思路。')}</p>
        <div class="muted">共收录 ${books.length} 本书 · 最近更新 ${new Date(
          list.updated || list.created
        ).toLocaleDateString('zh-CN')}</div>
      </div>
    </section>

    <section class="card" style="margin-top:16px">
      <div class="sec-head"><h3>书单藏书</h3><span>${books.length} 本</span></div>
      ${
        books.length
          ? `<div class="book-mini-grid">${books
              .map(
                b => `<div class="bm-card" data-openbook="${b.id}" tabindex="0" role="button">
                  <div class="bm-cov" style="${coverStyle(b)}">${renderBookCoverInner(b, true)}</div>
                  <div class="bm-info">
                    <div class="bm-title">${esc(b.title)}</div>
                    <div class="bm-sub">${esc(b.author || '未知作者')} · ${STATUS[b.status]}</div>
                    <div class="bm-bar"><i style="width:${Math.round((b.progress || 0) * 100)}%"></i></div>
                  </div>
                </div>`
              )
              .join('')}</div>`
          : `<div class="empty" style="padding:32px 10px">这份书单还没有收录书籍<br><button class="btn primary sm" id="ldAddEmpty" style="margin-top:12px">从书架挑几本书放进来</button></div>`
      }
    </section>`;

  $('#ldBack').onclick = () => navigate('shelf', { shelfTab: 'lists' });
  $('#ldManage').onclick = () => openListBooksModal(list);
  $('#ldEdit').onclick = () => openListEditor(list);
  if ($('#ldAddEmpty')) $('#ldAddEmpty').onclick = () => openListBooksModal(list);

  $$('[data-openbook]').forEach(el => {
    const go = () => navigate('book', { bookId: el.dataset.openbook });
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
}
