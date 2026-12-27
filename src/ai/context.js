"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const CONTEXT_BRIDGE = path.join(__dirname, "..", "python", "ai_context.py");
const CURRICULUM_PATH = path.join(__dirname, "sist_cs_2025_curriculum.txt");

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

function runBridge(subcommand, extraArgs = [], timeout = 45000) {
  return new Promise((resolve) => {
    const args = ["-I", CONTEXT_BRIDGE, subcommand, ...extraArgs];
    execFile(
      resolvePythonBinary(),
      args,
      { timeout, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const raw = String(stdout || "").trim();
        if (raw) {
          try {
            resolve(JSON.parse(raw));
            return;
          } catch {
            // fall through
          }
        }
        resolve({
          ok: false,
          error: String(stderr || (err && err.message) || "上下文脚本执行失败").trim(),
        });
      }
    );
  });
}

function formatAgendaText(agendaData) {
  const lines = [];
  const agenda = Array.isArray(agendaData.agenda) ? agendaData.agenda : [];
  if (agenda.length) {
    lines.push("【更新日程 · AGENDA（按日期）】");
    for (const row of agenda) {
      if (!Array.isArray(row)) continue;
      const [date, time, title, sub, where, color] = row;
      lines.push(
        `- ${date || ""} ${time || ""} | ${title || ""} | ${sub || ""} | ${where || ""}${color ? ` [${color}]` : ""}`
      );
    }
  }
  const platforms = Array.isArray(agendaData.platforms) ? agendaData.platforms : [];
  if (platforms.length) {
    lines.push("", "【平台与提交去处】");
    for (const row of platforms) {
      if (Array.isArray(row)) lines.push(`- ${row.filter(Boolean).join(" | ")}`);
      else if (row) lines.push(`- ${row}`);
    }
  }
  if (typeof agendaData.note === "string" && agendaData.note.trim()) {
    lines.push("", "【本周提醒 NOTE】", agendaData.note.trim());
  }
  const events = agendaData.events && typeof agendaData.events === "object" ? agendaData.events : {};
  const eventKeys = Object.keys(events);
  if (eventKeys.length) {
    lines.push("", "【日历事件 EVENTS】");
    for (const key of eventKeys.slice(0, 40)) {
      const pills = Array.isArray(events[key]) ? events[key] : [];
      const text = pills
        .map((p) => (Array.isArray(p) ? `${p[0] || ""} ${p[1] || ""}`.trim() : String(p || "")))
        .filter(Boolean)
        .join("；");
      lines.push(`- ${key}: ${text}`);
    }
  }
  for (const [label, key] of [
    ["讲座", "lects"],
    ["宣讲会", "talks"],
    ["招聘会", "fairs"],
  ]) {
    const list = Array.isArray(agendaData[key]) ? agendaData[key] : [];
    if (!list.length) continue;
    lines.push("", `【${label}】`);
    for (const row of list.slice(0, 20)) {
      if (Array.isArray(row)) lines.push(`- ${row.filter(Boolean).join(" | ")}`);
      else if (row) lines.push(`- ${row}`);
    }
  }
  return lines.join("\n");
}

function formatWorkspaceText(ws) {
  if (!ws || !ws.ok) return "";
  const lines = [];
  const sourceNote = ws.source === "live"
    ? "实时读取自当前 BetterEAMS 选课页"
    : `读取自最近一次缓存快照（${ws.capturedAt || "未知时间"}）`;
  lines.push(`【BetterEAMS 当前选课工作区（${sourceNote}）】`);
  if (ws.semester) lines.push(`- 学期/轮次：${ws.semester}`);
  if (ws.creditInfo) lines.push(`- 学分提示：${ws.creditInfo}`);
  lines.push(
    `- 汇总：已选/预选提交 ${ws.appliedCount || 0} 门（${ws.appliedCredits || 0} 学分）| 本地暂存 ${ws.stagedCount || 0} 门（${ws.stagedCredits || 0} 学分）| 合计 ${ws.totalCredits || 0} 学分（已选与预选提交均为 EAMS 确认名单，预选阶段课程需等正选/抽签结果）`
  );

  const fmtLesson = (item) => {
    // EAMS 预选轮次里 electedIds=true 且 preElectIds 有值 = 已提交预选，
    // 与“正式已选”同属已确认名单，只是阶段不同；统一标注避免口径打架。
    const status = item.elected && item.preElect
      ? "已选（预选阶段）"
      : (item.elected ? "已选" : "本地暂存");
    const cat = item.category && item.category !== "未分类" ? item.category : (item.sourceCourseTypeName || "未分类");
    const planTag = Array.isArray(item.planMatches) && item.planMatches.length
      ? ` | 缺口命中:${item.planMatches.join("、")}`
      : "";
    const cap = item.capacity ? ` | 人数:${item.capacity}` : "";
    const sched = item.scheduleText || "未排课";
    return `- [${status}] ${item.no || item.code} ${item.name}（${item.credits ?? "?"}学分）| 教师:${item.teachers || "未知"} | 个人归属:${cat} | 院系:${item.dept || ""}${cap} | 时间:${sched}${planTag}`;
  };

  const staged = Array.isArray(ws.stagedLessons) ? ws.stagedLessons : [];
  const applied = Array.isArray(ws.appliedLessons) ? ws.appliedLessons : [];
  const favorites = Array.isArray(ws.favoriteLessons) ? ws.favoriteLessons : [];
  const conflicts = Array.isArray(ws.conflicts) ? ws.conflicts : [];

  lines.push("");
  if (staged.length) {
    lines.push(`【本地暂存课程（${staged.length} 门）】`);
    for (const item of staged) lines.push(fmtLesson(item));
  } else {
    lines.push("【本地暂存课程】当前工作区暂无本地暂存课程。");
  }

  lines.push("");
  if (applied.length) {
    lines.push(`【已选/预选提交课程（${applied.length} 门）】`);
    for (const item of applied) lines.push(fmtLesson(item));
  } else {
    lines.push("【正式已选课程】当前轮次暂无已选课程。");
  }

  if (conflicts.length) {
    lines.push("");
    lines.push(`【时间冲突检测（${conflicts.length} 处）】`);
    for (const c of conflicts) {
      lines.push(`- 冲突：${c.a} ↔ ${c.b}（${c.detail}）`);
    }
  } else if (staged.length || applied.length) {
    lines.push("");
    lines.push("【时间冲突检测】当前已选+暂存课程之间未检测到时间冲突。");
  }

  if (favorites.length) {
    lines.push("");
    lines.push(`【收藏备选课程（${favorites.length} 门）】`);
    for (const item of favorites.slice(0, 15)) {
      const cat = item.category && item.category !== "未分类" ? item.category : (item.sourceCourseTypeName || "未分类");
      lines.push(
        `- ${item.no || item.code} ${item.name}（${item.credits ?? "?"}学分）| 教师:${item.teachers || "未知"} | 归属:${cat} | 时间:${item.scheduleText || "未排课"}`
      );
    }
  }

  return lines.join("\n");
}

async function buildContext(config = {}, runtime = {}) {
  const ctx = {
    agenda: true,
    curriculum: true,
    planAudit: true,
    workspace: true,
    ...(config || {}),
  };
  const sections = [];
  const status = {
    agenda: { ok: false, error: "", skipped: !ctx.agenda },
    curriculum: { ok: false, error: "", skipped: !ctx.curriculum },
    planAudit: { ok: false, error: "", skipped: !ctx.planAudit },
    workspace: { ok: false, error: "", skipped: !ctx.workspace },
  };

  if (ctx.workspace) {
    try {
      const ws = typeof runtime.getWorkspace === "function" ? await runtime.getWorkspace() : null;
      if (ws && ws.ok) {
        const text = formatWorkspaceText(ws);
        if (text.trim()) {
          sections.push(`# 校内上下文 · BetterEAMS 暂存与已选课表\n${text}`);
          status.workspace = {
            ok: true,
            error: "",
            skipped: false,
            stagedCount: ws.stagedCount || 0,
            appliedCount: ws.appliedCount || 0,
          };
        } else {
          status.workspace = { ok: false, error: "工作区数据为空", skipped: false };
        }
      } else {
        status.workspace = {
          ok: false,
          error: ws?.error || "请先进入 EAMS 选课页加载 BetterEAMS 工作区",
          skipped: false,
        };
      }
    } catch (err) {
      status.workspace = { ok: false, error: err.message || "读取工作区失败", skipped: false };
    }
  }

  if (ctx.agenda) {
    const result = await runBridge("agenda");
    if (result && result.ok) {
      const text = formatAgendaText(result);
      if (text.trim()) {
        sections.push(`# 校内上下文 · 更新日程（shanghaitech-updates）\n${text}`);
        status.agenda = { ok: true, error: "", skipped: false };
      } else {
        status.agenda = { ok: false, error: "日程数据为空", skipped: false };
      }
    } else {
      status.agenda = { ok: false, error: result?.error || "读取日程失败", skipped: false };
    }
  }

  if (ctx.curriculum) {
    try {
      if (fs.existsSync(CURRICULUM_PATH)) {
        const text = fs.readFileSync(CURRICULUM_PATH, "utf8").trim();
        if (text) {
          sections.push(`# 校内上下文 · 2025级计算机科学与技术培养方案（SIST）\n${text}`);
          status.curriculum = { ok: true, error: "", skipped: false };
        } else {
          status.curriculum = { ok: false, error: "培养方案文件为空", skipped: false };
        }
      } else {
        status.curriculum = { ok: false, error: "未找到内嵌培养方案文件", skipped: false };
      }
    } catch (err) {
      status.curriculum = { ok: false, error: err.message || "读取培养方案失败", skipped: false };
    }
  }

  if (ctx.planAudit) {
    const result = await runBridge("audit", [], 45000);
    if (result && result.ok && result.text) {
      sections.push(`# 校内上下文 · EAMS 个人计划完成情况\n${String(result.text).trim()}`);
      status.planAudit = { ok: true, error: "", skipped: false };
    } else {
      status.planAudit = { ok: false, error: result?.error || "读取计划完成情况失败", skipped: false };
    }
  }

  return {
    text: sections.join("\n\n---\n\n"),
    status,
  };
}

async function queryCourse(query) {
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "缺少课程名或课程号" };
  const result = await runBridge("course", [q], 45000);
  return {
    ok: Boolean(result && result.ok),
    query: q,
    text: String(result?.text || "").trim(),
    error: String(result?.error || ""),
  };
}

async function queryClassroom(room) {
  const q = String(room || "").trim();
  if (!q) return { ok: false, error: "缺少教室名" };
  return runBridge("classroom", [q], 45000);
}

async function queryAcmoj() {
  return runBridge("acmoj", [], 60000);
}

async function queryPlanAudit() {
  return runBridge("audit", [], 45000);
}

async function queryOfferings(query) {
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "缺少课程代码或课程名" };
  const result = await runBridge("offerings", [q], 90000);
  if (!result || result.ok === false) return result || { ok: false, error: "查询开课情况失败" };
  const parts = [];
  if (result.coursebench && result.coursebench.ok) {
    const sems = Array.isArray(result.coursebench.semesters) ? result.coursebench.semesters : [];
    if (sems.length) {
      parts.push("【CourseBench 历学期授课教师】");
      for (const s of sems) {
        const teachers = (s.teachers || [])
          .map((t) => `${t.name}(${t.count})`)
          .join(", ");
        parts.push(`- ${s.semester}: ${teachers} (${s.comments} 条评语)`);
      }
    }
  }
  const elrc = result.elrc || {};
  if (elrc.courses && elrc.courses.length) {
    parts.push("", "【ELRC 回放课程（历年开课）】");
    for (const c of elrc.courses) {
      parts.push(
        `- ${c.schoolYear} ${c.semester}: ${c.courseNumber} ${c.courseName} | 教师: ${(c.teachers || []).join(", ") || "未知"} | 教室: ${c.classroomNumber || "未知"}`
      );
    }
  } else {
    parts.push(
      "",
      `【ELRC 回放课程】未检索到匹配课程${elrc.error ? `（${elrc.error.slice(0, 160)}）` : ""}。`
    );
  }
  const eams = result.eams || {};
  if (eams.lessons && eams.lessons.length) {
    parts.push("", `【EAMS ${eams.semester || "当前选课轮次"} 实际开课教学班】`);
    for (const l of eams.lessons) {
      const arrange = (l.arrange || [])
        .map(
          (a) =>
            `${a.weekDay} 第${a.startUnit}-${a.endUnit}节 ${a.startTime}-${a.endTime} ${a.rooms || ""} (${a.week})`
        )
        .join("；");
      parts.push(
        `- ${l.no} ${l.name} | 教师: ${l.teachers || "未知"} | 学分: ${l.credits} | 类别: ${l.courseTypeName || ""} | 院系: ${l.teachDepartName || ""} | 容量: ${l.bstdLimit || "?"} | 时间地点: ${arrange || "未排课"} | 选课说明: ${l.teachClassName || ""}${l.preRequirement ? ` | 先修/备注: ${l.preRequirement}` : ""}${l.remark ? ` | 备注: ${l.remark}` : ""}`
      );
    }
  } else {
    parts.push(
      "",
      `【EAMS 当前选课轮次】未检索到匹配教学班${eams.error ? `（${eams.error.slice(0, 160)}）` : ""}。`
    );
  }
  return {
    ok: true,
    query: result.query,
    text: parts.join("\n").trim(),
    data: result,
  };
}

async function queryReviews(params) {
  const payload = typeof params === "string" ? { query: params } : (params || {});
  if (!String(payload.query || "").trim()) return { ok: false, error: "缺少课程代码或课程名" };
  return runBridge("reviews", [JSON.stringify(payload)], 30000);
}

async function querySemesterCourses(params) {
  const payload = typeof params === "string" ? { query: params } : (params || {});
  return runBridge("semester", [JSON.stringify(payload)], 60000);
}

async function queryPlanMatch(params) {
  const payload = typeof params === "string" ? { courses: [params] } : (params || {});
  return runBridge("plan_match", [JSON.stringify(payload)], 60000);
}

module.exports = {
  buildContext,
  formatAgendaText,
  formatWorkspaceText,
  queryCourse,
  queryClassroom,
  queryAcmoj,
  queryPlanAudit,
  queryOfferings,
  queryReviews,
  querySemesterCourses,
  queryPlanMatch,
};
