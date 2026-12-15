import { dbAll, dbGet, dbPut } from './db.js';
import { loadSampleBookAndOpen } from './shelf.js';
import {
  $, APP_VER, downloadText, loadAll, loadGoal, state, today, toast, triggerRender, uiAlert,
} from './state.js';

export function renderData() {
  const sw = location.protocol.startsWith('http') && 'serviceWorker' in navigator;
  const marks = Object.keys(state.markCount).reduce((a, k) => a + state.markCount[k], 0);
  const days = (state.sessions || []).filter(s => (s.seconds || 0) > 0).length;

  $('#main').innerHTML = `
    <div style="font-family:'Songti SC','Noto Serif CJK SC',serif;font-size:21px;margin:4px 0 14px">备份与设置</div>

    <div class="panel">
      <h4>本地存储概览</h4>
      所有电子书、阅读进度、高亮批注、笔记和阅读时长都只保存在<b>当前设备的浏览器 IndexedDB</b> 中，不上传到任何服务器。
      <div class="muted" id="usage" style="margin-top:10px;font-size:11.5px">${state.books.length} 本书 · ${marks} 条标记 · ${days} 天阅读记录</div>
      <div style="height:3px;background:var(--line);border-radius:3px;margin-top:8px;overflow:hidden">
        <i id="usageBar" style="display:block;height:100%;width:0;background:var(--accent2);transition:width .3s ease"></i>
      </div>
    </div>

    <div class="panel">
      <h4>导出与智能恢复</h4>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="btn primary" id="expAll">导出完整备份（含电子书与统计）</button>
        <div style="display:flex;gap:8px">
          <button class="btn" id="expMeta" style="flex:1">只导出书单与摘录</button>
          <button class="btn" id="impB" style="flex:1">从备份恢复</button>
        </div>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">恢复时自动按 ID 与书名智能合并（避免多设备重复导入产生重名书），兼容旧版 v1.x 备份文件。</div>
    </div>

    <div class="panel">
      <h4>离线可用与体验</h4>
      ${
        sw
          ? '已启用 Service Worker 离线缓存：首次打开后断网也能正常阅读，新版发布时会自动提示更新。'
          : '当前环境不支持离线缓存，但本地阅读与数据存储不受影响。'
      }
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn sm" id="loadSampleBtn">放入内置示例书</button>
      </div>
      <div class="muted" style="margin-top:8px;font-size:11.5px">手机端建议通过浏览器「添加到主屏幕」作为独立 App 使用，存储更持久。</div>
    </div>

    <div class="panel">
      <h4>关于书屋</h4>
      书屋 v${APP_VER} · 零依赖原生 ES Modules 架构
      <div class="muted" style="margin-top:6px;font-size:11.5px">Local-First 离线私人图书馆 · 不追踪、不联网、数据完全归你所有</div>
    </div>

    <div class="muted" style="text-align:center;margin:24px 0;font-size:10.5px">数据永远不会离开这台设备</div>`;

  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage
      .estimate()
      .then(e => {
        const mb = (e.usage || 0) / 1048576;
        const refMb = Math.max(50, Math.min(500, (e.quota || 0) / 1048576));
        const u = $('#usage');
        const bar = $('#usageBar');
        if (u) {
          u.textContent = `${state.books.length} 本书 · ${marks} 条标记 · ${days} 天阅读记录 · 已用 ${mb.toFixed(1)} MB`;
        }
        if (bar) bar.style.width = Math.min(100, Math.max(2, (mb / refMb) * 100)).toFixed(1) + '%';
      })
      .catch(() => {});
  }

  $('#expAll').onclick = () => exportData(true);
  $('#expMeta').onclick = () => exportData(false);
  $('#impB').onclick = () => $('#backupIn').click();
  $('#loadSampleBtn').onclick = () => loadSampleBookAndOpen(false);
}

export async function exportData(withContent) {
  const data = {
    app: 'shuwu',
    version: 3,
    appVer: APP_VER,
    exported: new Date().toISOString(),
    books: await dbAll('books'),
    marks: await dbAll('marks'),
    sessions: await dbAll('sessions'),
  };
  if (withContent) {
    data.content = await dbAll('content');
    data.meta = await dbAll('meta');
  }
  downloadText(
    `书屋备份-${today()}${withContent ? '' : '-书单'}.json`,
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

  const existingBooks = await dbAll('books');
  const byId = new Map(existingBooks.map(b => [b.id, b]));
  const byTitle = new Map();
  for (const b of existingBooks) {
    const key = (b.title || '').trim().toLowerCase();
    if (key && !byTitle.has(key)) byTitle.set(key, b);
  }

  // Map incoming book IDs to resolved local IDs (smart merge by ID or normalized title)
  const idMap = new Map();
  const incomingContentIds = new Set((data.content || []).map(c => c.id));
  let created = 0;
  let merged = 0;

  for (const raw of data.books) {
    if (!raw || !raw.id) continue;
    const titleKey = (raw.title || '').trim().toLowerCase();
    const match = byId.get(raw.id) || (titleKey ? byTitle.get(titleKey) : null);
    const targetId = match ? match.id : raw.id;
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
            readSec: Math.max(match.readSec || 0, raw.readSec || 0),
          }
        : {
            ...raw,
            ...match,
            id: targetId,
            cover: match.cover || raw.cover || '',
            notes: match.notes || raw.notes || '',
            readSec: Math.max(match.readSec || 0, raw.readSec || 0),
          };
      finalBook.hasFile = hasIncomingContent || hasLocalContent;
    } else {
      created++;
      finalBook = { ...raw, id: targetId };
      if (finalBook.hasFile && !hasIncomingContent && !hasLocalContent) {
        finalBook.hasFile = false;
      }
    }
    await dbPut('books', finalBook);
  }

  for (const c of data.content || []) {
    if (!c || !c.id) continue;
    const mappedId = idMap.get(c.id) || c.id;
    await dbPut('content', { ...c, id: mappedId });
  }

  for (const m of data.marks || []) {
    if (!m || !m.id) continue;
    const mappedBookId = idMap.get(m.bookId) || m.bookId;
    await dbPut('marks', { ...m, bookId: mappedBookId });
  }

  // Idempotent merge for daily reading sessions (takes max per book/date)
  for (const s of data.sessions || []) {
    if (!s || !s.date) continue;
    const local = await dbGet('sessions', s.date);
    const booksMap = { ...(local?.books || {}) };
    for (const [bid, sec] of Object.entries(s.books || {})) {
      const mappedId = idMap.get(bid) || bid;
      booksMap[mappedId] = Math.max(booksMap[mappedId] || 0, Number(sec) || 0);
    }
    const sumFromBooks = Object.values(booksMap).reduce((a, b) => a + b, 0);
    const seconds = Math.max(local?.seconds || 0, s.seconds || 0, sumFromBooks);
    await dbPut('sessions', { date: s.date, seconds, books: booksMap });
  }

  for (const kv of data.meta || []) {
    if (kv && kv.key && kv.key !== 'prefs') await dbPut('meta', kv);
  }

  await loadAll();
  await loadGoal();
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
