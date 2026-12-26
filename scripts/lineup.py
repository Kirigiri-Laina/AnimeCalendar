"""从 Bangumi 公开归档提取作品类型、正片规模及缺漏的排期，不读取个人记录。"""
from __future__ import annotations

import json
import re
import zipfile
from datetime import datetime, timedelta
from pathlib import Path

from airdates import airdate, read_dump
from bake_season import JST, ROOT, bgm_id_and_sites, parse_bd_time
from build_live import NOT_GENRE, SOURCE
from formats import BD_TYPES, cadence, platform, tagged_format
from mark_region import META_REGION

MAX_BYTES = 5_000_000


def archived_premiere(item: dict, match: dict, season: str) -> bool:
    """旧表的 long_run 混有已完结的新番。仅接受两份首播日期吻合的季末场次。"""
    if (item.get("span_type") != "long_run" or match.get("matched_by") not in ("exact_zh", "exact_ja")
            or match.get("type") not in ("tv", "web") or not isinstance(match.get("begin"), str)):
        return False
    begin = parse_bd_time(match["begin"])
    label = re.match(r"^(\d{1,2})/(\d{1,2})(?!\d)", item.get("broadcast_text") or "")
    if not begin or not begin.tzinfo or not label:
        return False
    start = datetime.strptime(season, "%Y%m").replace(tzinfo=JST)
    if not start - timedelta(days=14) <= begin < start:
        return False
    local = begin.astimezone(JST)
    # 日本深夜档可以写成前一天的 24～28 点。
    dates = [local, local - timedelta(days=1)] if local.hour < 5 else [local]
    return any((dt.month, dt.day) == (int(label[1]), int(label[2])) for dt in dates)


def announced_seasons(folder: Path) -> dict[int, str]:
    """仅采信明确列为当季新作的条目，避免把归档包的两周重叠窗口误当成所属季。"""
    hints: dict[int, set[str]] = {}
    for path in sorted(folder.glob("????Q?.aligned.json")):
        pack = json.loads(path.read_bytes())
        season = str(pack.get("season", ""))
        if not re.fullmatch(r"\d{4}(?:01|04|07|10)", season):
            continue
        for item in pack.get("shows", []):
            match = item.get("bangumi") or {}
            sid = str(match.get("id") or "")
            explicit = (item.get("span_type") in ("seasonal", "streaming")
                        and match.get("matched_by") not in ("fuzzy", "ai"))
            if sid.isdecimal() and (explicit or archived_premiere(item, match, season)):
                hints.setdefault(int(sid), set()).add(season)
    # 相邻季两次列为新作时，不用文件遍历顺序决定归属。
    return {sid: next(iter(seasons)) for sid, seasons in hints.items() if len(seasons) == 1}


def subject_info(raw: dict) -> dict:
    tags = raw.get("meta_tags") or []
    count = re.search(r"(?m)^\|\s*话数\s*=\s*(\d{1,4})\s*$", raw.get("infobox") or "")
    result = {"platform": platform(raw), "firstAirDate": airdate(raw.get("date")),
              "epsTotal": int(count[1]) if count else None}
    if not result["platform"]:
        result["taggedFormat"] = tagged_format(raw)
    region = "ja" if "日本" in tags else next((META_REGION[t] for t in tags if t in META_REGION), None)
    if region:
        result["region"] = region
    return {k: v for k, v in result.items() if v}


def compile_lineup(archive: Path, dataset: dict, existing: set[int], now: datetime) -> dict:
    through = (now.astimezone(JST) + timedelta(days=120)).date().isoformat()
    hints = announced_seasons(ROOT / "data")
    entries = {}
    for item in dataset["items"]:
        if item.get("type") not in BD_TYPES:
            continue
        sid, _ = bgm_id_and_sites(item, dataset.get("siteMeta", {}))
        begin = parse_bd_time(item.get("begin"))
        if not sid or not begin or begin.astimezone(JST).date().isoformat() > through:
            continue
        entries[sid] = {"bdType": item["type"], **cadence(item.get("broadcast"))}
        # 旧版在线快照未收录剧场版和 OVA，离线资料也须能独立定位到公开日。
        if item["type"] in ("movie", "ova"):
            entry = entries[sid]
            entry.update(nameJp=item["title"], firstAirDate=begin.astimezone(JST).date().isoformat())
            cn = (item.get("titleTranslate") or {}).get("zh-Hans")
            if cn and cn[0] != item["title"]:
                entry["nameCn"] = cn[0]
            end = parse_bd_time(item.get("end"))
            if end and end.astimezone(JST).date() == begin.astimezone(JST).date():
                entry["singleDay"] = True
    known = existing | set(entries)
    additions = set()
    with zipfile.ZipFile(archive) as z, z.open("subject.jsonlines") as stream:
        for line in stream:
            raw = json.loads(line)
            if raw.get("type") != 2:
                continue
            sid = raw["id"]
            info = subject_info(raw)
            if sid not in known:
                # TV、WEB 和其他作品延续原课表的收录范围，归档用于补齐条目资料。
                # 归档独有的电影、OVA、动态漫画很少出现在每周 calendar，按明确的公开日补录。
                if ((sid not in hints and info.get("platform") not in ("movie", "ova", "comic")) or
                        raw.get("nsfw") or not raw.get("name") or
                        not "2014-01-01" <= info.get("firstAirDate", "") <= through):
                    continue
                additions.add(sid)
                info["nameJp"] = raw["name"]
                if raw.get("name_cn") and raw["name_cn"] != raw["name"]:
                    info["nameCn"] = raw["name_cn"]
                info.setdefault("region", "unknown")
                tags = raw.get("meta_tags") or []
                genre = [t for t in tags if t not in NOT_GENRE and t not in SOURCE]
                if genre:
                    info["tags"] = genre
                source = next((SOURCE[t] for t in tags if t in SOURCE), None)
                if source:
                    info["sourceType"] = source
                if raw.get("score"):
                    info["score"] = raw["score"]
                    info["ratingTotal"] = sum((raw.get("score_details") or {}).values())
            entries.setdefault(sid, {}).update(info)
    for sid, key in hints.items():
        if sid in entries:
            entries[sid]["lineupSeason"] = key
    days = read_dump(archive, additions | {i for i, v in entries.items() if v.get("bdType") in ("movie", "ova")})
    for sid, entry in list(entries.items()):
        if (sid in additions and sid not in hints and entry.get("platform") != "movie"
                and sid not in days and entry.get("epsTotal") != 1):
            del entries[sid]
            continue
        records = days.get(sid)
        if records and records != [entry.get("firstAirDate")]:
            entry["dates"] = records
    return {"archive": archive.name, "entries": entries}


def save_lineup(path: Path, data: dict):
    entries = data["entries"]
    if len(entries) < 1000:
        raise ValueError("条目归档不完整")
    compact = lambda obj: json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    rows = ",\n".join(f'"{key}":{compact(entries[key])}' for key in sorted(entries, key=int))
    blob = ('{"archive":' + compact(data["archive"]) + ',"entries":{\n' + rows + '\n}}\n').encode()
    print(f"作品类型及补录 {len(entries)} 部，{len(blob):,} 字节")
    if len(blob) > MAX_BYTES:
        raise ValueError("补录数据超过客户端单文件上限")
    path.write_bytes(blob)
