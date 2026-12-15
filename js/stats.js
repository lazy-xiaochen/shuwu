import { metaPut } from './db.js';
import { openReader } from './reader.js';
import {
  $, coverStyle, daysAgo, esc, formatDuration, navigate,
  renderBookCoverInner, state, today, toast, triggerRender,
} from './state.js';

function openAnnualGoalDialog() {
  const y = new Date().getFullYear();
  const done = state.books.filter(b => b.status === 'done' && (b.finish || '').startsWith(String(y))).length;
  $('#dlgBody').innerHTML = `
    <h3>${y} 年读书目标</h3>
    <label class="f">今年计划读完几本书<input id="gN" type="number" min="0" max="999" value="${state.goal || 12}"></label>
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
    toast(n ? `年度目标：读完 ${n} 本` : '已清除年度目标');
  };
  $('#dlg').showModal();
}

function buildHeatmapData(sessions) {
  const map = new Map();
  for (const s of sessions || []) {
    if (s && s.date) map.set(s.date, (map.get(s.date) || 0) + (s.seconds || 0));
  }

  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const padToSat = 6 - end.getDay();
  const gridEnd = new Date(end);
  gridEnd.setDate(gridEnd.getDate() + padToSat);

  const weeks = 26;
  const totalDays = weeks * 7;
  const start = new Date(gridEnd);
  start.setDate(start.getDate() - (totalDays - 1));

  const cells = [];
  const monthLabels = [];
  let lastMonth = -1;
  let activeDays = 0;
  let halfYearSec = 0;

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    if (i % 7 === 0) {
      const m = d.getMonth() + 1;
      monthLabels.push(m !== lastMonth ? `${m}月` : '');
      lastMonth = m;
    }
    const key = today(d);
    const future = d > end;
    const sec = future ? 0 : map.get(key) || 0;
    const min = Math.round(sec / 60);
    if (sec > 0) {
      activeDays++;
      halfYearSec += sec;
    }
    let lv = 0;
    if (sec > 0) lv = min >= 60 ? 4 : min >= 30 ? 3 : min >= 10 ? 2 : 1;
    cells.push({ date: key, sec, min, lv, future });
  }

  // Last 6 months reading hours trend
  const trend = [];
  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    let sec = 0;
    for (const [k, v] of map.entries()) {
      if (k.startsWith(prefix)) sec += v;
    }
    trend.push({
      label: `${d.getMonth() + 1}月`,
      hours: +(sec / 3600).toFixed(1),
      min: Math.round(sec / 60),
    });
  }

  // Current streak
  let streak = 0;
  const cur = new Date(end);
  if (!(map.get(today(cur)) > 0)) cur.setDate(cur.getDate() - 1);
  while (map.get(today(cur)) > 0) {
    streak++;
    cur.setDate(cur.getDate() - 1);
  }

  return {
    cells,
    monthLabels,
    activeDays,
    halfYearSec,
    trend,
    streak,
    todaySec: map.get(today(end)) || 0,
  };
}

function renderTrendSvg(trend) {
  const W = 420;
  const H = 148;
  const padL = 32;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const maxVal = Math.max(1, ...trend.map(t => t.hours));
  const stepX = trend.length > 1 ? iw / (trend.length - 1) : 0;

  const pts = trend.map((t, i) => ({
    x: +(padL + i * stepX).toFixed(1),
    y: +(padT + ih - (t.hours / maxVal) * ih).toFixed(1),
    ...t,
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x} ${padT + ih} L${pts[0].x} ${padT + ih} Z`;

  return `<svg viewBox="0 0 ${W} ${H}" class="trend-svg" role="img" aria-label="近六个月阅读时长趋势图">
    <defs>
      <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    ${[0, 0.5, 1]
      .map(r => {
        const y = (padT + ih * (1 - r)).toFixed(1);
        const val = (maxVal * r).toFixed(maxVal >= 5 ? 0 : 1);
        return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--line)" stroke-dasharray="3 3"/>
                <text x="${padL - 6}" y="${+y + 3}" text-anchor="end" fill="var(--faint)" font-size="9.5">${val}h</text>`;
      })
      .join('')}
    <path d="${areaPath}" fill="url(#trendGrad)"/>
    <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    ${pts
      .map(
        p => `<circle cx="${p.x}" cy="${p.y}" r="3.6" fill="var(--card)" stroke="var(--accent)" stroke-width="2">
                <title>${p.label}：${p.hours} 小时（${p.min} 分钟）</title>
              </circle>
              <text x="${p.x}" y="${H - 8}" text-anchor="middle" fill="var(--muted)" font-size="10">${p.label}</text>`
      )
      .join('')}
  </svg>`;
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
  const reading = books.filter(b => b.status === 'reading');
  const recent = done
    .filter(b => b.finish)
    .sort((a, b) => b.finish.localeCompare(a.finish))
    .slice(0, 8);
  const pct = state.goal > 0 ? Math.min(100, Math.round((thisYear.length / state.goal) * 100)) : 0;

  const hm = buildHeatmapData(state.sessions);
  const totalMarksAndNotes = state.marks.length + state.notes.length;
  const totalSecAll = Math.max(
    hm.halfYearSec,
    books.reduce((sum, b) => sum + (b.readSec || 0), 0)
  );

  $('#main').innerHTML = `
    <div class="page-head">
      <div>
        <h2>阅读统计</h2>
        <p class="muted">记录每一段与文字相伴的时光</p>
      </div>
      <button class="btn sm" id="goalBtn">${state.goal > 0 ? '修改年度目标' : '设定年度目标'}</button>
    </div>

    <div class="stats-top-grid">
      <section class="card hm-panel">
        <div class="sec-head">
          <h3>半年阅读热力图 <small class="muted" style="font-weight:400">过去 180 天</small></h3>
          <span class="muted" style="font-size:11px">连续 ${hm.streak} 天 · 今日 ${formatDuration(hm.todaySec)}</span>
        </div>
        <div class="hm-wrap">
          <div class="hm-months">${hm.monthLabels.map(m => `<span>${m}</span>`).join('')}</div>
          <div class="hm-body">
            <div class="hm-weekdays" aria-hidden="true"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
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
        </div>
        <div class="hm-foot">
          <span id="hmTip">悬停或点击任意方块查看当日阅读时长</span>
          <span class="hm-legend">少 <i></i><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><i class="lv4"></i> 多</span>
        </div>
      </section>

      <section class="card core-metrics-card">
        <div class="sec-head"><h3>核心数据</h3></div>
        <div class="cm-list">
          <div class="cm-row"><span>累计阅读时长</span><b>${formatDuration(totalSecAll)}</b></div>
          <div class="cm-row"><span>近半年活跃</span><b>${hm.activeDays} 天</b></div>
          <div class="cm-row"><span>书架藏书 / 读完</span><b>${books.length} / ${done.length} 本</b></div>
          <div class="cm-row"><span>摘录与独立笔记</span><b>${totalMarksAndNotes} 条</b></div>
          <div class="cm-row"><span>已读书平均评分</span><b>${avg}</b></div>
        </div>
      </section>
    </div>

    <div class="stats-mid-grid">
      <section class="card">
        <div class="sec-head">
          <h3>阅读时长趋势（小时）</h3>
          <span class="muted" style="font-size:11px">近 6 个月</span>
        </div>
        ${renderTrendSvg(hm.trend)}
      </section>

      <section class="card annual-card">
        <div class="sec-head">
          <h3>${y} 年度阅读目标</h3>
          <button class="link-btn" id="goalBtn2">调整</button>
        </div>
        <div class="annual-body">
          <div class="forest-ring lg" style="--p:${pct}%">
            <div class="fr-in">
              <b>${pct}%</b>
              <span>${state.goal > 0 ? `${thisYear.length} / ${state.goal} 本` : '未设目标'}</span>
            </div>
          </div>
          <div class="annual-meta">
            <div class="am-big">${thisYear.length} <small>本已读完</small></div>
            <div class="muted">${
              state.goal > 0
                ? thisYear.length >= state.goal
                  ? '年度阅读目标已圆满达成 🎉'
                  : `距离今年目标还差 ${state.goal - thisYear.length} 本`
                : '点右上角为今年设定一个阅读目标吧'
            }</div>
          </div>
        </div>
      </section>
    </div>

    <section class="card" style="margin-bottom:14px">
      <div class="sec-head">
        <h3>${y} 年每月读完</h3>
        <span class="muted" style="font-size:11.5px">共 ${thisYear.length} 本</span>
      </div>
      <div class="months">${months
        .map(
          (c, i) =>
            `<div class="${c === mx && c > 0 ? 'top' : ''}">${c || ''}<i style="height:${(c / mx) * 84}%"></i>${
              i + 1
            }月</div>`
        )
        .join('')}</div>
    </section>

    <div class="home-duo-grid">
      <section class="card">
        <div class="sec-head"><h3>正在读</h3><span class="muted">${reading.length} 本</span></div>
        ${
          reading.length
            ? reading
                .map(
                  b => `<div class="readrow" data-sbook="${b.id}" role="button" tabindex="0">
                    <div class="mc" style="${coverStyle(b)}">${renderBookCoverInner(b, true)}</div>
                    <div class="mi">
                      <div class="t">${esc(b.title)}</div>
                      <div class="s">读到 ${Math.round((b.progress || 0) * 100)}%${b.readSec ? ' · ' + formatDuration(b.readSec) : ''}</div>
                    </div>
                    ${b.hasFile ? `<button class="btn sm" data-cont="${b.id}">继续读</button>` : ''}
                  </div>`
                )
                .join('')
            : '<div class="muted" style="padding:14px 0">当前没有正在读的书</div>'
        }
      </section>

      <section class="card">
        <div class="sec-head"><h3>最近读完</h3><span class="muted">${recent.length} 本</span></div>
        ${
          recent.length
            ? recent
                .map(
                  b => `<div class="recent" data-sbook="${b.id}" role="button" tabindex="0">
                    <b>${esc(b.title)}</b>
                    <span>${esc(b.finish)} ${b.rating ? '★'.repeat(b.rating) : ''}</span>
                  </div>`
                )
                .join('')
            : '<div class="muted" style="padding:14px 0">还没有标记读完的书</div>'
        }
      </section>
    </div>`;

  $('#goalBtn').onclick = openAnnualGoalDialog;
  $('#goalBtn2').onclick = openAnnualGoalDialog;

  const hmGrid = $('#hmGrid');
  const hmTip = $('#hmTip');
  if (hmGrid && hmTip) {
    const show = el => {
      if (!el || !el.dataset.date) return;
      const sec = Number(el.dataset.sec) || 0;
      hmTip.textContent = `${el.dataset.date} · ${sec ? '阅读 ' + formatDuration(sec) : '当日未阅读'}`;
    };
    hmGrid.addEventListener('mouseover', e => show(e.target.closest('.hm-cell')));
    hmGrid.addEventListener('click', e => show(e.target.closest('.hm-cell')));
    const wrap = hmGrid.closest('.hm-wrap');
    if (wrap) wrap.scrollLeft = wrap.scrollWidth;
  }

  document.querySelectorAll('[data-cont]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openReader(btn.dataset.cont);
    };
  });

  document.querySelectorAll('[data-sbook]').forEach(el => {
    const go = () => navigate('book', { bookId: el.dataset.sbook });
    el.onclick = go;
    el.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    };
  });
}
