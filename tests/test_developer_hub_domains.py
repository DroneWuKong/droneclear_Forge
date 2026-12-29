import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('hubdns',Path(__file__).resolve().parents[1]/'tools/provision_developer_hub_domains.py')
dns=importlib.util.module_from_spec(spec);spec.loader.exec_module(dns)
from unittest.mock import patch
import json


class DomainTests(unittest.TestCase):
    def test_provider_scope(self):
        rows = dns.desired_records()
        self.assertEqual(len(rows), 6)
        self.assertEqual({r['name'] for r in rows if r['type'] == 'CNAME'},
                         {'dev.prismoaerials.com', 'labs.prismoaerials.com'})
        self.assertTrue(all('content' not in r for r in rows if r['type'] == 'TXT'))

    def test_refuse_unexpected_record_or_proxy(self):
        for change in [{'name': 'prismoaerials.com'}, {'proxied': True}, {'type': 'TXT'}, {'content': 'example.org'}]:
            rows = dns.desired_records()
            rows[0].update(change)
            config = json.dumps({'zone': 'prismoaerials.com', 'records': rows})
            with patch.object(Path, 'read_text', return_value=config):
                with self.assertRaises(ValueError):
                    dns.desired_records()


if __name__ == '__main__':
    unittest.main()
