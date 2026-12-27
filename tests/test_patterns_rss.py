import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from xml.etree import ElementTree as ET
from tools.patterns_rss import write_feeds


class TestFeeds(TestCase):
    def test_current_and_nested_history(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            flag = {"timestamp": "2026-12-25T20:00:00-06:00", "id": "a/b", "title": "A & B", "detail": "<b>Text</b>"}
            brief = {"date": "2026-12-26", "headline": "Corrected"}
            for name, obj in (("flags", [flag]), ("pie_brief", brief),
                              ("pie_brief_history", {"days": [dict(brief, headline="Old"), {"date":"2026-12-25","headline":"Prior"}]})):
                (root / (name + ".json")).write_text(json.dumps(obj))
            write_feeds(root, root)
            flags = ET.parse(root / "flags.xml").findall("channel/item")
            self.assertEqual(len(flags), 1)
            self.assertTrue(flags[0].findtext("link").endswith("#flag=a%2Fb"))
            self.assertIn("26 Dec 2026 02:00:00 GMT", flags[0].findtext("pubDate"))
            self.assertNotIn("<b>", flags[0].findtext("description"))
            items = ET.parse(root / "brief.xml").findall("channel/item")
            self.assertEqual([item.findtext("title") for item in items], ["Corrected", "Prior"])
            (root / "flags.json").write_text("[]")
            with self.assertRaises(ValueError):
                write_feeds(root, root)
