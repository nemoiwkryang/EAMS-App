const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, screen } = require("electron");
const { execFile } = require("child_process");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");
const { AiService } = require("./ai/service");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const BRIDGE_SCRIPT = path.join(__dirname, "python", "techpie_bridge.py");
const COURSE_CATALOG_DIR = path.join(PROJECT_ROOT, "data");
const COURSE_CATALOG_SCRIPT = path.join(__dirname, "python", "course_catalog.py");
const COURSE_HISTORY_CACHE = path.join(__dirname, "python", ".cache", "all_history.json");
const DEFAULT_COURSE_SEMESTER = "2026-2027-2";
const SEASON_LABEL = { 1: "秋季", 2: "春季", 3: "夏季" };
const UPSTREAM_RAW_URL =
  "https://raw.githubusercontent.com/Maotechh/BetterEAMS/main/userscripts/bettereams.user.js";
const EAMS_PARTITION = "persist:eams-techpie";
const EAMS_ORIGIN = "https://eams.shanghaitech.edu.cn";
const DEFAULT_EAMS_URL = `${EAMS_ORIGIN}/eams/stdElectCourse.action?request_locale=zh_CN`;
const APP_ICON_PATH = path.join(PROJECT_ROOT, "assets", "icon.png");
const TOOLBAR_HEIGHT = 86;
const MIN_WINDOW_WIDTH = 520;
const MIN_WINDOW_HEIGHT = 380;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.0;
const ZOOM_STEP = 0.05;
const UI_PREFS_FILENAME = "ui-prefs.json";
const WORKSPACE_CACHE_FILENAME = "bettereams-workspace.json";
const PLAN_COMPLETION_HTML_PATH = path.join(
  os.homedir(),
  ".agents",
  "skills",
  "shanghaitech-senior",
  "data",
  "my_plan_completion.html"
);

const QUICK_ROUTES = {
  elect: `${EAMS_ORIGIN}/eams/stdElectCourse.action?request_locale=zh_CN`,
  home: `${EAMS_ORIGIN}/eams/home.action`,
  timetable: `${EAMS_ORIGIN}/eams/courseTableForStd.action`,
  plan: `${EAMS_ORIGIN}/eams/myPlanCompl.action`,
  exams: `${EAMS_ORIGIN}/eams/stdExamTable.action`,
  grades: `${EAMS_ORIGIN}/eams/teach/grade/course/person!historyCourseGrade.action`,
};

let mainWindow = null;
let eamsView = null;
let cachedScript = null;
let authInFlight = null;
let lastAutoReauthAt = 0;
let consecutiveAutoReauths = 0;
let freezeTripped = false;
let lastThrottleRetryAt = 0;
let consecutiveThrottleRetries = 0;
let throttleRetryTimer = null;
let aiService = null;
let sidebarState = { open: false, width: 420 };
let zoomFactor = 1.0;
let uiZoomFactor = 1.0;
let windowBoundsTimer = null;

const AUTO_REAUTH_COOLDOWN_MS = 45000;
const MAX_AUTO_REAUTH_ATTEMPTS = 2;
const MAX_THROTTLE_RETRIES = 3;
const FREEZE_PATTERNS = ["冻结", "登录频繁", "频繁登录", "账号已被锁定", "已锁定"];
const AUDIT_LOG_PATH =
  process.env.TECHPIE_AUDIT_LOG ||
  path.join(
    process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"),
    "techpie-auth",
    "auth_audit.jsonl"
  );

function appendAuthAudit(event, node = "eams", detail = "") {
  try {
    const dir = path.dirname(AUDIT_LOG_PATH);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const nowMs = Date.now();
    const bjDate = new Date(nowMs + 8 * 3600 * 1000);
    const bj = bjDate.toISOString().replace("T", " ").slice(0, 19) + "+08:00";
    const cleanDetail = String(detail || "")
      .replace(/\s+/g, " ")
      .replace(/(CASTGC|JSESSIONID|S1_rman_sid|MOD_AUTH_CAS|ticket|token|sid|password)=[^\s;&"']+/gi, "$1=<redacted>")
      .slice(0, 240);
    const rec = {
      ts: Math.round(nowMs) / 1000,
      bj,
      source: "bettereams-main",
      caller: "electron",
      pid: process.pid,
      node,
      event,
      detail: cleanDetail,
    };
    const fd = fs.openSync(AUDIT_LOG_PATH, "a", 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(rec) + "\n", null, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // 审计日志失败不影响主流程
  }
}

const appState = {
  authStatus: "loading", // loading | ready | error
  authMessage: "正在读取 TechPie 凭据...",
  student: { name: "", sid: "" },
  currentUrl: DEFAULT_EAMS_URL,
  lastEamsUrl: DEFAULT_EAMS_URL,
  pageTitle: "EAMS 教务系统",
  canGoBack: false,
  canGoForward: false,
  isLoading: false,
  betterEamsVersion: "0.0.0",
  betterEamsInjected: false,
  betterEamsUpdateStatus: "",
  betterEamsScriptError: "",
  toast: "",
  aiSidebarOpen: false,
  coursePanelOpen: false,
  aiSidebarWidth: 420,
  zoomFactor: 1.0,
  uiZoomFactor: 1.0,
};

function clampZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, num)) * 100) / 100;
}

function uiPrefsPath() {
  return path.join(app.getPath("userData"), UI_PREFS_FILENAME);
}

function loadUiPrefs() {
  try {
    const file = uiPrefsPath();
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveUiPrefs(patch) {
  try {
    const file = uiPrefsPath();
    const next = { ...loadUiPrefs(), ...(patch || {}) };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), "utf8");
    return next;
  } catch {
    return null;
  }
}

function workspaceCachePath() {
  return path.join(app.getPath("userData"), WORKSPACE_CACHE_FILENAME);
}

function readCachedWorkspace() {
  try {
    const file = workspaceCachePath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && parsed.ok) {
      return { ...parsed, source: "cache" };
    }
  } catch {
    // ignore broken cache
  }
  return null;
}

function writeCachedWorkspace(snapshot) {
  try {
    const file = workspaceCachePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(snapshot, null, 2), "utf8");
  } catch {
    // ignore cache write failure
  }
}

async function captureBetterEamsWorkspace() {
  if (eamsView && !eamsView.webContents.isDestroyed()) {
    const wc = eamsView.webContents;
    const currentUrl = wc.getURL() || "";
    if (/\/eams\/stdElectCourse(?:!defaultPage)?\.action/i.test(currentUrl)) {
      try {
        const snapshot = await wc.executeJavaScript(`(() => {
          const DAYS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
          const readJson = (key, fallback) => {
            try {
              const raw = window.localStorage?.getItem(key);
              return raw ? JSON.parse(raw) : fallback;
            } catch {
              return fallback;
            }
          };
          const planStore = readJson("better-eams:plans:v1", null);
          const activePlan = Array.isArray(planStore?.plans)
            ? (planStore.plans.find((p) => p.id === planStore.activeId) || planStore.plans[0])
            : null;
          const stagedIdSet = new Set(Array.isArray(activePlan?.lessonIds) ? activePlan.lessonIds.map(String) : []);
          const favRaw = readJson("better-eams:favorites:v1", []);
          const favIdSet = new Set(Array.isArray(favRaw) ? favRaw.map(String) : []);

          const rawLessons = Array.isArray(window.lessonJSONs) ? window.lessonJSONs : [];
          const extraLessonSources = [];
          for (const key of ["takedLessonsStr", "otherTakedLessonsStr"]) {
            const val = window[key];
            if (Array.isArray(val)) extraLessonSources.push(...val);
            else if (typeof val === "string" && val.trim().startsWith("[")) {
              try {
                const parsed = JSON.parse(val);
                if (Array.isArray(parsed)) extraLessonSources.push(...parsed);
              } catch {}
            }
          }
          const allRawLessons = [...rawLessons, ...extraLessonSources];
          const debugLessons = typeof window.__BetterEAMS?.lessons === "function"
            ? window.__BetterEAMS.lessons()
            : [];
          if (!allRawLessons.length && !debugLessons.length) {
            return { ok: false, error: "当前选课页尚未加载课程列表（请先点击进入具体选课轮次）" };
          }

          const rawById = new Map();
          const rawByNo = new Map();
          for (const r of allRawLessons) {
            if (r?.id != null && !rawById.has(String(r.id))) rawById.set(String(r.id), r);
            if (r?.no && !rawByNo.has(String(r.no))) rawByNo.set(String(r.no), r);
          }

          const fmtArrange = (arr) => {
            if (!Array.isArray(arr) || !arr.length) return "";
            return arr.map((a) => {
              const d = DAYS[Number(a.weekDay)] || ("周" + a.weekDay);
              const u = a.startUnit && a.endUnit ? ("第" + a.startUnit + "-" + a.endUnit + "节") : "";
              const rm = a.rooms ? (" " + a.rooms) : "";
              const wk = a.weekStateDigest ? (" [" + a.weekStateDigest + "]") : "";
              return (d + " " + u + rm + wk).trim();
            }).join("；");
          };

          const mergeItem = (dbg, fallbackRaw) => {
            const raw = fallbackRaw || (dbg?.id ? rawById.get(String(dbg.id)) : null) || (dbg?.no ? rawByNo.get(String(dbg.no)) : null) || {};
            const id = String(dbg?.id || raw.id || raw.no || "");
            const no = String(dbg?.no || raw.no || raw.code || "");
            const code = String(dbg?.code || raw.code || no).replace(/\\.\\d+$/, "");
            const credits = Number(raw.credits || 0) || 0;
            const arrange = Array.isArray(raw.arrangeInfo) ? raw.arrangeInfo : [];
            const teachers = typeof raw.teachers === "string"
              ? raw.teachers
              : (Array.isArray(raw.teachers) ? raw.teachers.map((t) => t?.name || t).filter(Boolean).join(", ") : "");
            return {
              id,
              no,
              code,
              name: String(dbg?.name || raw.name || ""),
              credits,
              teachers,
              dept: String(raw.teachDepartName || ""),
              category: String(dbg?.category || raw.courseTypeName || "未分类"),
              sourceCourseTypeName: String(dbg?.sourceCourseTypeName || raw.courseTypeName || ""),
              elected: Boolean(dbg?.elected),
              preElect: Boolean(dbg?.preElect),
              capacity: String(dbg?.capacity || (raw.bstdLimit ? ((raw.bstdCount ?? "?") + "/" + raw.bstdLimit) : "")),
              planMatches: Array.isArray(dbg?.planMatches) ? dbg.planMatches : [],
              scheduleText: fmtArrange(arrange),
              arrange: arrange.map((a) => ({
                weekDay: Number(a.weekDay) || 0,
                startUnit: Number(a.startUnit) || 0,
                endUnit: Number(a.endUnit) || 0,
                weekState: String(a.weekState || ""),
                weekStateDigest: String(a.weekStateDigest || ""),
              })),
            };
          };

          const catalog = debugLessons.length
            ? debugLessons.map((d) => mergeItem(d, null))
            : rawLessons.map((r) => mergeItem(null, r));

          const appliedLessons = catalog.filter((item) => item.elected || item.preElect);
          const appliedIdSet = new Set(appliedLessons.map((item) => item.id));
          const stagedLessons = catalog.filter((item) => !appliedIdSet.has(item.id) && stagedIdSet.has(item.id));
          const favoriteLessons = catalog.filter((item) => favIdSet.has(item.id));

          // Conflict detection across applied + staged
          const activeList = [...appliedLessons, ...stagedLessons];
          const conflicts = [];
          const weeksOverlap = (w1, w2) => {
            if (!w1 || !w2) return true;
            const len = Math.min(w1.length, w2.length);
            for (let i = 0; i < len; i += 1) {
              if (w1[i] === "1" && w2[i] === "1") return true;
            }
            return false;
          };
          for (let i = 0; i < activeList.length; i += 1) {
            for (let j = i + 1; j < activeList.length; j += 1) {
              const A = activeList[i];
              const B = activeList[j];
              for (const s1 of A.arrange || []) {
                for (const s2 of B.arrange || []) {
                  if (s1.weekDay && s1.weekDay === s2.weekDay &&
                      s1.startUnit <= s2.endUnit && s2.startUnit <= s1.endUnit &&
                      weeksOverlap(s1.weekState, s2.weekState)) {
                    const dayLabel = DAYS[s1.weekDay] || ("周" + s1.weekDay);
                    const start = Math.max(s1.startUnit, s2.startUnit);
                    const end = Math.min(s1.endUnit, s2.endUnit);
                    conflicts.push({
                      a: (A.no || A.code) + " " + A.name,
                      b: (B.no || B.code) + " " + B.name,
                      detail: dayLabel + " 第" + start + "-" + end + "节重叠",
                    });
                  }
                }
              }
            }
          }

          const sumCredits = (list) => Math.round(list.reduce((acc, x) => acc + (Number(x.credits) || 0), 0) * 10) / 10;
          const appliedCredits = sumCredits(appliedLessons);
          const stagedCredits = sumCredits(stagedLessons);
          const firstRaw = rawLessons[0] || {};
          const rawSem = String(firstRaw.strSemester || "");
          let semester = rawSem;
          const digits = rawSem.replace(/\\D/g, "");
          if (digits.length >= 9) {
            semester = digits.slice(0, 4) + "-" + digits.slice(4, 8) + " 学年第" + digits.slice(8) + "学期";
          }
          const creditText = (document.querySelector("#electDescription")?.innerText || "").match(/学分[^\\n]{0,60}/)?.[0] || "";

          return {
            ok: true,
            source: "live",
            capturedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
            url: window.location.href,
            semester,
            creditInfo: creditText,
            lessonCatalogCount: catalog.length,
            appliedCount: appliedLessons.length,
            stagedCount: stagedLessons.length,
            appliedCredits,
            stagedCredits,
            totalCredits: Math.round((appliedCredits + stagedCredits) * 10) / 10,
            appliedLessons,
            stagedLessons,
            favoriteLessons,
            conflicts,
          };
        })()`);

        if (snapshot && snapshot.ok) {
          writeCachedWorkspace(snapshot);
          return snapshot;
        }
        const cached = readCachedWorkspace();
        if (cached) return cached;
        return snapshot || { ok: false, error: "未能读取 BetterEAMS 工作区" };
      } catch (err) {
        const cached = readCachedWorkspace();
        if (cached) return cached;
        return { ok: false, error: err.message || "读取 BetterEAMS 页面失败" };
      }
    }
  }

  const cached = readCachedWorkspace();
  if (cached) return cached;
  return { ok: false, error: "当前不在选课轮次页且尚无暂存缓存，请先打开「选课入口」进入选课轮次" };
}

async function maybeSyncPlanCompletionHtml(wc, currentUrl) {
  if (!/\/eams\/myPlanCompl\.action/i.test(currentUrl || "")) return;
  try {
    const html = await wc.executeJavaScript(`(() => {
      const text = document.body?.innerText || "";
      if (!text.includes("要求学分") || !text.includes("完成学分")) return "";
      return document.documentElement?.outerHTML || "";
    })()`);
    if (html && html.length > 3000) {
      fs.mkdirSync(path.dirname(PLAN_COMPLETION_HTML_PATH), { recursive: true });
      fs.writeFileSync(PLAN_COMPLETION_HTML_PATH, html, "utf8");
    }
  } catch {
    // ignore sync error
  }
}

function effectiveToolbarHeight() {
  return Math.ceil(TOOLBAR_HEIGHT * uiZoomFactor);
}

function computeInitialWindowBounds(savedBounds) {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const workArea = display?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const maxWidth = Math.max(MIN_WINDOW_WIDTH, workArea.width);
  const maxHeight = Math.max(MIN_WINDOW_HEIGHT, workArea.height);
  const defaultWidth = Math.min(1440, Math.max(MIN_WINDOW_WIDTH, Math.round(workArea.width * 0.94)));
  const defaultHeight = Math.min(940, Math.max(MIN_WINDOW_HEIGHT, Math.round(workArea.height * 0.88)));

  let width = defaultWidth;
  let height = defaultHeight;
  if (savedBounds && Number.isFinite(savedBounds.width) && Number.isFinite(savedBounds.height)) {
    width = Math.min(maxWidth, Math.max(MIN_WINDOW_WIDTH, Math.round(savedBounds.width)));
    height = Math.min(maxHeight, Math.max(MIN_WINDOW_HEIGHT, Math.round(savedBounds.height)));
  }

  let x;
  let y;
  if (savedBounds && Number.isFinite(savedBounds.x) && Number.isFinite(savedBounds.y)) {
    const targetDisplay = screen.getDisplayMatching({
      x: Math.round(savedBounds.x),
      y: Math.round(savedBounds.y),
      width,
      height,
    });
    const wa = targetDisplay?.workArea || workArea;
    width = Math.min(Math.max(MIN_WINDOW_WIDTH, wa.width), width);
    height = Math.min(Math.max(MIN_WINDOW_HEIGHT, wa.height), height);
    x = Math.min(wa.x + wa.width - width, Math.max(wa.x, Math.round(savedBounds.x)));
    y = Math.min(wa.y + wa.height - height, Math.max(wa.y, Math.round(savedBounds.y)));
  }

  return { width, height, x, y, maximized: Boolean(savedBounds?.maximized) };
}

function scheduleSaveWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearTimeout(windowBoundsTimer);
  windowBoundsTimer = setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    saveUiPrefs({
      windowBounds: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        maximized,
      },
    });
  }, 300);
}

function applyZoomFactors({ page, ui, persist = true, notify = false } = {}) {
  if (page !== undefined) zoomFactor = clampZoom(page);
  if (ui !== undefined) uiZoomFactor = clampZoom(ui);

  if (eamsView && !eamsView.webContents.isDestroyed()) {
    eamsView.webContents.setZoomFactor(zoomFactor);
  }
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(uiZoomFactor);
  }

  appState.zoomFactor = zoomFactor;
  appState.uiZoomFactor = uiZoomFactor;
  layoutViews();
  broadcastState({ zoomFactor, uiZoomFactor });

  if (persist) {
    saveUiPrefs({ zoomFactor, uiZoomFactor });
  }
  if (notify) {
    setToast(`缩放：${Math.round(zoomFactor * 100)}%`);
  }
  return { zoomFactor, uiZoomFactor };
}

function bindZoomShortcuts(wc) {
  if (!wc || wc.isDestroyed()) return;
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const accel = input.control || input.meta;
    if (!accel || input.alt) return;
    const key = String(input.key || "");
    if (key === "=" || key === "+" || input.code === "NumpadAdd") {
      event.preventDefault();
      applyZoomFactors({ page: zoomFactor + ZOOM_STEP, ui: uiZoomFactor + ZOOM_STEP, notify: true });
    } else if (key === "-" || key === "_" || input.code === "NumpadSubtract") {
      event.preventDefault();
      applyZoomFactors({ page: zoomFactor - ZOOM_STEP, ui: uiZoomFactor - ZOOM_STEP, notify: true });
    } else if (key === "0" || input.code === "Numpad0") {
      event.preventDefault();
      applyZoomFactors({ page: 1.0, ui: 1.0, notify: true });
    }
  });
}

function parseCliUrl() {
  const idx = process.argv.indexOf("--url");
  if (idx >= 0 && process.argv[idx + 1]) {
    return normalizeTargetUrl(process.argv[idx + 1]);
  }
  return DEFAULT_EAMS_URL;
}

function normalizeTargetUrl(raw) {
  const input = String(raw || "").trim();
  if (!input) return DEFAULT_EAMS_URL;
  if (QUICK_ROUTES[input]) return QUICK_ROUTES[input];
  if (input.startsWith("/")) return `${EAMS_ORIGIN}${input}`;
  if (/^https?:\/\//i.test(input)) return input;
  if (/^[\w-]+(?:![\w-]+)?\.action/i.test(input)) return `${EAMS_ORIGIN}/eams/${input}`;
  return `${EAMS_ORIGIN}/eams/${input}`;
}

function isAllowedInAppUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      (parsed.hostname === "shanghaitech.edu.cn" ||
        parsed.hostname.endsWith(".shanghaitech.edu.cn"))
    );
  } catch {
    return false;
  }
}

function resolvePythonBinary() {
  const candidates = [
    process.env.BETTEREAMS_PYTHON,
    path.join(os.homedir(), "miniconda3", "bin", "python3"),
    path.join(os.homedir(), "anaconda3", "bin", "python3"),
    "/usr/bin/python3",
    "python3",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (!candidate.includes("/")) return candidate;
    if (fs.existsSync(candidate)) return candidate;
  }
  return "python3";
}

function scriptCachePath() {
  return path.join(app.getPath("userData"), "bettereams.user.js");
}

function extractUserscriptVersion(code) {
  const match = code.match(/^\s*\/\/\s*@version\s+([^\s]+)/m);
  return match ? match[1].trim() : "unknown";
}

function readCachedScriptFile() {
  try {
    const file = scriptCachePath();
    if (!fs.existsSync(file)) return null;
    const code = fs.readFileSync(file, "utf8");
    if (!code.includes("// ==UserScript==") || !code.includes("BetterEAMS")) return null;
    return { path: file, mtimeMs: fs.statSync(file).mtimeMs, version: extractUserscriptVersion(code), code };
  } catch {
    return null;
  }
}

// 同步取当前可用的脚本（已下载/缓存）；没有则返回 null。
function loadBetterEamsScript(forceReload = false) {
  if (!forceReload && cachedScript) return cachedScript;
  const disk = readCachedScriptFile();
  if (!disk) {
    throw new Error("尚未下载 BetterEAMS 脚本");
  }
  cachedScript = disk;
  appState.betterEamsVersion = disk.version;
  return cachedScript;
}

async function downloadBetterEamsScript() {
  const remoteCode = await fetchHttpsText(UPSTREAM_RAW_URL);
  if (!remoteCode.includes("// ==UserScript==") || !remoteCode.includes("BetterEAMS")) {
    throw new Error("下载的脚本内容校验失败");
  }
  const remoteVersion = extractUserscriptVersion(remoteCode);
  const file = scriptCachePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, remoteCode, "utf8");
  cachedScript = null;
  const script = loadBetterEamsScript(true);
  broadcastState({ betterEamsVersion: script.version, betterEamsScriptError: "" });
  return script;
}

let scriptBootstrapInFlight = null;

// 启动/注入前调用：默认联网下载最新脚本（不通时回退到上次缓存）。
async function ensureBetterEamsScript({ refresh = true } = {}) {
  if (scriptBootstrapInFlight) return scriptBootstrapInFlight;
  const task = (async () => {
    if (!refresh) {
      const cached = cachedScript || readCachedScriptFile();
      if (cached) {
        cachedScript = cached;
        appState.betterEamsVersion = cached.version;
        return cached;
      }
    }
    try {
      return await downloadBetterEamsScript();
    } catch (err) {
      const disk = readCachedScriptFile();
      console.warn("[BetterEAMS Desktop] userscript download failed:", err.message || err);
      broadcastState({ betterEamsScriptError: err.message || "下载 BetterEAMS 脚本失败" });
      if (disk) {
        cachedScript = disk;
        appState.betterEamsVersion = disk.version;
        return disk;
      }
      throw err;
    }
  })();
  scriptBootstrapInFlight = task;
  try {
    return await task;
  } finally {
    if (scriptBootstrapInFlight === task) scriptBootstrapInFlight = null;
  }
}

function broadcastState(patch = {}) {
  Object.assign(appState, patch);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("app:state", { ...appState });
  }
}

function setToast(message) {
  broadcastState({ toast: message });
  if (message) {
    setTimeout(() => {
      if (appState.toast === message) {
        broadcastState({ toast: "" });
      }
    }, 4500);
  }
}

function runTechPieBridge({ forceRefresh = false } = {}) {
  const pythonBin = resolvePythonBinary();
  const args = ["-I", BRIDGE_SCRIPT];
  if (forceRefresh) args.push("--force-refresh");

  return new Promise((resolve, reject) => {
    execFile(
      pythonBin,
      args,
      { timeout: 45000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        let parsed = null;
        try {
          parsed = JSON.parse((stdout || "").trim());
        } catch {
          // handled below
        }
        if (parsed && parsed.ok) {
          resolve(parsed);
          return;
        }
        const detail =
          (parsed && parsed.error) ||
          (stderr || "").trim() ||
          (err && err.message) ||
          "未知凭据错误";
        reject(new Error(detail));
      }
    );
  });
}

async function applyTechPieCookies(eamsSession, payload, clearExisting = false) {
  if (clearExisting) {
    for (const hostUrl of ["https://eams.shanghaitech.edu.cn", "https://ids.shanghaitech.edu.cn"]) {
      const existing = await eamsSession.cookies.get({ url: hostUrl });
      for (const c of existing) {
        const cookieUrl = `https://${c.domain.replace(/^\./, "")}${c.path || "/"}`;
        await eamsSession.cookies.remove(cookieUrl, c.name).catch(() => {});
      }
    }
  }

  for (const cookie of payload.cookies || []) {
    const details = {
      url: cookie.url,
      name: cookie.name,
      value: cookie.value,
      path: cookie.path || "/",
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
    };
    if (cookie.domain) {
      details.domain = cookie.domain;
    }
    if (typeof cookie.expirationDate === "number") {
      details.expirationDate = cookie.expirationDate;
    }
    try {
      await eamsSession.cookies.set(details);
    } catch (err) {
      console.warn(`[BetterEAMS Desktop] Failed to set cookie ${cookie.name}:`, err.message);
    }
  }
  await eamsSession.cookies.flushStore();
}

async function ensureTechPieSession({ forceRefresh = false, targetUrl = null } = {}) {
  if (authInFlight) return authInFlight;

  authInFlight = (async () => {
    broadcastState({
      authStatus: "loading",
      authMessage: forceRefresh
        ? "正在刷新 TechPie 持久凭据并重连 CAS..."
        : "正在读取 TechPie 凭据并验证 EAMS 会话...",
    });
    if (eamsView) eamsView.setVisible(false);

    try {
      const payload = await runTechPieBridge({ forceRefresh });
      const eamsSession = session.fromPartition(EAMS_PARTITION);
      if (payload.userAgent) {
        eamsSession.setUserAgent(payload.userAgent);
      }
      await applyTechPieCookies(eamsSession, payload, forceRefresh);

      broadcastState({
        authStatus: "ready",
        authMessage: "TechPie 已连接",
        student: payload.student || { name: "", sid: "" },
      });

      await ensureBetterEamsScript({ refresh: true }).catch(() => {});
      if (eamsView) {
        eamsView.setVisible(!appState.coursePanelOpen);
        const destination = targetUrl || appState.lastEamsUrl || DEFAULT_EAMS_URL;
        await eamsView.webContents.loadURL(destination);
      }
      return true;
    } catch (err) {
      broadcastState({
        authStatus: "error",
        authMessage: err.message || "TechPie 凭据加载失败",
      });
      if (eamsView) eamsView.setVisible(false);
      return false;
    } finally {
      authInFlight = null;
    }
  })();

  return authInFlight;
}

function effectiveSidebarWidth(windowWidth) {
  if (!sidebarState.open) return 0;
  const z = uiZoomFactor || 1;
  const cssWindowWidth = windowWidth / z;
  const minCssWidth = Math.min(260, cssWindowWidth * 0.5);
  const maxCssWidth = Math.max(minCssWidth, cssWindowWidth - 240);
  const cssWidth = Math.min(Math.max(minCssWidth, sidebarState.width), maxCssWidth);
  return Math.round(cssWidth * z);
}

function layoutViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !eamsView) return;
  const [width, height] = mainWindow.getContentSize();
  const topbarHeight = effectiveToolbarHeight();
  const sidebarWidth = effectiveSidebarWidth(width);
  eamsView.setBounds({
    x: 0,
    y: topbarHeight,
    width: Math.max(0, width - sidebarWidth),
    height: Math.max(0, height - topbarHeight),
  });
}

function updateNavState() {
  if (!eamsView || eamsView.webContents.isDestroyed()) return;
  const wc = eamsView.webContents;
  const currentUrl = wc.getURL() || appState.currentUrl;
  const history = wc.navigationHistory;
  const patch = {
    currentUrl,
    pageTitle: wc.getTitle() || "EAMS 教务系统",
    canGoBack: history ? history.canGoBack() : false,
    canGoForward: history ? history.canGoForward() : false,
  };
  try {
    const parsed = new URL(currentUrl);
    if (parsed.hostname === "eams.shanghaitech.edu.cn") {
      patch.lastEamsUrl = currentUrl;
    }
  } catch {
    // ignore invalid URLs
  }
  broadcastState(patch);
}

async function inspectLoadedPage() {
  if (!eamsView || eamsView.webContents.isDestroyed()) return;
  const wc = eamsView.webContents;
  const currentUrl = wc.getURL();
  updateNavState();

  if (currentUrl.startsWith("https://ids.shanghaitech.edu.cn/authserver/login")) {
    let pageText = "";
    try {
      pageText = await wc.executeJavaScript(`(document.body?.innerText || "").slice(0, 800)`);
    } catch {
      // ignore transient navigation race
    }
    if (FREEZE_PATTERNS.some((kw) => pageText.includes(kw))) {
      freezeTripped = true;
      appendAuthAudit("bettereams_freeze_tripped", "ids", "url=ids_login");
      setToast("检测到统一身份认证提示账号冻结/登录频繁，已熔断自动重登，请等待解冻后手动刷新");
      broadcastState({
        authStatus: "error",
        authMessage: "账号可能处于 IDS 频繁登录冻结期，已停止自动重登，请等待 10 分钟后手动点击刷新凭据",
      });
      return;
    }
    if (freezeTripped) return;
    if (consecutiveAutoReauths >= MAX_AUTO_REAUTH_ATTEMPTS) {
      appendAuthAudit("bettereams_reauth_cap_hit", "ids", `attempts=${consecutiveAutoReauths}`);
      setToast("自动续期已达上限（2 次），已停止重试以免触发 IDS 风控，请稍后手动刷新凭据");
      return;
    }
    const now = Date.now();
    if (now - lastAutoReauthAt > AUTO_REAUTH_COOLDOWN_MS && !authInFlight) {
      lastAutoReauthAt = now;
      consecutiveAutoReauths += 1;
      appendAuthAudit("bettereams_auto_reauth", "ids", `attempt=${consecutiveAutoReauths}/${MAX_AUTO_REAUTH_ATTEMPTS}`);
      setToast(
        `检测到 EAMS 会话需要重新认证，正在通过 TechPie 自动续期（第 ${consecutiveAutoReauths}/${MAX_AUTO_REAUTH_ATTEMPTS} 次）...`
      );
      await ensureTechPieSession({
        forceRefresh: false,
        targetUrl: appState.lastEamsUrl || DEFAULT_EAMS_URL,
      });
    }
    return;
  }

  if (!currentUrl.startsWith(EAMS_ORIGIN)) {
    broadcastState({ betterEamsInjected: false });
    return;
  }

  try {
    const info = await wc.executeJavaScript(`(() => {
      const text = (document.body?.innerText || "").slice(0, 800);
      const hasWorkspace = Boolean(document.getElementById("better-eams-panel"));
      return {
        text,
        throttled: text.includes("请不要过快点击"),
        loginPrompt: !hasWorkspace && (text.includes("统一身份认证") || text.includes("请重新登录")),
        betterEamsVersion: document.documentElement?.dataset?.betterEamsVersion || ""
      };
    })()`);

    broadcastState({ betterEamsInjected: Boolean(info?.betterEamsVersion) });

    if (info?.text && FREEZE_PATTERNS.some((kw) => info.text.includes(kw))) {
      freezeTripped = true;
      appendAuthAudit("bettereams_freeze_tripped", "eams", "eams_page_text");
      setToast("检测到账号冻结/登录频繁提示，已熔断自动重登与刷新");
      return;
    }

    if (info?.loginPrompt) {
      if (freezeTripped) return;
      if (consecutiveAutoReauths >= MAX_AUTO_REAUTH_ATTEMPTS) {
        appendAuthAudit("bettereams_reauth_cap_hit", "eams", `attempts=${consecutiveAutoReauths}`);
        setToast("自动恢复会话已达上限（2 次），请稍后手动点击刷新凭据");
        return;
      }
      if (Date.now() - lastAutoReauthAt > AUTO_REAUTH_COOLDOWN_MS && !authInFlight) {
        lastAutoReauthAt = Date.now();
        consecutiveAutoReauths += 1;
        appendAuthAudit("bettereams_auto_reauth", "eams", `attempt=${consecutiveAutoReauths}/${MAX_AUTO_REAUTH_ATTEMPTS}`);
        setToast(
          `EAMS 会话已过期，正在通过 TechPie 自动恢复（第 ${consecutiveAutoReauths}/${MAX_AUTO_REAUTH_ATTEMPTS} 次）...`
        );
        await ensureTechPieSession({ forceRefresh: false, targetUrl: currentUrl });
      }
      return;
    }

    if (info?.throttled) {
      if (consecutiveThrottleRetries >= MAX_THROTTLE_RETRIES) {
        appendAuthAudit("bettereams_throttle_cap_hit", "eams", `retries=${consecutiveThrottleRetries}`);
        setToast("EAMS 连续触发“请不要过快点击”限流，已暂停自动刷新，请稍候手动刷新");
        return;
      }
      if (Date.now() - lastThrottleRetryAt > 5000) {
        lastThrottleRetryAt = Date.now();
        consecutiveThrottleRetries += 1;
        appendAuthAudit("bettereams_throttle_retry", "eams", `retry=${consecutiveThrottleRetries}/${MAX_THROTTLE_RETRIES}`);
        setToast(
          `EAMS 触发“请不要过快点击”限流，3 秒后自动重试（第 ${consecutiveThrottleRetries}/${MAX_THROTTLE_RETRIES} 次）...`
        );
        clearTimeout(throttleRetryTimer);
        throttleRetryTimer = setTimeout(() => {
          if (eamsView && !eamsView.webContents.isDestroyed()) {
            eamsView.webContents.reload();
          }
        }, 3000);
      }
      return;
    }

    // 正常加载到 EAMS 页面后重置连续重试计数器
    consecutiveAutoReauths = 0;
    consecutiveThrottleRetries = 0;

    // 自动同步最新的计划完成情况 HTML 供 AI 比对
    await maybeSyncPlanCompletionHtml(wc, currentUrl);
    // 进入选课轮次页后延迟缓存一次 BetterEAMS 工作区快照
    if (/\/eams\/stdElectCourse!defaultPage\.action/i.test(currentUrl)) {
      setTimeout(() => {
        captureBetterEamsWorkspace().catch(() => {});
      }, 1500);
    }
  } catch {
    // ignore transient navigation race
  }
}

function fetchHttpsText(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { timeout: 15000, headers: { "User-Agent": "BetterEAMS-Desktop/1.0" } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchHttpsText(res.headers.location).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`GitHub 返回 HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      }
    );
    req.on("timeout", () => req.destroy(new Error("检查更新超时")));
    req.on("error", reject);
  });
}

async function updateBetterEamsFromUpstream() {
  const current = cachedScript || readCachedScriptFile();
  const remoteCode = await fetchHttpsText(UPSTREAM_RAW_URL);
  if (!remoteCode.includes("// ==UserScript==") || !remoteCode.includes("BetterEAMS")) {
    throw new Error("下载的脚本内容校验失败");
  }
  const remoteVersion = extractUserscriptVersion(remoteCode);
  if (current && remoteVersion === current.version && remoteCode === current.code) {
    return { updated: false, version: current.version };
  }

  fs.mkdirSync(path.dirname(scriptCachePath()), { recursive: true });
  fs.writeFileSync(scriptCachePath(), remoteCode, "utf8");
  const script = loadBetterEamsScript(true);
  broadcastState({ betterEamsVersion: remoteVersion, betterEamsScriptError: "" });
  return { updated: true, previousVersion: current?.version || "unknown", version: script.version };
}

function wirePopupWindowOptions() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const workArea = display?.workArea || { width: 1120, height: 780 };
  const width = Math.min(1120, Math.max(520, Math.round(workArea.width * 0.88)));
  const height = Math.min(780, Math.max(400, Math.round(workArea.height * 0.88)));
  return {
    width,
    height,
    minWidth: 520,
    minHeight: 400,
    icon: APP_ICON_PATH,
    autoHideMenuBar: true,
    webPreferences: {
      partition: EAMS_PARTITION,
      preload: path.join(__dirname, "preload-eams.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
}

function computeDefaultZoomForDisplay() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const workArea = display?.workArea || { width: 1280, height: 720 };
  if (workArea.width <= 1200 || workArea.height <= 740) {
    return 0.8;
  }
  return 1.0;
}

function createWindow(startUrl) {
  Menu.setApplicationMenu(null);
  ensureBetterEamsScript({ refresh: true })
    .then((script) => broadcastState({ betterEamsVersion: script.version }))
    .catch((err) => {
      console.error("[BetterEAMS Desktop] userscript bootstrap failed:", err);
      setToast(`BetterEAMS 脚本下载失败: ${err.message || err}`);
    });

  aiService = new AiService({
    userDataDir: app.getPath("userData"),
    getWorkspace: captureBetterEamsWorkspace,
    broadcast: (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, payload);
      }
    },
  });

  const savedAiConfig = aiService.getConfig();
  sidebarState = {
    open: Boolean(savedAiConfig.sidebar?.open),
    width: Number(savedAiConfig.sidebar?.width) || 420,
  };
  appState.aiSidebarOpen = sidebarState.open;
  appState.aiSidebarWidth = sidebarState.width;

  const uiPrefs = loadUiPrefs();
  const initialZoom =
    typeof uiPrefs.zoomFactor === "number"
      ? clampZoom(uiPrefs.zoomFactor)
      : computeDefaultZoomForDisplay();
  const initialUiZoom =
    typeof uiPrefs.uiZoomFactor === "number"
      ? clampZoom(uiPrefs.uiZoomFactor)
      : initialZoom;
  zoomFactor = initialZoom;
  uiZoomFactor = initialUiZoom;
  appState.zoomFactor = zoomFactor;
  appState.uiZoomFactor = uiZoomFactor;

  const initialBounds = computeInitialWindowBounds(uiPrefs.windowBounds);
  const windowOptions = {
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: "BetterEAMS · TechPie 持久凭据版",
    icon: APP_ICON_PATH,
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: path.join(__dirname, "preload-ui.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
  if (Number.isFinite(initialBounds.x) && Number.isFinite(initialBounds.y)) {
    windowOptions.x = initialBounds.x;
    windowOptions.y = initialBounds.y;
  }

  mainWindow = new BrowserWindow(windowOptions);
  if (initialBounds.maximized) {
    mainWindow.maximize();
  }

  eamsView = new WebContentsView({
    webPreferences: {
      partition: EAMS_PARTITION,
      preload: path.join(__dirname, "preload-eams.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.contentView.addChildView(eamsView);
  eamsView.setVisible(false);
  layoutViews();

  bindZoomShortcuts(mainWindow.webContents);
  bindZoomShortcuts(eamsView.webContents);

  mainWindow.on("resize", () => {
    layoutViews();
    scheduleSaveWindowBounds();
  });
  mainWindow.on("move", scheduleSaveWindowBounds);
  mainWindow.on("maximize", () => {
    layoutViews();
    scheduleSaveWindowBounds();
  });
  mainWindow.on("unmaximize", () => {
    layoutViews();
    scheduleSaveWindowBounds();
  });
  mainWindow.on("closed", () => {
    clearTimeout(throttleRetryTimer);
    clearTimeout(windowBoundsTimer);
    if (aiService) {
      aiService.abortAll();
    }
    mainWindow = null;
    eamsView = null;
    aiService = null;
  });

  const wc = eamsView.webContents;
  const reapplyPageZoom = () => {
    if (!wc.isDestroyed()) wc.setZoomFactor(zoomFactor);
  };
  wc.on("did-start-loading", () => broadcastState({ isLoading: true }));
  wc.on("did-stop-loading", () => broadcastState({ isLoading: false }));
  wc.on("dom-ready", reapplyPageZoom);
  wc.on("did-navigate", () => {
    reapplyPageZoom();
    updateNavState();
  });
  wc.on("did-navigate-in-page", updateNavState);
  wc.on("page-title-updated", updateNavState);
  wc.on("did-finish-load", () => {
    reapplyPageZoom();
    inspectLoadedPage();
  });

  wc.on("will-navigate", (event, url) => {
    if (!isAllowedInAppUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  wc.setWindowOpenHandler(({ url }) => {
    if (isAllowedInAppUrl(url)) {
      return { action: "allow", overrideBrowserWindowOptions: wirePopupWindowOptions() };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  wc.on("did-create-window", (childWindow) => {
    const childWc = childWindow.webContents;
    const syncChildZoom = () => {
      if (!childWc.isDestroyed()) childWc.setZoomFactor(zoomFactor);
    };
    childWc.on("dom-ready", syncChildZoom);
    childWc.on("did-finish-load", syncChildZoom);
    bindZoomShortcuts(childWc);
  });

  appState.lastEamsUrl = startUrl;
  appState.currentUrl = startUrl;

  mainWindow.loadFile(path.join(__dirname, "ui", "toolbar.html")).then(() => {
    applyZoomFactors({ page: zoomFactor, ui: uiZoomFactor, persist: false, notify: false });
    ensureTechPieSession({ forceRefresh: false, targetUrl: startUrl });
  });
}

function courseCatalogPath(semester) {
  const safe = String(semester || DEFAULT_COURSE_SEMESTER).replace(/[^0-9-]/g, "");
  return path.join(COURSE_CATALOG_DIR, `catalog_${safe || DEFAULT_COURSE_SEMESTER}.json`);
}

function readCourseCatalog(semester) {
  try {
    const file = courseCatalogPath(semester);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && Array.isArray(parsed.lessons) ? parsed : null;
  } catch {
    return null;
  }
}

function readHistoryCache() {
  try {
    if (!fs.existsSync(COURSE_HISTORY_CACHE)) return {};
    const parsed = JSON.parse(fs.readFileSync(COURSE_HISTORY_CACHE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function buildSemesterList(history) {
  const out = [];
  for (const key of Object.keys(history || {})) {
    const m = /^(\d{4}-\d{4})-([1-3])$/.exec(key);
    if (!m) continue;
    out.push({
      semester: key,
      label: `${m[1]} ${SEASON_LABEL[m[2]] || m[2]}`,
      lessonCount: (history[key] || []).length,
      built: fs.existsSync(courseCatalogPath(key)),
    });
  }
  out.sort((a, b) => (a.semester < b.semester ? 1 : a.semester > b.semester ? -1 : 0));
  return out;
}

// 学期列表来自 all_history.json；冷启动（还没有该缓存）时调用 Python 脚本联网扫描一次。
async function listCourseSemesters() {
  let history = readHistoryCache();
  if (!Object.keys(history).length) {
    const scanned = await new Promise((resolve) => {
      execFile(
        resolvePythonBinary(),
        ["-I", COURSE_CATALOG_SCRIPT, "--list"],
        { timeout: 600000, maxBuffer: 8 * 1024 * 1024, cwd: PROJECT_ROOT },
        (err, stdout, stderr) => {
          if (err) {
            console.warn("[BetterEAMS Desktop] semester scan failed:", `${stderr || ""}`.trim().slice(-400) || err.message);
            resolve([]);
            return;
          }
          try {
            resolve(JSON.parse(stdout || "[]"));
          } catch {
            resolve([]);
          }
        }
      );
    });
    history = readHistoryCache();
    if (!Object.keys(history).length && Array.isArray(scanned) && scanned.length) {
      // 兜底：脚本输出了列表但缓存文件没读到（理论上不会发生）
      const map = {};
      for (const item of scanned) map[item.semester] = new Array(item.lessonCount || 0).fill(null);
      return buildSemesterList(map);
    }
  }
  return buildSemesterList(history);
}

function runCourseCatalogScript({ semester, refresh = false }) {
  const pythonBin = resolvePythonBinary();
  const args = ["-I", COURSE_CATALOG_SCRIPT, "--semester", semester, "--out", COURSE_CATALOG_DIR];
  if (refresh) args.push("--refresh");
  return new Promise((resolve) => {
    execFile(
      pythonBin,
      args,
      { timeout: 600000, maxBuffer: 8 * 1024 * 1024, cwd: PROJECT_ROOT },
      (err, stdout, stderr) => {
        const text = `${stdout || ""}\n${stderr || ""}`.trim();
        if (err) {
          resolve({ ok: false, error: text.slice(-600) || err.message });
          return;
        }
        const catalog = readCourseCatalog(semester);
        const sched = catalog ? catalog.lessons.reduce((n, l) => n + (l.schedules || []).length, 0) : 0;
        resolve({
          ok: true,
          summary: catalog ? `${catalog.lessonCount} 个教学班 / ${sched} 条排课` : "已刷新",
        });
      }
    );
  });
}

async function ensureCourseCatalog(semester) {
  const catalog = readCourseCatalog(semester);
  if (catalog) return { ok: true, catalog };
  const built = await runCourseCatalogScript({ semester, refresh: false });
  if (!built.ok) return { ok: false, error: built.error || "构建课程目录失败" };
  const fresh = readCourseCatalog(semester);
  if (!fresh) return { ok: false, error: "课程目录构建后仍无法读取" };
  return { ok: true, catalog: fresh };
}

function setCoursePanel(open) {
  const next = Boolean(open);
  appState.coursePanelOpen = next;
  if (next && sidebarState.open) {
    // 课程面板互斥：打开课程查询时收起 AI 侧栏，避免重叠
    sidebarState = { ...sidebarState, open: false };
    if (aiService) {
      const saved = aiService.saveConfig({ sidebar: { ...sidebarState, open: false } });
      sidebarState = { open: Boolean(saved.sidebar.open), width: Number(saved.sidebar.width) || sidebarState.width };
    }
    broadcastState({ aiSidebarOpen: sidebarState.open, aiSidebarWidth: sidebarState.width });
  }
  if (eamsView && !eamsView.webContents.isDestroyed()) {
    eamsView.setVisible(!next && appState.authStatus === "ready");
  }
  broadcastState({ coursePanelOpen: next });
  return next;
}

ipcMain.on("gm:request", (event, reqId, opts) => {
  const maxRedirects = 3;
  const doGet = (url, redirects = 0) => {
    let done = false;
    const finish = (payload) => {
      if (done) return;
      done = true;
      if (!event.sender.isDestroyed()) event.sender.send("gm:response", reqId, payload);
    };
    let req;
    try {
      req = https.get(
        url,
        { timeout: opts.timeout || 15000, headers: { "User-Agent": "BetterEAMS-Desktop/1.0", ...(opts.headers || {}) } },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < maxRedirects) {
            res.resume();
            const next = new URL(res.headers.location, url).toString();
            doGet(next, redirects + 1);
            return;
          }
          const chunks = [];
          res.on("data", (d) => chunks.push(d));
          res.on("end", () => finish({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
        }
      );
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (err) => finish({ error: err.message || "request failed" }));
    } catch (err) {
      finish({ error: err.message || "request failed" });
    }
  };
  if (!opts || !/^https?:\/\//i.test(opts.url || "")) {
    if (!event.sender.isDestroyed()) event.sender.send("gm:response", reqId, { error: "invalid url" });
    return;
  }
  doGet(opts.url);
});

ipcMain.on("bettereams:get-script", (event) => {
  try {
    const script = cachedScript || readCachedScriptFile();
    if (!script) {
      event.returnValue = null;
      return;
    }
    cachedScript = script;
    appState.betterEamsVersion = script.version;
    event.returnValue = { version: script.version, code: script.code };
  } catch (err) {
    console.error("[BetterEAMS Desktop] Failed to load userscript:", err);
    event.returnValue = null;
  }
});

ipcMain.handle("app:get-state", () => ({ ...appState }));

ipcMain.handle("nav:go", async (_event, rawTarget) => {
  const url = normalizeTargetUrl(rawTarget);
  if (!isAllowedInAppUrl(url)) {
    shell.openExternal(url);
    return false;
  }
  appState.lastEamsUrl = url;
  if (appState.authStatus !== "ready") {
    return ensureTechPieSession({ forceRefresh: false, targetUrl: url });
  }
  if (eamsView && !eamsView.webContents.isDestroyed()) {
    eamsView.setVisible(true);
    await eamsView.webContents.loadURL(url);
  }
  return true;
});

ipcMain.handle("nav:back", () => {
  const history = eamsView?.webContents?.navigationHistory;
  if (history?.canGoBack()) history.goBack();
});

ipcMain.handle("nav:forward", () => {
  const history = eamsView?.webContents?.navigationHistory;
  if (history?.canGoForward()) history.goForward();
});

ipcMain.handle("nav:reload", () => {
  if (eamsView && !eamsView.webContents.isDestroyed()) {
    eamsView.webContents.reload();
  }
});

ipcMain.handle("auth:refresh", async () => {
  // 用户主动点击刷新时解除自动重试上限与熔断状态
  consecutiveAutoReauths = 0;
  consecutiveThrottleRetries = 0;
  freezeTripped = false;
  appendAuthAudit("bettereams_manual_refresh", "eams", "user_clicked_refresh");
  const ok = await ensureTechPieSession({
    forceRefresh: true,
    targetUrl: appState.lastEamsUrl || DEFAULT_EAMS_URL,
  });
  if (ok) setToast("已通过 TechPie 刷新 EAMS 持久凭据");
  return ok;
});

ipcMain.handle("bettereams:update", async () => {
  try {
    const result = await updateBetterEamsFromUpstream();
    if (result.updated) {
      setToast(`BetterEAMS 已更新至 v${result.version}，正在刷新页面...`);
      if (eamsView && !eamsView.webContents.isDestroyed()) {
        eamsView.webContents.reload();
      }
    } else {
      setToast(`BetterEAMS 已是最新版本 v${result.version}`);
    }
    return { ok: true, ...result };
  } catch (err) {
    setToast(`BetterEAMS 检查更新失败: ${err.message}`);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("view:devtools", () => {
  const wc = eamsView?.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (wc.isDevToolsOpened()) wc.closeDevTools();
  else wc.openDevTools({ mode: "detach" });
});

ipcMain.handle("view:zoom-set", (_event, factor) => {
  return applyZoomFactors({ page: factor, ui: factor, persist: true, notify: true });
});

ipcMain.handle("view:zoom-step", (_event, delta) => {
  const step = Number(delta);
  if (!Number.isFinite(step) || step === 0) return { zoomFactor, uiZoomFactor };
  const next = zoomFactor + step;
  return applyZoomFactors({ page: next, ui: next, persist: true, notify: true });
});

ipcMain.handle("view:zoom-reset", () => {
  return applyZoomFactors({ page: 1.0, ui: 1.0, persist: true, notify: true });
});

ipcMain.on("view:zoom-wheel", (_event, direction) => {
  const dir = Number(direction);
  if (!dir) return;
  const next = zoomFactor + (dir > 0 ? ZOOM_STEP : -ZOOM_STEP);
  applyZoomFactors({ page: next, ui: next, persist: true, notify: true });
});

function sendSidebarState() {
  appState.aiSidebarOpen = sidebarState.open;
  appState.aiSidebarWidth = sidebarState.width;
  broadcastState({
    aiSidebarOpen: sidebarState.open,
    aiSidebarWidth: sidebarState.width,
  });
}

ipcMain.handle("ai:get-config", () => {
  if (!aiService) return null;
  return aiService.getConfig();
});

ipcMain.handle("ai:save-config", (_event, patch) => {
  if (!aiService) return null;
  const saved = aiService.saveConfig(patch || {});
  if (patch && patch.sidebar) {
    sidebarState = {
      open: Boolean(saved.sidebar.open),
      width: Number(saved.sidebar.width) || sidebarState.width,
    };
    if (sidebarState.open && appState.coursePanelOpen) setCoursePanel(false);
    sendSidebarState();
    layoutViews();
  }
  return saved;
});

ipcMain.handle("ai:reset-config", () => {
  if (!aiService) return null;
  const saved = aiService.resetConfig();
  sidebarState = { open: Boolean(saved.sidebar.open), width: Number(saved.sidebar.width) || 420 };
  sendSidebarState();
  layoutViews();
  return saved;
});

ipcMain.handle("ai:list-models", async (_event, override) => {
  if (!aiService) return { ok: false, error: "AI 服务未初始化" };
  try {
    return await aiService.listModels(override || {});
  } catch (err) {
    return { ok: false, error: err.message || "获取模型失败" };
  }
});

ipcMain.handle("ai:context-preview", async () => {
  if (!aiService) return { text: "", status: {} };
  return aiService.getContextPreview();
});

ipcMain.handle("ai:run-tool", async (_event, payload) => {
  if (!aiService) return { ok: false, error: "AI 服务未初始化" };
  return aiService.runTool(payload?.name, payload?.args || {});
});

ipcMain.handle("open:external", async (_event, url) => {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    await shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
});

ipcMain.on("ai:chat", async (event, payload) => {
  if (!aiService) {
    event.sender.send("ai:event", { type: "error", error: "AI 服务未初始化", requestId: payload?.requestId });
    return;
  }
  const sender = event.sender;
  const requestId = payload?.requestId;
  const result = await aiService.chat(payload, (aiEvent) => {
    if (!sender.isDestroyed()) sender.send("ai:event", aiEvent);
  });
  if (!sender.isDestroyed()) {
    sender.send("ai:result", { requestId, ...result });
  }
});

ipcMain.handle("ai:abort", (_event, requestId) => {
  if (!aiService) return false;
  return aiService.abort(requestId);
});

ipcMain.handle("view:set-eams-visible", (_event, visible) => {
  if (!eamsView || eamsView.webContents.isDestroyed()) return false;
  const show = Boolean(visible) && appState.authStatus === "ready" && !appState.coursePanelOpen;
  eamsView.setVisible(show);
  return show;
});

ipcMain.handle("ai:sidebar-toggle", (_event, open) => {
  if (!aiService) return null;
  const nextOpen = open === undefined ? !sidebarState.open : Boolean(open);
  if (nextOpen && appState.coursePanelOpen) setCoursePanel(false);
  const saved = aiService.saveConfig({
    sidebar: {
      ...sidebarState,
      open: nextOpen,
    },
  });
  sidebarState = { open: Boolean(saved.sidebar.open), width: Number(saved.sidebar.width) || 420 };
  sendSidebarState();
  layoutViews();
  return { open: sidebarState.open, width: sidebarState.width };
});

ipcMain.handle("ai:sidebar-width", (_event, width) => {
  if (!aiService) return null;
  const nextWidth = Math.min(960, Math.max(260, Number(width) || sidebarState.width));
  sidebarState = { ...sidebarState, width: nextWidth };
  const saved = aiService.saveConfig({ sidebar: sidebarState });
  sidebarState = { open: Boolean(saved.sidebar.open), width: Number(saved.sidebar.width) || nextWidth };
  sendSidebarState();
  layoutViews();
  return sidebarState;
});

ipcMain.handle("course:list-semesters", async () => {
  return { ok: true, semesters: await listCourseSemesters(), defaultSemester: DEFAULT_COURSE_SEMESTER };
});

ipcMain.handle("course:get-catalog", async (_event, payload) => {
  const semester = (payload && payload.semester) || DEFAULT_COURSE_SEMESTER;
  return ensureCourseCatalog(semester);
});

ipcMain.handle("course:refresh-catalog", async (_event, payload) => {
  const semester = (payload && payload.semester) || DEFAULT_COURSE_SEMESTER;
  return runCourseCatalogScript({ semester, refresh: true });
});

ipcMain.handle("course:panel-toggle", (_event, open) => {
  return setCoursePanel(open === undefined ? !appState.coursePanelOpen : open);
});

app.whenReady().then(() => {
  if (typeof app.setDesktopName === "function") {
    app.setDesktopName("bettereams-desktop.desktop");
  }
  const startUrl = parseCliUrl();
  createWindow(startUrl);
});

app.on("window-all-closed", () => {
  app.quit();
});
