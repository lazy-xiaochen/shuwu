import { dbAll, dbPut, dbRecordReading, metaGet, metaPut, tx } from './db.js';
import { daysAgo, plainLen, state, today, uid } from './state.js';

/**
 * Curated interactive demo kit for first-time visitors & GitHub Pages showcase.
 * Seeds:
 *  - 2 richly formatted multi-volume / multi-chapter sample books
 *  - 2 custom booklists (古典文学 / 创作素材)
 *  - 3 persistent highlights with notes (including 1-year-ago & 105-day-ago memories!)
 *  - 1 standalone literary writing note
 *  - Recent reading sessions (losslessly accumulated, cleanly removable via clearSampleData)
 */

export const SAMPLE_TITLE = '书屋漫游指南 · 经典短章选';
const SAMPLE_BOOK2_TITLE = '山间漫记 · 随笔集';
const SAMPLE_NOTE_TITLE = '关于“流动与月光”的写作意象整理';
const SAMPLE_LIST_DESCS = new Set([
  '诗词、古文与传世经典，常读常新。',
  '词句考究、意象丰沛、值得反复重读的案头作品。',
]);
const LEGACY_SAMPLE_SECS_B1 = new Set([1260, 1800, 960, 2100, 2400]);
const LEGACY_SAMPLE_SECS_B2 = new Set([1500, 1200, 900, 1920]);

export function isSampleBook(b) {
  if (!b) return false;
  return Boolean(
    b.isSample ||
      b.title === SAMPLE_TITLE ||
      (b.title === SAMPLE_BOOK2_TITLE && b.author === '清溪居士')
  );
}

export function hasSampleData() {
  return Boolean(
    state.hasSampleSeed ||
      (state.books || []).some(isSampleBook) ||
      (state.lists || []).some(l => l && l.isSample) ||
      (state.notes || []).some(n => n && (n.isSample || n.title === SAMPLE_NOTE_TITLE))
  );
}

const BOOK1_VOLS = ['卷一 · 林间书房导览', '卷二 · 经典短章试读'];
const BOOK1_CHAPTERS = [
  {
    vol: 0,
    title: '第 1 章 · 在书页之间安放时光',
    html: `<h3>第 1 章 · 在书页之间安放时光</h3>
<p>欢迎来到「书屋」。这是一间完全运行在本地浏览器里的安静阅览室：所有书稿、阅读进度、划线批注、书单与阅读时光都保存在当前设备的 IndexedDB 中，不依赖任何外部服务器，断网后依然可以顺畅翻阅。</p>
<p>在宽屏桌面端开启阅读器时，你可以展开左侧「目录栏」与右侧「笔记批注栏」，边读边整理想法；也可以一键收起侧栏，进入带书脊中缝阴影的「双栏对开」沉浸模式。随时按下 <code>?</code> 键可查看全部快捷键。</p>
<p>点击顶部搜索框或按下 <code>Ctrl + K</code>，即可通过独立 Web Worker 瞬间检索整座书屋的书名、书单、摘录批注、独立随笔与全库正文段落。</p>`,
  },
  {
    vol: 0,
    title: '第 2 章 · 划词高亮与跨书知识库',
    html: `<h3>第 2 章 · 划词高亮与跨书知识库</h3>
<p>读书最珍贵的瞬间，往往来自与某一句文字的不期而遇。在正文中任意选中一段文字，上方会立刻浮现标注栏：你可以选择暖黄、松绿、晴蓝、柔粉四种柔和荧光色一键高亮，也可以点击「写想法」留下此刻的思考。</p>
<p>所有高亮都会精准锚定在原文位置并持久保留。再次点击正文中的彩色高亮，可以随时编辑批注、更换颜色或移除；所有分散在不同书籍中的摘录，都会自动汇聚到左侧的「摘录笔记」中心，供你按书籍、作者、颜色、标签检索，作为日后写作的素材库。</p>
<p>读完一本书后，你可以在「独立书籍详情页」回望自己的阅读时间轴与读后感，也可以一键导出结构清晰的 Markdown 笔记。</p>`,
  },
  {
    vol: 1,
    title: '第 3 章 · 荷塘月色（节选）',
    html: `<h3>第 3 章 · 荷塘月色（节选）</h3>
<p>这几天心里颇不宁静。今晚在院子里坐着乘凉，忽然想起日日走过的荷塘，在这满月的光里，总该另有一番样子吧。月亮渐渐地升高了，墙外马路上孩子们的欢笑，已经听不见了；妻在屋里拍着闰儿，迷迷糊糊地哼着眠歌。我悄悄地披了大衫，带上门出去。</p>
<p>沿着荷塘，是一条曲折的小煤屑路。这是一条幽僻的路；白天也少人走，夜晚更加寂寞。荷塘四面，长着许多树，蓊蓊郁郁的。路的一旁，是些杨柳，和一些不知道名字的树。没有月光的晚上，这路上阴森森的，有些怕人。今晚却很好，虽然月光也还是淡淡的。</p>
<p>曲曲折折的荷塘上面，弥望的是田田的叶子。叶子出水很高，像亭亭的舞女的裙。层层的叶子中间，零星地点缀着些白花，有袅娜地开着的，有羞涩地打着朵儿的；正如一粒粒的明珠，又如碧天里的星星，又如刚出浴的美人。微风过处，送来缕缕清香，仿佛远处高楼上渺茫的歌声似的。</p>
<p>月光如流水一般，静静地泻在这一片叶子和花上。薄薄的青雾浮起在荷塘里。叶子和花仿佛在牛乳中洗过一样；又像笼着轻纱的梦。虽然是满月，天上却有一层淡淡的云，所以不能朗照；但我以为这恰是到了好处——酣眠固不可少，小睡也别有风味的。</p>`,
  },
  {
    vol: 1,
    title: '第 4 章 · 赤壁赋（节选）',
    html: `<h3>第 4 章 · 赤壁赋（节选）</h3>
<p>壬戌之秋，七月既望，苏子与客泛舟游于赤壁之下。清风徐来，水波不兴。举酒属客，诵明月之诗，歌窈窕之章。少焉，月出于东山之上，徘徊于斗牛之间。白露横江，水光接天。纵一苇之所如，凌万顷之茫然。浩浩乎如冯虚御风，而不知其所止；飘飘乎如遗世独立，羽化而登仙。</p>
<p>客亦知夫水与月乎？逝者如斯，而未尝往也；盈虚者如彼，而卒莫消长也。盖将自其变者而观之，则天地曾不能以一瞬；自其不变者而观之，则物与我皆无尽也，而又何羡乎！</p>
<p>且夫天地之间，物各有主，苟非吾之所有，虽一毫而莫取。惟江上之清风，与山间之明月，耳得之而为声，目遇之而成色，取之无禁，用之不竭，是造物者之无尽藏也，而吾与子之所共适。</p>`,
  },
];

const BOOK2_CHAPTERS = [
  {
    vol: -1,
    title: '序 · 山中书事',
    html: `<h3>序 · 山中书事</h3>
<p>山中岁月长，窗外松声如潮。案头只留两三册旧书与半盏清茶，翻过几页便抬头看云。文字的妙处，在于把远方的风雪、古人的心境，轻轻折进纸页里，待某日重逢时再缓缓舒展。</p>
<p>河流是一种奇妙的存在。它从高处出发，穿过山谷、村庄与城市，不断改变着沿途的风景，也悄然塑造着人们的生活。河流的意义，或许并不在于它最终流向何方，而在于它始终在流动。</p>`,
  },
  {
    vol: -1,
    title: '第 1 章 · 听雨记',
    html: `<h3>第 1 章 · 听雨记</h3>
<p>春雨落在青瓦上，先是疏疏落落的几点，继而连成细密的帘幕。此时最宜读闲书，不必求甚解，遇到称心处便随手画一道浅浅的记号，写下三两行旁白。</p>
<p>多年以后再翻开同一页，那些当年匆匆写下的批注，会像旧日来信一样，带你回到那个雨声微凉的傍晚。</p>`,
  },
];

export async function installSampleBook() {
  const now = Date.now();
  const id1 = uid();
  const id2 = uid();
  const oneYearAgo = new Date();
  oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
  const hundredDaysAgo = daysAgo(105);

  const words1 = BOOK1_CHAPTERS.reduce((s, c) => s + plainLen(c.html), 0);
  const words2 = BOOK2_CHAPTERS.reduce((s, c) => s + plainLen(c.html), 0);

  const book1 = {
    id: id1,
    title: SAMPLE_TITLE,
    author: '书屋编辑部 / 朱自清 / 苏轼',
    intro: '内置的交互式示范读本，收录书屋使用导览与公版经典散文赋作，方便即刻体验双栏翻页、正文高亮批注、书内与全局搜索、独立书页时间轴。',
    status: 'reading',
    rating: 5,
    tags: '示例, 散文, 经典, 文学',
    notes: '把散文和古赋放在一起读，更能体会汉语节奏从舒缓到旷达的流转之美。',
    start: today(daysAgo(6)),
    finish: '',
    cover: '',
    created: daysAgo(14).getTime(),
    updated: now,
    lastReadAt: now - 120000,
    hasFile: true,
    fileType: 'epub',
    chapterCount: BOOK1_CHAPTERS.length,
    wordCount: words1,
    pos: { ch: 0, r: 0 },
    progress: 0.36,
    readSec: 2520,
    readCount: 5,
    isSample: true,
  };

  const book2 = {
    id: id2,
    title: '山间漫记 · 随笔集',
    author: '清溪居士',
    intro: '一部关于山林、雨声与河流的短篇随笔示范本，用于展示多书书架、自定义书单、跨书笔记汇总与往年今日阅读回忆。',
    status: 'done',
    rating: 4,
    tags: '随笔, 创作素材, 文学',
    notes: '文字清淡克制，关于“河流始终在流动”的比喻很适合收录进写作灵感库。',
    start: today(oneYearAgo),
    finish: today(hundredDaysAgo),
    cover: '',
    created: oneYearAgo.getTime(),
    updated: now - 86400000,
    lastReadAt: now - 86400000 * 3,
    hasFile: true,
    fileType: 'txt',
    chapterCount: BOOK2_CHAPTERS.length,
    wordCount: words2,
    pos: { ch: 1, r: 1 },
    progress: 1,
    readSec: 1680,
    readCount: 3,
    isSample: true,
  };

  await dbPut('content', { id: id1, chapters: BOOK1_CHAPTERS, vols: BOOK1_VOLS });
  await dbPut('books', book1);
  await dbPut('content', { id: id2, chapters: BOOK2_CHAPTERS, vols: [] });
  await dbPut('books', book2);

  // Highlights (including 105-day-old & 1-year-ago memories!)
  const q1 = '读书最珍贵的瞬间，往往来自与某一句文字的不期而遇。';
  const ch1Plain = BOOK1_CHAPTERS[1].html.replace(/<[^>]+>/g, '');
  const q2 = '惟江上之清风，与山间之明月，耳得之而为声，目遇之而成色，取之无禁，用之不竭';
  const ch3Plain = BOOK1_CHAPTERS[3].html.replace(/<[^>]+>/g, '');
  const q3 = '河流的意义，或许并不在于它最终流向何方，而在于它始终在流动。';
  const b2Plain = BOOK2_CHAPTERS[0].html.replace(/<[^>]+>/g, '');

  await dbPut('marks', {
    id: uid(),
    bookId: id1,
    type: 'ex',
    ch: 1,
    chTitle: BOOK1_CHAPTERS[1].title,
    r: 0,
    offset: Math.max(0, ch1Plain.indexOf(q1)),
    length: q1.length,
    color: 'amber',
    text: q1,
    note: '试试点击正文中的高亮句子，可以随时修改想法或切换荧光色。',
    created: now - 3600000 * 5,
    isSample: true,
  });

  await dbPut('marks', {
    id: uid(),
    bookId: id1,
    type: 'ex',
    ch: 3,
    chTitle: BOOK1_CHAPTERS[3].title,
    r: 0.65,
    offset: Math.max(0, ch3Plain.indexOf(q2)),
    length: q2.length,
    color: 'sage',
    text: q2,
    note: '东坡写景入理，清风明月取之无禁，常读常新。',
    created: hundredDaysAgo.getTime(),
    isSample: true,
  });

  await dbPut('marks', {
    id: uid(),
    bookId: id2,
    type: 'ex',
    ch: 0,
    chTitle: BOOK2_CHAPTERS[0].title,
    r: 0.5,
    offset: Math.max(0, b2Plain.indexOf(q3)),
    length: q3.length,
    color: 'rose',
    text: q3,
    note: '很好的意象：流动本身就是意义，不必执着于终点。',
    created: oneYearAgo.getTime(),
    isSample: true,
  });

  // Standalone literary note (for Notes Center)
  const noteId1 = uid();
  await dbPut('notes', {
    id: noteId1,
    title: SAMPLE_NOTE_TITLE,
    body: '朱自清写月光“如流水一般，静静地泻在叶子和花上”，苏轼写“逝者如斯，而未尝往也”，一静一动之间，都在借水与月安放人的情绪。下次写散文时，可以尝试把光影写成有重量、会流动的液体。',
    tags: '灵感, 写作, 意象',
    bookId: id1,
    created: now - 86400000 * 2,
    updated: now - 86400000 * 2,
    isSample: true,
  });

  // 2 Curated Custom Booklists (reuse existing same-name list if user already created one)
  const existingLists = await dbAll('lists').catch(() => []);
  const listByName = new Map(existingLists.map(l => [(l.name || '').trim().toLowerCase(), l]));
  const seededListIds = [];

  const ensureSampleList = async (name, desc, accent, bookIds, createdTs, updatedTs) => {
    const match = listByName.get(name.toLowerCase());
    if (match) {
      match.bookIds = Array.from(new Set([...(match.bookIds || []), ...bookIds]));
      match.updated = Math.max(match.updated || 0, updatedTs);
      await dbPut('lists', match);
      return;
    }
    const lid = uid();
    seededListIds.push(lid);
    await dbPut('lists', {
      id: lid,
      name,
      desc,
      accent,
      cover: '',
      bookIds,
      created: createdTs,
      updated: updatedTs,
      isSample: true,
    });
  };

  await ensureSampleList(
    '古典文学',
    '诗词、古文与传世经典，常读常新。',
    'forest',
    [id1],
    daysAgo(10).getTime(),
    now - 86400000
  );
  await ensureSampleList(
    '创作素材',
    '词句考究、意象丰沛、值得反复重读的案头作品。',
    'ochre',
    [id1, id2],
    daysAgo(8).getTime(),
    now
  );

  // Reading sessions across recent days + 1 year ago today (accumulated losslessly, never overwriting real time)
  const sessionSamples = [
    [0, 1260, id1],
    [1, 1800, id1],
    [2, 960, id1],
    [3, 1500, id2],
    [5, 2100, id1],
    [8, 1200, id2],
    [12, 2400, id1],
    [18, 900, id2],
    [24, 1800, id1],
  ];
  for (const [ago, sec, bid] of sessionSamples) {
    const key = today(daysAgo(ago));
    await dbRecordReading(key, bid, sec);
  }
  await dbRecordReading(today(oneYearAgo), id2, 1920);

  await metaPut('sampleSeed', {
    bookIds: [id1, id2],
    listIds: seededListIds,
    noteIds: [noteId1],
    created: now,
  });

  return book1;
}

/**
 * Atomically removes all sample books, sample marks, sample notes, empty sample lists,
 * and ONLY the reading session seconds attributed to sample books — preserving 100%
 * of the user's own real books, lists, notes, and reading durations.
 * Also handles legacy sample kits installed before sampleSeed tracking existed.
 */
export async function clearSampleData() {
  const [books, marks, lists, notes, sessions, seed] = await Promise.all([
    dbAll('books').catch(() => []),
    dbAll('marks').catch(() => []),
    dbAll('lists').catch(() => []),
    dbAll('notes').catch(() => []),
    dbAll('sessions').catch(() => []),
    metaGet('sampleSeed').catch(() => null),
  ]);

  const sampleBookIds = new Set(Array.isArray(seed?.bookIds) ? seed.bookIds : []);
  const realBookIds = new Set();
  for (const b of books) {
    if (isSampleBook(b)) sampleBookIds.add(b.id);
    else if (b && b.id) realBookIds.add(b.id);
  }

  const sampleNoteIds = new Set(Array.isArray(seed?.noteIds) ? seed.noteIds : []);
  for (const n of notes) {
    if (!n) continue;
    if (n.isSample || n.title === SAMPLE_NOTE_TITLE) {
      sampleNoteIds.add(n.id);
      if (n.bookId && !realBookIds.has(n.bookId)) sampleBookIds.add(n.bookId);
    }
  }

  // Detect legacy orphan sample bookIds in sessions (in case user deleted sample books manually earlier)
  if (!seed) {
    const orphanCounts = new Map();
    for (const s of sessions) {
      for (const [bid, sec] of Object.entries(s?.books || {})) {
        if (realBookIds.has(bid) || sampleBookIds.has(bid)) continue;
        const v = Number(sec) || 0;
        if (LEGACY_SAMPLE_SECS_B1.has(v) || LEGACY_SAMPLE_SECS_B2.has(v)) {
          orphanCounts.set(bid, (orphanCounts.get(bid) || 0) + 1);
        }
      }
    }
    for (const [bid, hits] of orphanCounts) {
      if (hits >= 3) sampleBookIds.add(bid);
    }
  }

  const sampleMarkIds = new Set();
  for (const m of marks) {
    if (!m) continue;
    if (m.isSample || sampleBookIds.has(m.bookId)) sampleMarkIds.add(m.id);
  }

  const seededListIds = new Set(Array.isArray(seed?.listIds) ? seed.listIds : []);
  const listsToDelete = [];
  const listsToUpdate = [];
  for (const l of lists) {
    if (!l || !l.id) continue;
    const orig = Array.isArray(l.bookIds) ? l.bookIds : [];
    const remaining = orig.filter(bid => !sampleBookIds.has(bid));
    const isSampleList =
      Boolean(l.isSample) ||
      seededListIds.has(l.id) ||
      ((l.name === '古典文学' || l.name === '创作素材') &&
        SAMPLE_LIST_DESCS.has((l.desc || '').trim()) &&
        remaining.length === 0);

    if (isSampleList && remaining.length === 0) {
      listsToDelete.push(l.id);
    } else if (remaining.length !== orig.length) {
      listsToUpdate.push({ ...l, bookIds: remaining, updated: Date.now() });
    }
  }

  const sessionsToDelete = [];
  const sessionsToUpdate = [];
  let removedSessions = 0;
  for (const s of sessions) {
    if (!s || !s.date) continue;
    let removedSec = 0;
    const booksMap = { ...(s.books || {}) };
    for (const bid of sampleBookIds) {
      if (Object.prototype.hasOwnProperty.call(booksMap, bid)) {
        removedSec += Number(booksMap[bid]) || 0;
        delete booksMap[bid];
      }
    }
    if (removedSec > 0) {
      removedSessions++;
      const sumRemaining = Object.values(booksMap).reduce((a, b) => a + (Number(b) || 0), 0);
      const nextSec = Math.max(sumRemaining, (Number(s.seconds) || 0) - removedSec);
      if (nextSec <= 0 && Object.keys(booksMap).length === 0) {
        sessionsToDelete.push(s.date);
      } else {
        sessionsToUpdate.push({ date: s.date, seconds: nextSec, books: booksMap });
      }
    }
  }

  await tx(
    ['books', 'content', 'marks', 'lists', 'notes', 'sessions', 'meta'],
    'readwrite',
    ([booksSt, contentSt, marksSt, listsSt, notesSt, sessionsSt, metaSt]) => {
      for (const bid of sampleBookIds) {
        booksSt.delete(bid);
        contentSt.delete(bid);
      }
      for (const mid of sampleMarkIds) marksSt.delete(mid);
      for (const nid of sampleNoteIds) notesSt.delete(nid);
      for (const lid of listsToDelete) listsSt.delete(lid);
      for (const l of listsToUpdate) listsSt.put(l);
      for (const d of sessionsToDelete) sessionsSt.delete(d);
      for (const s of sessionsToUpdate) sessionsSt.put(s);
      metaSt.delete('sampleSeed');
    }
  );

  return {
    books: sampleBookIds.size,
    marks: sampleMarkIds.size,
    notes: sampleNoteIds.size,
    lists: listsToDelete.length,
    sessions: removedSessions,
  };
}
