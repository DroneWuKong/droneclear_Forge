import copy
import unittest
from tools.patterns_release import DATASETS, validate_group


class ReleaseTests(unittest.TestCase):
    def test_gate_rejects_mixed_generations_even_with_the_same_count(self):
        group = {key: {'meta': {'generated_at': '2025-01-01'}} for key in DATASETS}
        group['miner_health'] = {'timestamp': '2025-01-01'}
        group['forecast_review_queue'] = {'generated_at': '2025-01-01'}
        group['dataset_catalog']['datasets'] = [
            {'id': name, 'generated_at': '2025-01-01'} for name in DATASETS[1:]
        ] + [{'id': 'intel_articles', 'record_count': 4}]
        actor = {'actor': 'A', 'article_mention_count': 3}
        group['actor_fingerprints']['fingerprints'] = [actor]
        group['actor_fingerprints']['meta']['total_articles'] = 4
        group['article_event_clusters']['actor_summary'] = [actor.copy()]
        group['article_event_clusters']['meta']['total_input_articles'] = 4
        self.assertEqual(validate_group(group), 4)
        current = copy.deepcopy(group)
        current['miner_health'] = {'generated_at': '2025-01-01', 'timestamp': '2025-01-02'}
        self.assertEqual(validate_group(current), 4)
        # Even a matching run timestamp cannot rescue a stale generation.
        current['miner_health'] = {'generated_at': '2024-12-31', 'timestamp': '2025-01-01'}
        with self.assertRaisesRegex(ValueError, 'miner_health'):
            validate_group(current)
        for name, field in [('miner_health', 'timestamp'), ('forecast_review_queue', 'generated_at')]:
            bad = copy.deepcopy(group)
            bad[name][field] = '2024-12-31'
            with self.assertRaises(ValueError):
                validate_group(bad)
        for key in ['generated_at', 'total_input_articles']:
            bad = copy.deepcopy(group)
            bad['article_event_clusters']['meta'][key] = 5
            with self.assertRaises(ValueError):
                validate_group(bad)
        group['article_event_clusters']['actor_summary'][0]['article_mention_count'] = 1
        with self.assertRaises(ValueError):
            validate_group(group)
