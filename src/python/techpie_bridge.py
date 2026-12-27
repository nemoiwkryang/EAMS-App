#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TechPie credential bridge for BetterEAMS Desktop.

Reads TechPie's stored campus session from gnome-keyring (via the installed
techpie_session module when available, with a self-contained fallback) and
outputs verified EAMS + CAS cookies as JSON for Electron's session jar.

Security: Never prints or logs cookie values or keyring secrets to stderr or
persistent files; `--cookies` emits JSON strictly on stdout for the parent
Electron process to consume in memory.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests
import secretstorage

API_BASE = "https://techpie.geekpie.club/api"
KEYRING_ACCOUNT = "com.example.techpie.secureStorage"
DEFAULT_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
EAMS_PROBE_URL = "https://eams.shanghaitech.edu.cn/eams/stdDetail.action"
CAS_DOMAIN = "ids.shanghaitech.edu.cn"
EAMS_DOMAIN = "eams.shanghaitech.edu.cn"
COOKIE_ATTR_NAMES = {
    "max-age",
    "path",
    "expires",
    "domain",
    "secure",
    "httponly",
    "samesite",
    "version",
}
TIMEOUT = 30

SKILL_SCRIPTS_DIR = Path.home() / ".agents/skills/shanghaitech-updates/scripts"


class BridgeError(RuntimeError):
    """Actionable credential-chain failure without exposing secret material."""


def _load_techpie_session_module():
    candidates = []
    env_dir = os.environ.get("TECHPIE_SESSION_DIR")
    if env_dir:
        candidates.append(Path(env_dir))
    candidates.append(SKILL_SCRIPTS_DIR)

    for directory in candidates:
        module_path = directory / "techpie_session.py"
        if module_path.is_file():
            dir_str = str(directory)
            if dir_str not in sys.path:
                sys.path.insert(0, dir_str)
            import techpie_session  # type: ignore

            return techpie_session
    return None


def _fallback_read_blob() -> dict[str, Any]:
    bus = secretstorage.dbus_init()
    coll = secretstorage.get_default_collection(bus)
    if coll.is_locked():
        raise BridgeError("gnome-keyring Login 集合已锁定——请先解锁桌面密钥环")
    for item in coll.get_all_items():
        if item.get_attributes().get("account") == KEYRING_ACCOUNT:
            return json.loads(item.get_secret().decode())
    raise BridgeError("keyring 中未找到 TechPie 凭据（请确认已在本机 TechPie 登录并绑定 eGate）")


def _fallback_seed_jar(session: requests.Session, jar: str) -> None:
    for part in jar.split(";"):
        part = part.strip()
        if "=" not in part:
            continue
        name, value = part.split("=", 1)
        name = name.strip()
        if not name or name.lower() in COOKIE_ATTR_NAMES:
            continue
        domain = CAS_DOMAIN if name.upper() == "CASTGC" else EAMS_DOMAIN
        session.cookies.set(name, value, domain=domain, path="/")


def _fallback_post_api(path: str, payload: dict[str, Any]) -> requests.Response:
    return requests.post(
        f"{API_BASE}/{path}",
        json=payload,
        headers={
            "Content-Type": "application/json; charset=UTF-8",
            "User-Agent": DEFAULT_UA,
        },
        timeout=TIMEOUT,
    )


def _fallback_open_eams() -> tuple[requests.Session, dict[str, str], str]:
    blob = _fallback_read_blob()
    cpdaily_raw = blob.get("third_party_cpdaily")
    if not cpdaily_raw:
        raise BridgeError("TechPie 未绑定 cpdaily/eGate 凭据")
    cpdaily = json.loads(cpdaily_raw) if isinstance(cpdaily_raw, str) else cpdaily_raw
    raw = cpdaily.get("raw") or {}
    tgc = raw.get("tgc", "")

    session = requests.Session()
    session.headers["User-Agent"] = DEFAULT_UA

    jar = blob.get("derived_cookie_eams", "")
    if jar:
        _fallback_seed_jar(session, jar)
        r = session.get(EAMS_PROBE_URL, timeout=TIMEOUT)
        if "姓名" in r.text:
            return session, {
                "name": str(cpdaily.get("name") or ""),
                "sid": str(cpdaily.get("sid") or ""),
            }, "direct"

    if not tgc:
        raise BridgeError("TechPie cpdaily 缺少 tgc——请在 TechPie 中重新绑定 eGate")

    r = _fallback_post_api("auth/third-party/eams", {"tgc": tgc})
    if r.status_code == 401:
        r_renew = _fallback_post_api(
            "auth/renew",
            {
                "sessionToken": raw.get("sessionToken", ""),
                "tgc": tgc,
                "userId": raw.get("userId", ""),
                "tenantId": raw.get("tenantId", ""),
            },
        )
        if r_renew.status_code != 200 or r_renew.json().get("success") is not True:
            raise BridgeError("TechPie cpdaily 会话已失效——请在 TechPie 桌面端重新绑定 eGate")
        tgc = r_renew.json().get("tgc") or tgc
        r = _fallback_post_api("auth/third-party/eams", {"tgc": tgc})

    if r.status_code != 200 or r.json().get("success") is not True:
        raise BridgeError(f"铸造 EAMS 会话失败（HTTP {r.status_code}）")

    new_jar = (r.json().get("data") or {}).get("token", "")
    if not new_jar:
        raise BridgeError("TechPie 后端未返回 EAMS cookie")

    session = requests.Session()
    session.headers["User-Agent"] = DEFAULT_UA
    _fallback_seed_jar(session, new_jar)
    r_probe = session.get(EAMS_PROBE_URL, timeout=TIMEOUT)
    if "姓名" not in r_probe.text:
        raise BridgeError(f"EAMS 会话验证失败（HTTP {r_probe.status_code}）")

    return session, {
        "name": str(cpdaily.get("name") or ""),
        "sid": str(cpdaily.get("sid") or ""),
    }, "minted"


def _open_eams_session(force_refresh: bool) -> tuple[requests.Session, dict[str, str], str, str]:
    tp = _load_techpie_session_module()
    if tp is None:
        session, student, mode = _fallback_open_eams()
        return session, student, mode, DEFAULT_UA

    try:
        if force_refresh:
            tp.refresh()
        session = tp.eams()
        student = {"name": "", "sid": ""}
        try:
            cp = tp.cpdaily()
            student = {
                "name": str(cp.get("name") or ""),
                "sid": str(cp.get("sid") or ""),
            }
        except Exception:
            pass
        ua = getattr(tp, "UA", DEFAULT_UA)
        return session, student, "techpie_session", ua
    except Exception as exc:
        raise BridgeError(str(exc)) from exc


def _serialize_cookies(session: requests.Session) -> list[dict[str, Any]]:
    cookies: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()

    for cookie in session.cookies:
        name = (cookie.name or "").strip()
        if not name or name.lower() in COOKIE_ATTR_NAMES:
            continue

        raw_domain = (cookie.domain or "").strip().lower()
        host = raw_domain.lstrip(".")
        if not host or not (host == "shanghaitech.edu.cn" or host.endswith(".shanghaitech.edu.cn")):
            # Skip public-suffix / unrelated cookies (e.g. .edu.cn) that Chromium rejects.
            continue
        path = cookie.path or "/"
        if not path.startswith("/"):
            path = "/" + path

        key = (name, raw_domain, path)
        if key in seen:
            continue
        seen.add(key)

        item: dict[str, Any] = {
            "url": f"https://{host}{path}",
            "name": name,
            "value": cookie.value or "",
            "path": path,
            "secure": bool(cookie.secure),
            "httpOnly": False,
        }
        # Preserve explicit domain cookies (leading dot); keep host-only cookies host-only.
        if raw_domain.startswith("."):
            item["domain"] = raw_domain

        if cookie.expires is not None:
            try:
                item["expirationDate"] = float(cookie.expires)
            except (TypeError, ValueError):
                pass

        cookies.append(item)

    return cookies


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Export verified TechPie EAMS cookies.")
    parser.add_argument("--check", action="store_true", help="Verify session without printing cookies.")
    parser.add_argument("--force-refresh", action="store_true", help="Re-read keyring before probing.")
    args = parser.parse_args(argv)

    try:
        session, student, mode, user_agent = _open_eams_session(force_refresh=args.force_refresh)
        cookies = _serialize_cookies(session)
        if not cookies:
            raise BridgeError("未从 TechPie 会话获取到有效 EAMS/CAS cookie")

        payload: dict[str, Any] = {
            "ok": True,
            "mode": mode,
            "student": student,
            "userAgent": user_agent,
            "cookieCount": len(cookies),
        }
        if not args.check:
            payload["cookies"] = cookies
        print(json.dumps(payload, ensure_ascii=False))
        return 0
    except BridgeError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{exc.__class__.__name__}: {exc}"}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
