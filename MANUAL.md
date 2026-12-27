# BetterEAMS Desktop 使用手册

面向日常选课与排课的简明操作指南。

---

## 1. 启动与基础导航

- **启动方式**：
  - 在桌面应用菜单搜索 **BetterEAMS** 直接启动；
  - 或在终端运行：
    ```bash
    ./start.sh
    # 指定启动页（支持 elect / home / timetable / plan / exams / grades 或任意 /eams/... 路径）
    ./start.sh --url timetable
    ```
- **顶部快捷栏**：一键切换 **选课入口 / 首页 / 我的课表 / 培养方案 / 考试安排 / 成绩查询**；支持前进、后退、刷新、地址栏直达。
- **窗口自适应与缩放**：支持任意缩窄至 `520×380`（适配 2.25× 等高分屏缩放与半屏分栏），首次在紧凑屏幕启动会自动设为 `80%` 缩放；可通过顶栏 `− / 百分比 / +` 按钮、`Ctrl +` / `Ctrl -` / `Ctrl 0` 或 `Ctrl + 滚轮` 在 `50% ~ 200%` 之间调节（步进 `5%`），缩放比例与窗口尺寸/位置自动保存于 `~/.config/bettereams-desktop/ui-prefs.json`。
- **BetterEAMS 选课工作台**：进入选课页（`stdElectCourse`）后会自动注入 BetterEAMS 增强界面，支持课程搜索、筛选、暂存课表预览与多方案切换。暂存方案持久化保存在 Electron 本地存储（`~/.config/bettereams-desktop/Partitions/eams-techpie/Local Storage`）中，关闭重开不会丢失。
- **更新上游脚本**：启动时自动从 `Maotechh/BetterEAMS` 下载最新 userscript（缓存在 Electron userData）；也可点击顶部更新按钮或运行 `npm run update-bettereams` 手动刷新。

---

## 2. AI 侧栏（选课助手）

点击顶部右侧 **AI 侧栏** 展开/收起，左边缘可拖动调宽。

1. **模型设置（右上角 `⚙`）**：
   - 配置 OpenAI 兼容 `Base URL`、`API Key` 与协议（`/responses` 或 `/chat/completions`），可点 **Get Models** 拉取模型列表。
   - 支持切换 **Reasoning Effort**（`off` ~ `max`）以及左下角 🖼 附加图片。
   - 配置保存在 `~/.config/bettereams-desktop/ai-config.json`（仅本机存储）。
2. **上下文开关（顶部复选框）**：
   - **暂存选课**：实时读取 BetterEAMS 当前工作区的本地暂存课程、正式已选、收藏、学分汇总、时间冲突与 EAMS 个人归属类别（离开选课页后也会保留最近一次快照）。
   - **计划诊断**：精确解析本机最新的 EAMS 计划完成情况（打开客户端「培养方案」页时自动同步），给出所有未满足模块、学分缺口、在读与已修课程（不重复叠加完成学分与在读学分）。
   - **培养方案**：带入 2025 级 SIST CS 培养方案正文。
   - **日程**：带入当前学期的 DDL 与日程安排。
3. **AI 自动工具**：覆盖选课与学业高频场景，对话中会自动按需调用：
   - `bettereams_workspace`：读取当前暂存/已选课表、冲突检测与个人归属。
   - `search_semester_courses`：按关键词/课号前缀/院系/课程类别/教师/星期/学分/余量筛选本学期 EAMS 实际开课（附带 CourseBench 简要评分）。
   - `course_reviews` / `course_briefing`：查询 CourseBench 综合四维评分、按授课教师拆分评分与精选学生评语，以及历年真题/资料直达。
   - `course_plan_match` / `plan_completion_audit`：核对指定课程或当前暂存课表的培养方案归属，并与个人计划完成情况逐一比对缺口。
   - `course_offerings` / `classroom_status` / `acmoj_homework` / `get_agenda`：历年与本学期开课、空教室、ACMOJ 作业与日程查询（EAMS 课表缓存 30 分钟、ELRC 历史开课缓存 6 小时）。

---

## 3. 免密登录与防频繁登录保护

应用通过本机 `gnome-keyring` 中的 **TechPie 凭据**自动登录 EAMS，无需输入密码。为避免触发学校统一身份认证（IDS/CAS）的“频繁登录冻结（10 分钟）”，已内置四层保护：

1. **跨进程短期缓存**（`/run/user/$UID/techpie_session_cache_<uid>.json`，`0600` 权限，纯内存 tmpfs）：
   - `CASTGC` 复用 2 小时、业务域 Cookie 复用 1 小时，重启应用或 AI 连续调工具不会重复打 IDS Passkey 登录。
2. **并发单飞锁 + 60 秒冷却**：
   - 多个进程同时续期时排队去重；60 秒内刚续期过直接复用；续期失败后冷却 60 秒再允许重试。
3. **自动重登次数上限**：
   - 窗口内会话过期时，冷却间隔 45 秒、最多连续自动续期 **2 次**；EAMS “请不要过快点击”限流最多自动刷新 **3 次**。达到上限后会暂停并弹出提示。
4. **冻结自动熔断**：
   - 一旦页面或接口返回“冻结 / 登录频繁 / 已锁定”，立即触发 **11 分钟熔断**，停止一切自动重登。
   - 遇到该提示时，请等待 10 分钟解冻后再点击顶部的 **刷新凭据**（手动点击会解除熔断并重新认证）。

---

## 4. 认证审计日志与排错

所有涉及 IDS / EAMS / ELRC 的登录、续期、冷却去重、熔断拦截事件均会以**脱敏 JSONL**（不含任何 Cookie/Token/Ticket）记录在：

```text
~/.local/state/techpie-auth/auth_audit.jsonl
```

### 常用检查命令

```bash
# 查看近 24 小时 / 7 天的 IDS 登录次数、拦截次数与 10 分钟窗口峰值预警
python3 ~/.agents/skills/shanghaitech-updates/scripts/techpie_session.py --audit-summary

# 查看最近 30 条认证审计明细（可改数字）
python3 ~/.agents/skills/shanghaitech-updates/scripts/techpie_session.py --audit-log 30

# 单独检查 TechPie 凭据链是否正常
npm run check-auth
```

### 常见异常处理

| 现象 | 排查与处理 |
| --- | --- |
| 提示“IDS 处于冻结/熔断保护期” | 等待倒计时结束（约 10 分钟），期间不要反复重开应用或手机端频繁刷新，解冻后手动点一次 **刷新凭据**。 |
| 提示“gnome-keyring 已锁定 / 缺凭据” | 解锁桌面密钥环，或打开本机 TechPie 桌面端确认已登录并绑定校园账号。 |
| EAMS 提示“请不要过快点击” | 属学校 WAF 限频，等 3~5 秒再点即可；不要连续狂点切换页面。 |
| 想强制清空本地临时缓存 | 删除 `/run/user/$UID/techpie_session_cache_*.json`、`/run/user/$UID/bettereams_*_cache_*.json` 后重开即可（不会影响选课暂存方案）。 |
