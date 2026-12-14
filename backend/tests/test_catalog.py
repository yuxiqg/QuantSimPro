import asyncio
import unittest
from time import monotonic
from unittest.mock import AsyncMock

from app.market import Market


class Catalog(unittest.TestCase):
    def setUp(self):
        # Exercise ranking without making any external requests.
        self.feed = Market.__new__(Market)
        self.feed.memo = {}
        self.feed.cache = {}

    def test_concurrent_cache_misses_and_recovery(self):
        async def run():
            gate = asyncio.Event()
            fetch = AsyncMock(side_effect=gate.wait)

            def request():
                return asyncio.create_task(self.feed.cached("page", 30, fetch))

            producer, cancelled, other = request(), request(), request()
            await asyncio.sleep(0)
            cancelled.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await cancelled
            gate.set()
            self.assertEqual(await asyncio.gather(producer, other, request()), [True] * 3)
            fetch.assert_awaited_once()

            self.feed.memo["page"] = (0, "stale")
            gate.clear()
            producer, other = request(), request()
            await asyncio.sleep(0)
            producer.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await producer
            gate.set()
            self.assertTrue(await other)
            self.assertEqual(fetch.await_count, 3)

            async def fail():
                await asyncio.sleep(0)
                raise TimeoutError

            self.feed.memo.clear()
            fetch = AsyncMock(side_effect=fail)
            errors = await asyncio.gather(request(), request(), return_exceptions=True)
            self.assertTrue(all(isinstance(exc, TimeoutError) for exc in errors))
            fetch.assert_awaited_once()
            self.assertNotIn("page", self.feed.memo)
            fetch = AsyncMock(return_value=None)
            self.assertIsNone(await request())
            self.assertIsNone(await request())
            fetch.assert_awaited_once()

        asyncio.run(asyncio.wait_for(run(), 3))

    def test_only_fresh_batches_bypass_busy_lock(self):
        async def run():
            self.feed.lock = asyncio.Lock()
            quote = {"price": 100}
            self.feed.cache["A"] = (monotonic() + 10, quote, {})
            self.feed.cache["B"] = (0, {}, {})
            async with self.feed.lock:
                result = await asyncio.wait_for(self.feed.batch(["A", "A"]), 1)
                self.assertEqual(result, {"A": quote})
                pending = asyncio.create_task(self.feed.batch(["A", "B"]))
                await asyncio.sleep(0)
                self.assertFalse(pending.done())
                self.feed.cache["B"] = (monotonic() + 10, quote, {})
            self.assertEqual(await pending, {"A": quote, "B": quote})

        asyncio.run(run())

    def test_complete_global_order(self):
        counts = {"CN": 5582, "US": 18522, "HK": 2472}
        self.feed.market_counts = AsyncMock(return_value=counts)
        data = {
            m: [{"symbol": f"{m}{i}", "changePercent": i // 3} for i in range(n)]
            for m, n in counts.items()
        }

        async def fake_page(market, sort, order, page, size):
            self.assertLessEqual(size, {"CN": 100, "US": 20, "HK": 60}[market])
            return data[market][(page - 1) * size:page * size]

        self.feed._catalog_market_page = fake_page

        async def run():
            for direction in ("asc", "desc"):
                expected = []
                for m in sorted(counts):
                    data[m].sort(key=lambda q: q["changePercent"], reverse=direction == "desc")
                    expected.extend(data[m])
                expected.sort(key=lambda q: q["changePercent"], reverse=direction == "desc")
                for page in range(1, 533):
                    result = await self.feed.catalog(page=page, order=direction)
                    self.assertEqual(result["total"], 26576)
                    self.assertEqual(result["items"], expected[(page - 1) * 50:page * 50])
                single = await self.feed.catalog(market="US", page=3, order=direction)
                self.assertEqual(single["items"], data["US"][100:150])
                for size in (1, 2, 37, 100):
                    result = await self.feed.catalog(page=4, page_size=size, order=direction)
                    self.assertEqual(result["items"], expected[3 * size:4 * size])

        asyncio.run(run())

    def test_sort_sources(self):
        async def run():
            for market, sort, field, code in (
                ("US", "turnover", "f6", "TEST"), ("HK", "marketCap", "f20", "00700"),
            ):
                row = {f"f{i}": 1 for i in range(2, 21)}
                row.update(f12=code, f14="Example", f20=500, f6=15)
                self.feed.json = AsyncMock(return_value={"data": {"total": 1, "diff": [row]}})
                result = await self.feed._catalog_market_page(market, sort, "desc", 1, 20)
                self.assertEqual(self.feed.json.await_args.args[1]["fid"], field)
                self.assertEqual(result[0][sort], row[field])

        asyncio.run(run())
