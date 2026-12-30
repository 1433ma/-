/* ========== InfoIsland 交互逻辑（3D 版） ========== */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  let activeModule = null;
  let activeFilter = "all";
  let pendingFocusKey = null;

  const getModule = (id) => MODULES.find((m) => m.id === id);
  const itemsOf = (moduleId) => ITEMS.filter((i) => i.module === moduleId);
  const AI_SAMPLE = ITEMS.filter((i) => i.module === "ai-models").map((i) => ({ ...i }));
  /* 保留启动时的原始指南池：ITEMS 会被实时刷新整体替换，不能从替换后的列表再找指南，
     否则第一次补入的 demo 条目在第二轮会被 !i.demo 排除，反复同步后部分岛会变空。 */
  const TOPIC_SAMPLE = ITEMS.filter((i) => i.module !== "ai-models").map((i) => ({ ...i }));
  const aiLevelRank = { high: 0, normal: 1, low: 2 };
  const levelLabel = { high: "重点", normal: "常规", low: "次要" };
  /* AI 岛最终始终保持 15 重点 / 5 常规 / 5 次要；实时条目先按原重要度与时间排序，再统一分级 */
  function normalizeAILevels() {
    const rank = { high: 0, normal: 1, low: 2 };
    let ai = ITEMS.filter((i) => i.module === "ai-models");
    ai.sort((a, b) => {
      const ra = rank[a.level] ?? (a.hot ? 0 : 1), rb = rank[b.level] ?? (b.hot ? 0 : 1);
      if (ra !== rb) return ra - rb;
      return (b.publishedAt || 0) - (a.publishedAt || 0);
    });
    if (ai.length > 25) {
      const remove = new Set(ai.slice(25));
      for (let index = ITEMS.length - 1; index >= 0; index--) {
        if (remove.has(ITEMS[index])) ITEMS.splice(index, 1);
      }
      ai = ai.slice(0, 25);
    }
    ai.forEach((it, index) => {
      it.level = index < 15 ? "high" : index < 20 ? "normal" : "low";
      it.hot = it.level === "high";
    });
  }
  const colorOf = (id) => getModule(id)?.color || "#5B8DEF";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function showToast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._tm);
    t._tm = setTimeout(() => (t.hidden = true), 1800);
  }

  function highlight(text, q) {
    if (!q) return esc(text);
    const safe = esc(text);
    const re = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig");
    return safe.replace(re, '<mark>$1</mark>');
  }

  /* 外链只放行 http/https：来源里的 javascript: 之类不会变成可点击的链接 */
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? esc(u) : "");

  /* ---------- 收藏：存在本机浏览器（localStorage）里，刷新、关页都不会丢 ---------- */
  const FAV_STORE = "infoisland.favorites.v1";
  /* 实时条目的 id 每次同步都会变，所以用链接当唯一标识；没有链接的示例条目用固定 id */
  const itemKey = (it) => it.url || it.id || it.module + "::" + it.title;
  const plain = (s) => String(s || "").replace(/<[^>]+>/g, "");
  const savedTime = (ts) => {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  };

  function loadFavorites() {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_STORE) || "[]");
      if (!Array.isArray(arr)) return [];
      return arr.filter((f) => f && typeof f.key === "string" && typeof f.title === "string").slice(0, 500);
    } catch (_) {
      return [];
    }
  }
  function saveFavorites() {
    try { localStorage.setItem(FAV_STORE, JSON.stringify(favorites)); } catch (_) { /* 存储不可用时只在本次会话内有效 */ }
  }
  let favorites = loadFavorites();
  const isFav = (it) => favorites.some((f) => f.key === itemKey(it));
  function toggleFav(it) {
    const key = itemKey(it);
    const i = favorites.findIndex((f) => f.key === key);
    if (i >= 0) { favorites.splice(i, 1); saveFavorites(); return false; }
    favorites.unshift({
      key, title: it.title, summary: it.summary, detail: it.detail, url: it.url || "",
      source: it.source, module: it.module, tag: it.tag, time: it.time, savedAt: Date.now(),
    });
    if (favorites.length > 500) favorites.length = 500;
    saveFavorites();
    return true;
  }
  function renderFavBadge() {
    const b = $("#favBadge");
    if (!b) return;
    b.textContent = String(favorites.length);
    b.hidden = favorites.length === 0;
  }

  /* ---------- 翻译：英文条目可以翻成中文 ---------- */
  /* 字母多、汉字少 → 认为是英文内容 */
  function isEnglish(text) {
    const s = String(text || "");
    const latin = (s.match(/[A-Za-z]/g) || []).length;
    const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return latin >= 6 && cjk * 4 < latin;
  }
  const zhCache = new Map();   // 条目标识 → { title, summary, detail }（已翻好的译文）
  const showZh = new Set();    // 当前正在显示译文的条目
  let translatorPromise = null;

  /* 外部接口都可能卡住：超时就放弃，改走别的路 */
  const withTimeout = (promise, ms) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);

  /* 优先用浏览器内置翻译（Chrome/Edge 新版）；没有、不可用或迟迟不响应时返回 null，改走服务端 */
  function getBrowserTranslator() {
    if (!translatorPromise) {
      translatorPromise = (async () => {
        const T = window.Translator;
        if (!T || !T.availability || !T.create) return null;
        try {
          const state = await withTimeout(T.availability({ sourceLanguage: "en", targetLanguage: "zh" }), 3000);
          if (state === "unavailable") return null;
          return await withTimeout(T.create({ sourceLanguage: "en", targetLanguage: "zh" }), 4000);
        } catch (_) {
          return null;
        }
      })();
    }
    return translatorPromise;
  }

  /* 接口返回的译文里 HTML 实体是原样保留的，显示前还原（渲染时一律转义，不会变成标签） */
  const decodeEntities = (s) => String(s)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");

  /* 公开免密钥翻译接口：单次查询上限 500 字符 */
  async function translateByMyMemory(text) {
    const res = await withTimeout(fetch("https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) + "&langpair=en|zh-CN"), 9000);
    if (!res.ok) throw new Error("mymemory http " + res.status);
    const data = await res.json();
    const out = data && data.responseData && data.responseData.translatedText;
    if (!out || Number(data.responseStatus) !== 200 || /^MYMEMORY WARNING/i.test(out)) throw new Error("mymemory bad response");
    return decodeEntities(out);
  }

  /* 内置翻译 → 浏览器直连接口（走用户自己的网络）→ 服务端代为请求（长文本由服务端分块） */
  async function translateText(text) {
    const t = await getBrowserTranslator();
    if (t) {
      try {
        const out = await withTimeout(t.translate(text), 8000);
        if (out) return out;
      } catch (_) { /* 内置翻译失败，继续往下 */ }
    }
    if (text.length <= 450) {
      try {
        const out = await translateByMyMemory(text);
        if (out) return out;
      } catch (_) { /* 直连失败，继续走服务端 */ }
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const res = await fetch("./api/translate?from=en&to=zh&text=" + encodeURIComponent(text), { signal: ac.signal });
      if (!res.ok) throw new Error("translate http " + res.status);
      const data = await res.json();
      if (!data || !data.text) throw new Error("translate empty");
      return data.text;
    } finally {
      clearTimeout(timer);
    }
  }

  async function translateItem(it) {
    const parts = [...new Set([it.title, it.summary, it.detail].filter(Boolean))];
    const out = await Promise.all(parts.map(translateText));
    const map = new Map(parts.map((s, i) => [s, out[i]]));
    zhCache.set(itemKey(it), {
      title: map.get(it.title) || it.title,
      summary: map.get(it.summary) || it.summary,
      detail: map.get(it.detail) || it.detail,
    });
    showZh.add(itemKey(it));
  }

  function matchItem(it, q) {
    return (
      it.title.toLowerCase().includes(q) ||
      it.summary.toLowerCase().includes(q) ||
      it.detail.toLowerCase().includes(q) ||
      it.tag.toLowerCase().includes(q) ||
      it.source.toLowerCase().includes(q)
    );
  }

  /* ---------- 实时数据 ---------- */
  async function fetchLive() {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 9000);
    try {
      const res = await fetch("./api/news", { signal: ac.signal, cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !Array.isArray(data.items) || !data.items.length) return null;
      return data;
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* 校园生活服务类岛：常备指南（办事流程、预约方式、避坑提醒）是主体内容，实时资讯只是补充，所以始终保留；
     * 生活类岛把指南排在前面，其余岛实时资讯在前。 */
  const GUIDE_MODULES = new Set(["life", "notice", "exam", "club", "health", "market", "practice"]);
  const GUIDE_FIRST = new Set(["life", "health", "market", "practice"]);

  function applyLive(data) {
    const liveCount = {};
    data.items.forEach((i) => { liveCount[i.module] = (liveCount[i.module] || 0) + 1; });
    const demo = TOPIC_SAMPLE.filter((i) => GUIDE_MODULES.has(i.module) || !(liveCount[i.module] >= 4))
      .map((i) => ({ ...i, demo: true }));
    /* AI 主岛固定补足 25 条：实时资讯优先，缺口用内置指南/示例补充；按标题去重，不重复塞同一条 */
    const liveAI = data.items.filter((i) => i.module === "ai-models");
    const aiKeys = new Set(liveAI.map((i) => String(i.title || "").trim().toLowerCase()));
    const aiPool = [...AI_SAMPLE.filter((i) => i.demo), ...AI_SAMPLE.filter((i) => !i.demo)];
    const aiFill = liveAI.length < 25 ? aiPool.filter((i) => !aiKeys.has(String(i.title || "").trim().toLowerCase()))
      .slice(0, 25 - liveAI.length)
      .map((i) => ({ ...i, demo: true, aiFill: true })) : [];
    const next = [
      ...demo.filter((i) => GUIDE_FIRST.has(i.module)),   // 生活类岛：指南在前
      ...data.items,
      ...aiFill,
      ...demo.filter((i) => !GUIDE_FIRST.has(i.module)),
    ];
    ITEMS.length = 0;
    next.forEach((i) => ITEMS.push(i));
    normalizeAILevels();
    if (window.InfoScene && InfoScene.setCounts) {
      const counts = {};
      MODULES.forEach(m => { counts[m.id] = itemsOf(m.id).length; });
      InfoScene.setCounts(counts);
    }
    Object.assign(SYNC_INFO, {
      mode: "live",
      label: data.sync.label || "实时",
      updatedAt: data.sync.updatedAt || "刚刚",
      sources: data.sync.sources || 0,
      nextSync: "每 15 分钟自动同步",
      demoModules: [...new Set(demo.map((i) => i.module))],
    });
  }

  function refreshFromLive() {
    return fetchLive().then((data) => {
      if (!data) return;
      applyLive(data);
      renderSyncChip();
      if (window.InfoScene && InfoScene.setNews) {
        InfoScene.setNews(
          ITEMS.map((it) => ({ id: it.id, url: it.url, title: it.title, module: it.module, hot: it.hot, level: it.level, color: colorOf(it.module) })),
          Object.fromEntries(MODULES.map((m) => [m.id, itemsOf(m.id).length]))
        );
      }
    });
  }

  /* ---------- 场景控制 UI ---------- */
  function updateSailingUI(mode) {
    const active = mode && mode !== "auto";
    const btn = $("#sailBtn");
    btn.classList.toggle("active", !!active);
    btn.querySelector("span").textContent = active
      ? (mode === "manual" ? "退出驾驶" : "退出探索")
      : "开船探索";
    $("#sailingHelp").hidden = !active;
    document.body.classList.toggle("sailing", !!active);
    const dpad = $("#dpad");
    if (dpad) dpad.hidden = !active;
  }

  function renderSyncChip() {
    const chip = $("#syncChip");
    if (!chip || typeof SYNC_INFO === "undefined") return;
    const demo = SYNC_INFO.demoModules || [];
    chip.textContent = `${SYNC_INFO.label} · ${SYNC_INFO.updatedAt}`;
    chip.classList.toggle("live", SYNC_INFO.mode === "live");
    chip.title = `数据来源 ${SYNC_INFO.sources} 个 · ${SYNC_INFO.nextSync}` + (demo.length ? ` · ${demo.length} 个岛含示例内容` : "");
  }

  /* ---------- 详情面板 ---------- */
  function openPanel(moduleId, focusItem = null) {
    const m = getModule(moduleId);
    if (!m) return;
    activeModule = moduleId;
    activeFilter = "all";
    pendingFocusKey = focusItem ? itemKey(focusItem) : null;
    updateSailingUI("auto");
    $("#panelSearch").value = "";

    const panel = $(".panel");
    panel.style.setProperty("--m-color", m.color);
    $("#panelIcon").innerHTML = m.icon;
    $("#panelIcon").style.setProperty("--m-color", m.color);
    $("#panelTitle").textContent = m.name;
    $("#panelDesc").textContent = m.desc;
    if (typeof SYNC_INFO !== "undefined") {
      const demo = SYNC_INFO.demoModules || [];
      $("#panelSync").textContent = `${SYNC_INFO.label} · 更新于 ${SYNC_INFO.updatedAt} · 来源 ${SYNC_INFO.sources} 个`
        + (demo.includes(moduleId) ? " · 本岛含常备指南（示例）" : demo.length ? ` · ${demo.length} 个岛含示例内容` : "");
    }

    $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.filter === "all"));
    renderPanelList();

    $("#overlay").hidden = false;
    const box = $("#panelList");
    if (pendingFocusKey) {
      const wanted = [...box.children].find(el => el._key === pendingFocusKey);
      const target = wanted || box.querySelector(".item");
      if (target) {
        target.classList.add("open", "news-flash");
        requestAnimationFrame(() => target.scrollIntoView({ block: "center", behavior: "smooth" }));
        setTimeout(() => target.classList.remove("news-flash"), 2200);
      }
      pendingFocusKey = null;
    }
  }

  /* 海鸟/跃鱼/近景卡点击：不仅打开岛，还直接定位到那一条新闻 */
  function openNewsItem(item) {
    if (!item || !getModule(item.module)) return;
    if (window.InfoScene && InfoScene.isExploring()) InfoScene.toggleExplore();
    openPanel(item.module, item);
  }

  function closePanel() {
    /* 焦点若还留在面板里的搜索框，关闭后键盘会被它吃掉（按 WASD 开不了船），先移开焦点 */
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
    $("#overlay").hidden = true;
    activeModule = null;
    if (window.InfoScene && InfoScene.resetView) InfoScene.resetView();
  }

  /* ---------- 收藏夹面板 ---------- */
  function openFav() {
    if (window.InfoScene && InfoScene.isExploring()) InfoScene.toggleExplore();
    updateSailingUI("auto");
    renderFavList();
    $("#favOverlay").hidden = false;
  }

  function closeFav() {
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
    $("#favOverlay").hidden = true;
    if (window.InfoScene && InfoScene.resetView) InfoScene.resetView();
  }

  function renderFavList() {
    const box = $("#favList");
    $("#favCount").textContent = `${favorites.length} 条`;
    box.innerHTML = "";
    if (!favorites.length) {
      box.innerHTML = `<div class="fav-empty"><b>还没有收藏</b>打开任意小岛，展开一条信息，点「收藏这条」就会出现在这里。</div>`;
      return;
    }
    favorites.forEach((f) => {
      const m = getModule(f.module);
      const el = document.createElement("div");
      el.className = "item fav-item";
      el.style.setProperty("--m-color", m ? m.color : "#5B8DEF");
      const detail = plain(f.detail);
      el.innerHTML = `
        <div class="item-title">${esc(f.title)}</div>
        ${f.summary ? `<div class="item-summary">${esc(f.summary)}</div>` : ""}
        ${detail && detail !== f.summary ? `<div class="fav-detail">${esc(detail)}</div>` : ""}
        <div class="item-foot">
          ${m ? `<span class="fav-chip">${esc(m.name)}</span>` : ""}
          <span>${esc(f.source || "")}</span><span>·</span><span>收藏于 ${esc(savedTime(f.savedAt))}</span>
        </div>
        <div class="item-actions">
          ${safeUrl(f.url)
            ? `<a class="btn-link" href="${safeUrl(f.url)}" target="_blank" rel="noopener noreferrer">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
            查看原文
          </a>`
            : ""}
          <button class="btn-ghost" data-action="unsave">取消收藏</button>
        </div>`;
      el.querySelector('[data-action="unsave"]').addEventListener("click", () => {
        favorites = favorites.filter((x) => x.key !== f.key);
        saveFavorites();
        renderFavBadge();
        renderFavList();
        showToast("已取消收藏");
      });
      box.appendChild(el);
    });
  }

  /* ---------- 大模型课堂：讲义 + 小测，学完记进度、得积分（存在本机浏览器里） ---------- */
  const CLASS_STORE = "infoisland.classroom.v1";
  const LESSON_POINTS = 10, QUIZ_POINTS = 30, QUIZ_PASS = 2;   // 每学完一讲 +10，小测答对 2 题即通过 +30
  const TOTAL_LESSONS = COURSES.reduce((n, c) => n + c.lessons.length, 0);
  const quizDraft = {};     // 还没提交的小测选项
  let openCourseId = null;  // 当前展开的课程

  function loadClassroom() {
    const base = { lessons: {}, quiz: {} };
    try {
      const d = JSON.parse(localStorage.getItem(CLASS_STORE) || "null");
      if (!d || typeof d !== "object") return base;
      COURSES.forEach((c) => {
        c.lessons.forEach((l) => { if (d.lessons && d.lessons[l.id] === true) base.lessons[l.id] = true; });
        const q = d.quiz && d.quiz[c.id];
        if (!q || !Array.isArray(q.answers)) return;
        const answers = c.quiz.map((_, i) => (Number.isInteger(q.answers[i]) ? q.answers[i] : -1));
        const score = c.quiz.reduce((n, item, i) => n + (answers[i] === item.answer ? 1 : 0), 0);
        base.quiz[c.id] = { answers, score, passed: score >= QUIZ_PASS };
      });
    } catch (_) { /* 存储不可用或内容损坏：从头开始 */ }
    return base;
  }
  let classroom = loadClassroom();

  function saveClassroom() {
    try { localStorage.setItem(CLASS_STORE, JSON.stringify(classroom)); } catch (_) { /* 存储不可用时只在本次会话内有效 */ }
  }
  function classStats() {
    const lessons = Object.keys(classroom.lessons).length;
    const passed = COURSES.filter((c) => classroom.quiz[c.id] && classroom.quiz[c.id].passed).length;
    return { lessons, passed, points: lessons * LESSON_POINTS + passed * QUIZ_POINTS };
  }
  function courseState(c) {
    const done = c.lessons.filter((l) => classroom.lessons[l.id]).length;
    const passed = !!(classroom.quiz[c.id] && classroom.quiz[c.id].passed);
    return {
      done, passed,
      status: passed ? "已通过" : done ? `学习中 ${done}/${c.lessons.length}` : "未开始",
      cls: passed ? "done" : done ? "doing" : "",
    };
  }
  /* 讲义正文：以 "- " 开头的段落渲染成要点列表，其余是普通段落 */
  function lessonHtml(body) {
    const out = [];
    let list = null;
    body.forEach((line) => {
      if (line.startsWith("- ")) {
        if (!list) { list = []; out.push(list); }
        list.push(`<li>${esc(line.slice(2))}</li>`);
      } else {
        list = null;
        out.push(`<p>${esc(line)}</p>`);
      }
    });
    return out.map((x) => (Array.isArray(x) ? `<ul>${x.join("")}</ul>` : x)).join("");
  }

  function renderClassroom() {
    const st = classStats();
    $("#classCount").textContent = `积分 ${st.points}`;
    const pct = Math.round(((st.lessons + st.passed) / (TOTAL_LESSONS + COURSES.length)) * 100);
    const box = $("#classList");
    box.innerHTML = `
      <div class="class-summary">
        <div class="class-summary-top">
          <span><b>${st.points}</b> 积分</span>
          <span>已学 ${st.lessons}/${TOTAL_LESSONS} 讲 · 通过 ${st.passed}/${COURSES.length} 门小测</span>
        </div>
        <div class="class-bar"><span style="width:${pct}%"></span></div>
        <div class="class-tip">每学完一讲 +${LESSON_POINTS} 积分，小测答对 ${QUIZ_PASS} 题及以上 +${QUIZ_POINTS} 积分；进度保存在这台设备的浏览器里。</div>
      </div>`;

    COURSES.forEach((c, idx) => {
      const state = courseState(c);
      const quiz = classroom.quiz[c.id];
      const chosen = quiz ? quiz.answers : (quizDraft[c.id] || []);
      const el = document.createElement("section");
      el.className = "course" + (openCourseId === c.id ? " open" : "");
      el.dataset.course = c.id;
      el.style.setProperty("--m-color", c.color);
      el.innerHTML = `
        <button class="course-head" type="button" aria-expanded="${openCourseId === c.id}">
          <span class="course-no">${idx + 1}</span>
          <span class="course-main"><b>${esc(c.title)}</b><small>${esc(c.desc)}</small></span>
          <span class="course-state ${state.cls}">${state.status}</span>
        </button>
        <div class="course-body">
          ${c.lessons.map((l) => `
            <div class="lesson">
              <div class="lesson-title">${esc(l.title)}</div>
              <div class="lesson-body">${lessonHtml(l.body)}</div>
              <div class="lesson-foot">
                ${classroom.lessons[l.id]
                  ? `<span class="lesson-done">已学完 ✓ +${LESSON_POINTS} 积分</span>`
                  : `<button class="btn-ghost" type="button" data-lesson="${esc(l.id)}">学完这一讲 +${LESSON_POINTS} 积分</button>`}
              </div>
            </div>`).join("")}
          <div class="quiz">
            <div class="quiz-title">小测 · ${c.quiz.length} 题，答对 ${QUIZ_PASS} 题即通过（+${QUIZ_POINTS} 积分）</div>
            ${c.quiz.map((q, qi) => `
              <div class="quiz-q">
                <p>${qi + 1}. ${esc(q.q)}</p>
                ${q.options.map((opt, oi) => {
                  const picked = chosen[qi] === oi;
                  const mark = quiz ? (oi === q.answer ? " right" : picked ? " wrong" : "") : "";
                  return `<label class="quiz-opt${mark}"><input type="radio" name="quiz-${esc(c.id)}-${qi}" value="${oi}"${picked ? " checked" : ""}${quiz && quiz.passed ? " disabled" : ""}><span>${esc(opt)}</span></label>`;
                }).join("")}
                ${quiz ? `<div class="quiz-explain">${esc(q.explain)}</div>` : ""}
              </div>`).join("")}
            ${quiz
              ? `<div class="quiz-result ${quiz.passed ? "ok" : "ng"}">${quiz.passed
                  ? `答对 ${quiz.score}/${c.quiz.length} 题，已通过，+${QUIZ_POINTS} 积分`
                  : `答对 ${quiz.score}/${c.quiz.length} 题，还差一点：改完选项再提交一次`}</div>
                 ${quiz.passed ? "" : `<button class="btn-link" type="button" data-quiz="${esc(c.id)}">改完再提交</button>`}`
              : `<button class="btn-link" type="button" data-quiz="${esc(c.id)}">提交小测</button>`}
          </div>
        </div>`;
      box.appendChild(el);
    });
  }

  function gradeQuiz(courseId) {
    const c = COURSES.find((x) => x.id === courseId);
    if (!c) return;
    const answers = classroom.quiz[courseId] ? classroom.quiz[courseId].answers.slice() : (quizDraft[courseId] || []).slice();
    if (c.quiz.some((_, i) => !Number.isInteger(answers[i]) || answers[i] < 0)) {
      showToast("还有题没选，先全部选完再提交");
      return;
    }
    const score = c.quiz.reduce((n, q, i) => n + (answers[i] === q.answer ? 1 : 0), 0);
    const passed = score >= QUIZ_PASS;
    classroom.quiz[courseId] = { answers, score, passed };
    delete quizDraft[courseId];
    saveClassroom();
    renderClassroom();
    updateClassroomHint();
    showToast(passed ? `小测通过，+${QUIZ_POINTS} 积分` : `答对 ${score}/${c.quiz.length} 题，再试一次`);
  }

  /* 小船标签上的副标题：让人一眼看到自己学到哪儿了 */
  function updateClassroomHint() {
    if (!window.InfoScene || !InfoScene.setClassroomHint) return;
    const st = classStats();
    InfoScene.setClassroomHint(st.lessons || st.passed ? `已学 ${st.lessons} 讲 · 积分 ${st.points}` : "点我上课");
  }

  function openClassroom() {
    if (window.InfoScene && InfoScene.isExploring()) InfoScene.toggleExplore();
    updateSailingUI("auto");
    renderClassroom();
    $("#classOverlay").hidden = false;
  }

  function closeClassroom() {
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
    $("#classOverlay").hidden = true;
    if (window.InfoScene && InfoScene.resetView) InfoScene.resetView();
  }

  /* ---------- 专业点评：学生真实点评存在服务端；连不上时先存在本机 ---------- */
  const REVIEW_LOCAL = "infoisland.reviews.local.v1";
  const RATING_TEXT = ["很差，不推荐", "一般，慎报", "还行，有亮点", "不错，推荐", "非常推荐"];
  let serverReviews = [];
  let localReviews = [];
  let activeMajor = MAJORS[0].id;
  let draftRating = 0;
  let draftTags = [];

  const isReview = (r) => !!r && typeof r.id === "string" && MAJORS.some((m) => m.id === r.major)
    && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5 && typeof r.text === "string" && !!r.text.trim();

  function loadLocalReviews() {
    try {
      const arr = JSON.parse(localStorage.getItem(REVIEW_LOCAL) || "[]");
      if (Array.isArray(arr)) localReviews = arr.filter(isReview).slice(0, 100);
    } catch (_) { /* 存储不可用或内容损坏：按空列表处理 */ }
  }
  function saveLocalReviews() {
    try { localStorage.setItem(REVIEW_LOCAL, JSON.stringify(localReviews)); } catch (_) { /* 存储不可用时只在本次会话内有效 */ }
  }
  function reviewsOf(majorId) {
    return serverReviews.concat(localReviews).filter((r) => r.major === majorId).sort((a, b) => b.createdAt - a.createdAt);
  }
  function majorStats(majorId) {
    const list = reviewsOf(majorId);
    const count = list.length;
    return { count, avg: count ? list.reduce((n, r) => n + r.rating, 0) / count : 0, latest: list[0] || null };
  }

  async function fetchReviews() {
    try {
      const res = await withTimeout(fetch("./api/reviews", { cache: "no-store" }), 8000);
      if (!res.ok) return false;
      const data = await res.json();
      if (!data || !Array.isArray(data.reviews)) return false;
      serverReviews = data.reviews.filter(isReview).slice(0, 500);
      syncSchools();
      return true;
    } catch (_) {
      return false;
    }
  }

  /* 点评数据变了就刷新鱼群标签：专业名 + 评分 + 最新一条 */
  function syncSchools() {
    if (!window.InfoScene || !InfoScene.setMajors) return;
    InfoScene.setMajors(MAJORS.map((m) => {
      const st = majorStats(m.id);
      return { id: m.id, name: m.name, color: m.color, count: st.count, avg: st.avg, snippet: st.latest ? st.latest.text : "" };
    }));
  }

  const starText = (n) => "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n);
  function reviewTime(ts) {
    const diff = Date.now() - Number(ts);
    if (!Number.isFinite(diff) || diff < 60000) return "刚刚";
    if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
    if (diff < 86400000) return Math.floor(diff / 3600000) + " 小时前";
    if (diff < 30 * 86400000) return Math.floor(diff / 86400000) + " 天前";
    return new Date(Number(ts)).toLocaleDateString("zh-CN");
  }
  function reviewHtml(r) {
    const tags = Array.isArray(r.tags) ? r.tags.filter((t) => REVIEW_TAGS.includes(t)) : [];
    const when = r.demo ? `<span class="badge-demo">示例</span>` : r.local ? `<span class="badge-local">仅本机</span>` : `<span>${esc(reviewTime(r.createdAt))}</span>`;
    return `
      <div class="review-item${r.demo ? " demo" : ""}">
        <div class="review-head">
          <b>${esc(r.name || "匿名同学")}</b>
          <span class="review-stars" aria-label="${r.rating} 星">${starText(r.rating)}</span>
          ${when}
        </div>
        ${tags.length ? `<div class="review-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
        <p class="review-text">${esc(r.text)}</p>
      </div>`;
  }

  function renderReviews() {
    const m = MAJORS.find((x) => x.id === activeMajor) || MAJORS[0];
    $("#reviewOverlay .panel").style.setProperty("--m-color", m.color);
    $("#majorTabs").innerHTML = MAJORS.map((x) => `<button class="major-tab${x.id === m.id ? " active" : ""}" type="button" data-major="${esc(x.id)}">${esc(x.name)}</button>`).join("");
    const st = majorStats(m.id);
    $("#reviewCount").textContent = st.count ? `${st.count} 条点评` : "暂无点评";
    $("#reviewSummary").innerHTML = st.count
      ? `<b>${st.avg.toFixed(1)}</b><span class="review-stars">${starText(Math.round(st.avg))}</span><span>${st.count} 条学生点评 · ${esc(m.name)}</span>`
      : `<b>–</b><span>${esc(m.name)}还没有学生点评，下面两条是示例。写一条真的，给后面的同学做个参考。</span>`;
    const real = reviewsOf(m.id);
    $("#reviewList").innerHTML = real.map(reviewHtml).join("")
      + (real.length ? "" : `<div class="review-demo-title">示例点评（仅作演示，不计入评分与条数）</div>` + DEMO_REVIEWS.filter((r) => r.major === m.id).map(reviewHtml).join(""));
  }

  /* 表单里的星星和标签按钮只生成一次，切换专业时不会把写了一半的内容冲掉 */
  function renderReviewForm() {
    $("#rvStars").innerHTML = [1, 2, 3, 4, 5].map((n) => `<button class="star-btn" type="button" role="radio" aria-checked="false" aria-label="${n} 星" data-star="${n}">★</button>`).join("");
    $("#rvTags").innerHTML = REVIEW_TAGS.map((t) => `<button class="tag-pick" type="button" data-tag="${esc(t)}">${esc(t)}</button>`).join("");
  }
  function syncReviewForm() {
    $$("#rvStars .star-btn").forEach((b) => {
      const n = Number(b.dataset.star);
      b.classList.toggle("on", n <= draftRating);
      b.setAttribute("aria-checked", String(n === draftRating));
    });
    $("#rvRatingText").textContent = draftRating ? RATING_TEXT[draftRating - 1] : "点星星打分";
    $$("#rvTags .tag-pick").forEach((b) => b.classList.toggle("on", draftTags.includes(b.dataset.tag)));
  }

  async function submitReview(e) {
    e.preventDefault();
    const text = $("#rvText").value.trim();
    if (text.length < 8) { showToast("再多写几个字吧（至少 8 个字）"); return; }
    if (!draftRating) { showToast("请先点星星打分"); return; }
    const btn = $("#rvSubmit");
    btn.disabled = true;
    btn.textContent = "发布中…";
    const payload = {
      major: activeMajor,
      name: $("#rvName").value.trim().slice(0, 16) || "匿名同学",
      rating: draftRating,
      tags: draftTags.slice(0, 3),
      text: text.slice(0, 300),
    };
    let published = false, limited = false;
    try {
      const res = await withTimeout(fetch("./api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }), 8000);
      if (res.status === 429) limited = true;
      if (!res.ok) throw new Error("reviews http " + res.status);
      const data = await res.json();
      if (!data || !isReview(data.review)) throw new Error("reviews bad response");
      serverReviews.unshift(data.review);
      published = true;
    } catch (_) {
      /* 限流是服务端明确的拒绝，不该偷偷存到本机；其余情况（断网、服务异常）先存在本机 */
      if (!limited) {
        localReviews.unshift({ ...payload, id: "local-" + Date.now(), createdAt: Date.now(), local: true });
        if (localReviews.length > 100) localReviews.length = 100;
        saveLocalReviews();
      }
    }
    btn.disabled = false;
    btn.textContent = "发布点评";
    if (published || !limited) {
      $("#rvText").value = "";
      $("#rvCount").textContent = "0/300";
      draftRating = 0; draftTags = [];
      syncReviewForm();
    }
    syncSchools();
    renderReviews();
    showToast(published ? "点评已发布" : limited ? "发布太频繁了，过几分钟再试" : "暂时连不上服务器，已先保存在这台设备上");
  }

  function openReviews(majorId) {
    if (window.InfoScene && InfoScene.isExploring()) InfoScene.toggleExplore();
    updateSailingUI("auto");
    activeMajor = MAJORS.some((m) => m.id === majorId) ? majorId : MAJORS[0].id;
    renderReviews();
    $("#reviewOverlay").hidden = false;
    /* 打开时再同步一次：别的同学刚发的点评也要看得到 */
    fetchReviews().then((ok) => { if (ok && !$("#reviewOverlay").hidden) renderReviews(); });
  }

  function closeReviews() {
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
    $("#reviewOverlay").hidden = true;
    if (window.InfoScene && InfoScene.resetView) InfoScene.resetView();
  }

  function renderPanelList() {
    if (!activeModule) return;
    const m = getModule(activeModule);
    let list = itemsOf(activeModule);
    const q = $("#panelSearch").value.trim().toLowerCase();

    if (activeFilter === "hot") list = list.filter((i) => i.hot || i.level === "high");
    if (activeFilter === "latest") list = sortByTime(list);
    if (q) list = list.filter((i) => matchItem(i, q));
    if (activeModule === "ai-models" && activeFilter === "all") {
      list = list.map((it, index) => ({ it, index })).sort((a, b) => {
        const ra = aiLevelRank[a.it.level || (a.it.hot ? "high" : "normal")] ?? 1;
        const rb = aiLevelRank[b.it.level || (b.it.hot ? "high" : "normal")] ?? 1;
        return ra - rb || a.index - b.index;
      }).map(({ it }) => it);
    }

    $("#panelCount").textContent = `${list.length} 条`;
    const box = $("#panelList");
    /* 重绘列表时保持已展开的条目（收藏、翻译之后不该被折叠回去） */
    const opened = new Set([...box.querySelectorAll(".item.open")].map((n) => n._key));
    box.innerHTML = "";
    if (list.length === 0) {
      box.innerHTML = `<div style="text-align:center;color:var(--ink-3);padding:40px;font-size:13px;">本岛没有匹配的信息</div>`;
      return;
    }
    list.forEach((it) => {
      const key = itemKey(it);
      const zh = zhCache.get(key);
      const zhOn = !!zh && showZh.has(key);
      const saved = isFav(it);
      const el = document.createElement("div");
      el.className = "item";
      el._key = key;
      if (opened.has(key)) el.classList.add("open");
      el.style.setProperty("--m-color", m.color);
      el.innerHTML = `
        <div class="item-head">
          <div class="item-dot"></div>
          <div class="item-main">
            <div class="item-title">
              ${highlight(zhOn ? zh.title : it.title, q)}
              ${zhOn ? `<span class="tag-zh">译文</span>` : ""}
              ${it.demo ? `<span style="background:rgba(122,111,208,.12);color:#7A6FD0;border-radius:5px;font-size:10.5px;font-weight:700;padding:1px 7px;">示例</span>` : ""}
              ${it.hot || it.level === "high" ? `<span class="tag tag-hot" style="background:rgba(232,93,74,.12);color:var(--hot);border-radius:5px;font-size:10.5px;font-weight:700;padding:1px 7px;">${activeModule === "ai-models" ? "重点" : "重点"}</span>` : `<span style="background:color-mix(in srgb, ${m.color} 12%, transparent);color:${m.color};border-radius:5px;font-size:10.5px;font-weight:600;padding:1px 7px;">${esc(it.tag)}</span>`}
              ${activeModule === "ai-models" && it.level && it.level !== "high" ? `<span class="ai-level ${it.level}">${levelLabel[it.level]}</span>` : ""}
            </div>
            <div class="item-summary">${highlight(zhOn ? zh.summary : it.summary, q)}</div>
            <div class="item-foot"><span>${esc(it.source)}</span><span>·</span><span>${esc(it.time)}</span></div>
          </div>
          <svg class="item-caret" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </div>
        <div class="item-detail">
          <div class="item-detail-inner">
            ${highlight(zhOn ? zh.detail : it.detail, q)}
            <div class="item-actions">
              ${safeUrl(it.url)
                ? `<a class="btn-link" href="${safeUrl(it.url)}" target="_blank" rel="noopener noreferrer">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
                查看原文
              </a>`
                : ""}
              <button class="btn-ghost${saved ? " saved" : ""}" data-action="save">${saved ? "已收藏 ✓" : "收藏这条"}</button>
              ${isEnglish(it.title) || isEnglish(it.summary) ? `<button class="btn-ghost" data-action="translate">${zh ? (zhOn ? "查看原文" : "查看译文") : "翻译成中文"}</button>` : ""}
            </div>
          </div>
        </div>
      `;
      const head = $(".item-head", el);
      head.addEventListener("click", (e) => {
        if (e.target.closest("[data-action]")) return;
        el.classList.toggle("open");
      });
      el.querySelector('[data-action="save"]').addEventListener("click", (e) => {
        e.stopPropagation();
        const on = toggleFav(it);
        e.currentTarget.textContent = on ? "已收藏 ✓" : "收藏这条";
        e.currentTarget.classList.toggle("saved", on);
        renderFavBadge();
        showToast(on ? "已收藏，右上角「收藏夹」可随时查看" : "已取消收藏");
      });
      const tBtn = el.querySelector('[data-action="translate"]');
      if (tBtn) {
        tBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (zhCache.has(key)) {
            if (showZh.has(key)) showZh.delete(key); else showZh.add(key);
            renderPanelList();
            return;
          }
          tBtn.disabled = true;
          tBtn.textContent = "翻译中…";
          try {
            await translateItem(it);
            renderPanelList();
          } catch (_) {
            tBtn.disabled = false;
            tBtn.textContent = "翻译成中文";
            showToast("翻译服务暂时不可用，请稍后再试");
          }
        });
      }
      box.appendChild(el);
    });
  }

  function rankTime(t) {
    if (/分钟前/.test(t)) return 120;
    if (/小时前/.test(t)) return 100 - parseInt(t) * 2;
    if (/今天/.test(t)) return 80;
    if (/昨天/.test(t)) return 60;
    if (/天前/.test(t)) return 40 - parseInt(t) * 3;
    if (/周前/.test(t)) return 10;
    return 0;
  }

  function sortByTime(list) {
    return list.slice().sort((a, b) => {
      const ta = a.publishedAt || rankTime(a.time);
      const tb = b.publishedAt || rankTime(b.time);
      return tb - ta;
    });
  }

  /* ---------- 事件 ---------- */
  function bindEvents() {
    $$("[data-close]").forEach((el) => el.addEventListener("click", closePanel));
    $$("[data-close-fav]").forEach((el) => el.addEventListener("click", closeFav));
    $$("[data-close-class]").forEach((el) => el.addEventListener("click", closeClassroom));
    $$("[data-close-review]").forEach((el) => el.addEventListener("click", closeReviews));
    $("#favBtn").addEventListener("click", openFav);

    /* 课堂：展开课程、学完一讲、提交小测 */
    $("#classList").addEventListener("click", (e) => {
      const head = e.target.closest(".course-head");
      if (head) {
        const id = head.closest(".course").dataset.course;
        openCourseId = openCourseId === id ? null : id;
        renderClassroom();
        return;
      }
      const lessonBtn = e.target.closest("[data-lesson]");
      if (lessonBtn) {
        const id = lessonBtn.dataset.lesson;
        if (classroom.lessons[id]) return;
        classroom.lessons[id] = true;
        saveClassroom();
        renderClassroom();
        updateClassroomHint();
        showToast(`学完一讲，+${LESSON_POINTS} 积分`);
        return;
      }
      const submit = e.target.closest("[data-quiz]");
      if (submit) gradeQuiz(submit.dataset.quiz);
    });
    $("#classList").addEventListener("change", (e) => {
      const input = e.target.closest('input[type="radio"]');
      const m = input && input.name.match(/^quiz-(.+)-(\d+)$/);
      if (!m) return;
      const courseId = m[1], qi = Number(m[2]);
      const answers = classroom.quiz[courseId] ? classroom.quiz[courseId].answers.slice() : (quizDraft[courseId] || []).slice();
      answers[qi] = Number(input.value);
      if (classroom.quiz[courseId]) classroom.quiz[courseId].answers = answers;
      else quizDraft[courseId] = answers;
    });

    /* 点评：切换专业、点星星、勾标签、发布 */
    $("#majorTabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-major]");
      if (!b) return;
      activeMajor = b.dataset.major;
      renderReviews();
    });
    $("#rvStars").addEventListener("click", (e) => {
      const b = e.target.closest("[data-star]");
      if (!b) return;
      draftRating = Number(b.dataset.star);
      syncReviewForm();
    });
    $("#rvTags").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tag]");
      if (!b) return;
      const tag = b.dataset.tag;
      if (draftTags.includes(tag)) draftTags = draftTags.filter((x) => x !== tag);
      else if (draftTags.length < 3) draftTags.push(tag);
      else { showToast("最多选 3 个标签"); return; }
      syncReviewForm();
    });
    $("#rvText").addEventListener("input", () => { $("#rvCount").textContent = `${$("#rvText").value.length}/300`; });
    $("#reviewForm").addEventListener("submit", submitReview);

    $("#sailBtn").addEventListener("click", () => {
      if (window.InfoScene) updateSailingUI(InfoScene.toggleExplore());
    });
    $("#resetBtn").addEventListener("click", () => {
      if (window.InfoScene) InfoScene.resetView();
      updateSailingUI("auto");
      $("#centerHint").classList.add("hide");
    });

    $("#tabs").addEventListener("click", (e) => {
      const t = e.target.closest(".tab");
      if (!t) return;
      $$(".tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      activeFilter = t.dataset.filter;
      renderPanelList();
    });

    let pt;
    $("#panelSearch").addEventListener("input", () => {
      clearTimeout(pt);
      pt = setTimeout(renderPanelList, 150);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("#favOverlay").hidden) { closeFav(); return; }
      if (!$("#classOverlay").hidden) { closeClassroom(); return; }
      if (!$("#reviewOverlay").hidden) { closeReviews(); return; }
      if (!$("#overlay").hidden) { closePanel(); return; }
      /* 驾驶中按 Esc 回到总览 */
      if (window.InfoScene && InfoScene.isExploring()) updateSailingUI(InfoScene.toggleExplore());
    });
  }

  /* ---------- 3D 画面不可用时的兜底：把全部分类列成卡片，信息照常能看 ---------- */
  function showFallback() {
    const box = $("#fallback");
    if (!box) return;
    box.innerHTML = MODULES.map((m) => `
      <button class="fallback-card" data-module="${esc(m.id)}" style="--m-color:${m.color}">
        <span class="fallback-icon">${m.icon}</span>
        <span class="fallback-text"><b>${esc(m.name)}</b><small>${esc(m.desc)} · ${itemsOf(m.id).length} 条</small></span>
      </button>`).join("");
    box.hidden = false;
    box.addEventListener("click", (e) => {
      const btn = e.target.closest(".fallback-card");
      if (btn) openPanel(btn.dataset.module);
    });
    document.body.classList.add("no-3d");
  }

  /* ---------- 启动 ---------- */
  function init() {
    normalizeAILevels();
    renderSyncChip();
    renderFavBadge();
    loadLocalReviews();
    renderReviewForm();
    bindEvents();

    /* 触摸设备：把键位提示换成触屏操作说明 */
    if (window.matchMedia("(pointer: coarse)").matches) {
      $(".hint").innerHTML = `
        <div class="hint-row"><kbd>单指拖动</kbd> 旋转地图</div>
        <div class="hint-row"><kbd>双指</kbd> 缩放</div>
        <div class="hint-row"><kbd>点按小岛</kbd> 探索该分类</div>
        <div class="hint-row"><kbd>小船 / 鱼群</kbd> 上课 · 看专业点评</div>`;
      $("#sailingHelp").textContent = "用左下角方向键驾驶 · 靠近小岛自动浮现该岛信息 · 再次点击退出";
    }
    /* 首次引导停留几秒后自动淡出，避免长期挡住海面上的要闻标签 */
    setTimeout(() => $("#centerHint")?.classList.add("hide"), 7000);

    const islandList = MODULES.map((m) => ({
      id: m.id, name: m.name, color: m.color,
      count: itemsOf(m.id).length,
    }));

    const ready = window.InfoScene
      ? InfoScene.init({
        canvas: document.getElementById("scene"),
        islands: islandList,
        news: ITEMS.map((it) => ({ id: it.id, url: it.url, title: it.title, module: it.module, hot: it.hot, level: it.level, color: colorOf(it.module) })),
        majors: MAJORS,
        onSelect: openPanel,
        onNews: openNewsItem,
        onStatus: (message) => { $("#sceneStatus").textContent = message; },
        onClassroom: openClassroom,
        onMajor: openReviews,
      })
      : Promise.resolve();

    // 场景先用示例数据启动，模型就绪后切换为实时数据（失败则保持示例并如实标注）
    Promise.resolve(ready)
      .then(() => {
        refreshFromLive();
        setTimeout(refreshFromLive, 6000);
        updateClassroomHint();
        syncSchools();
        fetchReviews();
        /* 与服务端 15 分钟抓取节奏对齐；重新回到页面时立即检查，避免后台标签错过更新 */
        const visibleRefresh = () => {
          if (document.visibilityState === "visible" && $("#overlay").hidden && $("#favOverlay").hidden) refreshFromLive();
        };
        setInterval(visibleRefresh, 15 * 60 * 1000);
        document.addEventListener("visibilitychange", visibleRefresh);
      })
      .catch(() => {
        document.getElementById("loading")?.remove();
        $("#sceneStatus").textContent = "当前设备无法启用 3D 画面，已切换为列表模式";
        showFallback();
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
