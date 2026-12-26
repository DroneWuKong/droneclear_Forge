import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import hashlib
import gzip


spec = importlib.util.spec_from_file_location(
    'build_static', Path(__file__).resolve().parents[1] / 'build_static.py'
)
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class DeployedIntelProjectionTests(unittest.TestCase):
    def test_article_fallback_is_compact_and_body_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source.json'
            output = Path(tmp) / 'output.json'
            long_body = 'x' * (build.DEPLOYED_ARTICLE_BODY_CHARS + 25)
            source.write_text(
                json.dumps([
                    {'aid': 'long', 'summary': 'kept', 'body_text': long_body},
                    {'aid': 'short', 'body_text': 'complete'},
                ], indent=2),
                encoding='utf-8',
            )

            build.copy_root_intel_file(source, output, 'intel_articles.json')

            deployed = json.loads(output.read_text(encoding='utf-8'))
            self.assertEqual(deployed[0]['summary'], 'kept')
            self.assertEqual(
                len(deployed[0]['body_text']), build.DEPLOYED_ARTICLE_BODY_CHARS
            )
            self.assertTrue(deployed[0]['body_text_truncated'])
            self.assertEqual(deployed[1]['body_text'], 'complete')
            self.assertNotIn('body_text_truncated', deployed[1])
            self.assertEqual(len(json.loads(source.read_text())[0]['body_text']), len(long_body))
            self.assertLess(output.stat().st_size, source.stat().st_size)
            self.assertLessEqual(output.stat().st_size, build.PAGES_MAX_ASSET_BYTES)

    def test_non_article_fallback_is_copied_verbatim(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source.json'
            output = Path(tmp) / 'output.json'
            source.write_bytes(b'{"value": 1}\n')

            build.copy_root_intel_file(source, output, 'intel_companies.json')

            self.assertEqual(output.read_bytes(), source.read_bytes())

    def test_growing_unicode_corpus_fits_and_keeps_all_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, output = Path(tmp) / 'source.json', Path(tmp) / 'intel_articles.json'
            articles = [{'aid': str(i), 'summary': 'kept', 'url': f'https://example.org/{i}',
                         'body_text': '雪🚁' * 1500} for i in range(12)]
            source.write_text(json.dumps(articles), encoding='utf-8')
            original = source.read_bytes()
            source_sha = hashlib.sha256(original).hexdigest()
            manifest = {'inputs': {'intel-db/articles.json': {
                'destinations': ['intel_articles.json'], 'sha256': source_sha,
                'revision_verified': True, 'upstream_ref': 'a' * 40}}}
            manifest_path = Path(tmp) / 'publication_inputs.json'
            manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
            with patch.object(build, 'PAGES_MAX_ASSET_BYTES', 10000):
                build.copy_root_intel_file(source, output, 'intel_articles.json')
            deployed = json.loads(output.read_text(encoding='utf-8'))
            self.assertLessEqual(output.stat().st_size, 10000)
            self.assertEqual(len(deployed), len(articles))
            for before, after in zip(articles, deployed):
                for key in ('aid', 'summary', 'url'):
                    self.assertEqual(after[key], before[key])
                self.assertTrue(before['body_text'].startswith(after['body_text']))
                self.assertTrue(after['body_text_truncated'])
            row = json.loads(manifest_path.read_text())['inputs']['intel-db/articles.json']
            projection = row['projections']['intel_articles.json']
            self.assertEqual(row['sha256'], source_sha)
            self.assertEqual(projection['source_sha256'], source_sha)
            self.assertEqual(projection['sha256'], hashlib.sha256(output.read_bytes()).hexdigest())
            self.assertEqual(projection['article_count'], len(articles))
            self.assertLess(projection['body_prefix_chars'], build.DEPLOYED_ARTICLE_BODY_CHARS)
            self.assertEqual(projection['bytes'], output.stat().st_size)
            self.assertEqual(source.read_bytes(), original)
            first = output.read_bytes()
            with patch.object(build, 'PAGES_MAX_ASSET_BYTES', 10000):
                build.copy_root_intel_file(source, output, 'intel_articles.json')
            self.assertEqual(output.read_bytes(), first)

    def test_oversized_metadata_uses_verified_compressed_transport(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, output = Path(tmp) / 'source.json', Path(tmp) / 'intel_articles.json'
            articles = [{'aid': str(i), 'summary': 'synthetic metadata ' * 400,
                         'body_text': 'body'} for i in range(10)]
            source.write_text(json.dumps(articles), encoding='utf-8')
            original = source.read_bytes()
            sha = hashlib.sha256(original).hexdigest()
            manifest_path = Path(tmp) / 'publication_inputs.json'
            manifest_path.write_text(json.dumps({'inputs': {'intel-db/articles.json': {
                'destinations': ['intel_articles.json'], 'sha256': sha,
                'revision_verified': True, 'upstream_ref': 'a' * 40}}}))
            output.write_bytes(b'old snapshot')
            with patch.object(build, 'PAGES_MAX_ASSET_BYTES', 2048):
                build.copy_root_intel_file(source, output, 'intel_articles.json')
                compressed = Path(str(output) + '.gzip').read_bytes()
                metadata = json.loads(output.with_suffix('.metadata.json').read_text())
                self.assertFalse(output.exists())
                self.assertLessEqual(len(compressed), 2048)
                self.assertLessEqual(output.with_suffix('.metadata.json').stat().st_size, 2048)
                raw = gzip.decompress(compressed)
                self.assertEqual(hashlib.sha256(raw).hexdigest(), metadata['sha256'])
                self.assertEqual(len(raw), metadata['uncompressed_bytes'])
                self.assertGreater(len(raw), 2048)
                self.assertEqual(json.loads(raw), [
                    {**row, 'body_text': '', 'body_text_truncated': True} for row in articles])
                build.copy_root_intel_file(source, output, 'intel_articles.json')
                self.assertEqual(Path(str(output) + '.gzip').read_bytes(), compressed)
                self.assertEqual(source.read_bytes(), original)
                projection = json.loads(manifest_path.read_text())['inputs']['intel-db/articles.json']['projections']['intel_articles.json']
                self.assertEqual(projection['sha256'], metadata['sha256'])
                self.assertEqual(projection['source_sha256'], sha)
                self.assertEqual(projection['transport'], 'gzip-v1')
            # Once a normal-sized publication is produced, remove the older
            # transport files so they cannot shadow the new plain asset.
            build.copy_root_intel_file(source, output, 'intel_articles.json')
            self.assertTrue(output.exists())
            self.assertFalse(Path(str(output) + '.gzip').exists())
            self.assertFalse(output.with_suffix('.metadata.json').exists())

    def test_real_pages_limit_with_synthetic_utf8_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'source.json'
            outdir = root / 'out'
            outdir.mkdir()
            output = outdir / 'intel_articles.json'
            articles = [{'aid': str(i), 'summary': 'é' * 1000} for i in range(14000)]
            source.write_text(json.dumps(articles, ensure_ascii=False), encoding='utf-8')
            build.copy_root_intel_file(source, output, 'intel_articles.json')
            metadata = json.loads(output.with_suffix('.metadata.json').read_text())
            self.assertGreater(metadata['uncompressed_bytes'], build.PAGES_MAX_ASSET_BYTES)
            build.validate_pages_asset_sizes(outdir)
            raw = gzip.decompress(Path(str(output) + '.gzip').read_bytes())
            self.assertEqual(hashlib.sha256(raw).hexdigest(), metadata['sha256'])
            self.assertEqual(json.loads(raw), articles)

    def test_oversized_metadata_fails_without_overwriting_existing_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, output = Path(tmp) / 'source.json', Path(tmp) / 'output.json'
            source.write_text(json.dumps([{'aid': 'kept', 'summary': 'x' * 1000,
                                          'body_text': 'body'}]), encoding='utf-8')
            output.write_bytes(b'previous')
            with patch.object(build, 'PAGES_MAX_ASSET_BYTES', 100), patch.object(build, 'PAGES_JSON_MAX_DECODED_BYTES', 100):
                with self.assertRaisesRegex(ValueError, 'metadata alone'):
                    build.copy_root_intel_file(source, output, 'intel_articles.json')
            self.assertEqual(output.read_bytes(), b'previous')


if __name__ == '__main__':
    unittest.main()
