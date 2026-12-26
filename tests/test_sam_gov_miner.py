from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from itertools import islice
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse


REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "tools"))

from mining.miners.sam_gov import SamGovMiner  # noqa: E402


def _miner(root: Path) -> SamGovMiner:
    config = SamGovMiner.default_config()
    config.cache_dir = root / "cache"
    config.raw_dir = root / "raw"
    return SamGovMiner(config)


def _opportunity(notice_id: str) -> dict:
    return {
        "noticeId": notice_id,
        "title": f"Drone procurement {notice_id}",
        "uiLink": f"https://sam.gov/opp/{notice_id}/view",
    }


class SamGovMinerTests(unittest.TestCase):
    def test_targets_use_documented_title_and_pagination_parameters(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                target = next(iter(miner.targets()))

        query = parse_qs(urlparse(target).query)
        self.assertEqual(query["title"], ["Blue UAS"])
        self.assertEqual(query["offset"], ["0"])
        self.assertEqual(query["limit"], ["100"])
        self.assertEqual(query["api_key"], ["test-secret"])
        self.assertNotIn("q", query)

    def test_parse_queues_next_page_and_never_copies_key_into_records(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                first_target = next(iter(miner.targets()))
                records = list(
                    miner.parse(
                        first_target,
                        json.dumps(
                            {
                                "totalRecords": 150,
                                "limit": 100,
                                "offset": 0,
                                "opportunitiesData": [
                                    _opportunity(str(index)) for index in range(100)
                                ],
                            }
                        ),
                    )
                )

        self.assertEqual(len(records), 100)
        self.assertEqual(records[0].meta["matched_query"], "Blue UAS")
        self.assertNotIn("test-secret", json.dumps(records[0].__dict__))
        self.assertEqual(len(miner._pagination_targets), 1)
        next_query = parse_qs(urlparse(miner._pagination_targets[0]).query)
        self.assertEqual(next_query["title"], ["Blue UAS"])
        self.assertEqual(next_query["offset"], ["1"])

    def test_notice_deduplication_is_scoped_to_each_miner_instance(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            first = _miner(root / "first")
            second = _miner(root / "second")
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                first_url = next(islice(first.targets(), 1))
                second_url = next(islice(second.targets(), 1))
                payload = json.dumps(
                    {
                        "totalRecords": 1,
                        "limit": 100,
                        "offset": 0,
                        "opportunitiesData": [_opportunity("shared")],
                    }
                )
                self.assertEqual(len(list(first.parse(first_url, payload))), 1)
                self.assertEqual(len(list(second.parse(second_url, payload))), 1)

    def test_partial_last_page_does_not_queue_past_reported_total(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                target = miner._search_url("drone", offset=1)
                records = list(
                    miner.parse(
                        target,
                        json.dumps(
                            {
                                "totalRecords": 150,
                                "limit": 100,
                                "offset": 1,
                                "opportunitiesData": [
                                    _opportunity(str(index)) for index in range(50)
                                ],
                            }
                        ),
                    )
                )

        self.assertEqual(len(records), 50)
        self.assertEqual(miner._pagination_targets, [])

    def test_short_nonfinal_page_fails_closed(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                target = miner._search_url("drone", offset=0)
                with self.assertRaisesRegex(ValueError, "short or oversized"):
                    list(
                        miner.parse(
                            target,
                            json.dumps(
                                {
                                    "totalRecords": 150,
                                    "limit": 100,
                                    "offset": 0,
                                    "opportunitiesData": [_opportunity("only")],
                                }
                            ),
                        )
                    )

    def test_missing_required_response_fields_fail_closed(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                target = miner._search_url("drone", offset=0)
                for payload in (
                    {"limit": 100, "offset": 0, "opportunitiesData": []},
                    {"totalRecords": 0, "limit": 100, "offset": 0},
                ):
                    with self.subTest(payload=payload):
                        with self.assertRaisesRegex(
                            ValueError, "invalid pagination metadata"
                        ):
                            list(miner.parse(target, json.dumps(payload)))

    def test_pagination_cap_fails_instead_of_publishing_partial_data(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                target = miner._search_url("drone", offset=9)
                payload = json.dumps(
                    {
                        "totalRecords": 1001,
                        "limit": 100,
                        "offset": 9,
                        "opportunitiesData": [
                            _opportunity(str(index)) for index in range(100)
                        ],
                    }
                )
                with self.assertRaisesRegex(ValueError, "pagination cap"):
                    list(miner.parse(target, payload))

    def test_two_page_traversal_is_complete_and_uses_one_date_window(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            miner = _miner(Path(temp_dir))
            miner.UAS_KEYWORDS = ["drone"]
            with mock.patch.dict(os.environ, {"SAM_GOV_API_KEY": "test-secret"}):
                targets = iter(miner.targets())
                first_url = next(targets)
                first_records = list(
                    miner.parse(
                        first_url,
                        json.dumps(
                            {
                                "totalRecords": 150,
                                "limit": 100,
                                "offset": 0,
                                "opportunitiesData": [
                                    _opportunity(str(index)) for index in range(100)
                                ],
                            }
                        ),
                    )
                )
                second_url = next(targets)
                second_records = list(
                    miner.parse(
                        second_url,
                        json.dumps(
                            {
                                "totalRecords": 150,
                                "limit": 100,
                                "offset": 1,
                                "opportunitiesData": [
                                    _opportunity(str(index))
                                    for index in range(100, 150)
                                ],
                            }
                        ),
                    )
                )
                with self.assertRaises(StopIteration):
                    next(targets)

        first_query = parse_qs(urlparse(first_url).query)
        second_query = parse_qs(urlparse(second_url).query)
        self.assertEqual(len(first_records) + len(second_records), 150)
        self.assertEqual(second_query["offset"], ["1"])
        self.assertEqual(first_query["postedFrom"], second_query["postedFrom"])
        self.assertEqual(first_query["postedTo"], second_query["postedTo"])


if __name__ == "__main__":
    unittest.main()
