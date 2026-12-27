(() => {
  "use strict";

  const bridge = window.betterEamsCourse;
  if (!bridge) return;

  const DAYS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const LATIN_SEARCH_RE = /^[a-z0-9]+$/;
  const COURSE_NO_ONLY_QUERY_RE = /^(?:chem|mse|phys|sp|bio|bme|sl|math|cs|ee|si)/;

  const el = {
    panel: document.getElementById("course-panel"),
    toggle: document.getElementById("btn-course-panel"),
    close: document.getElementById("btn-cq-close"),
    refresh: document.getElementById("btn-cq-refresh"),
    query: document.getElementById("cq-query"),
    category: document.getElementById("cq-category"),
    college: document.getElementById("cq-college"),
    credit: document.getElementById("cq-credit"),
    day: document.getElementById("cq-day"),
    period: document.getElementById("cq-period"),
    sort: document.getElementById("cq-sort"),
    clear: document.getElementById("cq-clear"),
    count: document.getElementById("cq-count"),
    semester: document.getElementById("cq-semester"),
    status: document.getElementById("cq-status"),
    list: document.getElementById("cq-list"),
  };
  if (!el.panel || !el.list) return;

  const state = {
    catalog: null,
    semester: "",
    semesters: [],
    lessons: [],
    query: "",
    category: "",
    college: "",
    credit: "",
    day: "",
    period: "",
    sort: "relevance",
    results: [],
    open: false,
    loading: false,
  };

  // ── pinyin（tiny-pinyin 表，取自 BetterEAMS，保证搜索行为一致） ──
  let pinyinTables = null;
  let pinyinCollator = null;
  const pinyinTokenCache = new Map();

  function initPinyin() {
    const t = window.__BEAMS_PINYIN__;
    if (!t) return false;
    pinyinTables = { UNIHANS: t.UNIHANS, PINYINS: t.PINYINS.split(" "), EXCEPTIONS: t.EXCEPTIONS };
    try {
      pinyinCollator = new Intl.Collator(["zh-Hans-CN", "zh-CN"]);
    } catch {
      pinyinCollator = null;
    }
    return Boolean(pinyinCollator);
  }

  function pinyinTokenForChar(char) {
    if (!char) return { target: "", type: "unknown" };
    const cached = pinyinTokenCache.get(char);
    if (cached) return cached;

    const token = { target: char, type: "unknown" };
    if (!pinyinTables || !pinyinCollator) {
      pinyinTokenCache.set(char, token);
      return token;
    }
    if (Object.prototype.hasOwnProperty.call(pinyinTables.EXCEPTIONS, char)) {
      token.type = "pinyin";
      token.target = pinyinTables.EXCEPTIONS[char];
      pinyinTokenCache.set(char, token);
      return token;
    }
    if (char.charCodeAt(0) < 256) {
      token.type = "latin";
      pinyinTokenCache.set(char, token);
      return token;
    }
    const uni = pinyinTables.UNIHANS;
    const pinyins = pinyinTables.PINYINS;
    const collator = pinyinCollator;
    let offset = -1;
    let cmp = collator.compare(char, uni[0]);
    if (cmp < 0) {
      pinyinTokenCache.set(char, token);
      return token;
    }
    if (cmp === 0) {
      offset = 0;
    } else {
      cmp = collator.compare(char, uni[uni.length - 1]);
      if (cmp > 0) {
        pinyinTokenCache.set(char, token);
        return token;
      }
      if (cmp === 0) {
        offset = uni.length - 1;
      }
    }
    if (offset < 0) {
      let begin = 0;
      let end = uni.length - 1;
      while (begin <= end) {
        offset = Math.trunc((begin + end) / 2);
        cmp = collator.compare(char, uni[offset]);
        if (cmp === 0) break;
        if (cmp > 0) begin = offset + 1;
        else end = offset - 1;
      }
    }
    if (cmp < 0) offset -= 1;
    token.target = pinyins[offset] || char;
    if (!pinyins[offset]) token.type = "unknown";
    pinyinTokenCache.set(char, token);
    return token;
  }

  function convertSearchPinyin(value) {
    return String(value || "")
      .split("")
      .map((ch) => {
        const tk = pinyinTokenForChar(ch);
        return tk.type === "pinyin" ? tk.target.toLowerCase() : tk.target;
      })
      .join("");
  }

  function convertSearchPinyinInitials(value) {
    return String(value || "")
      .split("")
      .map((ch) => {
        const tk = pinyinTokenForChar(ch);
        if (tk.type === "pinyin") return (tk.target[0] || "").toLowerCase();
        if (tk.type === "latin") return tk.target.toLowerCase();
        return tk.target;
      })
      .join("");
  }

  // ── 文本归一化与索引 ──
  function asText(v) {
    return v == null ? "" : String(v).trim();
  }

  function normalizeSearchText(value) {
    return asText(value).toLowerCase().replace(/\s+/g, " ").trim();
  }

  const searchIndexCache = new Map();

  function buildSearchIndex(value) {
    const source = asText(value).replace(/\s+/g, " ").trim();
    if (!source) return { plain: "", compact: "", pinyinCompact: "", initials: "" };
    const cached = searchIndexCache.get(source);
    if (cached) return cached;
    const plain = normalizeSearchText(source);
    const compact = plain.replace(/\s+/g, "");
    const pinyinCompact = normalizeSearchText(convertSearchPinyin(source)).replace(/\s+/g, "");
    const initials = normalizeSearchText(convertSearchPinyinInitials(source)).replace(/\s+/g, "");
    const index = { plain, compact, pinyinCompact, initials };
    searchIndexCache.set(source, index);
    return index;
  }

  function tokenize(query) {
    return normalizeSearchText(query).split(/\s+/).filter(Boolean);
  }

  function buildSearchToken(value) {
    const plain = normalizeSearchText(value);
    const compact = plain.replace(/\s+/g, "");
    if (!compact) return null;
    return { plain, compact, isLatin: LATIN_SEARCH_RE.test(compact) };
  }

  function isSubsequenceMatch(needle, haystack) {
    if (!needle || !haystack) return false;
    let offset = 0;
    for (const ch of haystack) {
      if (ch !== needle[offset]) continue;
      offset += 1;
      if (offset === needle.length) return true;
    }
    return false;
  }

  function searchIndexMatches(index, token) {
    if (!index || !token) return false;
    if (index.plain.includes(token.plain) || index.compact.includes(token.compact)) return true;
    if (token.isLatin && (index.pinyinCompact.includes(token.compact) || index.initials.includes(token.compact))) return true;
    if (token.compact.length < 2) return false;
    if (isSubsequenceMatch(token.compact, index.compact)) return true;
    if (token.isLatin && (isSubsequenceMatch(token.compact, index.pinyinCompact) || isSubsequenceMatch(token.compact, index.initials))) return true;
    return false;
  }

  function searchIndexScore(index, token, weights = {}) {
    if (!index || !token) return 0;
    let score = 0;
    if (index.plain.includes(token.plain) || index.compact.includes(token.compact)) score = Math.max(score, weights.direct || 0);
    if (token.isLatin && index.pinyinCompact.includes(token.compact)) score = Math.max(score, weights.pinyin || 0);
    if (token.isLatin && index.initials.includes(token.compact)) score = Math.max(score, weights.initials || 0);
    if (token.compact.length >= 2) {
      if (isSubsequenceMatch(token.compact, index.compact)) score = Math.max(score, weights.fuzzy || 0);
      if (token.isLatin && isSubsequenceMatch(token.compact, index.pinyinCompact)) {
        score = Math.max(score, weights.fuzzyPinyin || weights.fuzzy || 0);
      }
      if (token.isLatin && isSubsequenceMatch(token.compact, index.initials)) {
        score = Math.max(score, weights.fuzzyInitials || weights.fuzzyPinyin || weights.fuzzy || 0);
      }
    }
    return score;
  }

  // ── 单节课的索引与打分（对齐 BetterEAMS rebuildLessonSearchData / scoreLesson） ──
  function scheduleText(item) {
    return (item.schedules || [])
      .map((s) => {
        const units = s.startUnit === s.endUnit ? `${s.startUnit}` : `${s.startUnit}-${s.endUnit}`;
        return [
          s.dayName || "",
          units ? `${units}节` : "",
          s.weeksDigest ? `${s.weeksDigest}周` : "",
          s.startTime && s.endTime && s.startTime !== s.endTime ? `${s.startTime}-${s.endTime}` : s.startTime || "",
          s.room || "",
        ]
          .filter(Boolean)
          .join(" ");
      })
      .join("；");
  }

  function ensureSearchIndex(item) {
    if (item._searchIndex) return item._searchIndex;
    const teachers = (item.teachers || []).join(" ");
    const sch = scheduleText(item);
    item._scheduleText = sch;
    item._searchIndex = {
      all: buildSearchIndex(
        [
          item.no,
          item.code,
          item.name,
          item.enName,
          item.category,
          item.college,
          teachers,
          sch,
        ].join(" ")
      ),
      name: buildSearchIndex(item.name),
      no: buildSearchIndex(item.no),
      code: buildSearchIndex(`${item.no} ${item.code}`),
      teachers: buildSearchIndex(teachers),
      category: buildSearchIndex(item.category),
      dept: buildSearchIndex(item.college),
    };
    return item._searchIndex;
  }

  function lessonNoContainsQuery(item, token) {
    const idx = ensureSearchIndex(item).no;
    return idx.plain.includes(token.plain) || idx.compact.includes(token.compact);
  }

  function lessonMatchesQueryToken(item, token) {
    return searchIndexMatches(ensureSearchIndex(item).all, token);
  }

  function scoreLesson(item, tokens, courseNoToken) {
    if (!tokens.length) return 0;
    if (courseNoToken) return lessonNoContainsQuery(item, courseNoToken) ? 12 : 0;
    let score = 0;
    const idx = ensureSearchIndex(item);
    for (const token of tokens) {
      score += Math.max(
        searchIndexScore(idx.code, token, { direct: 12, fuzzy: 4 }),
        searchIndexScore(idx.name, token, { direct: 10, pinyin: 9, initials: 8, fuzzy: 5, fuzzyPinyin: 4, fuzzyInitials: 4 }),
        searchIndexScore(idx.teachers, token, { direct: 8, pinyin: 7, initials: 6, fuzzy: 4, fuzzyPinyin: 3, fuzzyInitials: 3 }),
        searchIndexScore(idx.category, token, { direct: 6, pinyin: 5, initials: 4, fuzzy: 3, fuzzyPinyin: 2, fuzzyInitials: 2 }),
        searchIndexScore(idx.dept, token, { direct: 5, pinyin: 4, initials: 3, fuzzy: 2, fuzzyPinyin: 2, fuzzyInitials: 2 }),
        searchIndexScore(idx.all, token, { direct: 1, pinyin: 1, initials: 1, fuzzy: 1, fuzzyPinyin: 1, fuzzyInitials: 1 })
      );
    }
    return score;
  }

  // ── 过滤与排序（对齐 filteredLessons / compareLessons） ──
  function hasDay(item, dayText) {
    const day = DAYS.indexOf(dayText);
    if (day <= 0) return true;
    return (item.schedules || []).some((s) => Number(s.day) === day);
  }

  function hasPeriod(item, period) {
    if (!period) return true;
    return (item.schedules || []).some((s) => Number(s.startUnit) <= period && Number(s.endUnit) >= period);
  }

  function computeResults() {
    const tokens = tokenize(state.query).map(buildSearchToken).filter(Boolean);
    const onlyCourseNo = Boolean(state.query) && COURSE_NO_ONLY_QUERY_RE.test(normalizeSearchText(state.query));
    const courseNoToken = onlyCourseNo ? buildSearchToken(state.query) : null;
    const result = [];

    for (const item of state.lessons) {
      if (state.category && item.category !== state.category) continue;
      if (state.college && item.college !== state.college) continue;
      if (state.credit && String(Number(item.credits || 0)) !== state.credit) continue;
      if (state.day && !hasDay(item, state.day)) continue;
      if (state.period && !hasPeriod(item, Number(state.period))) continue;
      if (courseNoToken && !lessonNoContainsQuery(item, courseNoToken)) continue;
      if (!courseNoToken && tokens.length && !tokens.every((t) => lessonMatchesQueryToken(item, t))) continue;
      item._score = scoreLesson(item, tokens, courseNoToken);
      result.push(item);
    }

    const byName = (a, b) => {
      const cmp = String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN");
      if (cmp !== 0) return cmp;
      return String(a.no || "").localeCompare(String(b.no || ""), "zh-Hans-CN");
    };
    if (state.sort === "name") result.sort(byName);
    else if (state.sort === "credit") result.sort((a, b) => Number(b.credits || 0) - Number(a.credits || 0) || byName(a, b));
    else result.sort((a, b) => (b._score || 0) - (a._score || 0) || byName(a, b));

    state.results = result;
    renderList(tokens);
  }

  // ── 渲染 ──
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function highlight(text, tokens) {
    const raw = String(text || "");
    const html = escapeHtml(raw);
    const direct = tokens.filter((t) => !t.isLatin && t.compact.length >= 1).map((t) => t.plain);
    if (!direct.length) return html;
    let out = html;
    for (const needle of direct) {
      const escaped = escapeHtml(needle);
      if (!escaped) continue;
      const re = new RegExp(escaped.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      out = out.replace(re, (m) => `<mark>${m}</mark>`);
    }
    return out;
  }

  function compactChips(item) {
    const groups = new Map();
    for (const s of item.schedules || []) {
      const day = Number(s.day) || 0;
      if (!day) continue;
      const g = groups.get(day) || { day, ranges: [], details: [] };
      g.ranges.push([Number(s.startUnit) || 0, Number(s.endUnit) || 0]);
      g.details.push(scheduleDetailLine(item, s));
      groups.set(day, g);
    }
    return [...groups.values()]
      .map((g) => {
        const ranges = mergeRanges(g.ranges);
        const units = ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join("、");
        const details = [...new Set(g.details.filter(Boolean))];
        return {
          label: units ? `${DAYS[g.day]} ${units}节` : DAYS[g.day],
          title: details.join("；") || DAYS[g.day],
          sort: g.day * 100 + ((g.ranges[0] && g.ranges[0][0]) || 99),
        };
      })
      .sort((a, b) => a.sort - b.sort);
  }

  function scheduleDetailLine(item, s) {
    const units = s.startUnit === s.endUnit ? `${s.startUnit}` : `${s.startUnit}-${s.endUnit}`;
    const time = s.startTime && s.endTime
      ? (s.startTime === s.endTime ? s.startTime : `${s.startTime}-${s.endTime}`)
      : "";
    const parts = [
      s.dayName || DAYS[s.day] || "",
      `${units}节`,
      s.weeksDigest ? `${s.weeksDigest}周` : "",
      time,
      s.room || "",
    ];
    if ((item.teachers || []).length > 1 && s.teacher) parts.push(`(${s.teacher})`);
    return parts.filter(Boolean).join(" ");
  }

  function mergeRanges(ranges) {
    const sorted = ranges.filter(([a, b]) => a && b).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const merged = [];
    for (const [a, b] of sorted) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    return merged;
  }

  function courseCardHtml(item, tokens) {
    const chips = compactChips(item);
    const visibleChips = chips.slice(0, 4);
    const moreCount = chips.length - visibleChips.length;
    const detailLines = (item.schedules || []).map((s) => scheduleDetailLine(item, s)).filter(Boolean);
    const uniqueDetails = [...new Set(detailLines)];
    const tags = [item.category, item.college].filter(Boolean);

    const chipsHtml = visibleChips
      .map((c) => `<span class="cq-chip" title="${escapeHtml(c.title)}">${escapeHtml(c.label)}</span>`)
      .join("");
    const moreHtml = moreCount > 0
      ? `<span class="cq-chip cq-chip-more" title="${escapeHtml(chips.slice(4).map((c) => c.title).join("；"))}">+${moreCount}</span>`
      : "";

    const detailsHtml = uniqueDetails.length
      ? `<details class="cq-detail"><summary>完整时间</summary><ul>${uniqueDetails
          .map((line) => `<li>${escapeHtml(line)}</li>`)
          .join("")}</ul></details>`
      : "";

    return `
      <article class="cq-card" data-lesson-id="${escapeHtml(item.id)}">
        <div class="cq-card-main">
          <div class="cq-credit" title="${escapeHtml(`${item.credits} 学分${item.classHour ? ` · ${item.classHour} 学时` : ""}`)}">
            <strong>${Number(item.credits || 0) === 0 ? "—" : escapeHtml(Number(item.credits || 0))}</strong>
            <span>学分</span>
          </div>
          <div class="cq-course">
            <div class="cq-course-title">
              <strong title="${escapeHtml(item.name)}">${highlight(item.name || "未命名课程", tokens)}</strong>
              <span>${escapeHtml(item.no || item.code)}</span>
            </div>
            <div class="cq-meta">${escapeHtml((item.teachers || []).join("、") || "未标明教师")}</div>
          </div>
        </div>
        <div class="cq-tags">${tags.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>
        <div class="cq-schedule">${chipsHtml}${moreHtml}</div>
        ${detailsHtml}
        <details class="cq-detail cq-moreinfo">
          <summary>详情</summary>
          <p><b>英文名：</b>${escapeHtml(item.enName || "—")}</p>
          <p><b>学时：</b>${escapeHtml(item.classHour || "—")}</p>
          <p><b>院系：</b>${escapeHtml(item.college || "—")}</p>
          <p><b>教学大纲：</b>${item.syllabusAvailable ? "有" : "无"}</p>
        </details>
      </article>`;
  }

  function renderList(tokens = []) {
    const list = state.results;
    if (state.loading) {
      el.list.innerHTML = `<div class="cq-empty">正在重新抓取课程数据（走教务 datasync，约 1 分钟）…</div>`;
      return;
    }
    if (!state.lessons.length) {
      el.list.innerHTML = `<div class="cq-empty">还没有课程目录。点右上角“刷新数据”从教务抓取。</div>`;
      return;
    }
    if (!list.length) {
      el.list.innerHTML = `<div class="cq-empty">没有匹配的课程。试试清空筛选，或换关键词（支持拼音首字母，如 xhyxt）。</div>`;
      return;
    }
    el.list.innerHTML = list.map((item) => courseCardHtml(item, tokens)).join("");
    updateCount();
  }

  function updateCount() {
    const total = state.lessons.length;
    const shown = state.results.length;
    el.count.textContent = shown === total ? `共 ${total} 个教学班` : `${shown} / ${total} 个教学班`;
  }

  function status(message) {
    el.status.textContent = message || "";
    el.status.hidden = !message;
  }

  function fillSelect(select, options, placeholder) {
    select.innerHTML =
      `<option value="">${escapeHtml(placeholder)}</option>` +
      options.map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join("");
  }

  function buildFilterOptions(lessons) {
    const categories = new Map();
    const colleges = new Map();
    const credits = new Map();
    for (const l of lessons) {
      if (l.category) categories.set(l.category, (categories.get(l.category) || 0) + 1);
      if (l.college) colleges.set(l.college, (colleges.get(l.college) || 0) + 1);
      const c = Number(l.credits || 0);
      credits.set(c, (credits.get(c) || 0) + 1);
    }
    const sortEntries = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
    fillSelect(el.category, sortEntries(categories).map(([k, n]) => ({ value: k, label: `${k}（${n}）` })), "全部类别");
    fillSelect(el.college, sortEntries(colleges).map(([k, n]) => ({ value: k, label: `${k}（${n}）` })), "全部院系");
    fillSelect(
      el.credit,
      [...credits.keys()].sort((a, b) => b - a).map((c) => ({ value: String(c), label: `${c} 学分` })),
      "全部学分"
    );
    fillSelect(el.day, DAYS.slice(1).map((d) => ({ value: d, label: d })), "全部星期");
    fillSelect(
      el.period,
      Array.from({ length: 13 }, (_, i) => i + 1).map((p) => ({ value: String(p), label: `第 ${p} 节` })),
      "全部节次"
    );
  }

  function semesterLabel(semester) {
    const item = state.semesters.find((x) => x.semester === semester);
    if (item) return item.label;
    const m = /^(\d{4}-\d{4})-([1-3])$/.exec(semester || "");
    if (!m) return semester || "";
    const season = { 1: "秋季", 2: "春季", 3: "夏季" }[m[2]] || m[2];
    return `${m[1]} ${season}`;
  }

  function applyCatalog(catalog) {
    state.catalog = catalog;
    state.lessons = Array.isArray(catalog?.lessons) ? catalog.lessons : [];
    if (catalog?.semester) {
      state.semester = catalog.semester;
      if (el.semester && el.semester.value !== catalog.semester) el.semester.value = catalog.semester;
    }
    buildFilterOptions(state.lessons);
    updateCount();
    computeResults();
  }

  function renderSemesterOptions(semesters, defaultSemester) {
    if (!el.semester) return;
    const current = state.semester || defaultSemester || "";
    el.semester.innerHTML = semesters
      .map((s) => `<option value="${escapeHtml(s.semester)}">${escapeHtml(s.label)}（${s.lessonCount}）</option>`)
      .join("");
    if (current && semesters.some((s) => s.semester === current)) {
      el.semester.value = current;
    } else if (semesters.length) {
      el.semester.value = semesters[0].semester;
    }
    state.semester = el.semester.value;
  }

  async function loadSemesters() {
    try {
      const res = await bridge.listSemesters();
      if (!res || !res.ok) return;
      state.semesters = res.semesters || [];
      if (!state.semesters.length && res.defaultSemester) {
        state.semesters = [{ semester: res.defaultSemester, label: semesterLabel(res.defaultSemester), lessonCount: 0 }];
      }
      const wanted = state.semester || res.defaultSemester || "";
      renderSemesterOptions(state.semesters, wanted);
    } catch {
      // ignore, fallback label is still usable
    }
  }

  // 冷启动：先拿学期列表（首次会联网扫描约 1 分钟），再读当前学期的课程目录。
  async function bootstrapAndLoad() {
    if (state.loading) return;
    state.loading = true;
    el.refresh.disabled = true;
    if (!state.semesters.length) {
      status("正在读取学期列表（首次使用需联网扫描课程历史，约 1 分钟）…");
      renderList();
    }
    await loadSemesters();
    state.loading = false;
    el.refresh.disabled = false;
    if (!state.lessons.length) await loadCatalog();
  }

  async function loadCatalog() {
    const semester = state.semester || "";
    state.loading = true;
    el.refresh.disabled = true;
    status(`正在读取 ${semesterLabel(semester)} 课程目录（首次使用需联网抓取明细与排课，约 20–50 秒）…`);
    renderList();
    try {
      const res = await bridge.getCatalog({ semester });
      state.loading = false;
      el.refresh.disabled = false;
      if (!res || !res.ok) {
        state.catalog = null;
        state.lessons = [];
        state.results = [];
        if (el.count) el.count.textContent = "";
        buildFilterOptions([]);
        status(`读取 ${semesterLabel(semester)} 课程目录失败：${res?.error || "未知错误"}`);
        renderList();
        return;
      }
      status("");
      applyCatalog(res.catalog);
    } catch (err) {
      state.loading = false;
      el.refresh.disabled = false;
      state.catalog = null;
      state.lessons = [];
      state.results = [];
      if (el.count) el.count.textContent = "";
      buildFilterOptions([]);
      status(`读取 ${semesterLabel(semester)} 课程目录失败：${err.message || err}`);
      renderList();
    }
  }

  async function refreshCatalog() {
    if (state.loading) return;
    const semester = state.semester || "";
    state.loading = true;
    el.refresh.disabled = true;
    status(`正在从教务重新抓取 ${semesterLabel(semester)} 课程数据（约 1 分钟）…`);
    renderList();
    try {
      const res = await bridge.refreshCatalog({ semester });
      if (!res || !res.ok) {
        status(`刷新失败：${res?.error || "未知错误"}`);
        state.loading = false;
        el.refresh.disabled = false;
        renderList();
        return;
      }
      state.loading = false;
      el.refresh.disabled = false;
      await loadSemesters();
      await loadCatalog();
      status(res.summary ? `已刷新：${res.summary}` : "已刷新");
    } catch (err) {
      state.loading = false;
      el.refresh.disabled = false;
      status(`刷新失败：${err.message || err}`);
      renderList();
    }
  }

  function renderActiveFilters() {
    const active = [state.category, state.college, state.credit ? `${state.credit} 学分` : "", state.day, state.period ? `第 ${state.period} 节` : ""].filter(Boolean);
    return active.join(" · ");
  }

  let renderTimer = null;
  function scheduleRender() {
    window.clearTimeout(renderTimer);
    renderTimer = window.setTimeout(computeResults, 80);
  }

  function clearFilters() {
    state.query = "";
    state.category = "";
    state.college = "";
    state.credit = "";
    state.day = "";
    state.period = "";
    state.sort = "relevance";
    if (el.query) el.query.value = "";
    el.category.value = "";
    el.college.value = "";
    el.credit.value = "";
    el.day.value = "";
    el.period.value = "";
    el.sort.value = "relevance";
    computeResults();
  }

  function applyOpen(open) {
    state.open = Boolean(open);
    el.panel.hidden = !state.open;
    el.toggle.classList.toggle("is-active", state.open);
    if (state.open) {
      if (el.query) el.query.focus();
      if (!state.lessons.length && !state.loading && (!state.semester || !state.semesters.length)) {
        bootstrapAndLoad();
      } else if (!state.lessons.length && !state.loading && state.semester) {
        loadCatalog();
      }
    }
  }

  async function setOpen(open) {
    const next = Boolean(open);
    try {
      const result = await bridge.togglePanel(next);
      applyOpen(typeof result === "boolean" ? result : next);
    } catch {
      applyOpen(next);
    }
  }

  function wire() {
    el.toggle.addEventListener("click", () => setOpen(!state.open));
    el.close.addEventListener("click", () => setOpen(false));
    el.refresh.addEventListener("click", refreshCatalog);
    if (el.semester) {
      el.semester.addEventListener("change", () => {
        state.semester = el.semester.value;
        loadCatalog();
      });
    }
    el.clear.addEventListener("click", clearFilters);
    el.query.addEventListener("input", () => {
      state.query = el.query.value || "";
      scheduleRender();
    });
    el.query.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        el.query.value = "";
        state.query = "";
        computeResults();
      }
    });
    el.category.addEventListener("change", () => {
      state.category = el.category.value;
      computeResults();
    });
    el.college.addEventListener("change", () => {
      state.college = el.college.value;
      computeResults();
    });
    el.credit.addEventListener("change", () => {
      state.credit = el.credit.value;
      computeResults();
    });
    el.day.addEventListener("change", () => {
      state.day = el.day.value;
      computeResults();
    });
    el.period.addEventListener("change", () => {
      state.period = el.period.value;
      computeResults();
    });
    el.sort.addEventListener("change", () => {
      state.sort = el.sort.value;
      computeResults();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.open && document.activeElement !== el.query) setOpen(false);
    });
  }

  initPinyin();
  wire();
  // 主进程状态同步（例如打开 AI 侧栏时主进程会收起课程面板）
  if (window.betterEamsBridge?.onStateChange) {
    window.betterEamsBridge.onStateChange((st) => {
      if (!st || typeof st.coursePanelOpen !== "boolean") return;
      if (st.coursePanelOpen !== state.open) applyOpen(st.coursePanelOpen);
    });
  }
  // 允许从外部（AI/调试）调用
  window.__BetterEamsCourseQuery = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    search: (q) => {
      if (el.query) el.query.value = q || "";
      state.query = q || "";
      setOpen(true);
      computeResults();
    },
    getResults: () => state.results.map((r) => ({ no: r.no, name: r.name, score: r._score })).slice(0, 50),
  };
})();
