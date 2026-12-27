#!/usr/bin/env python3
"""
Forge Static Site Builder

Builds static HTML pages for Netlify deployment from source files.
- Clones drone-integration-handbook repo for canonical parts-db data
- Assembles forge_database.json from handbook JSON files + local industry data
- Strips {% load static %} and {% static 'file' %} template tags
- Injects forge-static-adapter.js before any app scripts
- Copies all assets to a build/ directory ready for Cloudflare Pages
"""

import os
import re
import shutil
import json
import subprocess
import sys
import hashlib
import argparse
import tempfile
import base64
import zipfile
import gzip
from datetime import datetime, timezone
from html import escape as html_escape, unescape as html_unescape
from html.parser import HTMLParser
from urllib.parse import urlsplit
from pathlib import Path
from tools.pages_asset_limits import PAGES_MAX_ASSET_BYTES, validate_pages_asset_sizes
from tools.public_brand_assets import write_brand_assets

SRC_DIR = 'forge-source'
BUILD_DIR = 'build'

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(errors='replace')

# ── forge_database.json cache-buster ─────────────────────────────────────────
# `/static/*` is served `immutable, max-age=1yr` (see _headers) on the
# assumption that every asset URL carries a `?v=` buster. forge_database.json
# was fetched WITHOUT one, so refreshed parts/platform/category counts stayed
# pinned to a stale cached copy for up to a year — the page would flash the
# correct hardcoded numbers, then snap to the cached-stale data. We append a
# content-hash buster to every forge_database.json reference (HTML + JS) so a
# data refresh produces a new URL (cache miss → fresh fetch) while unchanged
# data keeps hitting cache. Computed lazily AFTER sync_handbook_data() has
# written the merged DB, so the hash reflects the actually-deployed bytes.
_DB_VERSION_CACHE = None
# Match `forge_database.json` not already followed by `?` (idempotent) and not
# part of a longer name (e.g. forge_database.schema.json is unaffected).
_DB_BUSTER_RE = re.compile(r'forge_database\.json(?!\?)')


def _db_version():
    """Short content hash of the deployed forge_database.json (cached)."""
    global _DB_VERSION_CACHE
    if _DB_VERSION_CACHE is None:
        try:
            with open(os.path.join(SRC_DIR, 'forge_database.json'), 'rb') as f:
                _DB_VERSION_CACHE = hashlib.sha1(f.read()).hexdigest()[:10]
        except Exception:
            _DB_VERSION_CACHE = '0'
    return _DB_VERSION_CACHE


def add_db_cache_buster(text):
    """Append `?v=<hash>` to bare forge_database.json references."""
    return _DB_BUSTER_RE.sub(lambda m: f'{m.group(0)}?v={_db_version()}', text)

# Pages to process  [rebuild 2026-04-10]
PAGES = {
    'index.html': 'builder/index.html',      # /builder/
    'mission-control.html': 'index.html',      # / (home — The Bench)
    'academy.html': 'academy/index.html',
    'support.html': 'support/index.html',
    'donate.html': 'donate/index.html',
    'audit.html': 'audit/index.html',
    'editor.html': 'library/index.html',
    'guide.html': 'guide/index.html',
    'template.html': 'template/index.html',
    'platforms.html': 'platforms/index.html',
    'browse.html': 'browse/index.html',
    'suppliers.html': 'suppliers/index.html',
    'contribute.html': 'contribute/index.html',
    'slam-selector.html': 'slam/index.html',
    'slam-guide.html': 'slam-guide/index.html',
    'openhd-guide.html': 'openhd-guide/index.html',
    'mesh-guide.html': 'mesh-guide/index.html',
    'tak-guide.html': 'tak-guide/index.html',
    'ai-guide.html': 'ai-guide/index.html',
    'cuas-guide.html': 'cuas-guide/index.html',
    'swarm-guide.html': 'swarm-guide/index.html',
    'swarm-selector.html': 'swarm/index.html',
    'guides-hub.html': 'guides/index.html',
    'autonomy.html': 'autonomy/index.html',
    'fc-firmware-guide.html': 'fc-firmware-guide/index.html',
    'compliance.html': 'compliance/index.html',
    'spec-sheets.html': 'spec-sheets/index.html',
    'compliance-matrix.html': 'compliance-matrix/index.html',
    'dossier.html': 'dossier/index.html',
    'timeline.html': 'timeline/index.html',
    'compare.html': 'compare/index.html',
    'cost.html': 'cost/index.html',
    'intel-home.html': 'intel/index.html',
    'intel.html': 'intel/feed/index.html',
    'intel-health.html': 'intel-health/index.html',
    # 'ddg.html': 'ddg/index.html',  # DDG (Defense Drone Gauntlet) temporarily disabled — re-enable by uncommenting
    'vault.html': 'vault/index.html',
    'troubleshoot.html': 'troubleshoot/index.html',  # Unlisted — no nav links
    'industry.html': 'industry/index.html',
    'intel-dfr.html': 'intel-dfr/index.html',
    'intel-commercial.html': 'intel-commercial/index.html',
    'payload-compare.html': 'payload-compare/index.html',
    'stack-builder.html': 'stack-builder/index.html',
    'circuit-forge.html': 'circuit-forge/index.html',
    'tools.html': 'tools/index.html',
    'wingman.html': 'wingman/index.html',
    'start.html': 'start/index.html',
    'forge-home.html': 'forge/index.html',
    'ecosystem.html': 'ecosystem/index.html',
    'partners.html': 'partners/index.html',
    'report.html': 'report/index.html',
    'waiver.html': 'waiver/index.html',
    'terms.html': 'terms/index.html',
    'privacy.html': 'privacy/index.html',
    'pid-tuning.html': 'pid-tuning/index.html',
    'patterns.html': 'patterns/index.html',
    'brief.html': 'brief/index.html',
    'patterns-home.html': 'patterns-home/index.html',
    'priorities.html': 'priorities/index.html',
    'ask-pie.html': 'ask-pie/index.html',
    'evidence-lab.html': 'evidence-lab/index.html',
    'tools-home.html': 'tools-home/index.html',
    'software-library.html': 'software-library/index.html',
    'test-lab.html': 'test-lab/index.html',
    'session-recorder.html': 'session-recorder/index.html',
    'models.html': 'models/index.html',
    'tracker.html': 'tracker/index.html',
    'grants.html': 'grants/index.html',
    'regs.html': 'regs/index.html',
    'verify.html': 'verify/index.html',
    'analytics.html': 'analytics/index.html',
    'clock.html': 'clock/index.html',
    'uas-hub.html': 'hub/index.html',       # /hub/ — UAS- landing page, all 5 domains
    'gallery.html': 'gallery/index.html',
    'entity-graph.html': 'entity-graph/index.html',
    # Patterns Hub lens pages — fed by data/*.json synced from Ai-Project pie-daily.yml
    'adversary-bom.html': 'adversary-bom/index.html',
    'mirroring.html': 'mirroring/index.html',
    'actors.html': 'actors/index.html',
    'ttps.html': 'ttps/index.html',
    'evasion.html': 'evasion/index.html',
    'market-lens.html': 'market-lens/index.html',
    'forecast-accountability.html': 'forecast-accountability/index.html',
    'pie-trends.html': 'pie-trends/index.html',
    'pie-search.html': 'pie-search/index.html',   # global search over flags/predictions/actors/entities/articles
    'brief-archive.html': 'brief-archive/index.html',  # historical daily-brief browser (pie_brief_history)
    'data-status.html': 'data-status/index.html',
    'miner-health.html': 'miner-health/index.html',    # pipeline health / data provenance board
    'lexicon.html': 'lexicon/index.html',         # estimative-language reference
    'api-docs.html': 'api-docs/index.html',       # /api/data reference (NOT /api/* — that's worker-routed)
    # Doctrine submission + audit (Cloudflare/Netlify-Function backed)
    'contribute-doctrine.html': 'contribute-doctrine/index.html',
    'audit-doctrine.html': 'audit-doctrine/index.html',
    # ── PRIVATE gated area (Cloudflare Access on /private/*; see docs/PRIVATE_GATE.md) ──
    # DDG is served ONLY here (the public /ddg/ route above stays disabled).
    'private/index.html': 'private/index.html',
    'private/dossiers.html': 'private/dossiers/index.html',
    'private/supply-web.html': 'private/supply-web/index.html',
    'private/data.html': 'private/data/index.html',
    'private/models.html': 'private/models/index.html',
    'private/components-bom.html': 'private/components-bom/index.html',
    'private/catalog.html': 'private/catalog/index.html',
    'private/drone-config.html': 'private/drone-config/index.html',
    'ddg.html': 'private/ddg/index.html',
}

# Public routes materialized from pinned upstream bytes during production
# builds rather than copied from forge-source/. The public-site auditor reads
# this literal alongside PAGES so source HTML can link to generated manifests.
GENERATED_ROUTES = {
    '/models/catalog.json',
    '/system-tests/forge-system-tests.zip',
    '/system-tests/run_tests.py',
    '/system-tests/profiles.json',
    '/system-tests/config.example.json',
    '/system-tests/README.txt',
    '/system-tests/LICENSE.txt',
    '/system-tests/SHA256SUMS.txt',
    '/session-recorder/forge-session-helper.zip',
    '/session-recorder/README.txt',
    '/session-recorder/SOP.md',
    '/session-recorder/LIVE_TEAM_GUIDE.txt',
    '/session-recorder/LICENSE.txt',
    '/session-recorder/SHA256SUMS.txt',
    '/session-recorder/app.webmanifest',
    '/session-recorder/sw.js',
}

# Static assets to copy (JS, CSS, JSON, images)
STATIC_EXTENSIONS = {'.js', '.mjs', '.css', '.json', '.xml', '.txt', '.png', '.jpg', '.svg', '.ico', '.gif', '.webp'}

# Only these reviewed artifacts leave the private Ai-Project checkout during a
# gated Forge build. Hashes bind the descriptions below to exact bytes and make
# the export fail closed if an upstream artifact changes unexpectedly.
PRIVATE_MODEL_BUNDLES = (
    {
        'id': 'ssd-apb-runtime',
        'name': 'SSD MobileNet APB runtime',
        'status': 'DEFAULT DEPLOYMENT',
        'status_tone': 'ready',
        'summary': 'The detector pair selected by the current APB service for general person and vehicle context detection.',
        'use_with': 'Prismo APB wingman-detector with --arch ssd and TensorFlow Lite.',
        'install': '/data/wingman/detector/assets/models/',
        'portability': 'Medium — TFLite is portable, but the host must support TFLite_Detection_PostProcess and the documented 300×300 RGB UINT8 contract.',
        'share_note': 'Authorized internal use. Exact upstream license evidence is not pinned, so do not publish as an open public download.',
        'package': 'ssd-mobilenet-apb-runtime.zip',
        'files': (
            {'path': 'apb/detector/assets/models/ssd_mobilenet_v2_coco_quant_postprocess.tflite', 'bytes': 6220797, 'sha256': '42fb3d70ffb7bb37dd518f730f7be784b831c2078f30c497d0019cc2e987fa26', 'role': 'TFLite detector'},
            {'path': 'apb/detector/assets/models/ssd_mobilenet_labels.txt', 'bytes': 660, 'sha256': 'ef13ecf0059e44b57d63f17544d9674083d464c5742b41af3d9596f9661fa861', 'role': 'Required COCO labels'},
        ),
    },
    {
        'id': 'cuas-v3-apb-bench',
        'name': 'CUAS v3 APB bench candidate',
        'status': 'BENCH ONLY',
        'status_tone': 'caution',
        'summary': 'Drone, bird, airplane, and helicopter YOLOv5n detector. NPU delegation passed, but false-lock and full-stack field gates remain open.',
        'use_with': 'Prismo APB wingman-detector with --arch yolov5n, the documented anchors, and the Vivante delegate.',
        'install': '/data/wingman/detector/assets/models/ for controlled bench or replay evaluation; do not replace the default service yet.',
        'portability': 'Medium — the TFLite graph can move, but preprocessing, anchors, output decoding, labels, and NPU support are part of its contract.',
        'share_note': 'Authorized engineering evaluation only; not a field-qualified or flight-qualified release.',
        'package': 'cuas-v3-apb-bench.zip',
        'files': (
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-int8.tflite', 'bytes': 1935088, 'sha256': '21621a99da2fdfe531f3bc78c9333b0dbae455982aca211702f51f24ff07b56d', 'role': 'INT8 TFLite detector'},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-labels.txt', 'bytes': 31, 'sha256': 'b4b42d0d574286bbac6f42bcac7e5bd1c412cb758d8fd4172fef9eeadd66a7ef', 'role': 'Required class labels'},
        ),
    },
    {
        'id': 'cuas-v3-developer',
        'name': 'CUAS v3 developer sources',
        'status': 'DEVELOPER ONLY',
        'status_tone': 'developer',
        'summary': 'The exchange graph and training checkpoint used to inspect, convert, retrain, or fine-tune the CUAS family.',
        'use_with': 'ONNX Runtime or a model converter for .onnx; matching PyTorch/YOLOv5 code for .pt.',
        'install': 'Do not install these on the APB. Keep them on a development workstation.',
        'portability': 'ONNX is the most framework-neutral artifact. The PyTorch checkpoint depends on compatible YOLOv5 code and is not a drop-in runtime model.',
        'share_note': 'Authorized developers only; preserve the SHA256 and the accompanying model card when transferring.',
        'package': 'cuas-v3-developer-sources.zip',
        'files': (
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640.onnx', 'bytes': 7101832, 'sha256': '22004543bfff25445fa8aa12477fec6674332faba63893f666aa7972005faa9e', 'role': 'ONNX exchange graph'},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-best.pt', 'bytes': 3907048, 'sha256': '2e68ef4410c055cdba6b5246da3739436163e1a481ef4f939c5339244989381e', 'role': 'PyTorch training checkpoint'},
        ),
    },
)

PRIVATE_DOCTRINE_DATA = {
    'id': 'doctrine-semantic-index',
    'name': 'Doctrine semantic-search index',
    'status': 'SERVER DATA — NOT A MODEL',
    'status_tone': 'data',
    'summary': 'A row-aligned vector matrix and metadata for cloud semantic retrieval. It cannot perform inference by itself.',
    'use_with': 'services/pipeline/doctrine/retrieve.py plus 1,536-dimension query embeddings from the matching embedding family.',
    'install': 'Server or research workstation only. Do not copy this pair into the APB detector model directory.',
    'portability': 'Low across embedding families: every query and indexed row must use the same 1,536-dimension embedding contract.',
    'share_note': 'Source links require Ai-Project repository access. The files remain at source because they exceed the dashboard static-asset policy.',
    'files': (
        {'path': 'data/doctrine/index.npy', 'bytes': 113578112, 'sha256': 'a60f142bc5b8c90a2bc82f840b41d34ff4c4f36a721045766c0942f5f5f7b5ea', 'role': '18,486 × 1,536 float32 vector matrix'},
        {'path': 'data/doctrine/index_meta.json', 'bytes': 39167071, 'sha256': 'b999701be6f1704afff6be3880e5b01a124ad7f357e66d657aab81a1367c1dca', 'role': 'Row-aligned source and chunk metadata'},
    ),
}

PRIVATE_RETIRED_MODEL_FILES = (
    {'name': 'cuas-v3-yolov5n-640-fp32.tflite', 'reason': 'Unused CPU-only export; superseded by the retained INT8, ONNX, and PyTorch artifacts.'},
    {'name': 'cuas-v3-yolov5n-640-fp32-new.tflite', 'reason': 'Unreproducible comparison export with no recorded exporter or accuracy delta.'},
)

# Public developer preview. This is one trained detector family in multiple
# runtime formats, not four separately trained models. Exact hashes bind the
# downloads and the explanatory model card to the reviewed upstream bytes.
# Publication does not imply an open-source or commercial-use license.
PUBLIC_MODEL_RELEASES = (
    {
        'id': 'cuas-v3-yolov5n-640',
        'name': 'CUAS v3 YOLOv5n 640',
        'status': 'EXPERIMENTAL — BENCH ONLY',
        'status_tone': 'caution',
        'summary': 'A compact object detector for drone, bird, airplane, and helicopter classes. The same trained weights are provided in three formats for different developer workflows.',
        'task': 'Four-class aerial-object detection on 640×640 RGB input.',
        'audiences': (
            'Computer-vision developers evaluating or fine-tuning a detector.',
            'Edge/embedded developers integrating a TFLite inference pipeline.',
            'Researchers comparing aerial-object detection formats and results.',
        ),
        'use_with': 'ONNX Runtime, OpenCV DNN, or a compatible model converter for .onnx; matching PyTorch/YOLOv5 code for .pt; TensorFlow Lite plus the supplied labels and documented YOLOv5 decoding contract for .tflite.',
        'install': 'Workstation: keep the ONNX or PyTorch file in your project model directory. APB bench evaluation: place the INT8 TFLite file and labels together under /data/wingman/detector/assets/models/.',
        'portability': 'ONNX is the most framework-neutral option. PyTorch is best for compatible training code. TFLite is the smallest edge artifact, but preprocessing, output decoding, labels, and accelerator support remain part of the integration contract.',
        'validation': '100 epochs on 20,391 training and 7,316 validation images; overall mAP50 0.679 and drone-class mAP50 0.741. Isolated APB NPU graph delegation passed at 27.7224 ms per inference.',
        'limitations': 'No operational false-lock, full-stack field, environmental, authority, safety, or flight-qualification evidence. Do not use this preview to make autonomous, safety-critical, or enforcement decisions.',
        'license_status': 'Public download for technical inspection and evaluation. No public reuse, redistribution, sublicensing, or commercial-use license is granted. Contact jeremiah@midwestniceuas.com for permission.',
        'provenance_status': 'The retained training record is documented, but complete public redistribution clearance for every training-data source has not been established. Training data is not included.',
        'package': 'cuas-v3-yolov5n-640-developer-preview.zip',
        'files': (
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640.onnx', 'bytes': 7101832, 'sha256': '22004543bfff25445fa8aa12477fec6674332faba63893f666aa7972005faa9e', 'role': 'Recommended framework-neutral inference graph', 'format': 'ONNX', 'normalize_lf': False},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-best.pt', 'bytes': 3907048, 'sha256': '2e68ef4410c055cdba6b5246da3739436163e1a481ef4f939c5339244989381e', 'role': 'PyTorch/YOLOv5 training checkpoint; load only in a trusted Python environment', 'format': 'PyTorch', 'normalize_lf': False},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-int8.tflite', 'bytes': 1935088, 'sha256': '21621a99da2fdfe531f3bc78c9333b0dbae455982aca211702f51f24ff07b56d', 'role': 'Quantized edge inference graph', 'format': 'TFLite INT8', 'normalize_lf': False},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640-labels.txt', 'bytes': 31, 'sha256': 'b4b42d0d574286bbac6f42bcac7e5bd1c412cb758d8fd4172fef9eeadd66a7ef', 'role': 'Required class order: drone, bird, airplane, helicopter', 'format': 'Labels', 'normalize_lf': True},
            {'path': 'apb/detector/assets/models/cuas-v3-yolov5n-640.md', 'bytes': 4273, 'sha256': '1d18765bc84abf03354e971a2d252f9dc5eae4d00bc53a8f4ffd19090ce55e33', 'role': 'Model card: training, metrics, runtime contract, and open validation gates', 'format': 'Documentation', 'normalize_lf': True},
        ),
    },
)

PUBLIC_MODEL_WITHHELD = (
    {'name': 'SSD MobileNet APB runtime', 'reason': 'A third-party dependency, not one of our trained models; exact upstream license evidence is not pinned.'},
    {'name': 'NanoDet VisDrone run', 'reason': 'Training completion was recorded, but the trained artifact was not retained in the repository.'},
    {'name': 'YOLOv5s 1280 run', 'reason': 'The recorded run stopped at epoch 136 of 149 and no final artifact was retained.'},
    {'name': 'Retired FP32 TFLite exports', 'reason': 'Unused or unreproducible comparison exports superseded by the retained INT8, ONNX, and PyTorch artifacts.'},
    {'name': 'Doctrine semantic index', 'reason': 'Search data rather than a trained detector; it remains in the gated data workspace.'},
)

# Files that must NOT appear in the public build/ static/ directory.
# These are served by forge-data.mjs with tier-based auth.
# forge_orqa_configs.json is NEVER served at any tier.
GATED_FROM_BUILD = {
    # commercial tier
    'intel_articles.json', 'intel_companies.json', 'intel_platforms.json', 'intel_programs.json',
    # pie_brief.json and pie_brief_history.json are in PUBLIC_SLICES in forge-data.mjs
    # and must be present at /static/ for the free-tier freeSummary path to work.
    'pie_trends.json', 'pie_weekly.json',
    'predictions_best.json', 'predictions_archive.json', 'llm_predictions.json',
    'gap_analysis_latest.json', 'entity_graph.json',
    'forge_intel.json', 'commercial_master.json',
    'solicitations.json',
    # dfr tier
    'dfr_master.json',
    # agency tier
    'defense_master.json',
    # NEVER served
    'forge_orqa_configs.json',
}

# Cloudflare Pages rejects any individual asset larger than 25 MiB.  The
# upstream article corpus keeps the complete scraped body in Ai-Project; the
# deployed fallback only needs enough body text for search/detail context.
DEPLOYED_ARTICLE_BODY_CHARS = 2000
PAGES_JSON_MAX_DECODED_BYTES = 64 * 1024 * 1024


def copy_root_intel_file(src, dst, fname):
    """Copy an intel fallback, bounding the article corpus for Pages."""
    if fname != 'intel_articles.json':
        shutil.copy2(src, dst)
        return

    with open(src, 'r', encoding='utf-8') as handle:
        articles = json.load(handle)
    if not isinstance(articles, list):
        raise ValueError('intel_articles.json must contain a JSON array')

    for article in articles:
        if not isinstance(article, dict):
            raise ValueError('intel_articles.json rows must be JSON objects')

    def encode_projection(body_chars):
        projected = []
        for article in articles:
            row = dict(article)
            body = row.get('body_text')
            if isinstance(body, str) and len(body) > body_chars:
                row['body_text'] = body[:body_chars]
                row['body_text_truncated'] = True
            projected.append(row)
        return json.dumps(projected, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

    body_chars = DEPLOYED_ARTICLE_BODY_CHARS
    deployed = encode_projection(body_chars)
    compressed = None
    if len(deployed) > PAGES_MAX_ASSET_BYTES:
        # Preserve metadata and the existing bounded body projection. If even
        # metadata alone exceeds the plain asset limit, use the same bounded,
        # checksummed gzip transport already used by the Pages research index.
        deployed = encode_projection(0)
        body_chars = 0
        if len(deployed) > PAGES_MAX_ASSET_BYTES:
            if len(deployed) > PAGES_JSON_MAX_DECODED_BYTES:
                raise ValueError('Intel article metadata alone exceeds the decoded transport limit')
            compressed = gzip.compress(deployed, compresslevel=6, mtime=0)
            if len(compressed) > PAGES_MAX_ASSET_BYTES:
                raise ValueError('Intel article metadata alone exceeds the compressed Pages asset limit')
        else:
            low, high = 1, DEPLOYED_ARTICLE_BODY_CHARS - 1
            while low <= high:
                candidate_chars = (low + high) // 2
                candidate = encode_projection(candidate_chars)
                if len(candidate) <= PAGES_MAX_ASSET_BYTES:
                    body_chars, deployed = candidate_chars, candidate
                    low = candidate_chars + 1
                else:
                    high = candidate_chars - 1

    # Keep the existing plain format when possible; a compressed publication
    # never leaves a legacy plain copy that can supersede the current transport.
    target = Path(dst)
    gzip_path = target.with_name(target.name + '.gzip')
    metadata_path = target.with_suffix('.metadata.json')
    digest = hashlib.sha256(deployed).hexdigest()
    if compressed is not None:
        metadata = {'schema': 'kv-json-gzip-v1', 'encoding': 'gzip',
                    'uncompressed_bytes': len(deployed), 'sha256': digest}
        metadata_bytes = json.dumps(metadata, separators=(',', ':')).encode('utf-8')
        if len(metadata_bytes) > PAGES_MAX_ASSET_BYTES:
            raise ValueError('Intel article metadata alone exceeds the Pages transport manifest limit')
        gzip_path.write_bytes(compressed)
        metadata_path.write_bytes(metadata_bytes)
        target.unlink(missing_ok=True)
    else:
        target.write_bytes(deployed)
        gzip_path.unlink(missing_ok=True)
        metadata_path.unlink(missing_ok=True)
    # Keep the original publication hash and the deterministic Pages projection
    # connected. The compacted JSON cannot have the same hash as the input.
    manifest_path = os.path.join(os.path.dirname(dst), 'publication_inputs.json')
    if os.path.isfile(manifest_path):
        with open(manifest_path, encoding='utf-8') as handle:
            manifest = json.load(handle)
        for input_row in manifest.get('inputs', {}).values():
            if fname not in input_row.get('destinations', []):
                continue
            source_sha = hashlib.sha256(Path(src).read_bytes()).hexdigest()
            if input_row.get('sha256') == source_sha and input_row.get('revision_verified') is True:
                input_row.setdefault('projections', {})[fname] = {
                    'source_sha256': source_sha,
                    'sha256': digest,
                    'transform': f'intel-article-body-prefix-{body_chars}-v1',
                    'body_prefix_chars': body_chars,
                    'article_count': len(articles),
                    'bytes': len(deployed),
                    **({'transport': 'gzip-v1', 'stored_bytes': len(compressed)} if compressed is not None else {}),
                }
                with open(manifest_path, 'w', encoding='utf-8') as handle:
                    json.dump(manifest, handle, sort_keys=True, separators=(',', ':'))
            break


def strip_django_tags(html):
    """Remove Django template tags and convert to plain HTML paths."""
    # Remove {% load static %}
    html = re.sub(r'\{%\s*load\s+static\s*%\}\s*\n?', '', html)
    
    # Replace {% static 'file.ext' %} and {% static "file.ext" %} with relative path
    html = re.sub(r"\{%\s*static\s+'([^']+)'\s*%\}", r'static/\1', html)
    html = re.sub(r'\{%\s*static\s+"([^"]+)"\s*%\}', r'static/\1', html)
    
    # Replace {{ dc_version }} with static version string
    html = re.sub(r'\{\{\s*dc_version\s*\}\}', 'Forge v1.0', html)
    
    # Remove any remaining {{ ... }} template variables (replace with empty)
    html = re.sub(r'\{\{[^}]+\}\}', '', html)
    
    # Remove any remaining {% ... %} template tags
    html = re.sub(r'\{%[^%]+%\}', '', html)
    
    return html


def inject_adapter(html, depth=0):
    """Inject forge-static-adapter.js before the first app <script> tag."""
    prefix = '../' * depth if depth > 0 else ''
    adapter_tag = f'    <script src="{prefix}static/forge-static-adapter.js"></script>\n'
    
    # Insert before the first local app <script> (static/ or ../static/)
    # But after CDN scripts (phosphor, three.js, codemirror)
    pattern = r'(<script\s+src="(?:\.\./)*static/)'
    match = re.search(pattern, html)
    if match:
        pos = match.start()
        html = html[:pos] + adapter_tag + html[pos:]
    else:
        # Fallback: insert before </body>
        html = html.replace('</body>', adapter_tag + '</body>')

    return html


_ASSET_HASH_CACHE = {}


def _asset_version(rel_path):
    """8-char content hash of a built /static asset, or None if absent."""
    if rel_path not in _ASSET_HASH_CACHE:
        import hashlib
        fpath = os.path.join(BUILD_DIR, *rel_path.split('/'))
        v = None
        if os.path.exists(fpath):
            with open(fpath, 'rb') as f:
                v = hashlib.md5(f.read()).hexdigest()[:8]
        _ASSET_HASH_CACHE[rel_path] = v
    return _ASSET_HASH_CACHE[rel_path]


def add_asset_cache_busters(html):
    """Version local JS, ES module and CSS references by their built bytes.

    /static/* is served with a 1-year immutable Cache-Control (_headers), so
    an unversioned reference pins returning visitors to a stale copy until the
    cache expires — deploys silently don't propagate. Replace manual ?v= values
    too: a fixed version is not evidence that an asset stayed unchanged. Run after
    static assets are copied into BUILD_DIR so the hash reflects the built file.
    """
    from html import escape, unescape
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    def _sub(m):
        attr, quote, prefix, rel, suffix = m.group(1), m.group(2), m.group(3) or '', m.group(4), m.group(5)
        v = _asset_version(rel)
        if not v:
            return m.group(0)
        parsed = urlsplit(prefix + rel + unescape(suffix))
        query = [(k, value) for k, value in parse_qsl(parsed.query, keep_blank_values=True) if k != 'v']
        query.append(('v', v))
        url = urlunsplit(('', '', parsed.path, urlencode(query), parsed.fragment))
        return f'{attr}={quote}{escape(url, quote=True)}{quote}'
    return re.sub(r'''\b(src|href)=(['"])((?:\.\./)+|/)?(static/[^"'?#]+\.(?:mjs|js|css))([^"']*)\2''', _sub, html)


def version_script_dependencies():
    """Version local script dependencies before hashing HTML entrypoints.

    A shared digest of the copied script set handles transitive dependencies and
    cycles without recursive hash computation. Every build starts with source
    bytes, and a change to any script changes import/loader URLs and entrypoint
    bytes. Includes the dynamic dossier script loader. External URLs and missing
    or non-script resources are left alone.
    """
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    root = Path(BUILD_DIR, 'static').resolve()
    modules = {path: path.read_text(encoding='utf-8') for path in sorted(root.rglob('*')) if path.suffix in {'.js', '.mjs'} and path.is_file()}
    digest = hashlib.sha256()
    for path, source in modules.items():
        digest.update(path.relative_to(root).as_posix().encode('utf-8') + b'\0')
        digest.update(source.encode('utf-8') + b'\0')
    version = digest.hexdigest()[:16]
    pattern = re.compile(r'''(\b(?:from\s*|import\s*\(\s*|import\s+))(['"])(\.{1,2}/[^'"\s]+)\2''')
    loader_pattern = re.compile(r'''(\.src\s*=\s*)(['"])(/static/[^'"]+)\2(?=\s*(?:;|\n|$))''')
    for path, source in modules.items():
        def replace(match):
            parsed = urlsplit(match.group(3))
            target = (root / parsed.path.removeprefix('/static/')).resolve() if parsed.path.startswith('/static/') else (path.parent / parsed.path).resolve()
            if not target.is_relative_to(root) or target not in modules:
                return match.group(0)
            query = [(k, value) for k, value in parse_qsl(parsed.query, keep_blank_values=True) if k != 'v']
            query.append(('v', version))
            url = urlunsplit(('', '', parsed.path, urlencode(query), parsed.fragment))
            return match.group(1) + match.group(2) + url + match.group(2)
        path.write_text(loader_pattern.sub(replace, pattern.sub(replace, source)), encoding='utf-8', newline='\n')
    _ASSET_HASH_CACHE.clear()


# Optional analytics is loaded by static/analytics-consent.js only after a visitor opts in.
# Keeping the external Google tag out of the initial HTML avoids sending analytics
# requests before the visitor has made that choice.

# Minified Forge analytics snippet — injected into every page at build time
# Tracks: page views, scroll depth, time on page, outbound clicks, tab switches,
#         component views, searches, filters, Wingman queries, PIE flag views,
#         intel article views. All anonymous, no cookies, no PII.
_ANALYTICS_SNIPPET = r"""(function(){var E=(location.hostname==='localhost'||location.hostname==='127.0.0.1'?'http://localhost:8788':'')+'/api/analytics/ingest',S='sess_'+crypto.randomUUID().replace(/-/g,'').slice(0,16),T=Date.now(),q=[],t=null,PG=typeof __FORGE_PAGE__!=='undefined'?__FORGE_PAGE__:'unknown';function ev(tp,ac,p){q.push({event_id:crypto.randomUUID(),timestamp:new Date().toISOString(),surface:'forge',page:PG,event_type:tp,event_action:ac,context:{session_id:S,platform:/Android|iPhone|iPad/i.test(navigator.userAgent)?'mobile':'web',viewport:innerWidth+'x'+innerHeight,path:location.pathname},payload:p,data_policy:{collection_tier:'anonymous',retention_days:90,anonymized:true}});if(q.length>=20)fl();else if(!t)t=setTimeout(fl,5e3);}function fl(){if(t){clearTimeout(t);t=null;}if(!q.length)return;var b=q.splice(0);fetch(E,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({events:b}),keepalive:true}).catch(function(){});}ev('page_view','view',{path:location.pathname,title:document.title,page:PG,referrer:document.referrer?new URL(document.referrer).hostname:'direct'});var ds=[25,50,75,100],ht=new Set;addEventListener('scroll',function(){var pct=Math.round(scrollY/(Math.max(document.body.scrollHeight-innerHeight,1))*100),el=(Date.now()-T)/1e3;ds.forEach(function(d){if(pct>=d&&!ht.has(d)){ht.add(d);ev('engagement','scroll_depth',{path:location.pathname,depth_pct:d,time_sec:Math.round(el)});}});},{passive:true});document.addEventListener('click',function(e){var a=e.target.closest('a[href]');if(!a)return;try{var u=new URL(a.href);if(u.hostname!==location.hostname)ev('click','outbound_link',{from:location.pathname,to:u.hostname,text:a.textContent.trim().slice(0,80)});}catch(e){}});addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden'){ev('engagement','time_on_page',{path:location.pathname,duration_sec:Math.round((Date.now()-T)/1e3),deep_read:(Date.now()-T)>12e4});fl();}});addEventListener('pagehide',fl);window.__fa=window.__forgeAnalytics={search:function(q,cat,n){var l=(q||'').trim().length;ev('search','component_search',{query_length:l,category:cat,result_count:n,had_results:n>0});if(!n)ev('search','no_results',{query_length:l,category:cat});},filter:function(cat,filters,n){ev('filter','apply_filter',{category:cat,filter_names:Object.keys(filters||{}),result_count:n,zero_results:!n});if(!n)ev('search','no_results',{query:'',category:cat,filters:filters});},view:function(pid,cat,mfr,country,ndaa){ev('page_view','component_detail',{pid:pid,category:cat,manufacturer:mfr,country:country,ndaa_compliant:ndaa});},compare:function(a,b,cat){ev('compare','side_by_side',{pid_a:a,pid_b:b,category:cat});},tab:function(name){ev('navigation','tab_switch',{tab:name,page:PG});},query:function(q,cat,img){var text=(q||'').trim();ev('ai','wingman_query',{query_length:text.length,word_count:text?text.split(/\s+/).length:0,category:cat,has_image:!!img});},flag:function(id,sev,type){ev('intel','flag_view',{flag_id:id,severity:sev,flag_type:type});},intel:function(src,art){ev('intel','article_view',{source:src,article_id:art});},flush:fl};})();"""

# Page slug mapping — used to set __FORGE_PAGE__ per page
_PAGE_SLUGS = {
    'index.html': 'builder', 'mission-control.html': 'home',
    'patterns.html': 'patterns', 'patterns-home.html': 'patterns-home',
    'adversary-bom.html': 'adversary-bom', 'mirroring.html': 'mirroring',
    'actors.html': 'actors', 'ttps.html': 'ttps', 'evasion.html': 'evasion',
    'market-lens.html': 'market-lens',
    'forecast-accountability.html': 'forecast-accountability',
    'pie-trends.html': 'pie-trends',
    'pie-search.html': 'pie-search', 'brief-archive.html': 'brief-archive',
    'miner-health.html': 'miner-health', 'intel-health.html': 'intel-health',
    'lexicon.html': 'lexicon', 'api-docs.html': 'api-docs',
    'contribute-doctrine.html': 'contribute-doctrine', 'audit-doctrine.html': 'audit-doctrine',
    'intel.html': 'intel-feed', 'intel-home.html': 'intel-home', 'intel-health.html': 'intel-health', 'forge-home.html': 'forge', 'ecosystem.html': 'ecosystem',
    'intel-commercial.html': 'intel-commercial',
    'intel-dfr.html': 'intel-dfr',
    'wingman.html': 'wingman', 'browse.html': 'browse',
    'platforms.html': 'platforms', 'compare.html': 'compare',
    'cost.html': 'cost', 'payload-compare.html': 'payload-compare',
    'stack-builder.html': 'stack-builder', 'circuit-forge.html': 'circuit-forge', 'industry.html': 'industry',
    'tools.html': 'tools', 'tools-home.html': 'tools-home',
    'software-library.html': 'software-library',
    'models.html': 'models',
    'brief.html': 'brief', 'report.html': 'report',
    'compliance.html': 'compliance', 'tracker.html': 'tracker',
    'spec-sheets.html': 'spec-sheets', 'compliance-matrix.html': 'compliance-matrix',
    'dossier.html': 'dossier',
    'timeline.html': 'timeline',
    'regs.html': 'regs', 'verify.html': 'verify', 'waiver.html': 'waiver',
    'grants.html': 'grants', 'audit.html': 'audit', 'guide.html': 'guide',
    'pid-tuning.html': 'pid-tuning', 'academy.html': 'academy',
    'support.html': 'support', 'gallery.html': 'gallery', 'entity-graph.html': 'entity-graph',
    'guides-hub.html': 'guides-hub', 'swarm-guide.html': 'swarm-guide',
    'swarm-selector.html': 'swarm', 'slam-guide.html': 'slam-guide',
    'slam-selector.html': 'slam', 'mesh-guide.html': 'mesh-guide',
    'tak-guide.html': 'tak-guide', 'openhd-guide.html': 'openhd-guide',
    'ai-guide.html': 'ai-guide', 'cuas-guide.html': 'cuas-guide',
    'fc-firmware-guide.html': 'fc-firmware-guide', 'vault.html': 'vault',
    'troubleshoot.html': 'troubleshoot', 'start.html': 'start',
    'contribute.html': 'contribute',
    'privacy.html': 'privacy', 'terms.html': 'terms',
}


_MOBILE_CSS = """<style>
@media(max-width:640px){
  /* Global card/grid overflow fix — prevents horizontal scroll on all pages */
  *{max-width:100%;box-sizing:border-box}
  img,video,iframe,table{max-width:100%!important}
  /* Force 2-col grids to single column on mobile */
  [style*="grid-template-columns:1fr 1fr"],[style*="grid-template-columns: 1fr 1fr"]{grid-template-columns:1fr!important}
  [style*="grid-template-columns:repeat(3"],[style*="grid-template-columns: repeat(3"]{grid-template-columns:1fr 1fr!important}
  [style*="grid-template-columns:repeat(4"],[style*="grid-template-columns: repeat(4"]{grid-template-columns:1fr 1fr!important}
  /* Stat tiles: 2-up on mobile */
  .an-stats,.stat-grid,.stats-grid{grid-template-columns:repeat(2,1fr)!important}
  /* Content padding tighten */
  .content{padding:12px 12px!important}
  /* Prevent wide modals/cards */
  .modal,.pred-modal,.flag-detail,[class*="-modal"]{width:calc(100vw / var(--uas-text-scale,1) - 24px)!important;max-width:calc(100vw / var(--uas-text-scale,1) - 24px)!important;left:12px!important;right:12px!important}
}
@media(max-width:400px){
  [style*="grid-template-columns:1fr 1fr"],[style*="grid-template-columns: 1fr 1fr"]{grid-template-columns:1fr!important}
  .an-stats,.stat-grid,.stats-grid{grid-template-columns:repeat(2,1fr)!important}
}
</style>"""



_UNIFIED_NAV = r"""<!-- ── Unified UAS navigation (Research / Build / Learn) ──────────────── -->
<style id="dc-unified-nav-styles">
#dc-nav{display:flex;align-items:center;justify-content:space-between;padding:0 16px;height:44px;background:#0c0c0a;border-bottom:1px solid #1e1e18;position:sticky;top:0;z-index:500;font-family:'DM Sans',system-ui,sans-serif}
#dc-nav~nav.nav{top:var(--uas-header-height,44px)}
@media(max-width:680px){#dc-nav-page,#dc-nav-sep{display:none}#dc-nav{padding:0 8px}#dc-nav-right{gap:4px}#dc-nav{height:auto;min-height:44px;flex-wrap:wrap;gap:4px;padding-top:4px;padding-bottom:4px}.dc-nav-top-btn{padding:0 7px}}
#dc-nav-left{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
#dc-nav-brand{font:700 13px 'JetBrains Mono',monospace;color:var(--uas-accent,#f4c56a);text-decoration:none;letter-spacing:-.02em;flex-shrink:0}
#dc-nav-sep{color:#2e2e26;font-size:12px;flex-shrink:0}
#dc-nav-page{font:600 11px 'DM Sans',system-ui;color:#b8b0a0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px}
#dc-nav-right{display:flex;align-items:center;gap:8px;flex-shrink:0}
#dc-hamburger{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:6px;border:1px solid #2a2a22;background:none;color:#b8b0a0;cursor:pointer;transition:all .15s;flex-shrink:0}
#dc-hamburger:hover{border-color:#3e3e34;color:#b8b0a0}
#dc-hamburger.open{border-color:var(--uas-accent,#f4c56a);color:var(--uas-accent,#f4c56a);background:var(--uas-tint,#241e12)}
.dc-nav-top-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:6px;border:1px solid #2a2a22;background:none;color:#b8b0a0;font:600 11px 'DM Sans',system-ui,sans-serif;text-decoration:none;cursor:pointer;transition:all .15s;flex-shrink:0}
.dc-nav-top-btn:hover{border-color:var(--uas-accent,#f4c56a);color:var(--uas-accent,#f4c56a);background:var(--uas-tint,#241e12)}
.dc-nav-top-btn.dc-active{border-color:var(--uas-accent,#f4c56a);color:var(--uas-accent,#f4c56a);background:var(--uas-tint,#241e12)}
.dc-nav-top-btn .dc-nav-top-ico{font-size:14px;line-height:1}
@media (max-width:520px){.dc-nav-top-btn span.dc-nav-top-label{display:none}}
#dc-overlay{position:fixed;inset:0;z-index:501;background:rgba(0,0,0,.6);backdrop-filter:blur(4px);opacity:0;pointer-events:none;transition:opacity .25s}
#dc-overlay.open{opacity:1;pointer-events:auto}
#dc-drawer{position:fixed;top:0;left:0;bottom:0;z-index:502;width:280px;max-width:calc(85vw / var(--uas-text-scale,1));background:#111110;border-right:1px solid #2a2a22;transform:translateX(-100%);transition:transform .3s cubic-bezier(.4,0,.2,1);display:flex;flex-direction:column;overflow-y:auto}
#dc-drawer.open{transform:translateX(0)}
#dc-drawer[hidden]{display:none!important}
#dc-drawer :focus-visible,#dc-hamburger:focus-visible{outline:2px solid var(--uas-accent,#f4c56a);outline-offset:3px}
#dc-drawer-head{padding:16px;border-bottom:1px solid #1e1e18;display:flex;align-items:center;justify-content:space-between;flex-shrink:0}
#dc-drawer-brand{font:700 14px 'JetBrains Mono',monospace;color:var(--uas-accent,#f4c56a);letter-spacing:-.02em}
#dc-drawer-close{width:28px;height:28px;border-radius:6px;border:1px solid #2a2a22;background:none;color:#b8b0a0;cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;transition:all .15s}
#dc-drawer-close:hover{color:var(--uas-accent,#f4c56a);border-color:rgba(220,38,38,.3)}
.dc-dom-group{border-bottom:1px solid #1a1a14}
.dc-dom-group > summary{padding:14px 16px;cursor:pointer;list-style:none;display:flex;align-items:center;gap:12px;transition:all .15s;user-select:none}
.dc-dom-group > summary::-webkit-details-marker{display:none}
.dc-dom-group > summary::marker{content:''}
.dc-dom-group > summary:hover{background:rgba(255,255,255,.02)}
.dc-dom-ico{font-size:18px;flex-shrink:0;filter:grayscale(.3)}
.dc-dom-info{flex:1;min-width:0}
.dc-dom-name{font:700 12px 'DM Sans',system-ui;color:#b8b0a0;letter-spacing:-.01em;transition:color .15s}
.dc-dom-url{font:400 9px 'JetBrains Mono',monospace;color:#b8b0a0;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dc-dom-chev{color:#3e3e34;font-size:9px;transition:transform .2s;flex-shrink:0}
.dc-dom-group[open] > summary .dc-dom-chev{transform:rotate(90deg);color:var(--uas-accent,#f4c56a)}
.dc-dom-group[open] > summary .dc-dom-name{color:var(--uas-accent,#f4c56a)}
.dc-dom-group[open] > summary .dc-dom-ico{filter:grayscale(0)}
.dc-dom-sublinks{padding:0 0 10px 0;display:flex;flex-direction:column;gap:0;background:rgba(0,0,0,.15)}
.dc-dom-sublink{display:block;padding:8px 16px 8px 46px;font:400 11px 'DM Sans',system-ui;color:#b8b0a0;text-decoration:none;border-left:2px solid transparent;transition:all .1s}
.dc-dom-sublink:hover{color:#b8b0a0;background:rgba(255,255,255,.02);border-left-color:#2e2e26}
.dc-dom-sublink.dc-active{color:var(--uas-accent,#f4c56a);border-left-color:var(--uas-accent,#f4c56a);background:var(--uas-tint,#241e12)}
.dc-dom-standalone{padding:14px 16px;display:flex;align-items:center;gap:12px;text-decoration:none;border-bottom:1px solid #1a1a14;transition:all .15s}
.dc-dom-standalone:hover{background:rgba(255,255,255,.02)}
.dc-dom-standalone:hover .dc-dom-name{color:var(--uas-accent,#f4c56a)}
.dc-dom-standalone:hover .dc-dom-ico{filter:grayscale(0)}
.dc-dom-standalone.dc-active .dc-dom-name{color:var(--uas-accent,#f4c56a)}
.dc-dom-standalone.dc-active{background:var(--uas-tint,#241e12);border-left:2px solid var(--uas-accent,#f4c56a)}
#dc-drawer-foot{margin-top:auto;padding:16px;border-top:1px solid #1e1e18;font:400 10px 'JetBrains Mono',monospace;color:#b8b0a0;display:flex;flex-direction:column;gap:6px}
#dc-drawer-foot a{color:var(--uas-accent,#f4c56a);text-decoration:none}
#dc-drawer-foot a:hover{color:var(--uas-accent,#f4c56a)}
@media(max-width:680px){#dc-nav-left{flex:1 0 auto;max-width:100%;flex-wrap:wrap}#dc-nav-right{max-width:100%;flex-wrap:wrap;gap:4px}.dc-nav-top-btn{padding:0 7px}}
/* Forge/Patterns drawer shell; shared Handbook design tokens remain reusable. */
#dc-nav.uas-header .dc-nav-identity{display:flex;flex-direction:column;min-width:0;gap:1px}
#dc-nav.uas-header #dc-nav-brand{min-height:24px;align-self:flex-start}
#dc-nav.uas-header #dc-nav-page{display:block;max-width:26ch;font:500 12px/1.4 var(--uas-font,system-ui);color:var(--uas-muted,#b8b0a0);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dc-drawer{width:360px;max-width:calc(100vw / var(--uas-text-scale,1) - 20px)}
#dc-drawer-head{position:sticky;top:0;z-index:1;background:#111110;padding:12px 16px}
#dc-drawer-close{width:44px;height:44px;flex-shrink:0}
#dc-drawer .dc-dom-sublink{min-height:44px;box-sizing:border-box;padding:11px 20px;font-size:13px;line-height:1.5}
#dc-drawer .dc-dom-name{font-size:14px}
#dc-drawer .dc-dom-url{font-size:11px}
#dc-area-switch{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;padding:12px 12px 0}
#dc-area-switch a{display:flex;align-items:center;justify-content:center;min-height:44px;border:1px solid #34342c;border-radius:8px;color:#b8b0a0;font:600 13px/1.4 system-ui;text-decoration:none}
#dc-area-switch a[aria-current]{color:var(--uas-accent,#f4c56a);border-color:var(--uas-accent,#f4c56a);background:var(--uas-tint,#241e12)}
#dc-menu-search{margin:12px;padding:12px;border:1px solid #34342c;border-radius:8px;min-height:44px;box-sizing:border-box}
#uas-analytics-consent[inert],#uas-analytics-choices[inert]{visibility:hidden}
@media(max-width:760px){
  html[data-uas-nav-ready] nav#dc-nav.uas-header{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"identity utilities";gap:8px;padding:8px 12px;min-height:64px}
  html[data-uas-nav-ready] #dc-nav.uas-header #dc-nav-right{display:none}
  #dc-nav.uas-header #dc-nav-left{flex-wrap:nowrap;gap:8px}
  #dc-nav.uas-header .dc-nav-identity{flex:1;overflow:hidden}
  #dc-nav.uas-header #dc-nav-page{max-width:100%}
}
</style>

<nav id="dc-nav" class="uas-header" aria-label="UAS navigation">
  <div id="dc-nav-left">
    <button id="dc-hamburger" type="button" onclick="dcNavToggle()" aria-label="Menu" aria-controls="dc-drawer" aria-expanded="false">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <line x1="1" y1="3" x2="13" y2="3"/><line x1="1" y1="7" x2="13" y2="7"/><line x1="1" y1="11" x2="13" y2="11"/>
      </svg>
    </button>
    <div class="dc-nav-identity">
      <a id="dc-nav-brand" href="/" onclick="return dcNavBrandClick(event)">—</a>
      <span id="dc-nav-page">—</span>
    </div>
  </div>
  <div id="dc-nav-right" class="uas-areas">
    <a class="dc-nav-top-btn dc-primary" data-uas-link="research" href="https://uas-patterns.com/patterns-home/">Research</a>
    <a class="dc-nav-top-btn dc-primary" data-uas-link="build" href="https://uas-forge.com/">Build</a>
    <a class="dc-nav-top-btn dc-primary" data-uas-link="learn" href="https://uas-handbook.com/">Learn</a>
  </div>
  <div class="uas-utilities">
    <button class="dc-nav-top-btn" type="button" data-text-size-control aria-label="Text size">
      <span class="dc-nav-top-ico">Aᴬ</span>
    </button>
  </div>
</nav>

<div id="dc-overlay" onclick="dcNavClose()" aria-hidden="true"></div>
<div id="dc-drawer" role="dialog" aria-modal="true" aria-label="UAS website menu" hidden inert aria-hidden="true" tabindex="-1">
  <div id="dc-drawer-head">
    <span id="dc-drawer-brand">Forge</span>
    <button id="dc-drawer-close" type="button" onclick="dcNavClose()" aria-label="Close menu">✕</button>
  </div>

  <nav id="dc-area-switch" aria-label="Switch workspace">
    <a data-uas-link="research" href="https://uas-patterns.com/patterns-home/">Research</a>
    <a data-uas-link="build" href="https://uas-forge.com/">Build</a>
    <a data-uas-link="learn" href="https://uas-handbook.com/">Learn</a>
  </nav>
  <a id="dc-menu-search" class="dc-dom-standalone" href="/tools-home/" data-page="tools-home"><span class="dc-dom-name">All tools & search</span></a>

  <details class="dc-dom-group" data-area="research">
    <summary><span class="dc-dom-info"><span class="dc-dom-name">Research</span><span class="dc-dom-url" style="display:block">Patterns · follow evidence</span></span><span class="dc-dom-chev" aria-hidden="true">▶</span></summary>
    <div class="dc-dom-sublinks">
      <a class="dc-dom-sublink" href="https://uas-patterns.com/patterns-home/" data-page="patterns-home">Today</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/ask-pie/" data-page="ask-pie">Research a question</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/intel/feed/" data-page="intel-feed">News</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/suppliers/" data-page="suppliers">EU suppliers</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/priorities/" data-page="priorities">Watchlist & priorities</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/forecast-accountability/" data-page="forecast-accountability">Forecasts</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/adversary-bom/" data-page="adversary-bom">Adversary BOM</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/mirroring/" data-page="mirroring">Component Mirroring</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/actors/" data-page="actors">Threat Actor Signals</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/ttps/" data-page="ttps">Defense signals</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/evasion/" data-page="evasion">Sanctions-Evasion</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/market-lens/" data-page="market-lens">Market Lens</a>
      <a class="dc-dom-sublink" href="https://uas-patterns.com/tools-home/?area=Research" data-page="research-tools">All research tools</a>
    </div>
  </details>
  <details class="dc-dom-group" data-area="build">
    <summary><span class="dc-dom-info"><span class="dc-dom-name">Build</span><span class="dc-dom-url" style="display:block">Forge · plan your build</span></span><span class="dc-dom-chev" aria-hidden="true">▶</span></summary>
    <div class="dc-dom-sublinks">
      <a class="dc-dom-sublink" href="https://uas-forge.com/" data-page="home">Build home</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/builder/" data-page="builder">My build</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/browse/" data-page="browse">Parts</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/suppliers/" data-page="suppliers">EU suppliers</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/platforms/" data-page="platforms">Platforms</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/ecosystem/" data-page="ecosystem">OEM catalog</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/guide/" data-page="guide">Build guide</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/cost/" data-page="cost">Cost estimate</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/models/" data-page="models">Developer models</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/session-recorder/" data-page="session-recorder">UAS Session Recorder</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/test-lab/" data-page="test-lab">System Test Lab</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/tools-home/?area=Build" data-page="build-tools">All build tools</a>
    </div>
  </details>
  <details class="dc-dom-group" data-area="learn">
    <summary><span class="dc-dom-info"><span class="dc-dom-name">Learn</span><span class="dc-dom-url" style="display:block">Handbook · guides & help</span></span><span class="dc-dom-chev" aria-hidden="true">▶</span></summary>
    <div class="dc-dom-sublinks">
      <a class="dc-dom-sublink" href="https://uas-handbook.com/" data-page="handbook">Read the handbook</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/guides/" data-page="guides">Guides</a>
      <a class="dc-dom-sublink" href="https://uas-forge.com/academy/" data-page="academy">Academy</a>
    </div>
  </details>
  <a class="dc-dom-standalone" href="https://uas-patterns.com/data-status/" data-page="data-status"><span class="dc-dom-name">Data status</span></a>
  <a class="dc-dom-standalone" href="https://uas-forge.com/private/" data-page="private" rel="nofollow" data-noindex="true"><span class="dc-dom-name">Private workspace</span></a>
  <a class="dc-dom-standalone" href="https://uas-forge.com/support/" data-page="support"><span class="dc-dom-name">Help & support</span></a>
  <a class="dc-dom-standalone" href="https://uas-forge.com/donate/" data-page="donate"><span class="dc-dom-name">Support the project</span></a>

  <div id="dc-drawer-foot">
    <span>Midwest Nice UAS LLC</span>
    <span style="color:#3e3e34">uasdash.com</span>
  </div>
</div>

<script>
(function(){
  var path = location.pathname.replace(/\/$/, '').split('/').pop() || 'home';
  if(location.pathname.indexOf('/intel/feed') === 0) path = 'intel-feed';
  var isPro = (function(){
    try {
      var tok = localStorage.getItem('forge_token') || localStorage.getItem('wingman_sub_token') || '';
      if(!tok || tok.length < 20) return false;
      var p = JSON.parse(atob(tok.split('.')[1] || tok));
      var payload = p.payload || p;
      return !!(payload.tier && payload.tier !== 'free' && (!payload.exp || payload.exp > Date.now()));
    } catch(e){ return false; }
  })();
  var host = location.hostname;
  // Domain detection — matches new uas-* AND legacy nvmill*/illdoitmyself during transition
  var isForge    = host.indexOf('uas-forge') >= 0 || host.indexOf('builditmyself') >= 0 || host === 'localhost' || host.indexOf('forgeprole') >= 0;
  var isPatCom   = host.indexOf('uas-patterns') >= 0 || host.indexOf('findoutmyself') >= 0;
  var isIntel    = host.indexOf('uas-intel') >= 0;
  var isHandbook = host.indexOf('uas-handbook') >= 0 || host.indexOf('doitmyself') >= 0 || host.indexOf('illdoitmyself') >= 0;

  // Page labels for the top bar
  var labels = {
    'browse':'Browse','wingman':'Wingman','intel':'Intel Hub','compare':'Compare',
    'compliance':'Compliance','dossier':'Dossier','platforms':'Platforms','regs':'Regs',
    'stack-builder':'Stack Builder','circuit-forge':'Circuit Forge','report':'Compliance Report','tools-home':'Tools',
    'software-library':'Software Library','models':'Developer Models','test-lab':'System Test Lab','session-recorder':'UAS Session Recorder','ecosystem':'OEM Catalog','industry':'Industry','tracker':'Contract Tracker',
    'patterns-home':'Today','priorities':'Watchlist & priorities','ask-pie':'Research','intel-feed':'News','data-status':'Data status','brief':'Brief','patterns':'Flags','clock':'UAS Clock','ddg':'DDG Tracker',
    'adversary-bom':'Adversary BOM','mirroring':'Component Mirroring','actors':'Threat Actors',
    'suppliers':'EU suppliers','guide':'Build guide','ttps':'Defense signals','evasion':'Sanctions-Evasion','market-lens':'Market Lens',
    'forecast-accountability':'Forecast Accountability','pie-trends':'PIE Trends',
    'pie-search':'Search','brief-archive':'Brief Archive','miner-health':'Data Quality','intel-health':'Intel Health',
    'contribute-doctrine':'Contribute Doctrine','audit-doctrine':'Doctrine Audit',
    'start':'Getting Started','grants':'Grants','waiver':'Doc Builder','forge':'Forge Hub',
    'verify':'Verify','vault':'Vault','troubleshoot':'Troubleshoot','support':'Support','donate':'Support','hub':'Hub','gallery':'Featured Builds','entity-graph':'Entity Graph',
    'builder':'My build','cost':'Cost estimate','analytics':'Analytics'
  };
  var pageEl = document.getElementById('dc-nav-page');
  if(pageEl){
    pageEl.textContent = labels[path] || document.title.split('—')[0].trim().split('·')[0].trim() || path;
    pageEl.title = pageEl.textContent;
  }

  var area = isPatCom || isIntel ? 'research' : isHandbook ? 'learn' :
    (document.documentElement.dataset.uasArea || 'build');
  document.documentElement.dataset.uasArea = area;
  document.querySelectorAll('[data-uas-link]').forEach(function(link){
    if(link.dataset.uasLink === area) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  });
  // Brand label follows the current task, including preview hosts.
  var brandName = area === 'research' ? 'Patterns' : area === 'learn' ? 'Handbook' : 'Forge';
  var brandEl = document.getElementById('dc-nav-brand');
  var drawerBrandEl = document.getElementById('dc-drawer-brand');
  if(brandEl) brandEl.textContent = brandName;
  if(drawerBrandEl) drawerBrandEl.textContent = brandName;

  // Keep the actual href useful to keyboard users, new tabs and no-JS readers.
  if(brandEl) brandEl.href = area === 'research' ? 'https://uas-patterns.com/patterns-home/' : area === 'learn' ? 'https://uas-handbook.com/' : 'https://uas-forge.com/';
  window.dcNavBrandClick = function(){ return true; };

  // Only the current task expands. Native summary activation always toggles.
  var matched = false;
  var menuLinks = Array.from(document.querySelectorAll('.dc-dom-sublink, .dc-dom-standalone'));
  var hasAreaMatch = menuLinks.some(function(a){
    var group = a.closest('.dc-dom-group');
    return a.dataset.page === path && group && group.dataset.area === area;
  });
  menuLinks.forEach(function(a){
    var group = a.closest('.dc-dom-group');
    if(a.dataset.page === path && (!hasAreaMatch || !group || group.dataset.area === area) && (path !== 'home' || isForge)) {
      a.classList.add('dc-active'); a.setAttribute('aria-current','page');
      if(group && !matched){group.open = true; matched = true;}
    }
  });
  if(!matched){
    var group = document.querySelector('[data-area="'+area+'"]');
    if(group) group.open = true;
  }

  // Match sticky content offsets to the actual header at every reading size.
  var header = document.getElementById('dc-nav');
  function syncHeaderHeight(){
    if(header) document.documentElement.style.setProperty('--uas-header-height',header.offsetHeight+'px');
  }
  syncHeaderHeight();
  if(header && typeof ResizeObserver === 'function') new ResizeObserver(syncHeaderHeight).observe(header);
  else window.addEventListener('resize',syncHeaderHeight);

  // Closed navigation is absent from both Tab order and the accessible tree.
  var drawer = document.getElementById('dc-drawer');
  var trigger = document.getElementById('dc-hamburger');
  var overlay = document.getElementById('dc-overlay');
  var previousFocus = null, background = [], previousOverflow = '';
  function focusable(){
    return Array.from(drawer.querySelectorAll('a[href],button:not([disabled]),summary,input,select,[tabindex="0"]'))
      .filter(function(el){return el.getClientRects().length && !el.closest('[inert]');});
  }
  window.dcNavToggle = function(){
    if(!drawer.hidden){ window.dcNavClose(); return; }
    previousFocus = document.activeElement;
    drawer.hidden = false; drawer.inert = false; drawer.scrollTop = 0;
    drawer.setAttribute('aria-hidden','false'); drawer.classList.add('open');
    overlay.classList.add('open'); trigger.classList.add('open');
    trigger.setAttribute('aria-expanded','true');
    background = Array.from(document.body.children).filter(function(el){
      return el !== drawer && el !== overlay && !['SCRIPT','STYLE','LINK'].includes(el.tagName);
    }).map(function(el){var saved = [el,el.inert]; el.inert = true; return saved;});
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (focusable()[0] || drawer).focus();
  };
  window.dcNavClose = function(){
    if(drawer.hidden) return;
    drawer.classList.remove('open'); drawer.hidden = true; drawer.inert = true;
    drawer.setAttribute('aria-hidden','true');
    overlay.classList.remove('open'); trigger.classList.remove('open');
    trigger.setAttribute('aria-expanded','false');
    background.forEach(function(saved){saved[0].inert = saved[1];}); background = [];
    document.body.style.overflow = previousOverflow;
    (previousFocus && previousFocus.isConnected ? previousFocus : trigger).focus();
  };
  document.addEventListener('keydown', function(e){
    if(drawer.hidden) return;
    if(e.key === 'Escape'){ e.preventDefault(); window.dcNavClose(); }
    if(e.key === 'Tab'){
      var controls = focusable(), first = controls[0], last = controls[controls.length-1];
      if(!first){ e.preventDefault(); drawer.focus(); return; }
      if(e.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))){e.preventDefault(); last.focus();}
      else if(!e.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))){e.preventDefault(); first.focus();}
    }
  });
  document.documentElement.dataset.uasNavReady = 'true';
  syncHeaderHeight();
})();
</script>
<!-- ── /Unified UAS- Nav ─────────────────────────────────────────── -->"""


# ── Global "point of reliance" disclaimer ────────────────────────────────
# Forge/Patterns/Clock carry compliance labels, risk scores, threat/sanctions
# signals and procurement intel that are AI-assisted, public-source analysis —
# NOT legal/compliance findings or accusations. The protective language used to
# live only in internal notes (compliance/README, research/*.md) and a couple of
# page-specific caveats (market-lens, forecast-accountability). This injects a
# visible, non-dismissible banner at the bottom of the content on every
# risk-bearing surface so a reasonable reader sees the framing without the
# big red box crowding out the actual data above the fold. Styles are
# self-contained (no dependence on per-page CSS vars) so the banner renders
# identically regardless of which template it lands in.
_DISCLAIMER_CSS = """<style id="forge-disclaimer-styles">
.forge-disclaimer{max-width:1100px;margin:14px auto 18px;padding:13px 16px;background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.28);border-left:3px solid #ef4444;border-radius:6px;font-family:'DM Sans',system-ui,-apple-system,sans-serif;color:#b8b0a0;line-height:1.6;box-sizing:border-box}
@media(max-width:1140px){.forge-disclaimer{margin-left:16px;margin-right:16px}}
.forge-disclaimer__tag{display:block;font:700 10px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;color:#f87171;margin-bottom:6px}
.forge-disclaimer p{margin:0 0 6px;font-size:12px}
.forge-disclaimer p:last-child{margin-bottom:0}
.forge-disclaimer strong{color:#e8e2d6}
.forge-disclaimer a{color:#f59e0b;text-decoration:underline;text-decoration-color:rgba(245,158,11,.4)}
</style>"""

# The general line — used on every risk-bearing surface.
_DISCLAIMER_GENERAL = (
    "<strong>AI-assisted public-source analysis.</strong> Not legal, procurement, "
    "export-control, airworthiness, or operational advice. Compliance labels and "
    "risk scores are informational and may be incomplete or stale. Verify against "
    "official sources, vendor attestations, and qualified counsel before relying "
    "on them."
)

# The Patterns/threat line — adds the "signals, not allegations" framing on
# pages that score, flag, or rank companies / platforms / actors.
_DISCLAIMER_SIGNALS = (
    "<strong>Risk labels are analytic signals, not allegations of unlawful "
    "conduct.</strong> They reflect public-source indicators, confidence levels, "
    "and available data at the time generated."
)

_DISCLAIMER_TAGS = {
    "compliance": "Informational — Not Legal or Compliance Advice",
    "patterns": "Analytic Signal — Not an Allegation",
}

# Map source page → disclaimer variant.
#   "compliance" → general line only (legal / procurement / export / airworthiness)
#   "patterns"   → general line + "signals, not allegations" (scoring / threat / intel)
# Pages that already carry a prominent above-the-fold `.caveat-strong` of their
# own (market-lens, forecast-accountability) are intentionally omitted so we
# don't stack two red banners.
_DISCLAIMER_PAGES = {
    # Compliance / procurement / regulatory
    "compliance.html": "compliance",
    "compliance-matrix.html": "compliance",
    "audit.html": "compliance",
    "audit-doctrine.html": "compliance",
    "regs.html": "compliance",
    "waiver.html": "compliance",
    "grants.html": "compliance",
    "verify.html": "compliance",
    "spec-sheets.html": "compliance",
    # Patterns / PIE / threat / sanctions / gray-zone / intel + the Clock
    "patterns.html": "patterns",
    "patterns-home.html": "patterns",
    "priorities.html": "patterns",
    "ask-pie.html": "patterns",
    "evidence-lab.html": "patterns",
    "pie-trends.html": "patterns",
    "pie-search.html": "patterns",
    "brief-archive.html": "patterns",
    "miner-health.html": "patterns",
    "brief.html": "patterns",
    "ttps.html": "patterns",
    "evasion.html": "patterns",
    "actors.html": "patterns",
    "adversary-bom.html": "patterns",
    "mirroring.html": "patterns",
    "entity-graph.html": "patterns",
    "tracker.html": "patterns",
    "dossier.html": "patterns",
    "intel.html": "patterns",
    "intel-health.html": "patterns",
    "intel-home.html": "patterns",
    "intel-dfr.html": "patterns",
    "intel-commercial.html": "patterns",
    "clock.html": "patterns",
}


def _disclaimer_block(variant):
    """Build the self-contained <style> + <aside> banner for a variant."""
    tag = _DISCLAIMER_TAGS["patterns" if variant == "patterns" else "compliance"]
    paras = "<p>" + _DISCLAIMER_GENERAL + "</p>"
    if variant == "patterns":
        paras += "\n  <p>" + _DISCLAIMER_SIGNALS + "</p>"
    aside = (
        '<aside class="forge-disclaimer" role="note" '
        'data-test-id="forge-global-disclaimer">\n'
        f'  <span class="forge-disclaimer__tag">{tag}</span>\n'
        f'  {paras}\n'
        '</aside>'
    )
    return _DISCLAIMER_CSS + "\n" + aside


def inject_disclaimer(html, src_name):
    """Inject the visible point-of-reliance disclaimer at the bottom of content.

    Inserted just before </body> so the framing sits at the foot of the page
    instead of pushing the actual data below a big red box above the fold.
    Idempotent and a no-op for pages not in _DISCLAIMER_PAGES.
    """
    variant = _DISCLAIMER_PAGES.get(src_name)
    if not variant:
        return html
    if 'data-test-id="forge-global-disclaimer"' in html:
        return html

    block = "\n" + _disclaimer_block(variant) + "\n"

    # Prefer immediately before the closing </body> tag.
    if '</body>' in html:
        return html.replace('</body>', block + '</body>', 1)

    # Fallback: append at the very end of the document.
    return html + block


class _NavigationStripper(HTMLParser):
    """Remove only known shell elements; preserve interleaved app imports."""

    def __init__(self, source):
        super().__init__(convert_charrefs=False)
        self.source = source
        self.line_offsets = [0]
        self.line_offsets.extend(m.end() for m in re.finditer('\n', source))
        self.removals = []
        self.active = None
        self.script_start = None

    def source_offset(self):
        line, column = self.getpos()
        return self.line_offsets[line - 1] + column

    def handle_starttag(self, tag, attrs):
        if self.active:
            if tag == self.active['tag']:
                self.active['depth'] += 1
            return
        values = dict(attrs)
        if values.get('id') in {'dc-nav', 'dc-overlay', 'dc-drawer', 'dc-unified-nav-styles'}:
            self.active = {'tag': tag, 'depth': 1, 'start': self.source_offset()}
        elif tag == 'script' and not values.get('src'):
            self.script_start = self.source_offset()

    def handle_endtag(self, tag):
        end = self.source.find('>', self.source_offset()) + 1
        if self.active:
            if tag == self.active['tag']:
                self.active['depth'] -= 1
                if not self.active['depth']:
                    self.removals.append((self.active['start'], end))
                    self.active = None
        elif tag == 'script' and self.script_start is not None:
            block = self.source[self.script_start:end]
            if ('window.dcNavToggle' in block and 'dcNavBrandClick' in block) or (
                'function dcNavBrandClick' in block and 'const _dcPageMap' in block
                and "getElementById('dc-nav-current')" in block
            ):
                # Legacy pages sometimes mixed their data loader into the same
                # script as the drawer. Never silently delete that application.
                if re.search(r'\b(?:fetch\s*\(|XMLHttpRequest\b)', block):
                    raise ValueError('Navigation script contains application data loading; '
                                     'split navigation and application into separate script elements')
                self.removals.append((self.script_start, end))
            self.script_start = None

    def stripped(self):
        self.feed(self.source)
        result = self.source
        for start, end in sorted(self.removals, reverse=True):
            result = result[:start] + result[end:]
        return result


def validate_script_assets(html, dst_path):
    """Fail the build on self-requesting or absent local application scripts."""
    class Scripts(HTMLParser):
        def handle_starttag(self, tag, attrs):
            values = dict(attrs)
            if tag != 'script' or 'src' not in values:
                return
            src = values['src'] or ''
            parsed = urlsplit(src)
            if parsed.scheme or parsed.netloc:
                return
            if not parsed.path:
                raise ValueError(f'{dst_path}: script src requests its own HTML: {src!r}')
            if not parsed.path.endswith(('.js', '.mjs')):
                return
            root = Path(BUILD_DIR).resolve()
            asset = (root / parsed.path.lstrip('/')) if parsed.path.startswith('/') else (root / dst_path).parent / parsed.path
            asset = asset.resolve()
            if root not in asset.parents or not asset.is_file():
                raise ValueError(f'{dst_path}: missing local script: {src}')
    Scripts().feed(html)


def inject_nav(html, src_name):
    """Inject unified nav after <body> on every page except analytics and clock.

    Strips any pre-existing `<!-- ── Unified ... Nav ── -->` block from the
    source HTML first — the source files historically embedded a stale copy
    of the nav, and without stripping it first the old "DroneClear / Forge
    pills / PIE pills" nav would win. Strip-then-inject is idempotent.
    """
    skip = {"analytics.html", "clock.html"}
    if src_name in skip:
        return html

    # Marker-delimited blocks can contain application imports, including
    # Intel's normalization helpers. Never delete the whole pre-main region.
    html = _NavigationStripper(html).stripped()
    html = re.sub(r'<!-- ── /?Unified[^\n]*?Nav[^\n]*?-->', '', html)

    # Fail safe: never inject a second nav if an unusual legacy structure did
    # not match the known pre-main layout.
    if re.search(r'id=["\']dc-nav["\']', html, flags=re.IGNORECASE):
        return html

    html = re.sub(r'<style\b[^>]*\bid=[\"\']dc-unified-nav-styles[\"\'][^>]*>.*?</style>', '', html, flags=re.DOTALL | re.IGNORECASE)

    # Task identity is rendered before paint; host detection handles domain aliases.
    from tools.build_navigation import RESEARCH, LABELS
    research_pages = {filename for filename, destination in PAGES.items()
                      if destination.removesuffix('index.html').strip('/') in RESEARCH}
    area = 'research' if src_name in research_pages else 'build'
    html = re.sub(r'<html\b', f'<html data-uas-area="{area}"', html, count=1)
    nav = _UNIFIED_NAV.replace('data-uas-link="' + area + '"', 'data-uas-link="' + area + '" aria-current="location"')
    brand = 'Patterns' if area == 'research' else 'Forge'
    nav = nav.replace('onclick="return dcNavBrandClick(event)">—</a>', 'onclick="return dcNavBrandClick(event)">' + brand + '</a>')
    home = 'https://uas-patterns.com/patterns-home/' if area == 'research' else 'https://uas-forge.com/'
    nav = nav.replace('id="dc-nav-brand" href="/"', f'id="dc-nav-brand" href="{home}"')
    route = PAGES.get(src_name, src_name.removesuffix('.html')).removesuffix('index.html').strip('/')
    title = re.search(r'<title>(.*?)</title>', html, re.I | re.S)
    page_label = LABELS.get(route, re.split(r'[—·|]', html_unescape(title.group(1)))[0].strip() if title else route.replace('-', ' ').title())
    nav = nav.replace('<span id="dc-nav-page">—</span>', '<span id="dc-nav-page">' + html_escape(page_label) + '</span>')
    nav_block = "\n" + nav + "\n"
    if re.search(r'<body\b[^>]*>', html):
        return re.sub(r'(<body\b[^>]*>)', lambda m: m.group(1) + nav_block, html, count=1)
    return html


def strip_baked_analytics(html):
    """Remove old baked-in analytics snippets (thebluefairy/netlify) from source HTML.
    The build pipeline injects a canonical snippet via inject_analytics(), so any
    pre-existing snippet in the source file is a duplicate that must be removed.
    """
    # Match <script>...</script> blocks containing the old analytics endpoint
    pattern = re.compile(
        r"<script>[^<]*thebluefairy\.netlify\.app[^<]*</script>",
        re.DOTALL
    )
    return pattern.sub('', html)

def inject_analytics(html, src_name, dst_path):
    """Inject the consent-gated analytics manager plus global mobile CSS."""
    slug = _PAGE_SLUGS.get(src_name, src_name.replace('.html', ''))
    # Cloudflare Access protects /private/. No optional analytics or consent UI there.
    analytics_tag = ''
    if dst_path.startswith('partners/'):
        analytics_tag = '<script src="/static/text-size-control.js"></script>\n'
    if not dst_path.startswith(('private/', 'partners/')):
        analytics_tag = (
            '<script src="/static/text-size-control.js"></script>\n'
            + f'<script>var __FORGE_PAGE__="{slug}";</script>\n'
            + f'<script id="uas-first-party-analytics" type="text/plain">{_ANALYTICS_SNIPPET}</script>\n'
            + '<script src="/static/analytics-consent.js"></script>\n'
        )
    tag = analytics_tag + '<link rel="stylesheet" href="/static/site-accessibility.css">\n<link rel="stylesheet" href="/static/uas-design.css">\n<script defer src="/static/site-accessibility.js"></script>\n' + f'{_MOBILE_CSS}\n'
    html = inject_nav(html, src_name)
    if '</body>' in html:
        return html.replace('</body>', tag + '</body>', 1)
    return html + tag


def fix_paths(html, depth=0):
    """Fix static asset paths for the nested directory structure."""
    prefix = '../' * depth if depth > 0 else ''
    
    if depth > 0:
        # Fix CSS/JS/JSON references: static/file.ext Ã¢ÂÂ ../static/file.ext
        html = re.sub(r'(href|src)="static/', rf'\1="{prefix}static/', html)
        html = re.sub(r"(href|src)='static/", rf"\1='{prefix}static/", html)
        # Fix fetch calls to static JSON
        html = html.replace("fetch('forge_database.json')", f"fetch('{prefix}static/forge_database.json')")
        html = html.replace("fetch('forge_intel.json')", "fetch('/forge_intel.json')")
        html = html.replace("fetch('forge_troubleshooting.json')", f"fetch('{prefix}static/forge_troubleshooting.json')")
        html = html.replace("fetch('intel_articles.json')", "fetch('/api/data?type=intel_articles&token='+encodeURIComponent(localStorage.getItem('forge_token')||''))")
        html = html.replace("fetch('intel_companies.json')", f"fetch('{prefix}static/intel_companies.json')")
        html = html.replace("fetch('intel_platforms.json')", f"fetch('{prefix}static/intel_platforms.json')")
        html = html.replace("fetch('intel_programs.json')", f"fetch('{prefix}static/intel_programs.json')")
        html = html.replace("fetch('intel_programs.json')", f"fetch('{prefix}static/intel_programs.json')")
        html = html.replace("fetch('drone_parts_schema_v3.json')", f"fetch('{prefix}static/forge_database.json')")
        # Master DB files
        html = html.replace("fetch('../data/defense/defense_master.json')", f"fetch('{prefix}static/defense_master.json')")
        html = html.replace("fetch('../data/commercial/commercial_master.json')", f"fetch('{prefix}static/commercial_master.json')")
        html = html.replace("fetch('../data/dfr/dfr_master.json')", f"fetch('{prefix}static/dfr_master.json')")
        # PIE files
        html = html.replace("fetch('pie_flags.json')", "fetch('/api/data?type=pie_flags&token='+encodeURIComponent(localStorage.getItem('forge_token')||''))")
        html = html.replace("fetch('solicitations.json')", "fetch('/api/data?type=solicitations&token='+encodeURIComponent(localStorage.getItem('forge_token')||''))")
        html = html.replace("fetch('miner_registry.json')", f"fetch('{prefix}static/miner_registry.json')")
        html = html.replace('fetch("../static/miner_health.json")', f"fetch('{prefix}static/miner_health.json')")
        html = html.replace("fetch('miner_health.json')", f"fetch('{prefix}static/miner_health.json')")
        html = html.replace("fetch('/static/gap_analysis_latest.json')", f"fetch('{prefix}static/gap_analysis_latest.json')")
        html = html.replace("fetch('pie_predictions.json')", "fetch('/api/data?type=pie_predictions&token='+encodeURIComponent(localStorage.getItem('forge_token')||localStorage.getItem('wingman_sub_token')||''))")
        html = html.replace("fetch('pie_brief.json')", "fetch('/api/data?type=pie_brief&token='+encodeURIComponent(localStorage.getItem('forge_token')||''))")
        html = html.replace("fetch('pie_weekly.json')", "fetch('/api/data?type=pie_weekly&token='+encodeURIComponent(localStorage.getItem('forge_token')||localStorage.getItem('wingman_sub_token')||''))")
        html = html.replace("fetch('forge_firmware_configs.json')", f"fetch('{prefix}static/forge_firmware_configs.json')")
        html = html.replace("fetch('forge_firmware_versions.json')", f"fetch('{prefix}static/forge_firmware_versions.json')")
        html = html.replace("fetch('forge_incompatibilities.json')", f"fetch('{prefix}static/forge_incompatibilities.json')")
        # Dossier / compliance data files
        html = html.replace("fetch('forge_manufacturer_status.json')", f"fetch('{prefix}static/forge_manufacturer_status.json')")
        html = html.replace("fetch('forge_alternatives.json')", f"fetch('{prefix}static/forge_alternatives.json')")
        html = html.replace("fetch('forge_848_spec_sheets.json')", f"fetch('{prefix}static/forge_848_spec_sheets.json')")
        html = html.replace("fetch('forge_compliance_events.json')", f"fetch('{prefix}static/forge_compliance_events.json')")
        # forge_orqa_configs.json — NEVER served, rewrite to no-op
        html = html.replace("fetch('forge_orqa_configs.json')", "fetch('/dev/null')")
    
    # Fix nav links to use clean URLs
    html = html.replace('href="/"', 'href="/"')

    # Cache-bust forge_database.json (immutable /static/* otherwise pins stale
    # parts/platform counts). Runs for ALL depths, after the relative-fetch
    # rewrites above, so it also catches the absolute `/static/forge_database.json`
    # literals used by forge-home.html, index.html, mission-control.html, etc.
    html = add_db_cache_buster(html)

    return html


def fix_nav_links(html, depth=0):
    """Update navigation links to use the static site structure."""
    prefix = '../' * depth if depth > 0 else ''

    replacements = {
        "href=\"/\"": f'href="{prefix or "/"}"',
        "href=\"/builder/\"": f'href="{prefix}builder/"',
        "href=\"/library/\"": f'href="{prefix}library/"',
        "href=\"/template/\"": f'href="{prefix}template/"',
        "href=\"/guide/\"": f'href="{prefix}guide/"',
        "href=\"/audit/\"": f'href="{prefix}audit/"',
        "href=\"/academy/\"": f'href="{prefix}academy/"',
        "href=\"/support/\"": f'href="{prefix}support/"',
        "window.location.href = '/'": f"window.location.href = '{prefix or '/'}'",
    }

    for old, new in replacements.items():
        html = html.replace(old, new)

    return html


def rewrite_legacy_domains(html):
    """Rewrite all occurrences of legacy nvmill*/illdoitmyself domains
    to their new uas-* equivalents. Runs at build time so the source HTML
    files can be left unchanged — a pragmatic mass-replace that catches
    hardcoded URLs embedded in any of the ~20 page templates.

    All Forge paths route to uas-forge.com.
    All Patterns paths (including former Pro) route to uas-patterns.com.
    Handbook references route to uas-handbook.com.

    Also catches dangling `/pro/` and `/admin/` links from the retired
    Patterns Pro tier — rewrites them to `/` so pages that still have
    "Subscribe" / "Upgrade" CTAs don't 404. The surrounding copy is stale
    but harmless; a follow-up pass can clean up the gating language.
    """
    # Bare-domain replacements (catch-all for everything else)
    bare = [
        ('https://thebluefairy.netlify.app/.netlify/functions/', '/api/'),
        ('/.netlify/functions/', '/api/'),
        ('https://www.uas-forge.com', 'https://uas-forge.com'),
        ('https://uas-forge.com',     'https://uas-forge.com'),
        ('https://www.uas-intel.com', 'https://uas-patterns.com'),
        ('https://uas-intel.com',     'https://uas-patterns.com'),
        ('https://www.uas-handbook.com',    'https://uas-handbook.com'),
        ('https://uas-handbook.com',        'https://uas-handbook.com'),
        ('https://www.illdoitmyself.com',       'https://uas-handbook.com'),
        ('https://illdoitmyself.com',           'https://uas-handbook.com'),
        # Retired uas-patterns.pro → .com
        ('https://www.uas-patterns.pro',        'https://uas-patterns.com'),
        ('https://uas-patterns.pro',            'https://uas-patterns.com'),
    ]
    for old, new in bare:
        html = html.replace(old, new)

    # Retired /pro/ and /admin/ pages → homepage. Only touch href attributes
    # so raw text mentions of "/pro/" (e.g., in code blocks or docs copy)
    # are left alone.
    html = re.sub(r'''href=(["'])/pro/\1''', r'href=\1/\1', html)
    html = re.sub(r'''href=(["'])/admin/\1''', r'href=\1/\1', html)

    return html


# Ã¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂ
# SEO — Meta tags, Open Graph, Twitter Cards, Sitemap, robots.txt
# Ã¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂÃ¢ÂÂ

SITE_URL = 'https://uas-forge.com'
PATTERNS_URL = 'https://uas-patterns.com'
SITE_NAME = 'Forge — Drone Integration Handbook'

# Part count for SEO copy. Computed once from forge_database.json on first
# read, then cached. Falls back to 3500 if the file is unavailable so the
# build doesn't break — same number the strings used to hardcode.
_PART_COUNT_CACHE = None
_PART_COUNT_PLACEHOLDER = '__PART_COUNT__'

def _get_part_count():
    global _PART_COUNT_CACHE
    if _PART_COUNT_CACHE is not None:
        return _PART_COUNT_CACHE
    try:
        with open(os.path.join(SRC_DIR, 'forge_database.json'), 'r', encoding='utf-8') as f:
            db = json.load(f)
        comps = db.get('components', {})
        _PART_COUNT_CACHE = sum(len(v) for v in comps.values() if isinstance(v, list))
    except Exception:
        _PART_COUNT_CACHE = 3500
    return _PART_COUNT_CACHE

def inject_catalog_counts(html, src_name):
    """Render public landing page fallbacks from the database shipped in this build."""
    if src_name not in ('mission-control.html', 'forge-home.html', 'uas-hub.html'):
        return html
    with open(os.path.join(SRC_DIR, 'forge_database.json'), encoding='utf-8') as f:
        db = json.load(f)
    components = db['components']
    counts = {
        's-parts': sum(len(v) for v in components.values() if isinstance(v, list)),
        's-cats': len(components),
        's-plat': len(db['drone_models']),
        's-platforms': len(db['drone_models']),
        's-guide': len(db.get('build_guides', [])),
        'parts-count': sum(len(v) for v in components.values() if isinstance(v, list)),
        'plat-count': len(db['drone_models']),
    }
    for element_id, value in counts.items():
        html = re.sub(r'(<span\b[^>]*\bid="' + element_id + r'"[^>]*>)[^<]*(</span>)',
                      lambda match: match[1] + f'{value:,}' + match[2], html, count=1)
    if src_name == 'uas-hub.html':
        for element_id, value in (('stat-parts', counts['s-parts']),
                                  ('hero-parts', counts['s-parts']),
                                  ('stat-platforms', counts['s-plat']),
                                  ('hero-platforms', counts['s-plat'])):
            html = re.sub(r'(<span\b[^>]*\bid="' + element_id + r'"[^>]*>)[^<]*(</span>)',
                          lambda match: match[1] + f'{value:,}' + match[2], html, count=1)
    if src_name == 'mission-control.html':
        html = re.sub(r'(<span data-parts-count>)[^<]*(</span>)',
                      lambda match: match[1] + f'{counts["s-parts"]:,}' + match[2], html)
        html = re.sub(r'\b\d[\d,]* (defense & commercial )?platforms\b',
                      lambda match: f'{counts["s-plat"]:,} ' + (match[1] or '') + 'platforms', html)
        html = re.sub(r'across \d+ categories', f'across {counts["s-cats"]} categories', html)
        html = re.sub(r'\b\d[\d,]* defense & commercial platform records\b',
                      f'{counts["s-plat"]:,} model and platform records', html)
    return html

# SEO metadata per page: (title, description, keywords)
# Use __PART_COUNT__ as a placeholder; inject_seo() substitutes the real
# count at use time so the meta description always matches the live DB.
# Round down to the nearest 100 + "+" so the public number doesn't churn
# on every commit.
SEO_META = {
    'forecast-accountability.html': (
        'Forecast Accountability — UAS Patterns',
        'Track reviewed forecast outcomes, evidence coverage, and calibration limits. Unreviewed automated verdicts are excluded from accuracy.',
        'forecast accountability, reviewed evidence, calibration, UAS Patterns',
    ),
    'priorities.html': (
        'Priority Intelligence View — Local PIR Ranking for UAS Patterns',
        'Choose a transparent local-only profile for FPV supply, NDAA and Blue UAS, procurement, adversary systems, counter-UAS, DFR, or autonomy. Declared terms rank current indexed records without hiding the full corpus.',
        'priority intelligence requirements, PIR, UAS intelligence profile, FPV supply chain, NDAA Blue UAS, counter-UAS intelligence',
    ),
    'ask-pie.html': (
        'Ask PIE — Cited UAS Evidence Retrieval',
        'Ask a UAS question and receive a deterministic evidence packet with source citations, dates, match reasons, collection coverage, and limitations. No generated conclusion.',
        'cited UAS evidence, Ask PIE, drone intelligence sources, public source UAS research, evidence retrieval, drone supply chain citations',
    ),
    'evidence-lab.html': (
        'Evidence Lab — UAS Patterns Autonomous Research',
        'Live aggregate status and evidence boundaries for independent, source-hashed UAS Patterns research.',
        'UAS Patterns autonomous evidence, source provenance, deterministic adjudication, research status',
    ),
    'pie-search.html': (
        'PIE Search — Flags, Predictions, Actors, Entities & Intel',
        'Search the entire Pattern Intelligence Engine in one place: procurement risk flags, daily predictions, threat actors, supply-chain entities, and intel articles.',
        'drone intelligence search, UAS threat search, procurement flags, drone supply chain intelligence',
    ),
    'brief-archive.html': (
        'Brief Archive — Past PIE Daily Intelligence Briefs',
        'Browse and search every past PIE daily intelligence brief: lead stories, gray-zone developments, supply-chain signals, watch lists, and predictions by date.',
        'drone intelligence brief archive, UAS daily brief history, PIE intelligence archive',
    ),
    'miner-health.html': (
        'Pipeline Health — PIE Data Sources & Provenance',
        'Live status of the community data miners powering PIE: sources, schedules, last runs, and record counts. Full data provenance for the intelligence pipeline.',
        'drone data pipeline, UAS intelligence sources, data provenance, miner status',
    ),
    'intel-health.html': (
        'Intel Pipeline Health — Collector Status & Evidence Freshness',
        'Live collector execution, evidence freshness, persistence, and publication diagnostics for the UAS Patterns public intelligence pipeline.',
        'UAS intelligence pipeline health, drone intel collectors, evidence freshness, miner diagnostics',
    ),
    'mission-control.html': (
        'Forge — Drone Build Planner & Intelligence Platform',
        'Browse __PART_COUNT__+ drone component records, inspect recorded compatibility, assemble step-by-step guides, and access defense intelligence. The interactive companion to the Drone Integration Handbook.',
        'drone build planner, FPV parts database, drone compatibility, NDAA compliant drones, Blue UAS, drone components',
    ),
    'index.html': (
        'Drone Builder — Plan Parts & Check Compatibility | UAS Forge',
        'Build a drone parts list from __PART_COUNT__+ component records. Compare frames, motors, ESCs, and flight controllers; review recorded compatibility and cost before choosing parts.',
        'drone builder, drone build planner, FPV parts list, drone parts compatibility',
    ),
    'wingman.html': (
        'Wingman AI — Drone Troubleshooter & Wiring Analyzer',
        'AI-assisted drone troubleshooting, wiring review and firmware guidance. Features depend on the selected provider, credentials and connection.',
        'drone troubleshooter AI, FPV wiring analyzer, Betaflight help, drone repair assistant, PID tuning AI',
    ),
    'circuit-forge.html': (
        'Circuit Forge — AI Hardware Design & Wiring Diagram Generator',
        'Describe a hardware project in plain English and get a wired schematic, bill of materials, Arduino firmware, and an automated electrical-rule check. Grounded with canonical Arduino/ESP32/sensor pinouts.',
        'AI circuit designer, wiring diagram generator, Arduino schematic AI, ESP32 wiring, bill of materials generator, electrical rule check',
    ),
    'pid-tuning.html': (
        'PID Tuning Tool — Blackbox FFT Spectral Analysis & Calculator',
        'Interactive PID calculator with Blackbox FFT spectral analysis, symptom diagnostic, filter advisor, and AI tune advisor. Betaflight CLI generator with session logging.',
        'PID tuning calculator, Betaflight PID, Blackbox FFT analysis, drone filter tuning, propwash fix, D-term noise',
    ),
    'tools.html': (
        'RF Tools & Calculators — FPV Channel Planner, Range Estimator',
        'FPV channel planner, harmonics calculator, range estimator, Fresnel zone, dipole antenna length, VTX unlocker, and FC target matcher.',
        'FPV channel planner, RF calculator, drone range estimator, VTX frequency, antenna calculator',
    ),
    'platforms.html': (
        'Drone Platforms Database — 219 Defense & Commercial UAS',
        'Searchable database of 219 drone platforms with specs, compliance status, country of origin, and Blue UAS certification. Filter by NDAA, propulsion, payload.',
        'drone platforms database, Blue UAS list, NDAA compliant drones, military drones, commercial UAS database',
    ),
    'compliance.html': (
        'Drone Compliance Dashboard — NDAA, Blue UAS, ITAR Status',
        'Check NDAA 848 (FY2020), ASDA / FAR 52.240-1 (FY2024), Blue UAS certification, ITAR, FCC Covered List, and country-of-origin status for 219 drone platforms. Traffic-light compliance tiers.',
        'NDAA 848 drone compliance, ASDA drone, FAR 52.240-1, Blue UAS cleared drones, FCC covered list UAS, drone procurement compliance',
    ),
    'spec-sheets.html': (
        'NDAA 848 Spec Sheet Viewer - Drone Component Compliance PDFs',
        'Searchable cross-vendor index of NDAA 848 compliance spec sheets and component-origin declarations from UAS manufacturers. Freefly, Inspired Flight, Hylio, ORQA, Skydio and more. The first free aggregator - no such database exists at DoD, DIU, or SAM.gov.',
        'NDAA 848 spec sheet, drone compliance PDF, component origin compliance, Blue UAS framework, FPV NDAA compliance, Freefly compliance PDF',
    ),
    'compliance-matrix.html': (
        'Drone Compliance Matrix - 848, 889, ASDA, Blue UAS, FCC',
        'Side-by-side reference for drone compliance regimes: NDAA 848, 889, 817, ASDA / FAR 52.240-1, Blue UAS Cleared, Blue UAS Framework, TAA, and FCC Covered List. Effective dates, scope, and citations.',
        'NDAA 848 vs ASDA, FAR 52.240-1, Blue UAS vs NDAA, FCC covered list drones, drone compliance explainer',
    ),
    'dossier.html': (
        'Manufacturer Dossier - Drone Vendor Due Diligence',
        'One-page dossier per drone vendor. Status, M&A history, corporate family, leadership, parts in the Forge DB, §848 spec sheets, alternatives graph, risk flags, and replacement suggestions. Built for defense procurement officers and integrators doing vendor due diligence.',
        'drone manufacturer due diligence, UAS vendor dossier, drone company status, NDAA vendor check, Blue UAS vendor profile, drone supply chain intelligence',
    ),
    'timeline.html': (
        'Regulatory Timeline - US UAS Compliance Milestones',
        'Chronological ledger of US UAS compliance and regulatory milestones: NDAA §848, §817, ASDA / FAR 52.240-1, Blue UAS Cleared List, FCC equipment ban, and major M&A events shaping the procurement landscape.',
        'UAS regulatory timeline, NDAA 848 timeline, ASDA effective date, FCC drone ban, Blue UAS history, drone compliance history',
    ),
    'compare.html': (
        'Drone Platform Compare — Side-by-Side Spec Comparison',
        'Compare 2-3 drone platforms side by side. Specs, compliance, flight time, payload, thermal cameras, and MAVLink support with best/worst highlighting.',
        'drone comparison tool, compare drone specs, platform comparison, UAS specifications',
    ),
    'intel-home.html': (
        'Intel — UAS Intelligence Hub',
        'Defense news, industry funding, platform intelligence and analytics across the UAS ecosystem.',
        'drone intelligence, UAS news, defense drone news',
    ),
    'intel.html': (
        'Intel Feed — Live Defense & Drone Industry News',
        'Curated defense drone news from DefenseScoop, Defense News, Breaking Defense, and The War Zone. Real-time feed with defense, financial, and commercial categories.',
        'drone defense news, UAS industry news, defense drone contracts, drone market intelligence',
    ),
    'industry.html': (
        'Industry Intelligence — Drone Funding, Contracts & Market Data',
        'Curated funding rounds, defense contracts, government grants, and market data for the drone industry. Hand-verified from the Forge data pipeline.',
        'drone industry intelligence, UAS funding, defense drone contracts, drone market data',
    ),
    'slam-guide.html': (
        'SLAM Integration Guide — Visual Odometry for Drones',
        'Complete guide to SLAM integration on drones. ORB-SLAM3, VINS-Fusion, Kimera, and hardware selection.',
        'drone SLAM guide, visual odometry drone, ORB-SLAM3 drone, VINS-Fusion integration',
    ),
    'slam-selector.html': (
        'SLAM Stack Selector — Choose the Right SLAM for Your Drone',
        'Interactive selector for SLAM stacks based on your drone, compute platform, sensors, and use case.',
        'SLAM selector, drone SLAM comparison, visual SLAM for drones, LiDAR SLAM',
    ),
    'swarm-guide.html': (
        'Drone Swarm Integration Guide — Multi-Agent Coordination',
        'Technical guide to drone swarm coordination. Communication protocols, formation control, task allocation, and hardware.',
        'drone swarm guide, multi-drone coordination, swarm communication, drone formation control',
    ),
    'swarm-selector.html': (
        'Swarm Stack Selector — Drone Swarm Architecture Planner',
        'Interactive selector for drone swarm communication and coordination stacks.',
        'drone swarm selector, swarm stack, multi-drone architecture',
    ),
    'tak-guide.html': (
        'TAK Integration Guide — ATAK/WinTAK for Drone Operations',
        'Integrate drones with Team Awareness Kit. ATAK, WinTAK, TAK Server setup, CoT format, and video streaming.',
        'TAK drone integration, ATAK drone, WinTAK UAS, CoT drone, tactical drone feed',
    ),
    'mesh-guide.html': (
        'Mesh Radio Integration Guide — Silvus, Doodle Labs, Rajant',
        'Guide to mesh radio networks for drones. Silvus StreamCaster, Doodle Labs Helix, Rajant Peregrine integration.',
        'drone mesh radio, Silvus drone, Doodle Labs Helix, mesh network drone, MANET drone',
    ),
    'openhd-guide.html': (
        'OpenHD Integration Guide — Open Source HD FPV Video',
        'Set up OpenHD for low-latency HD digital FPV video on custom drones. Hardware selection and antenna setup.',
        'OpenHD setup guide, open source FPV, HD video drone, digital FPV DIY',
    ),
    'fc-firmware-guide.html': (
        'Flight Controller Firmware Guide — Betaflight, iNav, ArduPilot, PX4',
        'Complete comparison of drone flight controller firmware. Betaflight for racing, iNav for GPS, ArduPilot for autonomy, PX4 for enterprise.',
        'Betaflight vs iNav, drone firmware comparison, ArduPilot guide, PX4 setup, flight controller firmware',
    ),
    'academy.html': (
        'FPV Academy — Learn Drone Building & Flight',
        'Educational modules for FPV drone building, soldering, firmware configuration, and flight.',
        'FPV drone tutorial, learn to build drone, FPV academy, drone building course',
    ),
    'support.html': (
        'Support Hub — Forge Drone Tools & Resources',
        'RF planning tools, PID tuning, build diagnostics, compliance audits, and learning guides for FPV and UAS builders. All Forge support resources in one place.',
        'drone tools, FPV support, RF range calculator, PID tuning tool, NDAA compliance audit, build troubleshooter, drone guides',
    ),
    'gallery.html': (
        'Featured Builds — NDAA-Compliant Reference Drone Builds',
        'Hand-curated NDAA-compliant FPV and UAS reference builds. Open any build directly in the Forge Model Builder to customize, clone, or price out your own version.',
        'NDAA drone build, FPV reference build, compliant drone components, TBS, Lumenier, Orqa, CubePilot, ISR drone, cinelifter, long range FPV',
    ),
    'entity-graph.html': (
        'Entity Graph — UAS Manufacturer & Program Network',
        'Interactive force-directed graph of UAS manufacturers, defense programs, contracts, and supply chain relationships. Explore connections across 1,200+ entities.',
        'UAS entity graph, drone manufacturer network, defense program relationships, supply chain graph, NDAA contractor map, drone industry connections',
    ),
    'guide.html': (
        'Build Guide — Step-by-Step Drone Assembly',
        'Step-by-step drone assembly instructions with photo capture, 3D STL viewer, media carousel, and build session tracking.',
        'drone build guide, FPV assembly instructions, drone wiring guide, step by step drone build',
    ),
    'editor.html': (
        'Parts Library — __PART_COUNT__+ Drone Component Records',
        'Browse and search the full parts library with specs, compatibility data, and filtering by category, manufacturer, and voltage.',
        'drone parts library, FPV component database, flight controller database, motor database',
    ),
    'audit.html': (
        'Build Audit — Drone Build Quality Checklist',
        'Immutable event log, build snapshots, SHA-256 photo hashing, and quality control tracking for drone builds.',
        'drone build audit, quality control drone, build verification, drone inspection checklist',
    ),
    'cost.html': (
        'Cost Estimator — Drone Build BOM & Weight Breakdown',
        'Full bill of materials cost and weight breakdown for drone builds. Per-slot pricing and weight distribution.',
        'drone build cost, FPV build budget, drone BOM calculator, parts cost estimator',
    ),
    'troubleshoot.html': (
        'Drone Troubleshooting Database — 52 Common Issues & Fixes',
        'Searchable database of 52 drone troubleshooting entries across 13 categories. Symptoms, causes, and step-by-step fixes.',
        'drone troubleshooting, FPV problems fixes, Betaflight issues, drone repair guide',
    ),
    'cuas-guide.html': (
        'Counter-UAS Guide — Drone Detection & Defeat Systems',
        'Technical guide to Counter-UAS systems. RF detection, radar, EO/IR, electronic warfare, and kinetic defeat.',
        'counter UAS guide, drone detection system, C-UAS, drone defeat, RF drone detection',
    ),
    'guides-hub.html': (
        'Implementation Guides — SLAM, Mesh, TAK, Swarm & More',
        'Technical implementation guides for drone systems: SLAM, mesh networking, TAK integration, swarm coordination, OpenHD, and counter-UAS.',
        'drone implementation guide, SLAM drone, mesh network drone, TAK drone, drone swarm',
    ),
    'ai-guide.html': (
        'AI & Computer Vision Guide for Drones',
        'Integrate AI and computer vision on drones. Object detection, tracking, YOLO, companion computers, and edge inference.',
        'drone AI guide, drone computer vision, YOLO drone, edge AI drone, companion computer',
    ),
    'browse.html': (
        'Browse Components — Full Drone Parts Catalog',
        'Browse the complete catalog of __PART_COUNT__+ drone components with search, filtering, and detailed specifications.',
        'drone parts catalog, browse FPV parts, drone component search',
    ),
    'clock.html': (
        'UAS Ecosystem Clock — How Close Is the US Drone Industry to Midnight?',
        'Live threat assessment for the US drone supply chain. Tracks NDAA compliance gaps, gray zone vendors, regulatory pressure, and procurement velocity. Updated daily by the P.I.E. pipeline.',
        'UAS ecosystem clock, drone supply chain risk, NDAA compliance tracker, gray zone drones, Blue UAS threat assessment, drone industry intelligence',
    ),
    'patterns.html': (
        'P.I.E. Pattern Intelligence — Drone Supply Chain Flags & Predictions',
        'Live PIE flags, predictions, and gray zone entity tracking for the US drone industry. 250+ active signals across supply chain, regulatory, and procurement vectors.',
        'drone supply chain intelligence, PIE flags, NDAA procurement signals, gray zone drones, drone industry predictions, UAS threat assessment',
    ),
    'patterns-home.html': (
        'UAS Patterns — Daily Changes and Evidence Research',
        'Review changes in the UAS ecosystem, inspect the supporting sources, and research actors and technologies with traceable evidence.',
        'drone intelligence platform, PIE engine, UAS supply chain, drone procurement intelligence, NDAA threat tracking',
    ),
    'brief.html': (
        'UAS Patterns — Daily Evidence Brief',
        'Inspect daily UAS changes, source coverage, and evidence before reading the generated narrative brief.',
        'drone intelligence brief, daily UAS report, PIE brief, drone supply chain news, NDAA procurement signals',
    ),
    'analytics.html': (
        'Mission Control — Forge Analytics Dashboard',
        'Analytics dashboard for the Forge ecosystem. Wingman query patterns, parts database health, intel source velocity, and user signals.',
        'drone analytics dashboard, Forge mission control, UAS intelligence analytics',
    ),
    'ddg.html': (
        'Defense Drone Gauntlet Tracker — G-I & G-II Program Analysis',
        'Live tracker for the Drone Dominance Program. Official Gauntlet II results plus evidence-bounded Gauntlet III planning, lifecycle, and readiness tracking.',
        'Drone Dominance Program, DDG program, drone procurement, Gauntlet II results, Gauntlet III readiness tracker',
    ),
    'private/components-bom.html': (
        'Component BOMs — DDG Platform Bill-of-Materials (Private)',
        'Gated, best-effort per-platform bill-of-materials reconstruction for Drone Dominance / Gauntlet participant platforms, inverted from confidence-tagged OSINT supply-chain links.',
        'DDG component BOM, drone bill of materials, supply chain intelligence, platform teardown',
    ),
    'private/drone-config.html': (
        'Build Configurator — Constraint-Driven Auto-Builder (Private)',
        'Gated parts auto-builder: set prop class, battery, payload and a flight-time target to get a compatibility-valid component build with estimated thrust-to-weight and endurance.',
        'drone build configurator, auto-builder, FPV component selector, thrust to weight, flight time estimator',
    ),
    'private/models.html': (
        'Prismo Model & Data Downloads (Private)',
        'Gated, hash-verified detector packages, developer weights, doctrine search data, install locations, runtime requirements, and portability guidance.',
        'Prismo APB models, TFLite download, ONNX model, PyTorch checkpoint, doctrine vector index',
    ),
    'waiver.html': (
        'Drone Document Builder — Part 107, COI, Ops Manuals & More',
        'Generate drone operations documents: Part 107 Ops Manual, Certificate of Insurance summary, Drone Services Agreement, Property Access, Incident Report, Client NDA, and DFR-specific templates.',
        'drone document builder, Part 107 operations manual, drone COI, drone services agreement, DFR documents, UAS legal templates',
    ),
    'stack-builder.html': (
        'Drone Stack Builder — FC + ESC + Motor Compatibility Checker',
        'Build a complete drone stack from verified components. Real-time compatibility validation across flight controller, ESC, motor, propeller, and battery combinations.',
        'drone stack builder, FC ESC compatibility, drone parts selector, FPV build tool, motor ESC combo',
    ),
    'payload-compare.html': (
        'Drone Payload Comparison Tool — NDAA-Compliant Platforms',
        'Compare payload capacity, flight time, and mission profiles across 219 drone platforms. Filter by Blue UAS clearance, payload weight, thermal capability, and NDAA compliance.',
        'drone payload comparison, Blue UAS payload, NDAA drone specs, drone mission planner, UAS payload capacity',
    ),
    'tracker.html': (
        'UAS Program Tracker — DoD Contracts & Platform Status',
        'Track active DoD and federal UAS procurement programs, contract awards, platform lifecycle status, and Blue UAS framework adoption across agencies.',
        'UAS program tracker, DoD drone contracts, drone procurement tracker, Blue UAS adoption, federal drone programs',
    ),
    'regs.html': (
        'Drone Regulations Reference — Part 107, NDAA, FCC Covered List',
        'Searchable reference for drone regulations: FAA Part 107, NDAA Sections 848/817/1821, FCC Covered List, ASDA/FAR 52.240-1, ITAR, and state-level drone laws.',
        'drone regulations, FAA Part 107, NDAA 848, FCC covered list drones, drone law reference, UAS regulations',
    ),
    'verify.html': (
        'Operator Credentials — FAA Lookup and Local Records',
        'Look up FAA airmen records and review credentials stored in this browser. Local bookmarks do not publish your records.',
        'NDAA compliance check, drone compliance verifier, FCC covered list lookup, Blue UAS status, drone NDAA status',
    ),
    'report.html': (
        'Drone Intelligence Report Generator — PIE Briefing Tool',
        'Generate custom drone industry intelligence reports from PIE flag data. Export procurement signals, supply chain analysis, and gray zone entity summaries.',
        'drone intelligence report, PIE briefing, drone procurement report, UAS supply chain analysis, NDAA compliance report',
    ),
    'start.html': (
        'Get Started with Forge — Drone Intelligence Platform',
        'Start using Forge: browse cataloged drone component records, check NDAA compliance, build your stack, access PIE intelligence flags, and chat with Wingman AI.',
        'drone intelligence platform, Forge onboarding, drone parts database, NDAA compliance tool, FPV build planner',
    ),
    'grants.html': (
        'SBIR/STTR Grants Tracker — Drone & UAS Funding',
        'Track active SBIR and STTR grants for drone and UAS technology development. Filter by agency, phase, topic area, and award amount.',
        'SBIR drone grants, STTR UAS funding, drone R&D grants, DoD drone SBIR, UAS technology funding',
    ),
    'forge-home.html': (
        'Forge — Drone Build Hub, Parts Database & Compliance Toolkit',
        'The Forge hub: 3,500+ drone component records, 272 platforms, a build planner with a 12-check compatibility engine, NDAA compliance tools, and integration guides for FPV, commercial, and defense UAS.',
        'drone parts database, UAS build planner, NDAA compliance, drone component browser, FPV parts, Blue UAS platforms',
    ),
    'ecosystem.html': (
        'OEM Product Catalog — UAS Forge',
        'Browse reviewed OEM product revisions and evidence-backed supplier availability published through the Prismo ecosystem.',
        'UAS OEM catalog, drone manufacturer products, supplier availability, product recommendations',
    ),
    'vault.html': (
        'Forge Vault — Combat & Gray-Area UAS Components',
        'Restricted access database of 580+ combat, tactical, and gray-area drone components including MAFIA FPV, Ukrainian wartime hardware, and loitering munition subsystems.',
        'combat drone parts, FPV wartime components, MAFIA drone, Ukrainian FPV, loitering munition components',
    ),
    'intel-commercial.html': (
        'Commercial Intel Feed — UAS Industry News & Signals',
        'Commercial drone intelligence: funding rounds, M&A activity, product launches, market signals, and supply chain developments across the civilian UAS sector.',
        'commercial drone news, UAS industry intelligence, drone funding, FPV market signals, drone M&A',
    ),
    'intel-dfr.html': (
        'DFR Intel Feed — Drone as First Responder Programs',
        'Intelligence feed for Drone as First Responder programs: public safety procurement, DFR platform deployments, regulatory approvals, and agency adoption.',
        'drone first responder, DFR program, public safety drone, police drone procurement, DFR platform',
    ),
    'contribute.html': (
        'Contribute to Forge — Submit Parts & Intelligence',
        'Submit new drone parts, flag incorrect data, or contribute intelligence to the Forge database. Community submissions are reviewed and merged into the component records database.',
        'contribute drone parts, Forge community, drone database submission, FPV parts database, drone intelligence contribution',
    ),
    'tools-home.html': (
        'Forge Tools — FPV Calculators, RF Planners & More',
        'Suite of drone and FPV tools: PID calculator, RF channel planner, range estimator, firmware target matcher, VTX frequency planner, and antenna length calculator.',
        'drone tools, FPV calculator, RF channel planner, PID tuning tool, drone range calculator, VTX planner',
    ),
    'software-library.html': (
        'Software Library — Drone & UAS Tools — Forge',
        'Every configurator, GCS, simulator, and firmware tool for FPV, commercial UAS, and defense platforms. Betaflight, QGroundControl, Mission Planner, ELRS, and 40+ more with direct download links.',
        'drone software, FPV configurator, ground control station, Betaflight configurator, ELRS configurator, Mission Planner, QGroundControl, drone tools download',
    ),
    'models.html': (
        'Developer Model Downloads — CUAS YOLOv5n — Forge',
        'Download the hash-verified CUAS v3 YOLOv5n developer preview in ONNX, PyTorch, and INT8 TFLite formats with labels, model card, metrics, integration notes, and limitations.',
        'CUAS model download, drone detector ONNX, YOLOv5n checkpoint, TFLite object detector, aerial object detection model',
    ),
    'lexicon.html': (
        'Estimative Language — How PIE Expresses Confidence & Likelihood',
        'The fixed lexicon behind every PIE flag, prediction, and brief judgment: evidence tiers, ICD 203-style likelihood bands, confidence levels, and source types.',
        'estimative language, intelligence confidence levels, ICD 203, PIE methodology, analytic standards, likelihood scale',
    ),
    'api-docs.html': (
        'Data API — Machine-Readable PIE Intelligence & Forge Datasets',
        'Free JSON API for PIE flags, the daily brief, predictions, trends, entity graph, and the Forge parts database. One endpoint, no key, refreshed daily.',
        'drone intelligence API, PIE flags JSON, UAS supply chain data API, drone parts database API, open intelligence data',
    ),
    'privacy.html': (
        'Privacy Policy — Forge Drone Intelligence Platform',
        'Forge privacy policy. No cookies, no PII collection, no tracking. Analytics are anonymized session data only.',
        'Forge privacy policy, drone platform privacy, no tracking, anonymous analytics',
    ),
    'terms.html': (
        'Terms of Service — Forge Drone Intelligence Platform',
        'Terms of service for the Forge drone intelligence platform, including data usage and acceptable use policy.',
        'Forge terms of service, drone platform terms',
    ),
    'template.html': (
        'Forge — Page Template',
        'Forge drone intelligence platform.',
        'Forge drone platform',
    ),
}


# Accurate per-tool metadata for the audited public routes; avoid unsupported counts.
SEO_META.update({
    'test-lab.html': ('System Test Lab — UAS Forge', 'Download general software checks, prepare Gauntlet III evidence, and review DoW software assurance gaps locally with Forge System Test Lab.', 'system testing, software checks, Gauntlet III, DoW software assurance'),
    'session-recorder.html': ('Free UAS Session Recorder — UAS Forge', 'Record screen, camera and MAVLink locally, replay marked moments, attach original flight logs, and format PX4, ArduPilot, Betaflight, ClickUp and Jira reports.', 'UAS recorder, MAVLink, flight logs, test evidence, PX4, ArduPilot, Betaflight'),
    'autonomy.html': ('Autonomy Datasets and Benchmarks — UAS Forge', 'Explore drone autonomy datasets and benchmarks by task, license class, and usability notes. Verify source terms before reuse.', 'UAS tools, drone reference, source evidence'),
    'donate.html': ('Support the UAS Websites — Forge, Patterns and Handbook', 'Support the hosting and maintenance of UAS Forge, UAS Patterns, and the Drone Integration Handbook.', 'UAS tools, drone reference, source evidence'),
    'uas-hub.html': ('UAS Website Hub — Forge, Patterns and Handbook', 'Find UAS Forge build tools, UAS Patterns evidence research, and the Drone Integration Handbook field reference.', 'UAS tools, drone reference, source evidence'),
    'adversary-bom.html': ('Adversary Component Teardowns — UAS Patterns', 'Inspect components reported in captured-platform teardowns and the source evidence behind them. Rankings are research heuristics, not policy recommendations.', 'UAS tools, drone reference, source evidence'),
    'mirroring.html': ('Component Mirroring — UAS Patterns', 'Explore statistical similarities between cataloged component profiles and captured-platform teardowns. Similarity does not establish supply or affiliation.', 'UAS tools, drone reference, source evidence'),
    'actors.html': ('Threat Actor Reporting and Evidence — UAS Patterns', 'Inspect actor-centered public reporting, retained source articles, duplicate-adjusted reporting groups, and candidate events with explicit uncertainty.', 'UAS tools, drone reference, source evidence'),
    'ttps.html': ('TTP Defense-Gap Evidence — UAS Patterns', 'Inspect keyword-based UAS tactic and defensive-procurement evidence. Weak matching repository evidence does not establish that a defense or program is absent.', 'UAS tools, drone reference, source evidence'),
    'evasion.html': ('Sanctions-Evasion Research Graph — UAS Patterns', 'Inspect graph paths connecting flagged records through shared investors, programs, components, or reporting. Connections are research leads, not findings of wrongdoing.', 'UAS tools, drone reference, source evidence'),
    'market-lens.html': ('Market Lens — PIE Coverage and Equity Comparisons', 'Compare PIE reporting coverage with sector-relative equity observations for the stated historical window. Descriptive analytics do not establish causation.', 'UAS tools, drone reference, source evidence'),
    'pie-trends.html': ('PIE Pipeline Trends — UAS Patterns', "Inspect changes in the pipeline's own measurements and qualified linear extrapolations. These describe recorded momentum, not predictions of real-world events.", 'UAS tools, drone reference, source evidence'),
    'contribute-doctrine.html': ('Submit a Doctrine Document — UAS Patterns', 'Submit a UAS, counter-UAS, or supply-chain reference document for editorial review, with source and reuse information.', 'UAS tools, drone reference, source evidence'),
    'audit-doctrine.html': ('Doctrine Submission Review Queue — UAS Patterns', 'Review pending doctrine document submissions and their source details. Authorized reviewers can update submission status.', 'UAS tools, drone reference, source evidence'),
    'platforms.html': ('Drone Platform Reference Catalog — UAS Forge', 'Search drone platform reference records by name, country of origin, specifications, and recorded compliance indicators. Verify status against primary sources.', 'UAS tools, drone reference, source evidence'),
    'compliance.html': ('UAS Compliance Reference — UAS Forge', 'Inspect recorded drone-platform compliance indicators and source evidence for NDAA, ASDA, Blue UAS, ITAR, and origin screening. Verify current requirements.', 'UAS tools, drone reference, source evidence'),
    'payload-compare.html': ('Drone Payload Comparison — UAS Forge', 'Compare recorded payload capacity, flight time, and mission profiles across drone-platform reference records, with available filtering criteria.', 'UAS tools, drone reference, source evidence'),
    'forge-home.html': ('UAS Forge — Drone Parts and Build Tools', 'Browse drone component records, plan builds, inspect compatibility checks, and find integration guides and platform reference tools.', 'UAS tools, drone reference, source evidence'),
})

DEFAULT_SEO = (
    'UAS Forge — Drone Build and Reference Tools',
    'Browse drone component and platform reference records, plan builds, and explore integration tools.',
    'drone build planner, FPV parts, drone reference tools',
)


# Patterns + Intel pages both live on uas-patterns.com (intel merged into
# patterns — no separate uas-intel.com site, no separate .pro site).
# Main Forge tooling lives on uas-forge.com. Legacy nvmill*/uas-intel.com
# domains 301 → new ones across (see _redirects).
# Module-level so both inject_seo() and generate_sitemap() share it.
CANONICAL_OVERRIDES = {
    # UAS- hub — cross-domain landing page, canonical on uas-forge.com
    'hub/':            'https://uas-forge.com/hub/',
    # Patterns flags dashboard — on uas-patterns.com (Pro merged)
    'patterns/':       'https://uas-patterns.com/patterns/',
    # Patterns free / public — uas-patterns.com
    'patterns-home/':  'https://uas-patterns.com/patterns-home/',
    'priorities/':      'https://uas-patterns.com/priorities/',
    'ask-pie/':       'https://uas-patterns.com/ask-pie/',
    'clock/':          'https://uas-patterns.com/clock/',
    'ddg/':            'https://uas-patterns.com/ddg/',
    'brief/':          'https://uas-patterns.com/brief/',
    'analytics/':      'https://uas-patterns.com/analytics/',
    'lexicon/':        'https://uas-patterns.com/lexicon/',
    'api-docs/':       'https://uas-patterns.com/api-docs/',
    'pie-search/':     'https://uas-patterns.com/pie-search/',
    'brief-archive/':  'https://uas-patterns.com/brief-archive/',
    'miner-health/':   'https://uas-patterns.com/miner-health/',
    'intel-health/':   'https://uas-patterns.com/intel-health/',
    # Intel — merged into uas-patterns.com
    'intel/':              'https://uas-patterns.com/intel/',
    'intel/feed/':         'https://uas-patterns.com/intel/feed/',
    'intel-commercial/':   'https://uas-patterns.com/intel-commercial/',
    'intel-dfr/':          'https://uas-patterns.com/intel-dfr/',
    'industry/':           'https://uas-patterns.com/industry/',
    'tracker/':            'https://uas-patterns.com/tracker/',
    'timeline/':           'https://uas-patterns.com/timeline/',
    # Main Forge — uas-forge.com
    'forge/':              'https://uas-forge.com/forge/',
    'browse/':             'https://uas-forge.com/browse/',
    'builder/':            'https://uas-forge.com/builder/',
    'compare/':            'https://uas-forge.com/compare/',
    'compliance/':         'https://uas-forge.com/compliance/',
    'compliance-matrix/':  'https://uas-forge.com/compliance-matrix/',
    'cost/':               'https://uas-forge.com/cost/',
    'payload-compare/':    'https://uas-forge.com/payload-compare/',
    'platforms/':          'https://uas-forge.com/platforms/',
    'stack-builder/':      'https://uas-forge.com/stack-builder/',
    'circuit-forge/':      'https://uas-forge.com/circuit-forge/',
    'spec-sheets/':        'https://uas-forge.com/spec-sheets/',
    'dossier/':            'https://uas-forge.com/dossier/',
    'grants/':             'https://uas-forge.com/grants/',
    'regs/':               'https://uas-forge.com/regs/',
    'verify/':             'https://uas-forge.com/verify/',
    'audit/':              'https://uas-forge.com/audit/',
    'report/':             'https://uas-forge.com/report/',
    'waiver/':             'https://uas-forge.com/waiver/',
    'wingman/':            'https://uas-forge.com/wingman/',
    'tools/':              'https://uas-forge.com/tools/',
    'tools-home/':         'https://uas-forge.com/tools-home/',
    'software-library/':   'https://uas-forge.com/software-library/',
    'pid-tuning/':         'https://uas-forge.com/pid-tuning/',
    'guides/':             'https://uas-forge.com/guides/',
    'guide/':              'https://uas-forge.com/guide/',
    'swarm/':              'https://uas-forge.com/swarm/',
    'swarm-guide/':        'https://uas-forge.com/swarm-guide/',
    'slam/':               'https://uas-forge.com/slam/',
    'slam-guide/':         'https://uas-forge.com/slam-guide/',
    'mesh-guide/':         'https://uas-forge.com/mesh-guide/',
    'tak-guide/':          'https://uas-forge.com/tak-guide/',
    'openhd-guide/':       'https://uas-forge.com/openhd-guide/',
    'ai-guide/':           'https://uas-forge.com/ai-guide/',
    'cuas-guide/':         'https://uas-forge.com/cuas-guide/',
    'fc-firmware-guide/':  'https://uas-forge.com/fc-firmware-guide/',
    'academy/':            'https://uas-forge.com/academy/',
    'support/':            'https://uas-forge.com/support/',
    'start/':              'https://uas-forge.com/start/',
    'library/':            'https://uas-forge.com/library/',
    'vault/':              'https://uas-forge.com/vault/',
    'contribute/':         'https://uas-forge.com/contribute/',
}


def inject_seo(html, src_name, dst_path):
    """Inject meta description, Open Graph, Twitter Card, and canonical URL."""
    title, description, keywords = SEO_META.get(src_name, DEFAULT_SEO)

    # Substitute __PART_COUNT__ placeholder with the live count from the DB,
    # rounded down to the nearest 100 so the public number doesn't churn on
    # every commit. SEO copy used to hardcode "3,500+" — drifted ~400 behind
    # the real figure (currently ~3,885 components in 34 categories).
    if _PART_COUNT_PLACEHOLDER in title or _PART_COUNT_PLACEHOLDER in description:
        rounded = max(100, (_get_part_count() // 100) * 100)
        count_str = f"{rounded:,}"
        title = title.replace(_PART_COUNT_PLACEHOLDER, count_str)
        description = description.replace(_PART_COUNT_PLACEHOLDER, count_str)

    clean_path = dst_path.replace('index.html', '')
    canonical = CANONICAL_OVERRIDES.get(clean_path, f'{SITE_URL}/{clean_path}')

    seo_tags = f'''
    <!-- SEO -->
    <meta name="description" content="{description}">
    <meta name="keywords" content="{keywords}">
    <link rel="canonical" href="{canonical}">
    <link rel="icon" href="/favicon.ico" type="image/x-icon">

    <!-- Open Graph -->
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="{SITE_NAME}">
    <meta property="og:title" content="{title}">
    <meta property="og:description" content="{description}">
    <meta property="og:url" content="{canonical}">

    <!-- Open Graph Image -->
    <meta property="og:image" content="https://uas-forge.com/static/og-image.png">
    <meta property="og:image:alt" content="UAS quadrotor mark">
    <meta name="twitter:image" content="https://uas-forge.com/static/og-image.png">

    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{title}">
    <meta name="twitter:description" content="{description}">
'''

    # Update <title> tag
    html = re.sub(r'<title>[^<]*</title>', f'<title>{title}</title>', html)

    # Inject after viewport meta or before </head>
    if '<meta name="viewport"' in html:
        html = html.replace(
            '<meta name="viewport"',
            seo_tags + '    <meta name="viewport"',
            1
        )
    else:
        html = html.replace('</head>', seo_tags + '</head>', 1)

    return html


# Paths that must never appear in a sitemap: gated/noindex surfaces.
# Keep in sync with the Disallow list in generate_robots_txt().
SITEMAP_EXCLUDED_PREFIXES = ('private/', 'partners/', 'analytics/', 'vault/', 'contribute/', 'template/')


def generate_sitemaps(pages):
    """Generate per-domain sitemaps from the PAGES dict.

    Returns (forge_xml, patterns_xml). Each page is listed once, under its
    canonical domain (CANONICAL_OVERRIDES), so sitemap <loc> never conflicts
    with the page's <link rel=canonical>. Gated/noindex paths are excluded.
    """
    from datetime import datetime
    now = datetime.now().strftime('%Y-%m-%d')

    priority_map = {
        'mission-control.html': '1.0',
        'index.html': '0.9', 'platforms.html': '0.9', 'wingman.html': '0.9',
        'circuit-forge.html': '0.8',
        'pid-tuning.html': '0.8', 'tools.html': '0.8', 'compliance.html': '0.8',
        'intel.html': '0.8', 'industry.html': '0.8',
        'compare.html': '0.7', 'browse.html': '0.7',
    }

    forge_urls, patterns_urls = [], []
    for src_name, dst_path in pages.items():
        clean_path = dst_path.replace('index.html', '')
        if clean_path.startswith(SITEMAP_EXCLUDED_PREFIXES):
            continue
        url = CANONICAL_OVERRIDES.get(clean_path, f'{SITE_URL}/{clean_path}')
        priority = priority_map.get(src_name, '0.5')
        freq = 'weekly' if src_name in priority_map else 'monthly'
        entry = f'''  <url>
    <loc>{url}</loc>
    <lastmod>{now}</lastmod>
    <changefreq>{freq}</changefreq>
    <priority>{priority}</priority>
  </url>'''
        (patterns_urls if url.startswith(PATTERNS_URL) else forge_urls).append(entry)

    def wrap(urls):
        return f'''<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
{chr(10).join(urls)}
</urlset>'''

    return wrap(forge_urls), wrap(patterns_urls)


def generate_robots_txt():
    return f'''User-agent: *
Allow: /

Sitemap: {SITE_URL}/sitemap.xml
Sitemap: {PATTERNS_URL}/sitemap-patterns.xml

Crawl-delay: 1

Disallow: /analytics/
Disallow: /vault/
Disallow: /contribute/
Disallow: /template/
Disallow: /private/
Disallow: /partners/
'''


def generate_404_page():
    """Self-contained 404 page. Cloudflare Pages serves build/404.html with a
    real 404 status; without it, Pages falls back to SPA mode and answers every
    unknown URL with index.html + HTTP 200."""
    return '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>404 — Page Not Found</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
       background:#0b0e14;color:#e6e9ef;font-family:'DM Sans',system-ui,sans-serif;text-align:center}
  .box{padding:40px}
  h1{font-family:'JetBrains Mono',monospace;font-size:64px;margin:0 0 8px;color:#f59e0b}
  p{color:#9aa3b2;margin:0 0 24px}
  a{display:inline-block;margin:0 8px;padding:10px 18px;border:1px solid #2a3040;border-radius:8px;
    color:#e6e9ef;text-decoration:none;font-size:14px}
  a:hover{border-color:#f59e0b}
</style>
</head>
<body>
<div class="box">
  <h1>404</h1>
  <p>This page doesn't exist — it may have moved or been retired.</p>
  <a href="/">The Bench</a>
  <a href="/hub/">Hub</a>
  <a href="/browse/">Browse Parts</a>
  <a href="/patterns-home/">P.I.E.</a>
</div>
</body>
</html>
'''


DATA_REPO = 'https://github.com/DroneWuKong/Ai-Project.git'
DATA_CLONE_DIR = '_data_source'
from tools.public_inputs import PUBLIC_INPUTS, sync_public_inputs, public_artifact_hashes, selected_public_hashes

# All component categories supported by the Forge schema
COMPONENT_CATEGORIES = [
    'frames', 'motors', 'servos', 'stacks', 'flight_controllers', 'escs', 
    'aio_boards', 'pdbs', 'voltage_regulators', 'batteries', 'battery_chargers', 
    'propellers', 'fpv_cameras', 'digital_video_cameras', 'thermal_cameras', 
    'action_cameras', 'video_transmitters', 'fpv_goggles', 'antennas', 
    'ground_antennas', 'receivers', 'transmitters', 'rf_modules', 'gps_modules', 
    'optical_flow_sensors', 'rangefinders', 'capacitors', 'buzzers', 'led_strips', 
    'connector_adapters', 'wiring_hardware', 'tools', 'accessories'
]


def sync_handbook_data(data_ref=None):
    """Clone the Ai-Project repo and assemble forge_database.json from its parts-db."""
    print("Ã¢ÂÂ" * 50)
    print("  Syncing data from Ai-Project...")
    print("Ã¢ÂÂ" * 50)

    # Clean previous clone
    if os.path.exists(DATA_CLONE_DIR):
        shutil.rmtree(DATA_CLONE_DIR)

    if not data_ref or not re.fullmatch(r'[0-9a-fA-F]{40}', data_ref):
        raise ValueError('Online builds require an immutable 40-character --data-ref')
    clone_url = DATA_REPO
    git_env = os.environ.copy()
    pat = git_env.get('GITHUB_PAT', '')
    if pat:
        auth = base64.b64encode(('x-access-token:' + pat).encode()).decode()
        git_env.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0='Authorization: Basic ' + auth)
    # Shallow sparse clone — just data/parts-db
    result = subprocess.run(
        ['git', 'clone', '--depth', '1', '--filter=blob:none', '--sparse', clone_url, DATA_CLONE_DIR],
        capture_output=True, text=True, env=git_env, timeout=180
    )
    if result.returncode != 0:
        print(f"  WARNING: Could not clone data repo: {result.stderr.strip()}")
        print("  Falling back to local forge_database.json")
        return False

    subprocess.run(['git','-C',DATA_CLONE_DIR,'fetch','--depth','1','origin',data_ref], check=True, capture_output=True, env=git_env, timeout=180)
    subprocess.run(['git','-C',DATA_CLONE_DIR,'checkout','--detach',data_ref], check=True, capture_output=True, env=git_env, timeout=180)
    subprocess.run(
        ['git', '-C', DATA_CLONE_DIR, 'sparse-checkout', 'set', '--no-cone',
         '/data/parts-db/', '/docs/database/',
         '/scripts/validate_forge_database.py', '/data/forge_database.schema.json',
         *('/data/' + name for name in PUBLIC_INPUTS)],
        check=True, capture_output=True, text=True, env=git_env, timeout=180
    )

    parts_dir = os.path.join(DATA_CLONE_DIR, 'data', 'parts-db')
    sync_public_inputs(Path(DATA_CLONE_DIR)/'data', SRC_DIR, data_ref, verified_revision=True)
    if not os.path.isdir(parts_dir):
        print(f"  WARNING: {parts_dir} not found after clone")
        print("  Falling back to local forge_database.json")
        return False

    # Pull the structural validator from the cloned Ai-Project — canonical
    # source, no file duplication. Falls back to a no-op if the script isn't
    # present (e.g. older Ai-Project commits before f396656). The validator
    # is stdlib-only so no pip install needed at Netlify build time.
    _forge_validator = None
    _validator_src = os.path.join(DATA_CLONE_DIR, 'scripts', 'validate_forge_database.py')
    if os.path.isfile(_validator_src):
        try:
            import importlib.util as _ilu
            _spec = _ilu.spec_from_file_location('forge_db_validator', _validator_src)
            _forge_validator = _ilu.module_from_spec(_spec)
            _spec.loader.exec_module(_forge_validator)
            print(f"  validator: loaded {_validator_src}")
        except Exception as _e:
            print(f"  WARNING: validator import failed: {_e}")
            _forge_validator = None
    else:
        print("  WARNING: validate_forge_database.py not in clone — skipping pre/post validation")

    # Load existing forge_database.json for industry data (stays local)
    local_db_path = os.path.join(SRC_DIR, 'forge_database.json')
    with open(local_db_path, 'r', encoding='utf-8') as f:
        forge_db = json.load(f)

    # Pre-merge: validate the local DB BEFORE we touch it. A corrupt local
    # fallback (missing components, malformed drone_models) would otherwise
    # silently produce a broken merged result that then ships to production.
    if _forge_validator is not None:
        try:
            warnings = _forge_validator.validate(forge_db, source_path=local_db_path)
            print(f"  validator (pre-merge): forge_database.json passed; {len(warnings)} soft warning(s)")
        except _forge_validator.ValidationError as _e:
            print(f"  ERROR: local forge_database.json failed validation: {_e}")
            print("  Refusing to merge into a structurally broken database — aborting sync")
            return False

    # Sync EVERY component category present in parts-db — never a hardcoded
    # allowlist. The previous static COMPONENT_CATEGORIES list (25 categories)
    # silently froze the site's coverage while parts-db — and the canonical
    # forge-data mirror built from it by Ai-Project/scripts/merge-forge-data.py —
    # carried far more. That under-reported the catalog (the site showed
    # 4,093 parts / 34 categories against the canonical 4,210 / 43) and let the
    # two surfaces drift apart. Discover categories dynamically so the site and
    # forge-data can never diverge on category coverage again.
    #
    # Files in parts-db that are NOT component categories and must be skipped:
    #   drone_models / build_guides  — surfaced separately (platforms, guides)
    #   platform_images              — a platform→image asset lookup (a dict)
    #   drone_parts_schema_v3        — the schema, not data
    # Any other non-list file is treated as an asset and skipped too.
    NON_COMPONENT_FILES = {
        'drone_models', 'build_guides', 'platform_images', 'drone_parts_schema_v3',
    }
    discovered = []
    for fname in sorted(os.listdir(parts_dir)):
        if not fname.endswith('.json'):
            continue
        stem = fname[:-5]
        if stem in NON_COMPONENT_FILES:
            continue
        with open(os.path.join(parts_dir, fname), 'r', encoding='utf-8') as f:
            data = json.load(f)
        if not isinstance(data, list):
            continue  # asset / lookup file, not a component category
        # MERGE: handbook data wins for existing entries, but keep local-only entries
        handbook_names = {e.get('name', '').lower() for e in data}
        local_only = [e for e in forge_db['components'].get(stem, [])
                      if e.get('name', '').lower() not in handbook_names]
        forge_db['components'][stem] = data + local_only
        discovered.append(stem)
        print(f"  {stem}: {len(data)} from handbook + {len(local_only)} local-only = {len(forge_db['components'][stem])}")
    print(f"  → {len(discovered)} component categories discovered from parts-db (no allowlist)")

    # Anti-drift gate: the merged catalog must carry AT LEAST every parts-db
    # component record (>= because curated local-only entries are additive).
    # If it carries fewer, a category was dropped or a merge bug ate records —
    # fail the sync rather than silently ship a short catalog and let the site
    # under-report itself against the canonical forge-data mirror again.
    parts_db_component_total = 0
    parts_db_component_cats = 0
    for fname in os.listdir(parts_dir):
        if not fname.endswith('.json') or fname[:-5] in NON_COMPONENT_FILES:
            continue
        with open(os.path.join(parts_dir, fname), 'r', encoding='utf-8') as f:
            _d = json.load(f)
        if isinstance(_d, list):
            parts_db_component_total += len(_d)
            parts_db_component_cats += 1
    merged_component_total = sum(len(v) for v in forge_db['components'].values())
    if (len(forge_db['components']) < parts_db_component_cats
            or merged_component_total < parts_db_component_total):
        print(f"  ERROR: catalog parity drift — merged "
              f"{merged_component_total} parts / {len(forge_db['components'])} categories "
              f"< parts-db {parts_db_component_total} / {parts_db_component_cats}. "
              f"Refusing to ship a short catalog.")
        shutil.rmtree(DATA_CLONE_DIR, ignore_errors=True)
        return False
    print(f"  parity OK: {merged_component_total} parts / {len(forge_db['components'])} "
          f"categories ≥ parts-db {parts_db_component_total} / {parts_db_component_cats}")

    # MERGE drone_models from handbook (don't overwrite local-only entries)
    models_path = os.path.join(parts_dir, 'drone_models.json')
    if os.path.exists(models_path):
        with open(models_path, 'r', encoding='utf-8') as f:
            models = json.load(f)
        if isinstance(models, list):
            handbook_names = {m.get('name', '').lower() for m in models}
            local_only = [m for m in forge_db.get('drone_models', [])
                          if m.get('name', '').lower() not in handbook_names]
            forge_db['drone_models'] = models + local_only
            print(f"  drone_models: {len(models)} from handbook + {len(local_only)} local-only = {len(forge_db['drone_models'])}")
            print(f"  drone_models: {len(models)} models")

    # Replace build_guides from handbook
    guides_path = os.path.join(parts_dir, 'build_guides.json')
    if os.path.exists(guides_path):
        with open(guides_path, 'r', encoding='utf-8') as f:
            guides = json.load(f)
        if isinstance(guides, list):
            forge_db['build_guides'] = guides
            print(f"  build_guides: {len(guides)} guides")

    # Sync platforms from drone_database.json (the enriched platform DB)
    # Replaces industry.platforms wholesale AND merges new entries into drone_models.
    platform_db_path = os.path.join(DATA_CLONE_DIR, 'docs', 'database', 'drone_database.json')
    if os.path.exists(platform_db_path):
        with open(platform_db_path, 'r', encoding='utf-8') as f:
            platform_db = json.load(f)
        platforms = platform_db.get('platforms', [])
        if platforms:
            # 1. Replace industry.platforms wholesale — primary source for /platforms/ page
            forge_db.setdefault('industry', {})['platforms'] = platforms
            print(f"  industry.platforms: {len(platforms)} platforms synced from drone_database.json")

            # 2. Merge into drone_models for builder/compare backward compat
            existing_names = set(m.get('name', '').lower() for m in forge_db.get('drone_models', []))
            added = 0
            max_pid = max(
                (int(m['pid'].split('-')[1]) for m in forge_db.get('drone_models', [])
                 if m.get('pid', '').startswith('DM-')),
                default=0
            )
            for p in platforms:
                name = f"{p.get('manufacturer', '')} {p.get('platform_name', p.get('name', ''))}".strip()
                if name.lower() in existing_names:
                    continue
                max_pid += 1
                specs = p.get('specs', {})
                entry = {
                    "pid": f"DM-{max_pid:04d}",
                    "name": name,
                    "manufacturer": p.get('manufacturer', ''),
                    "description": (p.get('notes', '') or
                                    f"{name}. {p.get('category', '').replace('_', ' ').title()} "
                                    f"from {p.get('country', '')}.")[:500],
                    "vehicle_type": specs.get('type', 'fixed_wing'),
                    "build_class": "defense" if p.get('combat_proven') else "commercial",
                    "category": p.get('category', ''),
                    "image_file": p.get('image_url', ''),
                    "relations": {},
                    "country": p.get('country', 'Unknown'),
                    "compliance": p.get('compliance', {}),
                    "specs": specs,
                    "combat_proven": p.get('combat_proven', False),
                    "status": p.get('status', 'production'),
                    "tags": p.get('tags', []),
                    "industry_data": {
                        "contracts": p.get('contracts', {}),
                        "funding": p.get('funding', {}),
                        "production": p.get('production', {}),
                        "gcs": p.get('gcs', {}),
                        "variants": p.get('variants', []),
                        "manufacturer_hq": p.get('manufacturer_hq', ''),
                        "manufacturer_url": p.get('manufacturer_url', ''),
                        "image_url": p.get('image_url', ''),
                    },
                }
                forge_db.setdefault('drone_models', []).append(entry)
                existing_names.add(name.lower())
                added += 1
            print(f"  drone_models: {added} new entries added ({len(forge_db['drone_models'])} total)")

    # Post-merge: validate the merged result BEFORE we overwrite the local DB.
    # A bad merge (field rename in parts-db that drops names, etc.) would
    # otherwise stomp on a working forge_database.json with broken data and
    # the next build would have nothing to fall back to.
    if _forge_validator is not None:
        try:
            warnings = _forge_validator.validate(forge_db, source_path='<merged>')
            print(f"  validator (post-merge): merged DB passed; {len(warnings)} soft warning(s)")
        except _forge_validator.ValidationError as _e:
            print(f"  ERROR: merged forge_database.json failed validation: {_e}")
            print("  Refusing to overwrite the local DB with broken merged data — keeping previous version")
            shutil.rmtree(DATA_CLONE_DIR, ignore_errors=True)
            return False

    # Assembly time and pinned parts input do not pretend every reference row is new.
    forge_db.setdefault('meta', {})['parts_input_revision'] = data_ref
    forge_db['meta']['assembly_source'] = 'Pinned upstream parts plus retained local reference records'
    forge_db['meta']['assembly_at'] = datetime.now(timezone.utc).isoformat()
    forge_db['meta']['base_reference_updated_at'] = forge_db['meta'].pop('last_updated', None)
    forge_db.pop('_audit', None)  # A prior snapshot audit does not validate this assembled dataset.
    # Write updated forge_database.json
    with open(local_db_path, 'w', encoding='utf-8') as f:
        json.dump(forge_db, f, separators=(',', ':'))

    total_parts = sum(len(v) for v in forge_db['components'].values())
    print(f"\n  forge_database.json updated: {total_parts} parts, {len(forge_db['drone_models'])} models")

    # intel_*.json are committed directly into the repo by sync-forge-data.yml
    # Just report what's already there — no network call needed
    for fname in ['articles.json', 'companies.json', 'platforms.json', 'programs.json']:
        src = os.path.join(SRC_DIR, 'intel_' + fname)
        if os.path.exists(src):
            with open(src, 'r', encoding='utf-8') as f:
                data = json.load(f)
            count = len(data) if isinstance(data, list) else '?'
            print(f"  intel_{fname}: {count} entries")
        else:
            print(f"  WARNING: {fname} not found in repo — intel pages will be empty")

    # pie_trends.json — synced by pie-pipeline workflow via sync-forge-data
    trends_src = os.path.join(SRC_DIR, 'pie_trends.json')
    if os.path.exists(trends_src):
        with open(trends_src, 'r', encoding='utf-8') as f:
            trends_data = json.load(f)
        n_trends = len(trends_data.get('trends', []))
        n_proj   = len(trends_data.get('projections', []))
        print(f"  pie_trends.json: {n_trends} trends, {n_proj} projections")
    else:
        print("  pie_trends.json: not found — trends panel will show empty state (appears after first PIE run)")

    for pf in ['pie_predictions.json', 'llm_predictions.json']:
        src = os.path.join(SRC_DIR, pf)
        if os.path.exists(src):
            with open(src, 'r', encoding='utf-8') as f:
                data = json.load(f)
            print(f"  {pf}: {len(data)} predictions")
        else:
            print(f"  {pf}: not found (appears after first PIE+LLM run)")

    # Cleanup
    shutil.rmtree(DATA_CLONE_DIR, ignore_errors=True)
    print("  Data sync complete.\n")
    return True


def _sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _public_artifact_bytes(path, normalize_lf=False):
    """Return deterministic release bytes across Linux and Windows checkouts."""
    data = Path(path).read_bytes()
    if normalize_lf:
        data = data.replace(b'\r\n', b'\n')
    return data


def export_public_model_library(repo_root, data_ref, public_out=None):
    """Export the reviewed public developer preview and a hash manifest."""
    if not re.fullmatch(r'[0-9a-fA-F]{40}', data_ref or ''):
        raise ValueError('Public model export requires an exact upstream commit')
    repo_root = Path(repo_root)
    public_out = Path(public_out or BUILD_DIR)
    models_out = public_out / 'models'
    files_out = models_out / 'files'
    files_out.mkdir(parents=True, exist_ok=True)

    catalog = {
        'schema_version': 1,
        'upstream_repository': 'DroneWuKong/Ai-Project',
        'upstream_ref': data_ref.lower(),
        'access': 'Public developer preview; links may be shared',
        'license': 'No public reuse, redistribution, sublicensing, or commercial-use license is granted. Contact jeremiah@midwestniceuas.com for permission.',
        'safety': 'Experimental bench evaluation only; not operationally, field, safety, authority, or flight qualified.',
        'releases': [],
        'withheld': list(PUBLIC_MODEL_WITHHELD),
    }

    for release in PUBLIC_MODEL_RELEASES:
        exported = {key: value for key, value in release.items() if key not in {'files', 'package'}}
        exported_files = []
        package_members = []
        for spec in release['files']:
            source = repo_root / spec['path']
            if not source.is_file():
                raise FileNotFoundError(f"Required public model artifact missing: {spec['path']}")
            data = _public_artifact_bytes(source, spec.get('normalize_lf', False))
            actual_bytes = len(data)
            actual_sha = hashlib.sha256(data).hexdigest()
            if actual_bytes != spec['bytes'] or actual_sha != spec['sha256']:
                raise ValueError(
                    f"Public model artifact drifted: {spec['path']} "
                    f"({actual_bytes} bytes, {actual_sha})"
                )
            filename = source.name
            destination = files_out / filename
            destination.write_bytes(data)
            public_spec = {key: value for key, value in spec.items() if key != 'normalize_lf'}
            exported_files.append({
                **public_spec,
                'name': filename,
                'download_url': f'/models/files/{filename}',
                'upstream_path': spec['path'],
            })
            package_members.append((filename, data))

        package_path = files_out / release['package']
        with zipfile.ZipFile(package_path, 'w', compression=zipfile.ZIP_STORED) as archive:
            for filename, data in package_members:
                info = zipfile.ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_STORED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data)
        exported['files'] = exported_files
        exported['package'] = {
            'name': release['package'],
            'bytes': package_path.stat().st_size,
            'sha256': _sha256_file(package_path),
            'download_url': f'/models/files/{release["package"]}',
        }
        catalog['releases'].append(exported)

    (models_out / 'catalog.json').write_text(
        json.dumps(catalog, indent=2) + '\n', encoding='utf-8'
    )
    return catalog


def export_private_model_library(repo_root, data_ref, private_out=None):
    """Export the reviewed model allowlist into the Access-gated build."""
    if not re.fullmatch(r'[0-9a-fA-F]{40}', data_ref or ''):
        raise ValueError('Private model export requires an exact upstream commit')
    repo_root = Path(repo_root)
    private_out = Path(private_out or Path(BUILD_DIR) / 'private')
    models_out = private_out / 'models'
    files_out = models_out / 'files'
    files_out.mkdir(parents=True, exist_ok=True)

    catalog = {
        'schema_version': 1,
        'upstream_repository': 'DroneWuKong/Ai-Project',
        'upstream_ref': data_ref.lower(),
        'access': 'Cloudflare Access gated; copied links do not bypass authentication',
        'bundles': [],
        'source_only': [],
        'retired': list(PRIVATE_RETIRED_MODEL_FILES),
    }

    for bundle in PRIVATE_MODEL_BUNDLES:
        exported = {key: value for key, value in bundle.items() if key not in {'files', 'package'}}
        exported_files = []
        source_pairs = []
        for spec in bundle['files']:
            source = repo_root / spec['path']
            if not source.is_file():
                raise FileNotFoundError(f"Required private model artifact missing: {spec['path']}")
            actual_bytes = source.stat().st_size
            actual_sha = _sha256_file(source)
            if actual_bytes != spec['bytes'] or actual_sha != spec['sha256']:
                raise ValueError(
                    f"Private model artifact drifted: {spec['path']} "
                    f"({actual_bytes} bytes, {actual_sha})"
                )
            filename = source.name
            destination = files_out / filename
            shutil.copy2(source, destination)
            exported_files.append({
                **spec,
                'name': filename,
                'download_url': f'/private/models/files/{filename}',
                'source_url': f'https://github.com/DroneWuKong/Ai-Project/blob/{data_ref}/{spec["path"]}',
            })
            source_pairs.append((filename, source))

        package_path = files_out / bundle['package']
        with zipfile.ZipFile(package_path, 'w', compression=zipfile.ZIP_STORED) as archive:
            for filename, source in source_pairs:
                info = zipfile.ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_STORED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, source.read_bytes())
        exported['files'] = exported_files
        exported['package'] = {
            'name': bundle['package'],
            'bytes': package_path.stat().st_size,
            'sha256': _sha256_file(package_path),
            'download_url': f'/private/models/files/{bundle["package"]}',
        }
        catalog['bundles'].append(exported)

    doctrine = {key: value for key, value in PRIVATE_DOCTRINE_DATA.items() if key != 'files'}
    doctrine['files'] = [
        {
            **spec,
            'name': Path(spec['path']).name,
            'source_url': f'https://github.com/DroneWuKong/Ai-Project/blob/{data_ref}/{spec["path"]}',
        }
        for spec in PRIVATE_DOCTRINE_DATA['files']
    ]
    catalog['source_only'].append(doctrine)
    (models_out / 'catalog.json').write_text(
        json.dumps(catalog, indent=2) + '\n', encoding='utf-8'
    )
    return catalog


def sync_private_dossiers():
    """Export only the explicitly pinned private checkout, even on local builds."""
    pat = os.environ.get('GITHUB_PAT', '')
    if not pat:
        return False
    ref = os.environ.get('PATTERNS_PINNED_DATA_REF', '')
    if not re.fullmatch(r'[0-9a-fA-F]{40}', ref):
        raise ValueError('Private export requires --data-ref')
    git_env = os.environ.copy()
    auth = base64.b64encode(('x-access-token:' + pat).encode()).decode()
    git_env.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='http.https://github.com/.extraheader',
                   GIT_CONFIG_VALUE_0='Authorization: Basic ' + auth)
    with tempfile.TemporaryDirectory(prefix='aiproj_') as tmp_clone:
        subprocess.run(['git','clone','--no-checkout',DATA_REPO,tmp_clone], check=True, capture_output=True, env=git_env, timeout=180)
        subprocess.run(['git','-C',tmp_clone,'checkout','--detach',ref], check=True, capture_output=True, env=git_env, timeout=180)
        return export_private_dossiers(tmp_clone, ref)


def export_private_dossiers(repo_root, data_ref):
    """Assemble the gated research and manifest from one pinned input."""
    import glob
    from tools.private_program import read_review
    research = os.path.join(repo_root, 'research')
    if not re.fullmatch(r'[0-9a-fA-F]{40}', data_ref or ''):
        raise ValueError('Private export requires an exact upstream commit')
    out_dir = os.path.join(BUILD_DIR, 'private', 'dossiers')
    os.makedirs(out_dir, exist_ok=True)
    SKIP = {'_TEMPLATE.md', 'README.md'}

    def title_of(path):
        try:
            for line in open(path, encoding='utf-8'):
                if line.startswith('# '):
                    return line[2:].split('—')[0].strip()
        except Exception:
            pass
        return os.path.basename(path)[:-3]

    # (source glob, output slug-prefix, group label)
    specs = [
        (os.path.join(research, 'profiles', '*.md'), '', 'Company dossiers'),
        (os.path.join(research, 'ddg_supply_chain_intel.md'), '', 'Cross-cutting'),
        (os.path.join(research, 'ddg_deep_dig.md'), '', 'Cross-cutting'),
    ]
    index, n = [], 0
    seen = set()
    for pattern, _pref, group in specs:
        for src in sorted(glob.glob(pattern)):
            fn = os.path.basename(src)
            if fn in SKIP or fn in seen:
                continue
            seen.add(fn)
            slug = fn[:-3]
            shutil.copy2(src, os.path.join(out_dir, fn))
            g = 'Cross-cutting' if fn in ('ddg2-roster.md', 'ddg-program-update.md') else group
            index.append({'slug': slug, 'title': title_of(src), 'group': g})
            n += 1

    # Result-only briefs fill the two official G-II finalist gaps without
    # pretending that an unresolved identity or missing supplier research is a
    # full company dossier. These committed templates contain only published
    # outcome facts and are still emitted exclusively under the private gate.
    result_brief_dir = os.path.join(SRC_DIR, 'private', 'result-dossiers')
    for src in sorted(glob.glob(os.path.join(result_brief_dir, '*.md'))):
        fn = os.path.basename(src)
        if fn in seen:
            continue
        seen.add(fn)
        slug = fn[:-3]
        shutil.copy2(src, os.path.join(out_dir, fn))
        index.append({'slug': slug, 'title': title_of(src), 'group': 'Official result briefs'})
        n += 1
    # sort: Company dossiers first (alpha), Cross-cutting last
    group_order = {'Company dossiers': 0, 'Official result briefs': 1, 'Cross-cutting': 2}
    index.sort(key=lambda d: (group_order.get(d['group'], 9), d['title'].lower()))
    with open(os.path.join(out_dir, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, separators=(',', ':'))

    # Also pull the structured supplier->platform web that drives the gated
    # /private/supply-web/ visual. Same gate, same never-committed rule.
    private_out = os.path.join(BUILD_DIR, 'private')
    os.makedirs(private_out, exist_ok=True)
    model_catalog = export_private_model_library(repo_root, data_ref, private_out)
    print(
        f"    Exported {len(model_catalog['bundles'])} private model bundles "
        f"to build/private/models/"
    )
    public_model_catalog = export_public_model_library(repo_root, data_ref, BUILD_DIR)
    print(
        f"    Exported {len(public_model_catalog['releases'])} public model release "
        f"to build/models/"
    )
    supply_src = os.path.join(repo_root, 'data', 'ddg_supply_links.json')
    if os.path.isfile(supply_src):
        shutil.copy2(supply_src, os.path.join(private_out, 'supply_links.json'))
        print("    Copied ddg_supply_links.json to build/private/supply_links.json")
    else:
        print("    NOTE: data/ddg_supply_links.json not found — supply-web page will show empty state")

    # Deterministic evidence projection; optional Graphify proposals stay
    # separate from curated supply links and never reach the public data API.
    from tools.private_evidence import write_evidence
    evidence_path = Path(private_out) / 'relationships.json'
    graphify_path = Path(private_out) / 'graphify.json'
    evidence = write_evidence(repo_root, data_ref, evidence_path, graphify_path)
    print(f"    Private relationships: {evidence['summary']}")

    # Pull the genuinely-private Ai-Project datasets (never on public /api/data)
    # into build/private/data/ for the gated Intel Data browser. Each entry:
    #   (source path under the repo, output filename, label, one-line description)
    PRIVATE_DATASETS = [
        ('data/private_ddg/review.json', 'ddg-review.json', 'DDG Results and Invitations',
         'Fulfillment, listed quantities, qualifier outcomes, invitations and sourced company disclosures.'),
        ('data/ddg_program_update.json', 'ddg_program_update.json', 'DDG RFS Archive',
         'Reviewed Phase 3 RFS, deadlines, Phase 2.5 invitees and source discrepancies.'),
        ('data/ddg3.json', 'ddg3.json', 'DDG Phase 3 RFS Baseline',
         'Official RFS baseline separated from superseded planning and company award evidence.'),
        ('data/gur_teardowns.json', 'gur_teardowns.json', 'GUR Teardowns (raw)',
         'Raw adversary teardown BOMs — the source the public Adversary BOM lens is derived from.'),
        ('data/ownership_graph.json', 'ownership_graph.json', 'Ownership Graph',
         'Who-owns-who semiconductor acquisition chains behind drone silicon.'),
        ('data/component_platform_map.json', 'component_platform_map.json', 'Component → Platform Map',
         'Which components sit inside which platforms (feeds the mirroring index).'),
        ('data/grayzone/entities.json', 'grayzone_entities.json', 'Gray-Zone Entities',
         'Gray-zone actor tracking — entities under watch.'),
        ('data/grayzone/risk_scores.json', 'grayzone_risk_scores.json', 'Gray-Zone Risk Scores',
         'Risk scoring for tracked gray-zone entities.'),
        ('data/grayzone/indicators.json', 'grayzone_indicators.json', 'Gray-Zone Indicators',
         'Indicators feeding the gray-zone risk model.'),
        ('data/intel-db/vendor_pricing_flir_czi.json', 'vendor_pricing_flir_czi.json', 'Vendor Pricing — FLIR / CZI',
         'Collected vendor pricing intel (Teledyne FLIR / CZI).'),
        ('data/intel-db/vendor_pricing_skydio.json', 'vendor_pricing_skydio.json', 'Vendor Pricing — Skydio',
         'Collected vendor pricing intel (Skydio).'),
    ]
    data_out = os.path.join(BUILD_DIR, 'private', 'data')
    os.makedirs(data_out, exist_ok=True)
    def source_meta(path):
        try:
            with open(path, encoding='utf-8') as handle:
                payload = json.load(handle)
            meta = payload.get('meta', {}) if isinstance(payload, dict) else {}
            generated = meta.get('generated') or meta.get('generated_at') or meta.get('as_of')
            count = len(payload) if isinstance(payload, list) else None
            if count is None and isinstance(payload, dict):
                arrays = [len(v) for v in payload.values() if isinstance(v, list)]
                count = max(arrays) if arrays else None
            return generated, count
        except Exception:
            return None, None

    def artifact(rel, path, public_path):
        generated, count = source_meta(path)
        row = {
            'source_path': rel,
            'path': public_path,
            'bytes': os.path.getsize(path),
            'sha256': hashlib.sha256(Path(path).read_bytes()).hexdigest(),
        }
        if generated:
            row['source_generated'] = generated
        if count is not None:
            row['records'] = count
        return row

    data_index = []
    for rel, outname, label, desc in PRIVATE_DATASETS:
        src = os.path.join(repo_root, rel)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(data_out, outname))
            provenance = artifact(rel, src, '/private/data/' + outname)
            if outname == 'ddg-review.json':
                # A mixed record has no meaningful single row count.
                provenance.pop('records', None)
                provenance['reviewed_on'] = json.loads(Path(src).read_text())['reviewed_on']
            data_index.append({'file': outname, 'label': label, 'desc': desc,
                               'upstream_ref': data_ref, **provenance})
    with open(os.path.join(data_out, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(data_index, f, separators=(',', ':'))
    print(f"    Copied {len(data_index)}/{len(PRIVATE_DATASETS)} private datasets to build/private/data/")
    # Manufacturer-published / first-party per-platform BOM rows (same
    # supplier->feeds schema). Kept separate from ddg_supply_links.json so the
    # Supply Web graph stays third-party-only; the Component BOMs page merges both.
    pbom_src = os.path.join(repo_root, 'data', 'platform_boms.json')
    if os.path.isfile(pbom_src):
        shutil.copy2(pbom_src, os.path.join(private_out, 'platform_boms.json'))
        print("    Copied platform_boms.json to build/private/platform_boms.json")
    else:
        print("    NOTE: data/platform_boms.json not found — Component BOMs page falls back to supply_links only")
    # One release manifest distinguishes the publication event from the age of
    # each underlying research artifact. Private pages use this instead of
    # implying that every copied file was freshly researched today.
    ddg2_src = os.path.join(repo_root, 'data', 'ddg2.json')
    if not os.path.isfile(ddg2_src):
        raise FileNotFoundError('Ai-Project data/ddg2.json is required for the private release')
    with open(ddg2_src, encoding='utf-8') as handle:
        ddg2 = json.load(handle)
    results = ddg2.get('official_results', {})
    result_rows = []
    for mission_key, mission_label in (
        ('deep_strike', 'Deep Strike'),
        ('close_quarters_battle', 'Close Quarters Battle'),
    ):
        for row in results.get(mission_key, []):
            result_rows.append({
                'mission': mission_label,
                'rank': row.get('rank'),
                'company': row.get('company') or row.get('name'),
                'points': row.get('points') or row.get('score'),
            })
    if len(result_rows) != 10 or len({r['company'] for r in result_rows}) != 9:
        raise ValueError('Expected 10 official G-II placements across 9 unique companies')

    artifacts = {
        'ddg2': artifact('data/ddg2.json', ddg2_src, '/private/ddg/'),
        'dossiers': {
            'source_path': 'research/profiles/*.md + forge result briefs',
            'path': '/private/dossiers/',
            'records': len(index),
        },
        'private_datasets': data_index,
        'models': {
            'path': '/private/models/',
            'catalog_sha256': _sha256_file(Path(private_out) / 'models' / 'catalog.json'),
            'bundles': len(model_catalog['bundles']),
            'source_only': len(model_catalog['source_only']),
        },
    }
    ddg3_src = os.path.join(repo_root, 'data', 'ddg3.json')
    if os.path.isfile(ddg3_src):
        artifacts['ddg3'] = artifact('data/ddg3.json', ddg3_src, '/private/ddg/')
    if os.path.isfile(supply_src):
        artifacts['supply_web'] = artifact('data/ddg_supply_links.json', supply_src, '/private/supply_links.json')
    artifacts['relationships'] = {
        'path': '/private/relationships.json',
        'source_path': 'data/ddg_supply_links.json + data/private_graphify/',
        'sha256': hashlib.sha256(evidence_path.read_bytes()).hexdigest(),
        'records': len(evidence['relationships']),
        'summary': evidence['summary'],
    }
    artifacts['graphify'] = {
        'path': '/private/graphify.json',
        'sha256': hashlib.sha256(graphify_path.read_bytes()).hexdigest(),
        'records': len(json.loads(graphify_path.read_text())['links']),
    }
    if os.path.isfile(pbom_src):
        artifacts['platform_boms'] = artifact('data/platform_boms.json', pbom_src, '/private/platform_boms.json')
    reviewed = read_review(Path(data_out) / 'ddg-review.json', result_rows, {d['slug'] for d in index})
    baseline = json.loads((Path(data_out) / 'ddg_program_update.json').read_text())
    release = {
        'schema_version': 1,
        'release_status': 'official_results_published',
        'published': results.get('published') or results.get('published_at') or ddg2.get('as_of'),
        'official_source': results.get('source_url') or results.get('source') or 'https://drone-dominance.io/leaderboard.html',
        'upstream_repository': 'DroneWuKong/Ai-Project',
        'upstream_ref': data_ref,
        'placements': len(result_rows),
        'unique_companies': len({r['company'] for r in result_rows}),
        'official_finalists': list(dict.fromkeys(r['company'] for r in result_rows)),
        'official_results': result_rows,
        'artifacts': artifacts,
        'program_update': {'revision': baseline['revision'], 'reviewed_on': baseline['reviewed_on'],
                           'path': '/private/data/ddg_program_update.json'},
        'private_review': {'revision': reviewed['revision'], 'reviewed_on': reviewed['reviewed_on'],
                           'path': '/private/data/ddg-review.json'},
    }
    with open(os.path.join(private_out, 'release.json'), 'w', encoding='utf-8') as handle:
        json.dump(release, handle, separators=(',', ':'))

    print(f"    Copied {n} dossiers + index.json to build/private/dossiers/")
    return True


def build(*, offline=False, data_ref=None, data_dir=None, include_private=False):
    if not offline and not sync_handbook_data(data_ref):
        raise RuntimeError('Pinned upstream synchronization failed')

    # Only the temporary publication copy is normalized, before asset hashing.
    subprocess.run(['node', 'tools/prepare_catalog.cjs', str(Path(SRC_DIR)/'forge_database.json')], check=True)
    # Supplemental diagnostics cover additional, non-component schemas.
    _db_path = os.path.join(SRC_DIR, 'forge_database.json')
    if os.path.exists(_db_path):
        try:
            _vr = subprocess.run(
                [sys.executable, os.path.join('tools', 'validate_db.py'), _db_path],
                capture_output=True, text=True, timeout=30,
            )
            for _line in (_vr.stdout or '').strip().split('\n'):
                if _line:
                    print(f"  {_line}")
            if _vr.returncode != 0 and _vr.stderr:
                print(f"  NOTE: validator exited {_vr.returncode}: {_vr.stderr.strip()[:200]}")
        except Exception as _e:
            print(f"  NOTE: SQLite validator skipped ({_e})")

    # Clean build directory
    if os.path.exists(BUILD_DIR):
        shutil.rmtree(BUILD_DIR)
    
    os.makedirs(BUILD_DIR)
    os.makedirs(os.path.join(BUILD_DIR, 'static'))
    
    # Copy static assets — skip gated files (served by forge-data.mjs instead)
    copied = skipped = 0
    for fname in os.listdir(SRC_DIR):
        ext = os.path.splitext(fname)[1].lower()
        if ext not in STATIC_EXTENSIONS:
            continue
        if fname in GATED_FROM_BUILD:
            skipped += 1
            continue
        src = os.path.join(SRC_DIR, fname)
        dst = os.path.join(BUILD_DIR, 'static', fname)
        # JS files (components.js, forge-static-adapter.js, …) fetch
        # forge_database.json by absolute path — bust it the same as the HTML
        # so they don't read a stale immutable-cached copy. Other assets copy
        # verbatim.
        if ext == '.js':
            with open(src, 'r', encoding='utf-8') as _f:
                _js = _f.read()
            with open(dst, 'w', encoding='utf-8') as _f:
                _f.write(add_db_cache_buster(_js))
        else:
            shutil.copy2(src, dst)
        copied += 1

    print(f"  Copied {copied} static assets, skipped {skipped} gated files")
    write_brand_assets(BUILD_DIR)
    from tools.build_system_test_lab import export_toolkit
    export_toolkit(SRC_DIR, BUILD_DIR)
    from tools.build_session_recorder import export_recorder
    export_recorder(SRC_DIR, BUILD_DIR)
    version_script_dependencies()

    # Explicitly copy intel fallbacks to build root (served at /pie_flags.json etc.).
    # The article fallback is a deployment-safe projection; Ai-Project remains
    # the source of truth for complete scraped bodies.
    ROOT_INTEL_FILES = ['flags.json', 'forecast_review_queue.json', 'code_evolution_review_queue.json',
                        'analytic_judgments.json', 'publication_inputs.json',
                        'intelligence_advisories.json',
                        'flags.xml', 'brief.xml', 'pie_flags.json', 'pie_predictions.json', 'predictions_best.json',
                        'pie_brief.json', 'pie_brief_history.json', 'pie_trends.json', 'solicitations.json',
                        'intel_articles.json', 'intel_companies.json', 'intel_platforms.json',
                        'intel_programs.json', 'forge_intel.json', 'entity_graph.json',
                        # Patterns Hub lens artefacts — fetched as /adversary_bom.json etc.
                        'adversary_bom.json', 'component_mirroring_index.json',
                        'sanctions_evasion_graph.json', 'actor_fingerprints.json',
                        'ttp_counter_gap.json', 'threat_scores.json',
                        'market_lens.json',
                        'prediction_outcomes.json', 'calibration_scores.json', 'data_quality_score.json',
                        # Health + health history
                        'miner_health.json', 'miner_registry.json', 'lens_snapshot_selection.json']
    for fname in ROOT_INTEL_FILES:
        src = os.path.join(SRC_DIR, fname)
        dst = os.path.join(BUILD_DIR, fname)
        if os.path.exists(src):
            copy_root_intel_file(src, dst, fname)
    print(f"  Copied {len(ROOT_INTEL_FILES)} intel files to build root")

    # Master DB files — served at /data/<vertical>/<vertical>_master.json to
    # match the absolute fetch paths in intel.html (commit 799e568). Without
    # this, the Defense / DFR / Commercial tabs on Intel Feed 404 and stay
    # empty even after the function gating was removed.
    DATA_ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
    for vertical in ('defense', 'commercial', 'dfr'):
        src_m = os.path.join(DATA_ROOT, vertical, f'{vertical}_master.json')
        dst_dir = os.path.join(BUILD_DIR, 'data', vertical)
        if os.path.exists(src_m):
            os.makedirs(dst_dir, exist_ok=True)
            shutil.copy2(src_m, os.path.join(dst_dir, f'{vertical}_master.json'))
            # Worker allowlist and legacy feed clients both resolve these names.
            shutil.copy2(src_m, os.path.join(BUILD_DIR, f'{vertical}_master.json'))
            static_dst = os.path.join(BUILD_DIR, 'static')
            os.makedirs(static_dst, exist_ok=True)
            shutil.copy2(src_m, os.path.join(static_dst, f'{vertical}_master.json'))
    print('  Copied defense / commercial / dfr master files to build/data/')
    
    # Generate free-tier data slices (same data, truncated — for public build)
    try:
        import generate_free_tier
        import importlib
        importlib.reload(generate_free_tier)
        generate_free_tier.SEARCH_PATHS = [Path(SRC_DIR), Path(SRC_DIR)/'static']
        generate_free_tier.main([str(os.path.join(BUILD_DIR, 'static'))])
        print("  Free-tier data slices generated")
    except Exception as e:
        raise RuntimeError("Public data generation failed") from e

    # Process HTML pages
    from tools.supplier_inputs import PUBLIC_NAMES, validate_supplier_inputs
    if validate_supplier_inputs(SRC_DIR):
        supplier_target = Path(BUILD_DIR) / 'data/suppliers'
        supplier_target.mkdir(parents=True, exist_ok=True)
        for key, name in PUBLIC_NAMES.items():
            shutil.copy2(Path(SRC_DIR) / (name + '.json'), supplier_target / (key + '.v1.json'))

    for src_name, dst_path in PAGES.items():
        # Both Build entry URLs use one canonical template to prevent visual drift.
        source_name = 'forge-home.html' if src_name == 'mission-control.html' else src_name
        src_file = os.path.join(SRC_DIR, source_name)
        dst_file = os.path.join(BUILD_DIR, dst_path)
        
        os.makedirs(os.path.dirname(dst_file), exist_ok=True)
        
        with open(src_file, 'r', encoding='utf-8') as f:
            html = f.read()
        html = inject_catalog_counts(html, src_name)
        
        # Calculate nesting depth for relative paths
        depth = dst_path.count('/')
        
        html = strip_django_tags(html)
        html = strip_baked_analytics(html)
        html = fix_paths(html, depth)
        html = inject_seo(html, src_name, dst_path)
        # forge-static-adapter intercepts /api/* and returns [] for /api/data
        # Skip injection for PIE/intel pages that exclusively use /api/data
        _NO_ADAPTER = {
            'patterns.html','brief.html','patterns-home.html',
            'intel.html','intel-home.html',
            'intel-dfr.html','intel-commercial.html',
            'uas-hub.html',
            'ecosystem.html','partners.html','private/catalog.html',
            'clock.html','entity-graph.html','analytics.html',
            'adversary-bom.html','mirroring.html','actors.html',
            'ttps.html','evasion.html',
            # Circuit Forge talks only to the live /api/wingman CF Worker; the
            # static adapter would intercept /api/* and return [] for it.
            'circuit-forge.html',
        }
        if src_name not in _NO_ADAPTER:
            html = inject_adapter(html, depth)
        html = inject_analytics(html, src_name, dst_path)
        html = inject_disclaimer(html, src_name)
        # Generated "At a glance" brief on the dash.uas-forge.com intel surfaces
        # (computed summary + optional analyst narrative; see dash-brief.js).
        # Content-based asset versions below keep immutable-cached scripts current.
        # NOTE: patterns.html is intentionally excluded — its native brief panel
        # (renderBriefPanel → #brief-inner) already shows the same counts + analyst
        # summary, so injecting the card there just stacked a redundant duplicate.
        if src_name in {'tracker.html', 'clock.html'}:
            html = html.replace('</body>', '  <script defer src="/static/dash-brief.js?v=3"></script>\n</body>', 1)
        html = fix_nav_links(html, depth)
        html = rewrite_legacy_domains(html)
        html = add_asset_cache_busters(html)
        validate_script_assets(html, dst_path)

        with open(dst_file, 'w', encoding='utf-8') as f:
            f.write(html)
        
        print(f"  {src_name} Ã¢ÂÂ {dst_path}")
    
    # Generate per-domain sitemaps (forge → sitemap.xml, patterns → sitemap-patterns.xml)
    forge_sitemap, patterns_sitemap = generate_sitemaps(PAGES)
    with open(os.path.join(BUILD_DIR, 'sitemap.xml'), 'w') as f:
        f.write(forge_sitemap)
    with open(os.path.join(BUILD_DIR, 'sitemap-patterns.xml'), 'w') as f:
        f.write(patterns_sitemap)
    print(f"  Generated sitemap.xml + sitemap-patterns.xml")

    # Generate robots.txt
    with open(os.path.join(BUILD_DIR, 'robots.txt'), 'w') as f:
        f.write(generate_robots_txt())
    print(f"  Generated robots.txt")

    # Generate 404.html — its presence disables Cloudflare Pages' SPA fallback,
    # which otherwise serves index.html with HTTP 200 for every unknown URL
    # (soft-404s that search engines index).
    with open(os.path.join(BUILD_DIR, '404.html'), 'w', encoding='utf-8') as f:
        from tools.normalize_public_html import normalize
        f.write(normalize(generate_404_page()))
    print(f"  Generated 404.html")
    
    # Copy service worker to build root (must be at root for scope)
    sw_src = os.path.join(SRC_DIR, 'sw.js')
    if os.path.exists(sw_src):
        shutil.copy2(sw_src, os.path.join(BUILD_DIR, 'sw.js'))
        print(f"  Copied sw.js to build root")
    
    # Redirect + header rules live in the repo root _redirects / _headers
    # (Cloudflare Pages format). Netlify config has been retired.
    
    # Summary
    total_files = sum(1 for _, _, files in os.walk(BUILD_DIR) for _ in files)
    total_size = sum(os.path.getsize(os.path.join(dp, f)) 
                     for dp, _, files in os.walk(BUILD_DIR) for f in files)
    
    print(f"\n{'Ã¢ÂÂ' * 50}")
    print(f"  Forge static build complete")
    print(f"  {total_files} files, {total_size / 1024 / 1024:.1f} MB")
    print(f"  Ready for: Cloudflare Pages (publish dir: build/)")
    print(f"{'Ã¢ÂÂ' * 50}")

    # Ã¢ÂÂÃ¢ÂÂ Post-build count validation Ã¢ÂÂÃ¢ÂÂ
    print(f"\n  Validating data consistency...")
    src_db_path = os.path.join(SRC_DIR, 'forge_database.json')
    build_db_path = os.path.join(BUILD_DIR, 'static', 'forge_database.json')
    if os.path.exists(src_db_path) and os.path.exists(build_db_path):
        with open(src_db_path, 'r', encoding='utf-8') as f:
            src_db = json.load(f)
        with open(build_db_path, 'r', encoding='utf-8') as f:
            build_db = json.load(f)
        src_parts = sum(len(v) for v in src_db.get('components', {}).values())
        build_parts = sum(len(v) for v in build_db.get('components', {}).values())
        src_models = len(src_db.get('drone_models', []))
        build_models = len(build_db.get('drone_models', []))
        src_cats = len(src_db.get('components', {}))
        build_cats = len(build_db.get('components', {}))

        ok = True
        if src_parts != build_parts:
            print(f"  Ã¢ÂÂ  MISMATCH: components {src_parts} (source) vs {build_parts} (build)")
            ok = False
        if src_models != build_models:
            print(f"  Ã¢ÂÂ  MISMATCH: drone_models {src_models} (source) vs {build_models} (build)")
            ok = False
        if src_cats != build_cats:
            print(f"  Ã¢ÂÂ  MISMATCH: categories {src_cats} (source) vs {build_cats} (build)")
            ok = False
        if ok:
            print(f"  Ã¢ÂÂ Counts match: {src_parts} parts, {src_models} models, {src_cats} categories")
        else:
            raise RuntimeError('Built database counts do not match the input')


    # One canonical Forge home; legacy links keep working without a second directory.
    shutil.copy2(os.path.join(BUILD_DIR, 'index.html'), os.path.join(BUILD_DIR, 'forge', 'index.html'))
    from tools.build_navigation import write_directory
    write_directory(PAGES, Path(SRC_DIR), Path(BUILD_DIR))

    # ── Cloudflare Pages routing files ──────────────────────────
    for cf_file in ['_redirects', '_routes.json', '_headers']:
        src_cf = os.path.join(os.path.dirname(os.path.abspath(__file__)), cf_file)
        dst_cf = os.path.join(BUILD_DIR, cf_file)
        if os.path.exists(src_cf):
            shutil.copy2(src_cf, dst_cf)
            print(f"  ✓ Copied {cf_file} to build/")

    # ── PRIVATE gated dossiers (pulled from Ai-Project; served behind Access) ──
    try:
        if include_private:
            if not sync_private_dossiers():
                raise RuntimeError('Private export did not complete')
        else:
            print('  Private export omitted; enable explicitly with --include-private')
    except Exception as e:
        raise RuntimeError("Requested private export failed") from e


def main():
    global SRC_DIR, BUILD_DIR, DATA_CLONE_DIR
    parser = argparse.ArgumentParser(description='Build from explicit inputs without modifying source data')
    parser.add_argument('--offline', action='store_true', help='Use local public inputs; no network or private export')
    parser.add_argument('--data-ref', default=os.environ.get('AI_PROJECT_REF'), help='Exact 40-character upstream commit')
    parser.add_argument('--data-dir', help='Explicit directory for public PIE inputs')
    parser.add_argument('--output', default='build')
    parser.add_argument('--include-private', action='store_true')
    args = parser.parse_args()
    if args.offline and args.include_private: parser.error('--offline cannot export private upstream data')
    if args.data_dir and not args.offline: parser.error('--data-dir is an offline input; online builds use the pinned checkout only')
    if not args.offline and not re.fullmatch(r'[0-9a-fA-F]{40}', args.data_ref or ''):
        parser.error('Use --offline or supply an immutable --data-ref')
    repo = Path(__file__).resolve().parent
    destination = (repo / args.output).resolve()
    if destination != repo/'build' and not (destination.is_relative_to(repo) and destination.name.startswith('build-')):
        parser.error('Output must be build or a build-* directory within this checkout')
    data_dir = str(Path(args.data_dir).resolve()) if args.data_dir else None
    if data_dir and (not Path(data_dir).is_dir() or Path(data_dir).is_relative_to(destination)):
        parser.error('Data directory must exist outside the output directory')
    os.chdir(repo)
    BUILD_DIR = str(destination)
    with tempfile.TemporaryDirectory(prefix='patterns-build-') as scratch:
        SRC_DIR = str(Path(scratch)/'source')
        DATA_CLONE_DIR = str(Path(scratch)/'upstream')
        shutil.copytree(repo/'forge-source', SRC_DIR)
        # Explicit public metadata follows the chosen data input; never import
        # arbitrary files (especially private dossiers) from the data directory.
        if data_dir:
            sync_public_inputs(data_dir, SRC_DIR, args.data_ref)
        elif args.offline:
            sync_public_inputs(None, SRC_DIR)
        if args.include_private: os.environ['PATTERNS_PINNED_DATA_REF'] = args.data_ref
        build(offline=args.offline, data_ref=args.data_ref, data_dir=data_dir, include_private=args.include_private)
        # Research shares the exact public inputs already assembled by this build.
        subprocess.run(['node', str(repo/'tools/build_research_index.cjs'),
                        '--input', str(destination), '--output', str(destination/'research_index.json'),
                        '--revision', args.data_ref if not args.offline else 'offline'], check=True)
        if not args.offline:
            from tools.patterns_release import write_release
            write_release(destination, args.data_ref)
        inputs = public_artifact_hashes(SRC_DIR)
        artifacts = public_artifact_hashes(destination)
        publication_path = Path(SRC_DIR)/'publication_inputs.json'
        publication = json.loads(publication_path.read_text(encoding='utf-8')) if publication_path.is_file() else {}
        external_inputs = selected_public_hashes(publication) if data_dir else {}
        manifest = {'schema_version':1, 'upstream_ref':args.data_ref if not args.offline else None,
                    'upstream_ref_scope':'selected_input_rows_only', 'offline':args.offline,
                    'publication_consistency':publication.get('publication_consistency', 'local_snapshot'),
                    'inputs':inputs, 'external_inputs':external_inputs, 'artifacts':artifacts}
        (destination/'build-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
        validate_pages_asset_sizes(destination)
        if args.include_private:
            from tools.private_boundary import check_private_boundary
            check_private_boundary(destination, PUBLIC_MODEL_RELEASES)
            print('Gated file and private review checks passed for public output')

if __name__ == '__main__':
    main()
