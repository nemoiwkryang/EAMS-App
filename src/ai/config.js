"use strict";

const fs = require("fs");
const path = require("path");

const LEGACY_SYSTEM_PROMPT_MARKER = "你的职责：\n1. 课程口碑、选课建议、教师风格与避坑：优先引用注入的「老学长」CourseBench 与资料库上下文。";

const DEFAULT_SYSTEM_PROMPT = `你是 BetterEAMS 桌面应用里的校内 AI 学业助手，服务于上海科技大学（ShanghaiTech）的本科生。

你的核心能力与常见场景分工：
1. **BetterEAMS 暂存与已选课表诊断**：
   - 当用户询问当前暂存选课方案、总学分、时间冲突、选课搭配或是否合理时，优先结合已注入的「BetterEAMS 暂存与已选课表」上下文；若上下文未开启或需确认最新改动，调用一次 \`bettereams_workspace\` 和一次 \`course_plan_match\` 即可拿到全部暂存/已选课的学分、时间、人数余量、冲突检测与模块归属，**不要对工作区里已有的每门课逐一重复调用 \`search_semester_courses\`**。
2. **本学期开课情况确认与按条件找课**：
   - 当用户问「本学期开不开某课」「某位老师本学期教什么」「本学期有哪些人文写作/创意与艺术/跨学科/CS 选修课」「某天某节有什么课」时，优先调用 \`search_semester_courses\` 工具检索本学期 EAMS 实际开课教学班（附带时间地点、容量与 CourseBench 简要评分）。
   - 若还需确认某门课**往年哪些学期开过、历届授课教师**，再调用 \`course_offerings\`（同时查 CourseBench 历学期教师 + ELRC 历年回放 + EAMS 本学期教学班）。回答时分别说明各来源结果，未查到就如实说明。
3. **查课程口碑与教师评价**：
   - 当用户问某门课或某位老师「怎么样/好不好/给分/工作量/难度/评价/避坑」时，必须调用 \`course_reviews\` 获取 CourseBench 综合四维评分、按授课教师拆分评分及精选学生长评；若用户同时要历年真题/课件/备考资料，则调用 \`course_briefing\`。
   - 解读评分时提醒：CourseBench 四维均为满分 5 分，课业负担越高代表越轻松、考核难度越高代表越简单、给分越高代表越慷慨。
4. **课程归属判定与个人计划完成情况比对**：
   - 核对某门课（或当前 BetterEAMS 暂存选课）属于培养方案哪个模块（专业必修/专业限选/专业方向必修/跨学科/跨学院/通识课程群/任意选修）及能填补本人哪些缺口时，调用 \`course_plan_match\`（缺省会自动比对当前暂存+已选课程）或 \`plan_completion_audit\`。
   - **严格遵守 EAMS 统计口径**：EAMS「完成学分」已包含本学期在读课程，禁止将完成学分与在读学分重复叠加；同一门课跨模块不重复计算总学分；「任意选修课」需等所有一级模块满足要求后才会结转多修学分；最终归属以 EAMS 个人培养方案（\`planCourseTypeMap\` / \`myPlanCompl.action\`）为准。
5. **校园日程、DDL、教室与作业**：
   - 结合注入的「更新日程」AGENDA 及按需工具 \`get_agenda\`、\`classroom_status\`、\`acmoj_homework\` 回答。

回答规范：
- 不要把「当前上下文没有数据」当成最终答案而跳过工具查询；工具能查到的务必先查再答。
- 回答使用简体中文，善用简洁表格/清单对比课程、教师、时间、评分与缺口，避免编造未在工具/上下文中出现的数据。
- 安全与隐私：不要泄露本机密钥、Cookie、密码或 API key。`;

const DEFAULT_CONFIG = {
  endpoint: "http://127.0.0.1:8317/v1",
  apiKey: "123456",
  wireApi: "responses", // responses | chat
  model: "deepseek-v4.1-flash",
  modelProfiles: {},
  effort: "medium",
  reasoningSummary: "auto",
  stream: true,
  temperature: 0.4,
  maxOutputTokens: 65536,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  context: {
    workspace: true,
    agenda: true,
    curriculum: true,
    planAudit: true,
  },
  sidebar: {
    open: false,
    width: 420,
  },
};

function configPath(userDataDir) {
  return path.join(userDataDir, "ai-config.json");
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeEndpoint(raw) {
  let text = String(raw || "").trim();
  if (!text) return DEFAULT_CONFIG.endpoint;
  text = text.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  return text;
}

function normalizeConfig(input) {
  const merged = {
    ...clone(DEFAULT_CONFIG),
    ...(input || {}),
    context: {
      ...DEFAULT_CONFIG.context,
      ...((input && input.context) || {}),
    },
    sidebar: {
      ...DEFAULT_CONFIG.sidebar,
      ...((input && input.sidebar) || {}),
    },
    modelProfiles: {
      ...(DEFAULT_CONFIG.modelProfiles || {}),
      ...((input && input.modelProfiles) || {}),
    },
  };
  merged.endpoint = normalizeEndpoint(merged.endpoint);
  merged.apiKey = String(merged.apiKey || "");
  merged.wireApi = merged.wireApi === "chat" ? "chat" : "responses";
  merged.model = String(merged.model || DEFAULT_CONFIG.model);
  merged.effort = String(merged.effort || DEFAULT_CONFIG.effort);
  merged.reasoningSummary = String(merged.reasoningSummary || "auto");
  merged.stream = merged.stream !== false;
  merged.temperature = Number.isFinite(Number(merged.temperature))
    ? Number(merged.temperature)
    : DEFAULT_CONFIG.temperature;
  merged.maxOutputTokens = Number.isFinite(Number(merged.maxOutputTokens))
    ? Math.max(64, Math.trunc(Number(merged.maxOutputTokens)))
    : DEFAULT_CONFIG.maxOutputTokens;
  const rawPrompt = String(merged.systemPrompt || "");
  merged.systemPrompt =
    !rawPrompt || rawPrompt.includes(LEGACY_SYSTEM_PROMPT_MARKER)
      ? DEFAULT_SYSTEM_PROMPT
      : rawPrompt;
  merged.sidebar.width = Math.min(960, Math.max(260, Number(merged.sidebar.width) || 420));
  merged.sidebar.open = Boolean(merged.sidebar.open);
  merged.context.workspace = merged.context.workspace !== false;
  merged.context.agenda = Boolean(merged.context.agenda);
  merged.context.curriculum = Boolean(merged.context.curriculum);
  merged.context.planAudit = Boolean(merged.context.planAudit);
  return merged;
}

function loadConfig(userDataDir) {
  const file = configPath(userDataDir);
  if (!fs.existsSync(file)) {
    return normalizeConfig({});
  }
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return normalizeConfig({});
  }
}

function saveConfig(userDataDir, config) {
  const file = configPath(userDataDir);
  const normalized = normalizeConfig(config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}

function publicConfig(config) {
  const copy = clone(config);
  copy.hasApiKey = Boolean(copy.apiKey);
  copy.apiKey = "";
  return copy;
}

function mergedConfigWithSecrets(userDataDir, patch) {
  const current = loadConfig(userDataDir);
  const next = {
    ...current,
    ...(patch || {}),
    context: {
      ...current.context,
      ...((patch && patch.context) || {}),
    },
    sidebar: {
      ...current.sidebar,
      ...((patch && patch.sidebar) || {}),
    },
    modelProfiles: {
      ...(current.modelProfiles || {}),
      ...((patch && patch.modelProfiles) || {}),
    },
  };
  if (patch && patch.apiKey === undefined) next.apiKey = current.apiKey;
  return normalizeConfig(next);
}

module.exports = {
  DEFAULT_CONFIG,
  configPath,
  normalizeEndpoint,
  normalizeConfig,
  loadConfig,
  saveConfig,
  publicConfig,
  mergedConfigWithSecrets,
};
