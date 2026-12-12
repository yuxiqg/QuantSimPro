import asyncio
import unittest
from unittest.mock import AsyncMock

from app.market import Market


class Catalog(unittest.TestCase):
    def setUp(self):
        # Exercise ranking without making any external requests.
        self.feed = Market.__new__(Market)
        self.feed.memo = {}
        self.feed.cache = {}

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
