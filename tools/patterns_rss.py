"""Publish RSS from the same selected snapshots as the site, with no network I/O."""
from datetime import datetime, timezone
from email.utils import format_datetime
from html import escape
import json
from pathlib import Path
from urllib.parse import quote
from xml.etree import ElementTree as ET

SITE = "https://uas-patterns.com"
ATOM = "http://www.w3.org/2005/Atom"
ET.register_namespace("atom", ATOM)


def timestamp(value):
    try:
        t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def feed(name, rows, out):
    if not rows:
        raise ValueError(f"No dated {name} entries for RSS")
    rows.sort(key=lambda row: row[0], reverse=True)
    root = ET.Element("rss", version="2.0")
    channel = ET.SubElement(root, "channel")
    ET.SubElement(channel, "title").text = "UAS Patterns — " + name.title()
    ET.SubElement(channel, "link").text = SITE + ("/brief/" if name == "brief" else "/patterns/")
    ET.SubElement(channel, "description").text = "Public research leads and dated evidence from UAS Patterns."
    ET.SubElement(channel, "lastBuildDate").text = format_datetime(rows[0][0], usegmt=True)
    ET.SubElement(channel, f"{{{ATOM}}}link", href=f"{SITE}/{name}.xml", rel="self", type="application/rss+xml")
    for date, title, url, description, key in rows:
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = title
        ET.SubElement(item, "link").text = url
        ET.SubElement(item, "guid", isPermaLink="false").text = key
        ET.SubElement(item, "pubDate").text = format_datetime(date, usegmt=True)
        ET.SubElement(item, "description").text = escape(description or title)
    path = Path(out) / (name + ".xml")
    ET.indent(root)
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    doc = ET.parse(path)
    if len(doc.findall("./channel/item")) != len(rows):
        raise ValueError(f"Incomplete {name} RSS")


def write_feeds(source, out):
    source = Path(source)
    def read(name):
        return json.loads((source / name).read_text(encoding="utf-8"))

    flags = read("flags.json" if (source / "flags.json").exists() else "pie_flags.json")
    items = []
    for row in flags:
        date = timestamp(row.get("changed_at")) or timestamp(row.get("timestamp"))
        if not date or not row.get("id") or not row.get("title"):
            continue
        key = str(row["id"])
        title, detail = row["title"], row.get("detail")
        if title.startswith("UAS procurement signal: $"):
            title, detail = "Correction — unsupported procurement total withdrawn", ""
        items.append((date, title, SITE + "/patterns/#flag=" + quote(key, safe=""), detail, key))
    feed("flags", items, out)

    history = read("pie_brief_history.json")
    days = history.get("days", []) if isinstance(history, dict) else history
    dated = {}
    for row in [*days, read("pie_brief.json")]:
        date = timestamp(row.get("generated_at")) or timestamp(row.get("date"))
        if not date or not row.get("headline"):
            continue
        day = (timestamp(row.get("date")) or date).date().isoformat()
        title = row["headline"]
        detail = (row.get("lead_story") or {}).get("body") or title
        if "highest near-term supply risk since 2024" in title or "UAS procurement signal: $" in title:
            title, detail = "Correction — unsupported comparison or award total withdrawn", ""
        dated[day] = (date, title, SITE + "/brief-archive/?d=" + day, detail, "pie-brief-" + day)
    feed("brief", list(dated.values()), out)
