"""Verify developer DNS and signed-out access without changing either account."""
import json
import urllib.error
from pathlib import Path

import urllib.request

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = {
    'dev.prismoaerials.com', 'labs.prismoaerials.com',
    '_openai-site-verification.dev.prismoaerials.com', '_cf-custom-hostname.dev.prismoaerials.com',
    '_openai-site-verification.labs.prismoaerials.com', '_cf-custom-hostname.labs.prismoaerials.com',
}


def desired_records():
    config = json.loads((ROOT / 'data/developer-hub-domains.json').read_text())
    if config['zone'] != 'prismoaerials.com' or len(config['records']) != len(ALLOWED) or {r['name'] for r in config['records']} != ALLOWED:
        raise ValueError('Developer DNS scope differs from the two authorized hostnames')
    for r in config['records']:
        if r['type'] != ('TXT' if r['name'].startswith('_') else 'CNAME'):
            raise ValueError('Invalid developer DNS record')
        if r['type'] == 'CNAME' and (r['content'] != 'custom-domains.chatgpt.site' or r.get('proxied') is not False):
            raise ValueError('Developer CNAME must match the provider and remain DNS-only')
    return config['records']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def verify():
    opener = urllib.request.build_opener(NoRedirect)
    for record in desired_records():
        name, kind = record['name'], record['type']
        with urllib.request.urlopen(f'https://dns.google/resolve?name={name}&type={kind}', timeout=15) as response:
            answers = json.load(response).get('Answer', [])
        values = [a['data'].strip('"').rstrip('.') for a in answers
                  if a['name'].rstrip('.') == name and a['type'] == {'CNAME': 5, 'TXT': 16}[kind]]
        if kind == 'TXT':
            if not any(v.startswith('openai-site-verification=') if name.startswith('_openai-') else bool(v) for v in values):
                raise ValueError(f'Missing verification record for {name}')
            continue
        if record['content'] not in values:
            raise ValueError(f'Unexpected service target for {name}')
        try:
            with opener.open(f'https://{name}/', timeout=15):
                raise ValueError(f'Expected sign-in redirect for {name}')
        except urllib.error.HTTPError as error:
            if error.code != 302 or error.headers.get('Location') != '/login':
                raise ValueError(f'Unexpected sign-in response for {name}') from None
    print('Both developer domains require sign-in.')


if __name__ == '__main__':
    verify()
