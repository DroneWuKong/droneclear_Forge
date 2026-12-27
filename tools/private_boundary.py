"""Check the final Pages output before either deployment path can upload it."""
import gzip
import hashlib
import json
from fnmatch import fnmatchcase
from pathlib import Path
import zipfile


def check_private_boundary(root, public_models):
    root = Path(root)
    private = root / 'private'
    routes = json.loads((root / '_routes.json').read_text())
    gated = [p for p in private.rglob('*') if p.is_file()]
    urls = ['/' + p.relative_to(root).as_posix() for p in gated]
    urls += [u.removesuffix('index.html') for u in urls if u.endswith('/index.html')]
    if '/private/*' not in routes['include'] or any(
            fnmatchcase(url, rule) for rule in routes['exclude'] for url in urls):
        raise ValueError('Expected Pages authentication for every private asset')

    review = json.loads((private / 'data/ddg-review.json').read_text())
    markers = [review['revision'].encode()]
    markers.extend(row['note'].encode() for row in review['disclosures'] if len(row['note']) >= 64)
    protected = {hashlib.sha256(p.read_bytes()).digest() for p in gated if p.stat().st_size}
    # Only reviewed bytes at their declared paths may be shared across libraries.
    approved = {}
    for release in public_models:
        for item in release['files']:
            name = Path(item['path']).name
            digest = bytes.fromhex(item['sha256'])
            approved['models/files/' + name] = digest
            approved['models/files/' + release['package'] + '/' + name] = digest

    def inspect(name, data):
        digest = hashlib.sha256(data).digest()
        if digest in protected and approved.get(name) != digest:
            raise ValueError('Gated file copied to public output')
        if any(marker in data for marker in markers):
            raise ValueError('Private review text in public output')

    for path in root.rglob('*'):
        if private in path.parents or not path.is_file():
            continue
        name = path.relative_to(root).as_posix()
        data = path.read_bytes()
        inspect(name, data)
        if path.suffix in ('.gz', '.gzip'):
            inspect(name, gzip.decompress(data))
        elif path.suffix == '.zip':
            with zipfile.ZipFile(path) as archive:
                for entry in archive.infolist():
                    if not entry.is_dir():
                        inspect(name + '/' + entry.filename, archive.read(entry))
