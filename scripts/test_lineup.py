"""离线校验季度来源、补录范围和公开清单。"""
import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from build_live import trim_items, trim_subject
from catalog import validate_correction, validate_lineup, validate_metadata
from formats import cadence, platform, tagged_format
from lineup import announced_seasons, compile_lineup, subject_info
from timeline import remember_calendar

NOW = datetime(2026, 12, 26, tzinfo=timezone.utc)
DATE = "2026-12-23"
SOURCE = "https://example.org/news"


def subject(sid, kind, **extra):
    return {"type": 2, "id": sid, "name": f"名前{sid}", "date": DATE,
            "platform": kind, "meta_tags": ["日本", "奇幻"], **extra}


def schedule(sid, kind, **extra):
    return {"type": kind, "title": f"节目{sid}", "begin": "2026-12-23T02:00:00Z",
            "sites": [{"site": "bangumi", "id": str(sid)}], **extra}


class Lineup(unittest.TestCase):
    def test_formats(self):
        for raw, kind in [(0, "other"), (1, "tv"), (2, "ova"), (3, "movie"), (5, "web"),
                          (2006, "comic"), ("TV", "tv"), ("WEB", "web"), ("剧场版", "movie"),
                          ("OVA", "ova"), ("动态漫画", "comic"), ("其他", "other")]:
            self.assertEqual(platform({"platform": raw}), kind)
            self.assertEqual(trim_subject(subject(1, raw), DATE)["platform"], kind)
        for value in [True, False, 4, None, -1, "短片", []]:
            self.assertIsNone(platform({"platform": value}))
        self.assertIsNone(tagged_format({"meta_tags": ["TV", "WEB"]}))
        self.assertEqual(tagged_format({"meta_tags": ["日本", "OVA"]}), "ova")
        self.assertEqual(trim_subject(subject(1, None, meta_tags=["WEB"]), DATE)["taggedFormat"], "web")
        self.assertNotIn("taggedFormat", subject_info(subject(1, 0, meta_tags=["WEB"])))
        self.assertEqual(subject_info(subject(1, 1, infobox="|话数= 35\n|地区=日本"))["epsTotal"], 35)

    def test_missing_cadence_is_distinct_from_weekly_and_batch(self):
        self.assertEqual(cadence(None), {"periodDays": 7, "periodKnown": False})
        self.assertEqual(cadence("R/2026-12-26/P0D"), {"periodDays": 0, "periodKnown": True})
        self.assertEqual(cadence("R/2026-12-26/P7D"), {"periodDays": 7, "periodKnown": True})
        self.assertFalse(cadence("R/2026-12-26/P998D")["periodKnown"])
        data = {"items": [schedule(i, kind) for i, kind in enumerate(["movie", "ova", "tv", "web", "music"], 1)]}
        items = trim_items(data, NOW, set())
        self.assertEqual([x["bdType"] for x in items], ["movie", "ova", "tv", "web"])
        self.assertTrue(all(not item["periodKnown"] for item in items))

    def test_calendar_has_no_implicit_season(self):
        live = {"items": [], "calendar": [{"id": 12, "name": "连载", "weekday": 6}],
                "subjects": {"12": {"taggedFormat": "tv", "d": DATE}}}
        supplement = remember_calendar(live, {"timeline": {}}, {}, NOW)
        self.assertNotIn("lineupSeason", supplement["12"])
        self.assertEqual(supplement["12"]["taggedFormat"], "tv")
        self.assertNotIn("platform", supplement["12"])

    def test_only_confirmed_season_entries(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            rows = [{"bangumi": {"id": i, "matched_by": by}, "span_type": category}
                    for i, by, category in [(1, "exact", "seasonal"), (2, "exact", "streaming"),
                                            (3, "ai", "seasonal"), (4, "fuzzy", "seasonal"),
                                            (5, "exact", "carried"), (6, "exact", "seasonal")]]
            (root / "2026Q4.aligned.json").write_text(json.dumps({"season": "202610", "shows": rows}))
            (root / "2027Q1.aligned.json").write_text(json.dumps({"season": "202701", "shows": [rows[-1]]}))
            self.assertEqual(announced_seasons(root), {1: "202610", 2: "202610"})

    def test_archived_debut_needs_matching_title_date_and_quarter(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            def row(sid, begin, day, how="exact_zh"):
                return {"span_type": "long_run", "broadcast_text": day,
                        "bangumi": {"id": sid, "type": "tv", "begin": begin, "matched_by": how}}
            rows = [row(1, "2023-09-29T14:00:00Z", "9/29周五晚间"),
                    row(2, "2023-09-29T15:05:00Z", "9/29周五深夜", "exact_ja"),
                    row(3, "2022-09-29T14:00:00Z", "9/29周五晚间"),
                    row(4, "2023-09-29T14:00:00Z", "9/28周四晚间"),
                    row(5, "2023-09-29T14:00:00Z", "9/29", "fuzzy"),
                    row(6, "2023-09-01T14:00:00Z", "9/1"),
                    row(7, None, "9/29周五晚间")]
            (root / "2023Q4.aligned.json").write_text(json.dumps({"season": "202310", "shows": rows}))
            self.assertEqual(announced_seasons(root), {1: "202310", 2: "202310"})

    @patch("lineup.announced_seasons", return_value={88: "202701"})
    def test_archive_is_not_a_global_list_of_titles(self, hints):
        rows = [subject(1, 1), subject(2, 2, infobox="|话数=1"), subject(3, 3),
                subject(4, 3, nsfw=True), subject(5, 5), subject(6, 0), subject(7, 2006),
                subject(8, 3, date="2026-10"), subject(9, 3, date="2030-01-01"),
                subject(10, 5), subject(11, 2), subject(12, 1), subject(88, 5)]
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "dump.zip"
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("subject.jsonlines", "\n".join(map(json.dumps, rows)))
                z.writestr("episode.jsonlines", "\n".join(json.dumps({
                    "subject_id": i, "type": 0, "sort": sort, "airdate": day,
                }) for i in (1, 5, 6, 7, 10) for sort, day in [(1, DATE), (2, "2026-12-30")]))
            compiled = compile_lineup(archive, {"items": [schedule(12, "web")]}, {10}, NOW)
            entries = compiled["entries"]
            self.assertEqual(set(entries), {2, 3, 7, 10, 12, 88})
            self.assertEqual(entries[7]["dates"], [DATE, "2026-12-30"])
            self.assertEqual(entries[12]["bdType"], "web")
            self.assertEqual(entries[12]["platform"], "tv")
            self.assertEqual(entries[88]["lineupSeason"], "202701")
            self.assertNotIn("nameJp", entries[10])
            validate_lineup(json.loads(json.dumps(compiled)))

    def test_reject_invalid_data(self):
        for fields in [{"platform": "unknown"}, {"taggedFormat": "comic2"}, {"bdType": "other"},
                       {"periodDays": True}, {"periodKnown": 1}, {"lineupSeason": "202603"}]:
            with self.assertRaises(ValueError):
                validate_metadata(fields)
        for fields in [{"dates": [None]}, {"dates": ["2026-02-29"]}, {"firstAirDate": "2026-12"},
                       {"epsTotal": False}, {"epsTotal": 10001}]:
            with self.assertRaises(ValueError):
                validate_lineup({"entries": {"2": fields}})
        for fields in [{"lineupSeason": "202701"}, {"source": SOURCE, "longSince": "202713"},
                       {"source": SOURCE, "continuing": ["202701", "202701"]},
                       {"source": SOURCE, "makeup": [0]}, {"source": SOURCE, "makeup": ["1"]}]:
            with self.assertRaises(ValueError):
                validate_correction(fields)
        validate_correction({"source": SOURCE, "lineupSeason": "202610", "continuing": ["202701"],
                             "longSince": "202710", "makeup": [11]})
