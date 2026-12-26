"""
SAM.gov drone RFP / procurement miner.

Target: https://api.sam.gov/opportunities/v2/search

Why it matters: SAM.gov is the federal contract opportunity firehose.
Mining current drone solicitations gives Forge real-time signal on:
  - Which agencies are actively buying drones
  - Which specific platforms get named in sole-source justifications
  - Which NDAA-compliant vendors are winning awards
  - Which program offices are the buyers (DIU, AFWERX, SOCOM, Army FoS)

US Government public domain data with a sanctioned public API.
Requires free SAM_GOV_API_KEY from api.sam.gov.

Status: BLOCKED until SAM_GOV_API_KEY is configured in the droneclear_Forge
repository's Actions secrets. The documented title/pagination contract is unit
validated, but authenticated live behavior has not yet been proven.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Iterable
from urllib.parse import parse_qs, urlencode, urlparse

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mining.lib.base_miner import BaseMiner, MinerConfig, Record  # noqa: E402


class SamGovMiner(BaseMiner):
    """
    SAM.gov Opportunities API.
    Docs: https://open.gsa.gov/api/get-opportunities-public-api/
    """

    PAGE_SIZE = 100
    MAX_PAGES_PER_QUERY = 10

    def __init__(self, config: MinerConfig):
        super().__init__(config)
        self._seen: set[str] = set()
        self._pagination_targets: list[str] = []
        self._pagination_seen: set[str] = set()
        self._window_start: str | None = None
        self._window_end: str | None = None

    @classmethod
    def default_config(cls) -> MinerConfig:
        return MinerConfig(
            source_name="sam_gov",
            base_url="https://api.sam.gov",
            min_request_interval_sec=1.2,
            user_agent="ForgeMinerBot/0.1 (+https://uas-forge.com; research@droneclear.ai)",
            respect_robots=True,
        )

    # Search keywords — ordered roughly by signal quality
    UAS_KEYWORDS = [
        # High-signal defense programs
        "Blue UAS", "Drone Dominance Program", "DDP drone",
        "NDAA 848", "section 848 drone", "ASDA drone",
        # Platform types
        "unmanned aircraft system", "unmanned aerial system",
        "small UAS", "sUAS", "Group 1 UAS", "Group 2 UAS",
        "quadcopter", "FPV drone", "loitering munition",
        # DFR / public safety
        "drone as first responder", "BVLOS drone", "drone in a box",
        # General
        "drone", "UAV",
    ]

    def targets(self) -> Iterable[str]:
        key = os.environ.get("SAM_GOV_API_KEY", "")
        if not key:
            self.log.warning("SAM_GOV_API_KEY not set — skipping sam.gov miner")
            return

        self._seen.clear()
        self._pagination_targets.clear()
        self._pagination_seen.clear()
        self._set_date_window()

        for keyword in self.UAS_KEYWORDS:
            url = self._search_url(keyword, offset=0)
            self._pagination_seen.add(url)
            yield url

        cursor = 0
        while cursor < len(self._pagination_targets):
            yield self._pagination_targets[cursor]
            cursor += 1

    def _search_url(self, keyword: str, offset: int) -> str:
        key = os.environ.get("SAM_GOV_API_KEY", "")
        if not key:
            raise RuntimeError("SAM_GOV_API_KEY is required")

        if self._window_start is None or self._window_end is None:
            self._set_date_window()
        params = {
            "limit": self.PAGE_SIZE,
            "offset": offset,
            "postedFrom": self._window_start,
            "postedTo": self._window_end,
            "title": keyword,
            "api_key": key,
        }
        return (
            f"{self.config.base_url}/opportunities/v2/search?"
            f"{urlencode(params)}"
        )

    def _set_date_window(self) -> None:
        from datetime import UTC, datetime, timedelta

        now = datetime.now(UTC)
        self._window_end = now.strftime("%m/%d/%Y")
        self._window_start = (now - timedelta(days=60)).strftime("%m/%d/%Y")

    def parse(self, url: str, body: str) -> Iterable[Record]:
        try:
            j = json.loads(body)
        except json.JSONDecodeError:
            self.log.warning(f"not JSON: {self._safe_url(url)}")
            return

        query = parse_qs(urlparse(url).query)
        title_query = query.get("title", [""])[0]
        if not title_query:
            raise ValueError("SAM.gov target is missing a title query")
        try:
            total = int(j["totalRecords"])
            opportunities = j["opportunitiesData"]
            offset = int(query.get("offset", ["0"])[0])
            limit = int(query.get("limit", [str(self.PAGE_SIZE)])[0])
            response_offset = int(j["offset"])
            response_limit = int(j["limit"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("SAM.gov response has invalid pagination metadata")
        if total < 0 or offset < 0 or limit <= 0:
            raise ValueError("SAM.gov pagination metadata is out of range")
        if response_offset != offset or response_limit != limit:
            raise ValueError("SAM.gov response pagination does not match request")
        if not isinstance(opportunities, list):
            raise ValueError("SAM.gov opportunitiesData must be a list")
        expected_count = min(limit, max(0, total - offset * limit))
        if len(opportunities) != expected_count:
            raise ValueError(
                "SAM.gov returned a short or oversized page before completion"
            )
        self.log.debug(f"SAM.gov: {total} total for title={title_query!r}")

        next_offset = offset + 1
        next_page = next_offset
        records_through_page = offset * limit + len(opportunities)
        if total > records_through_page:
            if next_page >= self.MAX_PAGES_PER_QUERY:
                raise ValueError(
                    f"SAM.gov pagination cap reached for title={title_query!r}; "
                    f"reported total={total}"
                )
            elif title_query:
                next_url = self._search_url(title_query, offset=next_offset)
                if next_url not in self._pagination_seen:
                    self._pagination_seen.add(next_url)
                    self._pagination_targets.append(next_url)

        for opp in opportunities:
            notice_id = opp.get("noticeId") or opp.get("id", "")
            if not notice_id or notice_id in self._seen:
                continue
            self._seen.add(notice_id)

            award = opp.get("award") or {}
            yield Record(
                source="sam_gov",
                fetched_at="",
                url=opp.get("uiLink", f"https://sam.gov/opp/{notice_id}/view"),
                record_type="federal_opportunity",
                data={
                    "notice_id": notice_id,
                    "title": opp.get("title", ""),
                    "agency": opp.get("fullParentPathName", ""),
                    "sub_agency": opp.get("department", ""),
                    "office": opp.get("office", ""),
                    "posted": opp.get("postedDate", ""),
                    "response_deadline": opp.get("responseDeadLine", ""),
                    "naics": opp.get("naicsCode", ""),
                    "set_aside": opp.get("typeOfSetAside", ""),
                    "type": opp.get("type", ""),
                    "synopsis_len": len(opp.get("description") or ""),
                    "award_amount": award.get("amount"),
                    "awardee": (award.get("awardee") or {}).get("name"),
                    "award_date": award.get("date"),
                },
                meta={"matched_query": title_query},
            )

    def is_relevant(self, record: Record) -> bool:
        """
        Title-level relevance filter — SAM.gov keyword search is broad
        and returns many false positives (e.g. 'drone' matches 'drone testing
        for unrelated equipment' in agency descriptions).
        """
        title = (record.data.get("title") or "").lower()
        if not title:
            return False
        signal_terms = {
            "drone", "uas", "unmanned", "aerial vehicle", "fpv",
            "bvlos", "loitering", "quadcopter", "uav", "suas",
            "blue uas", "ndaa 848", "first responder drone",
        }
        return any(t in title for t in signal_terms)


if __name__ == "__main__":
    import logging
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    SamGovMiner(SamGovMiner.default_config()).run(max_records=50)
