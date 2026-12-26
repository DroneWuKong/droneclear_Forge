# Changelog

## 2026-12-26 — Community miner fail-closed publication

- Make the mining orchestrator return nonzero after aggregating miner exceptions,
  zero publishable results and normalizer failures; diagnostic/discovery records
  no longer count as successful datasets.
- Preserve last-known-good generated artifacts on empty, malformed or unusable
  input, and replace successful JSON output atomically. Valid zero-match
  enrichment runs remain successful non-destructive no-ops. Capped DIY-only
  refreshes retain unseen canonical parts and RotorBuilds aliases, while
  Rotor-only refreshes retain the independent ArduPilot co-occurrence slice
  without accumulating it again on later runs. Blue UAS cleared-only and
  framework-only snapshots retain the missing validated prior slice or fail
  closed when no non-empty prior slice exists.
- Route mining workflow normalization through the orchestrator, run only
  source-relevant normalizers, and gate writer jobs on focused fail-closed
  tests before generated data can be committed. Generated-data commits no
  longer use `[skip ci]` to bypass downstream verification. Dependent writer
  jobs start from current `master`, and boolean dry runs cannot backfill or push.
- Repair Pilot Institute's `source_url`/`url` normalizer contract and anchor its
  cache, raw snapshot and DFR master paths to the repository. Zero-article and
  zero-normalized runs now fail before replacing output; Blue UAS dispatch now
  executes a real guarded miner instead of completing as a no-op. Both mining
  workflows route Pilot runs through its tracked DFR publisher, including broad
  intelligence runs. The generic orchestrator no longer exposes a raw-only
  Pilot mode, preventing green runs with only gitignored output or duplicate
  Pilot fetches during broad runs.
- Repair the shared miner transport boundary: curl-cffi failures now use the
  correct exception hierarchy, exhausted targets do not abort later sources,
  robots policies are enforced per origin and across redirects, unknown robots
  policy fails closed, and credential-bearing query values cannot reach logs.
- Update RotorBuilds for its canonical pagination and current `plist-*` DOM,
  honor the observed 10-second crawl delay, and hard-bound health runs to one
  index request plus the requested number of build attempts. Update SAM.gov to
  use the documented `title` search and page-index pagination while redacting
  its required API key. Blue UAS and DIYFPV remain explicitly blocked rather
  than bypassing source policy; their existing empty artifacts are not promoted
  as successful fresh collections.

## 2026-10-08 — Recorder 1.3.1 terminal-sharing guidance

- Show a short terminal-sharing hint beside the window/monitor controls, with accessible descriptions for both buttons.
- Expand Help with restore → Window tab → monitor fallback steps, the browser/OS limitation and the scope of monitor capture.
- Include the guidance in the offline packages and setup instructions.

## 2026-10-08 — Recorder 1.3 task workspaces

- Remove the long setup column. Record, Evidence and Report open directly; saved sessions and help have separate destinations.
- Place Start/Stop/Mark above previews, open Evidence after stopping and keep detailed setup/report previews collapsed until needed.
- Fit previews to window space and preserve drafts and selected inputs across workspace navigation.
- Add explicit app-window and monitor picker preferences plus terminal troubleshooting. Windows/Chromium still control which windows can be captured.


## 2026-10-08 — Multi-input UAS recorder 1.2

- Record up to eight named screen/window and camera inputs, including one optional microphone; preserve independent files, replay/alignment and source interruptions.
- Collect PX4/ArduPilot parameter snapshots and bounded onboard logs using explicit MAVLink reads over USB or bidirectional local UDP. Cancel incomplete transfers; attach complete evidence before or after recording.
- Match Betaflight’s official firmware bug-form fields, preserve raw Support IDs and offer official community support routing. Keep PX4/Dronecode draft, copy and reviewed submission workflows.
- Use the available desktop/fullscreen width for setup beside capture, expanding preview columns, focused previews and full-width replay.
- Extend independent MAVLink fixtures, helper restrictions, native multi-input journeys and Windows/Linux release checks. Hardware and participant qualification remain separate.


## 2026-10-08 — Offline field recorder and live team view

- Bundle Windows/Linux x64 executables with the runtime and app assets for first-launch offline use in an installed Chromium browser.
- Connect local telemetry automatically; copy finished captures atomically to a field folder and reopen them independently of browser storage.
- Add a live view for Teams/Google Meet window sharing with video, telemetry observation age, recording state and marked moments. Capture continues through meeting loss.
- Build and verify on each target OS, preserve source/hash metadata and license notices, and publish versioned free downloads.
- Review novice, developer and live-team journeys; simplify Guided setup, preserve drafts on attachment, distinguish Jira editor text from ADF, and add direct record/review navigation.

## 2026-10-07 — Free local UAS Session Recorder

- Add guided/developer screen, camera, narration and receive-only MAVLink capture with local replay, event markers, manual timing alignment and recovery.
- Preserve native evidence in hashed session ZIPs; attach existing System Test Lab reports and retain external acceptance gates.
- Generate PX4, ArduPilot, Betaflight, ClickUp Markdown and Jira ADF reports; provide optional explicit Slack upload through a downloadable stdlib helper.
- Publish the research and session SOP; correct PID Tuning's native Blackbox upload claim and link the maintained Betaflight App viewer.
- Validate upstream wire fixtures, real browser encoding/storage, imports, interrupted recovery, offline reopening, responsive layout and mocked Slack retries.

## 2026-10-05 — Private source-learning judgments

- Add reviewer-only, append-only extraction and graph judgments to the existing evidence ledger.
- Export minimized hashes and bounded features; exclude research passages and reviewer identity.
- Retain explicit needs-context judgments without converting them to training labels or policy authority.

## 2026-10-05 — Forge matching feedback lane

- Capture explicit builder judgments against a hashed catalog and context snapshot.
- Store anonymous, idempotent signals and append-only independent reviews in the existing evidence ledger.
- Expose a bounded private export with truncation disclosure; preserve the existing compatibility and weight ranking.
- Connect the feedback contract to the Ai-Project candidate cycle and private UAS Portfolio Learning view.

## 2026-10-02 — Intel pipeline health surface

- Add `/intel-health/` as a dedicated public operations view over the wrapped `miner_health` and `miner_registry` contracts.
- Keep collector execution, evidence freshness, persistence receipts, and publication freshness separate; stale, future, failed, and unreported telemetry fails closed.
- Roll the same fail-closed summary into the PIE dashboard with four stage boundaries, API-to-static fallback, and a direct link to full diagnostics.
- Link the page from the Intel hub, Patterns hub, unified navigation, data-quality page, and API documentation.
- Validate source and built output with contract tests, live API readback, full static build, public-site audits, and desktop/mobile rendering.

## 2026-10-02 — Consistent lens fallback publication

- Select all lens fallbacks and their article corpus from one immutable generated-data commit.
- Retain an earlier fresh snapshot only when the full upstream validator passes; disclose the selected revision and rejected newer snapshots.
- Keep existing fallbacks when no acceptable snapshot exists. Test current, partial, missing and wholly invalid source snapshots.

## 2026-09-29 — Primary-source relationship review expansion

- Added per-claim primary observations, configuration roles, integration stages and content-bound source checks.
- Added a priority queue, correction history, stable record links and filtered downloads to the private evidence browser.
- Export only source-supported affirmative claims for Graphify queries; preserve the full review history separately.
- Show option scopes in component BOMs and avoid treating mixed options as an installed cost total.
- Validate both private output hashes and test review invalidation, role-aware conflicts and safe query exports.

## [Session] - 2026-09-29 — Private relationship evidence pilot

- Add a deterministic, private-only evidence projection for legacy supply links
  and optional Graphify candidates, with source passages, file hashes, separate
  review decisions, expired-review detection, and conflicting-claim comparison.
- Replace the full-network mobile view with searchable, focused neighborhoods
  and complete evidence cards; connect candidate records to their dossiers.
- Preserve supplier-level citation scope and existing assessment codes. No
  extraction automatically changes a supplier BOM or establishes ownership.
- Hash and audit the new gated output in the existing pinned release. Public
  API/KV allowlists and the private access gate are unchanged.


## [Session] - 2026-07-04 — Site-wide audit fixes + PIE feature wave

### Security
- **XSS pass over 17 intel/pattern pages (~210 sites)** — all scraped-pipeline
  JSON (actor names, flag titles, article text, entity labels…) now passes
  through per-page `esc()` helpers before `innerHTML`; data-sourced `href`s are
  scheme-guarded (http/https only). Injection-tested live on `/actors/`.
- **Analytics admin gate repaired** — `analytics-ingest` worker now answers
  `GET ?verify=1` (constant-time key check vs `ANALYTICS_ADMIN_KEY`) and
  `GET ?range=N` (daily KV aggregates); it previously 405'd every GET, so the
  dashboard login could never succeed. The `?key=` URL-param flow was removed
  (keys leaked into history/logs); CORS added to the 405 response.
- **Security headers** — HSTS, `X-Frame-Options: SAMEORIGIN`, and a
  Permissions-Policy (camera stays `self` for step-photo capture) in `_headers`.

### Fixed
- **Stale-deploy caching** — `build_static.py` now appends a content-hash `?v=`
  to every unversioned `static/*.js|css` reference; `forge-static-adapter.js`
  was being pinned for a year by the immutable cache rule.
- **Soft-404s** — generated `build/404.html`; unknown URLs previously served
  the homepage with HTTP 200 (Cloudflare Pages SPA fallback).
- **Sitemap/robots** — per-domain sitemaps (`sitemap.xml` forge,
  `sitemap-patterns.xml` patterns) using canonical URLs; `/private/` + gated
  paths excluded and Disallowed. Previously one forge-only sitemap (with 401
  private URLs) was served on both domains, conflicting with canonicals.
- **CSV exports mangled quotes** — all three exporters in `patterns.html`
  escaped `"` as `''`; now RFC-4180 `""`.

### Added (PIE feature wave)
- **`/pie-search/`** — global search over flags, predictions, actors, entities,
  intel articles (~7,800 records indexed client-side, filter chips).
- **`/brief-archive/`** — historical daily-brief browser (`?d=` deep links);
  full narrative for today, flag-snapshot + churn view for history days.
- **`/miner-health/`** — pipeline health & provenance board: 71 registry
  miners, schedule-aware staleness, community-source attribution.
- **Flags export** (`patterns.html`) — filtered CSV + JSON download buttons.
- **Calibration breakout** (`forecast-accountability.html`) — hit rate/Brier
  by domain and impact tier, low-sample guards, over/under-confidence hints.
- **Evidence trail** (`actors.html`) — per-actor article mentions (6k-article
  corpus, acronym-safe matching), per-TTP defensive-signal counts, Wingman link.
- **Substitute finder** (`adversary-bom.html`) — per-lever known alternatives
  with non-Western highlighting; "N of M levers have non-Western substitutes".
- New "Research Tools" group on patterns-home; Archive link on the daily brief.

### Ops / tracked
- `BUG-011` — `/api/prices` returns empty (nothing populates the `prices` KV
  key; pipeline gap in Ai-Project). `DEBT-014` — `www.` subdomains 522 on both
  domains; needs Cloudflare dashboard custom-domain or redirect rule (not repo).

## [Session] - 2026-06-11 — De-duplicate the Patterns brief (drop the stacked "At a glance" card)

### Changed
- **`build_static.py` + `patterns.html`** — the Patterns/Flags board was showing
  two brief cards back-to-back: the injected generic "At a glance" card
  (`dash-brief.js`) and the page's own native brief panel (`renderBriefPanel` →
  `#brief-inner`). Both rendered the same Critical/Warning/Total counts, so the
  page read as redundant. Stopped injecting `dash-brief.js` on `patterns.html`
  (it stays on `tracker`/`patterns-home`/`clock`, which have no native panel) and
  folded the one piece the card carried that the native panel lacked — the
  analyst-summary narrative — into `renderBriefPanel`. One brief now, not two.

## [Session] - 2026-06-11 — Move point-of-reliance disclaimer to page bottom

### Changed
- **`build_static.py` (`inject_disclaimer`)** — the global "point of reliance"
  disclaimer banner (general + "analytic signal — not an allegation" variant)
  now injects just before `</body>` instead of immediately after the unified
  nav. The big red box was crowding the actual data above the fold on Patterns/
  PIE surfaces; the framing now sits at the foot of the page. No change to which
  pages carry it (`_DISCLAIMER_PAGES`) or to the copy — placement only.

## [Session] - 2026-06-11 — Public data-API reference + estimative-language lexicon

### Added
- **`/api-docs/` (api-docs.html) + `docs/api.md`** — first public documentation
  of the `/api/data?type=` endpoint: response envelope, KV→static fallback
  semantics, daily freshness contract (14:30 UTC), all ~40 dataset types
  grouped (core PIE, predictions/accountability, lenses, intel/reference),
  RSS feeds, fair-use terms. The worker allowlist in `workers/forge-data.js`
  remains the source of truth — keep both docs in sync when adding a dataset.
- **`/lexicon/` (lexicon.html)** — published estimative-language reference
  (ICD 203-modeled): the four flag evidence tiers (PRIMARY SOURCE ≥90 /
  STRONG INFERENCE 80–89 / ANALYTICAL 60–79 / SIGNAL <60), the seven-band
  likelihood scale for predictions, judgment-confidence levels, source-type
  taxonomy, and the likelihood-vs-confidence rule. Both pages canonical on
  uas-patterns.com; registered in PAGES/SEO/slugs/sitemap.

### Changed
- **patterns.html** — flag-detail evidence-tier block now links to
  `/lexicon/`; flags transparency footer buckets aligned to the published
  four tiers (was 3 buckets with <0.8 lumped together) and footer links the
  lexicon. (Companion change: Ai-Project `brief_generator.py` now enforces
  the same lexicon in the daily brief prompt.)

## [Session] - 2026-06-10 — Forge Hub stat fixes (display + caching)

### Fixed
- **forge-home.html (#91)** — Platform Browser module pill was hardcoded to the
  stale `272`; corrected to `335` to match the hero stat row and the canonical
  `forge-data` count (`platforms.json` / `manifest.json` = 335). The prior
  build (#84) refreshed the hero (3,500→4,210 parts, 272→335 platforms,
  34→43 categories) and the Parts Database card but missed this pill.
- **build_static.py (#92)** — cache-bust `forge_database.json`. `_headers`
  serves `/static/*` as `immutable, max-age=1yr` assuming a `?v=` buster, but
  the DB was fetched as a bare `/static/forge_database.json` — so refreshed
  parts/platform/category counts were pinned to a stale immutable-cached copy
  (the hub flashed the correct hardcoded numbers, then snapped to stale
  3,500/272/34). Now appends a content-hash buster `?v=<sha1[:10]>` to every
  `forge_database.json` reference at build time — in HTML via `fix_paths`
  (all pages/depths, after the relative-fetch rewrites, so it also catches the
  absolute `/static/` literals in forge-home/index/mission-control/…) and in
  the copied `.js` files (components.js, forge-static-adapter.js). A data
  refresh now yields a new URL (cache miss → fresh) including for
  already-cached clients; unchanged data keeps hitting cache.
  `forge_database.schema.json` is untouched; the pass is idempotent.

## [Session] - 2026-06-08 — Visible point-of-reliance disclaimers

### Added
- **build_static.py** — `inject_disclaimer()` injects a visible, non-dismissible
  disclaimer banner at the top of the content on every risk-bearing surface
  (compliance, procurement/regulatory, Patterns/PIE, threat/sanctions/gray-zone
  intel, and the UAS Ecosystem Clock). Two variants:
  - **General** (compliance/audit/regs/waiver/grants/verify/spec-sheets): "AI-assisted
    public-source analysis. Not legal, procurement, export-control, airworthiness, or
    operational advice. Compliance labels and risk scores are informational and may be
    incomplete or stale. Verify against official sources, vendor attestations, and
    qualified counsel before relying on them."
  - **Patterns/threat** (patterns/pie-trends/brief/ttps/evasion/actors/adversary-bom/
    mirroring/entity-graph/tracker/dossier/intel*/clock): the general line plus "Risk
    labels are analytic signals, not allegations of unlawful conduct. They reflect
    public-source indicators, confidence levels, and available data at the time generated."
  - Self-contained styles (no per-page CSS-var dependence); reaches `uas-patterns.com`
    via the shared Forge build. `market-lens` / `forecast-accountability` are skipped
    (they already carry a prominent above-the-fold `.caveat-strong`).

## [Session] - 2026-04-13 — Full audit + enrichment + routing fixes

### Fixed
- **netlify.toml** — 9 missing redirects added: `/compliance-matrix`, `/dossier`, `/guides-hub`, `/intel-commercial`, `/intel-dfr`, `/intel/feed`, `/payload-compare`, `/spec-sheets`, `/stack-builder`
- **build_static.py** — OG image URLs updated from `forgeprole.netlify.app` → `uas-forge.com`
- **patterns.html** — `PIE →` and `Full analysis →` brief links now switch tabs in-page instead of navigating to dead hrefs
- **README.md** — updated live URLs (forgeprole → uas-forge.com), component count (3,200 → 3,885+), category count (16 → 38), platform count (150 → 271)

### Changed
- **pie_flags.json** — synced 237 flags; all flags now have `prediction` field (58 gray zone flags were missing it)
- **pie_brief.json** — synced from pipeline run 2026-04-13


## [Session] - 2026-04-12 — mine_pilotinstitute.py + GH Actions wiring

### Added
- **`tools/mining/miners/mine_pilotinstitute.py`** — Pilot Institute DFR article miner. Discovers articles via WordPress sitemap XML, filters by 14 URL path signals and 36 DFR keyword matches, extracts OG/meta tags (title, description, pub date, categories). Includes `normalize_to_dfr_master()` and `merge_into_dfr_master()` normalizers that write directly into `data/dfr/dfr_master.json`. CLI supports `--max`, `--dry`, `--no-merge`. Deduplicates by URL.
- **`forge_miners.yml`** — new `pilotinstitute-miner` job. Runs on daily schedule and `workflow_dispatch` (miner=all or miner=pilotinstitute). Commits updated `dfr_master.json` + raw output via `SYNC_PAT`. Added `pilotinstitute` to dispatch miner choices.

## [Session] - 2026-04-12 — Support Hub page + build_static registration

### Added
- **`support.html`** — new Support Hub at `/support/`. 22 tool entries across 4 groups: RF Tools (terrain analysis, mesh planner, range estimator, Fresnel, harmonics, dipole, channel planner, VTX config), Tuning & Diagnostics (PID tuning, troubleshooter, build audit, stack builder, Wingman AI, FC target matcher), Learning (FPV Academy, implementation guides, getting started, contribute), Intel & Compliance (compliance dashboard, report, spec sheets, manufacturer dossier). Live search filter. Matches `tools-home.html` CSS/layout.
- **`build_static.py`** — full registration: output map, PAGE_SLUGS, nav label, drawer nav link (`Support Hub`), SEO_META, CANONICAL_OVERRIDES, fix_nav_links href rewrite.

## [Session] - 2026-04-12 — Alternatives Audit, Unusual Machines Tree, Brave FPV Entry

### Added
- **`forge_manufacturer_status.json`**: Brave FPV added as standalone entry — Brave F7/F7+ FC (first FPV FC on DIU Blue UAS Framework Aug 2024), US-made Orlando FL, NDAA compliant, parent=unusual-machines.
- **Unusual Machines subsidiary tree** fully documented: Fat Shark (goggles, acq. Feb 2024), Rotor Riot (e-commerce, acq. Feb 2024), Brave FPV (FCs/ESCs), Rotor Lab (motors, acq. July 2025 from Australia, now producing in Orlando). FY2025 revenue $11.2M, $103M cash. Leadership added.

### Fixed
- **`forge_alternatives.json` audit** — 14 corrections:
  - Walksnail Avatar HD + Moonlight: `active` → `restricted`, `fcc_covered=True` (Shenzhen manufacturer, Dec 2025 FCC Covered List)
  - DJI O3/O4: `blue_uas_exemption_expires=2027-01-01` added
  - TBS Crossfire/Tracer: `ndaa_compliant=False`, `fcc_covered=True` (Chinese manufacture)
  - ELRS 2.4GHz/915MHz: `ndaa_compliant=vendor_dependent` (depends on assembly SKU)
  - Ghost RC/IRONGhost: `ndaa_compliant=True` confirmed (Croatian/EU, Blue UAS)
  - Doodle Labs, Silvus, Microhard, Rajant: `ndaa_compliant=True` confirmed
  - RPi CM4: `status=active`, supply note updated with FCC diversion risk (40K+ units in Shahed drones)
  - Jetson Orin NX/Nano: PIE allocation warning added (82% probability defense allocation-only by Q3 2026)

## [Session] - 2026-04-12 — Manufacturer Audit, DM- Type Fixes, Vehicle Classification

### Fixed
- **`forge_manufacturer_status.json` — 4 manufacturer records corrected:**
  - **Brain FPV**: status `defunct` → `active`. RADIX 2 H7 is in active production from Oregon, USA (NDAA compliant). Previous "defunct" was based on RADIX LI EOL, not company shutdown.
  - **Yuneec**: status `active_restricted` → `restricted`. FCC Covered List updated Dec 22 2025 covers all foreign-produced UAS; Yuneec has no Blue UAS exemption. Added `fcc_covered_list_dec2025` and `no_new_fcc_auth` risk flags.
  - **FrSky**: added `fcc_covered_list_components_risk` and `china_origin` flags. FCC Covered List Dec 2025 extends to UAS critical components from foreign countries.
  - **Draganfly**: clarified active/publicly-traded status; changed flag from `verify_status` to `verify_component_sourcing`.
- **DM- vehicle_type misclassifications fixed (3 entries):**
  - DM-0064 `UkrSpecSystems Shark/PD-2/Leleka`: `multirotor` → `fixed_wing` (all are fixed-wing or VTOL fixed-wing)
  - DM-0066 `WB Group FlyEye`: `multirotor` → `fixed_wing` (catapult-launched fixed-wing)
  - DM-0078 `Leonardo AWHERO`: `multirotor` → `rotary_wing` (helicopter-type UAS)
- **DM- spec audit**: no copy-paste fabrication found across 36 quad/multirotor entries; range outliers were correctly fixed-wing platforms misclassified.

## [Session] - 2026-04-12 — DFR Compliance KB Entries + RotorBuilds DOM Inspector

### Added
- **5 new DFR compliance KB entries** (`forge_troubleshooting.json` TS-DFR-006 through TS-DFR-010): grants/DHS AEL funding, NDAA/ASDA vendor selection + grounding exposure, FCC Conditional Approval clarification, hardware/dock/LTE selection, and state/local privacy law. Sourced from `dfr_master.json` records. Compliance category now 10 entries total.
- **`tools/mining/inspect_rotorbuilds_dom.py`** — local DOM inspection script. Fetches `/explore`, `/builds`, and a sample build page; prints selector matches, class names, table structures, JSON-LD, and inline JS state. Run locally (network blocked in CI) to fill in `rotorbuilds.py` `parse()` selectors.

## [Session] - 2026-04-12 — Analytics Dedup, SyntaxWarning Fix, Stale Count Fix

### Fixed
- **Duplicate inline analytics block removed from 51 HTML files** — every page had a redundant `<script>` block firing two `scroll` listeners, two `page_view` events, and double-counting all engagement metrics. Removed; unified `_ANALYTICS_SNIPPET` injected by `build_static.py` is now sole analytics handler.
- **`build_static.py` SyntaxWarning** — `_UNIFIED_NAV` defined as a regular `"""` string containing `\/` in a JS regex. Python 3.12 raises `SyntaxWarning`; future versions will error. Converted to `r"""` raw string.
- **`patterns.html` hardcoded stale platform count** — `<span id="plat-count-blueuas">` was seeded with `237`, showing stale count on first render before live fetch resolved. Replaced with `—` so initial paint never shows wrong data.

## [Session] - 2026-04-12 — Admin Rebuild, Components Tab, DB Dedup, UI Fixes

### Added
- **Admin page** (`/admin/`) fully rebuilt — connects to `forge-access` endpoint (was broken on old `issue-demo` endpoint). Three tabs: Issue Code, Mint Token, All Codes. Full token management with search/filter/revoke, tier badges, copy code/link.
- **Weekly Parts DB Audit workflow** (`Ai-Project/.github/workflows/weekly-db-audit.yml`) — runs every Sunday 6AM CST, auto-dedupes `forge_database.json`, commits if changed, posts GitHub step summary. `scripts/audit_parts_db.py` standalone version also added.
- **Patterns Components tab** — expanding accordion cards, 5 per category, sorted by prevalence (user count desc). Tap to expand inline: note, price/avg, platform tags. No modal popup.
- **Orqa products** added to components database: FPV.One Micro (FPV Camera), QuadCore H7 + WingCore H7 (MCU/FC), IRONghost (RC Link), DTK APB (SBC/SoM).
- **NDAA-compliant entry** in every component category — Microchip PolarFire (FPGA/SoC), WD iNAND IX (Memory), Kontron COMe (SBC), Silvus StreamCaster 4200 (VTX).

### Changed
- **Components data**: All 15 main categories expanded to exactly 5 entries, sorted by platform prevalence. Waveform category removed.
- **Login button** moved into nav right-side flex wrapper (left of hamburger) on all 3 PIE pages.
- **Parts count** now dynamic everywhere — `<span data-parts-count>` + JS loads `miner_health.json`. No hardcoded numbers in browse, clock, dossier, mission-control, patterns.

### Fixed
- **DB dedup audit**: `forge_database.json` cleaned from 3,629 → 3,495 (134 removed). Fixed: 54 duplicate PIDs, 61 stack/combo cross-listings, 18 AIO FC boards in multiple categories, 7 colliding sequential PIDs (FC-1297/8/9, MESH-1013/14).
- **Analytics page** horizontal scroll on mobile — tab bar was wider than viewport causing whole page to shift left.
- **Analytics parts count** — removed stale `miner_health.json` override (was showing 4,048). Now counts directly from `forge_database.json` (3,495).
- `miner_health.json` corrected to 3,495 to match cleaned database.
- **Component expand** — removed modal popup on tap; full detail now inline only.
- Chevron indicator subtler (`›`, 50% opacity, rotates on expand).
- Login button less prominent when authenticated (no background fill).

## [Session] - 2026-04-10 — Patterns Auth + Analytics Fixes

### Fixed — patterns.html
- `ReferenceError: r is not defined` in flags fetch chain — brief tab was stuck at "Loading brief..."
- JWT decode broken — double `atob()` in `getUserTier()` was throwing on every valid token, silently returning `'commercial'` tier regardless of actual token. Agency users were seeing free-tier data
- `'pro'`/`'full'` tier aliases now map to `'agency'` instead of being downgraded
- `pie_predictions` and `pie_weekly` were hardcoded to `/static/` free-tier slices — now routed through `forge-data` function for authed users

### Fixed — forge-data.mjs
- `loadDataset()` was falling through to `/static/` (20 flags) when Netlify Blobs was empty
- Added `DATASET_FILES` map + fallback to full committed build files (221 flags, full predictions etc.)
- Agency/commercial tier users now served full datasets

### Fixed — analytics
- `analytics-ingest` was returning 500 on Blobs 401 (missing `NETLIFY_API_TOKEN`) — changed outer catch to 200 with `stored:false`, analytics no longer crashes page load
- `analytics.mjs` admin gate now server-side only — key accepted via `x-admin-key` header only, never URL param
- Added `?verify=1` endpoint for dashboard login gate (key never touches client JS)
- Dashboard client gate was trivially bypassable (empty string unlocked it) — replaced with server-side verify flow
- `/analytics/` removed from sitemap, `X-Robots-Tag: noindex` header added, redirect removed from netlify.toml
- `ANALYTICS_ADMIN_KEY` set in Netlify env (rotated — do not commit values here)

### Fixed — GitHub Actions / Blobs pipeline
- `sync-forge-data.yml` now uploads full intel datasets to `forge-datasets` Blobs store on every run
- Covers: pie_flags, pie_predictions, pie_brief, pie_trends, pie_weekly, pie_brief_history, predictions_best, predictions_archive, intel_articles/companies/platforms/programs, entity_graph, solicitations

### Fixed — PAT hygiene
- Deleted 9 stale/orphaned classic PATs (dfr, FORGE_PAT, Update, Sync pat handbook patterns, asdf, Newsync, Image_Mine, Parts_Miner, Git actions)
- `FORGE_PAT` Actions secret restored with new token after accidental deletion
- Session PAT stored in browser localStorage — Claude reads it at session start, no manual paste needed
- Session PAT rotated (do not commit token values here)

## [Session] - 2026-04-07 — Platform Mining + Patterns Overhaul + DB Enrichment

### Added — Platform Mining (drone_models now 254)
- **KrattWorks** (4 platforms): DART Fixed Wing, DART-R Flying Wing (100km range, X/S-band radar reflectors), PARM Aerial Target Quad, Ghost Dragon ISR (corrected — prior entry had fabricated specs)
- **EchoMAV** (2 platforms + 3 components): MONARK UAS (42min, 1kg payload, modular radio, NDAA), MK1 VTOL hybrid (100mi BVLOS, 80x EO, MAVNet); EchoPilot AI FC (FC-2051), EchoTherm 320 thermal (TCAM-0044), Jetson Orin NX TAA (AI-0014)
- **ARK Electronics** full site mine (9 parts): ARKV6X, ARKV6X Extended Range (4000dps IIM-42653), ARK FPV FC (Betaflight+PX4+ArduPilot), ARK Pi6X (RPi CM4/CM5 integrated); ARK 4IN1 ESC + CONS variant; ARK GPS (M9N), ARK RTK GPS (F9P L1/L2); ARK Flow (optical flow + 30m ToF LiDAR) — all Blue UAS listed, USA made

### Added — Patterns/PIE
- **All brief cards now clickable**: Lead story, gray zone entities, supply chain, watch list, intel feed — all expand to full detail modal with buyer exposure, action, sources
- **Easter egg system**: 12 trigger conditions, toast notifications (Critical ×5, GS-13 unlock at 50 taps, analyst cert at 20, etc.)
- **Legend modal**: `? Legend` button in brief header — signal type guide, section descriptions, interaction guide, PIE model methodology note
- **`wireAllCards()`**: consolidates all card wiring, replaces per-renderer `wirePredCards()` calls
- **`buildPredModalBody()`**: shared prediction modal builder used by all renderers
- **URL param filter on /platforms/**: `?filter=survey` → mapping chip, `?filter=inspection` → keyword match, all category keys supported; chip clicks write URL via `history.replaceState`
- **Intel feed cards**: `data-intel-idx` attrs, click-to-expand with full summary + source link
- **Signal stat bars**: tap jumps to Flags tab
- **Hedge boxes**: now render inline on pred cards (not just in modal)

### Fixed — Patterns/PIE
- Brief stuck at "Loading brief..." — orphaned `}}` from intel_feed loop refactor broke `renderBriefPanel`
- Two missing function declarations eaten by `str_replace` edits: `openDetailModal` and `async function loadBriefPanel`
- Sources rendered as `[object Object]` — lead story and supply chain modals were calling `.join()` on `{name, url, type}` objects; now maps to linked `name ↗`
- Duplicate `loadBriefPanel` call in `renderAll` removed
- Self-promotional hedge in `pie_brief.json` and `pie_weekly.json`: "like DroneClear Document Builder" → neutral factual hedge
- Subscribe button removed from Patterns topbar

### Data Quality
- KrattWorks Ghost Dragon DM-0032: prior entry had fabricated specs (25kg MTOW, 100km range, 130km/h — all wrong). Corrected with real website data: 40min, 20km, dual-band GNSS, 640x512 LWIR, IPX5, deployed Ukraine/Georgia/Moldova/Estonia


### Added
- **DFR Regulatory Intelligence Brief** (docx) — deep research document covering FAA COW/COA framework, TBVLOS→COW transition, Part 108 NPRM timeline, landmark case studies (Chula Vista, Fort Wayne, Campbell PD, Paladin), equipment requirements by waiver type, and 8 copy-ready waiver templates. Includes 5 Forge troubleshooting KB entries for compliance category.
- **`mine_pilotinstitute.py`** — new DFR regulatory miner targeting 8 Pilot Institute BVLOS/public safety pages + 50-state spider flagging DFR-relevant statutes. Extracts CFR citations and regulatory facts as structured fields. Weekly cadence.
- **Grant eligibility matrix v2** — real FY2025/2026 amounts + application deadlines for all 5 existing programs. 3 new programs: C-UAS Grant ($500M total, FIFA host states), Byrne-JAG ($311M), AFG/SAFER ($580M combined for fire dept DFR).
- **DFR platform DB expanded** — 8 → 14 platforms: Paladin Knighthawk, American Robotics Optimus + Kestrel, Percepto Sparrow (NDAA flag), Flock Aerodome, DJI Dock 2 (federally ineligible, documented).
- **Commercial tier** — new $29/mo tier for operators, integrators, dealers with 8 document builder templates: Drone Services Agreement, Media Licensing Agreement, Property Access Permission, Part 107 Operations Manual, Certificate of Insurance Summary, Subcontractor Agreement, Incident/Accident Report (§107.9), Client NDA. Full AI-generated prompts with 10–15 required sections each.
- **Document Builder surfaced** — `/waiver/` linked from pro.html dashboard (DFR/Agency users), intel-dfr.html topbar, and waiver page nav fixed (broken `/intel/feed/?tab=dfr` → `/intel-dfr/`).
- **DFR Intel dashboard tile** on pro.html — hidden by default, visible for DFR/full scope tokens.
- **Full Access token tier** — admin console issues `tier: full` with all scopes: dfr, vault, wingman, pie, compliance, intel, command.

### Changed
- **Tier rename: Pro → Commercial / Agency → Defense → Agency** — complete sweep across 6 files. Tier structure: Commercial ($29) · DFR ($49) · Agency ($299) · Full (demo).
- **Admin console** — DRONECLEAR branding, tier selector on standard issue form (Commercial/DFR/Agency/Full), DFR Intel sidebar section with dashboard link + Issue DFR Token + Issue Full Access nav items.
- **`issue-demo.mjs`** — tier now encodes scope array in JWT payload. Defense/Agency auto-resolves to all scopes. DFR → [dfr, wingman, pie, compliance, intel]. Commercial → [wingman, pie, compliance].
- **`subscription-check.mjs`** — STRIPE_PRO_PRICE_ID now maps to `dfr`, STRIPE_DFR_PRICE_ID maps to `commercial`.
- **Platform chips in waiver.html** — updated to match 14-platform DB (added Skydio R10, Flock Aerodome, Paladin Knighthawk, American Robotics Optimus).
- **`canUse()` in waiver.html** — commercial docs accessible commercial/dfr/agency/full; dfr docs require dfr/agency/full; agency docs require agency/full.


## [Unreleased] - 2026-04-06 — DFR Phase 2

### Added
- **DFR vertical — Phase 2**: Full drone-as-first-responder intelligence platform
- **Data pipeline**: 9 miners (DRONERESPONDERS, Police1, DroneDJ, Commercial UAV, FAA BEYOND, DHS AEL, Grants.gov, Municipal RFP, NASAO White Paper), normalize.py, dfr_master.json canonical DB
- **Platform DB**: dfr_platforms_v1.json — 8 platforms + 5 docks with NDAA/Blue UAS/AEL/CAD fields
- **Grant intelligence**: COPS, HSGP/SHSP/UASI, Ohio DFR Pilot full program structures
- **NASAO White Paper indexed**: 467 airframes grounded, Wisconsin 100% — market brief + dealer correlation
- **Dealer ecosystem analysis**: Seiler, Frontier, Duncan-Parnell, UVT, Advexure, DSLRPros, DroneNerds, Airworx, SkyFireAI + balanced responsibility chain
- **Source registry**: 62 US + global intel sources with miner status
- **Forge UI**: DFRDashboard.jsx, DFRIntelFeed.jsx, dfrData.js — live-wired to data files with adapter layer + fallbacks
- **GitHub Actions**: dfr_miners.yml — all 9 miners scheduled for automated pipeline


## [Claude Proxy + Intel RAG] - 2026-04-06

### Added
- **Claude server proxy** (netlify/functions/claude-proxy.mjs) — password-protected
  Netlify function; ANTHROPIC_API_KEY stays in env vars, never in browser.
  Enter WINGMAN_PROXY_SECRET in Settings to get server-side Claude on any device.
- **Intel DB in Wingman RAG** — loads intel_articles.json (300 most recent),
  intel_companies.json, intel_programs.json into ragIndex on startup. Ask Wingman
  about procurement news, companies, or DoD programs and it answers from the feed.
- Intel stat card on Wingman welcome screen
- RECENT INTEL ARTICLES, TRACKED COMPANIES, TRACKED PROGRAMS context sections

### Changed
- Wingman Claude flow: uses server proxy if proxy secret set + no BYOK key;
  falls back to direct browser→Anthropic if BYOK key present
- model string updated to claude-sonnet-4-5 throughout


## [Session — Analytics Overhaul + Gap Analyzer + Groq] - 2026-04-06

### Added
- **Gap Analyzer** — slide-in panel in Wingman AI; auto-detects entity pairs from conversation, compares spec/compliance/supply chain gaps via AI, color-coded gap cards with severity, "open chat" CTA
- **Trends tab** on analytics.html — 30/60/90-day PIE projections, R² confidence, sparklines, anomaly detection; reads from pie_trends.json (no password gate)
- **Usage tab** on analytics.html — page views, sessions, Wingman query categories, top gap entity pairs, surface breakdown, daily activity spark (behind admin gate)
- **Admin gate** on User Signals + Usage tabs — password prompt (key rotated — set in Netlify env), session-persisted, auto-unlocks via ?key= param
- **Groq/Llama proxy** (netlify/functions/groq-proxy.mjs) — rate-limited server-side proxy for Groq API; mirrors gemini-proxy pattern
- **Groq provider in Wingman** — three-button provider selector: Gemini (free) · Groq/Llama (free) · Claude (private BYOK); model chip rotates between public providers; Groq BYOK optional
- Page-level event tracking injected into patterns.html, intel.html, platforms.html, patterns-home.html
- Gap analysis run events tracked (entity pairs, gap count, critical count, provider)
- pie_trends.json + pie_predictions.json + llm_predictions.json reported in build

### Changed
- analytics.mjs batch event handler — was silently dropping all page_view/click/scroll events; now handles type:batch + type:gap_analysis
- analytics.html GET response includes summary block (pageViews, searches, compares, gapRuns, bySurface)
- Wingman model chip cycles gemini-2.5-flash ↔ llama-3.3-70b for public users (Claude excluded from cycle)
- analytics.html DASH_FN added — fetches from analytics-dashboard function for richer usage data

### Fixed
- bluefairy.netlify.app analytics dashboard was fetching from forgeprole.netlify.app (wrong alias) — all 5 URLs updated to uas-forge.com


## [Military Firmware + DB Expansion] - 2026-04-05

### Added
- **military_firmware** category (8 entries) — MILELRS v2.30 (ELRS 3.3.2 fork, multiband encrypted), MILBETA v1.23 (Betaflight fork, EW OSD), BarvinokLRS (independent Ukrainian control link), Barvinok-5 Video (encrypted FHSS digital video, prototype), "1001" DJI mod (Russian, 200K drones, disrupted), CIAJeepDoors (DJI Remote ID disable), mLRS (LoRa RC+MAVLink 7-87 km), DroneBridge ESP32 (AES-256 telemetry bridge)
- `docs/Military_Firmware_Forks.docx` — comprehensive reference document covering all 9 military firmware systems with Forge DB entry specs, handbook integration plan, and sources

### Changed
- Total components: 3575 → 3583 (8 new military firmware entries)
- Total categories: 31 → 32

## [5 New Component Categories] - 2026-04-04

### Added
- **c2_datalinks** (13 entries) — uAvionix microLink/muLTElink, Silvus SC4200EP/SL5200, CubePilot Herelink, Ultra ADSI gateway, DTC BluSDR/SOL8SDR, L3Harris AMORPHOUS swarm C2, XTEND XOS, Shield AI Hivemind, PDW Blackwave, Kutta KGS
- **ew_systems** (14 entries) — DroneShield DroneGun Tactical/Mk4/DroneSentry/RfPatrol, Flex Force Dronebuster, D-Fend EnforceAir2, NT Service EDM4S SkyWiper, infiniDome GPSdome, Aselsan KORAL, Raytheon NGJ-MB, Krasukha-4, Murmansk-BN, Pole-21, GIDS Spider-AD
- **navigation_pnt** (12 entries) — SBG Pulse-40, Inertial Labs VINS/M-AJ-QUATRO, Advanced Nav Boreas D90/Certus Evo, Honeywell HGuide o480, Infleqtion Tiqker/quantum IMU, Q-CTRL Ironstone Opal, ModalAI VIO, Teledyne DVL+INS, Anello photonic INS
- **ai_accelerators** (13 entries) — Hailo-8/10H, Ambarella CV5/CV7, Google Coral, Kneron KL720, DeepX DX-M1, NVIDIA Jetson Orin Nano, Qualcomm RB5, Intel Movidius, Kinara Ara-2, Axelera Metis (214 TOPS), Syntiant NDP250
- **ground_control_stations** (13 entries) — Inspired Flight GS-ONE, QGroundControl, Mission Planner, MAVProxy, MotioNew M10, UgCS, Winmate rugged, GA-ASI Advanced Cockpit, ARK Just a Jetson, UAV Nav VECTOR, Veronte, Auterion Mission Control, VOTIX DroneOS
- 5 new categories added to `build_static.py` COMPONENT_CATEGORIES for data sync persistence

### Changed
- Total components: 3510 → 3575 (65 new entries across 5 categories)
- Total categories: 26 → 31

## [Data Quality Gate] - 2026-04-02

### Added
- `miners/validate_entry.py` — quality gate that validates part names, manufacturers, categories, and PIDs before any mined data enters the DB
- Validation wired into all 3 commercial miners (`mine_getfpv.py`, `mine_rdq.py`, `mine_manufacturer.py`) — garbage entries are logged and rejected before merge

### Fixed
- Removed 9 garbage entries from `forge_database.json` (empty names, generic "VTX"/"VTX SMA" entries from vtx.in.ua scraper)
- Removed 34 exact duplicate entries across frames, VTX, receivers, and motors
- Fixed 261 missing manufacturer fields by extracting brand names from product names (Gemfan, HQProp, Lumenier, RunCam, DALProp, iFlight, etc.)
- Total parts: 3553 → 3510 (cleaner, no junk in front of users)

## [Firmware Miner + Bulk Data Enrichment] - 2026-04-02

### Added
- Firmware config miner (`miners/firmware/mine_firmware_configs.py`) — mines 1,717 target definitions from Betaflight (1,027), iNav (214), ArduPilot (419), PX4 (57) source repos
- Wingman RAG now indexes firmware target configs with dedicated context formatting
- FW Targets stat card on Wingman dashboard
- Platform image scraper (`miners/enrichment/fetch_platform_images.py`) for OG image extraction
- 23 verified Wikimedia Commons platform images (DJI, Baykar, Skydio, Parrot, Shield AI, etc.)
- Appendix B: UART Maps for 416 common FCs (handbook)

### Changed
- Receiver `frequency_ghz`: 30% → 100% (277 filled via protocol pattern matching)
- ESC `continuous_current_a`: 0% → 89% (148 filled from name)
- Motor `kv`: 0% → 93% (282 filled from name)
- Motor `stator_diameter_mm`: 95% → 99% (14 filled)
- GPS `constellations` + `gnss_chipset`: 0% → 71% (53 filled)
- Propeller `diameter_inches` / `pitch_inches`: 0% → 82% (399 filled)
- FC `is_aio`: 38% → 100% (197 classified)
- Receiver `size_class`: 32% → 56% (94 classified)
- FC `mcu_family`: 9 cross-referenced from firmware miner
- ESC `cell_count`: 6 filled from voltage range
- `build_static.py`: added fetch rewrite for `forge_firmware_configs.json`

## [Wingman UI — Forge Layout Redesign] - 2026-03-25

### Added
- Wingman AI chat tool (wingman.html) — AI-powered drone troubleshooting with GitHub repo fetch + live web search + multi-image visual triage
- Wingman AI deployed as standalone HTML at /wingman/ route
- POC mode toggle in Wingman AI (partner theme, partner product persona)

### Changed
- layout.css: compact Wingman-style topbar across all pages (10px padding vs 30px, no backdrop-filter)
- layout.css: page titles now prefixed with // in monospace cyan
- layout.css: nav active state uses cyan fill instead of gradient border
- layout.css: content-body padding tightened (28px vs 40px)
- mission-control.html (The Bench): welcome card replaced with centered floating bubble layout
- The Bench: 4-column stat grid (Categories / Platforms / Components / Build Guides)
- The Bench: // Quick Launch pill links including Wingman AI entry point


## [Intel Lobby Feeds] - 2026-03-23

### Added
- `/intel-defense/` â Defense feed with lobby mode (red accent)
- `/intel-financial/` â Financial/contract feed with lobby mode (amber accent)
- `/intel-commercial/` â Commercial/COTS feed with lobby mode (teal accent)
- All three pages: source filter, full-text search, `?lobby=1` kiosk URL
- Intel Feed card on mission-control with DEF/FIN/COM quick-launch buttons

### Fixed
- `build_static.py`: now fetches intel JSON from `dronewukong.github.io/forge-data/intel/`
  via urllib â no auth, no Ai-Project clone required
- Removed `data/intel-db` from sparse checkout (data now flows via forge-data pipeline)

### Data Flow
`Ai-Project/data/intel-db/` â `sync-forge-data.yml` â `forge-data/intel/` â build fetches â `/static/intel_*.json`

# DroneClear Changelog

> Session-by-session development log. Newest sessions at the top.
> Each entry is written at session close using `/close-session`.

---

## Session 2026-03-22 (cont.) â MafiaLRS Target Database Import

**Agent**: Claude
**Branch**: `master`

### Summary
Full parse of BUSHA/targets@mafia-targets repo (Ukrainian MafiaLRS ELRS fork).
377 device targets extracted (254 RX, 123 TX) across 65 manufacturer groups.
376 net-new entries merged into Forge DB. Total components now 3,533.

### Added
- 254 new RX entries from MafiaLRS target database
- 122 new TX entries added to control_link_tx category
- All entries include: platform, firmware type, lua_name, layout_file, upload_methods, min_fw_version
- Source attributed: BUSHA/targets@mafia-targets (vtx.in.ua ecosystem)

### Data Highlights
- 73 Ukrainian-origin devices (50 RX + 23 TX): AERONETIX, BAYCKRC, AYZ, Cyclone, FPV Mafia, Flytex, DiFly, STELLAR/Stingbee, Edifier, BelinRC, MaxLink
- 60 non-standard/combat frequency devices (433/490/500/520/560/735 MHz) tagged ew_resistant
- 80 LR1121 wideband devices (150 MHzâ2.1 GHz) tagged lr1121, wideband_150_2100mhz
- Tags applied per entry: elrs, mafiÐ°Ð»rs_compatible, ukraine, combat_proven, non_standard_freq, lr1121, dual_band as appropriate

### Changed
- receivers: 140 â 394
- control_link_tx: 15 â 137

---

## Session 2026-03-23 â Intel Hub, Miners, Currency Picker, 7-Company Deep Mine

**Agent**: Claude
**Branch**: `master`
**Commits**: 20+

### Summary
Built Industry Intel hub (/intel/) with Commercial/Defense/Finance tabs, created 4 miner scripts for automated data extraction, added global currency picker (11 currencies), deep-mined 7 defense companies (Shield AI, Fortem, Red Cat, Tekever, XTEND, Firestorm, Doodle Labs), mined Obsidian Sensors from spec sheet, fixed mobile drawer, enriched GCS/thermal/contracts/funding data, completed parts pricing to 99.7%, and wrote comprehensive extraction plan for 20+ future miners.

### Changes
| Category | Description |
|----------|-------------|
| feat | **Industry Intel hub** (`/intel/`) â 3-tab dashboard: Commercial (sources, manufacturers), Defense (contracts, Blue UAS, regulatory), Finance (funding rounds, deals) |
| feat | **Currency picker** â 11 currencies (USD/EUR/GBP/UAH/PLN/HRK/TRY/ILS/AUD/CAD/JPY), persists via localStorage, wired to all price displays |
| feat | Component cloning (FEAT-001), Build CSV export (FEAT-002), Audit print/PDF (FEAT-009) |
| feat | Modal price/country/source chips â replace raw spec rows |
| feat | 4 miner scripts: mine_dronelife.py, mine_sbir.py, mine_blueuas.py, mine_all.py |
| fix | Mobile build drawer (100dvh), Obsidian country USA (was Ukraine from shop sync) |
| fix | UAHâUSD conversion for 163 parts |
| data | **Obsidian Sensors** deep mine â 6 products from spec sheet + research |
| data | **7-company intel mine**: Shield AI ($12B talks), Fortem (Replicator 2), Red Cat (RCAT), Tekever (â¬1.33B unicorn), XTEND, Firestorm, Doodle Labs |
| data | Parts pricing: 6% â 99.7% (3,528/3,538) |
| data | Thermal sensors: 28% â 66%, Contracts: 14% â 26%, Funding: 22% â 36%, GCS: 26% â 51% |
| data | forge_intel.json: 28 funding + 29 contracts + 8 grants = 65 entries |
| debt | 12/12 DEBT closed, 11/13 POLISH closed (2 WONTFIX), 3/8 FEAT closed |
| docs | OpenIPC handbook section, Industry Intelligence handbook page |
| docs | EXTRACTION_PLAN.md â 20+ miner architecture, 4-week schedule |
| docs | Obsidian Sensors intel report (EN + HR PDFs) |

### Backlog Updates
- FEAT-001/002/009: Closed
- POLISH-003/009/010/011/012/015/016/017/018/019/020: Closed
- Remaining: FEAT-003/004/005/006/008 (need backend)




---
## Session 2026-03-22 â vtx.in.ua Database Cross-Check & Ukrainian Component Import

**Agent**: Claude
**Branch**: `master`

### Summary
Full scrape and cross-reference of vtx.in.ua against Forge DB. Site runs on a single Google Sheet (community-maintained, updated daily). 737 catalog entries parsed across 5 tabs. 199 new entries merged into forge_database.json. 4 entirely new component categories added.

### Added
- 199 Ukrainian-sourced component entries (vtx.in.ua, verified March 2026)
- 4 new component categories: `fpv_detectors`, `payload_droppers`, `video_scramblers`, `control_link_tx`
- 30 FPV signal detector products ($57â$1,073) â Ukrainian counter-UAS detection ecosystem (VIDIK, KARA DAG, BlueBird, Kseonics, ÐÐÐÐÐ, FPV Mafia, etc.)
- 5 payload dropper systems incl. Carrier Electronics FPV v1.3/v2.0 + Mavic 3 kits
- 5 video scrambler/encryption products (Sezam video, Carrier Electronics Chameleon)
- 15 Ukrainian control link TX units (COALAS, Radion MaxLink, Ð§ÐÐ, Aeronetix LR1121)
- 21 UA VTX products (Stingbee, DEC1, FT, Flytex, KaraFPV, Scream Industries)
- 22 UA FC products (603700 Halychyna/Boryspil, Bloomtech, DiFly, FT, Flytex, Kiwi, Stingbee)
- 13 UA ESC products (603700 Frankivsk/Stryi, DiFly, FT, Flytex, KaraFPV, LEADER Tech, SkyPulse, Stingbee)
- 15 UA FC+ESC stacks, 22 UA frames, 13 UA props, 13 UA RX, 15 UA motors

### Changed
- video_transmitters: 103 â 124
- receivers: 127 â 140
- motors: 288 â 303
- flight_controllers: 300 â 322
- escs: 152 â 165
- stacks: 99 â 114
- frames: 355 â 377
- propellers: 471 â 484
- fpv_cameras: 190 â 193
- thermal_cameras: 31 â 38

---

---

## Session 2026-03-08-5 â Seed Drone Models, Build Guides & Bug Fixes

**Agent**: Claude
**Branch**: `claude/xenodochial-panini`
**Commit(s)**: *(see below)*

### Summary
Created 12 curated seed drone models and 3 expert-quality build guides (42 total steps) as golden seed data. Fixed critical relations format mismatch across frontend and backend that caused `[object Object]` rendering and build session 500 errors. Replaced blocking `alert()` calls with toast notifications and added UI padding fix to build overview.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | 12 seed drone models (5"/6"/7"/10" builds) with real component PIDs | `docs/golden_parts_db_seed/drone_models.json` (new) |
| feat | 3 detailed build guides â freestyle, long range, HD digital â 42 steps with Betaflight CLI, safety warnings, tools | `docs/golden_parts_db_seed/build_guides.json` (new) |
| feat | Seed system loads drone models + build guides on golden reset and auto-seed | `components/seed.py`, `components/apps.py` |
| fix | Relations format: frontend now handles both string PIDs and `{pid, quantity}` objects | `guide-state.js`, `guide-selection.js`, `guide-editor.js` |
| fix | Build session 500 â `perform_create` crashed adding list to set from relations | `components/views.py` |
| fix | Replace 7 `alert()` calls with `showToast()` in guide module | `guide-selection.js`, `guide-editor.js`, `guide-camera.js`, `guide-runner.js`, `audit.js` |
| style | Build overview glass panel padding (20px/24px) | `guide.css` |

### Backlog Updates
- Completed: FEAT-015, BUG-008, BUG-009, BUG-010, POLISH-021
- Added: FEAT-015, BUG-008, BUG-009, BUG-010, POLISH-021 (all completed this session)

### Notes
- Drone models span 5 size classes: 5" freestyle/racing/HD, 6" long range, 7" long range/cinema, 10" cinelifter.
- Build guides include realistic Betaflight CLI dump commands, per-step component references, and expert-level assembly descriptions written as if by an FPV professional.
- Relations format now supports both legacy string PIDs (from user-saved builds via `persist.js`) and the canonical `[{pid, quantity}]` format from the schema and seed data.
- All 92 tests pass. Seed verified: 33 categories, 3,113 components, 13 drone models, 3 build guides.

---

## Session 2026-03-08-4 â FPV Academy, Dynamic Versioning & DroneClear Rebrand

**Agent**: Claude
**Branch**: `claude/elastic-brattain`
**Commit(s)**: `274812a`, `8bb53b8`

### Summary
Built the FPV Academy educational module (FEAT-014) â an 8-section learning hub for FPV beginners covering components, size classes, video systems, compatibility rules, first build checklist, tips, and glossary. Also added a git-based dynamic version context processor, rebranded "DroneClear Configurator" â "DroneClear" with red gradient logo, and activated the Mission Control FPV Academy card.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | FPV Academy page â hero, 8 topic cards, 8 `<details>` article sections with tables, callouts, glossary | `academy.html` (new) |
| feat | FPV Academy CSS â `acad-` prefixed styles, accent colors, responsive, dark mode | `academy.css` (new) |
| feat | FPV Academy JS â IIFE with cardâarticle scroll/open, back-to-top, smooth anchors | `academy.js` (new) |
| feat | Dynamic build version from git â context processor injects `dc_version` into all templates | `droneclear_backend/version.py` (new), `settings/base.py` |
| style | Rebrand logo: "DroneClear Configurator" â "DroneClear", red gradient, 32px | `layout.css`, all 7 HTML templates |
| style | Replace hardcoded version string with `{{ dc_version }}` template tag | all 7 HTML templates |
| feat | Activate FPV Academy card on Mission Control (divâa, remove coming-soon) | `mission-control.html` |
| feat | Add FPV Academy sidebar link on all 6 existing pages | `index.html`, `editor.html`, `template.html`, `guide.html`, `audit.html`, `mission-control.html` |
| fix | Add `?v=3` cache buster to layout.css across all templates | all 7 HTML templates |
| feat | Register `/academy/` URL route | `droneclear_backend/urls.py` |
| docs | Build version convention documented in CLAUDE.md | `CLAUDE.md` |

### Backlog Updates
- Completed: FEAT-014

### Notes
- Academy uses native `<details>/<summary>` for accessible no-JS accordion behavior.
- Content seeded from `docs/fpv_domain_knowledge.md` â covers the full beginner journey from "What is FPV?" to glossary of terms.
- Version context processor reads `git rev-list --count HEAD` and `git rev-parse --short HEAD` once at server startup â zero per-request overhead.
- Logo uses CSS `background-clip: text` with `var(--accent-red)` â `var(--accent-darkred)` gradient.
- Cache buster `?v=3` on `layout.css` was necessary to pick up the logo size change â browser was serving stale stylesheet despite dev server restart.

---

## Session 2026-03-08-3 â Mission Control Dashboard (FEAT-013) & FPV Academy Placeholder (FEAT-014)

**Agent**: Claude
**Branch**: `claude/crazy-lovelace`
**Commit(s)**: `0046f04`

### Summary
Added a Mission Control welcome page as the new root `/` landing page. Displays live system stats, 6 module navigation cards (with per-card accent colors), and a "Coming Soon" FPV Academy placeholder. Model Builder moved to `/builder/`. All 6 pages updated with new sidebar navigation.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | Mission Control page â hero, live stats, module cards grid, About section | `mission-control.html` (new) |
| feat | Mission Control CSS â `mc-` prefixed styles, accent colors, responsive grid, dark mode | `mission-control.css` (new) |
| feat | Mission Control JS â parallel API fetch for stats with graceful degradation | `mission-control.js` (new) |
| feat | FPV Academy "Coming Soon" placeholder card with purple accent badge | `mission-control.html` |
| refactor | URL routing â Mission Control at `/`, Model Builder moved to `/builder/` | `droneclear_backend/urls.py` |
| refactor | Sidebar nav updated on all 5 existing pages â added Mission Control link, updated builder href | `index.html`, `editor.html`, `template.html`, `guide.html`, `audit.html` |

### Backlog Updates
- Completed: FEAT-013
- Added: FEAT-013 (Mission Control dashboard), FEAT-014 (FPV Academy educational module â next sprint)

### Notes
- Mission Control icon is `ph-command` (command center feel, matches drone/aerospace theme).
- Stats fetch uses `textContent` assignment (inherently XSS-safe, no `escapeHTML()` needed).
- FPV Academy activation requires: change `<div>` to `<a href="/academy/">`, remove `mc-card-coming-soon` class, add route + sidebar link.
- The maintenance JS (restart, bug report, reset) is duplicated from other pages â reinforces DEBT-007.

---

## Session 2026-03-08-2 â Guide Media Upload (FEAT-007) & StepPhoto Validation (SEC-003)

**Agent**: Claude
**Branch**: `claude/vigilant-dirac`
**Commit(s)**: `31ae493`, `d384773`

### Summary
Implemented direct file upload for guide step media (FEAT-007) with a production-ready architecture using Django's storage API for future cloud migration. Created shared validation module that also fixes SEC-003 (StepPhotoUploadView lacked file validation). Added upload button UI to guide editor with thumbnail previews and toast notifications.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | `GuideMediaFile` model â UUID PK, `FileField` with storage API, compartmentalized by guide PID | `components/models.py`, `migrations/0010_guidemediafile.py` |
| feat | `GuideMediaUploadView` â POST `/api/guide-media/upload/` with full validation pipeline | `components/views.py`, `components/urls.py` |
| feat | Shared upload validation module â size (10MB), MIME whitelist, PIL verify, UUID filenames | `components/upload_utils.py` (new) |
| feat | Guide editor upload button + thumbnail preview + toast notifications | `guide-editor.js`, `guide-state.js`, `guide.css` |
| fix | SEC-003: StepPhotoUploadView now validates file size, MIME type, and image content | `components/views.py` |
| test | 10 new tests â 8 for GuideMediaUpload, 2 for StepPhoto validation (92 total) | `components/tests.py` |
| config | Upload size limits in Django settings | `droneclear_backend/settings/base.py` |
| docs | Updated CLAUDE.md â Claude is sole developer (removed multi-agent section) | `CLAUDE.md` |

### Backlog Updates
- Completed: FEAT-007, SEC-003

### Notes
- **Production migration path**: Swap `STORAGES["default"]` to S3/Azure backend â all `GuideMediaFile.file.url` calls automatically return signed/CDN URLs. Zero code changes needed.
- Files stored at `guide_media/<guide_pid>/<uuid>.<ext>` for per-guide access policies.
- `upload_utils.py` is reusable for any future upload endpoint.
- `alert()` dialogs in upload handler replaced with `showToast()` for consistent UX.

---

## Session 2026-03-08-1 â Data Integrity Fixes (BUG-001 through BUG-004)

**Agent**: Claude
**Branch**: `claude/hungry-ishizaka`
**Commit(s)**: `fd83ba8`

### Summary
Resolved all four high-priority data integrity bugs identified in the codebase audit. Fixed cascade-delete of photos on guide edit, serial number race condition, audit trail immutability violation, and missing transaction wrapping. Added 10 new tests (82 total).

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| fix | BUG-001: StepPhoto.step FK changed to SET_NULL; serializer update() rewritten to update-in-place instead of delete+recreate | `models.py`, `serializers.py` |
| fix | BUG-002: Serial number generation wrapped in transaction.atomic() with select_for_update() and 3-attempt retry | `views.py` |
| fix | BUG-003: BuildEvent.session FK changed from CASCADE to PROTECT; BuildSession.guide FK changed to SET_NULL | `models.py` |
| fix | BUG-004: ImportPartsView uses per-item transaction.atomic() savepoints | `views.py` |
| fix | Null guards for StepPhoto.step in audit view and __str__ | `views.py`, `models.py` |
| test | 10 new tests for all four fixes across 4 test classes | `tests.py` |
| migration | 0009_data_integrity_fixes â alters BuildEvent, BuildSession, StepPhoto FKs | `migrations/0009_data_integrity_fixes.py` |

### Backlog Updates
- Completed: BUG-001, BUG-002, BUG-003, BUG-004

### Notes
- The PROTECT on BuildEvent means sessions with audit events cannot be deleted without explicitly removing events first â this is intentional for audit trail integrity.
- SET_NULL on BuildSession.guide means guide_snapshot (frozen at build start) is the source of truth for audit, not the live guide FK.
- The serializer update-in-place approach matches steps by `order` field, preserving step IDs and their photo FK references.
- ResetToGoldenView was already protected by `@transaction.atomic` on `seed_golden()` â no change needed.

---

## Session 2026-03-07-1 â Golden Seed, Schema Merge, Guide Fixes & Build Components Panel

**Agent**: Claude
**Branch**: `claude/great-sinoussi`
**Commits**: `8ebb110`, `c458ddb`, `5743ae7`, `c92defb`, `8fcbbf1`, `b618870`, `b724789`

### Summary
Major data foundation session: seeded the database with 3,113 real FPV drone parts from golden seed JSON files (12 categories), merged 79 missing fields into schema blueprints, and added a Reset to Examples button on all pages. Fixed guide page getCookie bug, added Build Components quick-select panel to the guide step editor (so linked drone model parts appear as one-click toggle buttons instead of requiring PID search), and fixed guide save failure caused by DRF 400 validation on blank step title/description.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | Golden seed system â 3,113 real parts auto-seeded via post_migrate signal | `components/seed.py`, `components/apps.py`, `docs/golden_parts_db_seed/*.json` (12 files) |
| feat | Reset to Examples button on index, editor, template pages | `index.html`, `editor.html`, `template.html` |
| feat | Build Components quick-select panel in guide step editor | `guide-editor.js`, `guide.html`, `guide.css` |
| fix | Merge 79 seed data fields into schema v3 blueprints | `drone_parts_schema_v3.json` (both root and frontend copies) |
| fix | Add missing `utils.js` import to guide page (getCookie not defined) | `guide.html` |
| fix | Allow blank title/description on BuildGuideStep for new empty steps | `components/models.py`, `components/serializers.py`, migration `0008` |
| docs | FPV domain knowledge file, updated CLAUDE.md with seed data and domain docs | `docs/fpv_domain_knowledge.md`, `CLAUDE.md` |

### Backlog Updates
- Completed: FEAT-010, FEAT-011, FEAT-012, BUG-005, BUG-006, BUG-007
- Added: FEAT-010 through FEAT-012, BUG-005 through BUG-007 (all completed this session)

### Notes
- Golden seed loads once via `post_migrate` signal; subsequent migrations skip if data exists. `reset_to_golden` management command available for full reset.
- Build Components panel resolves the UX gap where guide step editors required manual PID entry despite having a linked drone model with all parts already associated.
- The `allow_blank` fix on BuildGuideStep was necessary because "+ Add Step" creates steps with empty fields â DRF's default validation rejects blank strings even with `required=False`.
- FPV domain knowledge (`docs/fpv_domain_knowledge.md`) is a living document capturing compatibility rules, naming conventions, and retailer patterns discovered during seed data analysis.

---

## Session 2026-03-06-4 â Documentation Refactor

**Agent**: Claude
**Branch**: `claude/frosty-johnson`
**Commit**: `fb404c9`

### Summary
Refactored the 710-line README into a modular documentation system. Created BACKLOG.md as single source of truth for tracked issues, CHANGELOG.md for session history, CLAUDE.md for session context, and `/close-session` slash command for standardized session-close workflow.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| docs | Slim README from 710 â ~120 lines | `README.md` |
| docs | Extract architecture reference | `docs/ARCHITECTURE.md` |
| docs | Extract model reference | `docs/MODELS.md` |
| docs | Extract feature reference | `docs/FEATURES.md` |
| docs | Create living backlog (37 items migrated from AUDIT_REPORT) | `BACKLOG.md` |
| docs | Create session changelog | `CHANGELOG.md` |
| docs | Create project instructions with session-close procedure | `CLAUDE.md` |
| docs | Create /close-session slash command | `.claude/commands/close-session.md` |
| docs | Archive original audit report | `docs/archive/AUDIT_REPORT.md` |

### Backlog Updates
- Added: All items from AUDIT_REPORT.md migrated with permanent IDs (SEC-001â005, BUG-001â004, DEBT-001â008, POLISH-001â015, FEAT-001â009)
- XSS-M1 through XSS-M5 marked as completed (already resolved in prior session)

### Notes
This session establishes the documentation system going forward. All future sessions should use `/close-session` to maintain the backlog and changelog. The AUDIT_REPORT.md has been archived â its content lives in BACKLOG.md and this changelog.

---

## Session 2026-03-06-3 â XSS Vulnerability Fixes

**Agent**: Claude
**Branch**: `claude/frosty-johnson`
**Commit**: `3c3cfcc`

### Summary
Resolved all remaining innerHTML XSS vulnerabilities (M1-M5 from the codebase audit). Applied `escapeHTML()` to all database-sourced content injected via innerHTML. Replaced inline `onclick` handlers with `data-*` attributes + `addEventListener` to eliminate JS-context injection vectors.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| fix | Card PID, name, manufacturer, description, tags, compat badges, price, weight, image src | `components.js` |
| fix | Tags, spec labels/values, compat labels/values, similar item cards | `modal.js` |
| fix | Build slot names, price, weight; warning titles/messages | `build.js` |
| fix | Build summary names; saved builds list; onclickâdata-pid+addEventListener | `persist.js` |
| fix | Item row PIDs and names | `editor.js` |

### Backlog Updates
- Completed: XSS-M1, XSS-M2, XSS-M3, XSS-M4, XSS-M5

---

## Session 2026-03-06-2 â Django Test Suite

**Agent**: Claude
**Commit**: `c41e452`

### Summary
Added 72-test Django test suite covering all API endpoints and models. Tests span 13 test classes including model constraints, CRUD operations, import/export round-trip, serial number generation, snapshot immutability, event append-only enforcement, photo SHA-256 integrity, and schema validation.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| test | 72 tests across 13 test classes | `components/tests.py` |

---

## Session 2026-03-06-1 â Comprehensive Codebase Audit & Refactor

**Agent**: Claude
**Branch**: `claude/trusting-galileo`
**Commits**: `ac8ed79`, `f9d5c2f`

### Summary
Full codebase audit across all backend (20 files) and frontend (19 JS, 6 CSS, 5 HTML) files. Fixed XSS in showToast, regex bug in template.js, broken DOM in index.html, CSRF token gaps, missing CSS variables and dependencies. Cleaned up dead files, organized archives. Added Reset to Golden feature and fixed import button UX. Produced AUDIT_REPORT.md with prioritized backlog of remaining issues.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| fix | XSS in `showToast()` â added `escapeHTML()` | `utils.js` |
| fix | Regex bug `/s+/g` â `/\s+/g` | `template.js` |
| fix | Orphaned DOM elements, stale v2 reference | `index.html` |
| fix | Build drawer shortcut class check | `shortcuts.js` |
| fix | CSRF tokens on 10+ mutating fetch calls | `editor.js`, `template.js`, `guide-state.js`, `guide-editor.js` |
| fix | `datetime.now()` â `timezone.now()` | `views.py` |
| fix | N+1 query â added `select_related('category')` | `views.py` |
| feat | Reset to Golden endpoint + UI button | `views.py`, `urls.py`, `index.html`, `editor.html`, `template.html` |
| feat | Import button always visible (empty DB fix) | `editor.html`, `editor.js` |
| refactor | Missing CSS variables, dependency pins, dead CSS, imports consolidation | Multiple files |
| docs | AUDIT_REPORT.md, architecture diagram | Root level |

---

## Session 2026-03-06-0 â Build Audit Module (Tier 10)

**Agent**: Claude
**Branch**: `claude/trusting-galileo`
**Commit**: `8ab4e56`

### Summary
Designed and implemented the entire Build Audit module in a single session â 16 files touched, 4 new files created, ~700 lines of new code. Added immutable event logging, guide/component snapshots frozen at build start, SHA-256 photo hashing, and a full audit viewer with serial lookup, event timeline, step accordion, BOM table, and integrity verification panel.

### Changes
| Category | Description | Files |
|----------|-------------|-------|
| feat | Audit viewer page | `audit.html`, `audit.js`, `audit.css` |
| feat | BuildEvent model (append-only, 8 event types) | `models.py`, `migrations/0007_build_audit.py` |
| feat | Guide/component snapshots, step timing, SHA-256 | `models.py`, `views.py`, `serializers.py` |
| feat | Event emission + sendBeacon fallback | `guide-state.js`, `guide-runner.js` |
| feat | Audit API endpoints | `urls.py`, `views.py` |
| feat | Sidebar nav links on all pages | `guide.html`, `editor.html`, `template.html`, `index.html` |

---

## Historical Summary (Pre-Changelog)

Tiers 1â10 were completed between 2026-02-21 and 2026-03-06 across ~20 sessions.

| Tier | Focus | Key Deliverables |
|------|-------|-----------------|
| 1 | Core | Schema editor, parts CRUD, model builder |
| 2 | UX | Dark mode, keyboard shortcuts, filter/sort, list view, save/load builds |
| 3 | UI hardening | Inline confirmations, sidebar meta drawer, true black mode, Quick Add, wizard compat highlighting |
| 4 | Schema hardening | v3 schema with `_type`, `_required`, `_unit`, `_compat_hard`/`_compat_soft`; bulk import/export; LLM-assisted import |
| 5 | Data population | 836 components scraped from RotorVillage.ca; modal cleanup; card thumbnails; 5â12 compat checks; stack awareness; wizard overhaul (9â12 steps) |
| 6 | Build Guide + Filters | Dynamic category-specific filters; Build Guide module with serial tracking, photo capture, STL viewer, Betaflight CLI; 4 new Django models; seed data |
| 7 | Guide UX overhaul | Media carousel + lightbox; video embeds; editor media list; step transitions; build timer; step notes; markdown checklists; runner layout overhaul; nav bar grid |
| 8 | Parts integration | Batch PID endpoint; component resolution; overview enrichment; configurable checklist fields (13 options, max 5); runner component cards; editor component chips; scroll fix; 630+ real parts imported |
| 9 | Guide Editor UX | Drag-and-drop step reordering; collapsible step detail; Add Step restyle; action bar hierarchy |
| 10 | Build Audit | Audit page; BuildEvent model (append-only); guide/component snapshots; SHA-256 photo hashing; event emission with sendBeacon; audit viewer with timeline, accordion, BOM, integrity panel |
# Last build trigger: 2026-03-23 08:13 UTC
