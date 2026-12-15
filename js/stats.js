import { metaPut } from './db.js';
import { openReader } from './reader.js';
import { bindOpen, bkLabel, openEdit } from './shelf.js';
import {
  $, coverStyle, esc, formatDuration, state, today, toast, triggerRender,
} from './state.js';

function openGoal() {
  const y = new Date().getFullYear();
  const done = state.books.filter(b => b.status === 'done' && (b.finish || '').startsWith(String(y))).length;
  $('#dlgBody').innerHTML = `
    <h3>${y} 年读书目标</h3>
    <label class="f">今年想读完几本<input id="gN" type="number" min="0" max="999" value="${state.goal || 24}"></label>
    <div class="muted">今年已经读完 ${done} 本（填 0 可清除目标）。</div>
    <div class="acts"><button class="btn" id="gC">取消</button><button class="btn primary" id="gS">保存</button></div>`;
  $('#gC').onclick = () => $('#dlg').close();
  $('#gS').onclick = async () => {
    const n = Math.max(0, Math.min(999, parseInt($('#gN').value, 10) || 0));
    state.goal = n;
    try {
      await metaPut('goal', n);
    } catch (e) {}
    $('#dlg').close();
    if (state.view === 'stats') triggerRender();
    toast(n ? `目标：今年读完 ${n} 本` : '已清除目标');
  };
  $('#dlg').showModal();
}

function buildHeatmapData(sessions) {
  const map = new Map();
  for (const s of sessions || []) {
    if (s && s.date) map.set(s.date, (map.get(s.date) || 0) + (s.seconds || 0));
  }

  // Last 26 full weeks ending on the current week's Saturday (182 days)
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const padToSat = 6 - end.getDay();
  const gridEnd = new Date(end);
  gridEnd.setDate(gridEnd.getDate() + padToSat);

  const totalDays = 26 * 7;
  const start = new Date(gridEnd);
  start.setDate(start.getDate() - (totalDays - 1));

  const cells = [];
  let activeDays = 0;
  let totalSec = 0;
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = today(d);
    const future = d > end;
    const sec = future ? 0 : map.get(key) || 0;
    const min = Math.round(sec / 60);
    if (sec > 0) {
      activeDays++;
      totalSec += sec;
    }
    let lv = 0;
    if (sec > 0) lv = min >= 60 ? 4 : min >= 30 ? 3 : min >= 10 ? 2 : 1;
    cells.push({ date: key, sec, min, lv, future });
  }

  // Calculate current streak (up to today or yesterday)
  let streak = 0;
  const cursor = new Date(end);
  if (!(map.get(today(cursor)) > 0)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (map.get(today(cursor)) > 0) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { cells, activeDays, totalSec, streak, todaySec: map.get(today(end)) || 0 };
}

export function renderStats() {
  const y = new Date().getFullYear();
  const books = state.books;
  const done = books.filter(b => b.status === 'done');
  const thisYear = done.filter(b => (b.finish || '').startsWith(String(y)));
  const rated = done.filter(b => b.rating);
  const avg = rated.length ? (rated.reduce((s, b) => s + b.rating, 0) / rated.length).toFixed(1) : '—';
  const months = Array.from({ length: 12 }, (_, i) =>
    thisYear.filter(b => +b.finish.slice(5, 7) === i + 1).length
  );
  const mx = Math.max(1, ...months);
  const recent = done
    .filter(b => b.finish)
    .sort((a, b) => b.finish.localeCompare(a.finish))
    .slice(0, 8);
  const reading = books.filter(b => b.status === 'reading');
  const pct = state.goal > 0 ? Math.min(100, Math.round((thisYear.length / state.goal) * 100)) : 0;

  const hm = buildHeatmapData(state.sessions);
  const allReadSec = Math.max(
    hm.totalSec,
    books.reduce((sum, b) => sum + (b.readSec || 0), 0)
  );

  $('#main').innerHTML = `
    <div class="hero">
      <div class="hl">
        <div class="cap-t">${y} 年读完</div>
        <div class="big">${thisYear.length}<small>本</small></div>
        <div class="sub">${
          state.goal > 0
            ? thisYear.length >= state.goal
              ? '年度目标达成'
              : '距离目标还差 ' + (state.goal - thisYear.length) + ' 本'
            : '还没设定年度目标'
        }${hm.streak ? ` · 已连续阅读 ${hm.streak} 天` : ''}</div>
      </div>
      <div class="ring" style="--p:${pct}%">
        <div class="rt"><b>${state.goal > 0 ? thisYear.length + '/' + state.goal : '—'}</b><span>年度目标</span></div>
      </div>
      <button class="goalset" id="goalBtn">${state.goal > 0 ? '修改目标' : '设目标'}</button>
    </div>

    <div class="stats">
      <div class="stat"><b>${books.length}</b><span>书架藏书</span></div>
      <div class="stat"><b>${done.length}</b><span>累计读完</span></div>
      <div class="stat"><b>${allReadSec >= 3600 ? (allReadSec / 3600).toFixed(1) + 'h' : Math.round(allReadSec / 60) + 'm'}</b><span>累计阅读时长</span></div>
      <div class="stat"><b>${avg}</b><span>平均评分</span></div>
    </div>

    <div class="panel">
      <h4>近半年阅读热力图<span>活跃 ${hm.activeDays} 天 · 今日 ${formatDuration(hm.todaySec)}</span></h4>
      <div class="hm-wrap">
        <div class="hm-grid" id="hmGrid">
          ${hm.cells
            .map(c =>
              c.future
                ? '<span class="hm-cell" style="opacity:0;pointer-events:none"></span>'
                : `<button class="hm-cell ${c.lv ? 'lv' + c.lv : ''}" data-date="${c.date}" data-sec="${c.sec}" title="${c.date} · ${
                    c.sec ? formatDuration(c.sec) : '未阅读'
                  }" aria-label="${c.date} 阅读 ${c.min} 分钟"></button>`
            )
            .join('')}
        </div>
      </div>
      <div class="hm-foot">
        <span id="hmTip">点击或悬停方块查看当日阅读记录</span>
        <span class="hm-legend">少 <i></i><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><i class="lv4"></i> 多</span>
      </div>
    </div>

    <div class="panel">
      <h4>每月读完<span>${y} 年共 ${thisYear.length} 本</span></h4>
      <div class="months">${months
        .map(
          (c, i) =>
            `<div class="${c === mx && c > 0 ? 'top' : ''}">${c || ''}<i style="height:${(c / mx) * 85}%"></i>${
              i + 1
            }月</div>`
        )
        .join('')}</div>
    </div>

    ${
      reading.length
        ? `<div class="panel" style="background:none;box-shadow:none;padding:2px 0 4px"><h4>正在读<span>${reading.length} 本</span></h4></div>
      ${reading
        .map(
          b => `<div class="readrow" data-id="${b.id}" role="button" tabindex="0" aria-label="${esc(bkLabel(b))}">
            <div class="mc" style="${coverStyle(b)}">${b.cover ? `<img src="${esc(b.cover)}" alt="">` : ''}</div>
            <div class="mi">
              <div class="t">${esc(b.title)}</div>
              <div class="s">读到 ${Math.round((b.progress || 0) * 100)}%${b.readSec ? ' · ' + formatDuration(b.readSec) : ''}</div>
            </div>
            <div class="bar"><i style="width:${Math.round((b.progress || 0) * 100)}%"></i></div>
            ${b.hasFile ? `<button class="btn sm" data-cont="${b.id}">继续读</button>` : ''}
          </div>`
        )
        .join('')}`
        : ''
    }

    <div class="panel" style="background:none;box-shadow:none;padding:8px 0 0"><h4>最近读完</h4></div>
    ${
      recent.length
        ? `<div class="panel" style="padding:4px 16px">${recent
            .map(
              b =>
                `<div class="recent">${esc(b.title)}<span>${esc(b.finish)} ${
                  b.rating ? '★'.repeat(b.rating) : ''
                }</span></div>`
            )
            .join('')}</div>`
        : '<div class="muted">还没有标记读完的书</div>'
    }`;

  $('#goalBtn').onclick = openGoal;

  // Heatmap interactive readout
  const hmGrid = $('#hmGrid');
  const hmTip = $('#hmTip');
  if (hmGrid && hmTip) {
    const showCell = el => {
      if (!el || !el.dataset.date) return;
      const sec = Number(el.dataset.sec) || 0;
      hmTip.textContent = `${el.dataset.date} · ${sec ? '阅读 ' + formatDuration(sec) : '暂无阅读记录'}`;
    };
    hmGrid.addEventListener('mouseover', e => showCell(e.target.closest('.hm-cell')));
    hmGrid.addEventListener('click', e => showCell(e.target.closest('.hm-cell')));
    // Scroll heatmap to right (most recent weeks) on narrow screens
    const wrap = hmGrid.parentElement;
    if (wrap) wrap.scrollLeft = wrap.scrollWidth;
  }

  document.querySelectorAll('[data-cont]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openReader(btn.dataset.cont);
    };
  });

  bindOpen('.readrow', el => {
    const bk = state.books.find(b => b.id === el.dataset.id);
    if (bk) openEdit(bk);
  });
}
