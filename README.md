# BetterEAMS Desktop (TechPie 持久凭据版)

基于 **Electron** 的上海科技大学教务系统（EAMS）独立客户端：
1. 运行时从上游项目 [`Maotechh/BetterEAMS`](https://github.com/Maotechh/BetterEAMS) 下载最新 userscript（`https://raw.githubusercontent.com/Maotechh/BetterEAMS/main/userscripts/bettereams.user.js`，缓存在 Electron userData 目录 `bettereams.user.js`；网络不可用时回退上次缓存），在 `document-start` 自动注入页面主世界，并提供 `unsafeWindow` 与 `GM_xmlhttpRequest`（经主进程代理，绕过 CORS），无需 Chrome / Edge 或 Tampermonkey。
2. 通过 `src/python/techpie_bridge.py` 复用本机 `gnome-keyring` 中的 **TechPie 持久凭据**（支持 `derived_cookie_eams` 探测、CAS `CASTGC` 跳转与 `/api/auth/third-party/eams` / `/api/auth/renew` 自动续期），启动即免密直达已登录的 EAMS 页面；若运行期间会话过期跳转至 `ids.shanghaitech.edu.cn`，会自动无感续期并回跳原页面。
3. 内置 EAMS 常用入口栏（选课入口、EAMS 首页、我的课表、培养方案、考试安排、成绩查询）、`请不要过快点击` WAF 限流自动退避重试、BetterEAMS 上游一键检查更新、以及独立窗口弹出（课程大纲/教师简介共享登录态）。

## 目录结构

- `src/main.js`：Electron 主进程（`WebContentsView` 管理、Cookie 注入、CAS 过期拦截与自动续期、WAF 限流重试、BetterEAMS 更新器）
- `src/preload-eams.js`：EAMS 页面隔离预加载脚本（在选课页 `stdElectCourse.action` / `stdElectCourse!defaultPage.action` 注入 BetterEAMS）
- `src/preload-ui.js` & `src/ui/`：顶部导航栏、快捷入口与凭据状态 UI
- `src/python/techpie_bridge.py`：TechPie 密钥环凭据桥接（优先复用 `~/.agents/skills/shanghaitech-updates/scripts/techpie_session.py`，并内置独立 fallback）
- `userscripts/bettereams.user.js`：上游 `Maotechh/BetterEAMS` 脚本（fork 原内容，仅作参考/上游副本；桌面端启动时会从 Maotechh 上游拉取最新版注入）
- 运行数据（不随仓库分发，`data/` 与 `src/python/.cache/` 均在 `.gitignore`）：课程目录按需构建，`all_history.json` 首次自动扫描

## 运行方式

```bash
# 启动桌面端（默认进入 EAMS 选课入口页）
./start.sh

# 指定启动页（支持快捷名 elect/home/timetable/plan/exams/grades 或相对路径）
./start.sh --url home
./start.sh --url /eams/myPlanCompl.action

# 仅验证 TechPie 凭据链（不输出 Cookie 值）
npm run check-auth

# 手动刷新本地缓存的 BetterEAMS 脚本（通常启动时自动下载）
npm run update-bettereams
```

## AI 侧栏（问 AI）

顶部导航栏右侧的 **AI 侧栏** 按钮可展开/收起一个独立的右侧聊天面板（不挤占 EAMS 页面，可拖动左边缘调节宽度）：

- **模型与端点**：点击侧栏右上角 `⚙` 可自定义 OpenAI 兼容 endpoint、API Key、协议（默认 `/responses`，可切 `/chat/completions`），并支持 **Get Models** 拉取端点模型列表。
- **模型能力画像**：每个模型可配置上下文窗口（context window）、最大输出 tokens、输入模态（text / image / audio / file）、支持的 reasoning effort 与备注；选择模型时会自动带出对应画像，初始值来自本机 `~/.codex/cpa-gui-model-catalog.json`（若存在）或名称推断。
- **Reasoning Effort**：侧栏支持 off / minimal / low / medium / high / xhigh / max，随请求发送到 Responses API 的 `reasoning.effort`（Chat Completions 下为 `reasoning_effort`）。
- **图片输入**：输入框左下角 🖼 可附加图片，仅当当前模型画像勾选了 `image` 模态时建议使用。
- **内置上下文**（顶部复选框可开关）：
  - **日程**：读取 `shanghaitech-updates` 的 `render_agenda.py` DATA（AGENDA / EVENTS / PLATFORMS / NOTE / LECTS / TALKS / FAIRS）。
  - **培养方案**：`src/ai/sist_cs_2025_curriculum.txt`（2025 级 SIST CS 本科培养方案网页正文）。
  - **计划诊断**：读取 `shanghaitech-senior/data/my_plan_completion.html` 并运行 `audit`。
- **按需工具调用**：AI 可在对话中调用 `course_briefing`（老学长课程口碑+资料）、`classroom_status`（教室占用）、`acmoj_homework`（ACMOJ 作业）、`get_agenda`、`plan_completion_audit`。
- 配置保存在 Electron userData 目录 `ai-config.json`（API Key 仅本机保存，界面不回显明文）。

## 课程查询面板（多学期）

顶部导航栏的 **课程查询** 按钮会打开一个全屏面板，界面与搜索逻辑对齐上游 BetterEAMS 选课工作台：

- 数据：运行时按需从教务 datasync 抓取，不随仓库分发（`data/` 在 `.gitignore`）
  `bksCourseHistory` + `bksCourse` + `bksCourseTimeTable` → `data/catalog_<学期>.json`
  （字段：学分、学时、类别、院系、教师、星期/节次/周次/教室、英文名、是否有大纲）
- 学期列表：来自 `src/python/.cache/all_history.json`（`course_catalog.py --list`）。冷启动没有该缓存时会联网扫描全部课程代码（约 1 分钟），之后即时读取。
- 切换学期时若该学期目录还没构建，会自动运行 `course_catalog.py --semester <学期>`
  拉取明细与排课（约 20–50 秒），写入 `data/` 并展示；已构建过的学期瞬时切换。
- 搜索（`src/ui/course-query.js`，照搬 `bettereams.user.js` 的 `buildSearchIndex` /
  `searchIndexMatches` / `searchIndexScore` / `filteredLessons` / `scoreLesson`）：
  - 空格分词，AND 语义；纯课号（chem|mse|phys|sp|bio|bme|sl|math|cs|ee|si 开头）只查课号字段
  - 直接包含 → 拼音全拼 → 拼音首字母 → 字符子序列模糊（≥2 字符）
  - 权重：课号 12 / 名称 10·9·8·5·4 / 教师 8·7·6·4·3 / 类别 6·5·4 / 院系 5·4·3 / 全字段 1
  - 拼音表 `src/ui/pinyin-table.js`（tiny-pinyin，从 BetterEAMS 提取），不依赖网络
- 筛选：课程类别 / 开课院系 / 学分 / 星期 / 节次；排序：相关度 / 课程名 / 学分
- 卡片：学分徽标、课程名（中文关键词高亮）、课号、教师、类别/院系标签、
  时间 chips（按星期合并节次）、完整时间明细、详情（英文名/学时/院系/大纲）
- 与 AI 侧栏互斥（打开一个会自动收起另一个）；关闭面板后恢复 EAMS 页面
- 「刷新数据」调用 `src/python/course_catalog.py --semester <当前学期> --refresh --out data`（走 TechPie TGT + ELRC cookie，约 1 分钟）
