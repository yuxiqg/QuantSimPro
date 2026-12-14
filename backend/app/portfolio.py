from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select

from .core import CURRENCY, FX, SH, D, day, money, now
from .db import Cash, Fill, Flow, MarketSnapshot, Position, Snapshot
from .market import BENCH, BENCH_BY_MARKET
from .trading import available, owned


def pct(change, base):
    return money(change * 100 / base) if base else D(0)


async def valuation(db, user, feed, *, snapshot=False, prefetched=None):
    positions = (await db.scalars(select(Position).filter_by(user_id=user))).all()
    quotes = dict(prefetched or {})
    missing_symbols = [p.symbol for p in positions if p.symbol not in quotes]
    if missing_symbols:
        quotes.update(await feed.batch(missing_symbols))
    accounts = {}
    initial = cash_value = invested = D(0)
    for c in await db.scalars(select(Cash).filter_by(user_id=user)):
        currency = CURRENCY[c.market]
        accounts[c.market] = {
            "currency": currency,
            "market": c.market,
            "available": c.available,
            "frozen": c.frozen,
            "marketValue": D(0),
            "initialCapital": c.initial,
        }
        cash_value += (c.available + c.frozen) * FX[currency]
        initial += c.initial * FX[currency]
    items = []
    midnight = (
        datetime.fromisoformat(day())
        .replace(tzinfo=SH)
        .astimezone(UTC)
        .isoformat()
        .replace("+00:00", "Z")
    )
    today_fills = {}
    for f in await db.scalars(
        select(Fill).filter_by(user_id=user).where(Fill.executed_at >= midnight)
    ):
        today_fills.setdefault(f.symbol, []).append(f)
    for p in positions:
        q = quotes[p.symbol]
        price = q["price"]
        value = money(price * p.quantity)
        currency = CURRENCY[p.market]
        change = value - p.cost
        invested += value * FX[currency]
        accounts[p.market]["marketValue"] += value
        pnl = (price - q["prevClose"]) * p.quantity
        for f in today_fills.get(p.symbol, []):
            sign = 1 if f.side == "BUY" else -1
            pnl += sign * (q["prevClose"] - f.price) * f.quantity - f.fee
        items.append(
            {
                "symbol": p.symbol,
                "name": p.name,
                "market": p.market,
                "currency": currency,
                "quantity": p.quantity,
                "availableQuantity": available(p),
                "frozenQuantity": p.frozen,
                "avgCost": p.cost / p.quantity,
                "currentPrice": price,
                "marketValue": value,
                "unrealizedPnl": money(change),
                "unrealizedPnlPercent": pct(change, p.cost),
                "todayPnl": money(pnl),
            }
        )
    equity = money(cash_value + invested)
    for item in items:
        item["weightPercent"] = pct(item["marketValue"] * FX[item["currency"]], equity)
    previous = await db.scalar(
        select(Snapshot)
        .filter_by(user_id=user)
        .where(Snapshot.date < day())
        .order_by(Snapshot.date.desc())
        .limit(1)
    )
    basis = initial if previous is None else previous.value
    if previous is not None:
        cutoff = datetime.fromisoformat(previous.date).replace(tzinfo=SH) + timedelta(days=1)
        for flow in await db.scalars(
            select(Flow).filter_by(user_id=user, type="DEPOSIT").where(
                Flow.created_at >= cutoff.astimezone(UTC).isoformat().replace("+00:00", "Z")
            )
        ):
            basis += flow.amount * FX[flow.currency]
        basis = money(basis)
    if snapshot:
        today = day()
        missing_bench = [b for b in BENCH_BY_MARKET.values() if b not in quotes]
        if missing_bench and feed is not None:
            quotes.update(await feed.batch(missing_bench, partial=True))
        row = await owned(db, Snapshot, user, date=today)
        if not row:
            row = Snapshot(user_id=user, date=today, value=equity)
            db.add(row)
        row.value = equity
        if BENCH in quotes:
            row.benchmark = quotes[BENCH]["price"]
        snapshots = await db.scalars(select(MarketSnapshot).filter_by(user_id=user, date=today))
        by_market = {s.market: s for s in snapshots}
        for m, acc in accounts.items():
            local_equity = money(acc["available"] + acc["frozen"] + acc["marketValue"])
            m_row = by_market.get(m)
            if not m_row:
                m_row = MarketSnapshot(user_id=user, market=m, date=today, value=local_equity)
                db.add(m_row)
            m_row.value = local_equity
            bench_sym = BENCH_BY_MARKET.get(m)
            if bench_sym and bench_sym in quotes:
                m_row.benchmark = quotes[bench_sym]["price"]
        await db.flush()
    summary = {
        "baseCurrency": "CNY",
        "totalEquityCny": equity,
        "totalCashCny": money(cash_value),
        "totalMarketValueCny": money(invested),
        "initialEquityCny": money(initial),
        "totalPnlCny": money(equity - initial),
        "totalPnlPercent": pct(equity - initial, initial),
        "todayPnlCny": money(equity - basis),
        "todayPnlPercent": pct(equity - basis, basis),
        "accounts": accounts,
        "updatedAt": now(),
    }
    return summary, items


async def curve(db, user, feed, span, market="ALL", *, prefetched=None, overview=False):
    summary, positions = await valuation(db, user, feed, snapshot=True, prefetched=prefetched)
    if market in CURRENCY:
        cur = CURRENCY[market]
        stmt = (
            select(MarketSnapshot)
            .filter_by(user_id=user, market=market)
            .order_by(MarketSnapshot.date)
        )
        benchmark = await db.scalar(
            select(MarketSnapshot.benchmark)
            .filter_by(user_id=user, market=market)
            .where(MarketSnapshot.benchmark.is_not(None))
            .order_by(MarketSnapshot.date)
            .limit(1)
        )
        if span != "ALL":
            cutoff = date.fromisoformat(day()) - timedelta(
                days={"7D": 6, "1M": 29, "3M": 89}[span]
            )
            stmt = stmt.where(MarketSnapshot.date >= cutoff.isoformat())
        deposits = {}
        for flow in await db.scalars(
            select(Flow).filter_by(user_id=user, type="DEPOSIT", currency=cur)
        ):
            on = datetime.fromisoformat(flow.created_at).astimezone(SH).date().isoformat()
            deposits[on] = deposits.get(on, D(0)) + flow.amount
        capital = summary["accounts"][market]["initialCapital"]
    else:
        stmt = select(Snapshot).filter_by(user_id=user).order_by(Snapshot.date)
        benchmark = await db.scalar(
            select(Snapshot.benchmark)
            .filter_by(user_id=user)
            .where(Snapshot.benchmark.is_not(None))
            .order_by(Snapshot.date)
            .limit(1)
        )
        if span != "ALL":
            cutoff = date.fromisoformat(day()) - timedelta(
                days={"7D": 6, "1M": 29, "3M": 89}[span]
            )
            stmt = stmt.where(Snapshot.date >= cutoff.isoformat())
        deposits = {}
        for flow in await db.scalars(select(Flow).filter_by(user_id=user, type="DEPOSIT")):
            on = datetime.fromisoformat(flow.created_at).astimezone(SH).date().isoformat()
            deposits[on] = deposits.get(on, D(0)) + flow.amount * FX[flow.currency]
        capital = summary["initialEquityCny"]
    bases = {}
    snapshots = list(await db.scalars(stmt))
    pending = sorted(deposits.items())
    for point in reversed(snapshots):
        while pending and pending[-1][0] > point.date:
            capital -= pending.pop()[1]
        bases[point.date] = money(capital)
    points = [
        {
            "date": s.date,
            "portfolioValue": s.value,
            "portfolioReturnPct": pct(s.value - bases[s.date], bases[s.date]),
            "benchmarkReturnPct": pct(s.benchmark - benchmark, benchmark)
            if s.benchmark and benchmark
            else 0,
        }
        for s in snapshots
    ]
    if overview:
        return {"portfolio": summary, "positions": positions, "equityCurve": points}
    return points
