from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "tools"))

from mining.lib import base_miner  # noqa: E402
from mining.lib.base_miner import BaseMiner, MinerConfig, Record  # noqa: E402


class _TwoTargetMiner(BaseMiner):
    def targets(self):
        yield "https://source.invalid/first"
        yield "https://source.invalid/second"

    def parse(self, url: str, body: str):
        yield Record(
            source="transport_test",
            fetched_at="",
            url=url,
            record_type="result",
            data={"body": body},
        )


class BaseMinerTransportTests(unittest.TestCase):
    def test_safe_url_redacts_credentials_without_hiding_query_context(self):
        safe = _TwoTargetMiner._safe_url(
            "https://api.example/search?title=Blue+UAS&api_key=secret&offset=100"
        )
        self.assertIn("title=Blue+UAS", safe)
        self.assertIn("api_key=REDACTED", safe)
        self.assertIn("offset=100", safe)
        self.assertNotIn("secret", safe)

    def test_curl_transport_failure_does_not_abort_later_targets(self):
        class CurlTransportError(Exception):
            pass

        def fake_get(url, **_kwargs):
            if url.endswith("/first"):
                raise CurlTransportError("TLS reset")
            return SimpleNamespace(status_code=200, text="second target")

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=1,
                respect_robots=False,
            )
            miner = _TwoTargetMiner(config)
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", True),
                mock.patch.object(
                    base_miner,
                    "_REQUEST_EXCEPTIONS",
                    (base_miner.requests.RequestException, CurlTransportError),
                ),
                mock.patch.object(
                    base_miner,
                    "_cffi_requests",
                    SimpleNamespace(get=fake_get),
                    create=True,
                ),
            ):
                records = miner.run()

        self.assertEqual(len(records), 1)
        self.assertEqual(records[0].url, "https://source.invalid/second")
        self.assertEqual(records[0].data["body"], "second target")

    def test_curl_transport_failure_retries_then_succeeds(self):
        class CurlTransportError(Exception):
            pass

        calls = 0

        def fake_get(_url, **_kwargs):
            nonlocal calls
            calls += 1
            if calls == 1:
                raise CurlTransportError("temporary TLS reset")
            return SimpleNamespace(status_code=200, text="recovered")

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=2,
                respect_robots=False,
            )
            miner = _TwoTargetMiner(config)
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", True),
                mock.patch.object(
                    base_miner,
                    "_REQUEST_EXCEPTIONS",
                    (base_miner.requests.RequestException, CurlTransportError),
                ),
                mock.patch.object(
                    base_miner,
                    "_cffi_requests",
                    SimpleNamespace(get=fake_get),
                    create=True,
                ),
                mock.patch.object(base_miner.time, "sleep"),
            ):
                body = miner.fetch("https://source.invalid/first")

        self.assertEqual(body, "recovered")
        self.assertEqual(calls, 2)

    def test_plain_requests_transport_failure_returns_none(self):
        leaked_url = (
            "https://source.invalid/first?title=drone&api_key=plain-secret"
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=1,
                respect_robots=False,
            )
            miner = _TwoTargetMiner(config)
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(
                    base_miner.requests,
                    "get",
                    side_effect=base_miner.requests.RequestException(
                        f"connection reset for {leaked_url}"
                    ),
                ),
            ):
                with self.assertLogs("miner.transport_test", level="WARNING") as logs:
                    body = miner.fetch(leaked_url)

        self.assertIsNone(body)
        combined_logs = "\n".join(logs.output)
        self.assertIn("api_key=REDACTED", combined_logs)
        self.assertNotIn("plain-secret", combined_logs)

    def test_cross_origin_redirect_checks_destination_robots_before_fetch(self):
        class RedirectMiner(_TwoTargetMiner):
            def _fetch_robots_txt(self, robots_url: str):
                if robots_url == "https://blocked.invalid/robots.txt":
                    return "User-agent: *\nDisallow: /\n"
                return "User-agent: *\nAllow: /\n"

        content_requests: list[str] = []

        def fake_get(url, **_kwargs):
            content_requests.append(url)
            return SimpleNamespace(
                status_code=302,
                headers={"Location": "https://blocked.invalid/private"},
                text="",
            )

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=1,
                respect_robots=True,
            )
            miner = RedirectMiner(config)
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(base_miner.requests, "get", side_effect=fake_get),
            ):
                body = miner.fetch("https://source.invalid/first")

        self.assertIsNone(body)
        self.assertEqual(content_requests, ["https://source.invalid/first"])

    def test_allowed_redirect_retries_only_the_final_destination(self):
        class RedirectMiner(_TwoTargetMiner):
            def _fetch_robots_txt(self, _robots_url: str):
                return "User-agent: *\nAllow: /\n"

        responses = [
            SimpleNamespace(
                status_code=302,
                headers={"Location": "https://final.invalid/data"},
                text="",
            ),
            SimpleNamespace(status_code=503, headers={}, text=""),
            SimpleNamespace(status_code=200, headers={}, text="final body"),
        ]
        content_requests: list[tuple[str, bool]] = []

        def fake_get(url, **kwargs):
            content_requests.append((url, kwargs["allow_redirects"]))
            return responses.pop(0)

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=2,
                respect_robots=True,
            )
            miner = RedirectMiner(config)
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(base_miner.requests, "get", side_effect=fake_get),
                mock.patch.object(base_miner.time, "sleep"),
            ):
                body = miner.fetch("https://source.invalid/first")

        self.assertEqual(body, "final body")
        self.assertEqual(
            content_requests,
            [
                ("https://source.invalid/first", False),
                ("https://final.invalid/data", False),
                ("https://final.invalid/data", False),
            ],
        )

    def test_robots_fetch_failure_blocks_content_request(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                min_request_interval_sec=0,
                max_retries=1,
                respect_robots=True,
            )
            miner = _TwoTargetMiner(config)
            with (
                mock.patch.object(
                    miner,
                    "_fetch_robots_txt",
                    side_effect=base_miner.RobotsFetchError("TLS reset"),
                ),
                mock.patch.object(base_miner.requests, "get") as content_get,
            ):
                body = miner.fetch("https://source.invalid/first")

        self.assertIsNone(body)
        content_get.assert_not_called()

    def test_plain_requests_robots_rate_limit_fails_closed(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                respect_robots=True,
            )
            miner = _TwoTargetMiner(config)
            response = SimpleNamespace(status_code=429, text="", headers={})
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(
                    base_miner.requests,
                    "get",
                    return_value=response,
                ) as robots_get,
                mock.patch.object(base_miner.time, "sleep"),
            ):
                allowed = miner._check_robots("https://source.invalid/data")

        self.assertFalse(allowed)
        self.assertEqual(robots_get.call_count, 3)

    def test_plain_requests_robots_404_is_the_only_missing_policy_allow(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                respect_robots=True,
            )
            miner = _TwoTargetMiner(config)
            response = SimpleNamespace(status_code=404, text="", headers={})
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(base_miner.requests, "get", return_value=response),
            ):
                allowed = miner._check_robots("https://source.invalid/data")

        self.assertTrue(allowed)

    def test_plain_requests_robots_server_error_retries_then_blocks(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                respect_robots=True,
            )
            miner = _TwoTargetMiner(config)
            response = SimpleNamespace(status_code=503, text="", headers={})
            with (
                mock.patch.object(base_miner, "_CURL_AVAILABLE", False),
                mock.patch.object(
                    base_miner.requests,
                    "get",
                    return_value=response,
                ) as robots_get,
                mock.patch.object(base_miner.time, "sleep"),
            ):
                allowed = miner._check_robots("https://source.invalid/data")

        self.assertFalse(allowed)
        self.assertEqual(robots_get.call_count, 3)

    def test_robots_policy_is_cached_per_target_origin(self):
        class CrossOriginMiner(_TwoTargetMiner):
            def __init__(self, config):
                super().__init__(config)
                self.robots_requests: list[str] = []

            def _fetch_robots_txt(self, robots_url: str):
                self.robots_requests.append(robots_url)
                if robots_url == "https://blocked.invalid/robots.txt":
                    return "User-agent: *\nDisallow: /\n"
                return "User-agent: *\nAllow: /\n"

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            config = MinerConfig(
                source_name="transport_test",
                base_url="https://source.invalid",
                cache_dir=root / "cache",
                raw_dir=root / "raw",
                respect_robots=True,
            )
            miner = CrossOriginMiner(config)
            self.assertFalse(miner._check_robots("https://blocked.invalid/data"))
            self.assertTrue(miner._check_robots("https://allowed.invalid/data"))
            self.assertTrue(miner._check_robots("https://allowed.invalid/other"))

        self.assertEqual(
            miner.robots_requests,
            [
                "https://blocked.invalid/robots.txt",
                "https://allowed.invalid/robots.txt",
            ],
        )


if __name__ == "__main__":
    unittest.main()
