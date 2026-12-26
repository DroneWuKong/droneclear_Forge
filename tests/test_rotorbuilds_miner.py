from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "tools"))

from mining.miners.rotorbuilds import RotorBuildsMiner  # noqa: E402


CURRENT_BUILD_HTML = """
<html>
  <head><title>Current RotorBuilds fixture</title></head>
  <body>
    <div class="plist has-thumbs">
      <div class="plist-sec">
        <div class="plist-sechead"><span class="plist-cat">Frame</span></div>
        <div class="plist-rows">
          <div class="plist-row">
            <div class="plist-nm">
              <span class="plist-name">5-inch HD racer — Spacedrone</span>
              <div class="plist-sub">spacedrones.sk &middot; <a href="/part/1">Part details</a></div>
            </div>
          </div>
        </div>
      </div>
      <div class="plist-sec">
        <div class="plist-sechead"><span class="plist-cat">Flight Controller</span></div>
        <div class="plist-rows">
          <div class="plist-row">
            <div class="plist-nm">
              <a href="https://shop.example/fc" aria-label="iFlight BLITZ Whoop F7 AIO with 55A ESC for 2–6S Builds">iFlight BLITZ <span class="plist-ext">Builds<svg><path /></svg></span></a>
              <div class="plist-sub"><a class="plist-store" href="https://shop.example">shop.example</a> &middot; <a href="/part/2">2 builds</a></div>
            </div>
          </div>
        </div>
      </div>
      <div class="plist-sec">
        <div class="plist-sechead"><span class="plist-cat">Motors</span></div>
        <div class="plist-rows">
          <div class="plist-row">
            <div class="plist-nm">
              <span class="plist-qty-x">4&times;</span>
              <a href="https://store.example/motor">RCINPOWER GTS V4 <span class="plist-ext">2207<svg><path /></svg></span></a>
              <div class="plist-sub"><a class="plist-store" href="https://store.example">store.example</a></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </body>
</html>
"""


def _miner(root: Path) -> RotorBuildsMiner:
    config = RotorBuildsMiner.default_config()
    config.cache_dir = root / "cache"
    config.raw_dir = root / "raw"
    return RotorBuildsMiner(config)


class RotorBuildsMinerTests(unittest.TestCase):
    def test_configuration_honors_current_robots_crawl_delay(self):
        self.assertEqual(
            RotorBuildsMiner.default_config().min_request_interval_sec,
            10.0,
        )

    def test_index_budget_uses_canonical_root_pagination(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            miner._max_records_hint = 5
            self.assertEqual(
                list(miner.targets()),
                ["https://rotorbuilds.com/?page=1"],
            )
            self.assertEqual(miner._index_page_count(50), 3)
            self.assertEqual(miner._index_page_count(300), 10)
            self.assertEqual(miner._index_page_count(None), 10)

            uncapped = _miner(Path(temp_dir) / "uncapped")
            index_html = "".join(
                f'<a href="/build/{build_id}/">build</a>'
                for build_id in range(1, 26)
            )
            self.assertEqual(
                len(
                    list(
                        uncapped.parse(
                            "https://rotorbuilds.com/?page=1",
                            index_html,
                        )
                    )
                ),
                25,
            )

    def test_current_plist_dom_extracts_linked_and_unlinked_parts(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            records = list(
                miner.parse(
                    "https://rotorbuilds.com/build/36877/",
                    CURRENT_BUILD_HTML,
                )
            )

        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record.data["part_count"], 3)
        self.assertTrue(miner.is_relevant(record))
        self.assertEqual(
            record.data["parts"],
            [
                {
                    "category": "frame",
                    "name": "5-inch HD racer — Spacedrone",
                    "vendor": "spacedrones.sk",
                },
                {
                    "category": "flight_controller",
                    "name": "iFlight BLITZ Whoop F7 AIO with 55A ESC for 2–6S Builds",
                    "vendor": "shop.example",
                },
                {
                    "category": "motor",
                    "name": "RCINPOWER GTS V4 2207",
                    "vendor": "store.example",
                },
            ],
        )

    def test_legacy_36877_fixture_remains_parseable(self):
        fixture = (
            REPO_ROOT
            / "tools"
            / "mining"
            / "fixtures"
            / "rotorbuilds_build_36877.html"
        ).read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            record = list(
                miner.parse("https://rotorbuilds.com/build/36877", fixture)
            )[0]

        self.assertGreaterEqual(record.data["part_count"], 9)
        self.assertTrue(miner.is_relevant(record))

    def test_health_limit_bounds_discovery_before_terminal_records(self):
        class ProbeMiner(RotorBuildsMiner):
            def __init__(self, config):
                super().__init__(config)
                self.requests: list[str] = []

            def fetch(self, url: str, force: bool = False):
                self.requests.append(url)
                if url == "https://rotorbuilds.com/?page=1":
                    return "".join(
                        f'<a href="/build/{build_id}/">build</a>'
                        for build_id in range(1, 21)
                    )
                return CURRENT_BUILD_HTML

        with tempfile.TemporaryDirectory() as temp_dir:
            config = RotorBuildsMiner.default_config()
            config.cache_dir = Path(temp_dir) / "cache"
            config.raw_dir = Path(temp_dir) / "raw"
            miner = ProbeMiner(config)
            records = miner.run(max_records=5)

        terminal = [record for record in records if record.record_type == "build"]
        self.assertEqual(len(terminal), 5)
        self.assertEqual(miner.requests[0], "https://rotorbuilds.com/?page=1")
        self.assertEqual(len(miner.requests), 6)
        self.assertFalse(any("/builds?" in url for url in miner.requests))
        self.assertFalse(any("/explore?" in url for url in miner.requests))

    def test_health_limit_caps_attempts_when_every_build_is_rejected(self):
        class InvalidProbeMiner(RotorBuildsMiner):
            def __init__(self, config):
                super().__init__(config)
                self.requests: list[str] = []

            def fetch(self, url: str, force: bool = False):
                self.requests.append(url)
                if url == "https://rotorbuilds.com/?page=1":
                    return "".join(
                        f'<a href="/build/{build_id}/">build</a>'
                        for build_id in range(1, 21)
                    )
                return "<html><head><title>Invalid build</title></head></html>"

        with tempfile.TemporaryDirectory() as temp_dir:
            config = RotorBuildsMiner.default_config()
            config.cache_dir = Path(temp_dir) / "cache"
            config.raw_dir = Path(temp_dir) / "raw"
            miner = InvalidProbeMiner(config)
            records = miner.run(max_records=5)

        terminal = [record for record in records if record.record_type == "build"]
        self.assertEqual(terminal, [])
        self.assertEqual(len(miner.requests), 6)
        self.assertEqual(
            miner.requests[1:],
            [f"https://rotorbuilds.com/build/{build_id}/" for build_id in range(1, 6)],
        )


if __name__ == "__main__":
    unittest.main()
