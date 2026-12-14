"""Reproducible settlement cases using an isolated SQLite database and fixed input ticks."""

import os
import unittest
from unittest.mock import AsyncMock, patch

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"

from app.auth import Capital, Ticket
from app.core import D, Problem
from app.db import Base, Cash, Position, User, engine, transaction
from app.portfolio import valuation
from app.hub import Hub
from app.trading import available, cancel, fee, initialize, match, owned, place


class Settlement(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.assertEqual(engine.url.database, ":memory:")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with transaction(True) as db:
            self.user = User(
                username="test",
                email="test@example.test",
                username_key="test",
                email_key="test@example.test",
                password_hash="unused",
            )
            db.add(self.user)
            await db.flush()
            await initialize(db, self.user.id, Capital().markets())
        self.us = {
            "symbol": "NVDA.US",
            "name": "NVIDIA",
            "currency": "USD",
            "market": "US",
            "price": D("125"),
            "prevClose": D("123"),
            "priceLimitPct": None,
            "lotSize": 1,
        }
        self.cn = {
            "symbol": "600519.SH",
            "name": "贵州茅台",
            "currency": "CNY",
            "market": "CN",
            "price": D("1500"),
            "prevClose": D("1500"),
            "priceLimitPct": 10,
            "lotSize": 100,
        }

    async def asyncTearDown(self):
        await engine.dispose()

    async def submit(self, q, side, quantity, price=None):
        req = Ticket(
            symbol=q["symbol"],
            side=side,
            quantity=quantity,
            price=price,
            orderType="LIMIT" if price else "MARKET",
        )
        async with transaction(True) as db:
            return await place(db, self.user.id, req, q)

    async def test_poll_skips_unmatched_and_rechecks_cancellation(self):
        first = await self.submit(self.us, "BUY", 10, D("120"))
        second = await self.submit(self.us, "BUY", 10, D("119"))
        feed = AsyncMock()
        hub = Hub(feed)
        feed.batch.return_value = {"NVDA.US": self.us}
        with patch("app.hub.match", wraps=match) as calls:
            await hub.tick()
            calls.assert_not_awaited()

        async def cancel_during_fetch(*args, **kwargs):
            async with transaction(True, self.user.id) as db:
                await cancel(db, self.user.id, first["id"])
            return {"NVDA.US": {**self.us, "price": D("119")}}

        feed.batch.side_effect = cancel_during_fetch
        with patch.object(hub, "filled") as filled:
            await hub.tick()
            filled.assert_called_once()
            self.assertEqual(filled.call_args.args[1]["orderId"], second["id"])
        async with transaction() as db:
            self.assertEqual((await owned(db, Position, self.user.id, symbol="NVDA.US")).quantity, 10)
            self.assertEqual((await owned(db, Cash, self.user.id, market="US")).frozen, D(0))

    async def test_price_improvement_and_duplicate_poll(self):
        record = await self.submit(self.us, "BUY", 10, D("120"))
        quote = {**self.us, "price": D("118.72")}
        async with transaction(True) as db:
            event = await match(db, self.user.id, record["id"], quote)
            self.assertEqual(event["filledPrice"], D("118.72"))
        async with transaction(True) as db:
            self.assertIsNone(await match(db, self.user.id, record["id"], quote))
            cash = await owned(db, Cash, self.user.id, market="US")
            self.assertEqual((cash.available, cash.frozen), (D("48811.80"), D(0)))
            pos = await owned(db, Position, self.user.id, symbol="NVDA.US")
            self.assertEqual(pos.cost, D("1188.20"))
        sell = await self.submit(quote, "SELL", 10, D("128"))
        with self.assertRaises(Problem) as err:
            await self.submit(quote, "SELL", 10)
        self.assertEqual(err.exception.code, "INSUFFICIENT_POSITION")
        async with transaction(True) as db:
            await cancel(db, self.user.id, sell["id"])
            pos = await owned(db, Position, self.user.id, symbol="NVDA.US")
            self.assertEqual(available(pos), 10)
        sell = await self.submit(quote, "SELL", 10, D("128"))
        async with transaction(True) as db:
            await match(db, self.user.id, sell["id"], {**quote, "price": D("130")})
            self.assertIsNone(await owned(db, Position, self.user.id, symbol="NVDA.US"))
            cash = await owned(db, Cash, self.user.id, market="US")
            self.assertEqual(cash.available, D("50110.80"))

    async def test_next_day_and_odd_lot(self):
        with patch("app.trading.day", return_value="2026-12-10"):
            await self.submit(self.cn, "BUY", 100)
        with patch("app.trading.day", return_value="2026-12-11"):
            async with transaction(True) as db:
                pos = await owned(db, Position, self.user.id, symbol="600519.SH")
                self.assertEqual(available(pos), 100)
                pos.quantity = 75  # pre-existing odd-lot position
            with self.assertRaises(Problem):
                await self.submit(self.cn, "SELL", 25)
            # Holding 75 unlocked odd-lot shares plus 100 newly bought T+1 shares still allows clearing all 75 available shares.
            await self.submit(self.cn, "BUY", 100)
            cleared = await self.submit(self.cn, "SELL", 75)
            self.assertEqual(cleared["fee"], D("84.38"))
            async with transaction() as db:
                pos = await owned(db, Position, self.user.id, symbol="600519.SH")
                self.assertEqual((pos.quantity, available(pos)), (100, 0))

    async def test_closed_market(self):
        with (
            patch("app.trading.AFTER_HOURS", False),
            patch("app.trading.status", return_value="CLOSED"),
        ):
            with self.assertRaises(Problem):
                await self.submit(self.us, "BUY", 1)
            limit = await self.submit(self.us, "BUY", 1, D("130"))
            self.assertEqual(limit["status"], "PENDING")
            async with transaction(True) as db:
                self.assertIsNone(await match(db, self.user.id, limit["id"], self.us))
        async with transaction(True) as db:
            self.assertIsNotNone(await match(db, self.user.id, limit["id"], self.us))

    async def test_intraday_cost_and_fees(self):
        q = {**self.cn, "price": D(110), "prevClose": D(100)}
        await self.submit(q, "BUY", 100)
        async with transaction() as db:
            summary, rows = await valuation(db, self.user.id, None, prefetched={q["symbol"]: q})
            self.assertEqual(summary["todayPnlCny"], D(-5))
            self.assertEqual(rows[0]["todayPnl"], D(-5))

    def test_fee_rules(self):
        self.assertEqual(fee("CN", "BUY", D(5), 100), D(5))
        self.assertEqual(fee("US", "SELL", D(5), 400), D(2))
        self.assertEqual(fee("HK", "BUY", D(50), 100), D(8))
        self.assertEqual(fee("HK", "SELL", D(50), 100), D(8))
