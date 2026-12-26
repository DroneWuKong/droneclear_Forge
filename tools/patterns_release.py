"""Validate the public evidence files as one Pages release before deployment."""
import hashlib
import json
from pathlib import Path

DATASETS = ('dataset_catalog', 'actor_fingerprints', 'article_event_clusters',
            'threat_scores', 'data_quality_score', 'source_coverage_matrix',
            'forecast_review_queue', 'miner_health')


def validate_group(data):
    catalog = {row['id']: row for row in data['dataset_catalog']['datasets']}
    actors = data['actor_fingerprints']
    events = data['article_event_clusters']
    count = catalog['intel_articles']['record_count']
    if (type(count) is not int or count <= 0 or
            count != actors['meta']['total_articles'] or
            count != events['meta']['total_input_articles']):
        raise ValueError('Patterns article, actor and event counts disagree')
    for name in DATASETS[1:]:
        # Follow the catalog generator's precedence. A collector run can
        # update timestamp independently of the report generation time.
        doc = data[name]
        stamp = doc.get('meta', {}).get('generated_at') or doc.get('generated_at')
        if name == 'miner_health' and not stamp:
            stamp = doc.get('timestamp')
        if not stamp or catalog[name]['generated_at'] != stamp:
            raise ValueError(f'Catalog generation mismatch for {name}')
    mentions = {row['actor']: row['article_mention_count'] for row in actors['fingerprints']}
    for row in events['actor_summary']:
        if row['actor'] not in mentions or row['article_mention_count'] != mentions[row['actor']]:
            raise ValueError('Actor mentions disagree with event summary')
    return count


def write_release(destination, revision):
    root = Path(destination)
    inputs = json.loads((root/'publication_inputs.json').read_text())['inputs']
    data, hashes = {}, {}
    for name in DATASETS:
        filename = name + '.json'
        raw = (root/'static'/filename).read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        row = inputs['intel-db/' + filename if name == 'miner_health' else filename]
        if (not row.get('revision_verified') or row.get('upstream_ref') != revision or
                row.get('sha256') != digest):
            raise ValueError(f'Unpinned or altered publication input {name}')
        hashes[name] = digest
        data[name] = json.loads(raw)
    count = validate_group(data)
    # Deploying Pages swaps this receipt and all files together. Failed builds
    # leave the last deployment intact. Never relabel a stale input as current.
    receipt = {'revision': revision, 'articles': count, 'files': hashes}
    (root/'patterns-release.json').write_text(json.dumps(receipt, sort_keys=True)+'\n')
