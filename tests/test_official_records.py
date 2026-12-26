import json
import unittest
from datetime import timedelta
from unittest.mock import patch
from urllib.parse import urlsplit

from tools import official_records as m


class OfficialTests(unittest.TestCase):
    def test_public_projection(self):
        data = json.loads(m.OUTPUT.read_text())
        self.assertEqual(set(data), set(m.SOURCES))
        allowed = {'www.federalregister.gov', 'www.find-tender.service.gov.uk',
                   'www.contractsfinder.service.gov.uk', 'ted.europa.eu', 'data.ntsb.gov', 'open.canada.ca'}
        self.assertTrue(any(s['rows'] for s in data.values()))
        for source in data.values():
            self.assertIn(source['status'], {'ok','no matches','refresh failed'})
            rows = source['rows']
            self.assertLessEqual(len(rows),m.LIMIT)
            self.assertEqual(len(rows),len({r['id'] for r in rows}))
            for row in rows:
                self.assertLessEqual(row['date'],m.TODAY.isoformat())
                url=urlsplit(row['url'])
                self.assertEqual(url.scheme,'https')
                self.assertIn(url.netloc,allowed)
                if row.get('pdf'):
                    self.assertTrue(row['pdf'].startswith('https://www.govinfo.gov/'))
                self.assertFalse(set(row)-set('title id date kind url authority docket pdf effective event updated'.split()))

    def test_revisions_and_dates(self):
        rows = {}
        for stamp,title in [('2025-01-01','first'),('2025-01-03','updated'),('','bad'),
                            ((m.TODAY+timedelta(days=1)).isoformat(),'future')]:
            m.add(rows,'doc',stamp,title,'Notice','https://www.federalregister.gov/')
        self.assertEqual([r['title'] for r in rows.values()],['updated'])

    def test_failure_and_no_matches_are_distinct(self):
        def fail():
            raise OSError('offline')
        prior={'a':dict(success='2025-01-01',rows=[dict(id='old',date='2025-01-01')])}
        result=m.refresh(prior,{'a':fail,'b':lambda:{}})
        self.assertEqual(result['a']['status'],'refresh failed')
        self.assertEqual(result['a']['rows'],prior['a']['rows'])
        self.assertEqual(result['a']['success'],prior['a']['success'])
        self.assertEqual(result['b']['status'],'no matches')
        self.assertEqual(result['b']['matched'],0)

    @patch.object(m,'fetch')
    def test_two_table_join(self,fetch):
        fetch.side_effect=[b'cadorsnumber,Categorydescriptione\n1,Airplane\n2,Unmanned Aircraft\n',
            b'cadorsnumber,occurrencedate,occurrencetypedescriptione,owner\n1,2025-01-01,Incident,X\n2,2025-01-01,Accident,Y\n']
        rows=m.canada()
        self.assertEqual(list(rows),['2'])
        self.assertNotIn('owner',rows['2'])

    @patch.object(m,'fetch')
    def test_finder_ids(self,fetch):
        key='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        fetch.return_value=('uri,publishedDate,releases/0/tender/title,releases/0/ocid,releases/0/id\n'
            'https://www.contractsfinder.service.gov.uk/Published/Notice/releases/'+key+'.json,2025-01-01,Drone survey,ocds-123,release-1\n').encode()
        self.assertEqual(list(m.contracts()),['ocds-123/release-1'])
        fetch.return_value=b'<html>error</html>'
        with self.assertRaises(ValueError):
            m.contracts()

    @patch.object(m,'fetch')
    def test_reject_non_aircraft_and_untrusted_cursor(self,fetch):
        fetch.return_value=json.dumps({'notices':[{'publication-number':'123-2025',
          'notice-title':{'eng':'Underwater drones'},'publication-date':'2025-01-01'}]})
        with self.assertRaises(ValueError):
            m.ted()
        fetch.return_value=json.dumps({'releases':[],'links':{'next':'https://example.org/'}})
        with self.assertRaises(ValueError):
            m.find_tender()
