/**
 * Dedicated Web Worker for off-main-thread full-text search across all books.
 * Caches stripped plain-text chapters per book so repeated queries run in <20ms
 * without blocking UI interactions or reading animations.
 */

const bookCache = new Map();

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function htmlToPlain(html) {
  if (!html) return '';
  return decodeEntities(String(html).replace(/<[^>]*>/g, ''));
}

self.onmessage = function (e) {
  const msg = e.data || {};
  if (msg.type === 'index') {
    const items = Array.isArray(msg.books) ? msg.books : [];
    for (const b of items) {
      if (!b || !b.id) continue;
      const chapters = (b.chapters || []).map((c, idx) => {
        const plain = htmlToPlain(c.html);
        return {
          ch: idx,
          title: c.title || `第 ${idx + 1} 节`,
          plain,
          lower: plain.toLowerCase(),
        };
      });
      bookCache.set(b.id, { title: b.title || '', chapters });
    }
    self.postMessage({ type: 'indexed', count: bookCache.size });
    return;
  }

  if (msg.type === 'invalidate') {
    if (msg.bookId) bookCache.delete(msg.bookId);
    else bookCache.clear();
    return;
  }

  if (msg.type === 'search') {
    const reqId = msg.reqId;
    const q = String(msg.query || '').trim().toLowerCase();
    const limit = Math.max(10, Math.min(100, msg.limit || 40));
    if (!q) {
      self.postMessage({ type: 'results', reqId, hits: [] });
      return;
    }

    const hits = [];
    for (const [bookId, entry] of bookCache.entries()) {
      if (hits.length >= limit) break;
      let perBook = 0;
      for (const ch of entry.chapters) {
        if (hits.length >= limit || perBook >= 4) break;
        let pos = 0;
        while (hits.length < limit && perBook < 4) {
          const idx = ch.lower.indexOf(q, pos);
          if (idx < 0) break;
          const start = Math.max(0, idx - 24);
          const end = Math.min(ch.plain.length, idx + q.length + 38);
          hits.push({
            bookId,
            bookTitle: entry.title,
            ch: ch.ch,
            chTitle: ch.title,
            offset: idx,
            length: q.length,
            before: (start > 0 ? '…' : '') + ch.plain.slice(start, idx),
            match: ch.plain.slice(idx, idx + q.length),
            after: ch.plain.slice(idx + q.length, end) + (end < ch.plain.length ? '…' : ''),
          });
          pos = idx + q.length;
          perBook++;
        }
      }
    }

    self.postMessage({ type: 'results', reqId, hits });
  }
};
