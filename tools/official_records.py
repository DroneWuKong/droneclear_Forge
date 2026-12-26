"""Bounded public-source samples for both UAS sites. No credentials or raw personal data."""
import csv
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'forge-source/official_records.json'
UK = 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages'
FR = 'https://www.federalregister.gov/api/v1/documents.json'
TED = 'https://api.ted.europa.eu/v3/notices/search'
NTSB = 'https://data.ntsb.gov/avdata/FileDirectory/DownloadFile?fileID=avall.zip'
CF = 'https://www.contractsfinder.service.gov.uk/harvester/Notices/Data/CSV/'
TOPIC = re.compile(r'\b(?:drones?|uavs?|rpas|s?uas|uncrewed air\w*|unmanned air\w*|remotely piloted air\w*)\b', re.I)
TODAY = datetime.now(timezone.utc).date()
LIMIT = 80


def fetch(url, payload=None, limit=12_000_000):
    body = json.dumps(payload).encode() if payload else None
    req = Request(url, data=body, headers={'User-Agent':'UAS-Public-Records/1.0 (+https://uas-patterns.com/)',
                                         'Content-Type':'application/json', 'Accept':'*/*'})
    with urlopen(req, timeout=25) as response:
        if response.status != 200 or urlsplit(response.url).scheme != 'https':
            raise ValueError('Unexpected transport response')
        raw = response.read(limit + 1)
        if not raw or len(raw) > limit:
            raise ValueError('Empty or oversized response')
        return raw


def add(out, key, stamp, title, stage, url, **details):
    key = str(key or '').strip()
    title = ' '.join((title or '').split())[:250]
    if not key or not title or not re.fullmatch(r'[A-Za-z0-9._:/-]{1,150}',key):
        return
    try:
        day = date.fromisoformat(stamp[:10])
    except (TypeError, ValueError):
        return
    if day > TODAY or day.year < 1900:
        return
    out[key] = dict(id=key, date=day.isoformat(), title=title, kind=stage[:80], url=url, **{k:str(v)[:180] for k,v in details.items() if v})


def register():
    result = json.loads(fetch(FR+'?'+urlencode({'conditions[term]':'"unmanned aircraft"', 'order':'newest', 'per_page':100, 'fields[]':['document_number','publication_date','title','abstract','type','agencies','pdf_url','effective_on','docket_ids']},doseq=True)))
    rows = {}
    for r in result['results']:
        key = r['document_number']
        if TOPIC.search((r['title'] or '')+' '+(r.get('abstract') or '')):
            add(rows, key, r['publication_date'], r['title'], r['type'],
                'https://www.federalregister.gov/d/'+key,
                authority=', '.join(a['name'] for a in r.get('agencies', []) if a.get('name')),
                docket=', '.join(r.get('docket_ids') or []), effective=r.get('effective_on'),
                pdf=r.get('pdf_url'))
    if not rows:
        raise ValueError('No dated UAS publications')
    return rows


def ted():
    data = json.loads(fetch(TED, {'query':'(FT ~ "unmanned aircraft" OR FT ~ "drone") AND publication-date >= '+
                              (TODAY-timedelta(days=180)).strftime('%Y%m%d')+' SORT BY publication-date DESC',
                              'fields':['publication-number','notice-title','publication-date','notice-type'],
                              'page':1,'limit':100}))
    rows = {}
    for r in data['notices']:
        key = r['publication-number']
        titles = r['notice-title']
        title = titles.get('eng') or next(iter(titles.values()), '')
        if re.search(r'underwater|drones? (?:navals?|terrestres?)|ground drones?|marine drones?', title, re.I):
            continue
        stage = r.get('notice-type')
        label = {'can-standard':'Contract award notice','cn-standard':'Contract notice',
                 'pin-buyer':'Prior information notice'}.get(stage, 'EU notice')
        if re.fullmatch(r'\d+-\d{4}',key) and TOPIC.search(title):
            add(rows,key,r['publication-date'],title,label,
                'https://ted.europa.eu/en/notice/-/detail/'+key)
    if not rows:
        raise ValueError('No matching notices in sample')
    return rows


def find_tender():
    url = UK + '?limit=100'
    rows, seen = {}, set()
    for _ in range(12):
        if not url or url in seen:
            break
        if not url.startswith(UK+'?'):
            raise ValueError('Unexpected cursor host')
        seen.add(url)
        batch = json.loads(fetch(url))
        if not isinstance(batch['releases'],list):
            raise ValueError('Invalid release package')
        for r in batch['releases']:
            t = r.get('tender') or {}
            if not TOPIC.search((t.get('title') or '')+' '+(t.get('description') or '')):
                continue
            notice = r['id']
            if re.fullmatch(r'\d{6}-\d{4}',notice):
                add(rows,r['ocid']+'/'+notice,r['date'],t.get('title'),', '.join(r['tag']),
                    'https://www.find-tender.service.gov.uk/Notice/'+notice, authority=(r.get('buyer') or {}).get('name'))
        url = batch.get('links',{}).get('next')
        if len(rows) >= 15:
            break
        time.sleep(.35)
    return rows


def contracts():
    rows = {}
    successful = 0
    for i in range(1,15):
        day = TODAY-timedelta(days=i)
        if day.weekday() >= 5:
            continue
        try:
            data = fetch(CF+day.strftime('%Y/%m/%d'))
            reader = csv.DictReader(io.StringIO(data.decode('utf-8-sig')))
            if 'releases/0/tender/title' not in (reader.fieldnames or []):
                continue
            for r in reader:
                title = r['releases/0/tender/title'] or ''
                if not TOPIC.search(title+' '+(r.get('releases/0/tender/description') or '')):
                    continue
                match = re.fullmatch(r'https://www.contractsfinder.service.gov.uk/Published/Notice/releases/([0-9a-fA-F-]{36})\.json',r['uri'])
                if match:
                    add(rows,r['releases/0/ocid']+'/'+r['releases/0/id'],r['publishedDate'],title,r.get('releases/0/tag/0') or 'Notice',
                        'https://www.contractsfinder.service.gov.uk/Notice/'+match[1], authority=r.get('releases/0/buyer/name'))
            successful += 1
        except (OSError, ValueError, csv.Error):
            continue
    if not successful:
        raise ValueError('No valid dated export')
    return rows


def mdb_table(filename, table):
    with subprocess.Popen(['mdb-export','-D','%Y-%m-%d','-T','%Y-%m-%d',str(filename),table],
                          stdout=subprocess.PIPE,text=True,encoding='utf-8',errors='replace') as proc:
        yield from csv.DictReader(proc.stdout)
        if proc.wait() != 0:
            raise ValueError('Invalid investigation table')


def ntsb():
    rows = {}
    with tempfile.TemporaryDirectory() as temp:
        db = Path(temp)/'avall.mdb'
        with zipfile.ZipFile(io.BytesIO(fetch(NTSB,limit=160_000_000))) as archive:
            member = archive.getinfo('avall.mdb')
            if member.file_size > 900_000_000:
                raise ValueError('Oversized investigation dataset')
            with archive.open(member) as src, db.open('wb') as target:
                shutil.copyfileobj(src,target)
        # Only explicit unmanned markers qualify. Never publish owner or operator fields.
        craft = {}
        for a in mdb_table(db,'aircraft'):
            if a['unmanned'] == '1':
                craft.setdefault(a['ev_id'],set()).add((a['acft_make']+' '+a['acft_model']).strip())
        for e in mdb_table(db,'events'):
            if e['ev_id'] in craft:
                key = e['ntsb_no'].strip()
                title = ' · '.join(sorted(craft[e['ev_id']])) or 'Unmanned aircraft'
                add(rows,key,e['ev_date'],key+' — '+title,'Investigation · event date',
                    'https://data.ntsb.gov/avdata/', event=e['ev_id'], updated=e['lchg_date'][:10])
    if not rows:
        raise ValueError('No explicitly marked unmanned aircraft')
    return rows


def canada():
    root = 'https://opendatatc.tc.canada.ca/CADORS_'
    def table(name):
        raw = fetch(root+name+'.csv', limit=140_000_000)
        yield from csv.DictReader(io.TextIOWrapper(io.BytesIO(raw), encoding='utf-8-sig', newline=''))
    ids = {r['cadorsnumber'] for r in table('Aircraft_Information')
           if r['Categorydescriptione'] == 'Unmanned Aircraft'}
    rows = {}
    for event in table('Occurrence_Information'):
        key = event['cadorsnumber']
        if key in ids:
            add(rows,key,event['occurrencedate'],key+' — '+event['occurrencetypedescriptione']+
                ' involving an unmanned aircraft','Occurrence report · event date',
                'https://open.canada.ca/data/en/dataset/a348c1d1-2392-4595-b5e2-c6a244a7e87f')
    if not rows:
        raise ValueError('No joined Canadian occurrence records')
    return rows


SOURCES = {
    'Federal Register': register, 'Find a Tender': find_tender, 'Contracts Finder': contracts,
    'EU TED': ted, 'NTSB': ntsb, 'Transport Canada CADORS': canada,
}


def refresh(previous, sources=SOURCES):
    def collect(item):
        name, source = item
        old = previous.get(name, {})
        checked = datetime.now(timezone.utc).isoformat(timespec='seconds')
        try:
            fresh = source()
            # Keep a rolling window of independently identified notices. Bulk tables replace in full.
            history = {} if source in (ntsb, canada) else {r['id']:r for r in old.get('rows', [])}
            history.update(fresh)
            rows = sorted(history.values(), key=lambda r:(r['date'],r['id']), reverse=True)[:LIMIT]
            print(name, 'sample', len(fresh), 'retained', len(rows), flush=True)
            return name, dict(checked=checked, success=checked, status='ok' if fresh else 'no matches',
                              rows=rows, matched=len(fresh))
        except Exception as exc:
            print(name, 'refresh failed', type(exc).__name__, str(exc)[:130], flush=True)
            return name, dict(checked=checked, success=old.get('success'), status='refresh failed',
                              rows=old.get('rows',[]), matched=None)
    with ThreadPoolExecutor(3) as pool:
        return dict(pool.map(collect, sources.items()))


if __name__ == '__main__':
    prior = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    result = refresh(prior)
    if not any(source['rows'] for source in result.values()):
        raise SystemExit('No publishable source data')
    stage = OUTPUT.with_suffix('.tmp')
    stage.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    os.replace(stage, OUTPUT)
