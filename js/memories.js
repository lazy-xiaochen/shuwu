import { dbPut } from './db.js';
import { hashStr, state, today } from './state.js';

/**
 * Pure local Reading Memories & Daily Quote engine (Zero AI).
 * Derives meaningful, literary reading memories from real local history:
 *  1) 往年今日 (On this day in a previous year — sessions or marks)
 *  2) 久未回顾的摘录 (Highlights unreviewed for >= 30 days)
 *  3) 旧书重温 (Books finished >= 30 days ago)
 *  4) 近期留痕 (Fallback warm memory for newer libraries)
 */

export function getDailyQuote(offset = 0) {
  const quotes = state.marks.filter(m => m.type === 'ex' && (m.text || '').trim().length >= 8);
  if (!quotes.length) return null;
  const seed = hashStr(today()) + offset;
  const mark = quotes[Math.abs(seed) % quotes.length];
  const book = state.books.find(b => b.id === mark.bookId);
  return { mark, book };
}

export function getReadingMemories(limit = 3) {
  const now = new Date();
  const todayMD = today(now).slice(5); // MM-DD
  const curYear = now.getFullYear();
  const bookMap = new Map(state.books.map(b => [b.id, b]));
  const memories = [];
  const usedKeys = new Set();

  // 1. 往年今日：历史上的今天读过的书或留下的摘录
  for (const s of state.sessions || []) {
    if (!s?.date || s.date.slice(5) !== todayMD) continue;
    const yr = parseInt(s.date.slice(0, 4), 10);
    if (!yr || yr >= curYear) continue;
    const diffY = curYear - yr;
    const topBookId = Object.entries(s.books || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    const book = topBookId ? bookMap.get(topBookId) : null;
    if (book && !usedKeys.has('y-' + book.id)) {
      usedKeys.add('y-' + book.id);
      memories.push({
        kind: 'anniversary-book',
        badge: `${diffY} 年前的今天`,
        headline: `${diffY} 年前的今天，你正在阅读《${book.title}》`,
        detail: `那天你静心阅读了约 ${Math.max(1, Math.round((s.seconds || 0) / 60))} 分钟。`,
        book,
        date: s.date,
      });
    }
  }

  for (const m of state.marks || []) {
    if (m.type !== 'ex' || !m.created) continue;
    const d = new Date(m.created);
    const md = today(d).slice(5);
    const yr = d.getFullYear();
    if (md === todayMD && yr < curYear) {
      const diffY = curYear - yr;
      const book = bookMap.get(m.bookId);
      if (!usedKeys.has('ym-' + m.id)) {
        usedKeys.add('ym-' + m.id);
        memories.push({
          kind: 'anniversary-mark',
          badge: `${diffY} 年前的今天`,
          headline: `你在${book ? `《${book.title}》` : '书页'}中留下过这段摘录`,
          quote: m.text,
          note: m.note,
          mark: m,
          book,
          date: today(d),
        });
      }
    }
  }

  // 2. 久未回顾的摘录（超过 30 天未回顾）
  const staleMarks = (state.marks || [])
    .filter(m => m.type === 'ex' && m.text)
    .map(m => {
      const refTs = m.lastReviewedAt || m.created || Date.now();
      const days = Math.floor((Date.now() - refTs) / 86400000);
      return { m, days };
    })
    .filter(x => x.days >= 30)
    .sort((a, b) => b.days - a.days);

  for (const { m, days } of staleMarks) {
    if (memories.length >= limit) break;
    if (usedKeys.has('ym-' + m.id)) continue;
    const book = bookMap.get(m.bookId);
    const span = days >= 365 ? `${Math.floor(days / 365)} 年` : days >= 60 ? `${Math.floor(days / 30)} 个月` : `${days} 天`;
    usedKeys.add('sm-' + m.id);
    memories.push({
      kind: 'stale-mark',
      badge: '久未重温',
      headline: `这段文字已经有 ${span} 没有回顾了`,
      quote: m.text,
      note: m.note,
      mark: m,
      book,
      date: today(new Date(m.created)),
    });
  }

  // 3. 旧书重温（读完超过 30 天的书）
  const oldFinished = state.books
    .filter(b => b.status === 'done' && b.finish)
    .map(b => ({ b, days: Math.floor((Date.now() - new Date(b.finish).getTime()) / 86400000) }))
    .filter(x => x.days >= 30)
    .sort((a, b) => b.days - a.days);

  for (const { b, days } of oldFinished) {
    if (memories.length >= limit) break;
    if (usedKeys.has('y-' + b.id)) continue;
    const span = days >= 365 ? `${Math.floor(days / 365)} 年` : `${Math.floor(days / 30)} 个月`;
    const cnt = state.markCount[b.id] || 0;
    memories.push({
      kind: 'old-book',
      badge: '旧书回响',
      headline: `距离读完《${b.title}》已经过去 ${span}`,
      detail: cnt ? `当年你曾在这本书里留下 ${cnt} 条摘录与批注，不妨翻开重温。` : '翻开书页，看看当时的读后感吧。',
      book: b,
      date: b.finish,
    });
  }

  // 4. Fallback for fresh libraries: highlight earliest mark with warm framing
  if (!memories.length && state.marks.length) {
    const oldest = state.marks
      .filter(m => m.type === 'ex' && m.text)
      .slice()
      .sort((a, b) => (a.created || 0) - (b.created || 0))[0];
    if (oldest) {
      const book = bookMap.get(oldest.bookId);
      memories.push({
        kind: 'recent-mark',
        badge: '书页留痕',
        headline: `你曾在${book ? `《${book.title}》` : '书屋'}中珍藏过这句话`,
        quote: oldest.text,
        note: oldest.note,
        mark: oldest,
        book,
        date: today(new Date(oldest.created)),
      });
    }
  }

  return memories.slice(0, limit);
}

export async function markMemoryReviewed(mark) {
  if (!mark) return;
  mark.lastReviewedAt = Date.now();
  try {
    await dbPut('marks', mark);
  } catch (e) {}
}
