"""
Forge mining orchestrator.

Runs each miner in sequence, then runs each normalizer to produce the
forge_*.json files consumed by the DCV static site.

Usage:
    python tools/mining/run_all.py                 # run all miners + normalizers
    python tools/mining/run_all.py --miner rotorbuilds
    python tools/mining/run_all.py --dry           # miners only, skip normalizers
    python tools/mining/run_all.py --max 25        # cap records per miner

Env vars:
    SAM_GOV_API_KEY    — required for sam_gov miner
    FORGE_MINE_UA      — optional override for user-agent

All miners respect robots.txt by default. To override (DO NOT use in CI or
unattended runs), set FORGE_MINE_RESPECT_ROBOTS=0.
"""

from __future__ import annotations

import argparse
import importlib
import logging
import os
import sys
import time
from pathlib import Path
from typing import Sequence

# Allow importing `mining.*` when run as `python tools/mining/run_all.py`
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mining.miners.rotorbuilds import RotorBuildsMiner
from mining.miners.ardupilot_discourse import ArduPilotDiscourseMiner
from mining.miners.blue_uas import BlueUASMiner
from mining.miners.sam_gov import SamGovMiner
from mining.miners.diyfpv_catalog import DiyfpvCatalogMiner


MINERS = {
    "rotorbuilds": RotorBuildsMiner,
    "ardupilot_discourse": ArduPilotDiscourseMiner,
    "blue_uas": BlueUASMiner,
    "sam_gov": SamGovMiner,
    "diyfpv_catalog": DiyfpvCatalogMiner,
}

# Only records that can feed a published dataset count as a successful run.
# Discovery and diagnostic records are useful evidence, but they must not turn
# a parser/source failure into a green publication run.
PUBLISHABLE_RECORD_TYPES = {
    "rotorbuilds": frozenset({"build"}),
    "ardupilot_discourse": frozenset({"thread"}),
    "blue_uas": frozenset({"cleared_system", "framework_component"}),
    "sam_gov": frozenset({"federal_opportunity"}),
    "diyfpv_catalog": frozenset({"part"}),
}

# module name, miner inputs that make it relevant, full-run-only
NORMALIZERS = (
    ("aggregate_cooccurrence", frozenset({"rotorbuilds"}), False),
    ("ardupilot_to_cooccurrence", frozenset({"ardupilot_discourse"}), False),
    ("sam_gov_to_solicitations", frozenset({"sam_gov"}), False),
    ("diyfpv_to_prices", frozenset({"diyfpv_catalog"}), False),
    ("blue_uas_to_cleared", frozenset({"blue_uas"}), False),
    ("parts_canonical", frozenset({"diyfpv_catalog"}), False),
    ("platform_cooccurrence", frozenset(), True),
)


def _record_type(record) -> str:
    if isinstance(record, dict):
        return str(record.get("record_type", ""))
    return str(getattr(record, "record_type", ""))


def _publishable_count(name: str, records) -> int:
    expected = PUBLISHABLE_RECORD_TYPES[name]
    return sum(1 for record in records if _record_type(record) in expected)


def run_miners(selected: list[str], max_records: int | None) -> list[str]:
    """Run every selected miner and return all failures after the sweep."""
    failures: list[str] = []
    for name in selected:
        t0 = time.monotonic()
        try:
            cls = MINERS[name]
            cfg = cls.default_config()
            if os.environ.get("FORGE_MINE_RESPECT_ROBOTS") == "0":
                cfg.respect_robots = False
            miner = cls(cfg)
            records = miner.run(max_records=max_records)
            publishable_count = _publishable_count(name, records)
            elapsed = time.monotonic() - t0
            if publishable_count == 0:
                detail = (
                    f"zero publishable records (accepted types: "
                    f"{', '.join(sorted(PUBLISHABLE_RECORD_TYPES[name]))})"
                )
                print(f"[{name}] FAILED: {detail} after {elapsed:.1f}s")
                failures.append(f"miner:{name}: {detail}")
                continue
            print(
                f"[{name}] {publishable_count} publishable / {len(records)} total "
                f"records in {elapsed:.1f}s"
            )
        except Exception as e:
            print(f"[{name}] FAILED: {type(e).__name__}: {e}")
            failures.append(f"miner:{name}: {type(e).__name__}: {e}")
    return failures


def run_normalizers(selected: list[str]) -> list[str]:
    """Run relevant normalizers and aggregate exceptions/unsafe results."""
    failures: list[str] = []
    selected_set = set(selected)
    full_run = selected_set == set(MINERS)

    for module_name, dependencies, full_run_only in NORMALIZERS:
        if full_run_only:
            if not full_run:
                continue
        elif not dependencies.intersection(selected_set):
            continue

        try:
            module = importlib.import_module(f"mining.normalizers.{module_name}")
            result = module.main()
            if result is False:
                detail = "refused unsafe or empty input"
                print(f"[normalizer:{module_name}] FAILED: {detail}")
                failures.append(f"normalizer:{module_name}: {detail}")
        except Exception as e:
            print(f"[normalizer:{module_name}] FAILED: {type(e).__name__}: {e}")
            failures.append(f"normalizer:{module_name}: {type(e).__name__}: {e}")
    return failures


def _report_failures(failures: list[str]) -> None:
    print(f"pipeline FAILED with {len(failures)} error(s):")
    for failure in failures:
        print(f"  - {failure}")


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--miner", choices=list(MINERS.keys()),
                    help="Run only this miner. Default: all.")
    ap.add_argument("--dry", action="store_true",
                    help="Miners only; skip normalizers.")
    ap.add_argument("--max", type=int, default=50,
                    help="Max records per miner (default 50 — scaffolding safety).")
    ap.add_argument("--verbose", "-v", action="store_true")
    args = ap.parse_args(argv)
    if args.max < 1:
        ap.error("--max must be at least 1")

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    selected = [args.miner] if args.miner else list(MINERS.keys())
    failures = run_miners(selected, args.max)
    if failures:
        # Do not rebuild any publication artifact from a partially successful
        # run. The workflow will exit before staging the raw scratch output.
        _report_failures(failures)
        return 1

    if args.dry:
        return 0

    failures = run_normalizers(selected)
    if failures:
        _report_failures(failures)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
