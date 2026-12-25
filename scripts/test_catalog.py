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
