import { dbPut } from './db.js';
import { uid, today } from './state.js';

/**
 * Built-in curated sample book so visitors on GitHub Pages can immediately
 * explore multi-volume TOC, typography, dual-spread pagination, persistent
 * highlights & notes, full-text search, and reading statistics without hunting
 * for a local EPUB/TXT first.
 */

const SAMPLE_VOLS = [
  '卷一 · 书屋漫游指南',
  '卷二 · 经典短章试读',
];

const SAMPLE_CHAPTERS = [
  {
    vol: 0,
    title: '第一章 · 沉浸阅读与排版',
    html: `<h3>第一章 · 沉浸阅读与排版</h3>
<p>欢迎来到「书屋」。这是一间完全运行在本地浏览器里的安静阅览室：所有书稿、阅读进度、划线批注与统计数据都保存在当前设备的 IndexedDB 中，不依赖任何外部服务器，断网后依然可以顺畅翻阅。</p>
<p>点击屏幕中间区域（或按键盘上的 A 键）即可呼出顶底工具栏与排版面板。你可以自由调整字号、行距、段距、页边距、字体与五种护眼主题，并在「上下滚动」与「左右翻页」之间无缝切换。</p>
<p>在宽屏桌面端开启左右翻页时，书屋支持「双栏对开」模式，模拟摊开的纸质书版面。你可以使用方向键 ← / →、PageUp / PageDown 或点击画面左右两侧翻页，按 ? 键随时查看全部快捷键。</p>`,
  },
  {
    vol: 0,
    title: '第二章 · 划词高亮与想法批注',
    html: `<h3>第二章 · 划词高亮与想法批注</h3>
<p>读书最珍贵的瞬间，往往来自与某一句文字的不期而遇。在正文中任意选中一段文字，上方会立刻浮现标注栏：你可以选择琥珀、苔绿、晴蓝、胭脂四种颜色一键高亮，也可以点击「写想法」留下此刻的思考。</p>
<p>所有高亮都会精准锚定在原文位置并持久保留。再次点击正文中的彩色高亮，可以随时修改想法、更换颜色或移除标注；在「标记」面板点击任意摘录或书签，阅读器会自动翻到对应章节与句子位置并轻柔闪烁提示。</p>
<p>读完一本书后，点击「导出 Markdown」即可把全书的书评、分章摘录与个人想法整理为一份结构清晰的笔记文档。</p>`,
  },
  {
    vol: 0,
    title: '第三章 · 全文搜索与数据自主',
    html: `<h3>第三章 · 全文搜索与数据自主</h3>
<p>当你想不起某个意象或人物最初出现在哪一章，点击顶栏「搜索」（或按 / 键）即可在整本书中实时检索，命中结果会按章节归类并展示上下文片段，点击即可精准定位。</p>
<p>书屋原生支持 TXT、Markdown、EPUB 以及内含电子书的 ZIP 压缩包。无论是电脑端直接拖拽文件进窗口，还是点击导入、粘贴长文，系统都会自动检测编码、提取 EPUB 封面与内嵌插图，并智能识别卷与章节。</p>
<p>你在「统计」页可以看到年度读书目标环、每日阅读时长热力图与月度完读趋势；在「备份」页可以随时导出完整 JSON 归档，真正做到数据完全归自己所有。</p>`,
  },
  {
    vol: 1,
    title: '第四章 · 荷塘月色（节选）',
    html: `<h3>第四章 · 荷塘月色（节选）</h3>
<p>这几天心里颇不宁静。今晚在院子里坐着乘凉，忽然想起日日走过的荷塘，在这满月的光里，总该另有一番样子吧。月亮渐渐地升高了，墙外马路上孩子们的欢笑，已经听不见了；妻在屋里拍着闰儿，迷迷糊糊地哼着眠歌。我悄悄地披了大衫，带上门出去。</p>
<p>沿着荷塘，是一条曲折的小煤屑路。这是一条幽僻的路；白天也少人走，夜晚更加寂寞。荷塘四面，长着许多树，蓊蓊郁郁的。路的一旁，是些杨柳，和一些不知道名字的树。没有月光的晚上，这路上阴森森的，有些怕人。今晚却很好，虽然月光也还是淡淡的。</p>
<p>曲曲折折的荷塘上面，弥望的是田田的叶子。叶子出水很高，像亭亭的舞女的裙。层层的叶子中间，零星地点缀着些白花，有袅娜地开着的，有羞涩地打着朵儿的；正如一粒粒的明珠，又如碧天里的星星，又如刚出浴的美人。微风过处，送来缕缕清香，仿佛远处高楼上渺茫的歌声似的。</p>
<p>月光如流水一般，静静地泻在这一片叶子和花上。薄薄的青雾浮起在荷塘里。叶子和花仿佛在牛乳中洗过一样；又像笼着轻纱的梦。虽然是满月，天上却有一层淡淡的云，所以不能朗照；但我以为这恰是到了好处——酣眠固不可少，小睡也别有风味的。</p>`,
  },
  {
    vol: 1,
    title: '第五章 · 赤壁赋（节选）',
    html: `<h3>第五章 · 赤壁赋（节选）</h3>
<p>壬戌之秋，七月既望，苏子与客泛舟游于赤壁之下。清风徐来，水波不兴。举酒属客，诵明月之诗，歌窈窕之章。少焉，月出于东山之上，徘徊于斗牛之间。白露横江，水光接天。纵一苇之所如，凌万顷之茫然。浩浩乎如冯虚御风，而不知其所止；飘飘乎如遗世独立，羽化而登仙。</p>
<p>客亦知夫水与月乎？逝者如斯，而未尝往也；盈虚者如彼，而卒莫消长也。盖将自其变者而观之，则天地曾不能以一瞬；自其不变者而观之，则物与我皆无尽也，而又何羡乎！</p>
<p>且夫天地之间，物各有主，苟非吾之所有，虽一毫而莫取。惟江上之清风，与山间之明月，耳得之而为声，目遇之而成色，取之无禁，用之不竭，是造物者之无尽藏也，而吾与子之所共适。</p>`,
  },
];

export const SAMPLE_TITLE = '书屋漫游指南 · 经典短章选';

export async function installSampleBook() {
  const id = uid();
  const now = Date.now();
  const book = {
    id,
    title: SAMPLE_TITLE,
    author: '书屋编辑部 / 朱自清 / 苏轼',
    status: 'reading',
    rating: 5,
    tags: '示例, 散文, 经典',
    notes: '这是内置的交互式示例书，可以直接体验分卷目录、双栏翻页、正文高亮批注与全文搜索。',
    start: today(),
    finish: '',
    cover: '',
    created: now,
    updated: now,
    hasFile: true,
    fileType: 'epub',
    chapterCount: SAMPLE_CHAPTERS.length,
    pos: { ch: 0, r: 0 },
    progress: 0.08,
    readSec: 180,
    isSample: true,
  };

  await dbPut('content', {
    id,
    chapters: SAMPLE_CHAPTERS,
    vols: SAMPLE_VOLS,
  });
  await dbPut('books', book);

  // Pre-seed two realistic highlights so visitors immediately experience
  // in-text persistent highlights and annotation notes.
  const quote1 = '读书最珍贵的瞬间，往往来自与某一句文字的不期而遇。';
  const ch1Plain = SAMPLE_CHAPTERS[1].html.replace(/<[^>]+>/g, '');
  const off1 = ch1Plain.indexOf(quote1);

  const quote2 = '惟江上之清风，与山间之明月，耳得之而为声，目遇之而成色，取之无禁，用之不竭';
  const ch4Plain = SAMPLE_CHAPTERS[4].html.replace(/<[^>]+>/g, '');
  const off2 = ch4Plain.indexOf(quote2);

  await dbPut('marks', {
    id: uid(),
    bookId: id,
    type: 'ex',
    ch: 1,
    chTitle: SAMPLE_CHAPTERS[1].title,
    r: 0,
    offset: off1 >= 0 ? off1 : 0,
    length: quote1.length,
    color: 'amber',
    text: quote1,
    note: '试试点击正文中的彩色高亮，可以直接编辑想法或切换颜色。',
    created: now - 60000,
  });

  await dbPut('marks', {
    id: uid(),
    bookId: id,
    type: 'ex',
    ch: 4,
    chTitle: SAMPLE_CHAPTERS[4].title,
    r: 0.65,
    offset: off2 >= 0 ? off2 : 0,
    length: quote2.length,
    color: 'sage',
    text: quote2,
    note: '东坡旷达之境，常读常新。',
    created: now - 30000,
  });

  return book;
}
