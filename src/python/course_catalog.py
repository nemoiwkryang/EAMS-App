#!/usr/bin/env python3
"""构建某学期的课程目录 catalog_<year>-<term>.json（如 catalog_2026-2027-2.json）。

数据来源（教务 datasync，会话自动走 ELRC 的浏览器 cookie / TechPie TGT 级联）：
  0. /learn/shanghai/tech/get/course            课程中心全量 -> 收集所有课程代码（共享缓存 all_codes.txt）
  1. /shanghaitechdatasync/datasync/bksCourseHistory/?course_id=<code>
                                                 开课历史 -> 取出该 semester+semester_code 的记录
  2. /shanghaitechdatasync/datasync/bksCourse/?semester=<year>&term=<term>&course_no=<.NN>&course_id=<id>
                                                 单班详情 -> 学分 / 学时 / 课程类别 / 是否有大纲
  3. /shanghaitechdatasync/datasync/bksCourseTimeTable/?semester=<year>&term=<term>&course_no=<.NN>&times=1
                                                 完整排课（星期 / 节次 / 周次 / 教室 / 教师）

用法：
  python3 course_catalog.py --semester 2026-2027-2
  python3 course_catalog.py --semester 2026-2027-2 --refresh
  python3 course_catalog.py --semester 2026-2027-2 --out <dir>
"""
import argparse
import concurrent.futures as cf
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse as up

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_DIR = os.path.join(HERE, ".cache")
ELRC_SCRIPTS = os.path.expanduser("~/.agents/skills/shanghaitech-elrc/scripts")
DEFAULT_SEMESTER = "2026-2027-2"

DAY_NAMES = {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}
SEASON_LABEL = {"1": "秋季", "2": "春季", "3": "夏季"}
# 浦东校区作息（与 EAMS / 统一平台一致）
PERIOD_MINUTES = [
    None,
    (8 * 60 + 15, 9 * 60), (9 * 60 + 10, 9 * 60 + 55),
    (10 * 60 + 15, 11 * 60), (11 * 60 + 10, 11 * 60 + 55),
    (13 * 60, 13 * 60 + 45), (13 * 60 + 55, 14 * 60 + 40),
    (15 * 60, 15 * 60 + 45), (15 * 60 + 55, 16 * 60 + 40),
    (16 * 60 + 50, 17 * 60 + 35), (18 * 60, 18 * 60 + 45),
    (18 * 60 + 55, 19 * 60 + 40), (19 * 60 + 50, 20 * 60 + 35),
    (20 * 60 + 45, 21 * 60 + 30),
]


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def parse_semester(value):
    """'2026-2027-2' -> ('2026-2027', '2')"""
    m = re.fullmatch(r"(\d{4}-\d{4})-([1-3])", str(value or "").strip())
    if not m:
        sys.exit(f"学期格式应为 YYYY-YYYY-N（N=1/2/3），收到: {value!r}")
    return m.group(1), m.group(2)


def cache_name(prefix, semester, ext="json"):
    return f"sem_{semester}_{prefix}.{ext}"


def make_cookie_getter():
    sys.path.insert(0, ELRC_SCRIPTS)
    import elrc_common as ec  # noqa: E402

    class _Args:
        cookies_db = None

    cookie = ec.require_cookies(_Args())
    base, referer = ec.BASE, ec.REFERER

    def get(path, timeout=30):
        r = subprocess.run(
            ["curl", "-sS", "-k", "--max-time", str(timeout),
             "-H", f"Cookie: {cookie}", "-e", referer, base + path],
            capture_output=True, text=True)
        return r.stdout

    return get


def cache_save(name, data):
    os.makedirs(CACHE_DIR, exist_ok=True)
    p = os.path.join(CACHE_DIR, name)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, p)
    return p


def cache_load(name):
    p = os.path.join(CACHE_DIR, name)
    if not os.path.isfile(p):
        return None
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def load_or_fetch_codes(get):
    """课程中心全量分页，收集所有课程代码（去掉 .NN 课序号）。跨学期共享缓存。"""
    cached = cache_load("all_codes.json")
    if isinstance(cached, list) and cached:
        return cached
    first = _fetch_center_page(get, 1)
    total = (first or {}).get("total") or 0
    pages = max(1, (total + 99) // 100)
    codes = set()
    for c in (first or {}).get("results") or []:
        k = _code_of(c)
        if k:
            codes.add(k)
    if pages > 1:
        with cf.ThreadPoolExecutor(max_workers=10) as ex:
            for data in ex.map(lambda pg: _fetch_center_page(get, pg), range(2, pages + 1)):
                for c in (data or {}).get("results") or []:
                    k = _code_of(c)
                    if k:
                        codes.add(k)
    out = sorted(codes)
    cache_save("all_codes.json", out)
    return out


def _fetch_center_page(get, page):
    q = up.urlencode({"page": page, "size": 100})
    out = get("/learn/shanghai/tech/get/course?" + q)
    try:
        return (json.loads(out).get("data") or {})
    except Exception:
        return None


def _code_of(c):
    cn = c.get("courseNumber") or c.get("classTeaching") or ""
    cn = str(cn).strip()
    return cn.split(".")[0] if cn else ""


def scan_history(get, codes):
    """逐课程代码抓开课历史，按 'YYYY-YYYY-N' 分组。失败会重试，避免漏课。"""
    def one(code):
        for attempt in range(3):
            out = get("/shanghaitechdatasync/datasync/bksCourseHistory/?" + up.urlencode({"course_id": code}))
            try:
                return json.loads(out).get("extend_message") or []
            except Exception:
                time.sleep(0.6 * (attempt + 1))
        log(f"      [warn] {code} 开课历史抓取失败（重试 3 次）")
        return []

    hist = {}
    with cf.ThreadPoolExecutor(max_workers=10) as ex:
        for em in ex.map(one, codes):
            for x in em:
                key = f'{x.get("semester")}-{x.get("semester_code")}'
                hist.setdefault(key, []).append(x)
    # 每个学期内按教学班 id 去重，并按课号排序
    out = {}
    for key, recs in hist.items():
        uniq = {}
        for r in recs:
            uniq[str(r.get("id"))] = r
        out[key] = sorted(uniq.values(), key=lambda x: x.get("shtech_coursenumber") or "")
    return out


def records_for_semester(get, semester, refresh=False):
    """该学期的开课记录。优先读 all_history.json（全学期共享），没有再联网扫描。"""
    hist = None if refresh else cache_load("all_history.json")
    if hist is None:
        t0 = time.time()
        codes = load_or_fetch_codes(get)
        log(f"[1/3] 扫描开课历史（{len(codes)} 个课程代码，全部学期）...")
        hist = scan_history(get, codes)
        log(f"      得到 {len(hist)} 个学期 ({time.time() - t0:.1f}s)")
        cache_save("all_history.json", hist)
    return hist.get(semester) or []


def fetch_details(get, records, year, term):
    """单班详情：学分 / 学时 / 课程类别 / 英文名。"""
    def one(r):
        sec, cid = r.get("shtech_coursenumber"), r.get("id")
        q = up.urlencode({"semester": year, "term": term, "course_no": sec, "course_id": cid})
        out = get("/shanghaitechdatasync/datasync/bksCourse/?" + q)
        try:
            em = json.loads(out).get("extend_message") or {}
        except Exception:
            em = {}
        kc = em.get("JwPkKcxxBk_instance") or {}
        return sec, {
            "credits": kc.get("credits"),
            "class_hour": kc.get("class_hour"),
            "category": kc.get("course_category"),
            "en_name": kc.get("course_en_name"),
            "has_syllabus": bool(em.get("jxdg_instance")),
        }

    details = {}
    with cf.ThreadPoolExecutor(max_workers=10) as ex:
        for sec, d in ex.map(one, records):
            details[sec] = d
    return details


def fetch_timetable(get, records, year, term):
    """完整排课（一个班多行：多次课 / 多周次 / 分组）。"""
    def one(r):
        sec = r.get("shtech_coursenumber")
        q = up.urlencode({"semester": year, "term": term, "course_no": sec, "times": "1"})
        out = get("/shanghaitechdatasync/datasync/bksCourseTimeTable/?" + q)
        try:
            return json.loads(out).get("extend_message") or []
        except Exception:
            return []

    rows = []
    with cf.ThreadPoolExecutor(max_workers=10) as ex:
        for chunk in ex.map(one, records):
            rows.extend(chunk)
    return rows


def compress_weeks(weeks):
    """[1,2,3,4,6,7] -> '1-4,6-7'"""
    if not weeks:
        return ""
    weeks = sorted(set(int(w) for w in weeks))
    out, start, prev = [], weeks[0], weeks[0]
    for w in weeks[1:]:
        if w == prev + 1:
            prev = w
            continue
        out.append(f"{start}-{prev}" if start != prev else str(start))
        start = prev = w
    out.append(f"{start}-{prev}" if start != prev else str(start))
    return ",".join(out)


def clock(unit, which):
    if unit is None:
        return ""
    rng = PERIOD_MINUTES[unit] if 0 < unit < len(PERIOD_MINUTES) else None
    if not rng:
        return ""
    m = rng[0 if which == "start" else 1]
    return f"{m // 60:02d}:{m % 60:02d}"


def build_catalog(records, details, timetable_rows, semester):
    by_sec_rows = {}
    for row in timetable_rows:
        by_sec_rows.setdefault(row.get("shtech_coursenumber"), []).append(row)

    lessons = []
    for r in records:
        sec = r.get("shtech_coursenumber")
        code = r.get("course_code") or (sec or "").split(".")[0]
        d = details.get(sec) or {}
        hist_weeks = [i + 1 for i, c in enumerate(str(r.get("times") or "")) if c == "1"]
        schedules = []
        seen = set()
        for row in by_sec_rows.get(sec, []):
            wd = int(row.get("day_of_week") or 0)
            su, eu = int(row.get("slot_start") or 0), int(row.get("slot_stop") or 0)
            weeks = [int(x) for x in str(row.get("times") or "").split(",") if str(x).strip()]
            teacher = row.get("teacher_name") or ""
            # 同一时段/教室可能有多位老师各自的分组（SI100B 实验室等），teacher 必须进 key
            key = (wd, su, eu, tuple(weeks), row.get("area_name"), teacher)
            if key in seen:
                continue
            seen.add(key)
            schedules.append({
                "day": wd,
                "dayName": DAY_NAMES.get(wd, f"周{wd}"),
                "startUnit": su,
                "endUnit": eu,
                "weeks": weeks,
                "weeksDigest": compress_weeks(weeks),
                "room": row.get("area_name") or "",
                "teacher": teacher,
                "startTime": clock(su, "start"),
                "endTime": clock(eu, "end"),
            })
        # 若 timetable 没返回任何行，用开课历史那一行兜底
        if not schedules and r.get("day_of_week"):
            wd = int(r.get("day_of_week") or 0)
            su, eu = int(r.get("slot_start") or 0), int(r.get("slot_stop") or 0)
            schedules.append({
                "day": wd, "dayName": DAY_NAMES.get(wd, f"周{wd}"), "startUnit": su, "endUnit": eu,
                "weeks": hist_weeks, "weeksDigest": compress_weeks(hist_weeks),
                "room": r.get("area_name") or "", "teacher": r.get("teacher_name") or "",
                "startTime": clock(su, "start"), "endTime": clock(eu, "end"),
            })
        teacher_names = set()
        for t in ([s.get("teacher") for s in schedules] + [r.get("teacher_name")]):
            for part in str(t or "").replace("，", ",").split(","):
                part = part.strip()
                if part:
                    teacher_names.add(part)
        teachers = sorted(teacher_names)
        schedules.sort(key=lambda x: (x["day"] or 99, x["startUnit"] or 99, x["endUnit"] or 99, x["weeksDigest"]))
        try:
            credits = float(d.get("credits")) if d.get("credits") else 0.0
        except ValueError:
            credits = 0.0
        lessons.append({
            "id": str(r.get("id") or ""),
            "no": sec,
            "code": code,
            "name": r.get("course_name") or "",
            "enName": d.get("en_name") or "",
            "credits": credits,
            "classHour": d.get("class_hour") or d.get("hours") or "",
            "category": d.get("category") or "",
            "college": r.get("college_name") or "",
            "collegeCode": r.get("college") or "",
            "teachers": teachers,
            "schedules": schedules,
            "syllabusAvailable": d.get("has_syllabus") is True,
            "semester": semester,
        })
    lessons.sort(key=lambda x: (x["code"], x["no"]))
    year, term = parse_semester(semester)
    return {
        "semester": semester,
        "semesterLabel": f"{year} {SEASON_LABEL.get(term, term)}",
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "source": "shanghaitechdatasync",
        "lessonCount": len(lessons),
        "lessons": lessons,
    }


def ensure_semester_data(get, semester, refresh=False):
    """确保该学期的 records / details / timetable 都已缓存。"""
    year, term = parse_semester(semester)
    records = None if refresh else cache_load(cache_name("records", semester))
    details = None if refresh else cache_load(cache_name("details", semester))
    timetable = None if refresh else cache_load(cache_name("timetable", semester))

    if records is None:
        records = records_for_semester(get, semester, refresh)
        log(f"      {semester}: {len(records)} 个教学班")
    if details is None:
        t0 = time.time()
        log(f"[2/3] 拉取单班详情（学分/类别）...")
        details = fetch_details(get, records, year, term)
        log(f"      {len(details)} 个 ({time.time() - t0:.1f}s)")
        cache_save(cache_name("details", semester), details)
    if timetable is None:
        t0 = time.time()
        log(f"[3/3] 拉取完整排课（星期/节次/周次/教室）...")
        timetable = fetch_timetable(get, records, year, term)
        log(f"      {len(timetable)} 行 ({time.time() - t0:.1f}s)")
        cache_save(cache_name("timetable", semester), timetable)
    return records, details, timetable


def list_semesters(scan_if_missing=True):
    """列出有开课记录的学期（从 all_history.json；缺失时先联网扫描一次）。"""
    hist = cache_load("all_history.json")
    if not hist and scan_if_missing:
        try:
            get = make_cookie_getter()
            codes = load_or_fetch_codes(get)
            t0 = time.time()
            log(f"[list] 扫描开课历史（{len(codes)} 个课程代码，首次需约 1 分钟）...")
            hist = scan_history(get, codes)
            log(f"       得到 {len(hist)} 个学期 ({time.time() - t0:.1f}s)")
            cache_save("all_history.json", hist)
        except SystemExit as e:
            log(f"[list] 扫描失败: {e}")
            return []
        except Exception as e:  # noqa: BLE001
            log(f"[list] 扫描失败: {e}")
            return []
    hist = hist or {}
    out = []
    for key in sorted(hist.keys(), reverse=True):
        year, term = parse_semester(key) if re.fullmatch(r"\d{4}-\d{4}-[1-3]", key) else (key, "")
        out.append({
            "semester": key,
            "year": year,
            "term": term,
            "label": f"{year} {SEASON_LABEL.get(term, term)}".strip(),
            "lessonCount": len(hist.get(key) or []),
        })
    return out


def main():
    ap = argparse.ArgumentParser(description="构建某学期的课程目录")
    ap.add_argument("--semester", default=DEFAULT_SEMESTER, help="学期，如 2026-2027-2（默认 2026-2027-2）")
    ap.add_argument("--refresh", action="store_true", help="忽略缓存，强制联网重抓")
    ap.add_argument("--out", help="输出目录（默认 data/ 在项目根下）")
    ap.add_argument("--list", action="store_true", help="列出可用的学期（JSON）")
    args = ap.parse_args()

    if args.list:
        print(json.dumps(list_semesters(), ensure_ascii=False))
        return

    semester = args.semester.strip()
    year, term = parse_semester(semester)

    records = None if args.refresh else cache_load(cache_name("records", semester))
    details = None if args.refresh else cache_load(cache_name("details", semester))
    timetable = None if args.refresh else cache_load(cache_name("timetable", semester))
    if records is None or details is None or timetable is None:
        get = make_cookie_getter()
        records, details, timetable = ensure_semester_data(get, semester, refresh=args.refresh)
        cache_save(cache_name("records", semester), records)

    catalog = build_catalog(records, details, timetable, semester)
    out_dir = args.out or os.path.join(HERE, "..", "..", "data")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"catalog_{semester}.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, indent=1)
    sched_rows = sum(len(x["schedules"]) for x in catalog["lessons"])
    print(f"写出 {out_path}")
    print(f"  {catalog['lessonCount']} 个教学班，{sched_rows} 条排课记录")


if __name__ == "__main__":
    main()
