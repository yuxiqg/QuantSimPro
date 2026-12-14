"""Historical accounts across CN/US/HK. Only completed bars up to the saved clock leave the server."""
import asyncio
import json
import sqlite3
import zlib
from bisect import bisect_left, bisect_right
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from fastapi.encoders import jsonable_encoder
from pydantic import Field
from pydantic_core import to_json
from sqlalchemy import select
from sqlalchemy.orm import undefer

from . import histstore, replay_tape
from .auth import Money, UserID
from .core import CURRENCY, FX, NY, SH, D, Problem, money, now
from .db import Replay, transaction, uid
from .market import DEFAULT, canonical, region
from .schemas import Model
from .trading import fee

MARKETS = ("CN", "US", "HK")
PositiveCash = Annotated[Money, Field(gt=0)]


class Setup(Model):
    symbols: list[str] = Field(min_length=1, max_length=15)
    start: date = Field(ge=date(1900, 1, 1))
    interval: Literal["1d", "1m"]
    capital: Money = D(0)
    initial_cash_cny: Money | None = None
    initial_cash_usd: Money | None = None
    initial_cash_hkd: Money | None = None


class Action(Model):
    version: int = Field(ge=0)
    kind: Literal["step", "buy", "sell", "deposit", "cancel", "reset"]
    symbol: str | None = None
    market: Literal["CN", "US", "HK"] | None = None
    quantity: int = Field(default=0, ge=0, le=1_000_000_000, strict=True)
    price: Annotated[D, Field(gt=0, max_digits=16, decimal_places=6)] | None = None
    amount: PositiveCash | None = None
    order_id: str | None = None


class Expand(Model):
    query: str = Field(default="", max_length=80)
    market: Literal["ALL", "CN", "US", "HK"] = "ALL"
    symbols: list[str] = Field(default_factory=list, max_length=20)
    page: int | None = Field(default=None, ge=1, le=5000)


def reject(message):
    raise Problem("VALIDATION_ERROR", message)


def encode(value):
    return json.dumps(value, default=str, ensure_ascii=False, separators=(",", ":"))


def replay_response(payload, status_code=200):
    """Snapshots already contain JSON primitives except for amounts (Decimal).

    Encode those leaves with FastAPI's rules, without copying every OHLCV dict.
    Persistence uses encode() instead, where exact amounts must remain strings.
    """
    body = json.dumps(payload, default=jsonable_encoder, ensure_ascii=False,
                      allow_nan=False, separators=(",", ":"))
    return Response(body, status_code=status_code, media_type="application/json")


def local_key(timestamp, zone, interval):
    dt = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(seconds=timestamp)
    if interval == "1d":
        return (dt if timestamp % 86400 == 0 else dt.astimezone(zone)).date().isoformat()
    # Minute replay aligns all three markets on Beijing time so CN/HK/US sessions flow continuously.
    return dt.astimezone(SH).strftime("%Y-%m-%d %H:%M")


def normalize(state):
    """Upgrade legacy single-market replay state in-place to unified CN/US/HK accounts."""
    if not isinstance(state.get("cash"), dict):
        old_market = state.get("market") if state.get("market") in MARKETS else "CN"
        old_cash = D(str(state.get("cash", 0)))
        old_cap = D(str(state.get("capital", 0)))
        state["cash"] = {m: (old_cash if m == old_market else D(0)) for m in MARKETS}
        state["capital"] = {m: (old_cap if m == old_market else D(0)) for m in MARKETS}
        rate = float(FX[CURRENCY[old_market]])
        state["curve"] = {
            d: [round(float(v[0]) * rate, 2), round(float(v[1]) * rate, 2)]
            for d, v in state.get("curve", {}).items()
        }
        for e in state.get("events", []):
            if "market" not in e:
                e["market"] = region(e["symbol"]) if e.get("symbol") else old_market
    else:
        state["cash"] = {m: D(str(state["cash"].get(m, 0))) for m in MARKETS}
        state["capital"] = {m: D(str(state["capital"].get(m, 0))) for m in MARKETS}
    state["market"] = "ALL"
    mc = state.get("marketCurve")
    if not isinstance(mc, dict):
        state["marketCurve"] = {m: {} for m in MARKETS}
    else:
        for m in MARKETS:
            mc.setdefault(m, {})
    return state


async def history(feed, symbol, start, interval):
    market = region(symbol)
    zone = NY if market == "US" else SH
    minute = interval == "1m"
    today = datetime.now(SH if minute else zone)
    lower = datetime.combine(start, datetime.min.time(), SH if minute else zone)
    if lower >= today:
        reject("请选择已经开始交易的历史日期")
    if minute and (today.date() - start).days > 30:
        reject("分钟历史通常只覆盖近期交易日，请切换日线或选择更近日期")

    # Fast zero-network path: read daily history directly from local SQLite store when available.
    if not minute:
        try:
            local_series = await histstore.load_replay_series(symbol, start)
            if local_series is not None:
                return local_series
        except Exception:
            pass

    end = min(today, lower + timedelta(days=7)) if minute else today

    async def fetch():
        # Daily series include multi-year warm-up history. Minute providers limit each request to a week.
        begin = lower - timedelta(days=0 if minute else 1825)
        try:
            return await feed.yahoo_bars(
                symbol, interval, 30000, period=(int(begin.timestamp()), int(end.timestamp()))
            )
        except Problem:
            return await feed.kline(symbol, interval, 12000)

    try:
        rows = await feed.cached(("replay", symbol, start, interval), 300, fetch)
    except Problem as exc:
        hint = "请切换日线或更换日期" if minute else "请重试或更换日期"
        raise Problem("UPSTREAM_UNAVAILABLE", f"{symbol} 历史行情暂不可用，{hint}", 503) from exc
    if minute and rows and not any(int(r["time"]) < lower.timestamp() for r in rows):
        async def warmup():
            begin = lower - timedelta(days=7)
            return await feed.yahoo_bars(
                symbol, "1m", 180, period=(int(begin.timestamp()), int(lower.timestamp()))
            )

        try:
            previous = await feed.cached(("replay-warmup", symbol, start), 3600, warmup)
            rows = [r for r in previous if int(r["time"]) < lower.timestamp()] + rows
        except Problem:
            pass
    bars = {}
    tick = D({"CN": ".01", "HK": ".001", "US": ".0001"}[market])
    for row in rows:
        stamp = int(row["time"])
        if stamp > today.timestamp() or min(row[k] for k in ("open", "close", "high", "low")) <= 0:
            continue
        key = local_key(stamp, zone, interval)
        if minute and stamp + 60 > end.timestamp():
            continue
        if not minute and key == today.date().isoformat():
            continue
        bars[key] = [str(max(tick, D(str(row[k])).quantize(tick))) for k in ("open", "high", "low", "close")]
        bars[key].append(int(row["volume"]))
    keys = sorted(bars)
    first = next((i for i, t in enumerate(keys) if t[:10] >= start.isoformat()), len(keys))
    if first == len(keys) or (date.fromisoformat(keys[first][:10]) - start).days > (3 if minute else 12):
        if minute:
            reject(f"{symbol} 所选日期没有可用分钟数据，请切换为日线或选近期交易日")
        reject(f"{symbol} 所选日期附近无历史数据，请检查上市时间或更换日期")
    if minute and keys[first][:10] != start.isoformat() and start.weekday() < 5:
        reject(f"{symbol} 当日分钟数据不完整，请切换日线或更换日期")
    try:
        quote = await feed.quote(symbol)
        name, lot = quote["name"], quote["lotSize"]
    except Problem:
        if market == "HK":
            reject("无法确认港股每手股数，请稍后重试")
        name, lot = symbol, 100 if market == "CN" else 1
    all_keys = keys
    keys = keys[max(0, first - (180 if minute else 1250)):]
    result = {"name": name, "lot": lot, "times": keys, "bars": [bars[t] for t in keys]}
    if not minute and all_keys:
        try:
            await histstore.upsert_daily_bars(
                symbol,
                market,
                [
                    (k, float(bars[k][0]), float(bars[k][1]), float(bars[k][2]), float(bars[k][3]), int(bars[k][4]))
                    for k in all_keys
                ],
                name=name,
                lot=lot,
            )
        except Exception:
            pass
    if minute:
        async def daily_bars():
            since = lower - timedelta(days=900)
            return await feed.yahoo_bars(
                symbol, "1d", 900, period=(int(since.timestamp()), int(end.timestamp()))
            )

        try:
            daily = await feed.cached(("replay-daily", symbol, start), 3600, daily_bars)
            result["daily"] = {
                local_key(int(r["time"]), zone, "1d"): [float(D(str(r[k])).quantize(tick))
                    for k in ("open", "high", "low", "close")] + [int(r["volume"])]
                for r in daily if min(r[k] for k in ("open", "high", "low", "close")) > 0
            }
        except Problem:
            pass
    return result


def storage_tape(state, tape, legacy=None):
    """Keep the smaller representation. Retry an uneconomic index only on expansion."""
    if legacy is None:
        known = tape.keys() == {"series", "times"}
        legacy = zlib.compress(to_json(tape) if known else encode(tape).encode())
    state.pop("compactTape", None)
    # Avoid indexing tiny blobs or rewriting an unknown legacy extension.
    if len(legacy) < 16 * 1024 or tape.keys() != {"series", "times"}:
        return legacy
    packed = replay_tape.pack(tape)
    if len(packed) <= len(legacy):
        return packed
    state["compactTape"] = True
    return legacy


def decode_tape(blob, state=None, **window):
    if state is not None and replay_tape.indexed(blob):
        return replay_tape.read(
            blob, state["clock"], **window,
            session_start=market_midnight if state["interval"] == "1m" else None,
        )
    return json.loads(zlib.decompress(blob))


def unpack(row, **window):
    state = normalize(json.loads(row.state))
    return state, decode_tape(row.tape, state, **window)


def can_seek(db):
    dialect = db.get_bind().dialect
    return (dialect.name == "sqlite" and dialect.driver == "aiosqlite"
            and hasattr(sqlite3.Connection, "blobopen"))


async def read_window(db, row, state, **window):
    """Return visible history plus the original bytes only for legacy upgrades."""
    if not can_seek(db):
        tape = decode_tape(row.tape, state, **window)
        return tape, None if replay_tape.indexed(row.tape) else row.tape

    # The cursor's row factory runs on the existing aiosqlite worker. Open,
    # read and close the BLOB there, within the same transaction as the clock.
    def fetch(cursor, record):
        with cursor.connection.blobopen("replays", "tape", record[0], readonly=True) as blob:
            if replay_tape.indexed(blob):
                return decode_tape(blob, state, **window), None
            legacy = blob[:]
        return decode_tape(legacy), legacy

    connection = await db.connection()
    raw = await connection.get_raw_connection()
    async with raw.driver_connection.execute(
        "SELECT rowid FROM replays WHERE id = ? AND user_id = ?", (row.id, row.user_id)
    ) as cursor:
        cursor.row_factory = fetch
        result = await cursor.fetchone()
    if result is None:
        raise Problem("NOT_FOUND", "未找到该历史存档", 404)
    return result


def current(series, clock):
    index = bisect_right(series["times"], clock) - 1
    if index < 0:
        return None
    return series["times"][index], series["bars"][index]


def frozen_cash(state, market):
    return sum(
        (D(o["reserved"]) for o in state["pending"] if region(o["symbol"]) == market),
        D(0),
    )


def cash_available(state, market):
    return D(state["cash"][market]) - frozen_cash(state, market)


def sellable(state, symbol):
    pos = state["positions"][symbol]
    locked = pos["bought"] if region(symbol) == "CN" and pos["day"] == state["clock"][:10] else 0
    return pos["qty"] - locked - sum(
        o["qty"] for o in state["pending"] if o["symbol"] == symbol and o["side"] == "SELL"
    )


def fill(state, order, price):
    symbol, side, qty = order["symbol"], order["side"], order["qty"]
    market = region(symbol)
    pos = state["positions"][symbol]
    charge = fee(market, side, price, qty)
    gross = money(price * qty)
    delta = (gross if side == "SELL" else -gross) - charge
    if D(state["cash"][market]) + delta < 0:
        reject("可用资金不足")
    state["cash"][market] = D(state["cash"][market]) + delta
    if side == "BUY":
        pos["cost"] = D(pos["cost"]) - delta
        pos["qty"] += qty
        day = state["clock"][:10]
        pos["bought"] = qty + (pos["bought"] if pos["day"] == day else 0)
        pos["day"] = day
    else:
        pos["cost"] = D(pos["cost"]) * (pos["qty"] - qty) / pos["qty"]
        pos["qty"] -= qty
    state["events"].append({
        "time": state["clock"], "symbol": symbol, "market": market, "side": side,
        "id": order["id"], "created": order.get("created", state["clock"]),
        "limit": order.get("limit", True), "requested": order["price"],
        "price": price, "qty": qty, "fee": charge, "amount": delta,
    })


def place(state, tape, action):
    symbol = action.symbol
    if symbol not in tape["series"] or action.quantity <= 0:
        reject("请选择股票并输入正整数股数")
    market = region(symbol)
    series = tape["series"][symbol]
    bar = current(series, state["clock"])
    if not bar or bar[0] != state["clock"] or not bar[1][4]:
        reject("当前时点无有效成交，无法下单")
    price = D(bar[1][3])
    limit = action.price or price
    side, qty = action.kind.upper(), action.quantity
    available = sellable(state, symbol)
    if side == "SELL" and qty > available:
        reject(f"可卖 {available} 股，请检查当日买入和挂单冻结")
    if qty % series["lot"] and not (side == "SELL" and qty == available):
        reject(f"请按每手 {series['lot']} 股下单")
    charge = fee(market, side, limit, qty)
    gross = money(limit * qty)
    reserve = gross + charge if side == "BUY" else max(D(0), charge - gross)
    if reserve > cash_available(state, market):
        reject("可用资金不足，请检查手续费和挂单冻结")
    order = {
        "id": uid(), "side": side, "symbol": symbol, "qty": qty, "price": limit,
        "reserved": reserve, "created": state["clock"], "limit": action.price is not None,
    }
    if (price <= limit if side == "BUY" else price >= limit):
        fill(state, order, price)
    else:
        state["pending"].append(order)


def advance(state, tape):
    times = tape["times"]
    next_index = bisect_right(times, state["clock"])
    if next_index == len(times):
        reject("已到历史数据末尾")
    state["clock"] = times[next_index]
    for order in list(state["pending"]):
        point = current(tape["series"][order["symbol"]], state["clock"])
        if not point or point[0] != state["clock"] or not point[1][4]:
            continue
        bar = point[1]
        op, high, low = map(D, bar[:3])
        limit = D(order["price"])
        buy = order["side"] == "BUY"
        if (low <= limit if buy else high >= limit):
            state["pending"].remove(order)
            fill(state, order, min(op, limit) if buy else max(op, limit))


def total_capital_cny(state):
    return money(sum((D(state["capital"][m]) * FX[CURRENCY[m]] for m in MARKETS), D(0)))


def summary(row, state):
    state = normalize(state)
    return {
        "id": row.id, "version": row.version, "market": "ALL",
        "interval": state["interval"], "start": state["start"], "clock": state["clock"],
        "symbols": list(state["positions"]), "capital": total_capital_cny(state),
    }


def record_value(state, tape):
    equity_by_market = {m: D(state["cash"][m]) for m in MARKETS}
    for symbol, pos in state["positions"].items():
        point = current(tape["series"][symbol], state["clock"])
        if point and pos["qty"]:
            market = region(symbol)
            equity_by_market[market] += money(D(point[1][3]) * pos["qty"])
    equity_cny = sum((equity_by_market[m] * FX[CURRENCY[m]] for m in MARKETS), D(0))
    day_key = state["clock"][:10]
    state.setdefault("curve", {})[day_key] = [float(money(equity_cny)), float(total_capital_cny(state))]
    mc = state.setdefault("marketCurve", {m: {} for m in MARKETS})
    for m in MARKETS:
        mc.setdefault(m, {})[day_key] = [float(money(equity_by_market[m])), float(money(D(state["capital"][m])))]


def aggregate(rows):
    return {"open": float(rows[0][0]), "high": max(float(b[1]) for b in rows),
            "low": min(float(b[2]) for b in rows), "close": float(rows[-1][3]),
            "volume": sum(b[4] for b in rows)}


_CHART_EPOCH = datetime(1970, 1, 1)


def chart_timestamp(local):
    # Chart timestamps encode the wall-clock label as UTC, independent of
    # the host timezone. Stored dates/minutes normally have no tzinfo.
    if local.tzinfo is not None:
        local = local.replace(tzinfo=None)
    return int((local - _CHART_EPOCH).total_seconds())


def chart_rows(series, end, count=1500):
    bars = []
    for i in range(max(0, end - count), end):
        op, hi, lo, cl, vol = series["bars"][i]
        local = datetime.fromisoformat(series["times"][i])
        bars.append({"time": chart_timestamp(local), "open": float(op), "high": float(hi),
                     "low": float(lo), "close": float(cl), "volume": vol})
    return bars


def exchange_time(clock, market):
    at = datetime.fromisoformat(clock).replace(tzinfo=SH)
    return at.astimezone(NY) if market == "US" else at


def session_midnight(local):
    return local.replace(hour=0, minute=0).astimezone(SH).strftime("%Y-%m-%d %H:%M")


def market_midnight(symbol, stamp):
    return session_midnight(exchange_time(stamp, region(symbol)))


def minute_session(series, end, market):
    """Group the last visible session by exchange date, even across Beijing midnight."""
    local = exchange_time(series["times"][end - 1], market)
    midnight = session_midnight(local)
    first = bisect_left(series["times"], midnight, 0, end)
    day = local.date().isoformat()
    prior = max((d for d in series.get("daily", {}) if d < day), default=None)
    previous = series["daily"][prior][3] if prior else (float(series["bars"][first - 1][3]) if first else None)
    return aggregate(series["bars"][first:end]), previous


def snapshot(row, state, tape, *, base=None):
    """With a verified base, only the two append-only logs, curves and bars are sliced.
    All balances, positions, tradability and pending orders remain server-authoritative.
    """
    stocks = []
    mv_by_market = {m: D(0) for m in MARKETS}
    clock = state["clock"]
    for symbol, series in tape["series"].items():
        market = region(symbol)
        end = bisect_right(series["times"], clock)
        pos = state["positions"][symbol]
        count = end - bisect_right(series["times"], base["clock"]) if base else 1500
        bars = chart_rows(series, end, min(count, 1500))
        if state["interval"] == "1m" and end:
            session, previous = minute_session(series, end, market)
        else:
            session = aggregate(series["bars"][end - 1:end]) if end else None
            previous = float(series["bars"][end - 2][3]) if end > 1 else None
        value = money(D(series["bars"][end - 1][3]) * pos["qty"]) if end else D(0)
        mv_by_market[market] += value
        stocks.append({
            "symbol": symbol, "name": series["name"], "market": market, "currency": CURRENCY[market],
            "lot": series["lot"], "previous": previous,
            "session": session,
            "bars": bars, "tradable": bool(end and series["times"][end - 1] == clock and series["bars"][end - 1][4]),
            "qty": pos["qty"], "available": sellable(state, symbol),
            "cost": money(pos["cost"]), "value": value,
        })
    accounts = {}
    total_cash_cny = D(0)
    total_mv_cny = D(0)
    for m in MARKETS:
        cur = CURRENCY[m]
        avail = cash_available(state, m)
        froz = frozen_cash(state, m)
        mv = mv_by_market[m]
        cap = D(state["capital"][m])
        accounts[m] = {
            "market": m, "currency": cur, "available": avail, "frozen": froz,
            "marketValue": mv, "initialCapital": cap,
        }
        total_cash_cny += (avail + froz) * FX[cur]
        total_mv_cny += mv * FX[cur]
    equity_cny = money(total_cash_cny + total_mv_cny)
    events = state["events"]
    cancelled = state.get("cancelled", [])
    curve = state.get("curve", {})
    market_curve = state.get("marketCurve", {m: {} for m in MARKETS})
    if base:
        events = events[base["events"]:]
        cancelled = cancelled[base["cancelled"]:]
        day = clock[:10]
        curve = {day: curve[day]}
        market_curve = {m: {day: market_curve[m][day]} for m in MARKETS}
    return {
        **({"deltaFrom": base} if base else {}),
        **summary(row, state), "stocks": stocks, "finished": clock == tape["times"][-1],
        "currency": "CNY", "cash": money(total_cash_cny), "equity": equity_cny,
        "accounts": accounts,
        "pending": [{**o, "market": region(o["symbol"]), "price": D(o["price"]), "reserved": D(o["reserved"])}
                    for o in state["pending"]],
        "cancelled": [{**o, "market": region(o["symbol"]), "price": D(o["price"]), "reserved": D(o["reserved"])}
                      for o in cancelled],
        "curve": curve,
        "marketCurve": market_curve,
        "events": [{**e, "market": e.get("market") or (region(e["symbol"]) if e.get("symbol") else "CN"),
                    "price": D(e["price"]), "fee": D(e["fee"]), "amount": D(e["amount"]),
                    "requested": D(e.get("requested", e["price"]))}
                   for e in reversed(events)],
    }


async def get_replay(db, user, replay_id, *, with_tape=True):
    stmt = select(Replay).filter_by(id=replay_id, user_id=user)
    if with_tape:
        stmt = stmt.options(undefer(Replay.tape))
    row = await db.scalar(stmt)
    if not row:
        raise Problem("NOT_FOUND", "未找到该历史存档", 404)
    return row


async def chart_at(feed, state, series, symbol, interval):
    """Group only visible bars. A forming week or day must never include its final price."""
    clock = state["clock"]
    market = region(symbol)
    end = bisect_right(series["times"], clock)
    daily = interval in ("1d", "1w")
    minute_mode = state["interval"] == "1m"
    zone = NY if market == "US" else SH
    local_day = exchange_time(clock, market).date().isoformat() if minute_mode else clock[:10]
    day = datetime.fromisoformat(local_day).replace(tzinfo=zone)
    width = {"1m": 1, "5m": 5, "15m": 15, "1h": 60}.get(interval, 1)
    if minute_mode and daily:
        # A US session can span two Beijing dates. Group only the visible
        # minutes before combining them with completed exchange-local days.
        visible = {d: b for d, b in series.get("daily", {}).items() if d < local_day}
        sessions = {}
        for i in range(bisect_left(series["times"], state["start"]), end):
            t = series["times"][i]
            key = exchange_time(t, market).date().isoformat() if market == "US" else t[:10]
            if key not in visible:
                sessions.setdefault(key, []).append(series["bars"][i])
        for key, bars in sessions.items():
            bar = aggregate(bars)
            visible[key] = [bar[k] for k in ("open", "high", "low", "close", "volume")]
    else:
        visible = dict(zip(series["times"][:end], series["bars"][:end]))
    if minute_mode == daily and not (daily and series.get("daily")):
        source = "1d" if daily else interval
        until = day if daily else day + timedelta(days=1)
        since = until - timedelta(days=900 if daily else (6 if width == 1 else 20))

        async def fetch():
            try:
                return await feed.yahoo_bars(symbol, source, 4000, period=(int(since.timestamp()), int(until.timestamp())))
            except Problem:
                return await feed.kline(symbol, source, 4000)

        try:
            rows = await feed.cached(("history-chart", symbol, source, day), 3600, fetch)
        except Problem:
            rows = []
        if daily:
            first = min(visible, default=local_day)
        else:
            visible.clear()
            first = until.date().isoformat()
        for row in rows:
            key = local_key(int(row["time"]), zone, source)
            if since.date().isoformat() <= key[:10] < first:
                visible[key] = [row[k] for k in ("open", "high", "low", "close", "volume")]
        if not daily and not any(t[:10] == clock[:10] for t in visible):
            reject("这一天没有该周期的分时数据，请切换日 K 或周 K")
    groups = {}
    for key in sorted(visible):
        dt = datetime.fromisoformat(key)
        if daily:
            dt = dt.replace(hour=0, minute=0)
            if interval == "1w":
                dt -= timedelta(days=dt.weekday())
        elif minute_mode:
            offset = 30 if width == 60 and market != "HK" else 0
            dt -= timedelta(minutes=(dt.minute - offset) % width)
        groups.setdefault(chart_timestamp(dt), []).append(visible[key])
    return [{"time": t, **aggregate(items)} for t, items in list(groups.items())[-1500:]]


def routes(feed):
    api = APIRouter(prefix="/replays")

    @api.get("")
    async def sessions(user: UserID):
        async with transaction() as db:
            rows = await db.scalars(select(Replay).filter_by(user_id=user).order_by(Replay.updated_at.desc()))
            return [summary(row, json.loads(row.state)) for row in rows]

    @api.post("", status_code=201)
    async def create(req: Setup, user: UserID):
        symbols = list(dict.fromkeys(canonical(s) for s in req.symbols))
        fetched = await asyncio.gather(
            *(history(feed, s, req.start, req.interval) for s in symbols),
            return_exceptions=True,
        )
        series = {s: item for s, item in zip(symbols, fetched) if not isinstance(item, Exception)}
        if not series:
            first_err = next((item for item in fetched if isinstance(item, Exception)), None)
            if isinstance(first_err, Problem):
                raise first_err
            reject("没有可用的历史 K 线，请选择更早的日期或切换周期")
        times = sorted({t for item in series.values() for t in item["times"] if t[:10] >= req.start.isoformat()})
        if not times:
            reject("没有可用的历史 K 线，请选择更早的日期或切换周期")
        capitals = {
            "CN": req.initial_cash_cny if req.initial_cash_cny is not None else req.capital,
            "US": req.initial_cash_usd if req.initial_cash_usd is not None else D(0),
            "HK": req.initial_cash_hkd if req.initial_cash_hkd is not None else D(0),
        }
        tape = {"series": series, "times": times}
        state = {
            "market": "ALL", "start": req.start.isoformat(), "clock": times[0], "interval": req.interval,
            "cash": dict(capitals), "capital": dict(capitals), "events": [], "pending": [],
            "positions": {s: {"qty": 0, "cost": 0, "bought": 0, "day": ""} for s in series},
        }
        record_value(state, tape)
        blob = storage_tape(state, tape)
        row = Replay(user_id=user, state=encode(state), tape=blob)
        async with transaction(True, user) as db:
            db.add(row)
            await db.flush()
        return replay_response(snapshot(row, state, tape), status_code=201)

    @api.get("/{replay_id}")
    async def resume(replay_id: str, user: UserID):
        async with transaction() as db:
            row = await get_replay(db, user, replay_id)
        return replay_response(snapshot(row, *unpack(row)))

    @api.delete("/{replay_id}", status_code=204)
    async def remove(replay_id: str, user: UserID):
        async with transaction(True, user) as db:
            row = await get_replay(db, user, replay_id, with_tape=False)
            await db.delete(row)

    @api.get("/{replay_id}/catalog")
    async def catalog(
        replay_id: str,
        user: UserID,
        market: Literal["ALL", "CN", "US", "HK"] = "ALL",
        sort: Literal["turnover", "changePercent", "volume", "marketCap", "price"] = "changePercent",
        order: Literal["asc", "desc"] = "desc",
        page: Annotated[int, Query(ge=1)] = 1,
        pageSize: Annotated[int, Query(ge=1, le=100)] = 50,
        highlights: bool = False,
        q: Annotated[str, Query(max_length=80)] = "",
    ):
        options = dict(query=q, sort=sort, order=order, page=page,
                       page_size=pageSize, include_highlights=highlights)
        # Keep the fallback in the same read snapshot as the universe. A
        # concurrent expansion can change the tape without advancing version.
        async with transaction() as db:
            # SQLite's explicit BEGIN pins the snapshot. Other engines may
            # default to READ COMMITTED, so fetch state and tape together.
            row = await get_replay(db, user, replay_id, with_tape=not can_seek(db))
            state = json.loads(row.state)
            clock = state["clock"]
            as_of_day = clock[:10]
            minute = state["interval"] == "1m"
            if not minute:
                local_page = await histstore.cross_section(market, as_of_day, **options)
                # Every loaded symbol has a position. Filtering can only reduce this count.
                upper = sum(market == "ALL" or region(s) == market for s in state["positions"])
                if local_page["total"] and local_page["total"] >= upper:
                    return replay_response(local_page)
            tape, _ = await read_window(db, row, state, limit=30, include_timeline=False)

        # Build quotes for symbols already loaded inside the replay tape as fallback/overlay.
        tape_quotes = {}
        totals_tape = {"CN": 0, "US": 0, "HK": 0}
        kw = q.strip().upper()
        for sym, series in tape["series"].items():
            mkt = region(sym)
            end = bisect_right(series["times"], clock)
            if end <= 0:
                continue
            totals_tape[mkt] += 1
            # Minute overlays must be merged before filtering, counts and ranking.
            if not minute:
                if market != "ALL" and mkt != market:
                    continue
                if kw and kw not in sym.upper() and kw not in str(series.get("name", "")).upper():
                    continue
            bar = series["bars"][end - 1]
            cl = float(bar[3])
            if minute:
                session, prev_c = minute_session(series, end, mkt)
                op, hi, lo, vol = session["open"], session["high"], session["low"], session["volume"]
                updated_at = series["times"][end - 1].replace(" ", "T") + ":00"
            else:
                op, hi, lo, vol = float(bar[0]), float(bar[1]), float(bar[2]), int(bar[4])
                prev_c = float(series["bars"][end - 2][3]) if end > 1 else op
                updated_at = as_of_day + ("T15:00:00" if mkt == "CN" else "T16:00:00")
            chg = cl - (prev_c or op)
            chg_pct = (chg / prev_c * 100.0) if prev_c else 0.0
            tradable = series["times"][end - 1] == clock and int(bar[4]) > 0
            tape_quotes[sym] = {
                "symbol": sym,
                "code": sym.split(".")[0],
                "name": series.get("name") or sym,
                "enName": "",
                "market": mkt,
                "currency": CURRENCY[mkt],
                "sector": "历史行情",
                "price": cl,
                "prevClose": prev_c,
                "open": op,
                "high": hi,
                "low": lo,
                "change": round(chg, 4),
                "changePercent": round(chg_pct, 2),
                "volume": vol,
                "turnover": round(cl * vol, 2),
                "marketCap": 0.0,
                "peRatio": 0.0,
                "lotSize": int(series.get("lot") or (1 if mkt == "US" else 100)),
                "priceLimitPct": None,
                "tPlus": 1 if mkt == "CN" else 0,
                "status": "OPEN" if tradable else "CLOSED",
                "sparkline": [float(b[3]) for b in series["bars"][max(0, end - 30) : end]],
                "updatedAt": updated_at,
            }

        if minute:
            return replay_response(await histstore.cross_section(
                market, as_of_day, minute_at=exchange_time(clock, "CN"),
                minute_quotes=tape_quotes, **options,
            ))
        if local_page["total"] and local_page["total"] >= len(tape_quotes):
            return replay_response(local_page)

        rows = list(tape_quotes.values())
        reverse = order != "asc"
        rows.sort(key=lambda item: item[sort], reverse=reverse)
        start_i = (page - 1) * pageSize
        hl = None
        if highlights and rows:
            pool = [r for r in rows if r["volume"] > 0] or rows
            hl = {
                "gainers": sorted(pool, key=lambda r: r["changePercent"], reverse=True)[:3],
                "losers": sorted(pool, key=lambda r: r["changePercent"])[:3],
                "active": sorted(pool, key=lambda r: r["turnover"], reverse=True)[:3],
            }
        return replay_response({
            "market": market,
            "page": page,
            "pageSize": pageSize,
            "total": len(rows),
            "totalsByMarket": {
                m: max(totals_tape[m], local_page["totalsByMarket"].get(m, 0))
                for m in MARKETS
            },
            "items": rows[start_i : start_i + pageSize],
            "highlights": hl,
        })

    @api.post("/{replay_id}/symbols")
    async def expand(replay_id: str, req: Expand, user: UserID):
        # Never hold the account write transaction while querying external feeds.
        async with transaction() as db:
            original = await get_replay(db, user, replay_id, with_tape=False)
            initial = normalize(json.loads(original.state))
        target_market = req.market
        if req.query.strip():
            local_hits = await histstore.cross_section(
                target_market,
                initial["clock"][:10],
                minute_at=exchange_time(initial["clock"], "CN") if initial["interval"] == "1m" else None,
                query=req.query.strip(),
                page=1,
                page_size=12,
            )
            candidates = [q["symbol"] for q in local_hits["items"]]
            if not candidates:
                candidates = [q["symbol"] for q in await feed.search(req.query, target_market)][:6]
        elif req.page is not None:
            if target_market == "ALL":
                pages = await asyncio.gather(
                    *(feed.directory_page(m, req.page) for m in MARKETS),
                    return_exceptions=True,
                )
                candidates = [s for chunk in pages if not isinstance(chunk, Exception) for s in chunk[:6]]
            else:
                candidates = await feed.directory_page(target_market, req.page)
        else:
            candidates = [canonical(s) for s in req.symbols] if req.symbols else DEFAULT
        symbols = [
            s for s in dict.fromkeys(candidates)
            if (target_market == "ALL" or region(s) == target_market) and s not in initial["positions"]
        ]
        date_at = date.fromisoformat(initial["clock"][:10])
        start = date.fromisoformat(initial["start"]) if initial["interval"] == "1m" else date_at
        results = await asyncio.gather(
            *(history(feed, s, start, initial["interval"]) for s in symbols),
            return_exceptions=True,
        )
        async with transaction(True, user) as db:
            row = await get_replay(db, user, replay_id)
            # Expansion rewrites history, so it must include all future bars.
            state = normalize(json.loads(row.state))
            tape = decode_tape(row.tape)
            added = False
            for symbol, item in zip(symbols, results):
                if (isinstance(item, Exception) or symbol in state["positions"]
                        or not current(item, state["clock"])):
                    continue
                state["positions"][symbol] = {"qty": 0, "cost": 0, "bought": 0, "day": ""}
                tape["series"][symbol] = item
                added = True
            if added:
                times = {t for item in tape["series"].values() for t in item["times"] if t > state["clock"]}
                tape["times"] = sorted(set(tape["times"]) | times)
                row.tape = storage_tape(state, tape)
                row.state = encode(state)
        result = snapshot(row, state, tape)
        return replay_response({"snapshot": result, "matches": [s for s in candidates if s in state["positions"]]})

    @api.get("/{replay_id}/bars")
    async def chart(replay_id: str, symbol: str, interval: Literal["1m", "5m", "15m", "1h", "1d", "1w"], user: UserID):
        async with transaction() as db:
            row = await get_replay(db, user, replay_id, with_tape=not can_seek(db))
            state = normalize(json.loads(row.state))
            tape, _ = await read_window(db, row, state, symbol=symbol, limit=None, include_timeline=False)
        if symbol not in tape["series"]:
            reject("请先选择已加载的历史股票")
        return replay_response(await chart_at(feed, state, tape["series"][symbol], symbol, interval))

    @api.post("/{replay_id}")
    async def act(replay_id: str, req: Action, user: UserID, deltaFrom: str | None = None):
        async with transaction(True, user) as db:
            row = await get_replay(db, user, replay_id, with_tape=not can_seek(db))
            if req.version != row.version:
                raise Problem("STALE", "历史进度已更新，请重新打开存档", 409)
            state = normalize(json.loads(row.state))
            base = None
            if req.kind != "reset" and deltaFrom == state["clock"]:
                base = {"version": row.version, "clock": state["clock"],
                        "events": len(state["events"]), "cancelled": len(state.get("cancelled", []))}
            tape, legacy = await read_window(db, row, state, step=req.kind == "step", limit=2 if base else 1500)
            if req.kind == "reset":
                state.update(
                    cash={m: D(0) for m in MARKETS},
                    capital={m: D(0) for m in MARKETS},
                    events=[], pending=[], cancelled=[], curve={},
                    marketCurve={m: {} for m in MARKETS},
                )
                for pos in state["positions"].values():
                    pos.update(qty=0, cost=0, bought=0, day="")
            elif req.kind == "step":
                advance(state, tape)
                # Upgrade only with a successful write, under the same lock/version.
                if legacy is not None and not state.get("compactTape"):
                    packed = storage_tape(state, tape, legacy)
                    if packed is not legacy:
                        row.tape = packed
            elif req.kind == "deposit":
                if req.amount is None:
                    reject("请输入充值金额")
                m = req.market or "CN"
                state["cash"][m] = D(state["cash"][m]) + req.amount
                state["capital"][m] = D(state["capital"][m]) + req.amount
                state["events"].append({
                    "time": state["clock"], "side": "DEPOSIT", "symbol": "", "market": m,
                    "price": 0, "qty": 0, "amount": req.amount, "fee": 0,
                })
            elif req.kind == "cancel":
                pending = [o for o in state["pending"] if o["id"] != req.order_id]
                if len(pending) == len(state["pending"]):
                    reject("此挂单已成交或已撤销")
                cancelled = next(o for o in state["pending"] if o["id"] == req.order_id)
                state.setdefault("cancelled", []).append({**cancelled, "time": state["clock"]})
                state["pending"] = pending
            else:
                place(state, tape, req)
            record_value(state, tape)
            row.state = encode(state)
            row.version += 1
            row.updated_at = now()
        return replay_response(snapshot(row, state, tape, base=base))

    return api
