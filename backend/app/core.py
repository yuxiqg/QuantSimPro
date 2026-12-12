import os
import sys
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

import exchange_calendars as calendars

if getattr(sys, "frozen", False):
    DATA = Path(sys.executable).resolve().parent / "data"
else:
    DATA = Path(__file__).resolve().parents[1] / "data"
DATA.mkdir(exist_ok=True)
CURRENCY = {"CN": "CNY", "US": "USD", "HK": "HKD"}
FX = {
    "CNY": Decimal(1),
    "USD": Decimal(os.getenv("USD_CNY", "7.24")),
    "HKD": Decimal(os.getenv("HKD_CNY", "0.93")),
}
FX_AS_OF = os.getenv("FX_AS_OF", "2026-12-11T00:00:00Z")
SH = ZoneInfo("Asia/Shanghai")
NY = ZoneInfo("America/New_York")
AFTER_HOURS = os.getenv("ALLOW_AFTER_HOURS_SIM", "true").lower() in {"true", "1", "yes"}
D = Decimal


def now():
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def day():
    return datetime.now(SH).date().isoformat()


def money(value):
    return D(value).quantize(D(".01"), rounding=ROUND_HALF_UP)


class Problem(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.status = code, status


def unavailable(message="上游真实行情暂不可用"):
    return Problem("UPSTREAM_UNAVAILABLE", message, 503)


def missing():
    return Problem("SYMBOL_NOT_FOUND", "未找到该股票代码", 404)


@lru_cache(maxsize=12)
def hours(market, date):
    cal = calendars.get_calendar({"CN": "XSHG", "US": "XNYS", "HK": "XHKG"}[market])
    if not cal.is_session(date):
        return None
    return cal.session_open(date), cal.session_close(date)


def status(market, at=None):
    at = at or datetime.now(UTC)
    local = at.astimezone(NY if market == "US" else SH)
    session = hours(market, local.date().isoformat())
    if not session:
        return "CLOSED"
    start, end = session
    minute = local.hour * 60 + local.minute
    if start <= at < end:
        if market != "US" and (690 if market == "CN" else 720) <= minute < 780:
            return "CLOSED"
        return "OPEN"
    if market == "US":
        if at < start and minute >= 240:
            return "PRE"
        if at >= end and minute < 1200:
            return "POST"
    elif 555 <= minute < 570:
        return "PRE"
    return "CLOSED"
