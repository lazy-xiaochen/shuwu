import { dbDel, dbDeleteBookAtomic, dbGet, dbMarksByBook, dbPut } from './db.js';
import { listsContainingBook, openBookMembershipModal } from './lists.js';
import { imageToCover } from './parser.js';
import { openReader } from './reader.js';
import { invalidateSearchIndex } from './search.js';
import {
  $, $$, STATUS, bumpMark, coverStyle, downloadText, esc, formatChars,
  formatDuration, loadAll, mdForBook, navigate, plainLen, relativeDate,
  renderBookCoverInner, state, tagsOf, today, toast, triggerRender,
  uiAlert, uiConfirm, uid,
} from './state.js';

let attachTarget = null;
let coverDlg = null;
let activeBookTab = 'marks'; // 'toc' | 'marks' | 'review' | 'timeline'

export function getAttachTarget() {
  return attachTarget;
}
export function clearAttachTarget() {
  attachTarget = null;
}

export async function handleCoverUpload(file) {
  if (!file || !coverDlg || !$('#eCovBox')) return;
  try {
    const url = await imageToCover(file);
    coverDlg.d.cover = url;
    coverDlg.refresh();
    toast('封面已更新，保存后生效');
  } catch (err) {
    await uiAlert('这张图片无法使用：' + (err.message || err), '封面处理失败');
  }
}

/* ---------- Book Metadata Editor Modal ---------- */

export function openBookEditModal(b = null) {
  const isNew = !b;
  const d = b
    ? { ...b }
    : {
        id: uid(),
        title: '',
        author: '',
        intro: '',
        status: 'want',
        rating: 0,
        tags: '',
        notes: '',
        start: '',
        finish: '',
        cover: '',
        created: Date.now(),
        readSec: 0,
        readCount: 0,
      };

  $('#dlgBody').innerHTML = `
    <h3>${isNew ? '记一本书' : '编辑书籍信息'}</h3>
    <div class="covrow">
      <div class="covbox" id="eCovBox" style="${coverStyle(d)}">${renderBookCoverInner(d, true)}</div>
      <div class="acts">
        <button type="button" class="btn sm" id="eCovPick">${d.cover ? '换封面' : '上传封面'}</button>
        <button type="button" class="btn danger sm" id="eCovDel" ${d.cover ? '' : 'hidden'}>移除</button>
      </div>
    </div>
    <label class="f">书名<input id="eTitle" value="${esc(d.title)}" placeholder="输入书名"></label>
    <label class="f">作者<input id="eAuthor" value="${esc(d.author)}" placeholder="输入作者"></label>
    <label class="f">简介<textarea id="eIntro" style="min-height:60px" placeholder="一句话或一小段记录这本书的内容…">${esc(
      d.intro || ''
    )}</textarea></label>
    <div class="two">
      <label class="f">阅读状态<select id="eStatus">${Object.entries(STATUS)
        .map(([k, l]) => `<option value="${k}" ${d.status === k ? 'selected' : ''}>${l}</option>`)
        .join('')}</select></label>
      <label class="f">标签<input id="eTags" value="${esc(d.tags)}" placeholder="如：文学, 随笔, 经典"></label>
    </div>
    <div class="two">
      <label class="f">开始日期<input type="date" id="eStart" value="${esc(d.start)}"></label>
      <label class="f">读完日期<input type="date" id="eFinish" value="${esc(d.finish)}"></label>
    </div>
    <div class="f">评分<div class="stars" id="eStars">${[1, 2, 3, 4, 5]
      .map(i => `<button type="button" data-s="${i}" class="${i <= (d.rating || 0) ? 'on' : ''}">★</button>`)
      .join('')}</div></div>
    <label class="f">书评 / 读后感<textarea id="eNotes" placeholder="记录阅读后的整体感受与思考…">${esc(
      d.notes || ''
    )}</textarea></label>
    <div class="acts">
      ${!isNew ? '<button type="button" class="btn danger" id="eDel">删除书籍</button>' : ''}
      ${!isNew ? `<button type="button" class="btn" id="eAttach">${d.hasFile ? '替换电子书' : '关联电子书'}</button>` : ''}
      <button type="button" class="btn" id="eCancel">取消</button>
      <button type="button" class="btn primary" id="eSave">保存</button>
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
    box.innerHTML = renderBookCoverInner(d, true);
    $('#eCovDel').hidden = !d.cover;
    $('#eCovPick').textContent = d.cover ? '换封面' : '上传封面';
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
    d.title = $('#eTitle').value.trim();
    if (!d.cover) refreshCover();
  };

  const collect = () =>
    Object.assign(d, {
      title: $('#eTitle').value.trim(),
      author: $('#eAuthor').value.trim(),
      intro: $('#eIntro').value.trim(),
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
    invalidateSearchIndex(d.id);
    await loadAll();
    $('#dlg').close();
    if (isNew) navigate('book', { bookId: d.id });
    else triggerRender();
    toast('已保存');
  };

  $('#eCancel').onclick = () => $('#dlg').close();

  if ($('#eAttach')) {
    $('#eAttach').onclick = () => {
      collect();
      attachTarget = d;
      $('#attachIn').click();
    };
  }

  if ($('#eDel')) {
    $('#eDel').onclick = async () => {
      const ok = await uiConfirm(
        `确定要彻底删除《${d.title}》吗？\n电子书正文、读后感、高亮摘录和书签都会一并删除，无法恢复。`,
        { title: '删除书籍', confirmText: '彻底删除', cancelText: '取消', danger: true }
      );
      if (!ok) return;
      try {
        const removed = await dbDeleteBookAtomic(d.id);
        bumpMark(d.id, -removed);
        invalidateSearchIndex(d.id);
      } catch (e) {
        await uiAlert('删除失败：' + (e.message || e), '操作失败');
        return;
      }
      await loadAll();
      $('#dlg').close();
      if (state.view === 'book' && state.activeBookId === d.id) {
        navigate('shelf');
      } else {
        triggerRender();
      }
      toast('已删除书籍');
    };
  }

  $('#dlg').showModal();
}

/* ---------- Timeline Builder ---------- */

function buildBookTimeline(book, marks) {
  const events = [];

  if (book.created) {
    events.push({
      ts: book.created,
      date: today(new Date(book.created)),
      kind: 'add',
      title: '收录进书屋',
      desc: book.hasFile
        ? `导入 ${String(book.fileType || 'txt').toUpperCase()} 电子书（共 ${book.chapterCount || 0} 章）`
        : '记入私人藏书单',
    });
  }

  if (book.start) {
    const ts = new Date(book.start + 'T09:00:00').getTime();
    events.push({
      ts,
      date: book.start,
      kind: 'start',
      title: '开始翻阅本书',
      desc: '开启这段阅读旅程',
    });
  }

  // Reading session milestones (up to 6 most significant days)
  const bookSessions = (state.sessions || [])
    .filter(s => s?.books && s.books[book.id] > 0)
    .map(s => ({ date: s.date, sec: s.books[book.id] }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);

  for (const s of bookSessions) {
    events.push({
      ts: new Date(s.date + 'T20:00:00').getTime(),
      date: s.date,
      kind: 'session',
      title: `静心阅读 ${formatDuration(s.sec)}`,
      desc: '当日留下阅读足迹',
    });
  }

  // Notable highlight / annotation milestones (up to 8)
  const highlights = marks.filter(m => m.type === 'ex').slice(0, 8);
  for (const m of highlights) {
    events.push({
      ts: m.created || Date.now(),
      date: today(new Date(m.created || Date.now())),
      kind: 'mark',
      title: m.note ? `在「${m.chTitle || '正文'}」写下批注` : `在「${m.chTitle || '正文'}」留下摘录`,
      desc: (m.text || '').slice(0, 64) + ((m.text || '').length > 64 ? '…' : ''),
      markId: m.id,
      ch: m.ch || 0,
    });
  }

  if (book.finish) {
    events.push({
      ts: new Date(book.finish + 'T21:00:00').getTime(),
      date: book.finish,
      kind: 'finish',
      title: '读完本书',
      desc: book.rating ? `给出评分 ${'★'.repeat(book.rating)}` : '圆满合上最后一页',
    });
  }

  return events.sort((a, b) => b.ts - a.ts);
}

/* ---------- Dedicated Book Detail Page ---------- */

let bookRenderSeq = 0;

export async function renderBookDetail() {
  const mySeq = ++bookRenderSeq;
  const book = state.books.find(b => b.id === state.activeBookId);
  if (!book) {
    navigate('shelf');
    return;
  }

  const [marks, content] = await Promise.all([
    dbMarksByBook(book.id).catch(() => []),
    book.hasFile ? dbGet('content', book.id).catch(() => null) : Promise.resolve(null),
  ]);
  // Guard against stale async completion if user navigated away or switched books
  if (mySeq !== bookRenderSeq || state.view !== 'book' || state.activeBookId !== book.id) {
    return;
  }
  marks.sort((a, b) => (b.created || 0) - (a.created || 0));

  const chapters = content?.chapters || [];
  const vols = content?.vols || [];
  let totalWords = book.wordCount || 0;
  if (!totalWords && chapters.length) {
    totalWords = chapters.reduce((s, c) => s + plainLen(c.html), 0);
  }
  const pct = Math.round((book.progress || 0) * 100);
  const readWords = Math.round(totalWords * (book.progress || 0));
  const remMin = totalWords ? Math.max(0, Math.round((totalWords - readWords) / 400)) : 0;
  const bookLists = listsContainingBook(book.id);
  const tags = tagsOf(book.tags);
  const backLabel = state.prevView === 'home' ? '返回首页' : state.prevView === 'list' ? '返回书单' : '返回书架';

  // Ensure default tab is sensible
  if (activeBookTab === 'toc' && !chapters.length) activeBookTab = 'marks';

  $('#main').innerHTML = `
    <div class="sub-topbar">
      <button class="btn-ghost" id="bdBack">‹ ${backLabel}</button>
      <div style="display:flex;gap:8px;align-items:center">
        ${marks.length ? '<button class="btn sm" id="bdExportMd">导出笔记 MD</button>' : ''}
        <button class="btn sm" id="bdEdit">编辑信息</button>
      </div>
    </div>

    <section class="bd-hero card">
      <div class="bd-left">
        <div class="bd-cov" style="${coverStyle(book)}">${renderBookCoverInner(book, false)}</div>
        <div class="bd-meta">
          <div class="bd-title-row">
            <h1>${esc(book.title)}</h1>
            <span class="badge s-${book.status}">${STATUS[book.status]}</span>
          </div>
          <div class="bd-kv">
            ${book.author ? `<span><b>作者</b>${esc(book.author)}</span>` : ''}
            ${book.hasFile ? `<span><b>格式</b>${esc((book.fileType || 'txt').toUpperCase())} · ${book.chapterCount || chapters.length} 章</span>` : '<span><b>类型</b>藏书记录</span>'}
            ${book.start ? `<span><b>始读</b>${esc(book.start)}</span>` : ''}
            ${book.finish ? `<span><b>读完</b>${esc(book.finish)}</span>` : ''}
          </div>
          <div class="bd-stars" id="bdStars" title="点击快速评分">
            ${[1, 2, 3, 4, 5]
              .map(i => `<button data-rate="${i}" class="${i <= (book.rating || 0) ? 'on' : ''}">★</button>`)
              .join('')}
            <span>${book.rating ? book.rating + '.0 分' : '点击评分'}</span>
          </div>
          <div class="bd-tags">
            ${tags.map(t => `<span class="soft-tag">${esc(t)}</span>`).join('')}
            ${bookLists
              .map(
                l =>
                  `<button class="soft-tag list-pill" data-golist="${l.id}">书单 · ${esc(l.name)}</button>`
              )
              .join('')}
            <button class="soft-tag add-pill" id="bdAddList">＋ 书单</button>
          </div>
          ${book.intro ? `<p class="bd-intro">${esc(book.intro)}</p>` : ''}
          <div class="bd-cta">
            ${
              book.hasFile
                ? `<button class="btn primary" id="bdRead">${pct > 0 && pct < 100 ? '继续阅读' : '开始阅读'}</button>`
                : `<button class="btn primary" id="bdAttachNow">关联电子书正文</button>`
            }
            <button class="btn" id="bdListBtn">加入书单</button>
            <button class="btn" id="bdToggleDone">${book.status === 'done' ? '已读完 ✓' : '标记读完'}</button>
          </div>
        </div>
      </div>

      <aside class="bd-prog-card">
        <div class="bd-prog-label">阅读进度</div>
        <div class="bd-prog-big">${pct}%</div>
        <div class="prog-bar lg"><i style="width:${pct}%"></i></div>
        <div class="bd-prog-rows">
          <div><span>累计时长</span><b>${formatDuration(book.readSec || 0)}</b></div>
          <div><span>阅读次数</span><b>${book.readCount || (book.progress > 0 ? 1 : 0)} 次</b></div>
          ${
            totalWords
              ? `<div><span>已读 / 总字数</span><b>${formatChars(readWords)} / ${formatChars(totalWords)}</b></div>
                 <div><span>预计剩余</span><b>${pct >= 100 ? '已读完' : remMin >= 60 ? (remMin / 60).toFixed(1) + ' 小时' : Math.max(1, remMin) + ' 分钟'}</b></div>`
              : ''
          }
          <div><span>摘录批注</span><b>${marks.length} 条</b></div>
        </div>
      </aside>
    </section>

    <section class="card bd-tabs-card">
      <div class="tab-bar" role="tablist">
        ${chapters.length ? `<button class="tab-btn ${activeBookTab === 'toc' ? 'on' : ''}" data-btab="toc">目录 (${chapters.length})</button>` : ''}
        <button class="tab-btn ${activeBookTab === 'marks' ? 'on' : ''}" data-btab="marks">摘录与笔记 (${marks.length})</button>
        <button class="tab-btn ${activeBookTab === 'review' ? 'on' : ''}" data-btab="review">书评与读后感</button>
        <button class="tab-btn ${activeBookTab === 'timeline' ? 'on' : ''}" data-btab="timeline">阅读时间轴</button>
      </div>
      <div id="bdTabBody" class="bd-tab-body"></div>
    </section>`;

  const renderTabBody = () => {
    const box = $('#bdTabBody');
    if (!box) return;
    $$('.bd-tabs-card .tab-btn').forEach(b => b.classList.toggle('on', b.dataset.btab === activeBookTab));

    if (activeBookTab === 'toc') {
      let html = '';
      let lastVol = null;
      const hasVol = vols.length > 0;
      chapters.forEach((c, i) => {
        const v = typeof c.vol === 'number' ? c.vol : -1;
        if (hasVol && v !== lastVol) {
          html += `<div class="bd-vol">${esc(v >= 0 ? vols[v] || '未命名卷' : '卷外')}</div>`;
          lastVol = v;
        }
        const isCur = book.pos && book.pos.ch === i;
        html += `<button class="bd-toc-item ${isCur ? 'cur' : ''}" data-goch="${i}">
          <span>${esc(c.title || `第 ${i + 1} 节`)}</span>
          ${isCur ? '<small>上次读到</small>' : ''}
        </button>`;
      });
      box.innerHTML = `<div class="bd-toc-list">${html}</div>`;
      box.querySelectorAll('[data-goch]').forEach(btn => {
        btn.onclick = () => openReader(book.id, { ch: +btn.dataset.goch, r: 0 });
      });
      return;
    }

    if (activeBookTab === 'marks') {
      if (!marks.length) {
        box.innerHTML = `<div class="empty" style="padding:32px 10px">这本书还没有摘录或书签。<br><span class="muted">在阅读器中划选文字即可留下彩色高亮与批注。</span></div>`;
        return;
      }
      box.innerHTML = `<div class="bd-marks">${marks
        .map(m => {
          const color = m.color || 'amber';
          return `<article class="bd-mark-card">
            ${
              m.type === 'bm'
                ? '<div class="bd-mark-quote">🔖 书签位置</div>'
                : `<div class="bd-mark-quote hl-bg-${esc(color)}">${esc(m.text || '')}</div>`
            }
            ${m.note ? `<div class="bd-mark-note">${esc(m.note)}</div>` : ''}
            <div class="bd-mark-foot">
              <span>${m.type === 'bm' ? '书签' : m.note ? '想法' : '高亮'} · ${esc(m.chTitle || '正文')} · ${relativeDate(
            m.created
          )}</span>
              <span>
                ${book.hasFile ? `<button class="link-btn" data-jump="${m.id}" data-jch="${m.ch || 0}" data-jr="${m.r || 0}" data-jt="${m.type}">跳转原文</button>` : ''}
                <button class="link-btn danger-txt" data-rmmark="${m.id}">删除</button>
              </span>
            </div>
          </article>`;
        })
        .join('')}</div>`;

      box.querySelectorAll('[data-jump]').forEach(btn => {
        btn.onclick = () => {
          const ch = +btn.dataset.jch || 0;
          if (btn.dataset.jt === 'bm') openReader(book.id, { ch, r: +btn.dataset.jr || 0 });
          else openReader(book.id, { ch, markId: btn.dataset.jump });
        };
      });
      box.querySelectorAll('[data-rmmark]').forEach(btn => {
        btn.onclick = async () => {
          await dbDel('marks', btn.dataset.rmmark);
          await loadAll();
          renderBookDetail();
          toast('已删除标记');
        };
      });
      return;
    }

    if (activeBookTab === 'review') {
      box.innerHTML = `
        <div class="bd-review-wrap">
          <textarea class="bd-review-ta" id="bdReviewInput" placeholder="写下你读完这本书后的思考、人物印象或几年后想重温的只言片语…">${esc(
            book.notes || ''
          )}</textarea>
          <div class="acts" style="margin-top:10px">
            <span class="muted" style="margin-right:auto;font-size:11.5px">保存在本地 IndexedDB，导出 Markdown 时会自动附带</span>
            <button class="btn primary sm" id="bdSaveReview">保存读后感</button>
          </div>
        </div>`;
      $('#bdSaveReview').onclick = async () => {
        book.notes = $('#bdReviewInput').value;
        book.updated = Date.now();
        await dbPut('books', book);
        await loadAll();
        toast('读后感已保存');
      };
      return;
    }

    // Timeline tab
    const events = buildBookTimeline(book, marks);
    box.innerHTML = events.length
      ? `<div class="timeline">${events
          .map(
            ev => `<div class="tl-item tl-${ev.kind}">
              <div class="tl-dot"></div>
              <div class="tl-body">
                <div class="tl-head"><b>${esc(ev.title)}</b><span>${esc(ev.date)}</span></div>
                <div class="tl-desc">${esc(ev.desc)}</div>
                ${
                  ev.markId && book.hasFile
                    ? `<button class="link-btn" style="margin-top:4px" data-tljump="${ev.markId}" data-tlch="${ev.ch}">查看该处原文 →</button>`
                    : ''
                }
              </div>
            </div>`
          )
          .join('')}</div>`
      : '<div class="empty">尚无时间轴记录，翻开第一页开始记录吧。</div>';

    box.querySelectorAll('[data-tljump]').forEach(btn => {
      btn.onclick = () => openReader(book.id, { ch: +btn.dataset.tlch || 0, markId: btn.dataset.tljump });
    });
  };

  renderTabBody();

  // Wire top & hero interactions
  $('#bdBack').onclick = () => {
    if (state.prevView === 'list' && state.activeListId) navigate('list', { listId: state.activeListId });
    else if (state.prevView === 'home') navigate('home');
    else navigate('shelf');
  };
  $('#bdEdit').onclick = () => openBookEditModal(book);
  if ($('#bdExportMd')) {
    $('#bdExportMd').onclick = () => {
      downloadText(`《${book.title}》摘录与笔记.md`, mdForBook(book, marks.slice().reverse()));
      toast('已导出 Markdown');
    };
  }
  if ($('#bdRead')) $('#bdRead').onclick = () => openReader(book.id);
  if ($('#bdAttachNow')) {
    $('#bdAttachNow').onclick = () => {
      attachTarget = book;
      $('#attachIn').click();
    };
  }
  $('#bdListBtn').onclick = () => openBookMembershipModal(book);
  $('#bdAddList').onclick = () => openBookMembershipModal(book);

  $('#bdToggleDone').onclick = async () => {
    if (book.status === 'done') {
      book.status = 'reading';
      toast('已改回「在读」');
    } else {
      book.status = 'done';
      book.finish = book.finish || today();
      book.progress = 1;
      toast('已标记为「读过」');
    }
    book.updated = Date.now();
    await dbPut('books', book);
    await loadAll();
    renderBookDetail();
  };

  $$('#bdStars button').forEach(btn => {
    btn.onclick = async () => {
      const v = +btn.dataset.rate;
      book.rating = book.rating === v ? 0 : v;
      book.updated = Date.now();
      await dbPut('books', book);
      await loadAll();
      renderBookDetail();
    };
  });

  $$('[data-golist]').forEach(btn => {
    btn.onclick = () => navigate('list', { listId: btn.dataset.golist });
  });

  $$('.bd-tabs-card .tab-btn').forEach(btn => {
    btn.onclick = () => {
      activeBookTab = btn.dataset.btab;
      renderTabBody();
    };
  });
}
