"""在允许的日期窗口内导入已匹配的季度表。未确定的编号只进入报告。"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import date, datetime
from pathlib import Path

import watch


def validate(data: dict) -> tuple[list[dict], list[str]]:
    matched, pending, seen = [], [], set()
    for show in data["shows"]:
        match = show.get("bangumi") or {}
        sid = str(match.get("id", ""))
        if (not re.fullmatch(r"[1-9][0-9]{0,9}", sid)
                or match.get("type", "tv") not in ("tv", "web", "ova", "movie")
                or match.get("matched_by", "human") not in ("human", "exact_zh", "exact_ja")):
            pending.append(show["title"])
            continue
        sid = int(sid)
        if sid in seen:
            raise ValueError(f"重复的 Bangumi 条目 {sid}，保留上次结果")
        seen.add(sid)
        matched.append(show)
    return matched, pending


def update(season: str, today: date, offline: bool) -> None:
    base = watch.ROOT / "data" / f"{season[:4]}Q{(int(season[4:]) - 1) // 3 + 1}.aligned.json"
    previous = json.loads(base.read_bytes()) if base.is_file() else {}
    # 新建的 CI 环境可能没有页面缓存。沿用同一自然日已经发布的资料。
    scraped = previous.get("scraped_at")
    if not offline and scraped and datetime.fromisoformat(scraped).astimezone(watch.JST).date() == today:
        print(f"[{season}] 今日已导入，沿用仓库中的季度表")
        return
    page, note = watch.fetch_page(season, today, offline)
    if not page:
        print(f"[{season}] {note}")
        return
    # 不向第三方模型发送数据。只自动接受确切匹配和已核实的编号。
    result = watch.import_season(season, page, offline=True, use_ai=False)
    data = result["data"]
    if str(data.get("season")) != season:
        raise ValueError(f"季度表与请求的季度 {season} 不符")
    matched, pending = validate(data)
    if len(matched) < max(watch.MIN_SHOWS, len(previous.get("shows", [])) * 0.85):
        raise ValueError(f"{season} 匹配数量异常，保留上次结果")
    allowed = ("title", "title_jp", "span_type", "start_date", "day_of_week", "time",
               "broadcast_text", "official_url", "source_type", "pv_url", "tags", "bangumi")
    data = {k: data[k] for k in ("season", "source", "source_url", "scraped_at") if k in data}
    data["shows"] = [{k: s[k] for k in allowed if s.get(k) is not None} for s in matched]
    data["pending"] = pending
    if previous.get("shows") == data["shows"] and previous.get("pending") == pending:
        data["scraped_at"] = previous["scraped_at"]
    if previous != data or json.loads(watch.ENHANCE.read_bytes()).get("upcoming", {}).get("season") != season:
        tmp = base.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        subprocess.run([sys.executable, str(Path(__file__).with_name("make_enhance.py")), str(tmp)], check=True)
        tmp.replace(base)
    print(f"[{season}] 已匹配 {len(matched)} 部，待确认 {len(pending)} 部")
    if pending:
        print("::warning::下列作品需要复核 Bangumi 编号 " + "、".join(pending))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--today", type=date.fromisoformat, default=datetime.now(watch.JST).date())
    args = parser.parse_args()
    for season in watch.due_seasons(args.today):
        try:
            update(season, args.today, args.offline)
        except (OSError, ValueError, RuntimeError) as exc:
            print(f"::warning::季度表未能更新，保留上次结果。{exc}")


if __name__ == "__main__":
    main()
