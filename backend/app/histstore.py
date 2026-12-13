"""Local SQLite historical daily bar store for zero-ban, fast multi-market replay and caching."""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from typing import Iterable

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from .core import CURRENCY, DATA, now

DEFAULT_LOT = {"CN": 100, "US": 1, "HK": 100}


def _resolve_history_url() -> str:
    if explicit := os.getenv("HISTORY_DB_URL"):
        return explicit
    main_url = os.getenv("DATABASE_URL", "")
    if ":memory:" in main_url:
        return "sqlite+aiosqlite:///:memory:"
    return f"sqlite+aiosqlite:///{DATA / 'history_bars.db'}"


history_url = _resolve_history_url()
history_engine = create_async_engine(
    history_url,
    connect_args={"timeout": 30} if history_url.startswith("sqlite") else {},
)

_init_lock = asyncio.Lock()
_initialized = False

SCHEMA_SQL = (
    """
    CREATE TABLE IF NOT EXISTS hist_symbols (
        symbol TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        market TEXT NOT NULL,
        currency TEXT NOT NULL,
        lot INTEGER NOT NULL DEFAULT 100,
        sector TEXT NOT NULL DEFAULT '',
        first_date TEXT NOT NULL DEFAULT '',
        last_date TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS hist_daily (
        symbol TEXT NOT NULL,
        market TEXT NOT NULL,
        date TEXT NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume INTEGER NOT NULL,
        PRIMARY KEY (symbol, date)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_hist_daily_mkt_date ON hist_daily (market, date, symbol)",
    "CREATE INDEX IF NOT EXISTS idx_hist_symbols_mkt ON hist_symbols (market)",
)


async def ensure_schema() -> None:
    global _initialized
    if _initialized:
        return
    async with _init_lock:
        if _initialized:
            return
        async with history_engine.begin() as conn:
            if history_engine.dialect.name == "sqlite":
                await conn.execute(text("PRAGMA journal_mode=WAL"))
                await conn.execute(text("PRAGMA synchronous=NORMAL"))
            for stmt in SCHEMA_SQL:
                await conn.execute(text(stmt))
        _initialized = True


async def reset_store_for_tests() -> None:
    """Clear in-memory history store between isolated unit tests."""
    global _initialized
    await ensure_schema()
    async with history_engine.begin() as conn:
        await conn.execute(text("DELETE FROM hist_daily"))
        await conn.execute(text("DELETE FROM hist_symbols"))
    _initialized = True


async def dispose_history_engine() -> None:
    global _initialized
    _initialized = False
    await history_engine.dispose()


async def upsert_daily_bars(
    symbol: str,
    market: str,
    rows: Iterable[tuple[str, float, float, float, float, int]],
    *,
    name: str | None = None,
    lot: int | None = None,
    sector: str = "",
) -> int:
    """Persist daily OHLCV rows `(date_iso, open, high, low, close, volume)` into local SQLite."""
    items = [
        {
            "symbol": symbol,
            "market": market,
            "date": d,
            "open": float(op),
            "high": float(hi),
            "low": float(lo),
            "close": float(cl),
            "volume": int(vol),
        }
        for d, op, hi, lo, cl, vol in rows
        if d and min(op, hi, lo, cl) > 0
    ]
    if not items:
        return 0

    await ensure_schema()
    dates = [it["date"] for it in items]
    first_d, last_d = min(dates), max(dates)
    cur = CURRENCY[market]
    eff_lot = int(lot) if lot and lot > 0 else DEFAULT_LOT[market]
    eff_name = (name or symbol).strip() or symbol
    stamp = now()

    async with history_engine.begin() as conn:
        # Batch insert in chunks to stay well under SQLite variable limits.
        for start in range(0, len(items), 400):
            await conn.execute(
                text(
                    """
                    INSERT INTO hist_daily (symbol, market, date, open, high, low, close, volume)
                    VALUES (:symbol, :market, :date, :open, :high, :low, :close, :volume)
                    ON CONFLICT(symbol, date) DO UPDATE SET
                        open = excluded.open,
                        high = excluded.high,
                        low = excluded.low,
                        close = excluded.close,
                        volume = excluded.volume
                    """
                ),
                items[start : start + 400],
            )

        existing = (
            await conn.execute(
                text("SELECT name, lot, sector, first_date, last_date FROM hist_symbols WHERE symbol = :symbol"),
                {"symbol": symbol},
            )
        ).first()
        if existing:
            prev_name, prev_lot, prev_sector, prev_first, prev_last = existing
            merged_name = eff_name if eff_name != symbol else (prev_name or symbol)
            merged_lot = eff_lot if lot else (prev_lot or DEFAULT_LOT[market])
            merged_sector = sector or prev_sector or ""
            merged_first = min(d for d in (prev_first, first_d) if d)
            merged_last = max(d for d in (prev_last, last_d) if d)
            await conn.execute(
                text(
                    """
                    UPDATE hist_symbols
                    SET name = :name, lot = :lot, sector = :sector,
                        first_date = :first_date, last_date = :last_date, updated_at = :updated_at
                    WHERE symbol = :symbol
                    """
                ),
                {
                    "symbol": symbol,
                    "name": merged_name,
                    "lot": merged_lot,
                    "sector": merged_sector,
                    "first_date": merged_first,
                    "last_date": merged_last,
                    "updated_at": stamp,
                },
            )
        else:
            await conn.execute(
                text(
                    """
                    INSERT INTO hist_symbols (symbol, name, market, currency, lot, sector, first_date, last_date, updated_at)
                    VALUES (:symbol, :name, :market, :currency, :lot, :sector, :first_date, :last_date, :updated_at)
                    """
                ),
                {
                    "symbol": symbol,
                    "name": eff_name,
                    "market": market,
                    "currency": cur,
                    "lot": eff_lot,
                    "sector": sector or "",
                    "first_date": first_d,
                    "last_date": last_d,
                    "updated_at": stamp,
                },
            )
    return len(items)


async def load_daily_kline(symbol: str, limit: int, *, end_date: str | None = None) -> list[dict]:
    """Load cached daily bars formatted as standard API Bar objects (`time` in UTC midnight seconds)."""
    await ensure_schema()
    sql = (
        "SELECT date, open, high, low, close, volume FROM hist_daily "
        "WHERE symbol = :symbol "
        + ("AND date <= :end_date " if end_date else "")
        + "ORDER BY date DESC LIMIT :limit"
    )
    params: dict[str, object] = {"symbol": symbol, "limit": limit}
    if end_date:
        params["end_date"] = end_date
    async with history_engine.connect() as conn:
        rows = (await conn.execute(text(sql), params)).all()
    if not rows:
        return []
    out = []
    for d, op, hi, lo, cl, vol in reversed(rows):
        ts = int(datetime.fromisoformat(d).replace(tzinfo=UTC).timestamp())
        out.append({"time": ts, "open": op, "high": hi, "low": lo, "close": cl, "volume": int(vol)})
    return out


async def load_replay_series(symbol: str, start_date: date, *, warmup_bars: int = 1250) -> dict | None:
    """Load a full daily replay series directly from local SQLite if it covers `start_date`."""
    await ensure_schema()
    start_iso = start_date.isoformat()
    async with history_engine.connect() as conn:
        meta = (
            await conn.execute(
                text("SELECT name, market, lot, first_date, last_date FROM hist_symbols WHERE symbol = :symbol"),
                {"symbol": symbol},
            )
        ).first()
        if not meta:
            return None
        name, market, lot, first_d, last_d = meta
        if not last_d or last_d < start_iso:
            return None
        rows = (
            await conn.execute(
                text(
                    "SELECT date, open, high, low, close, volume FROM hist_daily "
                    "WHERE symbol = :symbol ORDER BY date ASC"
                ),
                {"symbol": symbol},
            )
        ).all()
    if not rows:
        return None
    keys = [r[0] for r in rows]
    first = next((i for i, t in enumerate(keys) if t >= start_iso), len(keys))
    if first == len(keys) or (date.fromisoformat(keys[first]) - start_date).days > 12:
        return None
    cut = max(0, first - warmup_bars)
    sliced = rows[cut:]
    decimals = {"CN": 2, "HK": 3, "US": 4}[market]
    fmt = f"{{:.{decimals}f}}"
    return {
        "name": name or symbol,
        "lot": int(lot or DEFAULT_LOT[market]),
        "times": [r[0] for r in sliced],
        "bars": [[fmt.format(r[1]), fmt.format(r[2]), fmt.format(r[3]), fmt.format(r[4]), int(r[5])] for r in sliced],
    }


async def cross_section(
    market: str,
    as_of_day: str,
    *,
    query: str = "",
    sort: str = "changePercent",
    order: str = "desc",
    page: int = 1,
    page_size: int = 50,
    include_highlights: bool = False,
) -> dict:
    """Query all locally synced stocks of `market` trading on or shortly before `as_of_day`."""
    await ensure_schema()
    d = date.fromisoformat(as_of_day[:10])
    floor_day = (d - timedelta(days=14)).isoformat()
    markets = ("CN", "US", "HK") if market == "ALL" else (market,)

    async with history_engine.connect() as conn:
        totals_by_market = {"CN": 0, "US": 0, "HK": 0}
        count_rows = (
            await conn.execute(
                text(
                    """
                    SELECT market, COUNT(DISTINCT symbol)
                    FROM hist_daily
                    WHERE date <= :day AND date >= :floor_day
                    GROUP BY market
                    """
                ),
                {"day": d.isoformat(), "floor_day": floor_day},
            )
        ).all()
        for m, cnt in count_rows:
            if m in totals_by_market:
                totals_by_market[m] = int(cnt)

        sql = """
        WITH recent AS (
            SELECT symbol, market, date, open, high, low, close, volume,
                   ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY date DESC) AS rn
            FROM hist_daily
            WHERE market IN ({placeholders}) AND date <= :day AND date >= :floor_day
        ),
        cur AS (SELECT * FROM recent WHERE rn = 1),
        prev AS (SELECT symbol, close AS prev_close FROM recent WHERE rn = 2)
        SELECT c.symbol, c.market, COALESCE(s.name, c.symbol) AS name,
               COALESCE(s.lot, 100) AS lot, COALESCE(s.sector, '') AS sector,
               c.date, c.open, c.high, c.low, c.close, c.volume,
               COALESCE(p.prev_close, c.open) AS prev_close
        FROM cur c
        LEFT JOIN prev p ON p.symbol = c.symbol
        LEFT JOIN hist_symbols s ON s.symbol = c.symbol
        """.format(placeholders=",".join(f":m{i}" for i in range(len(markets))))
        params = {f"m{i}": m for i, m in enumerate(markets)}
        params["day"] = d.isoformat()
        params["floor_day"] = floor_day
        raw_rows = (await conn.execute(text(sql), params)).all()

    kw = query.strip().upper()
    quotes = []
    for sym, mkt, name, lot, sector, bar_date, op, hi, lo, cl, vol, prev_c in raw_rows:
        if kw and kw not in sym.upper() and kw not in str(name).upper() and kw not in str(sector).upper():
            continue
        prev_val = float(prev_c or op or cl)
        price = float(cl)
        chg = price - prev_val
        chg_pct = (chg / prev_val * 100.0) if prev_val > 0 else 0.0
        volume = int(vol or 0)
        turnover = price * volume
        tradable = bar_date == d.isoformat() and volume > 0
        quotes.append(
            {
                "symbol": sym,
                "code": sym.split(".")[0],
                "name": name,
                "enName": "",
                "market": mkt,
                "currency": CURRENCY[mkt],
                "sector": sector or "历史行情",
                "price": price,
                "prevClose": prev_val,
                "open": float(op),
                "high": float(hi),
                "low": float(lo),
                "change": round(chg, 4),
                "changePercent": round(chg_pct, 2),
                "volume": volume,
                "turnover": round(turnover, 2),
                "marketCap": 0.0,
                "peRatio": 0.0,
                "lotSize": int(lot or DEFAULT_LOT[mkt]),
                "priceLimitPct": None,
                "tPlus": 1 if mkt == "CN" else 0,
                "status": "OPEN" if tradable else "CLOSED",
                "sparkline": [prev_val, float(op), price],
                "updatedAt": bar_date + ("T15:00:00" if mkt == "CN" else "T16:00:00"),
            }
        )

    reverse = order != "asc"
    sort_field = sort if sort in {"turnover", "changePercent", "volume", "marketCap", "price"} else "changePercent"
    quotes.sort(key=lambda item: item[sort_field], reverse=reverse)
    start_idx = max(0, (page - 1) * page_size)
    page_items = quotes[start_idx : start_idx + page_size]

    highlights = None
    if include_highlights and quotes:
        active_pool = [q for q in quotes if q["volume"] > 0] or quotes
        highlights = {
            "gainers": sorted(active_pool, key=lambda q: q["changePercent"], reverse=True)[:3],
            "losers": sorted(active_pool, key=lambda q: q["changePercent"])[:3],
            "active": sorted(active_pool, key=lambda q: q["turnover"], reverse=True)[:3],
        }

    return {
        "market": market,
        "page": page,
        "pageSize": page_size,
        "total": len(quotes),
        "totalsByMarket": totals_by_market,
        "items": page_items,
        "highlights": highlights,
    }


async def store_stats() -> dict:
    """Return summary stats of locally persisted historical daily bars per market."""
    await ensure_schema()
    stats = {m: {"symbols": 0, "bars": 0, "minDate": "", "maxDate": ""} for m in ("CN", "US", "HK")}
    async with history_engine.connect() as conn:
        sym_rows = (
            await conn.execute(
                text(
                    "SELECT market, COUNT(*), MIN(first_date), MAX(last_date) "
                    "FROM hist_symbols GROUP BY market"
                )
            )
        ).all()
        bar_rows = (
            await conn.execute(text("SELECT market, COUNT(*) FROM hist_daily GROUP BY market"))
        ).all()
    for m, cnt, min_d, max_d in sym_rows:
        if m in stats:
            stats[m]["symbols"] = int(cnt or 0)
            stats[m]["minDate"] = min_d or ""
            stats[m]["maxDate"] = max_d or ""
    for m, cnt in bar_rows:
        if m in stats:
            stats[m]["bars"] = int(cnt or 0)
    return stats
