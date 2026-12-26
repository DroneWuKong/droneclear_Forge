"""
Normalizer: RotorBuilds raw records -> forge_co_occurrence.json

Reads tools/mining/output/raw/rotorbuilds-*.jsonl
Writes forge-source/forge_co_occurrence.json

Output schema:
{
  "$schema": "https://droneclear.ai/schemas/co-occurrence-v1.json",
  "generated": "<iso8601>",
  "source_build_count": N,
  "pairs": [
    {
      "category_a": "flight_controller",
      "part_a": "matek h743",
      "category_b": "esc",
      "part_b": "iflight blitz e55",
      "count": 47,
      "build_classes": {"7inch_lr": 31, "5inch_freestyle": 12, "10inch_cargo": 4}
    },
    ...
  ]
}

This feeds Wingman's build-validity check as "commonly paired" positive signal.

SCAFFOLD: logic is stubbed until parse() in rotorbuilds.py is wired.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

if __package__:
    from .normalizer_io import read_jsonl, write_json_atomic
else:  # Support direct script execution.
    from normalizer_io import read_jsonl, write_json_atomic


RAW_DIR = Path("tools/mining/output/raw")
OUT_FILE = Path("forge-source/forge_co_occurrence.json")

# Common brand prefixes to normalise out of part names for matching
_BRAND_PREFIXES = {
    "betafpv", "holybro", "matek", "iflight", "foxeer", "runcam",
    "caddx", "dji", "radiomaster", "emax", "t-motor", "tmotor",
    "geprc", "flywoo", "rushfpv", "speedybee", "betaflight",
    "happymodel", "betamotion", "ark electronics", "ark",
    "silvus", "persistent systems", "modalai", "skydio",
}

# Noise tokens to strip
_NOISE = re.compile(r'\b(v\d[\d.]*|rev\s*\d+|\d+x\d+|\d+mm|\d+g|\d+kv|nano|lite|mini|plus|pro|hd|se|mk\d+)\b', re.I)


def canonicalize(name: str) -> str:
    """Lowercase, strip noise tokens, normalise whitespace."""
    s = name.lower().strip()
    s = re.sub(r'[^\w\s]', ' ', s)   # punctuation → space
    s = _NOISE.sub(' ', s)
    s = re.sub(r'\s+\d+$', '', s)    # trailing lone digits (e.g. "e55 0")
    s = re.sub(r'\s+', ' ', s).strip()
    return s


def load_raw() -> list[dict]:
    return list(read_jsonl(sorted(RAW_DIR.glob("rotorbuilds-*.jsonl"))))


def build_class_hint(prop_size_inch: int | None, title: str, tags: list[str]) -> str:
    t = (title or "").lower() + " " + " ".join(tags or []).lower()
    if "cinelifter" in t or "cine lifter" in t:
        return "cinelifter"
    if "cargo" in t or "delivery" in t or "payload" in t:
        return "cargo"
    if "long range" in t or "long-range" in t or "lr" in t:
        size = prop_size_inch or 0
        return f"{size}inch_lr" if size else "lr"
    if "freestyle" in t:
        size = prop_size_inch or 5
        return f"{size}inch_freestyle"
    if "race" in t or "racing" in t:
        return "race"
    if "whoop" in t:
        return "whoop"
    if prop_size_inch:
        return f"{prop_size_inch}inch"
    return "unknown"


def aggregate(raw: list[dict]) -> dict:
    pair_counts: Counter = Counter()
    class_by_pair: dict = defaultdict(Counter)
    build_count = 0

    for rec in raw:
        if rec.get("record_type") != "build":
            continue
        data = rec.get("data", {})
        parts = data.get("parts") or []
        if not parts:
            continue
        build_count += 1
        klass = build_class_hint(
            data.get("prop_size_inch_hint"),
            data.get("title", ""),
            data.get("tags", []),
        )

        # Normalize parts to (category, canonical_name) tuples
        normed = []
        for p in parts:
            cat = (p.get("category") or "").strip().lower()
            name = canonicalize(p.get("name") or "")
            if cat and name and len(name) > 2:
                normed.append((cat, name))

        # Emit all cross-category pairs
        for i, a in enumerate(normed):
            for b in normed[i + 1:]:
                if a[0] == b[0]:
                    continue  # same category — not useful for cross-category signal
                key = tuple(sorted([a, b]))
                pair_counts[key] += 1
                class_by_pair[key][klass] += 1

    pairs = []
    for (a, b), count in pair_counts.most_common():
        pairs.append({
            "category_a": a[0],
            "part_a": a[1],
            "category_b": b[0],
            "part_b": b[1],
            "count": count,
            "build_classes": dict(class_by_pair[(a, b)]),
        })

    # Build inverted index: part_name → {related_part: count}
    # This is what wingman.html reads as coData.cooccurrence
    cooccurrence: dict[str, dict[str, int]] = defaultdict(dict)
    for (a, b), count in pair_counts.items():
        cooccurrence[a[1]][b[1]] = cooccurrence[a[1]].get(b[1], 0) + count
        cooccurrence[b[1]][a[1]] = cooccurrence[b[1]].get(a[1], 0) + count
    # Sort each entry by count desc, keep top 20 related parts
    cooccurrence_sorted = {
        part: dict(sorted(related.items(), key=lambda x: -x[1])[:20])
        for part, related in cooccurrence.items()
    }

    return {
        "$schema": "https://droneclear.ai/schemas/co-occurrence-v1.json",
        "generated": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "source_build_count": build_count,
        "rotorbuilds_build_count": build_count,
        "pair_count": len(pairs),
        "pairs": pairs,
        # Flat inverted index for wingman.html: part → {related_part: count}
        "cooccurrence": cooccurrence_sorted,
    }


def _pair_key(pair: dict) -> tuple[tuple[str, str], tuple[str, str]]:
    return tuple(sorted((
        (pair["category_a"], pair["part_a"]),
        (pair["category_b"], pair["part_b"]),
    )))


def _rebuild_inverted_index(pairs: list[dict]) -> dict[str, dict[str, int]]:
    cooccurrence: dict[str, dict[str, int]] = defaultdict(dict)
    for pair in pairs:
        part_a, part_b = pair["part_a"], pair["part_b"]
        count = pair["count"]
        cooccurrence[part_a][part_b] = cooccurrence[part_a].get(part_b, 0) + count
        cooccurrence[part_b][part_a] = cooccurrence[part_b].get(part_a, 0) + count
    return {
        part: dict(sorted(related.items(), key=lambda item: -item[1])[:20])
        for part, related in cooccurrence.items()
    }


def preserve_ardupilot_signal(output: dict) -> dict:
    """Keep prior ArduPilot contributions during a RotorBuilds-only refresh."""
    if not OUT_FILE.exists():
        return output

    existing = json.loads(OUT_FILE.read_text(encoding="utf-8"))
    thread_count = existing.get("ardupilot_thread_count", 0)
    if not isinstance(thread_count, int) or thread_count < 0:
        raise ValueError("existing ardupilot_thread_count must be a non-negative integer")

    pairs = output["pairs"]
    pair_index = {_pair_key(pair): pair for pair in pairs}
    for prior in existing.get("pairs", []):
        classes = prior.get("build_classes") or {}
        ardupilot_weight = classes.get("ardupilot")
        if ardupilot_weight is None:
            continue
        if not isinstance(ardupilot_weight, (int, float)) or ardupilot_weight <= 0:
            raise ValueError("existing ArduPilot pair weight must be positive")

        key = _pair_key(prior)
        if key in pair_index:
            current = pair_index[key]
            current["count"] += ardupilot_weight
            current.setdefault("build_classes", {})["ardupilot"] = ardupilot_weight
        else:
            current = {
                "category_a": prior["category_a"],
                "part_a": prior["part_a"],
                "category_b": prior["category_b"],
                "part_b": prior["part_b"],
                "count": ardupilot_weight,
                "build_classes": {"ardupilot": ardupilot_weight},
            }
            pairs.append(current)
            pair_index[key] = current

    pairs.sort(key=lambda pair: -pair["count"])
    output["pair_count"] = len(pairs)
    output["cooccurrence"] = _rebuild_inverted_index(pairs)
    if thread_count:
        output["ardupilot_thread_count"] = thread_count
        output["source_build_count"] += thread_count
    return output


def main() -> bool:
    raw = load_raw()
    if not raw:
        print("RotorBuilds normalizer: no raw records; preserving existing artifact")
        return False

    agg = aggregate(raw)
    if agg["source_build_count"] == 0 or agg["pair_count"] == 0:
        print(
            "RotorBuilds normalizer: zero usable builds/pairs; "
            "preserving existing artifact"
        )
        return False

    agg = preserve_ardupilot_signal(agg)

    write_json_atomic(OUT_FILE, agg)
    print(f"wrote {OUT_FILE}: {agg['pair_count']} pairs from {agg['source_build_count']} builds")
    return True


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
