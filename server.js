'use strict';
/* InfoIsland 实时信息聚合服务（零依赖，Node 20）
 * - 定时抓取多个 RSS/Atom 源
 * - 关键词打分 → 自动归入 8 个信息岛
 * - 标题指纹去重、按时间排序、每岛限量
 * - 内存缓存 + /tmp 快照兜底，抓取失败不影响页面
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 8000;
const HOST = '0.0.0.0';
/* 生产环境从 public/ 提供静态文件；本地开发时直接以项目根目录为站点根 */
const PUBLIC_DIR = process.env.PUBLIC_DIR
  || (fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname);
const CACHE_TTL_MS = 15 * 60 * 1000;
const FEED_TIMEOUT_MS = 7000;
const FEED_MAX_BYTES = 4 * 1024 * 1024;
const PER_MODULE_LIMIT = 25;   // AI 主岛需要 25 条；其他岛同样保留更多实时内容，前端按岛展示与搜索
const SNAPSHOT_DIR = path.join(process.env.TMPDIR || '/tmp', 'infoisland');

/* ---------- 采集源 ---------- */
/* scope：这条源只允许归入哪些岛（避免科技媒体的社会/健康类报道跑进校园生活岛）
 * gate ：只有标题或摘要命中这些词的条目才保留（综合新闻源里只挑与校园生活有关的） */
const TECH_SCOPE = ['ai-models', 'tech', 'learning', 'coding', 'career'];
const FEEDS = [
  { url: 'https://www.qbitai.com/feed', source: '量子位', module: 'ai-models', scope: TECH_SCOPE },
  { url: 'https://www.ithome.com/rss/', source: 'IT之家', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://www.ifanr.com/feed', source: '爱范儿', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://sspai.com/feed', source: '少数派', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://rss.cnbeta.com.tw/', source: 'cnBeta', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://techcrunch.com/feed/', source: 'TechCrunch', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://www.theverge.com/rss/index.xml', source: 'The Verge', module: 'tech', scope: TECH_SCOPE },
  { url: 'https://www.oschina.net/news/rss', source: '开源中国', module: 'coding', scope: TECH_SCOPE },
  { url: 'https://github.blog/feed/', source: 'GitHub Blog', module: 'coding', scope: TECH_SCOPE },
  { url: 'https://www.ruanyifeng.com/blog/atom.xml', source: '阮一峰', module: 'coding', scope: TECH_SCOPE },
  { url: 'https://www.freecodecamp.org/news/rss/', source: 'freeCodeCamp', module: 'learning', scope: TECH_SCOPE },
  /* 校园生活：教育资讯、考试与综合新闻 */
  { url: 'https://www.eol.cn/rss.xml', source: '中国教育在线', module: 'notice' },
  { url: 'https://www.chinanews.com.cn/rss/edu.xml', source: '中新网教育', module: 'notice' },
  { url: 'https://www.chinanews.com.cn/rss/health.xml', source: '中新网健康', module: 'health', scope: ['health'] },
  { url: 'https://www.chinanews.com.cn/rss/sports.xml', source: '中新网体育', module: 'club', gate: /大学生|高校|校园|学生|青年|大学|中小学|运动会|体测/ },
  { url: 'https://www.chinanews.com.cn/rss/culture.xml', source: '中新网文化', module: 'club', gate: /校园|高校|大学生|青年|学生|大学|中小学|社团|文艺/ },
  { url: 'https://www.chinanews.com.cn/rss/society.xml', source: '中新网社会', module: 'life', gate: /高校|大学|校园|大学生|学生|学校|教育部|青年|求职|实习|就业|考试|诈骗|反诈|食品安全|快递|交通|出行|暴雪|地震|流感|心理/ },
];

/* ---------- 分类规则：命中词越多分越高；[词, 权重] 用于把强特征词拉开差距 ---------- */
const MODULE_RULES = {
  english: [['英语', 2], ['四六级', 3], '四级', '六级', ['雅思', 2], ['托福', 2], '口语', '听力', '单词', '词汇', '英文', ['ielts', 2], ['toefl', 2], ['cet', 2], '外语', '翻译'],
  grad: [['考研', 3], '研考', ['研究生', 2], ['推免', 2], ['保研', 2], '复试', ['硕士', 2], ['博士', 2], '招生', '研招', '调剂', '导师', '学位论文', ['升学', 2], ['留学', 2], '出国', '签证', '夏令营', '预推免', '海外院校', '交换生', '访学', '学位'],
  career: [['就业', 2], ['招聘', 2], ['校招', 2], ['实习', 2], ['求职', 2], '简历', '面试', '内推', '岗位', '薪资', '裁员', '录用', ['秋招', 2], ['春招', 2], ['公务员', 3], ['国考', 2], ['省考', 2], ['选调', 3], ['事业单位', 2], '编制', '公考', '毕业生'],
  exam: [['教资', 4], ['教师资格', 4], ['计算机等级', 4], ['普通话', 4], ['软考', 4], ['一建', 5], ['二建', 5], ['建造师', 6], ['环评师', 6], ['社工', 4], ['社会工作者', 4], ['护师', 6], ['注册', 2], ['工程师', 2], ['考证', 3], ['证书', 2], ['职业资格', 3], ['职业技能', 2], '技能等级', '资格考试', '等级考试', ['准考证', 2], ['备考', 2], ['成绩查询', 2], ['查分', 2], ['合格线', 2], ['报名时间', 2], ['报名入口', 2], ['报名条件', 2], ['考试时间', 2], ['考试科目', 2], 'hsk', 'ncre'],
  'ai-models': ['大模型', '模型', 'gpt', 'claude', 'gemini', 'deepseek', 'kimi', 'qwen', '通义', '文心', '盘古', 'minimax', '智谱', 'glm', '智能体', 'agent', '人工智能', 'ai', '算力', '英伟达', 'nvidia', '机器学习', '深度学习', 'llm', '推理', '生成式'],
  learning: ['课程', '教程', '学习', '免费课', '公开课', '训练营', '入门', '课件', '学习资料', '学习路线', '教学', '培训'],
  coding: ['编程', '代码', 'python', 'javascript', '前端', '后端', 'git', 'github', '开源', '框架', '算法', '数据结构', '程序员', '开发', '部署', 'docker', '数据库', 'linux', 'rust', 'api', '编译器', '版本'],
  /* 校园机会：必须是「学生相关」且「活动/竞赛类」才收，避免把教育行业会议塞进来 */
  campus: [['竞赛', 2], ['大赛', 2], ['讲座', 2], ['冬令营', 2], ['训练营', 2], ['科学奖', 3], ['颁奖', 2], ['数模', 2], ['建模', 2],
    { all: [/大学生|高校|学生|青年|校园|大学|中小学/, /竞赛|大赛|比赛|讲座|论坛|活动|营|志愿|创业|实习|招聘/], score: 3 }],
  notice: [['奖学金', 3], ['助学金', 3], ['助学贷款', 3], ['资助', 2], ['补助', 2], ['绿色通道', 3], '通知', '公告', ['公示', 2], ['印发', 2], ['政策', 2], ['教育部', 2], '高校', '大学', '学校', '教育', '规定', '办法', '意见', '方案', '规划', '治理', '整治', ['新政', 2], '校长', ['任免', 2], '师生', ['教务', 2], ['选课', 2], ['学费', 2], ['减免', 2], ['评优', 2], ['表彰', 2], ['放假', 2], '巡视', '整改'],
  club: [['社团', 3], '体育', ['运动会', 2], ['篮球', 2], ['足球', 2], ['排球', 2], ['羽毛球', 2], '乒乓', ['马拉松', 2], ['联赛', 2], '赛事', ['文艺', 2], ['演出', 2], ['音乐', 2], ['话剧', 2], '艺术', '电影', ['歌手', 2], ['体测', 3], ['场馆', 2]],
  health: [['心理', 3], '健康', ['医院', 2], ['医生', 2], ['医保', 3], ['体检', 2], ['医疗', 2], ['疾病', 2], ['流感', 2], ['疫苗', 2], ['病毒', 2], ['睡眠', 2], ['抑郁', 2], ['焦虑', 2], ['急救', 2], '癌', ['卒中', 2], '药', ['就诊', 2], '报销'],
  life: [['食堂', 3], ['宿舍', 3], ['快递', 3], ['维修', 2], ['报修', 3], ['校园卡', 3], ['水电', 2], ['超市', 2], ['打印', 2], ['校车', 3], ['办事', 2], ['外卖', 2], ['餐饮', 2], ['后勤', 3], ['物业', 2], ['空调', 2], ['热水', 2], '安全', ['诈骗', 3], ['反诈', 3], ['骗保', 2], '交通', ['出行', 2], ['暴雪', 2], ['地震', 2], '天气', ['食品安全', 2], '消费', ['维权', 2], ['住宿', 2], '火车', '机票'],
  practice: [['志愿', 2], ['志愿者', 2], ['公益', 2], ['社会实践', 3], ['三下乡', 3], ['返家乡', 3], ['创新创业', 3], ['创业', 2], ['大创', 3], ['挑战杯', 3], ['互联网+', 3], ['孵化', 2], ['路演', 2], ['支教', 2], '科研', ['课题组', 2], '论文'],
  market: [['二手', 2], ['闲置', 3], ['失物', 3], ['招领', 3], ['拼车', 3], '交易', ['租赁', 2], ['回收', 2], ['租房', 2]],
};

const HOT_WORDS = ['发布', '上线', '推出', '开源', '免费', '突破', '重磅', '首次', '正式', '新版', '发布', 'launch', 'release', 'open source', 'free'];

const MODULE_TAG = {
  'ai-models': 'AI', tech: '科技', learning: '学习', campus: '校园',
  english: '英语', coding: '编程', career: '求职', grad: '考研',
  life: '生活', notice: '通知', exam: '考证', club: '文体', health: '健康', market: '二手', practice: '实践',
};

/* ---------- 工具 ---------- */
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function cleanText(s, max) {
  const text = decodeEntities(String(s || ''))
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/[，。、；：,.;:\s]+$/, '') + '…';
}

function pick(block, tag) {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
  return m ? m[1] : '';
}

function pickLink(block) {
  const atom = block.match(/<link[^>]*href=["']([^"']+)["']/i);
  if (atom) return atom[1];
  const rss = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
  return rss ? decodeEntities(rss[1].trim()) : '';
}

function relativeTime(date) {
  const diff = Date.now() - date.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const hour = Math.floor(min / 60);
  if (hour < 24) return hour + ' 小时前';
  const day = Math.floor(hour / 24);
  if (day === 1) return '昨天';
  if (day < 30) return day + ' 天前';
  return date.toISOString().slice(0, 10);
}

function classify(title, summary, fallback, scope) {
  const text = (title + ' ' + summary).toLowerCase();
  let best = fallback, bestScore = 0;
  for (const [moduleId, words] of Object.entries(MODULE_RULES)) {
    if (scope && !scope.includes(moduleId)) continue;
    let score = 0;
    for (const rule of words) {
      if (rule && rule.all) { if (rule.all.every(re => re.test(text))) score += rule.score; continue; }   // 组合条件：全部命中才计分
      const w = Array.isArray(rule) ? rule[0] : rule;
      if (text.includes(w)) score += Array.isArray(rule) ? rule[1] : (w.length > 3 ? 2 : 1);
    }
    if (score > bestScore) { bestScore = score; best = moduleId; }
  }
  return best;
}

/* 解析发布时间：多数源是标准 RFC822，个别源（如中国教育在线）写成「星期二, 15 十二月 2026 15:14:00 +0800」 */
const CN_MONTH = { 一月: 0, 二月: 1, 三月: 2, 四月: 3, 五月: 4, 六月: 5, 七月: 6, 八月: 7, 九月: 8, 十月: 9, 十一月: 10, 十二月: 11 };
function parseDate(raw) {
  const text = decodeEntities(String(raw || '').trim());
  const cn = text.match(/(\d{1,2})\s*([一二三四五六七八九十]+月)\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*([+-])(\d{2})(\d{2}))?/);
  if (cn && CN_MONTH[cn[2]] !== undefined) {
    const offset = cn[7] ? (Number(cn[8]) * 60 + Number(cn[9])) * (cn[7] === '-' ? -1 : 1) : 480;   // 没写时区按东八区
    return new Date(Date.UTC(+cn[3], CN_MONTH[cn[2]], +cn[1], +(cn[4] || 0), +(cn[5] || 0), +(cn[6] || 0)) - offset * 60000);
  }
  return text ? new Date(text) : new Date();
}

function isHot(title, publishedAt) {
  const age = Date.now() - publishedAt;
  if (age > 36 * 3600 * 1000) return false;
  const lower = title.toLowerCase();
  return HOT_WORDS.some(w => lower.includes(w));
}

function fingerprint(title) {
  return String(title).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '').slice(0, 32);
}

/* ---------- 抓取与解析 ---------- */
/* 读取响应正文，最多 maxBytes 字节：源站返回异常大的内容时不会把内存撑爆 */
async function readLimited(res, maxBytes) {
  if (!res.body || !res.body.getReader) return res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); break; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchFeed(feed) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(feed.url, {
      signal: ac.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; InfoIslandBot/1.0)', accept: 'application/rss+xml, application/xml, text/xml, */*' },
    });
    if (!res.ok) return { feed, items: [], error: 'HTTP ' + res.status };
    const xml = await readLimited(res, FEED_MAX_BYTES);
    const blocks = [...xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)].map(m => m[0]);
    const items = [];
    for (const block of blocks.slice(0, 60)) {
      const title = cleanText(pick(block, 'title'), 90);
      if (!title || title.length < 4) continue;
      const desc = pick(block, 'description') || pick(block, 'summary') || pick(block, 'content') || '';
      const summary = cleanText(desc, 70);
      if (feed.gate && !feed.gate.test(title + ' ' + summary)) continue;
      /* 链接一律解析成绝对地址，且只保留 http/https：来源里的 javascript: 之类不会进页面 */
      let link = '';
      try { link = new URL(decodeEntities(pickLink(block).trim()), feed.url).href; } catch (_) { link = ''; }
      if (!/^https?:\/\//i.test(link)) continue;
      const date = parseDate(pick(block, 'pubDate') || pick(block, 'published') || pick(block, 'updated') || pick(block, 'date'));
      if (Number.isNaN(date.getTime())) continue;
      items.push({
        title,
        url: link,
        source: feed.source,
        summary: summary || title,
        detail: cleanText(desc, 320) || title,
        publishedAt: date.getTime(),
        time: relativeTime(date),
        module: classify(title, summary, feed.module, feed.scope),
        hot: isHot(title, date.getTime()),
        tag: '',
      });
    }
    return { feed, items, error: null };
  } catch (e) {
    return { feed, items: [], error: e.name || String(e) };
  } finally {
    clearTimeout(timer);
  }
}

async function collect() {
  const results = await Promise.all(FEEDS.map(fetchFeed));
  const seen = new Set();
  const all = [];
  const okSources = [];
  const failed = [];
  for (const r of results) {
    if (r.items.length) okSources.push(r.feed.source);
    else failed.push({ source: r.feed.source, error: r.error });
    for (const it of r.items) {
      const key = fingerprint(it.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      it.tag = MODULE_TAG[it.module] || '资讯';
      all.push(it);
    }
  }
  all.sort((a, b) => b.publishedAt - a.publishedAt);

  const byModule = {};
  for (const it of all) {
    if (!byModule[it.module]) byModule[it.module] = [];
    byModule[it.module].push(it);
  }
  /* 每岛最多 25 条：重点/热点优先，其余按发布时间；不能只按时间把重要旧闻挤掉 */
  for (const [module, list] of Object.entries(byModule)) {
    list.sort((a, b) => Number(b.hot) - Number(a.hot) || b.publishedAt - a.publishedAt);
    if (list.length > PER_MODULE_LIMIT) list.length = PER_MODULE_LIMIT;
  }
  const items = Object.values(byModule).flat().map((it, i) => ({ id: 'live-' + i, ...it }));
  const counts = {};
  for (const [k, v] of Object.entries(byModule)) counts[k] = v.length;

  return {
    items,
    sync: {
      mode: items.length ? 'live' : 'empty',
      label: items.length ? '实时' : '暂无实时内容',
      updatedAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
      sources: okSources.length,
      total: items.length,
      counts,
      failed,
    },
    fetchedAt: Date.now(),
  };
}

/* ---------- 缓存 ---------- */
let cache = null;
let refreshing = null;

function loadSnapshot() {
  try {
    const file = path.join(SNAPSHOT_DIR, 'news.json');
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && Array.isArray(data.items) && data.items.length) return data;
    }
  } catch (_) { /* 快照不可用时忽略 */ }
  return null;
}

function saveSnapshot(data) {
  try {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SNAPSHOT_DIR, 'news.json'), JSON.stringify(data), 'utf8');
  } catch (_) { /* 写入失败不影响服务 */ }
}

function refresh(force) {
  if (refreshing) return refreshing;
  const fresh = cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS;
  if (fresh && !force) return Promise.resolve(cache);
  refreshing = collect()
    .then(data => {
      if (data.items.length) { cache = data; saveSnapshot(data); }
      else if (!cache) cache = loadSnapshot() || data;
      return cache;
    })
    .catch(() => cache || loadSnapshot() || { items: [], sync: { mode: 'empty' }, fetchedAt: Date.now() })
    .finally(() => { refreshing = null; });
  return refreshing;
}

function getNews() {
  if (cache) {
    refresh(false); // 后台刷新，当前请求先返回旧数据
    return Promise.resolve(cache);
  }
  return Promise.race([
    refresh(true),
    new Promise(resolve => setTimeout(() => resolve(loadSnapshot() || { items: [], sync: { mode: 'warming' }, fetchedAt: 0 }), 2500)),
  ]);
}

/* ---------- 翻译：浏览器不支持内置翻译时，由服务端代为请求公开的免密钥翻译接口 ---------- */
const TRANSLATE_TIMEOUT_MS = 8000;
const TRANSLATE_MAX_CHARS = 1500;     // 单次请求允许的原文长度
const TRANSLATE_CHUNK = 400;          // 对方接口单次查询上限 500 字符，留出余量
const TRANSLATE_CACHE_MAX = 400;
const TRANSLATE_PER_MIN = 60;         // 每个 IP 每分钟最多请求次数：别让公开接口的每日额度被刷光
const translateCache = new Map();
const translateHits = new Map();

/* 在句末标点处断句，凑够 max 字符就切一刀；没有标点的长句直接按长度硬切 */
function chunkText(text, max) {
  const chunks = [];
  let cur = '';
  for (const part of text.split(/(?<=[.!?;])\s+/)) {
    if (!cur) { cur = part; continue; }
    if (cur.length + 1 + part.length <= max) cur += ' ' + part;
    else { chunks.push(cur); cur = part; }
  }
  if (cur) chunks.push(cur);
  return chunks.flatMap(c => {
    if (c.length <= max) return [c];
    const parts = [];
    for (let i = 0; i < c.length; i += max) parts.push(c.slice(i, i + max));
    return parts;
  });
}

/* 公开的免密钥翻译接口：服务端只在浏览器内置翻译和浏览器直连都失败时兜底 */
async function translateByMyMemory(chunk) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const api = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(chunk) + '&langpair=en|zh-CN';
    const res = await fetch(api, { signal: ac.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; InfoIslandBot/1.0)' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const out = data && data.responseData && data.responseData.translatedText;
    /* 额度用完或超长时对方仍回 200，但 responseStatus 不是 200、译文是一句警告，不能当结果用 */
    if (!out || Number(data.responseStatus) !== 200 || /^MYMEMORY WARNING/i.test(out)) throw new Error('bad response ' + data.responseStatus + ' ' + String(out).slice(0, 80));
    return decodeEntities(out);
  } finally {
    clearTimeout(timer);
  }
}

async function translateChunk(chunk) {
  const hit = translateCache.get(chunk);
  if (hit) return hit;
  const text = await translateByMyMemory(chunk);
  if (translateCache.size >= TRANSLATE_CACHE_MAX) translateCache.delete(translateCache.keys().next().value);
  translateCache.set(chunk, text);
  return text;
}

async function translate(text) {
  const out = [];
  for (const chunk of chunkText(text, TRANSLATE_CHUNK)) out.push(await translateChunk(chunk));   // 顺序请求，不把对方接口打满
  return out.join(' ');
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function allowTranslate(ip) {
  const now = Date.now();
  let entry = translateHits.get(ip);
  if (!entry || now >= entry.resetAt) { entry = { count: 0, resetAt: now + 60000 }; translateHits.set(ip, entry); }
  entry.count++;
  if (translateHits.size > 1000) for (const [k, v] of translateHits) if (now >= v.resetAt) translateHits.delete(k);
  return entry.count <= TRANSLATE_PER_MIN;
}

/* ---------- 专业点评：学生真实点评存在服务端（内存 + 快照文件），按 IP 限流 ---------- */
const REVIEW_MAJORS = ['cs', 'ee', 'me', 'econ', 'lang', 'med'];
const REVIEW_TAGS = ['课程硬核', '作业偏多', '就业去向好', '考研氛围浓', '导师负责', '设备齐全', '竞赛机会多', '实习机会多'];
const REVIEW_MAX = 500;                 // 最多保留的点评条数
const REVIEW_BODY_MAX = 4096;           // 单次提交正文上限（字节）
const REVIEW_PER_WINDOW = 8;            // 每个 IP 10 分钟最多发布 8 条
const REVIEW_WINDOW_MS = 10 * 60 * 1000;
const REVIEW_FILE = path.join(SNAPSHOT_DIR, 'reviews.json');
const reviewHits = new Map();
let reviews = null;

/* 去掉控制字符、合并空白，并截到指定长度：存下来和展示出来的都是纯文本 */
function cleanInput(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isReview(r) {
  return !!r && typeof r.id === 'string' && REVIEW_MAJORS.includes(r.major)
    && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5
    && typeof r.text === 'string' && !!r.text.trim();
}

function loadReviews() {
  try {
    const data = JSON.parse(fs.readFileSync(REVIEW_FILE, 'utf8'));
    if (Array.isArray(data)) return data.filter(isReview).slice(0, REVIEW_MAX);
  } catch (_) { /* 没有快照或文件损坏：从空列表开始 */ }
  return [];
}

function saveReviews() {
  try {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const tmp = REVIEW_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(reviews), 'utf8');
    fs.renameSync(tmp, REVIEW_FILE);   // 先写临时文件再改名：中途出错不会留下半截文件
  } catch (e) {
    console.warn('[infoisland] save reviews failed:', e && e.message);
  }
}

function getReviews() {
  if (!reviews) reviews = loadReviews();
  return reviews;
}

/* 校验并生成一条点评；不合法时返回 { status, error } */
function makeReview(body) {
  let data;
  try { data = JSON.parse(body); } catch (_) { return { status: 400, error: 'invalid json' }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { status: 400, error: 'invalid payload' };
  const major = String(data.major || '');
  if (!REVIEW_MAJORS.includes(major)) return { status: 400, error: 'unknown major' };
  const rating = Number(data.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { status: 400, error: 'rating must be an integer 1-5' };
  const text = cleanInput(data.text, 300);
  if (text.length < 8) return { status: 400, error: 'text too short' };
  const name = cleanInput(data.name, 16) || '匿名同学';
  const tags = Array.isArray(data.tags)
    ? [...new Set(data.tags.filter(t => REVIEW_TAGS.includes(t)))].slice(0, 3)
    : [];
  return {
    status: 201,
    review: {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      major, name, rating, tags, text,
      createdAt: Date.now(),
    },
  };
}

function allowReview(ip) {
  const now = Date.now();
  let entry = reviewHits.get(ip);
  if (!entry || now >= entry.resetAt) { entry = { count: 0, resetAt: now + REVIEW_WINDOW_MS }; reviewHits.set(ip, entry); }
  entry.count++;
  if (reviewHits.size > 2000) for (const [k, v] of reviewHits) if (now >= v.resetAt) reviewHits.delete(k);
  return entry.count <= REVIEW_PER_WINDOW;
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ---------- HTTP ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

/* 只对外提供页面本身用到的文件（服务端代码、依赖清单等不在其中） */
const STATIC_ALLOW = /^\/(index\.html|favicon\.ico|css\/|js\/|assets\/)/;

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (_) { res.writeHead(400); return res.end('Bad Request'); }
  if (rel.endsWith('/')) rel += 'index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  /* 先解码、规范化，再判断白名单：/js/..%2fserver.js 这类路径骗不过去 */
  const safeRel = '/' + path.relative(PUBLIC_DIR, filePath).split(path.sep).join('/');
  if (!STATIC_ALLOW.test(safeRel)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not Found'); }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not Found'); }
    /* 协商缓存：浏览器每次都来问一声，没变化就回 304，省流量、弱网下也能秒开 */
    const etag = 'W/"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
    const headers = {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      etag,
      'last-modified': stat.mtime.toUTCString(),
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, 'content-length': stat.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Bad Request');
  }
  const pathname = url.pathname;
  const isGet = req.method === 'GET' || req.method === 'HEAD';

  if (pathname === '/api/reviews') {
    if (isGet) return sendJson(res, 200, { reviews: getReviews(), majors: REVIEW_MAJORS, tags: REVIEW_TAGS });
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'GET, HEAD, POST' }); return res.end('Method Not Allowed'); }
    if (!/application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'json only' });
    if (!allowReview(clientIp(req))) return sendJson(res, 429, { error: 'too many requests' });
    return readBody(req, REVIEW_BODY_MAX)
      .then(body => {
        const out = makeReview(body);
        if (!out.review) return sendJson(res, out.status, { error: out.error });
        getReviews().unshift(out.review);
        if (reviews.length > REVIEW_MAX) reviews.length = REVIEW_MAX;
        saveReviews();
        sendJson(res, 201, { review: out.review });
      })
      .catch(e => sendJson(res, e && e.status === 413 ? 413 : 400, { error: e && e.status === 413 ? 'payload too large' : 'bad request' }));
  }
  if (!isGet) { res.writeHead(405); return res.end('Method Not Allowed'); }

  if (pathname === '/api/health') return sendJson(res, 200, { ok: true, uptime: process.uptime() });
  if (pathname === '/api/news') {
    return getNews().then(data => sendJson(res, 200, data)).catch(() => sendJson(res, 500, { items: [], sync: { mode: 'error' } }));
  }
  if (pathname === '/api/translate') {
    const text = (url.searchParams.get('text') || '').trim();
    const from = url.searchParams.get('from') || 'en';
    const to = url.searchParams.get('to') || 'zh';
    if (from !== 'en' || to !== 'zh') return sendJson(res, 400, { error: 'unsupported language pair' });
    if (!text) return sendJson(res, 400, { error: 'missing text' });
    if (text.length > TRANSLATE_MAX_CHARS) return sendJson(res, 400, { error: 'text too long' });
    if (!allowTranslate(clientIp(req))) return sendJson(res, 429, { error: 'too many requests' });
    return translate(text)
      .then(t => sendJson(res, 200, { text: t, from, to }))
      .catch(e => {
        console.warn('[infoisland] translate failed:', e && e.message);
        sendJson(res, 502, { error: 'translate unavailable' });
      });
  }
  return serveStatic(req, res, pathname);
});

server.on('error', err => { console.error('[infoisland] server error:', err.message); process.exit(1); });

server.listen(PORT, HOST, () => {
  console.log('[infoisland] listening on ' + HOST + ':' + PORT);
  refresh(true).then(d => console.log('[infoisland] warm-up done, items=' + (d && d.items ? d.items.length : 0))).catch(() => {});
});

server.on('clientError', (err, socket) => {
  try { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); } catch (_) { /* 连接已关闭 */ }
});

/* 定时抓取：不依赖访问，每 15 分钟强制刷新一次。
   不能用 refresh(false)：抓取本身耗时数秒，到点时缓存可能仍被判为 fresh，
   从而跳过本轮，无人访问时实际间隔会漂到约 30 分钟。 */
setInterval(() => { refresh(true).catch(() => {}); }, CACHE_TTL_MS);
