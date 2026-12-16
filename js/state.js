import { dbAll, getDB, metaGet, metaPut } from './db.js';

export const APP_VER = '2.0.2';

export const STATUS = { want: '想读', reading: '在读', done: '读过' };

export const HL_COLORS = [
  { id: 'amber', name: '暖黄', hex: '#E8C55B' },
  { id: 'sage', name: '松绿', hex: '#6DA378' },
  { id: 'sky', name: '晴蓝', hex: '#629DD2' },
  { id: 'rose', name: '柔粉', hex: '#D9858A' },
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

export function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

export function relativeDate(ts) {
  if (!ts) return '';
  const diff = Math.floor((Date.now() - ts) / 86400000);
  if (diff <= 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff < 7) return `${diff} 天前`;
  if (diff < 30) return `${Math.floor(diff / 7)} 周前`;
  if (diff < 365) return `${Math.floor(diff / 30)} 个月前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

export function plainLen(html) {
  return (html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, '').length || 0;
}

export function formatChars(n) {
  if (!n) return '0 字';
  if (n >= 10000) return (n / 10000).toFixed(1) + ' 万字';
  return n + ' 字';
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

export function formatDurationShort(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${(m / 60).toFixed(1)}h`;
}

export function tagsOf(str) {
  return String(str || '')
    .split(/[,，;；、\s]+/)
    .map(t => t.trim())
    .filter(Boolean);
}

export function hashStr(str) {
  let h = 0;
  for (const ch of String(str || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

/* ---------- Artistic Literary Book Cover Generator (Pure SVG/CSS) ---------- */

const COVER_THEMES = [
  {
    id: 'mist',
    bg: '#EBE6D7',
    ink: '#24352A',
    sub: '#627265',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <path d="M0 165 Q48 122 96 154 T180 144 L180 240 L0 240 Z" fill="#8AA68D" opacity=".55"/>
      <path d="M0 188 Q62 152 124 182 T180 174 L180 240 L0 240 Z" fill="#52745A" opacity=".82"/>
      <path d="M0 210 Q74 184 180 206 L180 240 L0 240 Z" fill="#2D4A38"/>
      <circle cx="138" cy="54" r="14" fill="#D5B578" opacity=".45"/>
    </svg>`,
  },
  {
    id: 'pine',
    bg: '#E8E3D5',
    ink: '#253429',
    sub: '#677469',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <path d="M0 178 Q45 142 90 170 T180 162 L180 240 L0 240 Z" fill="#6F8C74" opacity=".6"/>
      <path d="M24 240 L52 156 L80 240 Z" fill="#3B5B45" opacity=".78"/>
      <path d="M92 240 L126 144 L160 240 Z" fill="#2E4A37" opacity=".88"/>
      <rect x="14" y="14" width="152" height="212" rx="2" fill="none" stroke="#3B5B45" stroke-opacity=".18"/>
    </svg>`,
  },
  {
    id: 'ochre',
    bg: '#EFE7D6',
    ink: '#3A2E21',
    sub: '#7D6A54',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <path d="M0 162 C55 140, 125 186, 180 156 L180 240 L0 240 Z" fill="#C9A574" opacity=".46"/>
      <path d="M0 194 C60 170, 120 212, 180 186 L180 240 L0 240 Z" fill="#9E7447" opacity=".68"/>
      <line x1="22" y1="112" x2="158" y2="112" stroke="#9E7447" stroke-opacity=".28"/>
      <circle cx="90" cy="148" r="22" fill="none" stroke="#9E7447" stroke-opacity=".3"/>
    </svg>`,
  },
  {
    id: 'night',
    bg: '#23343E',
    ink: '#F2ECE0',
    sub: '#A7B8BF',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <circle cx="136" cy="52" r="11" fill="#F2DFB6" opacity=".85"/>
      <circle cx="38" cy="64" r="1.5" fill="#F2ECE0" opacity=".7"/>
      <circle cx="72" cy="42" r="1.2" fill="#F2ECE0" opacity=".6"/>
      <circle cx="110" cy="78" r="1.3" fill="#F2ECE0" opacity=".5"/>
      <path d="M0 178 Q52 150 110 176 T180 166 L180 240 L0 240 Z" fill="#18252D"/>
      <path d="M0 202 Q90 182 180 200 L180 240 L0 240 Z" fill="#3B5C66" opacity=".45"/>
    </svg>`,
  },
  {
    id: 'botanical',
    bg: '#ECE9DC',
    ink: '#29392D',
    sub: '#6A786C',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <path d="M126 240 C122 182, 134 148, 152 118" fill="none" stroke="#4D6E55" stroke-width="2" opacity=".7"/>
      <ellipse cx="144" cy="142" rx="16" ry="7" transform="rotate(-32 144 142)" fill="#7EA082" opacity=".65"/>
      <ellipse cx="122" cy="164" rx="18" ry="7" transform="rotate(25 122 164)" fill="#587A5E" opacity=".65"/>
      <ellipse cx="140" cy="188" rx="15" ry="6" transform="rotate(-20 140 188)" fill="#8CAB8E" opacity=".55"/>
      <rect x="0" y="210" width="180" height="30" fill="#4D6E55" opacity=".2"/>
    </svg>`,
  },
  {
    id: 'linen',
    bg: '#EAE5DA',
    ink: '#2E2B26',
    sub: '#746D63',
    art: `<svg viewBox="0 0 180 240" preserveAspectRatio="none" class="cv-art" aria-hidden="true">
      <rect x="14" y="14" width="152" height="212" rx="2" fill="none" stroke="#8C7E6B" stroke-opacity=".35"/>
      <rect x="20" y="20" width="140" height="200" rx="1" fill="none" stroke="#8C7E6B" stroke-opacity=".18"/>
      <path d="M0 198 L180 176 L180 240 L0 240 Z" fill="#5D7362" opacity=".32"/>
      <path d="M0 212 L180 196 L180 240 L0 240 Z" fill="#3B5343" opacity=".48"/>
    </svg>`,
  },
];

export function coverThemeOf(book) {
  const h = hashStr(book?.title || book?.id || '');
  return COVER_THEMES[h % COVER_THEMES.length];
}

export function coverStyle(book) {
  const th = coverThemeOf(book);
  return `background:${th.bg};color:${th.ink};--cv-sub:${th.sub}`;
}

export function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  return /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s) ? s : '';
}

export function safeStatus(st) {
  return STATUS[st] ? st : 'want';
}

export function safeColor(c) {
  return HL_COLORS.some(x => x.id === c) ? c : 'amber';
}

export function renderBookCoverInner(book, compact = false) {
  const safeCover = safeImageUrl(book.cover);
  if (safeCover) {
    return `<img class="cvi" src="${esc(safeCover)}" alt="">`;
  }
  const th = coverThemeOf(book);
  return `${th.art}<div class="cv-tx${compact ? ' sm' : ''}">
    <div class="cv-t">${esc(book.title || '未命名')}</div>
    ${!compact && book.author ? `<div class="cv-a">${esc(book.author)}</div>` : ''}
  </div>`;
}

/* ---------- Download & Markdown Export ---------- */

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
  if (book.readCount) s += '- 阅读次数：' + book.readCount + ' 次\n';
  s += '- 导出时间：' + new Date().toLocaleString('zh-CN') + '\n\n---\n\n';
  if (book.notes && book.notes.trim()) {
    s += '## 书评 / 读后感\n\n' + book.notes.trim() + '\n\n---\n\n';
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
      if (m.type === 'bm') s += '- 🔖 书签\n\n';
      else s += '> ' + String(m.text || '').replace(/\n+/g, '\n> ') + '\n\n';
      if (m.note) s += '**想法**：' + m.note.trim() + '\n\n';
    });
  }
  return s;
}

export function mdForNotesBundle(items, title = '书屋摘录与笔记合集') {
  let s = `# ${title}\n\n- 导出时间：${new Date().toLocaleString('zh-CN')}\n- 共 ${items.length} 条记录\n\n---\n\n`;
  for (const it of items) {
    if (it.kind === 'note') {
      s += `## ${it.title || '无题随笔'}\n\n`;
      if (it.tags) s += `标签：${it.tags}\n\n`;
      s += `${it.body || ''}\n\n---\n\n`;
    } else {
      s += `### 《${it.bookTitle || '未知书籍'}》${it.chTitle ? ' · ' + it.chTitle : ''}\n\n`;
      s += `> ${String(it.text || '').replace(/\n+/g, '\n> ')}\n\n`;
      if (it.note) s += `**想法**：${it.note.trim()}\n\n`;
      s += `_${new Date(it.created).toLocaleDateString('zh-CN')}_\n\n---\n\n`;
    }
  }
  return s;
}

/* ---------- Shared App State & Navigation ---------- */

export const state = {
  books: [],
  marks: [],
  markCount: {},
  sessions: [],
  lists: [],
  notes: [],
  view: 'home',       // 'home' | 'shelf' | 'book' | 'list' | 'notes' | 'stats' | 'settings'
  prevView: 'shelf',
  activeBookId: null,
  activeListId: null,
  focusNoteId: null,
  shelfTab: 'all',    // 'all' | 'lists' | 'reading' | 'done' | 'want'
  settingsTab: 'look', // 'look' | 'data' | 'about'
  query: '',
  goal: 12,
  dailyGoalMin: 30,
  dailyQuoteOffset: 0,
  hasSampleSeed: false,
  prefs: {
    appTheme: 'forest', // 'forest' | 'ink' | 'night' | 'auto'
    density: 'normal',  // 'cozy' | 'normal' | 'compact'
    fs: 19,
    lh: 1.9,
    pg: 0.9,
    pad: 0.065,
    ff: 'song',
    th: 'sepia',
    mode: 'scroll',
    spread: 'auto',
    sideToc: false,
    sideNotes: false,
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

export function applyAppAppearance() {
  const root = document.documentElement;
  let th = state.prefs.appTheme || 'forest';
  if (th === 'auto') {
    th = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'forest';
  }
  root.dataset.theme = th;
  root.dataset.density = state.prefs.density || 'normal';
  const metaTheme = $('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', th === 'night' ? '#161C18' : th === 'ink' ? '#25313D' : '#24382C');
  }
}

export async function loadAll() {
  state.books = (await dbAll('books')).sort(
    (a, b) => (b.lastReadAt || b.updated || b.created || 0) - (a.lastReadAt || a.updated || a.created || 0)
  );
  try {
    state.marks = (await dbAll('marks')).sort((a, b) => (b.created || 0) - (a.created || 0));
    state.markCount = {};
    state.marks.forEach(m => {
      state.markCount[m.bookId] = (state.markCount[m.bookId] || 0) + 1;
    });
  } catch (e) {
    state.marks = [];
    state.markCount = {};
  }
  try {
    state.sessions = await dbAll('sessions');
  } catch (e) {
    state.sessions = [];
  }
  try {
    state.lists = (await dbAll('lists')).sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
  } catch (e) {
    state.lists = [];
  }
  try {
    state.notes = (await dbAll('notes')).sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
  } catch (e) {
    state.notes = [];
  }
}

export async function loadGoals() {
  try {
    const g = await metaGet('goal');
    state.goal = g !== undefined ? Number(g) || 0 : 12;
  } catch (e) {
    state.goal = 12;
  }
  try {
    const dg = await metaGet('dailyGoalMin');
    state.dailyGoalMin = dg !== undefined ? Math.max(5, Number(dg) || 30) : 30;
  } catch (e) {
    state.dailyGoalMin = 30;
  }
  try {
    state.hasSampleSeed = Boolean(await metaGet('sampleSeed'));
  } catch (e) {
    state.hasSampleSeed = false;
  }
}

export function bumpMark(bookId, delta) {
  state.markCount[bookId] = Math.max(0, (state.markCount[bookId] || 0) + delta);
}

/* ---------- Navigation Helper ---------- */

let renderFn = () => {};
export function setRenderer(fn) {
  renderFn = fn;
}
export function triggerRender() {
  renderFn();
}

export function navigate(view, opts = {}) {
  if (view === 'book' && opts.bookId) {
    if (state.view !== 'book') state.prevView = state.view;
    state.activeBookId = opts.bookId;
  } else if (view === 'list' && opts.listId) {
    if (state.view !== 'list') state.prevView = state.view;
    state.activeListId = opts.listId;
  }
  if (opts.shelfTab) state.shelfTab = opts.shelfTab;
  if (opts.settingsTab) state.settingsTab = opts.settingsTab;
  if (opts.noteId) state.focusNoteId = opts.noteId;
  state.view = view;
  renderFn();
  const main = $('#mainWrap');
  if (main) main.scrollTop = 0;
  window.scrollTo(0, 0);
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
