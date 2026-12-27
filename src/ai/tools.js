"use strict";

const context = require("./context");

function toolError(message) {
  return { ok: false, error: String(message || "工具执行失败") };
}

function formatData(data) {
  if (typeof data === "string") return data;
  return JSON.stringify(data, null, 2);
}

const TOOL_DEFS = [
  {
    name: "bettereams_workspace",
    description:
      "读取 BetterEAMS 当前工作区的实时状态：本地暂存课程、正式已选/预选课程、收藏备选课程、学分统计、时间冲突检测，以及每门课在学生个人培养方案中的归属类别（planCourseTypeMap）与缺口命中标记。当用户问「我暂存了哪些课」「帮我看看现在选课方案合不合理/冲不冲突/学分够不够/还差什么」时必须调用。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "search_semester_courses",
    description:
      "快速检索本学期 EAMS 选课轮次（lessonJSONs）中的实际开课教学班，并附带 CourseBench 简要评分。支持按关键词/课号/院系/课程类别/授课教师/上课星期/学分区间/是否有余量筛选。当用户问「本学期开不开某门课」「本学期有哪些人文写作/创意艺术/跨学科/CS选修课」「周五下午有什么课」时优先调用。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "关键字（空格分词，匹配课号/课名/教师/类别/院系/备注），可留空" },
        codePrefix: { type: "string", description: "课程代码前缀，如 CS、EE、GEHA、MATH、PHYS、SI" },
        department: { type: "string", description: "开课院系关键词，如 信息、人文、创管、物质、数学、体育" },
        courseType: { type: "string", description: "EAMS 课程类别关键词，如 人文写作、创意与艺术、文明经典、思政选修、专业限选、跨学科" },
        teacher: { type: "string", description: "授课教师姓名关键词" },
        weekday: { type: "string", description: "上课星期，如 周一、周三、周五" },
        minCredits: { type: "number", description: "最低学分" },
        maxCredits: { type: "number", description: "最高学分" },
        onlyAvailable: { type: "boolean", description: "是否仅看当前有余量的教学班" },
        limit: { type: "integer", description: "返回条数上限（默认 25，最大 60）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "course_reviews",
    description:
      "查询某门课在 CourseBench 的详细口碑评价：包含综合四维评分（教学质量/课业负担/考核难度/给分优劣）、按授课教师拆分的评分与评价数，以及最新/高赞学生具体评语全文。当用户查某门课或某位老师「怎么样/好不好/给分如何/累不累/有什么评价/值不值得选」时必须调用。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "课程代码或课程名，建议优先传纯课程代码如 CS110、CS274A、GEHA1193，也可传课名" },
        teacher: { type: "string", description: "可选，按授课教师姓名筛选评语，如 刘思廷、肖原" },
        limit: { type: "integer", description: "返回的评语条数（默认 10，最大 20）" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "course_plan_match",
    description:
      "查询一门或多门课程（也可留空自动对比当前 BetterEAMS 暂存+已选课程）在 2025 级 CS 培养方案中的模块归属，并与学生本人最新的 EAMS 计划完成情况（已修/在读/各模块学分缺口）逐一比对，确认是否已修、能填补哪项毕业缺口、以及是否会撞模块或转入任意选修课。",
    inputSchema: {
      type: "object",
      properties: {
        courses: {
          type: "array",
          items: { type: "string" },
          description: "课程代码或名称列表（如 [\"CS110\", \"CS181\", \"GEHA1193\"]）；若省略或为空则自动取 BetterEAMS 当前暂存+已选课程列表",
        },
        includeWorkspace: {
          type: "boolean",
          description: "是否自动把 BetterEAMS 当前暂存与已选课程一并纳入比对（当 courses 为空时默认 true）",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "plan_completion_audit",
    description: "精确解析 EAMS 计划完成情况（myPlanCompl.action），返回各层级模块完成学分、要求学分、缺口明细、当前在读与已通过课程列表（禁止重复叠加完成学分与在读学分）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "course_offerings",
    description: "查询某门课的历年开课记录（CourseBench 历学期教师 + ELRC 历年回放开课）以及当前 EAMS 选课轮次的实际教学班、教师、时间地点、容量与备注。当用户问某门课「往年谁教/春秋哪学期开/下学期开不开」时调用。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "课程代码或课名，如 CS181、人工智能I" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "course_briefing",
    description: "查询某门课的老学长全景资料（CourseBench 评语摘要 + 历年真题/作业/课件资料直达 + 往年与本学期开课信息）。当用户需要备考资料、往年试卷或完整课程全景时调用。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "课程代码或课程名，如 CS101、数据结构、线代" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_agenda",
    description: "读取 shanghaitech-updates 的当前校园日程 / DDL / 考试安排 / 讲座与宣讲会列表。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "classroom_status",
    description: "查询 eAMS 某教室的课表、当前是否占用与临时占用情况。",
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string", description: "教室名称或代码，如 教学中心102、tc102" },
      },
      required: ["room"],
      additionalProperties: false,
    },
  },
  {
    name: "acmoj_homework",
    description: "查询 ACMOJ / Hydro OJ 的作业列表、开放截止时间、提交状态与题目通过情况。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const TOOL_MAP = Object.fromEntries(TOOL_DEFS.map((def) => [def.name, def]));

function responsesTools() {
  return TOOL_DEFS.map((def) => ({
    type: "function",
    name: def.name,
    description: def.description,
    parameters: def.inputSchema,
  }));
}

function chatTools() {
  return TOOL_DEFS.map((def) => ({
    type: "function",
    function: {
      name: def.name,
      description: def.description,
      parameters: def.inputSchema,
    },
  }));
}

async function executeTool(name, args, runtime = {}) {
  const def = TOOL_MAP[name];
  if (!def) return toolError(`未知工具: ${name}`);
  const input = args && typeof args === "object" ? args : {};
  try {
    if (name === "bettereams_workspace") {
      if (typeof runtime.getWorkspace !== "function") {
        return toolError("当前未连接 BetterEAMS 工作区读取器");
      }
      const ws = await runtime.getWorkspace();
      if (!ws || !ws.ok) {
        return toolError(ws?.error || "尚未获取到 BetterEAMS 工作区数据，请先打开 EAMS 选课入口页");
      }
      return {
        ok: true,
        text: context.formatWorkspaceText(ws),
        data: ws,
      };
    }
    if (name === "search_semester_courses") {
      const result = await context.querySemesterCourses(input);
      if (!result || result.ok === false) {
        return toolError(result?.error || "检索本学期开课失败");
      }
      return {
        ok: true,
        text: result.text || formatData(result),
        data: result,
      };
    }
    if (name === "course_reviews") {
      const result = await context.queryReviews(input);
      if (!result || result.ok === false) {
        return toolError(result?.error || "查询 CourseBench 评价失败");
      }
      return {
        ok: true,
        text: result.text || formatData(result),
        data: result,
      };
    }
    if (name === "course_plan_match") {
      let courseList = Array.isArray(input.courses) ? [...input.courses] : [];
      const shouldUseWs = input.includeWorkspace === true || courseList.length === 0;
      if (shouldUseWs && typeof runtime.getWorkspace === "function") {
        const ws = await runtime.getWorkspace();
        if (ws && ws.ok) {
          const wsItems = [
            ...(Array.isArray(ws.stagedLessons) ? ws.stagedLessons : []),
            ...(Array.isArray(ws.appliedLessons) ? ws.appliedLessons : []),
          ];
          const existingCodes = new Set(
            courseList.map((c) => (typeof c === "string" ? c.split(".")[0].toUpperCase() : String(c.code || "").toUpperCase()))
          );
          for (const item of wsItems) {
            const key = String(item.code || item.no || "").split(".")[0].toUpperCase();
            if (key && existingCodes.has(key)) continue;
            if (key) existingCodes.add(key);
            courseList.push({
              code: item.code,
              no: item.no,
              name: item.name,
              credits: item.credits,
              category: item.category,
              sourceCourseTypeName: item.sourceCourseTypeName,
              dept: item.dept,
              planMatches: item.planMatches || [],
            });
          }
        }
      }
      const result = await context.queryPlanMatch({ courses: courseList });
      if (!result || result.ok === false) {
        return toolError(result?.error || "比对课程归属与个人计划失败");
      }
      return {
        ok: true,
        text: result.text || formatData(result),
        data: result,
      };
    }
    if (name === "get_agenda") {
      const result = await context.buildContext({ agenda: true, curriculum: false, planAudit: false, workspace: false });
      if (!result.status.agenda.ok) return toolError(result.status.agenda.error || "读取日程失败");
      return { ok: true, text: result.text };
    }
    if (name === "course_briefing") {
      const [course, reviews, offerings] = await Promise.all([
        context.queryCourse(input.query),
        context.queryReviews({ query: input.query, limit: 6 }),
        context.queryOfferings(input.query),
      ]);
      const combined = [];
      if (reviews && reviews.ok && reviews.text) {
        combined.push(reviews.text);
      }
      if (course && course.ok && course.text) {
        combined.push("\n\n" + course.text);
      } else if (!reviews?.ok) {
        combined.push(`课程查询失败: ${course?.error || ""}`);
      }
      if (offerings && offerings.ok && offerings.text) {
        combined.push("\n\n" + offerings.text);
      } else if (offerings && !offerings.ok) {
        combined.push(`\n\n【开课与教师查询】失败: ${offerings.error || ""}`);
      }
      return {
        ok: Boolean(course?.ok || reviews?.ok || offerings?.ok),
        query: input.query,
        text: combined.join("\n").trim(),
        error: course?.ok || reviews?.ok ? "" : (course?.error || reviews?.error || ""),
        offeringsData: offerings && offerings.data ? offerings.data : null,
      };
    }
    if (name === "classroom_status") {
      const result = await context.queryClassroom(input.room);
      if (!result.ok) return toolError(result.error || "查询教室失败");
      return {
        ok: true,
        room: input.room,
        data: result.data,
        text: formatData(result.data),
      };
    }
    if (name === "acmoj_homework") {
      const result = await context.queryAcmoj();
      if (!result.ok) return toolError(result.error || "查询 ACMOJ 失败");
      return {
        ok: true,
        data: result.data,
        text: formatData(result.data),
      };
    }
    if (name === "plan_completion_audit") {
      return await context.queryPlanAudit();
    }
    if (name === "course_offerings") {
      const result = await context.queryOfferings(input.query);
      if (!result || result.ok === false) {
        return toolError(result?.error || "查询开课情况失败");
      }
      return {
        ok: true,
        text: result.text || formatData(result),
        data: result.data || result,
      };
    }
  } catch (err) {
    return toolError(err.message || "工具执行异常");
  }
  return toolError(`工具未实现: ${name}`);
}

module.exports = {
  TOOL_DEFS,
  responsesTools,
  chatTools,
  executeTool,
};
