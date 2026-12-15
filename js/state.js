import { dbAll, getDB, metaGet, metaPut } from './db.js';

export const APP_VER = '2.0.0';

export const STATUS = { want: '想读', reading: '在读', done: '读过' };

export const HL_COLORS = [
  { id: 'amber', name: '琥珀', hex: '#E8B84B' },
  { id: 'sage', name: '苔绿', hex: '#6BA375' },
  { id: 'sky', name: '晴蓝', hex: '#5D9BD5' },
  { id: 'rose', name: '胭脂', hex: '#D97B7E' },
];

export const COVERS = [
  ['#2B3A55', '#41557A'],
  ['#7A3B2E', '#A5543F'],
  ['#3E5C45', '#5A8064'],
  ['#5B4A7A', '#7C68A3'],
  ['#8A6A2F', '#B38B42'],
  ['#2F5D6B', '#43808F'],
  ['#6B2F4A', '#93456A'],
  ['#444444', '#666666'],
];

export const $ = sel => document.querySelector(sel);
export const $$ = sel => Array.from(document.querySelectorAll(sel));

export const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function today(d = new Date()) {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

export function coverStyle(b) {
  let h = 0;
  for (const c of b.title || '') h = (h * 31 + c.codePointAt(0)) >>> 0;
  const [a, z] = COVERS[h % COVERS.length];
  return `background:linear-gradient(160deg,${a},${z})`;
}

export function plainLen(html) {
  return (html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, '').length || 0;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return s > 0 ? '不到 1 分钟' : '0 分钟';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h} 小时 ${rem} 分钟` : `${h} 小时`;
}

export function downloadText(name, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export function mdForBook(book, marks) {
  let s = '# 《' + book.title + '》摘录与笔记\n\n';
  if (book.author) s += '- 作者：' + book.author + '\n';
  if (book.rating) s += '- 我的评分：' + '★'.repeat(book.rating) + '\n';
  if (book.readSec) s += '- 累计阅读：' + formatDuration(book.readSec) + '\n';
  s += '- 导出时间：' + new Date().toLocaleString('zh-CN') + '\n\n---\n\n';
  if (book.notes && book.notes.trim()) {
    s += '## 书评 / 总笔记\n\n' + book.notes.trim() + '\n\n---\n\n';
  }
  const groups = new Map();
  marks.forEach(m => {
    const k = m.chTitle || '未分章';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(m);
  });
  for (const [k, arr] of groups) {
    s += '## ' + k + '\n\n';
    arr.forEach(m => {
      if (m.type === 'bm') {
        s += '- 🔖 书签\n\n';
      } else {
        s += '> ' + String(m.text || '').replace(/\n+/g, '\n> ') + '\n\n';
      }
      if (m.note) s += '**想法**：' + m.note.trim() + '\n\n';
    });
  }
  return s;
}

/* ---------- Shared App State ---------- */

export const state = {
  books: [],
  markCount: {},
  sessions: [],
  view: 'shelf',
  query: '',
  goal: 0,
  prefs: {
    fs: 19,
    lh: 1.9,
    pg: 0.9,
    pad: 0.065,
    ff: 'song',
    th: 'sepia',
    mode: 'scroll',
    spread: 'auto', // 'auto' (dual column on >=920px) | 'single'
    filter: 'all',
    sort: 'recent',
    view: 'grid',
    tag: '',
  },
};

try {
  Object.assign(state.prefs, JSON.parse(localStorage.getItem('shuwu-prefs') || '{}'));
} catch (e) {}

let metaTimer = 0;
export function savePrefs() {
  try {
    localStorage.setItem('shuwu-prefs', JSON.stringify(state.prefs));
  } catch (e) {}
  clearTimeout(metaTimer);
  metaTimer = setTimeout(() => {
    if (getDB()) metaPut('prefs', state.prefs).catch(() => {});
  }, 600);
}

export async function syncPrefsFromDB() {
  try {
    const saved = await metaGet('prefs');
    if (saved && typeof saved === 'object') Object.assign(state.prefs, saved);
  } catch (e) {}
}

export async function loadAll() {
  state.books = (await dbAll('books')).sort(
    (a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0)
  );
  try {
    state.markCount = {};
    (await dbAll('marks')).forEach(m => {
      state.markCount[m.bookId] = (state.markCount[m.bookId] || 0) + 1;
    });
  } catch (e) {
    state.markCount = {};
  }
  try {
    state.sessions = await dbAll('sessions');
  } catch (e) {
    state.sessions = [];
  }
}

export async function loadGoal() {
  try {
    state.goal = Number(await metaGet('goal')) || 0;
  } catch (e) {
    state.goal = 0;
  }
}

export function bumpMark(bookId, delta) {
  state.markCount[bookId] = Math.max(0, (state.markCount[bookId] || 0) + delta);
}

/* ---------- Toast ---------- */

let toastTimer = 0;
export function toast(msg, duration = 2400) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

/* ---------- Custom Accessible Modal (Replaces alert/confirm) ---------- */

export function uiDialog({
  title = '提示',
  message = '',
  html = '',
  confirmText = '确定',
  cancelText = '',
  danger = false,
} = {}) {
  return new Promise(resolve => {
    const dlg = $('#confirmDlg');
    const body = $('#confirmBody');
    if (!dlg || !body) {
      resolve(cancelText ? window.confirm(message || title) : (window.alert(message || title), true));
      return;
    }
    body.innerHTML = `
      <h3 class="cdlg-title">${esc(title)}</h3>
      <div class="cdlg-msg">${html || esc(message).replace(/\n/g, '<br>')}</div>
      <div class="acts">
        ${cancelText ? `<button class="btn" id="cdCancel">${esc(cancelText)}</button>` : ''}
        <button class="btn ${danger ? 'danger-solid' : 'primary'}" id="cdOk">${esc(confirmText)}</button>
      </div>`;
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      dlg.removeEventListener('cancel', onCancel);
      dlg.removeEventListener('click', onBackdrop);
      if (dlg.open) dlg.close();
      resolve(val);
    };
    const onCancel = e => {
      e.preventDefault();
      finish(false);
    };
    const onBackdrop = e => {
      if (e.target === dlg) finish(false);
    };
    dlg.addEventListener('cancel', onCancel);
    dlg.addEventListener('click', onBackdrop);
    $('#cdOk').onclick = () => finish(true);
    if ($('#cdCancel')) $('#cdCancel').onclick = () => finish(false);
    dlg.showModal();
    $('#cdOk').focus();
  });
}

export function uiAlert(message, title = '提示') {
  return uiDialog({ title, message, confirmText: '知道了' });
}

export function uiConfirm(message, { title = '请确认', confirmText = '确定', cancelText = '取消', danger = false } = {}) {
  return uiDialog({ title, message, confirmText, cancelText, danger });
}

/* ---------- Render hook registration ---------- */

let renderFn = () => {};
export function setRenderer(fn) {
  renderFn = fn;
}
export function triggerRender() {
  renderFn();
}
