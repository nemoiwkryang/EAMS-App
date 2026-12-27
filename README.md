# BetterEAMS Desktop

上海科技大学教务系统（EAMS）的独立 **Electron** 桌面客户端：TechPie 免密登录、自动注入上游 BetterEAMS userscript、多学期课程查询面板与 AI 学业助手侧栏。

<p align="center">
  <img src="assets/preview-course-query.png" alt="课程查询面板：搜索「信号」" width="860" />
</p>

## 功能

- **免密登录**：复用本机 `gnome-keyring` 里的 TechPie 持久凭据，通过 `src/python/techpie_bridge.py` 校验 CAS 会话并注入 EAMS Cookie；会话过期自动无感续期并回跳原页面。
- **自动注入 BetterEAMS**：启动时从 [`Maotechh/BetterEAMS`](https://github.com/Maotechh/BetterEAMS) 拉取最新 userscript（缓存在 Electron userData，断网回退上次缓存），在 `document-start` 注入选课页并补齐 `unsafeWindow` 与 `GM_xmlhttpRequest`（经主进程 HTTPS 代理，CourseBench 评分可直接加载）。
- **课程查询面板**（多学期，独立于 EAMS 选课页）：
  - 学期下拉（`2026-2027 春季` / `秋季` / `2025-2026 春季` …），切换时按需抓取该学期目录
  - 与上游 BetterEAMS 一致的搜索：空格分词 AND、直接包含 → 拼音全拼 → 拼音首字母 → 模糊子序列；课号前缀（`ee150`、`cs101` …）只匹配课号字段
  - 筛选：课程类别 / 开课院系 / 学分 / 星期 / 节次；排序：相关度 / 课程名 / 学分
  - 卡片展示学分、教师、类别、按星期合并的时间 chips、展开查看完整时间（节次 / 周次 / 钟点 / 教室）与英文名、学时、大纲
- **EAMS 常用入口栏**：选课入口 / EAMS 首页 / 我的课表 / 培养方案 / 考试安排 / 成绩查询，支持地址栏直达、前进后退、缩放（`Ctrl ±` / `Ctrl 0` / `Ctrl+滚轮`）。
- **AI 侧栏**：可配置 OpenAI 兼容端点与模型，注入暂存选课、培养方案、计划诊断、日程上下文，按需调用课程口碑 / 空教室 / ACMOJ 等工具。
- **稳定性细节**：`请不要过快点击` 限流自动退避重试、CAS 冻结熔断与审计日志、窗口尺寸/缩放记忆。

### 预览

**课程查询面板**

| 按类别 + 学分排序 | 拼音首字母搜索（`xhyxt`） |
| --- | --- |
| <img src="assets/preview-course-query-filter.png" alt="筛选：专业必修，按学分排序" width="420" /> | <img src="assets/preview-course-query-pinyin.png" alt="拼音首字母 xhyxt 搜索信号与系统" width="420" /> |

<details>
  <summary>展开查看课程查询「完整时间 + 详情」</summary>
  <p align="center">
    <img src="assets/preview-course-query-detail.png" alt="展开卡片详情：完整时间、英文名、学时" width="860" />
  </p>
</details>

**AI 学业助手侧栏**

| 空状态与快捷提问 | 暂存课表诊断（Markdown 表格 + 工具调用记录） |
| --- | --- |
| <img src="assets/preview-ai-sidebar.png" alt="AI 侧栏空状态与快捷提示" width="420" /> | <img src="assets/preview-ai-chat.png" alt="AI 侧栏对话：课程表诊断" width="420" /> |

<details>
  <summary>展开查看模型与端点设置弹窗</summary>
  <p align="center">
    <img src="assets/preview-ai-settings.png" alt="模型与端点设置：context window、模态、reasoning effort" width="860" />
  </p>
</details>

**顶部工具栏与快捷入口**

<p align="center">
  <img src="assets/preview-toolbar.png" alt="BetterEAMS 顶部工具栏：入口、凭据状态、缩放" width="860" />
</p>

| 快捷入口高亮：我的课表 | 课程查询打开时高亮 |
| --- | --- |
| <img src="assets/preview-tabs-timetable.png" alt="我的课表入口高亮" width="420" /> | <img src="assets/preview-tabs-course-active.png" alt="课程查询入口高亮" width="420" /> |

**TechPie 免密登录状态**

| 正在连接（读取凭据 + 注入 Cookie） | 凭据异常（可一键重试） |
| --- | --- |
| <img src="assets/preview-auth-loading.png" alt="正在连接 EAMS 教务系统" width="420" /> | <img src="assets/preview-auth-error.png" alt="TechPie 凭据异常，重新连接并刷新凭据" width="420" /> |

<details>
  <summary>展开查看刷新凭据成功提示（toast）</summary>
  <p align="center">
    <img src="assets/preview-auth-ready-toast.png" alt="toast：已通过 TechPie 刷新 EAMS 持久凭据" width="860" />
  </p>
</details>

## 目录结构

- `src/main.js`：Electron 主进程（`WebContentsView` 管理、Cookie 注入、CAS 过期拦截与自动续期、WAF 限流重试、userscript 运行时下载与更新）
- `src/preload-eams.js`：EAMS 页面隔离预加载脚本（注入 BetterEAMS，提供 `GM_xmlhttpRequest` 桥接）
- `src/preload-ui.js` & `src/ui/`：顶部导航栏、快捷入口、凭据状态 UI、AI 侧栏与课程查询面板（`course-query.js`、`pinyin-table.js`）
- `src/python/techpie_bridge.py`：TechPie 密钥环凭据桥接（优先复用 `~/.agents/skills/shanghaitech-updates/scripts/techpie_session.py`，并内置独立 fallback）
- `src/python/course_catalog.py`：按学期抓取课程目录（`bksCourseHistory` + `bksCourse` + `bksCourseTimeTable`）
- `userscripts/bettereams.user.js`：上游 `Maotechh/BetterEAMS` 脚本（fork 原内容，仅作参考；桌面端实际运行时下载最新版）
- 运行数据（`.gitignore`，不随仓库分发）：`data/`（按需构建的学期目录）、`src/python/.cache/`（开课历史等缓存）

## 运行方式

```bash
# 安装依赖并启动（默认进入 EAMS 选课入口页）
npm install
./start.sh

# 指定启动页（支持快捷名 elect/home/timetable/plan/exams/grades 或相对路径）
./start.sh --url home
./start.sh --url /eams/myPlanCompl.action

# 仅验证 TechPie 凭据链（不输出 Cookie 值）
npm run check-auth

# 手动刷新本地缓存的 BetterEAMS 脚本（通常启动时自动下载）
npm run update-bettereams
```

## 课程查询面板细节

- 数据来源：教务 datasync（`bksCourseHistory` + `bksCourse` + `bksCourseTimeTable`）→ `data/catalog_<学期>.json`。字段：学分、学时、类别、院系、教师、星期/节次/周次/教室、英文名、是否有大纲。
- 学期列表来自 `src/python/.cache/all_history.json`（`course_catalog.py --list`）。冷启动没有该缓存时会联网扫描全部课程代码（约 1 分钟，进度显示在面板上），之后即时读取。
- 首次切换到某个学期会运行 `course_catalog.py --semester <学期>` 抓取明细与排课（约 20–50 秒）；构建过的学期瞬时切换。
- 搜索实现照搬上游 `bettereams.user.js` 的 `buildSearchIndex` / `searchIndexMatches` / `searchIndexScore` / `filteredLessons` / `scoreLesson`，权重：课号 12 / 名称 10·9·8·5·4 / 教师 8·7·6·4·3 / 类别 6·5·4 / 院系 5·4·3 / 全字段 1。
- 与 AI 侧栏互斥（打开一个自动收起另一个）；关闭面板恢复 EAMS 视图。
- 「刷新数据」重新运行 `course_catalog.py --semester <当前学期> --refresh`（走 TechPie TGT + ELRC cookie）。

## AI 侧栏（问 AI）

顶部导航栏右侧的 **AI 侧栏** 按钮展开/收起独立聊天面板，可拖动左边缘调节宽度：

- **模型与端点**：点击侧栏右上角 `⚙` 自定义 OpenAI 兼容 endpoint、API Key、协议（默认 `/responses`，可切 `/chat/completions`），支持 **Get Models**。
- **模型能力画像**：上下文窗口、最大输出 tokens、输入模态、reasoning effort 等。
- **内置上下文**（顶部复选框）：日程（`shanghaitech-updates`）、培养方案（`src/ai/sist_cs_2025_curriculum.txt`）、计划诊断（`shanghaitech-senior/data/my_plan_completion.html`）、BetterEAMS 暂存选课。
- **按需工具调用**：`course_briefing`、`classroom_status`、`acmoj_homework`、`get_agenda`、`plan_completion_audit`。
- 配置保存在 Electron userData 的 `ai-config.json`（API Key 仅本机保存，界面不回显明文）。

## 许可

[MIT + No Capture License (MITNC-1.1)](LICENSE)
