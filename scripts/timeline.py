"""把按首播季存储的作品补成可跨季检索的放送时间轴。

一次性从 Bangumi Archive 的 episode.jsonlines 初始化历史。日常只刷新近期条目，
已结束的正片日期随季度归档转入 seasons.json。所有文件仍属于同一份版本 1 清单。
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timedelta
from pathlib import Path

from airdates import Days, read_dump, refresh
from bake_season import BD_CACHE, JST, OUT_DIR, bgm_id_and_sites, corrected_begin, parse_bd_time
from formats import BD_TYPES, cadence
from build_live import drop_empty, ms, text

FIRST = datetime(2014, 1, 1, tzinfo=JST)


def load(path: Path):
    return json.loads(path.read_bytes())


def row(v) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def lines(data: dict) -> str:
    return ",\n".join(f'"{k}":{row(data[k])}' for k in sorted(data, key=int))


def write_history(path: Path, index: dict) -> None:
    head = {k: v for k, v in index.items() if k != "timeline"}
    output = row(head)[:-1] + ',\n"timeline":{\n' + lines(index["timeline"]) + '\n}}\n'
    path.write_text(output, encoding="utf-8", newline="\n")


def write_live(path: Path, data: dict) -> None:
    head = {k: v for k, v in data.items() if k not in ("items", "calendar", "subjects", "episodes")}
    chunks = [row(head)[1:-1]] if head else []
    for key in ("items", "calendar"):
        chunks.append(f'"{key}":[\n' + ",\n".join(map(row, data[key])) + '\n]')
    for key in ("subjects", "episodes"):
        chunks.append(f'"{key}":{{\n' + lines(data.get(key, {})) + '\n}')
    path.write_text('{' + ",\n".join(chunks) + '}\n', encoding="utf-8", newline="\n")


def metadata(dataset: dict, enh: dict, archived: dict, now: datetime) -> dict[int, dict]:
    """补齐 2014 年前首播仍在放送、遗漏归档和已变更的常规档位。"""
    result = {}
    for it in dataset["items"]:
        if it.get("type") not in BD_TYPES:
            continue
        sid, sites = bgm_id_and_sites(it, dataset.get("siteMeta", {}))
        begin = parse_bd_time(it.get("begin"))
        end = parse_bd_time(it.get("end"))
        if not sid or not begin:
            continue
        actual = corrected_begin(begin, sid, enh.get("begin"))
        if actual > now + timedelta(days=120):
            continue
        parts = (it.get("broadcast") or "").split("/")
        at = parse_bd_time(parts[1]) if len(parts) == 3 else None
        lang = it.get("lang") or "ja"
        item = {
            "begin": ms(actual), "bdType": it["type"], **cadence(it.get("broadcast")),
            "region": "ja" if lang == "ja" else "cn" if lang.startswith("zh") else "xx",
        }
        if end and end >= actual:
            item["end"] = ms(end)
        if at and at != begin:
            item["broadcastAt"] = ms(at + (actual - begin))
        if sid not in archived:
            name = text(it["title"])
            names = it.get("titleTranslate") or {}
            item.update(nameJp=name, nameCn=text((names.get("zh-Hans") or [name])[0]), sites=sites)
            if end and end < FIRST:
                # 首个完整归档之前仅留时间、编号、标题等必要资料，供补番与历史检索使用。
                item.pop("sites")
                item["legacy"] = True
            elif it.get("officialSite"):
                item["officialSite"] = it["officialSite"]
        result[sid] = item
    return result


def targets(live: dict, enh: dict, now: datetime) -> set[int]:
    # 已播完两周以内的条目再校对一次，避免过早冻结最终话。
    dates = {x["bgmId"] for x in live["items"] if not x["end"] or x["end"] >= ms(now - timedelta(days=14))}
    dates.update(x["id"] for x in live["calendar"])
    dates.update(x["id"] for x in (enh.get("upcoming") or {}).get("shows", []))
    return dates


def remember_calendar(live: dict, index: dict, enh: dict, now: datetime) -> dict:
    """保存日历和前瞻独有的标题。来源换季后，保留的逐集日期仍能对应到作品。"""
    kept = dict(live.get("supplement", {}))
    ids = {v["bgmId"] for v in live["items"]}
    marked = enh.get("regions") or {}
    for show in live["calendar"]:
        sid = show["id"]
        key = str(sid)
        if sid in ids or key in index.get("timeline", {}):
            continue
        extra = live["subjects"].get(key, {})
        region = marked.get(key)
        kept[key] = drop_empty({
            "nameCn": show.get("nameCn") or show["name"], "nameJp": show["name"],
            "image": show.get("image") or extra.get("i"), "score": show.get("score"),
            "ratingTotal": show.get("total"), "rank": show.get("rank"), "epsTotal": extra.get("e"),
            "firstAirDate": extra.get("d"), "airWeekdayJst": show.get("weekday"),
            "platform": extra.get("platform"), "taggedFormat": extra.get("taggedFormat"),
            "region": "unknown" if region in (None, "ja?") else region,
        })
    preview = enh.get("upcoming") or {}
    for show in preview.get("shows", []):
        sid = show["id"]
        key = str(sid)
        if (sid in ids or key in index.get("timeline", {})
                or not (show.get("title") or show.get("titleJp"))):
            continue
        extra = live["subjects"].get(key, {})
        kept[key] = {**kept.get(key, {}), **drop_empty({
            "nameCn": show.get("title") or show.get("titleJp"), "nameJp": show.get("titleJp") or show.get("title"),
            "firstAirDate": show.get("startDate") or extra.get("d"), "airWeekdayJst": show.get("dayOfWeek"),
            "officialSite": show.get("official"), "lineupSeason": preview["season"], "region": "ja",
            "platform": extra.get("platform"), "taggedFormat": extra.get("taggedFormat"),
            "tags": show.get("tags"), "sourceType": show.get("sourceType"),
            "image": extra.get("i"), "epsTotal": extra.get("e"),
        })}
    return kept


def existing(index: dict, live: dict) -> dict[int, Days]:
    dates = {int(k): v["dates"] for k, v in index.get("timeline", {}).items() if v.get("dates")}
    dates.update({int(k): v for k, v in live.get("episodes", {}).items()})
    return dates


def recent_dates(index: dict, saved: dict[int, Days], active: set[int]) -> dict[int, Days]:
    # 历史作品复播后取得的增量也要保留，直到下一次归档包含完整的新日期。
    history = {int(k): v.get("dates") for k, v in index["timeline"].items()}
    return {k: v for k, v in saved.items() if k in active or history.get(k) != v}


def compile_history(root: Path, index: dict, live: dict, enh: dict, dataset: dict,
                    now: datetime, archive: Path | None, active: set[int]) -> dict[int, Days]:
    shows = {}
    for season in sorted(index["seasons"]):
        for s in load(root / f"season-{season}.json")["shows"]:
            shows[s["id"]] = season
    timeline = {int(k): v for k, v in index.get("timeline", {}).items()}
    timeline.update({int(k): v for k, v in live.pop("supplement", {}).items()})
    meta = metadata(dataset, enh, shows, now)
    saved = existing(index, live)
    if archive:
        imported = read_dump(archive, set(shows) | set(meta) | active)
        if not imported or len(imported) < len(shows) * 0.7:
            raise ValueError("正片归档不完整")
        # 归档可能比最近一次 API 快照旧。
        saved = {**imported, **saved}
        index["episodeArchive"] = archive.name
    for sid in sorted(set(shows) | set(meta) | set(timeline)):
        item = dict(meta.get(sid, timeline.get(sid, {})))
        if sid in shows:
            item["pack"] = shows[sid]
        if sid not in active and saved.get(sid):
            item["dates"] = saved[sid]
        else:
            item.pop("dates", None)
        timeline[sid] = item
    index["timeline"] = timeline
    print(f"时间轴 {len(timeline)} 部，归档中 {len(shows)} 部，逐集日期 {sum(bool(d) for x in saved.values() for d in x)} 条")
    return saved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Bangumi Archive ZIP，仅初始化或手动补录时需要")
    parser.add_argument("--freeze", action="store_true", help="换季时更新作品索引并转存已完结排期")
    parser.add_argument("--refresh", action="store_true", help="匿名查询近期正片日期")
    args = parser.parse_args()
    live = load(OUT_DIR / "live.json")
    index = load(OUT_DIR / "seasons.json")
    enh = load(OUT_DIR / "enhance.json")
    now = datetime.fromisoformat(live["generated_at"]).astimezone(JST)
    active = targets(live, enh, now)
    live["supplement"] = remember_calendar(live, index, enh, now)
    freeze = args.freeze or args.archive or not index.get("timeline")
    if freeze:
        saved = compile_history(OUT_DIR, index, live, enh, load(BD_CACHE), now, args.archive, active)
    else:
        saved = existing(index, live)
    if args.refresh:
        saved.update(refresh(sorted(active), saved, now.date().isoformat()))
    # 两次换季归档之间，即使作品退出 calendar，也要保留它在本季已播出的章节。
    live["episodes"] = recent_dates(index, saved, active)
    write_live(OUT_DIR / "live.json", live)
    if freeze:
        if args.archive:
            from lineup import compile_lineup, save_lineup
            data = compile_lineup(args.archive, load(BD_CACHE), {int(k) for k in index["timeline"]} | active, now)
            # 2.1 曾给仅出现在当周 calendar 的条目写入抓取季度，不能将它当作正式新番表。
            preview = {s["id"] for s in (enh.get("upcoming") or {}).get("shows", [])}
            for sid, item in index["timeline"].items():
                if ("lineupSeason" in item and sid not in preview and not item.get("pack")
                        and not data["entries"].get(sid, {}).get("lineupSeason")
                        and not any(item.get(k) for k in ("officialSite", "sourceType", "tags"))):
                    item.pop("lineupSeason")
            save_lineup(OUT_DIR / "lineup.json", data)
        write_history(OUT_DIR / "seasons.json", index)


if __name__ == "__main__":
    main()
