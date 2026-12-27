"""Validate the private program review before joining it to the results snapshot."""
from datetime import date
import json
import re
from urllib.parse import urlsplit


def read_review(path, placements, dossiers):
    review = json.loads(path.read_text(encoding='utf-8'))
    if review['schema_version'] != 1 or not review['revision']:
        raise ValueError('Unsupported private program review')
    date.fromisoformat(review['reviewed_on'])
    sources = review['sources']
    for source in sources.values():
        url = urlsplit(source['url'])
        if url.scheme != 'https' or not url.hostname or not source['title']:
            raise ValueError('Invalid program source')
    for stage in ('phase_1', 'phase_2', 'phase_2_5', 'phase_3'):
        ids = review[stage]['source_ids']
        if not ids or not set(ids).issubset(sources):
            raise ValueError('Unresolved source in ' + stage)
    for item in review['dates'] + review['disclosures']:
        if item['source'] not in sources:
            raise ValueError('Unknown disclosure or deadline source')
    for item in review['dates']:
        date.fromisoformat(item['date'])
    first = review['phase_1']['rows']
    if not first or any(not 0 <= r['accepted'] <= r['shipped'] <= r['ordered'] for r in first):
        raise ValueError('Inconsistent fulfillment counts')
    second = review['phase_2']['rows']
    missions = {'Deep Strike': 'A', 'Close Quarters Battle': 'B'}
    expected = {(missions[r['mission']], r['rank'], r['company'], r['points']) for r in placements}
    actual = {(r['mission'], r['rank'], r['company'], r['points']) for r in second}
    if (actual != expected or len(second) != len(expected)
            or any(type(r['listed_units']) is not int or r['listed_units'] <= 0 for r in second)):
        raise ValueError('Listed quantities do not match the pinned G-II results')
    field = review['phase_2_5']
    parts = field['advanced'] + field['qualifier_only'] + field['did_not_participate']
    winners = field['winners']
    if (len(parts) != len(set(parts)) or sorted(parts) != sorted(field['invitees'])
            or not winners or len(set(r['company'] for r in winners)) != len(winners)
            or sorted(r['rank'] for r in winners) != list(range(1, len(winners) + 1))
            or any(r['company'] not in field['advanced'] or r['listed_units'] is not None for r in winners)):
        raise ValueError('Inconsistent G-2.5 result or unreviewed quantity')
    invited = review['phase_3']['invitees']
    if (not invited or len(set(r['dossier'] for r in invited)) != len(invited)
            or any(r['missions'] not in (['A'], ['B'], ['A', 'B']) for r in invited)):
        raise ValueError('Invalid Phase 3 invitation roster')
    for row in second + winners + invited + review['disclosures']:
        slug = row['dossier']
        if not re.fullmatch('[a-z0-9-]+', slug) or slug not in dossiers:
            raise ValueError('Missing program dossier')
    return review
