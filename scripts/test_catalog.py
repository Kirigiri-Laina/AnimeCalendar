import unittest
from datetime import datetime, timezone

from bake_season import corrected_begin
from build_live import trim_items
from catalog import validate_rows
from import_public import validate


class Premiere(unittest.TestCase):
    def test_weekday_change_and_upstream_reschedule(self):
        old = "2026-01-07T16:23:00Z"
        at = "2027-01-08T16:23:00Z"
        fixes = {"619074": {"was": old, "at": at}}
        row = {"type": "tv", "title": "ヒストリエ", "begin": old,
               "sites": [{"site": "bangumi", "id": "619074"}],
               "broadcast": "R/2026-01-14T16:23:00Z/P7D"}
        now = datetime(2026, 12, 26, tzinfo=timezone.utc)
        item, = trim_items({"items": [row]}, now, set(), fixes)
        self.assertEqual(item["begin"], int(datetime.fromisoformat(at).timestamp() * 1000))
        self.assertEqual(item["broadcastAt"] - item["begin"], 7 * 86400000)
        later = datetime.fromisoformat("2027-01-10T15:00:00Z")
        self.assertEqual(corrected_begin(later, 619074, fixes), later)

    def test_unmatched_and_duplicate(self):
        first = {"title": "A", "bangumi": {"id": "123"}}
        self.assertEqual(validate({"shows": [first, {"title": "B"}]}), ([first], ["B"]))
        with self.assertRaises(ValueError):
            validate({"shows": [first, first]})
        with self.assertRaises(ValueError):
            validate_rows([{"id": 1}, {"id": 1}], "id")

    def test_non_animation_or_uncertain_mapping_is_pending(self):
        for fields in ({"type": "book"}, {"matched_by": "fuzzy"}, {"matched_by": "ai"},
                       {"id": "0123"}, {"id": True}, {"id": "12.5"}):
            raw = {"title": "待定", "bangumi": {"id": "123", **fields}}
            self.assertEqual(validate({"shows": [raw]}), ([], ["待定"]))
        for sid in (True, 0, -1, "123", 1.0, 10000000000):
            with self.assertRaises(ValueError):
                validate_rows([{"id": sid}], "id")

    def test_live_metadata_requires_correct_id_and_animation(self):
        from build_live import subject_snapshot
        self.assertEqual(subject_snapshot(12, {"id": 12, "type": 2, "eps": 11}, "2026-12-26")["e"], 11)
        for raw in ({"id": 11, "type": 2}, {"id": 12, "type": 1}, {}):
            with self.assertRaises(ValueError):
                subject_snapshot(12, raw, "2026-12-26")

    def test_calendar_keeps_last_good_copy(self):
        from build_live import calendar_snapshot
        from unittest.mock import patch
        old = {"calendar": [{"id": 2}], "calendar_at": "previous"}
        for ids in ([], list(range(1, 10)), [1] * 60):
            response = [{"weekday": {"id": 1}, "items": [{"id": i} for i in ids]}]
            with patch("build_live.api_get", return_value=response):
                self.assertEqual(calendar_snapshot(old, "next"), (old["calendar"], "previous"))

    def test_quarter_at_jst_midnight(self):
        from build_live import local_season
        self.assertEqual(local_season(datetime.fromisoformat("2026-12-31T14:59:59Z")), "202610")
        self.assertEqual(local_season(datetime.fromisoformat("2026-12-31T15:00:00Z")), "202701")
        self.assertEqual(local_season(datetime.fromisoformat("2027-03-31T15:00:00Z")), "202704")

    def test_long_running_show_before_unix_epoch(self):
        from catalog import premiere
        self.assertEqual(premiere(-7569000000).isoformat(), "1969-10-05T09:30:00+00:00")
        for value in (False, "202701", 1e6, 10 ** 30):
            with self.assertRaises(ValueError):
                premiere(value)
