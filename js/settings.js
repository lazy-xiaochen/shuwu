import { dbAll, dbGet, tx } from './db.js';
import { sanitizeChapterHtml } from './parser.js';
import { applyReaderPrefs } from './reader.js';
import { clearSampleData, hasSampleData } from './sample.js';
import { invalidateSearchIndex } from './search.js';
import { loadSampleBookAndOpen } from './shelf.js';
import {
  $, $$, APP_VER, applyAppAppearance, downloadText, loadAll, loadGoals,
  safeColor, safeImageUrl, safeStatus, savePrefs, state, today, toast,
  triggerRender, uiAlert, uiConfirm, uid,
} from './state.js';

const SAFE_ID_RE = /^[a-zA-Z0-9._:-]{1,96}$/;
const SAFE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const safeId = v => (typeof v === 'string' && SAFE_ID_RE.test(v) ? v : uid());
const resolveSafeRef = (idMap, v) => {
  if (typeof v !== 'string' || !v) return '';
  if (idMap.has(v)) return idMap.get(v);
  return SAFE_ID_RE.test(v) ? v : '';
};

async function handleClearSampleData() {
  const ok = await uiConfirm(
    '将移除内置示例书、示例摘录、示例独立笔记、空示例书单，以及示例数据产生的模拟阅读时长。\n\n你自己导入的书籍、笔记、书单和真实阅读时长都会完整保留。',
    { title: '清除示例数据', confirmText: '确认清除', danger: true }
  );
  if (!ok) return;
  await clearSampleData();
  state.hasSampleSeed = false;
  invalidateSearchIndex();
  await loadAll();
  triggerRender();
  toast('已清除示例数据与模拟阅读时长');
}

export function renderSettings() {
  const tab = state.settingsTab || 'look';
  const p = state.prefs;
  const sw = location.protocol.startsWith('http') && 'serviceWorker' in navigator;
  const days = (state.sessions || []).filter(s => (s.seconds || 0) > 0).length;
  const sampleExists = hasSampleData();

  $('#main').innerHTML = `
    <div class="page-head">
      <div>
        <h2>设置与备份</h2>
        <p class="muted">自定义林间书房的外观体验，或随时备份你的私人图书馆</p>
      </div>
    </div>

    <div class="tab-bar" role="tablist" style="margin-bottom:16px">
      <button class="tab-btn ${tab === 'look' ? 'on' : ''}" data-settab="look">外观设置</button>
      <button class="tab-btn ${tab === 'data' ? 'on' : ''}" data-settab="data">数据管理</button>
      <button class="tab-btn ${tab === 'about' ? 'on' : ''}" data-settab="about">关于书屋</button>
    </div>

    ${
      tab === 'look'
        ? `<section class="card set-card">
            <div class="set-block">
              <h4>主题风格</h4>
              <div class="theme-cards">
                <button class="th-card ${p.appTheme === 'forest' ? 'on' : ''}" data-appth="forest">
                  <span class="th-prev"><i style="background:#24382C"></i><i style="background:#F7F4EC"></i></span>
                  <b>林间（默认）</b><small>深松绿 × 暖宣纸</small>
                </button>
                <button class="th-card ${p.appTheme === 'ink' ? 'on' : ''}" data-appth="ink">
                  <span class="th-prev"><i style="background:#26323F"></i><i style="background:#F5F2EB"></i></span>
                  <b>墨砚</b><small>黛青墨 × 素纸</small>
                </button>
                <button class="th-card ${p.appTheme === 'night' ? 'on' : ''}" data-appth="night">
                  <span class="th-prev"><i style="background:#141A16"></i><i style="background:#1C221E"></i></span>
                  <b>暗夜</b><small>深林炭黑护眼</small>
                </button>
                <button class="th-card ${p.appTheme === 'auto' ? 'on' : ''}" data-appth="auto">
                  <span class="th-prev"><i style="background:linear-gradient(135deg,#24382C 50%,#141A16 50%)"></i><i style="background:linear-gradient(135deg,#F7F4EC 50%,#1C221E 50%)"></i></span>
                  <b>跟随系统</b><small>自动明暗切换</small>
                </button>
              </div>
            </div>

            <div class="set-block">
              <h4>阅读默认背景</h4>
              <div class="sw-row">
                ${[
                  ['light', '#FFFFFF', '纯白'],
                  ['sepia', '#F4ECD8', '暖纸'],
                  ['green', '#D5E5D5', '松绿'],
                  ['dark', '#161616', '暗夜'],
                  ['auto', 'linear-gradient(135deg,#F4ECD8 50%,#161616 50%)', '自动'],
                ]
                  .map(
                    ([k, bg, lbl]) =>
                      `<button class="rbg-pill ${p.th === k ? 'on' : ''}" data-rth="${k}"><i style="background:${bg}"></i><span>${lbl}</span></button>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="set-block">
              <h4>界面密度</h4>
              <div class="seg">
                <button class="${p.density === 'cozy' ? 'on' : ''}" data-dens="cozy">舒适</button>
                <button class="${(p.density || 'normal') === 'normal' ? 'on' : ''}" data-dens="normal">标准</button>
                <button class="${p.density === 'compact' ? 'on' : ''}" data-dens="compact">紧凑</button>
              </div>
            </div>

            <div class="set-block">
              <h4>默认阅读字体与字号</h4>
              <div class="set-inline">
                <div class="seg">
                  <button class="${p.ff === 'song' ? 'on' : ''}" data-rff="song">典雅宋体</button>
                  <button class="${p.ff === 'hei' ? 'on' : ''}" data-rff="hei">现代黑体</button>
                  <button class="${p.ff === 'sys' ? 'on' : ''}" data-rff="sys">系统默认</button>
                </div>
                <div class="fs-slider">
                  <span>字号 ${p.fs}px</span>
                  <input type="range" id="setFsIn" min="14" max="30" step="1" value="${p.fs}">
                </div>
              </div>
            </div>
          </section>`
        : ''
    }

    ${
      tab === 'data'
        ? `<div class="home-duo-grid">
            <section class="card">
              <div class="sec-head"><h3>本地存储概览</h3></div>
              <p class="muted" style="margin-top:0">所有书籍正文、进度、高亮批注、独立笔记、自定义书单与阅读时长均保存在当前浏览器的 IndexedDB 中，不会上传任何外部服务器。</p>
              <div class="cm-list" style="margin:12px 0">
                <div class="cm-row"><span>藏书 / 自定义书单</span><b>${state.books.length} 本 · ${state.lists.length} 份</b></div>
                <div class="cm-row"><span>书摘批注 / 独立笔记</span><b>${state.marks.length} 条 · ${state.notes.length} 篇</b></div>
                <div class="cm-row"><span>累计阅读活跃天数</span><b>${days} 天</b></div>
              </div>
              <div class="muted" id="usage" style="font-size:11.5px">正在估算本地占用空间…</div>
              <div class="prog-bar" style="margin-top:6px"><i id="usageBar" style="width:4%"></i></div>
            </section>

            <section class="card">
              <div class="sec-head"><h3>导出与智能恢复</h3></div>
              <div style="display:flex;flex-direction:column;gap:10px">
                <button class="btn primary" id="expAll">导出完整备份（含电子书、书单、笔记与统计）</button>
                <div style="display:flex;gap:10px">
                  <button class="btn" id="expMeta" style="flex:1">只导出书单与笔记</button>
                  <button class="btn" id="impB" style="flex:1">从 JSON 备份恢复</button>
                </div>
                ${
                  sampleExists
                    ? '<button class="btn danger" id="clearSampleDataBtn">一键清除示例数据（含示例读书时长）</button>'
                    : ''
                }
              </div>
              <p class="muted" style="margin-top:12px;font-size:11.5px">恢复时按 ID 与标准化书名智能合并（自动去重并保留最新进度与阅读时长），完全兼容旧版 v1.x / v2.0 备份。</p>
            </section>
          </div>`
        : ''
    }

    ${
      tab === 'about'
        ? `<section class="card set-card">
            <div class="sec-head"><h3>关于书屋 v${APP_VER}</h3></div>
            <p style="margin-top:0;line-height:1.85">
              <b>书屋（Shuwu）</b>是一间运行在本地浏览器里的零依赖、离线优先私人数字书房。<br>
              不依赖外部框架或云端账号，原生实现了二进制 ZIP / EPUB 解析、文本偏移持久化高亮、Web Worker 全库全文搜索、宽屏双栏三栏阅读器与纯本地阅读回忆系统。
            </p>
            <div class="cm-list" style="margin:14px 0">
              <div class="cm-row"><span>离线缓存（PWA）</span><b>${sw ? '已启用，断网可读' : '当前环境不支持'}</b></div>
              <div class="cm-row"><span>数据隐私原则</span><b>100% 本地存储，零网络追踪</b></div>
            </div>
            <div class="acts" style="justify-content:flex-start">
              <button class="btn sm" id="loadSampleBtn">放入内置示例书与示范书单</button>
              ${
                sampleExists
                  ? '<button class="btn danger sm" id="clearSampleAboutBtn">一键清除示例数据</button>'
                  : ''
              }
            </div>
          </section>`
        : ''
    }`;

  $$('[data-settab]').forEach(btn => {
    btn.onclick = () => {
      state.settingsTab = btn.dataset.settab;
      renderSettings();
    };
  });

  // Look settings bindings
  $$('[data-appth]').forEach(btn => {
    btn.onclick = () => {
      state.prefs.appTheme = btn.dataset.appth;
      savePrefs();
      applyAppAppearance();
      renderSettings();
    };
  });
  $$('[data-rth]').forEach(btn => {
    btn.onclick = () => {
      state.prefs.th = btn.dataset.rth;
      savePrefs();
      applyReaderPrefs();
      renderSettings();
    };
  });
  $$('[data-dens]').forEach(btn => {
    btn.onclick = () => {
      state.prefs.density = btn.dataset.dens;
      savePrefs();
      applyAppAppearance();
      renderSettings();
    };
  });
  $$('[data-rff]').forEach(btn => {
    btn.onclick = () => {
      state.prefs.ff = btn.dataset.rff;
      savePrefs();
      applyReaderPrefs();
      renderSettings();
    };
  });
  if ($('#setFsIn')) {
    $('#setFsIn').oninput = e => {
      state.prefs.fs = +e.target.value;
      savePrefs();
      applyReaderPrefs();
      const lbl = e.target.previousElementSibling;
      if (lbl) lbl.textContent = `字号 ${state.prefs.fs}px`;
    };
  }

  // Data tab bindings
  if (tab === 'data') {
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage
        .estimate()
        .then(e => {
          const mb = (e.usage || 0) / 1048576;
          const refMb = Math.max(50, Math.min(500, (e.quota || 0) / 1048576));
          const u = $('#usage');
          const bar = $('#usageBar');
          if (u) u.textContent = `当前浏览器已用空间 ${mb.toFixed(1)} MB`;
          if (bar) bar.style.width = Math.min(100, Math.max(3, (mb / refMb) * 100)).toFixed(1) + '%';
        })
        .catch(() => {});
    }
    $('#expAll').onclick = () => exportData(true);
    $('#expMeta').onclick = () => exportData(false);
    $('#impB').onclick = () => $('#backupIn').click();
  }

  if ($('#loadSampleBtn')) {
    $('#loadSampleBtn').onclick = () => loadSampleBookAndOpen(false);
  }
  if ($('#clearSampleDataBtn')) {
    $('#clearSampleDataBtn').onclick = handleClearSampleData;
  }
  if ($('#clearSampleAboutBtn')) {
    $('#clearSampleAboutBtn').onclick = handleClearSampleData;
  }
}

export async function exportData(withContent) {
  const data = {
    app: 'shuwu',
    version: 4,
    appVer: APP_VER,
    exported: new Date().toISOString(),
    books: await dbAll('books'),
    marks: await dbAll('marks'),
    sessions: await dbAll('sessions'),
    lists: await dbAll('lists'),
    notes: await dbAll('notes'),
  };
  if (withContent) {
    data.content = await dbAll('content');
    data.meta = await dbAll('meta');
  }
  downloadText(
    `书屋备份-${today()}${withContent ? '' : '-书单与笔记'}.json`,
    JSON.stringify(data),
    'application/json;charset=utf-8'
  );
  toast('备份文件已导出');
}

export async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'shuwu' || !Array.isArray(data.books)) {
    throw new Error('这不是有效的书屋备份文件');
  }

  // Read existing snapshots upfront before any writes
  const [existingBooks, existingLists, existingSessions] = await Promise.all([
    dbAll('books'),
    dbAll('lists').catch(() => []),
    dbAll('sessions').catch(() => []),
  ]);

  const byId = new Map(existingBooks.map(b => [b.id, b]));
  const byTitle = new Map();
  for (const b of existingBooks) {
    const key = (b.title || '').trim().toLowerCase();
    if (key && !byTitle.has(key)) byTitle.set(key, b);
  }

  const listById = new Map(existingLists.map(l => [l.id, l]));
  const listByName = new Map();
  for (const l of existingLists) {
    const key = (l.name || '').trim().toLowerCase();
    if (key && !listByName.has(key)) listByName.set(key, l);
  }

  const sessionByDate = new Map(existingSessions.map(s => [s.date, s]));

  const idMap = new Map();
  const incomingContentIds = new Set((data.content || []).map(c => c && c.id).filter(Boolean));
  let created = 0;
  let merged = 0;

  const booksToPut = [];
  for (const raw of data.books) {
    if (!raw || !raw.id) continue;
    const titleKey = (raw.title || '').trim().toLowerCase();
    const match = byId.get(raw.id) || (titleKey ? byTitle.get(titleKey) : null);
    const targetId = match ? match.id : safeId(raw.id);
    idMap.set(raw.id, targetId);

    const hasIncomingContent = incomingContentIds.has(raw.id);
    const hasLocalContent = match ? !!(await dbGet('content', targetId)) : false;

    let finalBook;
    if (match) {
      merged++;
      const incomingNewer = (raw.updated || 0) >= (match.updated || 0);
      finalBook = incomingNewer
        ? {
            ...match,
            ...raw,
            id: targetId,
            cover: raw.cover || match.cover || '',
            notes: raw.notes || match.notes || '',
            intro: raw.intro || match.intro || '',
            readSec: Math.max(match.readSec || 0, raw.readSec || 0),
            readCount: Math.max(match.readCount || 0, raw.readCount || 0),
          }
        : {
            ...raw,
            ...match,
            id: targetId,
            cover: match.cover || raw.cover || '',
            notes: match.notes || raw.notes || '',
            intro: match.intro || raw.intro || '',
            readSec: Math.max(match.readSec || 0, raw.readSec || 0),
            readCount: Math.max(match.readCount || 0, raw.readCount || 0),
          };
      finalBook.hasFile = hasIncomingContent || hasLocalContent;
    } else {
      created++;
      finalBook = { ...raw, id: targetId };
      if (finalBook.hasFile && !hasIncomingContent && !hasLocalContent) {
        finalBook.hasFile = false;
      }
    }
    finalBook.cover = safeImageUrl(finalBook.cover);
    finalBook.status = safeStatus(finalBook.status);
    booksToPut.push(finalBook);
  }

  const contentToPut = [];
  for (const c of data.content || []) {
    if (!c || !c.id) continue;
    const mappedId = resolveSafeRef(idMap, c.id);
    if (!mappedId) continue;
    const safeChapters = Array.isArray(c.chapters)
      ? c.chapters.map(ch => ({
          title: String(ch?.title || '').slice(0, 80),
          html: sanitizeChapterHtml(ch?.html || ''),
          vol: typeof ch?.vol === 'number' ? ch.vol : -1,
        }))
      : [];
    const safeVols = Array.isArray(c.vols) ? c.vols.map(v => String(v || '').slice(0, 80)) : [];
    contentToPut.push({ id: mappedId, chapters: safeChapters, vols: safeVols });
  }

  const marksToPut = [];
  for (const m of data.marks || []) {
    if (!m || !m.id) continue;
    const mappedBookId = resolveSafeRef(idMap, m.bookId);
    if (!mappedBookId) continue;
    marksToPut.push({
      ...m,
      id: safeId(m.id),
      bookId: mappedBookId,
      type: m.type === 'bm' ? 'bm' : 'ex',
      color: safeColor(m.color),
    });
  }

  // Smart merge booklists by ID or normalized name, unioning bookIds
  const listsToPut = [];
  const mergedListMap = new Map();
  for (const l of data.lists || []) {
    if (!l || !l.id) continue;
    const nameKey = (l.name || '').trim().toLowerCase();
    const match =
      mergedListMap.get(l.id) ||
      listById.get(l.id) ||
      (nameKey ? listByName.get(nameKey) : null);
    const targetId = match ? match.id : safeId(l.id);
    const mappedIncoming = (l.bookIds || []).map(bid => resolveSafeRef(idMap, bid)).filter(Boolean);
    const unionBooks = Array.from(new Set([...(match?.bookIds || []), ...mappedIncoming]));
    const incomingNewer = !match || (l.updated || 0) >= (match.updated || 0);
    const finalList = match
      ? {
          ...(incomingNewer ? match : l),
          ...(incomingNewer ? l : match),
          id: targetId,
          cover: safeImageUrl((incomingNewer ? l.cover : match.cover) || match.cover || l.cover),
          desc: (incomingNewer ? l.desc : match.desc) || match.desc || l.desc || '',
          bookIds: unionBooks,
          updated: Math.max(match.updated || 0, l.updated || 0, Date.now()),
        }
      : {
          ...l,
          id: targetId,
          cover: safeImageUrl(l.cover),
          bookIds: unionBooks,
        };
    mergedListMap.set(targetId, finalList);
    if (nameKey) listByName.set(nameKey, finalList);
  }
  for (const fl of mergedListMap.values()) listsToPut.push(fl);

  const notesToPut = [];
  for (const n of data.notes || []) {
    if (!n || !n.id) continue;
    const mappedBookId = resolveSafeRef(idMap, n.bookId);
    notesToPut.push({ ...n, id: safeId(n.id), bookId: mappedBookId });
  }

  const sessionsToPut = [];
  for (const s of data.sessions || []) {
    if (!s || typeof s.date !== 'string' || !SAFE_DATE_RE.test(s.date)) continue;
    const local = sessionByDate.get(s.date);
    const booksMap = { ...(local?.books || {}) };
    for (const [bid, sec] of Object.entries(s.books || {})) {
      const mappedId = resolveSafeRef(idMap, bid);
      if (!mappedId) continue;
      booksMap[mappedId] = Math.max(booksMap[mappedId] || 0, Number(sec) || 0);
    }
    const sumFromBooks = Object.values(booksMap).reduce((a, b) => a + b, 0);
    const seconds = Math.max(local?.seconds || 0, s.seconds || 0, sumFromBooks);
    const mergedSession = { date: s.date, seconds, books: booksMap };
    sessionByDate.set(s.date, mergedSession);
    sessionsToPut.push(mergedSession);
  }

  const metaToPut = [];
  for (const kv of data.meta || []) {
    if (kv && kv.key && kv.key !== 'prefs') metaToPut.push(kv);
  }

  // Commit all restored data atomically in a single IndexedDB transaction
  await tx(
    ['books', 'content', 'marks', 'lists', 'notes', 'sessions', 'meta'],
    'readwrite',
    ([booksSt, contentSt, marksSt, listsSt, notesSt, sessionsSt, metaSt]) => {
      for (const b of booksToPut) booksSt.put(b);
      for (const c of contentToPut) contentSt.put(c);
      for (const m of marksToPut) marksSt.put(m);
      for (const l of listsToPut) listsSt.put(l);
      for (const n of notesToPut) notesSt.put(n);
      for (const s of sessionsToPut) sessionsSt.put(s);
      for (const kv of metaToPut) metaSt.put(kv);
    }
  );

  invalidateSearchIndex();
  await loadAll();
  await loadGoals();
  triggerRender();
  toast(`已恢复：新增 ${created} 本，合并 ${merged} 本`);
}

export async function handleBackupFile(file) {
  if (!file) return;
  try {
    await importBackup(file);
  } catch (err) {
    await uiAlert('恢复失败：' + (err.message || err), '备份恢复失败');
  }
}
