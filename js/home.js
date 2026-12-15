import { metaPut } from './db.js';
import { listAccentBg, openListEditor } from './lists.js';
import { getDailyQuote, getReadingMemories, markMemoryReviewed } from './memories.js';
import { openReader } from './reader.js';
import { loadSampleBookAndOpen } from './shelf.js';
import {
  $, $$, STATUS, coverStyle, daysAgo, esc, formatDuration, navigate,
  renderBookCoverInner, state, today, toast, triggerRender,
} from './state.js';

let homeShelfMode = 'read'; // 'read' | 'added'

function greetingByTime() {
  const h = new Date().getHours();
  if (h < 6) return ['夜深了', '灯下静读几页，让心慢慢沉静下来。'];
  if (h < 11) return ['上午好', '在书页之间，开启澄明的一天。'];
  if (h < 14) return ['午安', '趁着片刻闲暇，翻阅几行喜欢的文字。'];
  if (h < 19) return ['下午好', '在书页之间，遇见更大的世界。'];
  return ['晚上好', '卸下一日喧嚣，回到属于自己的书房。'];
}

function calcHomeMetrics() {
  const map = new Map();
  for (const s of state.sessions || []) {
    if (s && s.date) map.set(s.date, (map.get(s.date) || 0) + (s.seconds || 0));
  }
  const todayKey = today();
  const todaySec = map.get(todayKey) || 0;

  // Last 7 days (Mon..Sun or rolling 7 days ending today)
  const weekDays = [];
  let weekSec = 0;
  let weekActive = 0;
  const labels = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = 6; i >= 0; i--) {
    const d = daysAgo(i);
    const key = today(d);
    const sec = map.get(key) || 0;
    weekSec += sec;
    if (sec > 0) weekActive++;
    weekDays.push({
      key,
      label: i === 0 ? '今' : '周' + labels[d.getDay()],
      min: Math.round(sec / 60),
      sec,
      isToday: i === 0,
    });
  }

  // Current streak
  let streak = 0;
  const cur = new Date();
  if (!(map.get(today(cur)) > 0)) cur.setDate(cur.getDate() - 1);
  while (map.get(today(cur)) > 0) {
    streak++;
    cur.setDate(cur.getDate() - 1);
  }

  return { todaySec, todayMin: Math.round(todaySec / 60), weekSec, weekActive, weekDays, streak };
}

function openDailyGoalDialog() {
  $('#dlgBody').innerHTML = `
    <h3>今日阅读目标</h3>
    <label class="f">每天想静心阅读多少分钟<input id="dgIn" type="number" min="5" max="480" step="5" value="${state.dailyGoalMin}"></label>
    <div class="chips" style="margin:6px 0 10px">
      ${[15, 30, 45, 60, 90].map(m => `<button type="button" class="chip" data-dgp="${m}">${m} 分钟</button>`).join('')}
    </div>
    <div class="acts"><button class="btn" id="dgC">取消</button><button class="btn primary" id="dgS">保存</button></div>`;
  $$('[data-dgp]').forEach(b => (b.onclick = () => ($('#dgIn').value = b.dataset.dgp)));
  $('#dgC').onclick = () => $('#dlg').close();
  $('#dgS').onclick = async () => {
    const n = Math.max(5, Math.min(480, parseInt($('#dgIn').value, 10) || 30));
    state.dailyGoalMin = n;
    try {
      await metaPut('dailyGoalMin', n);
    } catch (e) {}
    $('#dlg').close();
    triggerRender();
    toast(`每日阅读目标已设为 ${n} 分钟`);
  };
  $('#dlg').showModal();
}

export function renderHome() {
  const [greet, sub] = greetingByTime();
  const m = calcHomeMetrics();
  const goalMin = state.dailyGoalMin || 30;
  const ringPct = Math.min(100, Math.round((m.todayMin / goalMin) * 100));

  const readableBooks = state.books.filter(b => b.hasFile);
  const continueBook =
    readableBooks.find(b => b.status === 'reading') || readableBooks[0] || state.books[0] || null;

  const recentRead = state.books
    .filter(b => b.lastReadAt || b.status === 'reading')
    .slice(0, 6);
  const recentAdded = state.books
    .slice()
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .slice(0, 6);

  const dailyQuote = getDailyQuote(state.dailyQuoteOffset);
  const memories = getReadingMemories(2);
  const maxWeekMin = Math.max(goalMin, ...m.weekDays.map(d => d.min), 1);

  const readingCnt = state.books.filter(b => b.status === 'reading').length;
  const wantCnt = state.books.filter(b => b.status === 'want').length;
  const doneCnt = state.books.filter(b => b.status === 'done').length;

  $('#main').innerHTML = `
    <section class="home-banner">
      <div class="hb-copy">
        <h1>${greet}，</h1>
        <p>${sub}</p>
      </div>
      <div class="hb-art" aria-hidden="true">
        <svg viewBox="0 0 280 120" fill="none">
          <circle cx="215" cy="36" r="24" fill="currentColor" opacity=".1"/>
          <path d="M20 112 Q82 64 148 92 T276 76 L276 120 L20 120 Z" fill="currentColor" opacity=".08"/>
          <path d="M90 112 Q165 72 276 98 L276 120 L90 120 Z" fill="currentColor" opacity=".13"/>
          <path d="M188 106 C192 78 206 60 226 42" stroke="currentColor" stroke-width="1.6" opacity=".32"/>
          <ellipse cx="216" cy="58" rx="12" ry="4.5" transform="rotate(-34 216 58)" fill="currentColor" opacity=".2"/>
          <ellipse cx="201" cy="74" rx="13" ry="4.5" transform="rotate(20 201 74)" fill="currentColor" opacity=".18"/>
        </svg>
      </div>
    </section>

    ${
      !state.books.length
        ? `<section class="card welcome-card">
            <div>
              <h3>欢迎来到你的私人林间书房</h3>
              <p class="muted" style="margin:6px 0 0">所有书稿、摘录与笔记只留在本地浏览器中。你可以直接导入 TXT / Markdown / EPUB / ZIP，或一键体验内置示例书与示范书单。</p>
            </div>
            <div class="acts" style="margin-top:0">
              <button class="btn primary" id="homeDemoBtn">一键体验示例书屋</button>
              <button class="btn" id="homeImpBtn">导入电子书</button>
            </div>
          </section>`
        : ''
    }

    <section class="home-hero-grid">
      <div class="card today-card">
        <div class="sec-head">
          <h3>今日阅读</h3>
          <button class="link-btn" id="editDailyGoal">设目标</button>
        </div>
        <div class="today-body">
          <div class="forest-ring" style="--p:${ringPct}%" role="img" aria-label="今日已完成 ${m.todayMin} 分钟，目标 ${goalMin} 分钟">
            <div class="fr-in">
              <b>${m.todayMin} <small>分钟</small></b>
              <span>/ ${goalMin} 分钟</span>
            </div>
          </div>
          <div class="today-stats">
            <div class="ts-row"><span>今日目标</span><b>${goalMin} 分钟</b></div>
            <div class="ts-row"><span>本周累计</span><b>${formatDuration(m.weekSec)}</b></div>
            <div class="ts-row"><span>连续阅读</span><b>${m.streak} 天</b></div>
          </div>
        </div>
      </div>

      <div class="card cont-card">
        <div class="sec-head">
          <h3>继续阅读</h3>
          ${continueBook ? `<button class="link-btn" data-openbook="${continueBook.id}">书籍详情 ›</button>` : ''}
        </div>
        ${
          continueBook
            ? `<div class="cont-body">
                <div class="cont-cov" style="${coverStyle(continueBook)}" data-openbook="${esc(continueBook.id)}" role="button" tabindex="0" aria-label="打开《${esc(continueBook.title)}》详情">${renderBookCoverInner(
                continueBook,
                true
              )}</div>
                <div class="cont-info">
                  <div class="cont-title" data-openbook="${esc(continueBook.id)}" role="button" tabindex="0">${esc(continueBook.title)}</div>
                  <div class="cont-sub">${esc(continueBook.author || '未知作者')} · ${
                continueBook.hasFile ? `第 ${(continueBook.pos?.ch || 0) + 1} 章` : STATUS[continueBook.status]
              }</div>
                  <div class="cont-prog">
                    <div class="prog-bar"><i style="width:${Math.round((continueBook.progress || 0) * 100)}%"></i></div>
                    <span>${Math.round((continueBook.progress || 0) * 100)}%</span>
                  </div>
                  <div class="cont-acts">
                    ${
                      continueBook.hasFile
                        ? `<button class="btn primary sm" id="homeContRead">继续阅读</button>`
                        : `<button class="btn primary sm" data-openbook="${continueBook.id}">打开详情</button>`
                    }
                  </div>
                </div>
              </div>`
            : `<div class="muted" style="padding:22px 0">导入第一本书后，这里会自动为你保留上次合上书页的位置。</div>`
        }
      </div>
    </section>

    <section class="home-section">
      <div class="sec-head">
        <h3>我的书单</h3>
        <div style="display:flex;gap:12px">
          <button class="link-btn" id="homeNewList">＋ 新建书单</button>
          <button class="link-btn" id="homeAllLists">全部书单 ›</button>
        </div>
      </div>
      <div class="quick-lists">
        <button class="ql-pill" data-goshelf="lists">
          <span class="ql-ico" style="background:var(--accent-soft);color:var(--accent)">★</span>
          <span><b>自定义书单</b><small>${state.lists.length} 份</small></span>
        </button>
        <button class="ql-pill" data-goshelf="reading">
          <span class="ql-ico" style="background:rgba(196,133,59,.14);color:#9B6522">📖</span>
          <span><b>正在阅读</b><small>${readingCnt} 本</small></span>
        </button>
        <button class="ql-pill" data-goshelf="want">
          <span class="ql-ico" style="background:rgba(90,125,154,.14);color:#466982">🔖</span>
          <span><b>想读清单</b><small>${wantCnt} 本</small></span>
        </button>
        <button class="ql-pill" data-goshelf="done">
          <span class="ql-ico" style="background:rgba(68,118,82,.14);color:#356242">✓</span>
          <span><b>已读书单</b><small>${doneCnt} 本</small></span>
        </button>
        ${state.lists
          .slice(0, 4)
          .map(
            l => `<button class="ql-pill" data-golist="${l.id}">
              <span class="ql-dot" style="background:${listAccentBg(l.accent)}"></span>
              <span><b>${esc(l.name)}</b><small>${(l.bookIds || []).length} 本</small></span>
            </button>`
          )
          .join('')}
      </div>
    </section>

    <section class="home-duo-grid">
      <div class="card quote-card">
        <div class="sec-head">
          <h3>每日随机摘录</h3>
          ${dailyQuote ? '<button class="link-btn" id="shuffleQuote">换一条</button>' : ''}
        </div>
        ${
          dailyQuote
            ? `<blockquote class="dq-text">“${esc(dailyQuote.mark.text)}”</blockquote>
               ${dailyQuote.mark.note ? `<div class="dq-note">${esc(dailyQuote.mark.note)}</div>` : ''}
               <div class="dq-foot">
                 <span>—— 《${esc(dailyQuote.book?.title || '未知书籍')}》${dailyQuote.mark.chTitle ? ' · ' + esc(dailyQuote.mark.chTitle) : ''}</span>
                 ${
                   dailyQuote.book?.hasFile
                     ? `<button class="link-btn" id="dqJump">重读原文 →</button>`
                     : ''
                 }
               </div>`
            : `<div class="muted" style="padding:18px 0;line-height:1.8">读书时划选心仪的句子，每天打开书屋，这里都会随机为你挑出一段旧日回响。</div>`
        }
      </div>

      <div class="card mem-card">
        <div class="sec-head">
          <h3>阅读回忆</h3>
          <span class="muted" style="font-size:11px">基于本地阅读时光</span>
        </div>
        ${
          memories.length
            ? `<div class="mem-list">${memories
                .map(
                  (mem, idx) => `<div class="mem-item">
                    <div class="mem-top"><span class="mem-badge">${esc(mem.badge)}</span><small>${esc(mem.date || '')}</small></div>
                    <div class="mem-head">${esc(mem.headline)}</div>
                    ${mem.quote ? `<div class="mem-quote">「${esc(mem.quote.slice(0, 90))}${mem.quote.length > 90 ? '…' : ''}」</div>` : ''}
                    ${mem.detail ? `<div class="mem-detail">${esc(mem.detail)}</div>` : ''}
                    ${
                      mem.book
                        ? `<div class="mem-acts">
                            ${
                              mem.mark && mem.book.hasFile
                                ? `<button class="link-btn" data-memread="${idx}">重温原文 →</button>`
                                : `<button class="link-btn" data-openbook="${mem.book.id}">翻看本书档案 →</button>`
                            }
                          </div>`
                        : ''
                    }
                  </div>`
                )
                .join('')}</div>`
            : `<div class="muted" style="padding:18px 0;line-height:1.8">随着你在书屋读过更多日子，这里会在恰当的时刻提醒你：去年今日正在读哪本书，以及哪些珍贵摘录已久未重温。</div>`
        }
      </div>
    </section>

    <section class="home-duo-grid">
      <div class="card">
        <div class="sec-head">
          <h3>本周阅读概况</h3>
          <span class="muted" style="font-size:11.5px">活跃 ${m.weekActive} 天 · 共 ${formatDuration(m.weekSec)}</span>
        </div>
        <div class="week-bars">
          ${m.weekDays
            .map(
              d => `<div class="wb-col ${d.isToday ? 'today' : ''}" title="${d.key} · ${d.min} 分钟">
                <span class="wb-val">${d.min || ''}</span>
                <div class="wb-track"><i style="height:${d.min ? Math.max(10, Math.round((d.min / maxWeekMin) * 100)) : 4}%"></i></div>
                <span class="wb-lbl">${d.label}</span>
              </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="sec-head" style="align-items:center">
          <div class="seg" role="tablist" aria-label="首页书籍展示切换">
            <button role="tab" class="${(homeShelfMode === 'read' && recentRead.length) || !recentAdded.length ? 'on' : ''}" data-hshelf="read">最近阅读</button>
            <button role="tab" class="${homeShelfMode === 'added' || !recentRead.length ? 'on' : ''}" data-hshelf="added">最近添加</button>
          </div>
          <button class="link-btn" data-goshelf="all">进入书架 ›</button>
        </div>
        ${(() => {
          const activeList = homeShelfMode === 'added' || !recentRead.length ? recentAdded : recentRead;
          return activeList.length
            ? `<div class="mini-shelf-strip">
                ${activeList
                  .slice(0, 5)
                  .map(
                    b => `<button class="ms-book" data-openbook="${esc(b.id)}">
                      <div class="ms-cov" style="${coverStyle(b)}">${renderBookCoverInner(b, true)}</div>
                      <div class="ms-t">${esc(b.title)}</div>
                    </button>`
                  )
                  .join('')}
              </div>`
            : '<div class="muted" style="padding:20px 0">暂无藏书</div>';
        })()}
      </div>
    </section>`;

  if ($('#homeDemoBtn')) $('#homeDemoBtn').onclick = () => loadSampleBookAndOpen(false);
  if ($('#homeImpBtn')) $('#homeImpBtn').onclick = () => $('#fileIn').click();
  $('#editDailyGoal').onclick = openDailyGoalDialog;
  if ($('#homeContRead') && continueBook) $('#homeContRead').onclick = () => openReader(continueBook.id);
  $('#homeNewList').onclick = () => openListEditor(null);
  $('#homeAllLists').onclick = () => navigate('shelf', { shelfTab: 'lists' });

  if ($('#shuffleQuote')) {
    $('#shuffleQuote').onclick = () => {
      state.dailyQuoteOffset += 1;
      renderHome();
    };
  }
  if ($('#dqJump') && dailyQuote?.book) {
    $('#dqJump').onclick = async () => {
      await markMemoryReviewed(dailyQuote.mark);
      openReader(dailyQuote.book.id, { ch: dailyQuote.mark.ch || 0, markId: dailyQuote.mark.id });
    };
  }

  $$('[data-memread]').forEach(btn => {
    btn.onclick = async () => {
      const mem = memories[+btn.dataset.memread];
      if (!mem?.book || !mem?.mark) return;
      await markMemoryReviewed(mem.mark);
      openReader(mem.book.id, { ch: mem.mark.ch || 0, markId: mem.mark.id });
    };
  });

  $$('[data-hshelf]').forEach(btn => {
    btn.onclick = () => {
      homeShelfMode = btn.dataset.hshelf;
      renderHome();
    };
  });
  $$('[data-goshelf]').forEach(btn => {
    btn.onclick = () => navigate('shelf', { shelfTab: btn.dataset.goshelf });
  });
  $$('[data-golist]').forEach(btn => {
    btn.onclick = () => navigate('list', { listId: btn.dataset.golist });
  });
  $$('[data-openbook]').forEach(el => {
    const go = () => navigate('book', { bookId: el.dataset.openbook });
    el.onclick = go;
    if (el.tagName !== 'BUTTON') {
      el.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      };
    }
  });
}
