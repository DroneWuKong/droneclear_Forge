"""
Base miner class for Forge data-mining framework.

All miners inherit from BaseMiner. Responsibilities:
- Respect per-source rate limits
- Cache responses to disk (avoid re-fetching on dev iterations)
- Emit structured records to the output/ directory
- Surface their own robots.txt policy decisions
- Never write directly to forge_database.json or other Forge data files —
  that's the job of normalizers/ which consume raw/ output

Legal stance (see tools/mining/README.md for full text):
- Aggregate/derived signal extraction is fair use (hiQ v. LinkedIn).
- Mirror / verbatim republishing of user-generated content is NOT.
- robots.txt is respected as a liability shield, not a moral authority.
- Rate limits are set to stay below anti-bot triggers.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field, asdict
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Optional
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse

try:
    import requests
except ImportError:
    raise RuntimeError("pip install -r tools/mining/requirements.txt")

try:
    from curl_cffi import requests as _cffi_requests
    try:
        from curl_cffi.requests.exceptions import (
            RequestException as _CffiRequestException,
        )
    except ImportError:  # curl-cffi 0.6.x compatibility
        from curl_cffi.requests.errors import RequestsError as _CffiRequestException
    _CURL_AVAILABLE = True
    _REQUEST_EXCEPTIONS = (requests.RequestException, _CffiRequestException)
except ImportError:
    _CURL_AVAILABLE = False
    _REQUEST_EXCEPTIONS = (requests.RequestException,)

try:
    from urllib import robotparser
except ImportError:
    robotparser = None


# -------------------- config dataclasses --------------------

@dataclass
class MinerConfig:
    """Per-miner runtime config. Override defaults in each miner subclass."""
    source_name: str
    base_url: str
    # Seconds between requests. Real-world bar for "polite" scraping.
    min_request_interval_sec: float = 2.5
    # Default user-agent. Honest — identifies us as a bot with a contact.
    user_agent: str = "ForgeMinerBot/0.1 (+https://uas-forge.com/about) research"
    # Cache raw responses to disk to avoid re-hitting remote on dev reruns.
    cache_dir: Path = field(default_factory=lambda: Path("tools/mining/output/.cache"))
    # Output raw records before normalization.
    raw_dir: Path = field(default_factory=lambda: Path("tools/mining/output/raw"))
    # HTTP timeout per request.
    timeout_sec: int = 20
    # Max retries on transient errors (5xx, connection reset). Never on 403/401.
    max_retries: int = 3
    # Respect robots.txt. Set False only with explicit operator override.
    respect_robots: bool = True
    # If robots blocks us, this is what we do: 'skip' (log + exit) or 'abort' (raise)
    robots_block_behavior: str = "skip"


@dataclass
class Record:
    """A single raw record emitted by a miner. Normalizers consume these."""
    source: str
    fetched_at: str  # ISO 8601
    url: str
    record_type: str  # e.g. 'build', 'part', 'rfp', 'thread'
    data: dict  # whatever the miner extracted, free-form
    meta: dict = field(default_factory=dict)  # dedup keys, confidence, notes


class RobotsFetchError(RuntimeError):
    """Raised when a robots policy cannot be loaded definitively."""


# -------------------- base class --------------------

class BaseMiner(ABC):
    _SENSITIVE_QUERY_KEYS = frozenset(
        {"api_key", "apikey", "access_token", "token", "key"}
    )

    def __init__(self, config: MinerConfig):
        self.config = config
        self.log = logging.getLogger(f"miner.{config.source_name}")
        self._last_request_time: float = 0.0
        self._robots_by_origin: dict[
            str, Optional[robotparser.RobotFileParser]
        ] = {}
        self.config.cache_dir.mkdir(parents=True, exist_ok=True)
        self.config.raw_dir.mkdir(parents=True, exist_ok=True)

    # -------- subclasses implement these --------

    @abstractmethod
    def targets(self) -> Iterable[str]:
        """Yield URLs to fetch. May be finite or infinite."""
        raise NotImplementedError

    @abstractmethod
    def parse(self, url: str, body: str) -> Iterable[Record]:
        """Parse a fetched body into zero or more records."""
        raise NotImplementedError

    def is_relevant(self, record: Record) -> bool:
        """
        Filter hook — subclasses override to drop records that don't match
        the professional-audience scope. Default: keep all records.

        Forge-wide convention: this method is where the hobby/pro filter lives.
        A RotorBuilds miner should reject 5"/race/whoop/freestyle here.
        """
        return True

    # -------- framework plumbing --------

    def _fetch_robots_txt(self, robots_url: str) -> str | None:
        """
        Fetch robots.txt with explicit status handling. A missing file (404)
        permits crawling; every other indeterminate response fails closed.
        """
        robots_attempts = 3
        for attempt in range(robots_attempts):
            try:
                if _CURL_AVAILABLE:
                    r = _cffi_requests.get(
                        robots_url, timeout=10, impersonate="chrome120",
                        headers={"User-Agent": self.config.user_agent},
                        allow_redirects=False,
                    )
                else:
                    r = requests.get(
                        robots_url,
                        timeout=10,
                        headers={"User-Agent": self.config.user_agent},
                        allow_redirects=False,
                    )
                if r.status_code == 200:
                    return r.text
                if r.status_code == 404:
                    return ""  # no robots.txt → allow all
                if r.status_code == 429 or r.status_code >= 500:
                    if attempt + 1 < robots_attempts:
                        time.sleep(2 * (attempt + 1))
                    continue
                break
            except _REQUEST_EXCEPTIONS:
                if attempt + 1 < robots_attempts:
                    time.sleep(2 * (attempt + 1))
        raise RobotsFetchError(f"robots.txt fetch failed for {robots_url}")

    def _check_robots(self, url: str) -> bool:
        if not self.config.respect_robots:
            return True
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin not in self._robots_by_origin:
            robots = robotparser.RobotFileParser()
            robots_url = f"{origin}/robots.txt"
            try:
                content = self._fetch_robots_txt(robots_url)
                if content is not None:
                    robots.set_url(robots_url)
                    robots.parse(content.splitlines())
                    robots._read = True  # parse() skips this flag; can_fetch() requires it
                else:
                    robots.set_url(robots_url)
                    robots.read()
                self._robots_by_origin[origin] = robots
                self.log.info(f"robots.txt loaded from {robots_url}")
            except Exception as e:
                self._robots_by_origin[origin] = None
                detail = f"robots.txt fetch failed for {origin} ({e}); blocking"
                if self.config.robots_block_behavior == "abort":
                    raise PermissionError(detail) from e
                self.log.warning(detail)
                return False
        robots = self._robots_by_origin[origin]
        if robots is None:
            return False
        allowed = robots.can_fetch(self.config.user_agent, url)
        if not allowed:
            if self.config.robots_block_behavior == "abort":
                raise PermissionError(
                    f"robots.txt disallows {self._safe_url(url)}"
                )
            self.log.warning(
                f"robots.txt disallows {self._safe_url(url)} — skipping"
            )
        return allowed

    def _rate_limit(self):
        now = time.monotonic()
        elapsed = now - self._last_request_time
        if elapsed < self.config.min_request_interval_sec:
            sleep_for = self.config.min_request_interval_sec - elapsed
            time.sleep(sleep_for)
        self._last_request_time = time.monotonic()

    def _cache_path(self, url: str) -> Path:
        h = hashlib.sha1(url.encode("utf-8")).hexdigest()
        return self.config.cache_dir / f"{self.config.source_name}-{h}.html"

    @classmethod
    def _safe_url(cls, url: str) -> str:
        """Redact credentials from a URL before it reaches logs."""
        parsed = urlparse(url)
        if not parsed.query:
            return url
        redacted = [
            (
                key,
                "REDACTED" if key.lower() in cls._SENSITIVE_QUERY_KEYS else value,
            )
            for key, value in parse_qsl(parsed.query, keep_blank_values=True)
        ]
        return parsed._replace(query=urlencode(redacted)).geturl()

    def fetch(self, url: str, force: bool = False) -> Optional[str]:
        """Fetch URL with cache + rate limit + robots check. Returns body or None."""
        if not self._check_robots(url):
            return None

        cache = self._cache_path(url)
        if cache.exists() and not force:
            return cache.read_text(encoding="utf-8", errors="replace")

        headers = {
            "User-Agent": self.config.user_agent,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip, deflate, br",
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
        }
        current_url = url
        redirect_count = 0
        max_redirects = 5
        for attempt in range(self.config.max_retries):
            try:
                while True:
                    self._rate_limit()
                    # Redirects are handled here so every destination gets its
                    # own robots-policy decision before any content request.
                    if _CURL_AVAILABLE:
                        r = _cffi_requests.get(
                            current_url,
                            headers=headers,
                            timeout=self.config.timeout_sec,
                            impersonate="chrome120",
                            allow_redirects=False,
                        )
                    else:
                        r = requests.get(
                            current_url,
                            headers=headers,
                            timeout=self.config.timeout_sec,
                            allow_redirects=False,
                        )
                    if r.status_code not in (301, 302, 303, 307, 308):
                        break
                    location = r.headers.get("Location")
                    if not location:
                        self.log.warning(
                            f"HTTP {r.status_code} on "
                            f"{self._safe_url(current_url)} without Location"
                        )
                        return None
                    redirect_count += 1
                    if redirect_count > max_redirects:
                        self.log.warning(
                            f"too many redirects from {self._safe_url(url)}"
                        )
                        return None
                    next_url = urljoin(current_url, location)
                    next_parsed = urlparse(next_url)
                    if next_parsed.scheme not in {"http", "https"} or not next_parsed.netloc:
                        self.log.warning(
                            f"unsafe redirect blocked from {self._safe_url(current_url)}"
                        )
                        return None
                    if not self._check_robots(next_url):
                        return None
                    current_url = next_url
                if r.status_code == 200:
                    cache.write_text(r.text, encoding="utf-8")
                    return r.text
                if r.status_code in (401, 403, 404):
                    # Not transient — don't retry.
                    self.log.warning(
                        f"HTTP {r.status_code} on "
                        f"{self._safe_url(current_url)}; skipping"
                    )
                    return None
                if r.status_code >= 500:
                    # Transient. Backoff.
                    if attempt + 1 >= self.config.max_retries:
                        self.log.warning(
                            f"HTTP {r.status_code} on "
                            f"{self._safe_url(current_url)}; retries exhausted"
                        )
                        break
                    wait = (attempt + 1) * 5
                    self.log.warning(
                        f"HTTP {r.status_code} on {self._safe_url(current_url)}; "
                        f"retry in {wait}s"
                    )
                    time.sleep(wait)
                    continue
                return None
            except _REQUEST_EXCEPTIONS as e:
                if attempt + 1 >= self.config.max_retries:
                    self.log.warning(
                        f"{type(e).__name__} on {self._safe_url(current_url)}; "
                        "retries exhausted"
                    )
                    break
                wait = (attempt + 1) * 5
                self.log.warning(
                    f"{type(e).__name__} on {self._safe_url(current_url)}; "
                    f"retry in {wait}s"
                )
                time.sleep(wait)
        return None

    def run(self, max_records: Optional[int] = None) -> list[Record]:
        """
        Main entrypoint. Walks targets(), fetches each, parses, filters, and
        writes raw records to raw_dir/<source>-<timestamp>.jsonl.
        """
        records: list[Record] = []
        out_path = self.config.raw_dir / f"{self.config.source_name}-{datetime.now():%Y%m%d-%H%M%S}.jsonl"
        self.log.info(f"run start → {out_path}")
        with out_path.open("w", encoding="utf-8") as f:
            for url in self.targets():
                # max_records counts terminal records only — types ending in
                # '_index' are ephemeral URL-discovery records and don't count.
                terminal_count = sum(1 for r in records if not r.record_type.endswith("_index"))
                if max_records is not None and terminal_count >= max_records:
                    self.log.info(f"reached max_records={max_records}; stopping")
                    break
                body = self.fetch(url)
                if not body:
                    continue
                for rec in self.parse(url, body):
                    if not self.is_relevant(rec):
                        continue
                    rec.fetched_at = datetime.now().isoformat()
                    records.append(rec)
                    if not rec.record_type.endswith("_index"):
                        f.write(json.dumps(asdict(rec)) + "\n")
        self.log.info(f"run complete: {len(records)} records emitted")
        return records
