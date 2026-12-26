"""Bangumi 公开正片日期。只取条目编号、集序和日期，归档与增量接口共用同一清洗规则。"""
from __future__ import annotations

import json
import re
import time
import urllib.error
import zipfile
from collections import defaultdict
from datetime import date
from pathlib import Path

from build_live import api_get

LIMIT = 100
MAX_EPISODES = 10000
MIN_INTERVAL = 0.55
Days = list[str | None]


def airdate(raw) -> str | None:
    # 部分老记录未补前导零。2099、月份、时长等值不能排进日历。
    if not isinstance(raw, str) or not re.fullmatch(r'\d{4}-\d{1,2}-\d{1,2}', raw):
        return None
    try:
        day = date(*map(int, raw.split("-")))
        return day.isoformat() if 1900 <= day.year < 2099 else None
    except ValueError:
        return None


def normalize(rows: list[tuple[int, str | None]]) -> Days:
    # 续作可能从 13、25 等编号起排。进度是本条目的正片序数，保留中间空位。
    valid = [(int(n), airdate(d)) for n, d in rows if type(n) in (int, float) and
             0 < n <= MAX_EPISODES and int(n) == n]
    if not valid:
        return []
    first = min(n for n, _ in valid)
    days: Days = [None] * (max(n for n, _ in valid) - first + 1)
    duplicates = set()
    for n, day in valid:
        if day is None:
            continue
        if days[n - first] and days[n - first] != day:
            duplicates.add(n)
        days[n - first] = day
    for n in duplicates:
        days[n - first] = None
    # 隔离明显的年份误填，不让错误日期延长整部作品的播出区间。
    seen = [(i, d) for i, d in enumerate(days) if d]
    for (i, a), (j, b), (_, c) in zip(seen, seen[1:], seen[2:]):
        if a <= c and not a <= b <= c:
            days[j] = None
    return days if any(days) else []


def read_dump(path: Path, ids: set[int]) -> dict[int, Days]:
    rows = defaultdict(list)
    with zipfile.ZipFile(path) as z, z.open("episode.jsonlines") as data:
        for raw in data:
            ep = json.loads(raw)
            if ep["type"] == 0 and ep["subject_id"] in ids:
                rows[ep["subject_id"]].append((ep.get("sort"), ep.get("airdate")))
    return {sid: days for sid, entries in rows.items() if (days := normalize(entries))}


def fetch_days(sid: int, get=api_get) -> Days:
    """整部作品的分页必须读完才交给调用方。"""
    rows = []
    total = None
    ids = set()
    while total is None or len(rows) < total:
        offset = len(rows)
        time.sleep(MIN_INTERVAL)
        page = get(f"/v0/episodes?subject_id={sid}&type=0&limit={LIMIT}&offset={offset}")
        if not isinstance(page, dict) or type(page.get("total")) is not int or not 0 <= page["total"] <= MAX_EPISODES:
            raise ValueError("正片总数异常")
        if total is not None and total != page["total"]:
            raise ValueError("分页期间集数发生变化")
        total = page["total"]
        data = page.get("data")
        if (not isinstance(data, list) or (not data and total) or page.get("offset", offset) != offset
                or len(data) > LIMIT or offset + len(data) > total):
            raise ValueError("正片分页不完整")
        for ep in data:
            if (not isinstance(ep, dict) or ep.get("subject_id") != sid or ep.get("type") != 0 or
                    type(ep.get("id")) is not int or ep["id"] in ids):
                raise ValueError("章节编号、条目或类型不符")
            ids.add(ep["id"])
            rows.append((ep.get("sort"), ep.get("airdate")))
    return normalize(rows)


def refresh(ids: list[int], previous: dict[int, Days], today: str, fetch=fetch_days) -> dict[int, Days]:
    """失败沿用整条旧记录。成功后保留已播日期，撤回改为未定的将来预告。"""
    results = {}
    failures = consecutive = 0
    for index, sid in enumerate(ids):
        try:
            days = fetch(sid)
            old = previous.get(sid, [])
            if days:
                if len(days) < len(old) and any(d and d < today for d in old[len(days):]):
                    raise ValueError("已放送的章节缺失")
                for i, day in enumerate(old[:len(days)]):
                    if day and day < today and not days[i]:
                        days[i] = day
                results[sid] = days
            consecutive = 0
        except (ValueError, OSError, KeyError, TypeError) as exc:
            failures += 1
            consecutive += 1
            print(f"::warning::正片 {sid} 读取失败，沿用快照 ({type(exc).__name__})")
            if (isinstance(exc, urllib.error.HTTPError) and exc.code in (403, 429)) or consecutive >= 6:
                print("::warning::接口限流或连续失败，剩余条目留待下次更新")
                break
        if (index + 1) % 25 == 0:
            print(f"正片日期 {index+1}/{len(ids)}", flush=True)
    print(f"取得 {len(results)} 部的正片日期，读取失败 {failures} 部")
    return results
