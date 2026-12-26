"""检查公开课表的完整性，生成桌面更新清单。"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from hashlib import sha256

from bake_season import OUT_DIR, JST, season_start

SEASON = re.compile(r"\d{4}(?:01|04|07|10)")


def validate_rows(rows: list, key: str) -> None:
    ids = [row.get(key) if isinstance(row, dict) else None for row in rows]
    if not ids or any(type(i) is not int or not 0 < i <= 9_999_999_999 for i in ids) or len(ids) != len(set(ids)):
        raise ValueError(f"无效或重复的 {key}")


def premiere(ms: int) -> datetime:
    # 长期放送的作品可能早于 1970 年，Windows 的 fromtimestamp 不接受负值。
    if type(ms) is not int:
        raise ValueError("首播时间须以毫秒表示")
    try:
        return datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=ms)
    except OverflowError as exc:
        raise ValueError("首播日期超出范围") from exc


def build(root: Path = OUT_DIR) -> dict:
    def load(name):
        return json.loads((root / name).read_bytes())

    live, enh = load("live.json"), load("enhance.json")
    seasons = load("seasons.json")["seasons"]
    if sorted(set(seasons), reverse=True) != seasons or not seasons:
        raise ValueError("季度清单缺失、重复或顺序异常")
    files = ["live.json", "enhance.json", "seasons.json"]
    for season in seasons:
        if not SEASON.fullmatch(season):
            raise ValueError(season)
        filename = f"season-{season}.json"
        pack = load(filename)
        if pack["season"] != season:
            raise ValueError(filename)
        validate_rows(pack["shows"], "id")
        files.append(filename)
    if len(files) - 3 != len(list(root.glob("season-*.json"))):
        raise ValueError("存在未列入索引的归档")
    validate_rows(live["items"], "bgmId")
    validate_rows(live["calendar"], "id")
    for group in (live["subjects"], enh["entries"]):
        if not isinstance(group, dict) or any(not re.fullmatch(r"[1-9][0-9]{0,9}", k) for k in group):
            raise ValueError("条目编号无效")
    if min(len(live[k]) for k in ("calendar", "items", "subjects")) < 50 or len(enh["entries"]) < 50:
        raise ValueError("公开数据量异常")
    stamp = datetime.strptime(live["generated_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).astimezone(JST)
    month = ((stamp.month - 1) // 3 + 1) * 3 + 1
    season = f"{stamp.year + int(month > 12)}{(month - 1) % 12 + 1:02d}"
    start = season_start(season)
    bd, conflicts = set(), []
    for item in live["items"]:
        sid = item["bgmId"]
        begin = premiere(item["begin"])
        if start - timedelta(days=14) <= begin < start + timedelta(days=75):
            bd.add(sid)
        official = live["subjects"].get(str(sid), {}).get("d")
        if not official:
            continue
        official = date.fromisoformat(official)
        day = (begin.astimezone(JST) - timedelta(hours=5)).date()
        if 360 <= abs((day - official).days) <= 372:
            conflicts.append({"id": sid, "begin": str(day), "bangumi": str(official)})
    up = enh.get("upcoming") or {}
    if up:
        if not SEASON.fullmatch(str(up.get("season", ""))):
            raise ValueError("季度表季号无效")
        validate_rows(up.get("shows", []), "id")
        if not isinstance(up.get("pending", []), list) or any(not isinstance(x, str) for x in up.get("pending", [])):
            raise ValueError("待核对列表无效")
    extra = up.get("shows", []) if up.get("season") == season else []
    yuc = {s["id"] for s in extra}
    pending = up.get("pending", []) if extra else []
    if pending or conflicts:
        print(f"::warning::待核对 {len(pending)} 个编号及 {len(conflicts)} 个首播日期")
    report = dict(season=season, bangumiData=len(bd), yuc=len(yuc), union=len(bd | yuc),
                  yucOnly=sorted(yuc - bd), bdOnly=sorted(bd - yuc), conflicts=conflicts, pending=pending)
    manifest = dict(version=1, generated=live["generated_at"], report=report,
                    files={f: sha256((root / f).read_bytes()).hexdigest() for f in files})
    print(f"归档 {len(seasons)} 季。{season} 两个来源分别为 {len(bd)}、{len(yuc)} 部，合并为 {len(bd | yuc)} 部。")
    return manifest


if __name__ == "__main__":
    catalog = build()
    target = OUT_DIR / "catalog.json"
    if "--check" in sys.argv:
        if json.loads(target.read_bytes()) != catalog:
            sys.exit("清单与公开数据不一致，请执行 python scripts/catalog.py")
    else:
        target.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
