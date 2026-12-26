from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "tools"))

from mining import run_all  # noqa: E402
from mining.miners import mine_pilotinstitute  # noqa: E402
from mining.normalizers import aggregate_cooccurrence  # noqa: E402
from mining.normalizers import ardupilot_to_cooccurrence  # noqa: E402
from mining.normalizers import blue_uas_to_cleared  # noqa: E402
from mining.normalizers import diyfpv_to_prices  # noqa: E402
from mining.normalizers import parts_canonical  # noqa: E402
from mining.normalizers.normalizer_io import write_json_atomic  # noqa: E402


def _write_jsonl(path: Path, records: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(record) + "\n" for record in records),
        encoding="utf-8",
    )


class _Config:
    respect_robots = True


class MiningOrchestratorTests(unittest.TestCase):
    def test_every_exposed_orchestrator_miner_has_publication_semantics(self):
        self.assertNotIn("pilotinstitute", run_all.MINERS)
        self.assertEqual(set(run_all.MINERS), set(run_all.PUBLISHABLE_RECORD_TYPES))
        normalizer_sources = set().union(
            *(
                dependencies
                for _name, dependencies, full_run_only in run_all.NORMALIZERS
                if not full_run_only
            )
        )
        self.assertEqual(set(run_all.MINERS), normalizer_sources)

    def test_miners_aggregate_exceptions_and_zero_publishable_results(self):
        calls: list[str] = []

        class RaisingMiner:
            @classmethod
            def default_config(cls):
                return _Config()

            def __init__(self, _config):
                pass

            def run(self, max_records=None):
                calls.append("raising")
                raise RuntimeError("source unavailable")

        class DiagnosticOnlyMiner:
            @classmethod
            def default_config(cls):
                return _Config()

            def __init__(self, _config):
                pass

            def run(self, max_records=None):
                calls.append("diagnostic")
                return [{"record_type": "meta_jsrendered"}]

        class HealthyMiner:
            @classmethod
            def default_config(cls):
                return _Config()

            def __init__(self, _config):
                pass

            def run(self, max_records=None):
                calls.append("healthy")
                return [{"record_type": "part"}]

        miners = {
            "raising": RaisingMiner,
            "diagnostic": DiagnosticOnlyMiner,
            "healthy": HealthyMiner,
        }
        record_types = {
            "raising": frozenset({"part"}),
            "diagnostic": frozenset({"cleared_system"}),
            "healthy": frozenset({"part"}),
        }
        with (
            mock.patch.dict(run_all.MINERS, miners, clear=True),
            mock.patch.dict(
                run_all.PUBLISHABLE_RECORD_TYPES, record_types, clear=True
            ),
        ):
            failures = run_all.run_miners(list(miners), max_records=10)

        self.assertEqual(calls, ["raising", "diagnostic", "healthy"])
        self.assertEqual(len(failures), 2)
        self.assertTrue(any("source unavailable" in failure for failure in failures))
        self.assertTrue(any("zero publishable" in failure for failure in failures))

    def test_main_skips_all_normalizers_after_any_miner_failure(self):
        with (
            mock.patch.object(
                run_all, "run_miners", return_value=["miner:blue_uas: failed"]
            ),
            mock.patch.object(run_all, "run_normalizers") as normalize,
        ):
            exit_code = run_all.main(["--miner", "blue_uas", "--max", "5"])

        self.assertEqual(exit_code, 1)
        normalize.assert_not_called()

    def test_main_propagates_normalizer_failure_and_success(self):
        with (
            mock.patch.object(run_all, "run_miners", return_value=[]),
            mock.patch.object(
                run_all,
                "run_normalizers",
                return_value=["normalizer:parts_canonical: failed"],
            ),
        ):
            self.assertEqual(
                run_all.main(["--miner", "diyfpv_catalog", "--max", "5"]),
                1,
            )

        with (
            mock.patch.object(run_all, "run_miners", return_value=[]),
            mock.patch.object(run_all, "run_normalizers", return_value=[]),
        ):
            self.assertEqual(
                run_all.main(["--miner", "diyfpv_catalog", "--max", "5"]),
                0,
            )

    def test_normalizers_are_selected_by_miner_and_failures_are_aggregated(self):
        called: list[str] = []

        def fake_import(name: str):
            module_name = name.rsplit(".", 1)[-1]

            def invoke():
                called.append(module_name)
                if module_name == "one":
                    raise RuntimeError("broken transform")
                return False

            return SimpleNamespace(main=invoke)

        specs = (
            ("one", frozenset({"source"}), False),
            ("two", frozenset({"source"}), False),
            ("unrelated", frozenset({"other"}), False),
            ("full_only", frozenset(), True),
        )
        with (
            mock.patch.object(run_all, "NORMALIZERS", specs),
            mock.patch.object(run_all.importlib, "import_module", side_effect=fake_import),
        ):
            failures = run_all.run_normalizers(["source"])

        self.assertEqual(called, ["one", "two"])
        self.assertEqual(len(failures), 2)
        self.assertTrue(any("broken transform" in failure for failure in failures))
        self.assertTrue(any("unsafe or empty" in failure for failure in failures))


class NormalizerPublicationSafetyTests(unittest.TestCase):
    def test_empty_inputs_preserve_last_known_good_artifacts(self):
        cases = (
            (aggregate_cooccurrence, "forge_co_occurrence.json"),
            (blue_uas_to_cleared, "forge_blue_uas_cleared.json"),
            (parts_canonical, "forge_parts_canonical.json"),
        )
        for module, filename in cases:
            with self.subTest(normalizer=module.__name__), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                raw_dir = root / "raw"
                raw_dir.mkdir()
                output = root / filename
                sentinel = b'{"sentinel":"last-known-good"}\n'
                output.write_bytes(sentinel)
                with (
                    mock.patch.object(module, "RAW_DIR", raw_dir),
                    mock.patch.object(module, "OUT_FILE", output),
                ):
                    self.assertFalse(module.main())
                self.assertEqual(output.read_bytes(), sentinel)

    def test_malformed_raw_input_preserves_existing_artifact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            raw_dir.mkdir()
            (raw_dir / "rotorbuilds-bad.jsonl").write_text(
                '{"record_type":"build"}\nnot-json\n', encoding="utf-8"
            )
            output = root / "forge_co_occurrence.json"
            sentinel = b'{"sentinel":"last-known-good"}\n'
            output.write_bytes(sentinel)
            with (
                mock.patch.object(aggregate_cooccurrence, "RAW_DIR", raw_dir),
                mock.patch.object(aggregate_cooccurrence, "OUT_FILE", output),
            ):
                with self.assertRaisesRegex(ValueError, "invalid JSONL record"):
                    aggregate_cooccurrence.main()
            self.assertEqual(output.read_bytes(), sentinel)

    def test_diagnostic_only_blue_uas_input_is_not_published_as_empty(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            output = root / "forge_blue_uas_cleared.json"
            existing = {
                "$schema": "https://droneclear.ai/schemas/blue-uas-cleared-v1.json",
                "generated": "2026-12-25T00:00:00Z",
                "sources": ["bluelist.dcma.mil", "www.diu.mil"],
                "cleared_count": 1,
                "framework_count": 1,
                "cleared_systems": [{"id": "old-cleared", "name": "Old Cleared"}],
                "framework_components": [
                    {"id": "old-framework", "name": "Old Framework"}
                ],
            }
            output.write_text(json.dumps(existing) + "\n", encoding="utf-8")
            sentinel = output.read_bytes()
            _write_jsonl(
                raw_dir / "blue_uas-current.jsonl",
                [{"record_type": "meta_jsrendered", "data": {"note": "JS"}}],
            )
            with (
                mock.patch.object(blue_uas_to_cleared, "RAW_DIR", raw_dir),
                mock.patch.object(blue_uas_to_cleared, "OUT_FILE", output),
            ):
                self.assertFalse(blue_uas_to_cleared.main())
            self.assertEqual(output.read_bytes(), sentinel)

    def test_successful_aggregate_blue_and_parts_normalizers_publish(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"

            _write_jsonl(
                raw_dir / "rotorbuilds-current.jsonl",
                [
                    {
                        "record_type": "build",
                        "data": {
                            "title": "7 inch long range",
                            "parts": [
                                {"category": "flight_controller", "name": "Matek H743"},
                                {"category": "esc", "name": "iFlight Blitz E55"},
                            ],
                            "tags": [],
                        },
                    }
                ],
            )
            aggregate_out = root / "aggregate.json"
            with (
                mock.patch.object(aggregate_cooccurrence, "RAW_DIR", raw_dir),
                mock.patch.object(aggregate_cooccurrence, "OUT_FILE", aggregate_out),
            ):
                self.assertTrue(aggregate_cooccurrence.main())
            self.assertEqual(json.loads(aggregate_out.read_text())["pair_count"], 1)

            _write_jsonl(
                raw_dir / "blue_uas-current.jsonl",
                [
                    {
                        "record_type": "cleared_system",
                        "url": "https://bluelist.dcma.mil/list",
                        "data": {"id": "blue_1", "name": "Cleared One", "vendor": "US Co"},
                    },
                    {
                        "record_type": "framework_component",
                        "url": "https://www.diu.mil/blue-uas",
                        "data": {
                            "id": "framework_1",
                            "name": "Framework One",
                            "vendor": "US Component Co",
                        },
                    },
                ],
            )
            blue_out = root / "blue.json"
            with (
                mock.patch.object(blue_uas_to_cleared, "RAW_DIR", raw_dir),
                mock.patch.object(blue_uas_to_cleared, "OUT_FILE", blue_out),
            ):
                self.assertTrue(blue_uas_to_cleared.main())
            blue_published = json.loads(blue_out.read_text())
            self.assertEqual(blue_published["cleared_count"], 1)
            self.assertEqual(blue_published["framework_count"], 1)

            _write_jsonl(
                raw_dir / "diyfpv_catalog-current.jsonl",
                [
                    {
                        "record_type": "part",
                        "data": {
                            "name": "Flywoo Goku F722",
                            "category": "flight_controller",
                            "min_price_usd": 49.99,
                            "in_stock_store_count": 1,
                            "total_store_count": 1,
                            "stores": [
                                {
                                    "store_name": "Example",
                                    "region": "US",
                                    "price_usd": 4999,
                                    "in_stock": True,
                                    "is_manufacturer": False,
                                    "buy_url": "https://example.test/part",
                                }
                            ],
                        },
                    }
                ],
            )
            parts_out = root / "parts.json"
            with (
                mock.patch.object(parts_canonical, "RAW_DIR", raw_dir),
                mock.patch.object(parts_canonical, "OUT_FILE", parts_out),
            ):
                self.assertTrue(parts_canonical.main())
            self.assertEqual(json.loads(parts_out.read_text())["part_count"], 1)

    def test_blue_partial_snapshots_preserve_the_missing_prior_slice(self):
        prior = {
            "$schema": "https://droneclear.ai/schemas/blue-uas-cleared-v1.json",
            "generated": "2026-12-25T00:00:00Z",
            "sources": ["bluelist.dcma.mil", "www.diu.mil"],
            "cleared_count": 1,
            "framework_count": 1,
            "cleared_systems": [{"id": "old-cleared", "name": "Old Cleared"}],
            "framework_components": [
                {"id": "old-framework", "name": "Old Framework"}
            ],
        }
        cases = (
            (
                {
                    "record_type": "cleared_system",
                    "url": "https://bluelist.dcma.mil/list",
                    "data": {"id": "new-cleared", "name": "New Cleared"},
                },
                "new-cleared",
                "old-framework",
            ),
            (
                {
                    "record_type": "framework_component",
                    "url": "https://www.diu.mil/blue-uas",
                    "data": {"id": "new-framework", "name": "New Framework"},
                },
                "old-cleared",
                "new-framework",
            ),
        )
        for current, expected_cleared, expected_framework in cases:
            with self.subTest(record_type=current["record_type"]), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                raw_dir = root / "raw"
                output = root / "blue.json"
                output.write_text(json.dumps(prior) + "\n", encoding="utf-8")
                _write_jsonl(raw_dir / "blue_uas-current.jsonl", [current])
                with (
                    mock.patch.object(blue_uas_to_cleared, "RAW_DIR", raw_dir),
                    mock.patch.object(blue_uas_to_cleared, "OUT_FILE", output),
                ):
                    self.assertTrue(blue_uas_to_cleared.main())
                published = json.loads(output.read_text(encoding="utf-8"))
                self.assertEqual(published["cleared_count"], 1)
                self.assertEqual(published["framework_count"], 1)
                self.assertEqual(published["cleared_systems"][0]["id"], expected_cleared)
                self.assertEqual(
                    published["framework_components"][0]["id"], expected_framework
                )

    def test_blue_rejects_malformed_existing_artifact_before_replacement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            output = root / "blue.json"
            malformed = b'{"$schema":"wrong","cleared_systems":[]}\n'
            output.write_bytes(malformed)
            _write_jsonl(
                raw_dir / "blue_uas-current.jsonl",
                [
                    {
                        "record_type": "cleared_system",
                        "data": {"id": "new-cleared", "name": "New Cleared"},
                    },
                    {
                        "record_type": "framework_component",
                        "data": {"id": "new-framework", "name": "New Framework"},
                    },
                ],
            )
            with (
                mock.patch.object(blue_uas_to_cleared, "RAW_DIR", raw_dir),
                mock.patch.object(blue_uas_to_cleared, "OUT_FILE", output),
            ):
                with self.assertRaisesRegex(ValueError, "invalid schema"):
                    blue_uas_to_cleared.main()
            self.assertEqual(output.read_bytes(), malformed)

    def test_capped_refresh_preserves_existing_parts_and_rotorbuilds_aliases(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            _write_jsonl(
                raw_dir / "diyfpv_catalog-current.jsonl",
                [
                    {
                        "record_type": "part",
                        "data": {
                            "name": "Flywoo Goku F722",
                            "category": "flight_controller",
                            "stores": [],
                        },
                    }
                ],
            )
            _write_jsonl(
                raw_dir / "rotorbuilds-current.jsonl",
                [
                    {
                        "record_type": "build",
                        "data": {
                            "parts": [
                                {
                                    "category": "motor",
                                    "name": "Unrelated Current Motor 3115",
                                }
                            ]
                        },
                    }
                ],
            )
            output = root / "parts.json"
            output.write_text(
                json.dumps(
                    {
                        "part_count": 2,
                        "matched_count": 1,
                        "parts": [
                            {
                                "canonical_name": "Flywoo Goku F722",
                                "aliases": ["Flywoo Goku F722 20x20"],
                            },
                            {
                                "canonical_name": "Previously Published Motor 2207",
                                "category": "motor",
                                "aliases": [],
                            },
                        ],
                    }
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.object(parts_canonical, "RAW_DIR", raw_dir),
                mock.patch.object(parts_canonical, "OUT_FILE", output),
            ):
                self.assertTrue(parts_canonical.main())

            refreshed = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(refreshed["part_count"], 2)
            self.assertEqual(refreshed["matched_count"], 1)
            by_name = {part["canonical_name"]: part for part in refreshed["parts"]}
            self.assertEqual(by_name["Flywoo Goku F722"]["aliases"], ["Flywoo Goku F722 20x20"])
            self.assertIn("Previously Published Motor 2207", by_name)

    def test_rotor_only_refresh_preserves_existing_ardupilot_signal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            _write_jsonl(
                raw_dir / "rotorbuilds-current.jsonl",
                [
                    {
                        "record_type": "build",
                        "data": {
                            "title": "7 inch long range",
                            "parts": [
                                {"category": "flight_controller", "name": "Matek H743"},
                                {"category": "esc", "name": "iFlight Blitz E55"},
                            ],
                            "tags": [],
                        },
                    }
                ],
            )
            output = root / "cooccurrence.json"
            output.write_text(
                json.dumps(
                    {
                        "source_build_count": 4,
                        "pair_count": 1,
                        "ardupilot_thread_count": 4,
                        "pairs": [
                            {
                                "category_a": "flight_controllers",
                                "part_a": "cubepilot cube orange",
                                "category_b": "gps_modules",
                                "part_b": "cubepilot here3",
                                "count": 3,
                                "build_classes": {"ardupilot": 3},
                            }
                        ],
                        "cooccurrence": {},
                    }
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.object(aggregate_cooccurrence, "RAW_DIR", raw_dir),
                mock.patch.object(aggregate_cooccurrence, "OUT_FILE", output),
            ):
                self.assertTrue(aggregate_cooccurrence.main())

            refreshed = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(refreshed["ardupilot_thread_count"], 4)
            self.assertEqual(refreshed["source_build_count"], 5)
            ardupilot_pairs = [
                pair
                for pair in refreshed["pairs"]
                if pair.get("build_classes", {}).get("ardupilot")
            ]
            self.assertEqual(len(ardupilot_pairs), 1)
            self.assertEqual(ardupilot_pairs[0]["count"], 3)

    def test_ardupilot_refresh_replaces_instead_of_accumulating_prior_signal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            _write_jsonl(
                raw_dir / "ardupilot_discourse-current.jsonl",
                [
                    {
                        "record_type": "thread",
                        "data": {
                            "tags": ["cube-orange", "here3"],
                            "posts_count": 3,
                            "accepted_answer": False,
                        },
                    }
                ],
            )
            output = root / "cooccurrence.json"
            output.write_text(
                json.dumps(
                    {
                        "source_build_count": 4,
                        "rotorbuilds_build_count": 0,
                        "ardupilot_thread_count": 4,
                        "pairs": [
                            {
                                "category_a": "flight_controllers",
                                "part_a": "cubepilot cube orange",
                                "category_b": "gps_modules",
                                "part_b": "cubepilot here3",
                                "count": 3,
                                "build_classes": {"ardupilot": 3},
                            }
                        ],
                        "cooccurrence": {},
                    }
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.object(ardupilot_to_cooccurrence, "RAW_DIR", raw_dir),
                mock.patch.object(ardupilot_to_cooccurrence, "OUT_FILE", output),
            ):
                self.assertTrue(ardupilot_to_cooccurrence.main())

            refreshed = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(refreshed["ardupilot_thread_count"], 1)
            self.assertEqual(refreshed["source_build_count"], 1)
            self.assertEqual(refreshed["pair_count"], 1)
            self.assertEqual(refreshed["pairs"][0]["count"], 1)

    def test_legitimate_zero_matches_are_successful_non_destructive_noops(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            _write_jsonl(
                raw_dir / "diyfpv_catalog-current.jsonl",
                [
                    {
                        "record_type": "part",
                        "data": {
                            "name": "No Matching Catalog Product 1234",
                            "category": "motors",
                            "min_price_usd": 12.34,
                            "in_stock_store_count": 1,
                            "total_store_count": 1,
                        },
                    }
                ],
            )
            database = root / "forge_database.json"
            database.write_text(
                json.dumps(
                    {
                        "components": {
                            "flight_controllers": [
                                {"pid": "FC-1", "name": "Completely Different Widget"}
                            ]
                        }
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            before = database.read_bytes()
            with (
                mock.patch.object(diyfpv_to_prices, "RAW_DIR", raw_dir),
                mock.patch.object(diyfpv_to_prices, "DB_FILE", database),
            ):
                self.assertTrue(diyfpv_to_prices.main())
            self.assertEqual(database.read_bytes(), before)

            _write_jsonl(
                raw_dir / "ardupilot_discourse-current.jsonl",
                [
                    {
                        "record_type": "thread",
                        "data": {"tags": ["unknown-hardware"], "posts_count": 3},
                    }
                ],
            )
            cooccurrence = root / "cooccurrence.json"
            cooccurrence.write_text('{"pairs":[]}\n', encoding="utf-8")
            before = cooccurrence.read_bytes()
            with (
                mock.patch.object(ardupilot_to_cooccurrence, "RAW_DIR", raw_dir),
                mock.patch.object(ardupilot_to_cooccurrence, "OUT_FILE", cooccurrence),
            ):
                self.assertTrue(ardupilot_to_cooccurrence.main())
            self.assertEqual(cooccurrence.read_bytes(), before)

    def test_atomic_writer_does_not_replace_artifact_on_serialization_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "artifact.json"
            sentinel = b'{"sentinel":true}\n'
            output.write_bytes(sentinel)
            with self.assertRaises(TypeError):
                write_json_atomic(output, {"not_json": object()})
            self.assertEqual(output.read_bytes(), sentinel)


class MiningWorkflowTests(unittest.TestCase):
    def test_workflow_routes_normalization_through_fail_closed_orchestrator(self):
        workflow = (
            REPO_ROOT / ".github" / "workflows" / "forge_miners.yml"
        ).read_text(encoding="utf-8")
        intelligence_workflow = (
            REPO_ROOT / ".github" / "workflows" / "intelligence_pipeline.yml"
        ).read_text(encoding="utf-8")
        health_workflow = (
            REPO_ROOT / ".github" / "workflows" / "miner_health_check.yml"
        ).read_text(encoding="utf-8")
        self.assertNotIn("aggregate_cooccurrence.main()", workflow)
        self.assertIn("Test fail-closed publication guards", workflow)
        self.assertIn("Test fail-closed publication guards", intelligence_workflow)
        self.assertIn(
            "pilotinstitute)\n              python3 "
            "tools/mining/miners/mine_pilotinstitute.py $FLAGS",
            intelligence_workflow,
        )
        self.assertEqual(
            intelligence_workflow.count(
                "python3 tools/mining/miners/mine_pilotinstitute.py $FLAGS"
            ),
            2,
        )
        self.assertIn(
            "tools/mining/miners/mine_pilotinstitute.py --max 5 --dry",
            health_workflow,
        )
        self.assertIn('ARGS=(--miner ardupilot_discourse --max "$MAX")', workflow)
        self.assertIn('ARGS=(--miner diyfpv_catalog --max "$MAX")', workflow)
        self.assertIn('run_one rotorbuilds', workflow)
        self.assertIn('run_one sam_gov', workflow)
        self.assertIn('run_one blue_uas', workflow)
        self.assertIn("forge_parts_canonical.json", workflow)
        self.assertIn("forge_blue_uas_cleared.json", workflow)
        self.assertEqual(workflow.count("if: ${{ !inputs.dry_run }}"), 4)
        self.assertGreaterEqual(workflow.count("ref: master"), 3)
        self.assertIn(
            'python3 tools/mining/miners/mine_pilotinstitute.py "${ARGS[@]}"',
            workflow,
        )
        self.assertNotIn("cd tools/mining\n          python3 miners/mine_pilotinstitute.py", workflow)
        self.assertNotIn("grep pilotinstitute", workflow)
        self.assertNotIn("[skip ci]", workflow.lower())
        self.assertNotIn("[skip ci]", intelligence_workflow.lower())


class PilotInstitutePublicationSafetyTests(unittest.TestCase):
    def test_normalizer_accepts_source_url_and_emits_canonical_url(self):
        normalized = mine_pilotinstitute.normalize_to_dfr_master(
            [
                {
                    "id": "pilot-1",
                    "title": "BVLOS waiver guide",
                    "source_url": "https://pilotinstitute.com/bvlos-waiver/",
                    "matched_keywords": ["bvlos", "waiver"],
                }
            ],
            "2026-12-26",
        )
        self.assertEqual(len(normalized), 1)
        self.assertEqual(
            normalized[0]["url"], "https://pilotinstitute.com/bvlos-waiver/"
        )

    def test_zero_articles_exit_nonzero_and_preserve_last_known_good(self):
        class EmptyMiner:
            @classmethod
            def default_config(cls):
                return _Config()

            def __init__(self, _config):
                pass

            def run(self, max_records=None):
                return []

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            raw_dir.mkdir()
            previous_raw = raw_dir / "pilotinstitute_previous.json"
            previous_raw.write_bytes(b'[{"title":"last good"}]\n')
            master = root / "dfr_master.json"
            master.write_bytes(b'{"records":[{"url":"https://old.test"}]}\n')
            raw_before = previous_raw.read_bytes()
            master_before = master.read_bytes()
            with (
                mock.patch.object(mine_pilotinstitute, "PilotInstituteMiner", EmptyMiner),
                mock.patch.object(mine_pilotinstitute, "DFR_RAW_DIR", raw_dir),
                mock.patch.object(mine_pilotinstitute, "DFR_MASTER_FILE", master),
            ):
                self.assertEqual(mine_pilotinstitute.main(["--max", "5"]), 1)
            self.assertEqual(previous_raw.read_bytes(), raw_before)
            self.assertEqual(master.read_bytes(), master_before)

    def test_successful_article_publication_and_duplicate_noop(self):
        article = SimpleNamespace(
            record_type="article",
            data={
                "id": "pilot-1",
                "title": "BVLOS waiver guide",
                "summary": "A current guide.",
                "source_url": "https://pilotinstitute.com/bvlos-waiver/",
                "matched_keywords": ["bvlos", "waiver"],
                "relevance_score": 84,
            },
        )

        class HealthyMiner:
            @classmethod
            def default_config(cls):
                return _Config()

            def __init__(self, _config):
                pass

            def run(self, max_records=None):
                return [article]

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_dir = root / "raw"
            master = root / "dfr_master.json"
            master.write_text('{"records":[],"meta":{}}\n', encoding="utf-8")
            with (
                mock.patch.object(mine_pilotinstitute, "PilotInstituteMiner", HealthyMiner),
                mock.patch.object(mine_pilotinstitute, "DFR_RAW_DIR", raw_dir),
                mock.patch.object(mine_pilotinstitute, "DFR_MASTER_FILE", master),
            ):
                self.assertEqual(mine_pilotinstitute.main(["--max", "5"]), 0)
                published = json.loads(master.read_text(encoding="utf-8"))
                self.assertEqual(len(published["records"]), 1)
                self.assertEqual(
                    published["records"][0]["url"],
                    "https://pilotinstitute.com/bvlos-waiver/",
                )
                master_before = master.read_bytes()
                self.assertEqual(mine_pilotinstitute.main(["--max", "5"]), 0)
                self.assertEqual(master.read_bytes(), master_before)
            self.assertEqual(len(list(raw_dir.glob("pilotinstitute_*.json"))), 1)


if __name__ == "__main__":
    unittest.main()
