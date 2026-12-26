"""Bangumi 的作品类型与 bangumi-data 的放送周期。未提供周期时保留未知标志。"""
from __future__ import annotations

import re

BD_TYPES = ("tv", "web", "movie", "ova")
PLATFORMS = {1: "tv", 2: "ova", 3: "movie", 5: "web", 2006: "comic", 0: "other"}
LABELS = {"TV": "tv", "WEB": "web", "剧场版": "movie", "Movie": "movie", "OVA": "ova",
          "动态漫画": "comic", "其他": "other"}


def platform(raw: dict) -> str | None:
    value = raw.get("platform")
    if type(value) is int:
        return PLATFORMS.get(value)
    return LABELS.get(value) if isinstance(value, str) else None


def tagged_format(raw: dict) -> str | None:
    choices = {LABELS[v] for v in raw.get("meta_tags") or [] if v in LABELS}
    return choices.pop() if len(choices) == 1 else None


def cadence(broadcast: str | None) -> dict:
    match = re.fullmatch(r"R/[^/]+/P(\d+)D", broadcast or "")
    if match and int(match[1]) <= 365:
        return {"periodDays": int(match[1]), "periodKnown": True}
    return {"periodDays": 7, "periodKnown": False}
