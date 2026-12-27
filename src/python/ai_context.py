#!/usr/bin/env python3
"""Context bridge for the BetterEAMS AI sidebar.

Collects live campus context from the user's shanghaitech-senior and
shanghaitech-updates skills, plus the bundled 2025 SIST CS curriculum text.
Every subcommand prints a single JSON object to stdout.
"""

from __future__ import annotations

import ast
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.parse

import requests
from pathlib import Path

HOME = Path.home()
UPDATES_SCRIPTS = HOME / ".agents" / "skills" / "shanghaitech-updates" / "scripts"
SENIOR_SCRIPTS = HOME / ".agents" / "skills" / "shanghaitech-senior" / "scripts"
AGENDA_SOURCE = UPDATES_SCRIPTS / "render_agenda.py"
PLAN_HTML = HOME / ".agents" / "skills" / "shanghaitech-senior" / "data" / "my_plan_completion.html"

AGENDA_VARS = ("EVENTS", "AGENDA", "PLATFORMS", "NOTE", "LECTS", "TALKS", "FAIRS")


def _emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False))


def _run(args: list[str], timeout: int) -> tuple[int, str, str]:
    env = os.environ.copy()
    env.setdefault("PYTHONIOENCODING", "utf-8")
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
        return proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired:
        return 124, "", f"命令超时（>{timeout}s）"
    except Exception as exc:  # noqa: BLE001
        return 1, "", f"{type(exc).__name__}: {exc}"


def cmd_agenda() -> None:
    if not AGENDA_SOURCE.exists():
        _emit({"ok": False, "error": f"未找到 {AGENDA_SOURCE}"})
        return
    try:
        tree = ast.parse(AGENDA_SOURCE.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        _emit({"ok": False, "error": f"解析 render_agenda.py 失败: {exc}"})
        return

    data: dict = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
            if isinstance(target, ast.Name) and target.id in AGENDA_VARS:
                try:
                    data[target.id.lower()] = ast.literal_eval(node.value)
                except Exception:
                    continue

    if not data.get("agenda"):
        _emit({"ok": False, "error": "render_agenda.py 中没有可解析的 AGENDA 数据"})
        return
    data["ok"] = True
    _emit(data)


def cmd_course(query: str) -> None:
    if not (SENIOR_SCRIPTS / "senior.py").exists():
        _emit({"ok": False, "error": f"未找到 {SENIOR_SCRIPTS / 'senior.py'}"})
        return
    rc, out, err = _run(
        [sys.executable, "-I", str(SENIOR_SCRIPTS / "senior.py"), "ask", query],
        timeout=40,
    )
    ok = rc == 0 and bool(out.strip()) and "❌" not in out[:200]
    _emit(
        {
            "ok": ok,
            "query": query,
            "text": out.strip()[:12000],
            "error": "" if ok else (err.strip() or out.strip())[:500],
        }
    )


def _parse_plan_completion_html(html_path: Path) -> dict:
    """Parse EAMS myPlanCompl.action HTML directly into exact module tree & course status."""
    from bs4 import BeautifulSoup  # type: ignore

    raw = html_path.read_text(encoding="utf-8", errors="ignore")
    soup = BeautifulSoup(raw, "html.parser")
    rows = soup.find_all("tr")

    student: dict = {}
    summary: dict = {}
    modules: list[dict] = []
    courses: list[dict] = []
    stage_courses: list[dict] = []

    section_re = re.compile(
        r"^(?:"
        r"[一二三四五六七八九十]+[\s\u00a0]|"
        r"\([一二三四五六七八九十]+\)[\s\u00a0]|"
        r"\d+(?:\.\d+)*[\s\u00a0]"
        r")"
    )

    def _clean(s: str) -> str:
        return re.sub(r"\s+", " ", (s or "").replace("\u00a0", " ")).strip()

    def _to_float(s: str) -> float:
        m = re.search(r"-?\d+(?:\.\d+)?", s or "")
        return float(m.group(0)) if m else 0.0

    def _module_level(title: str) -> int:
        if re.match(r"^[一二三四五六七八九十]+ ", title):
            return 1
        if re.match(r"^\([一二三四五六七八九十]+\) ", title):
            return 2
        m = re.match(r"^(\d+(?:\.\d+)*) ", title)
        if m:
            return 3 + m.group(1).count(".")
        return 3

    path_stack: list[tuple[int, str]] = []
    in_stage_table = False

    for tr in rows:
        cells = [_clean(td.get_text(" ", strip=True)) for td in tr.find_all(["th", "td"])]
        if not cells:
            continue

        # Header metadata rows
        if len(cells) >= 6 and cells[0].startswith("学号"):
            student["sid"] = cells[1]
            student["name"] = cells[3]
            student["grade"] = cells[5]
            continue
        if len(cells) >= 6 and cells[0].startswith("学历层次"):
            student["degree"] = cells[1]
            student["category"] = cells[3]
            student["department"] = cells[5]
            continue
        if len(cells) >= 6 and "专业/专业方向" in cells[0]:
            student["major"] = cells[1]
            parts = [p.strip() for p in cells[3].split("/")]
            if len(parts) >= 3:
                summary["requiredCredits"] = _to_float(parts[0])
                summary["completedCredits"] = _to_float(parts[1])
                summary["actualCredits"] = _to_float(parts[2])
            summary["gpa"] = cells[5]
            continue
        if len(cells) >= 4 and cells[0].startswith("审核结果"):
            summary["auditResult"] = cells[1]
            summary["auditTime"] = cells[3]
            continue
        if cells[0] == "序号" and len(cells) >= 8:
            in_stage_table = False
            continue
        if cells[0] == "课程序号" and len(cells) >= 6:
            in_stage_table = True
            continue

        if in_stage_table and len(cells) >= 7:
            stage_courses.append(
                {
                    "no": cells[0],
                    "code": cells[1],
                    "name": cells[2],
                    "credits": _to_float(cells[3]),
                    "grade": cells[4],
                    "category": cells[5],
                    "semester": cells[6],
                }
            )
            continue

        # Module summary row: [title, req, comp, actual, '', passStatus, remark]
        if len(cells) == 7 and section_re.match(cells[0]):
            title = cells[0]
            level = _module_level(title)
            while path_stack and path_stack[-1][0] >= level:
                path_stack.pop()
            short_title = re.sub(r"\s*\([^)]*满足要求[^)]*\)\s*", "", title).strip()
            path_stack.append((level, short_title))
            full_path = " > ".join(item[1] for item in path_stack)
            req = _to_float(cells[1])
            comp = _to_float(cells[2])
            actual = _to_float(cells[3])
            status_text = cells[5]
            remark = cells[6]
            passed = status_text == "是"
            modules.append(
                {
                    "level": level,
                    "title": short_title,
                    "rawTitle": title,
                    "path": full_path,
                    "required": req,
                    "completed": comp,
                    "actual": actual,
                    "status": status_text,
                    "passed": passed,
                    "remark": remark,
                    "courses": [],
                }
            )
            continue

        # Individual course row: [idx, code, name, req, comp, actual, grade, passed, remark]
        if len(cells) >= 9 and cells[0].isdigit() and re.match(r"^[A-Za-z]{2,}\d+", cells[1]):
            grade = cells[6]
            passed_str = cells[7]
            remark = cells[8]
            in_progress = "在读" in remark or "在读" in grade
            passed = passed_str == "是"
            status = "在读" if in_progress else ("已通过" if passed else "未修/未通过")
            mod_path = " > ".join(item[1] for item in path_stack)
            rec = {
                "code": cells[1],
                "name": cells[2],
                "required": _to_float(cells[3]),
                "completed": _to_float(cells[4]),
                "actual": _to_float(cells[5]),
                "grade": grade,
                "passed": passed,
                "inProgress": in_progress,
                "status": status,
                "remark": remark,
                "modulePath": mod_path,
                "moduleTitle": path_stack[-1][1] if path_stack else "",
            }
            courses.append(rec)
            if modules:
                modules[-1]["courses"].append(rec)

    # Identify actionable unfulfilled modules (leaf or branch with gaps)
    # Note: for "所有子项至少一项满足要求" parents (e.g. 专业方向必修 / 大学英语),
    # if parent is already passed, skip its unfulfilled sibling branches.
    passed_any_of_prefixes: list[str] = []
    for mod in modules:
        if "至少一项满足要求" in mod["rawTitle"] and mod["passed"]:
            passed_any_of_prefixes.append(mod["path"] + " > ")

    gaps = []
    for mod in modules:
        if mod["passed"]:
            continue
        if any(mod["path"].startswith(prefix) for prefix in passed_any_of_prefixes):
            continue
        gaps.append(
            {
                "level": mod["level"],
                "path": mod["path"],
                "title": mod["title"],
                "required": mod["required"],
                "completed": mod["completed"],
                "missingCredits": max(0.0, round(mod["required"] - mod["completed"], 2)),
                "status": mod["status"],
                "remark": mod["remark"],
                "missingCourses": [
                    {
                        "code": c["code"],
                        "name": c["name"],
                        "credits": c["required"],
                        "status": c["status"],
                        "remark": c["remark"],
                    }
                    for c in mod["courses"]
                    if not c["passed"]
                ],
            }
        )

    mtime_str = time.strftime("%Y-%m-%d %H:%M", time.localtime(html_path.stat().st_mtime))
    return {
        "ok": True,
        "sourceFile": str(html_path),
        "fileUpdatedAt": mtime_str,
        "student": student,
        "summary": summary,
        "modules": modules,
        "gaps": gaps,
        "courses": courses,
        "stageCourses": stage_courses,
    }


def _format_plan_audit_text(parsed: dict) -> str:
    st = parsed.get("student", {})
    sm = parsed.get("summary", {})
    lines = [
        f"【EAMS 计划完成情况（精确解析自 {parsed.get('fileUpdatedAt', '')} 抓取的 myPlanCompl.action）】",
        f"- 学生：{st.get('name', '')}（{st.get('sid', '')}）| {st.get('grade', '')}级 | {st.get('department', '')} · {st.get('major', '')}",
        f"- 学分进度：完成学分 {sm.get('completedCredits', 0)} / 要求学分 {sm.get('requiredCredits', 0)}（实修 {sm.get('actualCredits', 0)}）| GPA：{sm.get('gpa', '')}",
        f"- 审核结果：{sm.get('auditResult', '')}（审核时间：{sm.get('auditTime', '')}）",
        "- 统计提醒：EAMS「完成学分」已包含当前在读课程，禁止将完成学分与在读学分重复叠加；「任意选修课」需等所有一级模块满足要求后才会自动结转多修学分。",
        "",
        "【未满足模块与学分缺口】",
    ]
    for g in parsed.get("gaps", []):
        indent = "  " * max(0, g["level"] - 1)
        extra = f" | 备注: {g['remark']}" if g.get("remark") else ""
        lines.append(
            f"{indent}- {g['title']}：{g['completed']}/{g['required']} 学分（{g['status']}）{extra}"
        )
        for mc in g.get("missingCourses", []):
            mc_note = f" [{mc['remark']}]" if mc.get("remark") else ""
            lines.append(
                f"{indent}  · 待完成课程：{mc['code']} {mc['name']}（{mc['credits']}学分，{mc['status']}）{mc_note}"
            )

    in_progress = [c for c in parsed.get("courses", []) if c.get("inProgress")]
    if in_progress:
        lines.append("")
        lines.append(f"【当前在读课程（共 {len(in_progress)} 门）】")
        for c in in_progress:
            lines.append(
                f"- {c['code']} {c['name']}（{c['required']}学分）| 归属：{c['modulePath']} | 备注：{c['remark']}"
            )

    done = [c for c in parsed.get("courses", []) if c.get("passed") and not c.get("inProgress")]
    if done:
        lines.append("")
        lines.append(f"【已通过结课课程（共 {len(done)} 门）】")
        lines.append(
            "、".join(f"{c['code']} {c['name']}({c['grade']})" for c in done)
        )

    stage = parsed.get("stageCourses", [])
    if stage:
        lines.append("")
        lines.append(f"【阶段课程记录（共 {len(stage)} 项，如形势与政策/心理健康分学期修读）】")
        for s in stage:
            lines.append(
                f"- {s['code']} {s['name']}（{s['credits']}学分，成绩/状态:{s['grade']}，学期:{s['semester']}）"
            )

    return "\n".join(lines)


PLAN_REFRESH_SECONDS = 6 * 3600  # myPlanCompl 缓存 6 小时，过期先无头刷新


def _refresh_plan_html_if_stale() -> str:
    """myPlanCompl HTML 超过 6 小时就用 TechPie 凭据无头刷新一次；失败则沿用旧文件。"""
    try:
        mtime = PLAN_HTML.stat().st_mtime
    except OSError:
        return ""
    if time.time() - mtime < PLAN_REFRESH_SECONDS:
        return ""
    rc, out, err = _run(
        [sys.executable, "-I", str(SENIOR_SCRIPTS / "fetch_plan_headless.py"), "--no-analyze"],
        timeout=90,
    )
    if rc == 0:
        return ""
    return f"（自动刷新失败 rc={rc}: {(err or out).strip()[:120]}，仍使用 {time.strftime('%Y-%m-%d %H:%M', time.localtime(mtime))} 的快照）"


def cmd_audit() -> None:
    if not PLAN_HTML.exists():
        _emit({"ok": False, "error": f"未找到计划完成情况文件 {PLAN_HTML}，请先在客户端打开「培养方案」页面自动同步"})
        return
    try:
        stale_note = _refresh_plan_html_if_stale()
        parsed = _parse_plan_completion_html(PLAN_HTML)
        # 把本学期 EAMS 已选/预选课并进“在读”口径，避免旧快照把新选课当成待修
        lessons, _ = _fetch_eams_lessons()
        current = [l for l in (lessons or []) if l.get("elected")]
        if current:
            parsed.setdefault("currentElection", [])
            parsed["currentElection"] = [
                {"no": l.get("no"), "name": l.get("name"), "credits": l.get("credits"),
                 "preElect": bool(l.get("preElect"))}
                for l in current
            ]
        text = _format_plan_audit_text(parsed)
        if stale_note:
            text = f"{text}\n\n[提示] 计划快照刷新：{stale_note}"
        if current:
            lines = ["", f"【本学期选课轮次已选/预选（共 {len(current)} 门，来自实时 EAMS 选课页）】"]
            for l in current:
                tag = "预选已提交" if l.get("preElect") else "已选"
                lines.append(f"- [{tag}] {l.get('no')} {l.get('name')}（{l.get('credits')}学分）")
            text = text + "\n" + "\n".join(lines)
        _emit({"ok": True, "text": text, "data": parsed})
    except Exception as exc:  # noqa: BLE001
        _emit({"ok": False, "error": f"解析计划完成情况失败: {exc}"})


def cmd_classroom(room: str) -> None:
    script = UPDATES_SCRIPTS / "classroom.py"
    if not script.exists():
        _emit({"ok": False, "error": f"未找到 {script}"})
        return
    rc, out, err = _run(
        [sys.executable, "-I", str(script), "--room", room, "--json"],
        timeout=40,
    )
    if rc != 0:
        _emit({"ok": False, "room": room, "error": (err.strip() or out.strip())[:500]})
        return
    try:
        data = json.loads(out)
    except Exception as exc:  # noqa: BLE001
        _emit({"ok": False, "room": room, "error": f"classroom.py 输出不是 JSON: {exc}"})
        return
    _emit({"ok": True, "room": room, "data": data})


def _summarize_acmoj(digest: dict) -> dict:
    homeworks = []
    for hw in digest.get("homeworks", []):
        problems = []
        for p in hw.get("problems", []) or []:
            problems.append(
                {
                    "pid": p.get("pid"),
                    "name": p.get("name"),
                    "status": p.get("status"),
                    "last_submit": p.get("last_submit"),
                    "url": p.get("url"),
                }
            )
        homeworks.append(
            {
                "title": hw.get("title"),
                "course": hw.get("course"),
                "open_text": hw.get("open_text"),
                "due_text": hw.get("due_text"),
                "status": hw.get("status"),
                "submission_status": hw.get("submission_status"),
                "url": hw.get("url"),
                "problems": problems,
            }
        )
    return {
        "domain": digest.get("domain"),
        "origin": digest.get("origin"),
        "generated_bj": digest.get("generated_bj"),
        "homeworks": homeworks,
    }


def cmd_acmoj() -> None:
    script = UPDATES_SCRIPTS / "acmoj.py"
    if not script.exists():
        _emit({"ok": False, "error": f"未找到 {script}"})
        return
    rc, out, err = _run(
        [sys.executable, "-I", str(script), "--digest", "--json"],
        timeout=60,
    )
    if rc != 0:
        _emit({"ok": False, "error": (err.strip() or out.strip())[:500]})
        return
    try:
        digest = json.loads(out)
    except Exception as exc:  # noqa: BLE001
        _emit({"ok": False, "error": f"acmoj.py 输出不是 JSON: {exc}"})
        return
    _emit({"ok": True, "data": _summarize_acmoj(digest)})




# ---------------- ELRC / EAMS offerings ----------------

ELRC_SCRIPTS = HOME / ".agents" / "skills" / "shanghaitech-elrc" / "scripts"


def _parse_lesson_objects(data_text: str) -> list[dict]:
    """Parse the JS array / object literal in EAMS lessonJSONs into dicts."""
    objs = []
    depth = 0
    start = None
    quote = None
    escaped = False
    for i, ch in enumerate(data_text):
        if quote:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == quote:
                quote = None
            continue
        if ch in "'\"":
            quote = ch
            continue
        if ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0 and start is not None:
                objs.append(data_text[start:i + 1])
                start = None
    return objs


def _js_field(obj: str, key: str) -> str:
    m = re.search(rf"\b{key}\s*:\s*'((?:[^'\\]|\\.)*)'", obj)
    if m:
        return m.group(1).replace("\\'", "'")
    m = re.search(rf'\b{key}\s*:\s*"((?:[^"\\]|\\.)*)"', obj)
    if m:
        return m.group(1).replace('\\"', '"')
    m = re.search(rf"\b{key}\s*:\s*([^,}}]+)", obj)
    return m.group(1).strip() if m else ""


def _parse_lesson_record(obj: str) -> dict:
    lid = _js_field(obj, "id")
    course_id = _js_field(obj, "courseId")
    no = _js_field(obj, "no")
    name = _js_field(obj, "name")
    code = _js_field(obj, "code")
    credits = _js_field(obj, "credits")
    teachers = _js_field(obj, "teachers")
    course_type = _js_field(obj, "courseTypeName")
    depart = _js_field(obj, "teachDepartName")
    semester = _js_field(obj, "strSemester")
    teach_class = _js_field(obj, "teachClassName")
    limit = _js_field(obj, "bstdLimit")
    bcount = _js_field(obj, "bstdCount")
    ylimit = _js_field(obj, "ystdLimit")
    ycount = _js_field(obj, "ystdCount")
    remark = _js_field(obj, "remark")
    pre = _js_field(obj, "preRequirement")
    similar = _js_field(obj, "similarcourses")
    arrange = []
    arange_pat = re.compile(
        r"\{weekDay:(\d+),weekState:'([^']*)',startUnit:(\d+),endUnit:(\d+),"
        r"weekStateDigest:'([^']*)',startTime:(\d+),endTime:(\d+),"
        r"roomIds:'[^']*',rooms:'([^']*)'\}"
    )
    for m in arange_pat.finditer(obj):
        wd = int(m.group(1))
        st = int(m.group(6))
        et = int(m.group(7))
        arrange.append(
            {
                "weekDay": ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"][wd]
                if 0 <= wd <= 7
                else str(wd),
                "weekDayNum": wd,
                "week": m.group(5),
                "startUnit": int(m.group(3)),
                "endUnit": int(m.group(4)),
                "startTime": f"{st // 100:02d}:{st % 100:02d}",
                "endTime": f"{et // 100:02d}:{et % 100:02d}",
                "rooms": m.group(8),
            }
        )
    try:
        credits = float(credits) if credits else 0.0
    except ValueError:
        credits = 0.0
    return {
        "id": lid,
        "courseId": course_id,
        "no": no,
        "name": name,
        "code": code,
        "credits": credits,
        "teachers": teachers,
        "courseTypeName": course_type,
        "teachDepartName": depart,
        "strSemester": semester,
        "teachClassName": teach_class,
        "bstdLimit": limit,
        "bstdCount": bcount,
        "ystdLimit": ylimit,
        "ystdCount": ycount,
        "remark": remark,
        "preRequirement": pre,
        "similarcourses": similar,
        "arrange": arrange,
    }


EAMS_CACHE = {"ts": 0.0, "data": None, "error": ""}
EAMS_CACHE_SECONDS = 1800
EAMS_ERROR_CACHE_SECONDS = 120
ELRC_CACHE_SECONDS = 21600  # 历史学期开课列表变化极慢，跨进程缓存 6 小时


def _runtime_cache_dir() -> Path:
    runtime = os.environ.get("XDG_RUNTIME_DIR")
    if runtime and os.path.isdir(runtime) and os.access(runtime, os.W_OK):
        return Path(runtime)
    return Path("/tmp")


def _eams_cache_file() -> Path:
    return _runtime_cache_dir() / f"bettereams_eams_lessons_{os.getuid()}.json"


def _elrc_cache_file() -> Path:
    return _runtime_cache_dir() / f"bettereams_elrc_courses_{os.getuid()}.json"


def _read_json_cache(path: Path) -> dict:
    try:
        if not path.is_file():
            return {}
        obj = json.loads(path.read_text(encoding="utf-8"))
        return obj if isinstance(obj, dict) else {}
    except Exception:
        return {}


def _write_json_cache(path: Path, payload: dict) -> None:
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    try:
        fd = os.open(str(tmp), os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600)
        try:
            os.write(fd, raw)
        finally:
            os.close(fd)
        os.replace(tmp, path)
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def _extract_lesson_arrays(text: str, names: list[str]) -> list[dict]:
    """Extract named JS lesson arrays（如 defaultPage 的 takedLessonsStr）from page scripts."""
    objs: list[dict] = []
    for name in names:
        for m in re.finditer(rf"var\s+{name}\s*=\s*\[", text):
            start = m.end() - 1
            depth = 0
            quote = None
            escaped = False
            end = -1
            for i in range(start, len(text)):
                ch = text[i]
                if quote:
                    if escaped:
                        escaped = False
                    elif ch == "\\":
                        escaped = True
                    elif ch == quote:
                        quote = None
                    continue
                if ch in "'\"":
                    quote = ch
                elif ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        end = i
                        break
            if end < 0:
                continue
            try:
                for obj in _parse_lesson_objects(text[start:end + 1]):
                    objs.append(_parse_lesson_record(obj))
            except Exception:
                continue
    return objs


def _fetch_eams_lessons() -> tuple[list[dict], str]:
    now = time.time()
    if EAMS_CACHE["data"] is not None and now - EAMS_CACHE["ts"] < EAMS_CACHE_SECONDS:
        return EAMS_CACHE["data"], ""
    if EAMS_CACHE["error"] and now - EAMS_CACHE["ts"] < EAMS_ERROR_CACHE_SECONDS:
        return [], EAMS_CACHE["error"]

    # 优先读取跨进程磁盘缓存（每次 runBridge 都是新 Python 进程，进程内缓存无法跨调用生效）
    disk = _read_json_cache(_eams_cache_file())
    disk_ts = float(disk.get("ts") or 0.0)
    if isinstance(disk.get("data"), list) and (now - disk_ts) < EAMS_CACHE_SECONDS:
        EAMS_CACHE.update({"ts": disk_ts, "data": disk["data"], "error": ""})
        return disk["data"], ""
    if disk.get("error") and (now - disk_ts) < EAMS_ERROR_CACHE_SECONDS:
        EAMS_CACHE.update({"ts": disk_ts, "data": None, "error": str(disk["error"])})
        return [], str(disk["error"])

    session = None
    polite_get = None
    err_msg = ""
    if str(UPDATES_SCRIPTS) not in sys.path:
        sys.path.insert(0, str(UPDATES_SCRIPTS))
    try:
        import techpie_session as tp  # type: ignore
        session = tp.eams()
        polite_get = tp.polite_get
    except BaseException as exc:  # noqa: BLE001
        err_msg = str(exc) or type(exc).__name__
        session = None

    if session is None:
        msg = f"TechPie 凭据链不可用: {err_msg}"
        ts = time.time()
        EAMS_CACHE.update({"ts": ts, "error": msg})
        _write_json_cache(_eams_cache_file(), {"ts": ts, "error": msg})
        return [], msg

    try:
        portal = polite_get(
            session,
            "https://eams.shanghaitech.edu.cn/eams/stdElectCourse.action?request_locale=zh_CN",
        )
        if portal.status_code != 200 or len(portal.text) < 500:
            raise RuntimeError(f"读取选课入口页失败 HTTP {portal.status_code}")
        m = re.search(r'href="(/eams/stdElectCourse!defaultPage\.action\?electionProfile\.id=\d+)"', portal.text)
        if not m:
            # No open election round / page changed
            EAMS_CACHE.update({"ts": now, "data": [], "error": ""})
            return [], "EAMS 选课入口页未找到 defaultPage 链接（可能当前无选课轮次）"
        entry = "https://eams.shanghaitech.edu.cn" + m.group(1)
        pid = re.search(r"id=(\d+)", entry).group(1)
        default = polite_get(session, entry, headers={"Referer": "https://eams.shanghaitech.edu.cn/eams/stdElectCourse.action"})
        if default.status_code != 200 or len(default.text) < 1000:
            raise RuntimeError(f"读取选课准备页失败 HTTP {default.status_code} len={len(default.text)}")
        data_resp = polite_get(
            session,
            f"https://eams.shanghaitech.edu.cn/eams/stdElectCourse!data.action?profileId={pid}",
            headers={"Referer": entry},
        )
        text = data_resp.text or ""
        marker = "var lessonJSONs"
        idx = text.find(marker)
        if idx < 0:
            raise RuntimeError("选课数据中未找到 lessonJSONs")
        arr_start = text.find("[", idx)
        arr_end = text.rfind("]")
        if arr_start < 0 or arr_end < arr_start:
            raise RuntimeError("无法定位 lessonJSONs 数组边界")
        objs = _parse_lesson_objects(text[arr_start:arr_end + 1])
        lessons = [_parse_lesson_record(o) for o in objs]
        # defaultPage 里还有 takedLessonsStr / otherTakedLessonsStr（已固定进课表、
        # 不在本轮可选列表中的课，如思政预留班），以及 electedIds / preElectIds
        # 选课状态表。合并进 catalog 并打上 elected / preElect 标记。
        taken = _extract_lesson_arrays(
            default.text or "", ["takedLessonsStr", "otherTakedLessonsStr"]
        )
        elected_ids = set(re.findall(r'electedIds\["l?(\d+)"\]\s*=\s*true', default.text or ""))
        pre_elect_ids = set(re.findall(r'preElectIds\["l?(\d+)"\]\s*=', default.text or ""))
        seen_ids = {str(x.get("id")) for x in lessons}
        for t in taken:
            tid = str(t.get("id") or "")
            if tid and tid not in seen_ids:
                seen_ids.add(tid)
                lessons.append(t)
        for les in lessons:
            lid = str(les.get("id") or "")
            les["elected"] = lid in elected_ids
            les["preElect"] = lid in pre_elect_ids
        ts = time.time()
        EAMS_CACHE.update({"ts": ts, "data": lessons, "error": ""})
        _write_json_cache(_eams_cache_file(), {"ts": ts, "data": lessons, "error": ""})
        return lessons, ""
    except BaseException as exc:  # SystemExit from techpie_session
        msg = str(exc) or type(exc).__name__
        if "TechPie" in msg or "Passkey" in msg or "TechPie" in type(exc).__name__:
            msg = f"TechPie 凭据链不可用: {msg}"
        ts = time.time()
        EAMS_CACHE.update({"ts": ts, "error": msg})
        _write_json_cache(_eams_cache_file(), {"ts": ts, "error": msg})
        return [], msg


def _format_term(semester: str) -> str:
    # EAMS strSemester like 202620272 => 2026-2027 学年 第2学期 (YYYY + YYYY + term)
    s = re.sub(r"\D", "", semester or "")
    if len(s) >= 9:
        start = s[:4]
        end = s[4:8]
        term = s[8:] or "?"
        return f"{start}-{end} 学年第{term}学期"
    return semester or "未知学期"


def _coursebench_offerings(query: str) -> dict:
    """Read CourseBench DB for per-semester teacher history and aggregate score."""
    db = HOME / ".agents" / "skills" / "shanghaitech-senior" / "data" / "coursebench.db"
    if not db.exists():
        return {"ok": False, "error": f"未找到 CourseBench 数据库 {db}", "semesters": [], "teachers": []}
    q = (query or "").strip()
    con = sqlite3.connect(str(db))
    con.row_factory = sqlite3.Row
    try:
        cur = con.cursor()
        row = cur.execute(
            "select * from courses where code = ? collate nocase or name = ? collate nocase "
            "or name like ? limit 1",
            (q, q, f"%{q}%"),
        ).fetchone()
        if not row:
            return {"ok": True, "course": None, "semesters": [], "teachers": []}
        cid = row["id"]
        rows = cur.execute(
            "select semester, teacher_name, count(*) as n from comments where course_id = ? "
            "group by semester, teacher_name order by semester desc",
            (cid,),
        ).fetchall()
        sem_map: dict = {}
        teacher_counts: dict = {}
        for r in rows:
            sem = str(r["semester"])
            tea = (r["teacher_name"] or "").strip()
            entry = sem_map.setdefault(sem, {"semester": sem, "teachers": [], "comments": 0})
            entry["teachers"].append({"name": tea, "count": r["n"]})
            entry["comments"] += r["n"]
            if tea and tea != "其他":
                teacher_counts[tea] = teacher_counts.get(tea, 0) + r["n"]
        semesters = sorted(sem_map.values(), key=lambda x: x["semester"], reverse=True)
        return {
            "ok": True,
            "course": {
                "code": row["code"],
                "name": row["name"],
                "institute": row["institute"],
                "credit": row["credit"],
                "scores": {
                    "quality": row["score_quality"],
                    "workload": row["score_workload"],
                    "difficulty": row["score_difficulty"],
                    "grade": row["score_grade"],
                },
                "comment_num": row["comment_num"],
                "teachers": row["teachers"],
                "latest_semester": row["latest_semester"],
            },
            "semesters": semesters,
            "teachers": sorted(
                [{"name": k, "count": v} for k, v in teacher_counts.items()],
                key=lambda x: (-x["count"], x["name"]),
            ),
        }
    finally:
        con.close()


def cmd_offerings(query: str) -> None:
    q = (query or "").strip()
    if not q:
        _emit({"ok": False, "error": "缺少课程代码或课程名"})
        return
    q_low = q.lower()
    result = {
        "ok": True,
        "query": q,
        "coursebench": _coursebench_offerings(q),
        "elrc": {"ok": False, "courses": [], "error": "", "scope": []},
        "eams": {"ok": False, "lessons": [], "error": "", "semester": ""},
    }

    # --- ELRC: scan recent academic years for matching courses (disk-cached 6h) ---
    years = ["2026-2027", "2025-2026", "2024-2025", "2023-2024", "2022-2023"]
    semesters = ["秋季", "春季", "夏季"]
    elrc_all: list[dict] | None = None
    elrc_errors: list[str] = []

    elrc_disk = _read_json_cache(_elrc_cache_file())
    if isinstance(elrc_disk.get("courses"), list) and (time.time() - float(elrc_disk.get("ts") or 0.0)) < ELRC_CACHE_SECONDS:
        elrc_all = elrc_disk["courses"]
    elif ELRC_SCRIPTS.exists():
        if str(ELRC_SCRIPTS) not in sys.path:
            sys.path.insert(0, str(ELRC_SCRIPTS))
        try:
            import elrc_common as elrc  # type: ignore
        except Exception as exc:  # noqa: BLE001
            result["elrc"]["error"] = f"无法加载 shanghaitech-elrc: {exc}"
            elrc = None

        if elrc is not None:
            class _Args:
                cookies_db = None
                no_probe = False
            try:
                ck = elrc.require_cookies(_Args())
            except BaseException as exc:  # SystemExit
                result["elrc"]["error"] = str(exc) or type(exc).__name__
            else:
                collected = []
                for year in years:
                    for sem in semesters:
                        try:
                            courses = elrc.course_list(ck, year, sem)
                        except BaseException as exc:  # noqa: BLE001
                            err_s = str(exc)
                            elrc_errors.append(f"{year} {sem}: {err_s}")
                            # 会话失效或网络中断时立即止损，避免把剩余学期全撞一遍
                            if any(k in err_s for k in ("401", "403", "登录", "冻结", "timeout")):
                                break
                            continue
                        for c in courses or []:
                            code = str(c.get("courseNumber") or "")
                            name = str(c.get("courseName") or "")
                            teachers = []
                            for t in c.get("teacherList") or []:
                                if isinstance(t, dict):
                                    tv = t.get("value") or t.get("userName")
                                    if tv:
                                        teachers.append(str(tv))
                            collected.append(
                                {
                                    "schoolYear": year,
                                    "semester": sem,
                                    "courseNumber": code,
                                    "courseName": name,
                                    "teachers": teachers,
                                    "classroomNumber": c.get("classroomNumber") or "",
                                    "id": c.get("id"),
                                    "courseId": c.get("courseId"),
                                }
                            )
                    else:
                        continue
                    break
                elrc_all = collected
                if collected:
                    _write_json_cache(_elrc_cache_file(), {"ts": time.time(), "courses": collected})
    else:
        result["elrc"]["error"] = f"未找到 {ELRC_SCRIPTS}"

    if elrc_all is not None:
        matched = []
        for item in elrc_all:
            hay = f"{item['courseNumber']} {item['courseName']} {','.join(item['teachers'])}".lower()
            if q_low in hay:
                matched.append(item)
        seen = set()
        uniq = []
        for m in matched:
            key = (m["schoolYear"], m["semester"], m["courseNumber"], ",".join(m["teachers"]))
            if key in seen:
                continue
            seen.add(key)
            uniq.append(m)
        uniq.sort(key=lambda x: (x["schoolYear"], {"春季": 2, "夏季": 3, "秋季": 1}.get(x["semester"], 0)), reverse=True)
        result["elrc"] = {
            "ok": not bool(elrc_errors and not uniq),
            "courses": uniq,
            "error": "; ".join(elrc_errors[:3]),
            "scope": [f"{y}" for y in years],
        }

    # --- EAMS current election term lessonJSONs ---
    lessons, eams_err = _fetch_eams_lessons()
    if lessons:
        matched_lessons = []
        for les in lessons:
            hay = f"{les.get('no','')} {les.get('code','')} {les.get('name','')} {les.get('teachers','')}".lower()
            if q_low in hay:
                matched_lessons.append(les)
        result["eams"] = {
            "ok": True,
            "lessons": matched_lessons,
            "error": "",
            "semester": _format_term(matched_lessons[0].get("strSemester")) if matched_lessons else _format_term(lessons[0].get("strSemester") if lessons else ""),
        }
    else:
        result["eams"] = {"ok": False, "lessons": [], "error": eams_err or "无选课数据", "semester": ""}

    _emit(result)


# ---------------- CourseBench detailed reviews ----------------

def cmd_reviews(payload_json: str) -> None:
    try:
        args = json.loads(payload_json) if payload_json.startswith("{") else {"query": payload_json}
    except Exception:
        args = {"query": payload_json}
    q = str(args.get("query") or "").strip()
    teacher_filter = str(args.get("teacher") or "").strip()
    limit = max(1, min(20, int(args.get("limit") or 10)))

    if not q:
        _emit({"ok": False, "error": "缺少课程代码或课程名"})
        return

    db = HOME / ".agents" / "skills" / "shanghaitech-senior" / "data" / "coursebench.db"
    if not db.exists():
        _emit({"ok": False, "error": f"未找到 CourseBench 数据库 {db}"})
        return

    con = sqlite3.connect(str(db))
    con.row_factory = sqlite3.Row
    try:
        cur = con.cursor()
        # Normalize queries like "CS274A.01 自然语言处理" or "EE142 基础信息论"
        code_m = re.search(r"\b([A-Za-z]{2,}\d{3,4}[A-Za-z]?)(?:\.\d+)?\b", q)
        extracted_code = code_m.group(1) if code_m else ""
        cleaned_name = re.sub(r"\b[A-Za-z]{2,}\d{3,4}[A-Za-z]?(?:\.\d+)?\b", "", q).strip(" -—·()（）【】")

        course = None
        candidates = []
        if extracted_code:
            course = cur.execute(
                "select * from courses where code = ? collate nocase limit 1",
                (extracted_code,),
            ).fetchone()
        if not course:
            course = cur.execute(
                "select * from courses where code = ? collate nocase or name = ? collate nocase limit 1",
                (q, q),
            ).fetchone()
        if not course and cleaned_name:
            course = cur.execute(
                "select * from courses where name = ? collate nocase limit 1",
                (cleaned_name,),
            ).fetchone()
        if not course:
            search_key = cleaned_name or extracted_code or q
            matches = cur.execute(
                "select * from courses where code like ? or name like ? or (code || ' ' || name) like ? "
                "order by comment_num desc limit 8",
                (f"%{search_key}%", f"%{search_key}%", f"%{q}%"),
            ).fetchall()
            if matches:
                course = matches[0]
                candidates = [{"code": r["code"], "name": r["name"], "comments": r["comment_num"]} for r in matches[1:]]
        if not course:
            _emit({"ok": False, "error": f"CourseBench 中未找到与「{q}」匹配的课程"})
            return

        cid = course["id"]
        teacher_stats_rows = cur.execute(
            "select coalesce(nullif(trim(teacher_name), ''), '未标注') as tea, "
            "count(*) as n, "
            "round(avg(score_quality), 2) as q, "
            "round(avg(score_workload), 2) as w, "
            "round(avg(score_difficulty), 2) as d, "
            "round(avg(score_grade), 2) as g, "
            "max(semester) as latest_sem "
            "from comments where course_id = ? group by tea order by n desc, latest_sem desc",
            (cid,),
        ).fetchall()

        params: list = [cid]
        where_tea = ""
        if teacher_filter:
            where_tea = " and teacher_name like ?"
            params.append(f"%{teacher_filter}%")
        params.append(limit)

        comment_rows = cur.execute(
            f"select teacher_name, title, content, semester, score_quality, score_workload, "
            f"score_difficulty, score_grade, like_count, dislike_count "
            f"from comments where course_id = ?{where_tea} "
            f"order by semester desc, like_count desc, id desc limit ?",
            params,
        ).fetchall()

        def _fmt_sem(s: int | None) -> str:
            if not s:
                return ""
            st = str(s)
            if len(st) == 6:
                yr, term = st[:4], st[4:]
                tname = {"01": "秋", "02": "春", "03": "夏"}.get(term, term)
                return f"{yr}{tname}"
            return st

        lines = [
            f"【CourseBench 课程评价：{course['code']} {course['name']}】",
            f"- 开课单位：{course['institute'] or '未知'} | 学分：{course['credit']} | 总评价数：{course['comment_num']} | 链接：https://coursebench.org/course/{cid}",
            f"- 综合评分（满分5分，分数越高越友好/越好）：教学质量 {course['score_quality']:.2f} | 课业负担(越高越轻松) {course['score_workload']:.2f} | 考核难度(越高越简单) {course['score_difficulty']:.2f} | 给分优劣 {course['score_grade']:.2f}",
        ]
        if candidates:
            others = "、".join(f"{c['code']} {c['name']}({c['comments']}评)" for c in candidates[:5])
            lines.append(f"- 其他相近匹配：{others}")

        if teacher_stats_rows:
            lines.append("")
            lines.append("【按授课教师拆分评分】")
            for r in teacher_stats_rows[:12]:
                lines.append(
                    f"- {r['tea']}（{r['n']}评，最近 {_fmt_sem(r['latest_sem'])}）：质量 {r['q']} / 负担 {r['w']} / 难度 {r['d']} / 给分 {r['g']}"
                )

        if comment_rows:
            lines.append("")
            title_extra = f"（筛选教师：{teacher_filter}）" if teacher_filter else ""
            lines.append(f"【精选学生评语{title_extra}（按最新/高赞展示 {len(comment_rows)} 条）】")
            for idx, r in enumerate(comment_rows, 1):
                sem = _fmt_sem(r["semester"])
                tea = (r["teacher_name"] or "未标注").strip()
                title = (r["title"] or "").strip()
                body = re.sub(r"\s+", " ", (r["content"] or "").strip())
                if len(body) > 420:
                    body = body[:420] + "…"
                likes = f"👍{r['like_count']}" if r["like_count"] else ""
                dislikes = f" 👎{r['dislike_count']}" if r["dislike_count"] else ""
                header = f"{idx}. [{sem} · {tea}] 质{r['score_quality']}/负{r['score_workload']}/难{r['score_difficulty']}/分{r['score_grade']} {likes}{dislikes}".strip()
                if title:
                    header += f" — {title}"
                lines.append(header)
                lines.append(f"   {body}")
        else:
            lines.append("")
            lines.append(f"【学生评语】未找到匹配评语{f'（教师={teacher_filter}）' if teacher_filter else ''}。")

        _emit(
            {
                "ok": True,
                "course": dict(course),
                "teacherStats": [dict(r) for r in teacher_stats_rows],
                "reviewCount": len(comment_rows),
                "text": "\n".join(lines),
            }
        )
    finally:
        con.close()


# ---------------- Semester course catalog search ----------------

def _week_day_match(day_filter: str, arrange: list[dict]) -> bool:
    if not day_filter:
        return True
    norm = day_filter.strip()
    aliases = {
        "1": "周一", "一": "周一", "星期一": "周一", "mon": "周一",
        "2": "周二", "二": "周二", "星期二": "周二", "tue": "周二",
        "3": "周三", "三": "周三", "星期三": "周三", "wed": "周三",
        "4": "周四", "四": "周四", "星期四": "周四", "thu": "周四",
        "5": "周五", "五": "周五", "星期五": "周五", "fri": "周五",
        "6": "周六", "六": "周六", "星期六": "周六", "sat": "周六",
        "7": "周日", "日": "周日", "天": "周日", "星期日": "周日", "sun": "周日",
    }
    target = aliases.get(norm.lower(), norm)
    return any(target in (a.get("weekDay") or "") for a in arrange)


def cmd_semester_courses(payload_json: str) -> None:
    try:
        args = json.loads(payload_json) if payload_json.startswith("{") else {"query": payload_json}
    except Exception:
        args = {"query": payload_json}

    q = str(args.get("query") or "").strip().lower()
    dept = str(args.get("department") or "").strip().lower()
    ctype = str(args.get("courseType") or "").strip().lower()
    teacher = str(args.get("teacher") or "").strip().lower()
    weekday = str(args.get("weekday") or "").strip()
    code_prefix = str(args.get("codePrefix") or "").strip().lower()
    only_available = bool(args.get("onlyAvailable"))
    min_credits = args.get("minCredits")
    max_credits = args.get("maxCredits")
    limit = max(1, min(60, int(args.get("limit") or 25)))

    lessons, eams_err = _fetch_eams_lessons()
    if not lessons:
        _emit({"ok": False, "error": eams_err or "当前未获取到本学期 EAMS 选课列表"})
        return

    semester_label = _format_term(lessons[0].get("strSemester") or "")
    matched = []
    for les in lessons:
        if q:
            hay = " ".join(
                str(les.get(k) or "")
                for k in ("no", "code", "name", "teachers", "courseTypeName", "teachDepartName", "remark", "teachClassName")
            ).lower()
            if not all(tok in hay for tok in q.split()):
                continue
        if code_prefix:
            code_l = str(les.get("code") or les.get("no") or "").lower()
            if not code_l.startswith(code_prefix):
                continue
        if dept and dept not in str(les.get("teachDepartName") or "").lower():
            continue
        if ctype and ctype not in str(les.get("courseTypeName") or "").lower():
            continue
        if teacher and teacher not in str(les.get("teachers") or "").lower():
            continue
        if weekday and not _week_day_match(weekday, les.get("arrange") or []):
            continue
        if min_credits is not None and float(les.get("credits") or 0) < float(min_credits):
            continue
        if max_credits is not None and float(les.get("credits") or 0) > float(max_credits):
            continue
        if only_available:
            try:
                bl = int(les.get("bstdLimit") or 0) + int(les.get("ystdLimit") or 0)
                bc = int(les.get("bstdCount") or 0) + int(les.get("ystdCount") or 0)
                if bl > 0 and bc >= bl:
                    continue
            except ValueError:
                pass
        matched.append(les)

    # Also attach quick CourseBench ratings if db exists
    cb_scores: dict[str, str] = {}
    db = HOME / ".agents" / "skills" / "shanghaitech-senior" / "data" / "coursebench.db"
    if db.exists() and matched:
        try:
            con = sqlite3.connect(str(db))
            con.row_factory = sqlite3.Row
            codes = list({str(l.get("code") or "").upper() for l in matched[:limit] if l.get("code")})
            if codes:
                placeholders = ",".join("?" for _ in codes)
                for row in con.execute(
                    f"select upper(code) as c, score_quality, score_workload, score_grade, comment_num "
                    f"from courses where upper(code) in ({placeholders})",
                    codes,
                ):
                    cb_scores[row["c"]] = (
                        f"CB 质{row['score_quality']}/负{row['score_workload']}/分{row['score_grade']}({row['comment_num']}评)"
                    )
            con.close()
        except Exception:
            pass

    lines = [
        f"【EAMS 本学期开课检索 · {semester_label}】共 {len(lessons)} 个教学班，命中 {len(matched)} 个（展示前 {min(len(matched), limit)} 个）"
    ]
    if not matched:
        # Help the caller know available departments/types
        sample_types = sorted({str(l.get("courseTypeName") or "") for l in lessons if l.get("courseTypeName")})[:15]
        lines.append("未命中任何教学班。当前轮次常见课程类别：" + "、".join(sample_types))
    else:
        for les in matched[:limit]:
            arrange = "；".join(
                f"{a['weekDay']} 第{a['startUnit']}-{a['endUnit']}节({a['startTime']}-{a['endTime']}) {a.get('rooms', '')} [{a.get('week', '')}]"
                for a in (les.get("arrange") or [])
            ) or "未排课"
            cap = f"{les.get('bstdCount') or '?'}/{les.get('bstdLimit') or '?'}"
            cb = cb_scores.get(str(les.get("code") or "").upper(), "")
            cb_part = f" | {cb}" if cb else ""
            if les.get("elected"):
                status_tag = "（已选）" if not les.get("preElect") else "（预选已提交）"
            else:
                status_tag = ""
            extra = []
            if les.get("preRequirement"):
                extra.append(f"先修:{les['preRequirement']}")
            if les.get("remark"):
                extra.append(f"备注:{les['remark']}")
            extra_part = f" | {'; '.join(extra)}" if extra else ""
            lines.append(
                f"- {les['no']} {les['name']}{status_tag}（{les['credits']}学分）| 教师:{les['teachers'] or '未知'} | 类别:{les['courseTypeName'] or '未标'} | 院系:{les['teachDepartName'] or ''} | 人数:{cap} | 时间:{arrange}{cb_part}{extra_part}"
            )

    _emit(
        {
            "ok": True,
            "semester": semester_label,
            "total": len(lessons),
            "matchedCount": len(matched),
            "lessons": matched[:limit],
            "text": "\n".join(lines),
        }
    )


# ---------------- Course attribution & personal plan comparison ----------------

CS_2025_DIRECTIONS = {
    "计算机图形与视觉方向": {"codes": {"CS172", "CS171", "CS182"}, "names": {"计算机视觉I", "计算机图形学I", "机器学习引论"}},
    "机器人与自动化方向": {"codes": {"EE111", "EE160", "CS182"}, "names": {"电路基础", "控制原理", "机器学习引论"}},
    "软件与系统方向": {"codes": {"CS131", "CS120", "CS132", "CS160"}, "names": {"编译原理", "计算机网络", "软件工程"}},
    "数据科学方向": {"codes": {"SI152", "CS150", "CS182"}, "names": {"数值最优化", "数据库", "机器学习引论"}},
    "计算机通信方向": {"codes": {"EE140", "CS120", "SI151"}, "names": {"通信原理", "计算机网络", "凸优化及其在信息科学中的应用"}},
    "计算数学方向": {"codes": {"CS182", "SI152"}, "names": {"计算科学与工程", "机器学习引论", "数值最优化"}},
    "人工智能方向": {"codes": {"CS181", "CS182", "CS280"}, "names": {"人工智能I", "机器学习引论", "深度学习"}},
}

CROSS_COLLEGE_PREFIXES = ("CHEM", "MSE", "PHYS", "SP", "BIO", "BME", "SL", "MATH")


def _infer_curriculum_attribution(code: str, name: str, course_type: str = "", dept: str = "", plan_category: str = "") -> list[str]:
    """Infer where a course belongs in 2025 SIST CS curriculum."""
    code_u = (code or "").upper().split(".")[0]
    name_s = (name or "").strip()
    hints: list[str] = []

    if plan_category and plan_category != "未分类":
        hints.append(f"EAMS个人计划归属: {plan_category}")
    if course_type and course_type != plan_category:
        hints.append(f"EAMS默认类别(全校标签): {course_type}")

    # Mandatory / restricted checks for 2025 CS
    if code_u in ("CS100", "CS101", "CS110", "CS110P", "SI199"):
        hints.append("2025 CS 专业必修")
    elif code_u in ("EE111", "EE111L", "EE150", "EE150L"):
        hints.append("2025 CS 专业限选（EE111+L / EE150+L 二选一，多修计入本学科选修34分）")
    elif code_u in ("CS130", "CS181"):
        hints.append("2025 CS 专业限选（CS130 / CS181 二选一，多修计入本学科选修34分）")

    matched_dirs = []
    for dname, spec in CS_2025_DIRECTIONS.items():
        if (code_u and code_u in spec["codes"]) or (name_s and name_s in spec["names"]):
            matched_dirs.append(dname)
    if matched_dirs:
        hints.append("2025 CS 专业方向必修命中: " + "、".join(matched_dirs))

    if code_u.startswith("CS") or code_u.startswith("SI"):
        if not any("专业必修" in h for h in hints):
            hints.append("2025 CS 本学科选修 / 专业任选（信息学院 CS/SI）")
    elif code_u.startswith("EE"):
        hints.append("2025 CS 跨学科选修（信息学院 EE 开头，缺口3学分；超出计任选）")
    elif any(code_u.startswith(p) for p in CROSS_COLLEGE_PREFIXES):
        hints.append("2025 CS 跨学院选修候选（物质/生命/生医工/数学所本科专业课，需与其它模块不重复）")
    elif code_u.startswith("GEPE") or code_u.startswith("CLPE"):
        hints.append("人文社科通识 · 大学体育模块（体育基础/专项/兴趣）")
    elif code_u.startswith("MT") or code_u.startswith("GESS"):
        hints.append("人文社科通识 · 思政理论课（必修或思政选修）")
    elif code_u.startswith("GEHA") or code_u.startswith("CLGE"):
        hints.append("人文社科通识课程群候选（写作/文明经典导读/创意与艺术/创新创业等，以EAMS归属为准）")
    elif code_u.startswith("ECON") or code_u.startswith("MGT") or "创管" in dept:
        hints.append("创新创业课程群 / 任选课候选（具体以EAMS个人培养方案归属为准）")

    return hints


def cmd_plan_match(payload_json: str) -> None:
    try:
        args = json.loads(payload_json) if payload_json.startswith("{") else {"courses": [payload_json]}
    except Exception:
        args = {"courses": [payload_json]}

    raw_courses = args.get("courses")
    if isinstance(raw_courses, str):
        queries = [x.strip() for x in re.split(r"[,，;；\n]+", raw_courses) if x.strip()]
    elif isinstance(raw_courses, list):
        queries = [x for x in raw_courses if x]
    else:
        queries = []

    if not PLAN_HTML.exists():
        _emit({"ok": False, "error": f"未找到计划完成情况文件 {PLAN_HTML}，请先打开 EAMS「培养方案」页同步"})
        return

    _refresh_plan_html_if_stale()
    parsed = _parse_plan_completion_html(PLAN_HTML)
    taken_by_code = {c["code"].upper(): c for c in parsed.get("courses", [])}
    taken_by_name = {c["name"]: c for c in parsed.get("courses", [])}
    lessons, _ = _fetch_eams_lessons()

    lines = [
        f"【课程归属与个人计划完成情况比对（基于 {parsed.get('fileUpdatedAt', '')} 的 EAMS 计划完成情况）】",
        f"- 当前进度：完成学分 {parsed['summary'].get('completedCredits', 0)} / {parsed['summary'].get('requiredCredits', 0)}（GPA {parsed['summary'].get('gpa', '')}）",
    ]

    # Summarize actionable gaps briefly
    gap_briefs = []
    for g in parsed.get("gaps", []):
        if g["level"] >= 2 and g["missingCredits"] > 0:
            gap_briefs.append(f"{g['title']}(缺{g['missingCredits']}分)")
    if gap_briefs:
        lines.append("- 当前主要缺口：" + "、".join(gap_briefs[:16]))

    if not queries:
        lines.append("")
        lines.append(_format_plan_audit_text(parsed))
        _emit({"ok": True, "text": "\n".join(lines), "data": parsed})
        return

    lines.append("")
    lines.append("【逐门课程归属与缺口比对】")
    results = []
    for item in queries:
        if isinstance(item, dict):
            q_code = str(item.get("code") or item.get("no") or "").split(".")[0].strip()
            q_name = str(item.get("name") or "").strip()
            q_cat = str(item.get("category") or "").strip()
            q_ctype = str(item.get("sourceCourseTypeName") or item.get("courseTypeName") or "").strip()
            q_dept = str(item.get("dept") or item.get("teachDepartName") or "").strip()
            q_credits = item.get("credits")
            q_plan_matches = item.get("planMatches") or []
            q_label = f"{q_code} {q_name}".strip()
        else:
            q_str = str(item).strip()
            q_code = q_str.split(".")[0].upper() if re.match(r"^[A-Za-z]{2,}\d+", q_str) else ""
            q_name = "" if q_code else q_str
            q_cat = ""
            q_ctype = ""
            q_dept = ""
            q_credits = None
            q_plan_matches = []
            q_label = q_str

        # Enrich from EAMS lessonJSONs if available
        matched_lessons = []
        if lessons:
            q_low = (q_code or q_name or q_label).lower()
            for les in lessons:
                if q_code and str(les.get("code") or "").upper() == q_code.upper():
                    matched_lessons.append(les)
                elif not q_code and q_low and (q_low in str(les.get("name") or "").lower() or q_low in str(les.get("code") or "").lower()):
                    matched_lessons.append(les)
            if matched_lessons:
                first = matched_lessons[0]
                q_code = q_code or str(first.get("code") or "")
                q_name = q_name or str(first.get("name") or "")
                q_ctype = q_ctype or str(first.get("courseTypeName") or "")
                q_dept = q_dept or str(first.get("teachDepartName") or "")
                if q_credits is None or q_credits == 0:
                    q_credits = first.get("credits")

        # Check personal taken / in-progress status
        taken = taken_by_code.get(q_code.upper()) if q_code else None
        if not taken and q_name:
            taken = taken_by_name.get(q_name)
        if not taken and q_name:
            for c in parsed.get("courses", []):
                if q_name in c["name"]:
                    taken = c
                    break

        hints = _infer_curriculum_attribution(q_code, q_name, q_ctype, q_dept, q_cat)
        if q_plan_matches:
            hints.insert(0, "BetterEAMS 识别缺口命中: " + "、".join(q_plan_matches))

        # Match against parsed unfulfilled gap modules.
        # Avoid false-matching global EAMS courseTypeName (e.g. an EE course marked 专业限选 for EE majors)
        # onto CS's 专业限选 unless plan_category or CS curriculum hints say so.
        matched_gaps = []
        non_generic_ctype = q_ctype if (q_ctype and q_ctype not in ("专业必修", "专业限选", "专业选修", "专业方向必修")) else ""
        search_text = " ".join(
            [
                q_cat,
                non_generic_ctype,
                " ".join(h for h in hints if not h.startswith("EAMS默认类别")),
                " ".join(q_plan_matches),
            ]
        )
        for g in parsed.get("gaps", []):
            if g["level"] < 2:
                continue
            # Direct course code/name match in missingCourses
            if any(
                (q_code and mc["code"].upper() == q_code.upper()) or (q_name and q_name in mc["name"])
                for mc in g.get("missingCourses", [])
            ):
                matched_gaps.append(f"{g['title']}（必修缺口，缺{g['missingCredits']}分）")
                continue
            # Keyword match on module title
            key_title = re.sub(r"^(?:\([一二三四五六七八九十]+\)|\d+(?:\.\d+)*)\s*", "", g["title"]).strip()
            if key_title and len(key_title) >= 2 and key_title in search_text:
                matched_gaps.append(f"{g['title']}（缺{g['missingCredits']}分）")

        status_str = (
            f"个人计划中【{taken['status']}】（成绩:{taken['grade']}，归属:{taken['modulePath']}）"
            if taken
            else "个人计划中【尚未修读】"
        )
        sem_str = (
            f"本学期开课 {len(matched_lessons)} 个班（教师: {'/'.join(sorted({l['teachers'] for l in matched_lessons if l.get('teachers')}))}）"
            if matched_lessons
            else ("本学期未查到开课教学班" if lessons else "未获取本学期开课表")
        )
        lines.append(
            f"- {q_code or '?'} {q_name or q_label}"
            + (f"（{q_credits}学分）" if q_credits else "")
            + f"\n  · 修读状态：{status_str}"
            + f"\n  · 归属判定：{'；'.join(hints) if hints else '未匹配固定模块（可能计入任意选修课）'}"
            + (f"\n  · 可填补缺口：{'、'.join(dict.fromkeys(matched_gaps))}" if matched_gaps else "")
            + f"\n  · 本学期开课：{sem_str}"
        )
        results.append(
            {
                "code": q_code,
                "name": q_name,
                "taken": taken,
                "hints": hints,
                "matchedGaps": list(dict.fromkeys(matched_gaps)),
                "offeringCount": len(matched_lessons),
            }
        )

    _emit({"ok": True, "text": "\n".join(lines), "results": results})


def main() -> int:
    if len(sys.argv) < 2:
        _emit({"ok": False, "error": "usage: ai_context.py <agenda|course|audit|classroom|acmoj|offerings|reviews|semester|plan_match> [arg]"})
        return 2
    command = sys.argv[1]
    if command == "agenda":
        cmd_agenda()
    elif command == "course" and len(sys.argv) >= 3:
        cmd_course(sys.argv[2])
    elif command == "audit":
        cmd_audit()
    elif command == "classroom" and len(sys.argv) >= 3:
        cmd_classroom(sys.argv[2])
    elif command == "acmoj":
        cmd_acmoj()
    elif command == "offerings" and len(sys.argv) >= 3:
        cmd_offerings(sys.argv[2])
    elif command == "reviews" and len(sys.argv) >= 3:
        cmd_reviews(sys.argv[2])
    elif command == "semester" and len(sys.argv) >= 3:
        cmd_semester_courses(sys.argv[2])
    elif command == "plan_match" and len(sys.argv) >= 3:
        cmd_plan_match(sys.argv[2])
    else:
        _emit({"ok": False, "error": f"unknown command: {command}"})
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
