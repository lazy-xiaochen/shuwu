import { esc, safeImageUrl } from './state.js';

export const BOOK_EXT = /\.(txt|md|markdown|epub|zip)$/i;
const INNER_EXT = /\.(txt|md|markdown|epub)$/i;

const MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

const KEEP = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'em', 'strong', 'b', 'i', 'u',
  'blockquote', 'ul', 'ol', 'li', 'div', 'section', 'span', 'sup', 'sub', 'hr',
  'table', 'tr', 'td', 'th', 'tbody', 'thead', 'pre', 'code', 'a', 'figure',
  'figcaption', 'small',
]);

const DROP = new Set([
  'script', 'style', 'link', 'meta', 'iframe', 'object', 'embed', 'head',
  'title', 'noscript', 'form', 'input', 'button', 'svg',
]);

function yieldMain() {
  return new Promise(r => setTimeout(r, 0));
}

/* ---------- Binary ZIP Reader ---------- */

const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB safety cap per decompressed entry

async function inflateRaw(u8, maxBytes = MAX_ZIP_ENTRY_BYTES) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器版本较旧，不支持原生解压 EPUB/ZIP，请升级浏览器或先用 TXT');
  }
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('压缩包内单文件体积超过安全上限（64 MB），已中止解压');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

export async function readZip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 ZIP / EPUB 文件');

  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = {};
  const td = new TextDecoder();

  for (let n = 0; n < count; n++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const elen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries[name] = { method, csize, usize, off };
    p += 46 + nlen + elen + clen;
  }

  const findName = name =>
    entries[name] ? name : Object.keys(entries).find(k => k.toLowerCase() === name.toLowerCase());

  return {
    info: () =>
      Object.keys(entries).map(n => ({
        name: n,
        size: entries[n].usize || entries[n].csize || 0,
      })),
    async bytes(name) {
      const key = findName(name);
      if (!key) return null;
      const e = entries[key];
      if (e.usize > MAX_ZIP_ENTRY_BYTES || e.csize > MAX_ZIP_ENTRY_BYTES) {
        throw new Error('压缩包内单文件体积超过安全上限（64 MB）');
      }
      if (e.off + 30 > u8.length) throw new Error('压缩包结构损坏');
      const ln = dv.getUint16(e.off + 26, true);
      const le = dv.getUint16(e.off + 28, true);
      const start = e.off + 30 + ln + le;
      if (start < 0 || start + e.csize > u8.length) throw new Error('压缩包数据范围越界');
      const data = u8.subarray(start, start + e.csize);
      if (e.method === 0) return data.slice();
      if (e.method === 8) return inflateRaw(data, MAX_ZIP_ENTRY_BYTES);
      throw new Error('压缩包使用了不支持的压缩算法');
    },
    async text(name) {
      const b = await this.bytes(name);
      return b ? new TextDecoder().decode(b) : null;
    },
  };
}

function resolvePath(base, rel) {
  rel = (rel || '').split('#')[0].split('?')[0];
  try {
    rel = decodeURIComponent(rel);
  } catch (e) {}
  const parts = base ? base.split('/').slice(0, -1) : [];
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function parseXML(str, type) {
  let doc = new DOMParser().parseFromString(str, type || 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    doc = new DOMParser().parseFromString(str, 'text/html');
  }
  return doc;
}

const byLocal = (doc, name) =>
  Array.from(doc.getElementsByTagName('*')).filter(
    e => e.localName && e.localName.toLowerCase() === name
  );

function u8ToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/* ---------- Cover Image Compression ---------- */

function loadBitmap(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('这张图片无法读取'));
    };
    img.src = url;
  });
}

export async function imageToCover(blob, wt = 300, ht = 400, q = 0.76) {
  const bmp = await loadBitmap(blob);
  const w0 = bmp.width || bmp.naturalWidth;
  const h0 = bmp.height || bmp.naturalHeight;
  if (!w0 || !h0) throw new Error('图片尺寸无效');
  const cv = document.createElement('canvas');
  cv.width = wt;
  cv.height = ht;
  const g = cv.getContext('2d');
  const sc = Math.max(wt / w0, ht / h0);
  const dw = w0 * sc;
  const dh = h0 * sc;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, wt, ht);
  g.drawImage(bmp, (wt - dw) / 2, (ht - dh) / 2, dw, dh);
  if (typeof bmp.close === 'function') bmp.close();
  return cv.toDataURL('image/jpeg', q);
}

/* ---------- EPUB Parser ---------- */

async function cleanChapter(body, base, zip) {
  const out = document.createElement('div');
  async function walk(src, dst) {
    for (const n of Array.from(src.childNodes)) {
      if (n.nodeType === 3) {
        dst.appendChild(document.createTextNode(n.nodeValue));
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = (n.localName || '').toLowerCase();
      if (DROP.has(tag)) continue;
      if (tag === 'img' || tag === 'image') {
        const href =
          n.getAttribute('src') ||
          n.getAttribute('href') ||
          n.getAttribute('xlink:href') ||
          n.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (href && !/^(https?|data|javascript):/i.test(href)) {
          try {
            const path = resolvePath(base, href);
            const b = await zip.bytes(path);
            const ext = (path.split('.').pop() || '').toLowerCase();
            if (b && b.length < 3e6 && MIME[ext]) {
              const img = document.createElement('img');
              img.src = 'data:' + MIME[ext] + ';base64,' + u8ToB64(b);
              img.alt = '';
              dst.appendChild(img);
            }
          } catch (e) {}
        }
        continue;
      }
      if (!KEEP.has(tag)) {
        await walk(n, dst);
        continue;
      }
      const el = document.createElement(tag === 'a' ? 'span' : tag);
      dst.appendChild(el);
      await walk(n, el);
    }
  }
  await walk(body, out);
  return out.innerHTML;
}

/**
 * Re-sanitize persisted chapter HTML (e.g. from imported external JSON backups)
 * against the same strict tag whitelist and safe data:image/ URL rules.
 */
export function sanitizeChapterHtml(rawHtml) {
  if (!rawHtml) return '';
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    return esc(String(rawHtml));
  }
  const doc = new DOMParser().parseFromString(String(rawHtml), 'text/html');
  const out = document.createElement('div');
  function walk(src, dst) {
    for (const n of Array.from(src.childNodes)) {
      if (n.nodeType === 3) {
        dst.appendChild(document.createTextNode(n.nodeValue));
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = (n.localName || '').toLowerCase();
      if (DROP.has(tag)) continue;
      if (tag === 'img') {
        const srcUrl = safeImageUrl(n.getAttribute('src'));
        if (srcUrl) {
          const img = document.createElement('img');
          img.src = srcUrl;
          img.alt = '';
          dst.appendChild(img);
        }
        continue;
      }
      if (!KEEP.has(tag)) {
        walk(n, dst);
        continue;
      }
      const el = document.createElement(tag === 'a' ? 'span' : tag);
      dst.appendChild(el);
      walk(n, el);
    }
  }
  if (doc.body) walk(doc.body, out);
  return out.innerHTML;
}

export async function parseEpub(buf, onProgress) {
  const zip = await readZip(buf);
  const contTxt = await zip.text('META-INF/container.xml');
  if (!contTxt) throw new Error('EPUB 结构不完整（缺少 container.xml）');
  const rootPath = byLocal(parseXML(contTxt), 'rootfile')[0]?.getAttribute('full-path');
  if (!rootPath) throw new Error('EPUB 结构不完整（找不到 OPF 路径）');

  const opfTxt = await zip.text(rootPath);
  if (!opfTxt) throw new Error('无法读取 EPUB 元数据');
  const opf = parseXML(opfTxt);

  const title = byLocal(opf, 'title')[0]?.textContent.trim() || '';
  const author = byLocal(opf, 'creator')[0]?.textContent.trim() || '';
  const subjects = byLocal(opf, 'subject')
    .map(s => s.textContent.trim())
    .filter(s => s && s.length <= 16)
    .slice(0, 4);

  const manifest = {};
  byLocal(opf, 'item').forEach(it => {
    manifest[it.getAttribute('id')] = {
      href: resolvePath(rootPath, it.getAttribute('href') || ''),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    };
  });

  const tocTitles = {};
  try {
    const navItem = Object.values(manifest).find(m => m.props.split(/\s+/).includes('nav'));
    const ncxItem = Object.values(manifest).find(m => m.type === 'application/x-dtbncx+xml');
    if (navItem) {
      const navTxt = await zip.text(navItem.href);
      if (navTxt) {
        const nav = parseXML(navTxt, 'application/xhtml+xml');
        byLocal(nav, 'a').forEach(a => {
          const h = a.getAttribute('href');
          if (h) {
            const k = resolvePath(navItem.href, h);
            if (!tocTitles[k]) tocTitles[k] = a.textContent.trim();
          }
        });
      }
    } else if (ncxItem) {
      const ncxTxt = await zip.text(ncxItem.href);
      if (ncxTxt) {
        const ncx = parseXML(ncxTxt);
        byLocal(ncx, 'navpoint').forEach(np => {
          const c = byLocal(np, 'content')[0];
          const l = byLocal(np, 'text')[0];
          if (c && l) {
            const k = resolvePath(ncxItem.href, c.getAttribute('src') || '');
            if (!tocTitles[k]) tocTitles[k] = l.textContent.trim();
          }
        });
      }
    }
  } catch (e) {}

  let cover = '';
  try {
    const mCover = byLocal(opf, 'meta').find(
      m => (m.getAttribute('name') || '').toLowerCase() === 'cover'
    );
    let item = mCover ? manifest[mCover.getAttribute('content')] : null;
    if (!item) item = Object.values(manifest).find(m => /(^|\s)cover-image(\s|$)/.test(m.props || ''));
    if (!item) item = Object.values(manifest).find(m => /^image\//.test(m.type || '') && /cover/i.test(m.href));
    if (item) {
      const b = await zip.bytes(item.href);
      const ext = (item.href.split('.').pop() || '').toLowerCase();
      const type = MIME[ext] || item.type || '';
      if (b && b.length < 6e6 && /^image\//.test(type) && type !== 'image/svg+xml') {
        cover = await imageToCover(new Blob([b], { type }));
      }
    }
  } catch (e) {
    cover = '';
  }

  const chapters = [];
  const spine = byLocal(opf, 'itemref')
    .map(r => manifest[r.getAttribute('idref')])
    .filter(Boolean);

  for (let idx = 0; idx < spine.length; idx++) {
    const item = spine[idx];
    if (idx > 0 && idx % 12 === 0) {
      if (onProgress) onProgress(idx, spine.length);
      await yieldMain();
    }
    if (!/html|xml/i.test(item.type) && !/\.x?html?$/i.test(item.href)) continue;
    const raw = await zip.text(item.href);
    if (!raw) continue;
    const doc = parseXML(raw, 'application/xhtml+xml');
    const body = byLocal(doc, 'body')[0];
    if (!body) continue;
    const html = await cleanChapter(body, item.href, zip);
    const plain = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!plain && !/<img/.test(html)) continue;
    let t = tocTitles[item.href];
    if (!t) {
      const h = byLocal(doc, 'h1')[0] || byLocal(doc, 'h2')[0] || byLocal(doc, 'h3')[0];
      t = h ? h.textContent.trim() : '';
    }
    chapters.push({
      title: (t || plain.slice(0, 18) || '第 ' + (chapters.length + 1) + ' 节').slice(0, 60),
      html,
      vol: -1,
    });
  }

  if (!chapters.length) {
    throw new Error('这本 EPUB 里没找到可读取的正文（可能受 DRM 加密保护）');
  }

  return {
    title,
    author,
    tags: subjects.join(', '),
    chapters,
    vols: [],
    cover,
    type: 'epub',
  };
}

/* ---------- TXT & Markdown Parser ---------- */

export function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8);
  } catch (e) {
    try {
      return new TextDecoder('gb18030').decode(u8);
    } catch (e2) {
      return new TextDecoder('utf-8').decode(u8);
    }
  }
}

const RE_VOL = /^[ \t\u3000]*(第[零〇一二两三四五六七八九十百千万0-9０-９]+[卷部集篇]|卷[零〇一二两三四五六七八九十百千万0-9０-９]+)([^\n]{0,30})$/gm;
const RE_CH = /^[ \t\u3000]*(第[零〇一二两三四五六七八九十百千万0-9０-９]+[章回节](?:[ \t\u3000:：、.\-—][^\n]{0,30})?|序章[^\n]{0,20}|楔子[^\n]{0,20}|引子[^\n]{0,20}|序言[^\n]{0,20}|尾声[^\n]{0,20}|后记[^\n]{0,20}|番外[^\n]{0,30}|Chapter[ \t]*[0-9]+[^\n]{0,40})[ \t\u3000]*$/gim;
const RE_MD = /^[ \t]*#{1,3}[ \t]+([^\n]{1,60})$/gm;

function inlineMd(line) {
  let s = esc(line);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s;
}

function mdBlockToHtml(text) {
  const lines = text.split('\n');
  const out = [];
  let inCode = false;
  let codeBuf = [];
  let inList = false;

  const flushList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      flushList();
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }
    if (!trimmed) {
      flushList();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushList();
      out.push('<hr>');
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      flushList();
      const lvl = Math.min(4, Math.max(2, hMatch[1].length + 1));
      out.push(`<h${lvl}>${inlineMd(hMatch[2])}</h${lvl}>`);
      continue;
    }
    if (trimmed.startsWith('>')) {
      flushList();
      out.push('<blockquote>' + inlineMd(trimmed.replace(/^>\s?/, '')) + '</blockquote>');
      continue;
    }
    const liMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push('<li>' + inlineMd(liMatch[1]) + '</li>');
      continue;
    }
    flushList();
    out.push('<p>' + inlineMd(trimmed) + '</p>');
  }
  if (inCode) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
  flushList();
  return out.join('');
}

function scanMarks(text, isMd) {
  const marks = [];
  const seenIdx = new Set();
  const run = (re, kind, pick) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const t = (pick ? pick(m) : m[1] || '').trim();
      if (t && !seenIdx.has(m.index)) {
        seenIdx.add(m.index);
        marks.push({ idx: m.index, title: t, kind });
      }
    }
  };
  run(RE_VOL, 'vol', m => (m[1] || '') + (m[2] || ''));
  run(RE_CH, 'ch');
  if (isMd) run(RE_MD, 'ch');
  marks.sort((a, b) => a.idx - b.idx || (a.kind === 'vol' ? -1 : 1));
  return marks;
}

export function parseTxt(text, isMd = false) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const marks = scanMarks(text, !!isMd);
  const toHtml = isMd
    ? mdBlockToHtml
    : s =>
        s
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean)
          .map(l => '<p>' + esc(l) + '</p>')
          .join('');

  const chapters = [];
  const vols = [];

  if (marks.length >= 2) {
    let vol = -1;
    let carry = '';
    const pre = text.slice(0, marks[0].idx).trim();
    if (pre.length > 30) {
      chapters.push({ title: '开篇', html: toHtml(pre), vol: -1 });
    }
    for (let i = 0; i < marks.length; i++) {
      const mk = marks[i];
      const end = i + 1 < marks.length ? marks[i + 1].idx : text.length;
      const body = text.slice(mk.idx, end).split('\n').slice(1).join('\n');
      if (mk.kind === 'vol') {
        vol = vols.length;
        vols.push(mk.title.slice(0, 60));
        carry = body.trim();
        continue;
      }
      chapters.push({
        title: mk.title.slice(0, 60),
        html: '<h3>' + esc(mk.title) + '</h3>' + (carry ? toHtml(carry) : '') + toHtml(body),
        vol,
      });
      carry = '';
    }
    if (carry) {
      chapters.push({
        title: vols.length ? vols[vols.length - 1] : '卷首',
        html: toHtml(carry),
        vol,
      });
    }
  } else {
    const SIZE = 8000;
    let pos = 0;
    let n = 1;
    while (pos < text.length) {
      let end = Math.min(text.length, pos + SIZE);
      if (end < text.length) {
        const nl = text.indexOf('\n', end);
        end = nl === -1 || nl > pos + SIZE * 1.5 ? Math.min(text.length, pos + SIZE) : nl;
      }
      const part = text.slice(pos, end);
      if (part.trim()) {
        chapters.push({ title: '第 ' + n++ + ' 部分', html: toHtml(part), vol: -1 });
      }
      pos = end;
    }
  }

  if (!chapters.length) throw new Error('这个文件是空的');
  return { chapters, vols };
}

/* ---------- ZIP Container Book Parser (Supports TXT / MD / nested EPUB) ---------- */

async function parseZipBook(buf, fallback, onProgress) {
  const zip = await readZip(buf);
  const cands = zip.info().filter(x => {
    const n = x.name;
    if (!INNER_EXT.test(n)) return false;
    if (/(^|\/)__MACOSX\//.test(n) || /(^|\/)\._/.test(n)) return false;
    const base = n.split('/').pop();
    return !!base && base[0] !== '.';
  });
  if (!cands.length) throw new Error('压缩包里没找到 txt / md / epub 文件');
  cands.sort((a, b) => b.size - a.size);
  const best = cands[0].name;
  const bestBytes = await zip.bytes(best);
  if (!bestBytes) throw new Error('压缩包里的文件读不出来');
  const innerBuf = bestBytes.buffer.slice(bestBytes.byteOffset, bestBytes.byteOffset + bestBytes.byteLength);
  const base = best.split('/').pop().replace(/\.[^.]+$/, '');

  if (/\.epub$/i.test(best)) {
    const info = await parseEpub(innerBuf, onProgress);
    if (!info.title) info.title = base || fallback;
    return info;
  }

  const txt = decodeText(innerBuf);
  const md = /\.(md|markdown)$/i.test(best);
  const parsed = parseTxt(txt, md);
  return {
    title: base || fallback,
    author: '',
    tags: '',
    chapters: parsed.chapters,
    vols: parsed.vols,
    type: md ? 'md' : 'txt',
    cover: '',
  };
}

export async function readEbook(file, onProgress) {
  const base = file.name.replace(/\.[^.]+$/, '');
  const buf = await file.arrayBuffer();
  if (/\.epub$/i.test(file.name) || file.type === 'application/epub+zip') {
    return parseEpub(buf, onProgress);
  }
  if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
    return parseZipBook(buf, base, onProgress);
  }
  const md = /\.(md|markdown)$/i.test(file.name);
  const parsed = parseTxt(decodeText(buf), md);
  return {
    title: base,
    author: '',
    tags: '',
    chapters: parsed.chapters,
    vols: parsed.vols,
    type: md ? 'md' : 'txt',
    cover: '',
  };
}
