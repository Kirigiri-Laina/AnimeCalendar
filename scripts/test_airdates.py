"""公开正片时间轴的离线回归测试。"""
import json
import tempfile
import unittest
import urllib.error
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from airdates import airdate, fetch_days, normalize, read_dump, refresh
from catalog import validate_timeline
from timeline import compile_history, existing, recent_dates, remember_calendar, targets, write_history, write_live

TODAY = "2026-12-26"
NOW = datetime.fromisoformat(TODAY).replace(tzinfo=timezone.utc)
A = "2026-12-22"
B = "2027-01-05"
C = "2027-01-12"


def ep(n, d):
    return {"subject_id": 42, "type": 0, "id": n, "sort": n, "airdate": d}


class AirDates(unittest.TestCase):
    def test_date_precision(self):
        for v in ("2099", "2099-01-01", "2026-12", "24m", None, "2026-02-29", "2026-01-41", 1):
            self.assertIsNone(airdate(v))
        self.assertEqual(airdate("2028-2-29"), "2028-02-29")

    def test_sequence_gaps_and_batch(self):
        self.assertEqual(normalize([(13, A), (14, A), (16, B), (0, C), (16.5, C)]), [A, A, None, B])
        self.assertEqual(normalize([(1, A), (2, B), (2, C), (3, C)]), [A, None, C])
        self.assertEqual(normalize([(1, A), (2, "2025-12-22"), (3, C)]), [A, None, C])
        self.assertEqual(normalize([(False, A), ("12", B), (9999999, C)]), [])

    @patch("airdates.time.sleep")
    def test_anonymous_pages_and_shape(self, sleep):
        paths = []

        def get(path):
            paths.append(path)
            if path.endswith("offset=0"):
                return {"total": 3, "offset": 0, "data": [ep(13, A), ep(14, B)]}
            return {"total": 3, "offset": 2, "data": [ep(15, C)]}

        self.assertEqual(fetch_days(42, get), [A, B, C])
        self.assertEqual(paths, [f"/v0/episodes?subject_id=42&type=0&limit=100&offset={i}" for i in (0, 2)])
        self.assertEqual(sleep.call_count, 2)
        for item in ({"type": 1}, {"subject_id": 41}, {"id": None}):
            with self.assertRaises(ValueError):
                fetch_days(42, lambda _: {"total": 1, "data": [{**ep(1, A), **item}]})

    @patch("airdates.time.sleep")
    def test_incomplete_response_never_replaces_snapshot(self, _):
        for value in ([], [ep(1, C)], [ep(2, B), ep(3, C)]):
            with self.assertRaises(ValueError):
                fetch_days(42, lambda path: {"total": 2, "data": [ep(1, A)] if path.endswith("=0") else value})
        self.assertEqual(refresh([42], {42: [A, A]}, TODAY, lambda _: [B]), {})
        self.assertEqual(refresh([42], {42: [A, B]}, TODAY, lambda _: []), {})
        self.assertEqual(refresh([42], {42: [A, B, C]}, TODAY, lambda _: [None, C, None]), {42: [A, C, None]})

    def test_throttle_and_outage(self):
        calls = []

        def fail(sid):
            calls.append(sid)
            raise urllib.error.HTTPError("https://api.bgm.tv", 429, "rate limit", {}, None)

        self.assertEqual(refresh([42, 43], {}, TODAY, fail), {})
        self.assertEqual(calls, [42])

    def test_public_dump_filters_subject_and_episode_type(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "archive.zip"
            rows = [ep(13, A), ep(14, B), {**ep(15, C), "type": 1}, {**ep(16, C), "subject_id": 43}]
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("episode.jsonlines", "\n".join(json.dumps(d) for d in rows))
            self.assertEqual(read_dump(path, {42}), {42: [A, B]})

    def test_recent_window_and_rollover(self):
        live = {"items": [{"bgmId": 1, "end": 0}, {"bgmId": 2, "end": 1000}],
                "calendar": [{"id": 3, "name": "C"}], "subjects": {}, "episodes": {"2": [A], "3": [B]}}
        enh = {"once": {"1": True}, "upcoming": {"shows": [{"id": 4}]}}
        index = {"seasons": ["202610"], "timeline": {}}
        self.assertEqual(targets(live, enh, NOW), {1, 3, 4})
        live["supplement"] = remember_calendar(live, index, enh, NOW)
        live["calendar"] = []
        self.assertEqual(remember_calendar(live, index, enh, NOW)["3"]["nameCn"], "C")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "season-202610.json").write_text('{"shows":[{"id":2}]}')
            data = compile_history(root, index, live, enh, {"items": []}, NOW, None, {4})
            self.assertEqual(data, {2: [A], 3: [B]})
            write_history(root / "seasons.json", index)
            live["episodes"] = {"4": [C]}
            write_live(root / "live.json", live)
            saved = json.loads((root / "seasons.json").read_bytes())
            snap = json.loads((root / "live.json").read_bytes())
            self.assertEqual(existing(saved, snap), {2: [A], 3: [B], 4: [C]})
            self.assertEqual(saved["timeline"]["2"]["pack"], "202610")
            self.assertEqual(saved["timeline"]["3"]["nameCn"], "C")

    def test_preview_only_survives_replacement_and_archive(self):
        item = {"id": 4, "title": "新番", "titleJp": "A", "startDate": B, "dayOfWeek": 2}
        live = {"calendar": [], "items": [], "subjects": {"4": {"e": 2}}, "episodes": {"4": [B, C]}}
        index = {"seasons": [], "timeline": {}}
        enh = {"upcoming": {"season": "202701", "shows": [item]}}
        live["supplement"] = remember_calendar(live, index, enh, NOW)
        self.assertEqual(remember_calendar(live, index, {}, NOW)["4"]["nameCn"], "新番")
        data = compile_history(Path("."), index, live, {}, {"items": []}, NOW, None, set())
        self.assertEqual(recent_dates(index, data, set()), {})
        self.assertEqual(index["timeline"][4]["epsTotal"], 2)
        self.assertEqual(index["timeline"][4]["dates"], [B, C])
        self.assertNotIn("supplement", live)

    def test_rebroadcast_keeps_updated_dates_until_archived(self):
        index = {"timeline": {"42": {"dates": [A]}}}
        self.assertEqual(recent_dates(index, {42: [A]}, set()), {})
        self.assertEqual(recent_dates(index, {42: [A]}, {42}), {42: [A]})
        self.assertEqual(recent_dates(index, {42: [A, B]}, set()), {42: [A, B]})

    def test_catalog_checks_index_and_sources(self):
        index = {"timeline": {"42": {"pack": "202610", "dates": [A]}}}
        live = {"episodes": {"43": [B, C]}}
        enh = {"entries": {}}
        packs = {"202610": {42}}
        validate_timeline(index, live, enh, packs)
        for bad in ([None], ["2099"], ["2026-02-30"], [], "2027-01-01", [True]):
            with self.assertRaises(ValueError):
                validate_timeline(index, {"episodes": {"43": bad}}, enh, packs)
        with self.assertRaises(ValueError):
            validate_timeline(index, live, enh, {})
        pause = {"from": "2026-12-29T00:00:00Z", "kind": "paused"}
        with self.assertRaises(ValueError):
            validate_timeline(index, live, {"entries": {"42": {"air": {"interruptions": [pause]}}}}, packs)
