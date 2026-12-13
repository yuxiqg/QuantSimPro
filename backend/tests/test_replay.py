"""Replay and funding API tests, with fixed bars and no live user database."""
import os
import unittest
from unittest.mock import patch

import httpx

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ.setdefault("JWT_SECRET", os.urandom(32).hex())

from app import histstore
from app.db import Base, engine
from app.main import app

SYMBOL = "600519.SH"
BARS = [
    ["100", "105", "98", "100", 10000],
    ["98", "102", "93", "97", 10000],
    ["90", "95", "89", "94", 20000],
]


class ReplayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.assertEqual(engine.url.database, ":memory:")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        await histstore.reset_store_for_tests()
        self.addAsyncCleanup(engine.dispose)
        self.api = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/")
        self.addAsyncCleanup(self.api.aclose)
        await self.register("alpha")

    async def register(self, username):
        res = await self.api.post("auth/register", json={
            "username": username, "email": username + "@example.test", "password": "test-only",
            "initialCashCny": 1234, "initialCashUsd": 0, "initialCashHkd": 0,
        })
        self.assertEqual(res.status_code, 201, res.text)
        self.api.headers["Authorization"] = "Bearer " + res.json()["accessToken"]

    async def create(self, minute=False):
        times = (["2024-01-04 14:58", "2024-01-04 14:59", "2024-01-05 09:30"] if minute
                 else ["2024-01-04", "2024-01-05", "2024-01-08"])
        series = {"lot": 100, "name": "demo", "times": times, "bars": BARS}
        with patch("app.replay.history", return_value=series):
            res = await self.api.post("replays", json={
                "symbols": [SYMBOL], "capital": 25000, "interval": "1m" if minute else "1d", "start": "2024-01-04",
            })
        self.assertEqual(res.status_code, 201, res.text)
        self.game = res.json()
        self.url = "replays/" + self.game["id"]

    async def act(self, kind, status=200, **values):
        res = await self.api.post(self.url, json={"version": self.game["version"], "kind": kind, **values})
        self.assertEqual(res.status_code, status, res.text)
        if status == 200:
            self.game = res.json()

    async def test_minute_visibility_and_settlement(self):
        await self.create(minute=True)
        self.assertEqual([b["close"] for b in self.game["stocks"][0]["bars"]], [100])
        await self.act("buy", symbol=SYMBOL, quantity=100)
        await self.act("step")
        self.assertEqual(self.game["clock"], "2024-01-04 14:59")
        self.assertEqual(self.game["stocks"][0]["available"], 0)
        await self.act("sell", 400, symbol=SYMBOL, quantity=100)
        await self.act("step")
        self.assertEqual(self.game["stocks"][0]["available"], 100)
        self.assertTrue(self.game["finished"])
        await self.act("step", 400)
        await self.act("sell", symbol=SYMBOL, quantity=100)
        self.assertEqual(self.game["stocks"][0]["qty"], 0)
        self.assertEqual((await self.api.get(self.url)).json(), self.game)

    async def test_limit_cancel_fill_and_version(self):
        await self.create()
        version = self.game["version"]
        await self.act("buy", symbol=SYMBOL, quantity=100, price=95)
        self.assertLess(self.game["accounts"]["CN"]["available"], 15500)
        self.assertGreater(self.game["accounts"]["CN"]["frozen"], 9500)
        self.assertEqual(self.game["cash"], 25000)
        self.assertEqual(self.game["equity"], 25000)
        await self.act("step", 409, version=version)
        await self.act("cancel", orderId=self.game["pending"][0]["id"])
        self.assertEqual(self.game["accounts"]["CN"]["available"], 25000)
        self.assertEqual(self.game["accounts"]["CN"]["frozen"], 0)
        self.assertEqual(self.game["cash"], 25000)
        await self.act("buy", symbol=SYMBOL, quantity=100, price=92)
        await self.act("step")
        self.assertEqual(len(self.game["pending"]), 1)
        await self.act("step")
        self.assertEqual(self.game["pending"], [])
        self.assertEqual(self.game["events"][0]["price"], 90)
        self.assertEqual(self.game["stocks"][0]["available"], 0)

    async def test_deposits_and_account_isolation(self):
        await self.create()
        await self.act("deposit", 400, amount=-1)
        await self.act("deposit", amount=10.25)
        self.assertEqual(self.game["capital"], 25010.25)
        self.assertEqual(self.game["equity"], 25010.25)
        for amount, status in [(0, 400), (-10, 400), (65.25, 200)]:
            res = await self.api.post("portfolio/deposit", json={"market": "CN", "amount": amount})
            self.assertEqual(res.status_code, status)
        summary = (await self.api.get("portfolio/summary")).json()
        self.assertEqual(summary["accounts"]["CN"]["available"], 1299.25)
        self.assertEqual(summary["totalPnlCny"], 0)
        self.assertEqual(summary["todayPnlCny"], 0)
        self.assertEqual((await self.api.get(self.url)).json(), self.game)
        self.assertEqual(len((await self.api.get("replays")).json()), 1)
        await self.register("beta")
        self.assertEqual((await self.api.get("replays")).json(), [])
        self.assertEqual((await self.api.get(self.url)).status_code, 404)
        await self.act("step", 404)

    async def test_zero_reset_keeps_other_accounts(self):
        await self.create()
        await self.act("buy", symbol=SYMBOL, quantity=100)
        res = await self.api.post("auth/reset-account", json={"initialCashCny": 500000})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["totalEquityCny"], 0)
        self.assertEqual((await self.api.get(self.url)).json(), self.game)
        await self.api.post("portfolio/deposit", json={"market": "CN", "amount": 100})
        await self.act("reset")
        self.assertEqual(self.game["cash"], 0)
        self.assertEqual(self.game["capital"], 0)
        self.assertEqual(self.game["events"], [])
        self.assertEqual(self.game["stocks"][0]["qty"], 0)
        self.assertEqual((await self.api.get("portfolio/summary")).json()["totalEquityCny"], 100)
        await self.act("deposit", amount=777)
        self.assertEqual(self.game["cash"], 777)

    async def test_symbols_and_unfinished_week(self):
        await self.create()
        other = {"name": "second", "lot": 100, "times": ["2024-01-04", "2024-01-05", "2024-01-08"], "bars": BARS}
        with patch("app.replay.history", return_value=other):
            res = await self.api.post(self.url + "/symbols", json={"symbols": ["000001.SZ"]})
        self.game = res.json()["snapshot"]
        self.assertEqual(len(self.game["stocks"]), 2)
        self.assertEqual(len(self.game["stocks"][1]["bars"]), 1)
        await self.act("buy", symbol="000001.SZ", quantity=100)
        path = self.url + "/bars?symbol=000001.SZ&interval=1w"
        week = (await self.api.get(path)).json()
        self.assertEqual([b["close"] for b in week], [100])
        await self.act("step")
        week = (await self.api.get(path)).json()
        self.assertEqual([b["close"] for b in week], [97])
        self.assertEqual(week[0]["volume"], 20000)
        self.assertEqual(week[0]["low"], 93)

    async def test_minute_aggregation_never_uses_later_bars(self):
        await self.create(minute=True)
        path = self.url + "/bars?symbol=600519.SH&interval="
        with patch("app.main.feed.cached", return_value=[]):
            for interval in ("5m", "15m", "1h", "1d", "1w"):
                chart = (await self.api.get(path + interval)).json()
                self.assertEqual([b["close"] for b in chart], [100])
            await self.act("step")
            chart = (await self.api.get(path + "1d")).json()
            self.assertEqual([b["close"] for b in chart], [97])

    async def test_daily_close_preferred_without_revealing_future(self):
        series = {"lot": 100, "name": "demo", "times": ["2024-01-03 14:59", "2024-01-04 09:30", "2024-01-04 09:31"],
                  "bars": BARS, "daily": {"2024-01-03": [100, 110, 90, 103, 100000],
                                           "2024-01-04": [98, 999, 1, 888, 200000]}}
        with patch("app.replay.history", return_value=series):
            res = await self.api.post("replays", json={
                "symbols": [SYMBOL], "capital": 0, "interval": "1m", "start": "2024-01-04",
            })
        game = res.json()
        self.assertEqual(game["stocks"][0]["previous"], 103)
        self.assertNotIn("daily", game["stocks"][0])
        chart = (await self.api.get("replays/" + game["id"] + "/bars?symbol=600519.SH&interval=1d")).json()
        self.assertEqual([b["close"] for b in chart], [103, 97])
        self.assertEqual(chart[-1]["high"], 102)

    async def test_old_minute_requests_offer_daily(self):
        res = await self.api.post("replays", json={
            "symbols": [SYMBOL], "start": "2000-01-01", "capital": 10, "interval": "1m",
        })
        self.assertEqual(res.status_code, 400)
        self.assertIn("日线", res.json()["error"]["message"])

    async def test_delete_replay_and_market_equity_curve(self):
        await self.create()
        self.assertIn("marketCurve", self.game)
        self.assertEqual(self.game["marketCurve"]["CN"]["2024-01-04"], [25000.0, 25000.0])
        self.assertEqual(self.game["marketCurve"]["US"]["2024-01-04"], [0.0, 0.0])

        # Live per-market equity curve tracks CN and US independently in local currency
        await self.api.post("portfolio/deposit", json={"market": "US", "amount": 500})
        with patch("app.main.feed.batch", return_value={}):
            cn_curve = (await self.api.get("portfolio/equity-curve?range=7D&market=CN")).json()
            us_curve = (await self.api.get("portfolio/equity-curve?range=7D&market=US")).json()
        self.assertEqual(cn_curve[-1]["portfolioValue"], 1234.0)
        self.assertEqual(us_curve[-1]["portfolioValue"], 500.0)

        # Another user cannot delete alpha's replay
        alpha_auth = self.api.headers["Authorization"]
        await self.register("gamma")
        self.assertEqual((await self.api.delete(self.url)).status_code, 404)

        # Owner deletes replay cleanly
        self.api.headers["Authorization"] = alpha_auth
        self.assertEqual((await self.api.delete(self.url)).status_code, 204)
        self.assertEqual((await self.api.get(self.url)).status_code, 404)
        self.assertEqual((await self.api.get("replays")).json(), [])

    async def test_local_history_store_powers_replay_catalog_without_future_leak(self):
        # Populate local offline SQLite store with 2 CN stocks and 1 US stock
        await histstore.upsert_daily_bars(
            "000858.SZ",
            "CN",
            [
                ("2024-01-03", 130.0, 132.0, 129.0, 131.0, 50000),
                ("2024-01-04", 131.0, 136.0, 130.5, 135.0, 80000),
                ("2024-01-05", 135.0, 200.0, 134.0, 199.0, 90000),  # future bar on 01-05 must NOT leak at 01-04
            ],
            name="五粮液",
            lot=100,
        )
        await histstore.upsert_daily_bars(
            "600036.SH",
            "CN",
            [
                ("2024-01-03", 30.0, 30.5, 29.8, 30.0, 40000),
                ("2024-01-04", 30.0, 30.2, 29.0, 29.4, 60000),
            ],
            name="招商银行",
            lot=100,
        )
        await histstore.upsert_daily_bars(
            "NVDA.US",
            "US",
            [
                ("2024-01-03", 48.0, 49.0, 47.5, 48.5, 100000),
                ("2024-01-04", 48.5, 50.0, 48.0, 49.8, 120000),
            ],
            name="英伟达",
            lot=1,
        )

        stats = (await self.api.get("history-store/stats")).json()
        self.assertEqual(stats["CN"]["symbols"], 2)
        self.assertEqual(stats["US"]["symbols"], 1)

        await self.create()  # clock is 2024-01-04
        cat = (await self.api.get(self.url + "/catalog?market=CN&highlights=true")).json()
        self.assertEqual(cat["total"], 2)
        syms = [it["symbol"] for it in cat["items"]]
        self.assertEqual(syms, ["000858.SZ", "600036.SH"])
        # Confirm 000858.SZ reflects 2024-01-04 close (135.0), NOT future 2024-01-05 (199.0)
        self.assertEqual(cat["items"][0]["price"], 135.0)
        self.assertEqual(cat["items"][0]["prevClose"], 131.0)
        self.assertIsNotNone(cat["highlights"])

        # Expanding 000858.SZ uses local SQLite store with ZERO upstream network calls
        with patch("app.main.feed.yahoo_bars", side_effect=AssertionError("should not call upstream")), patch(
            "app.main.feed.kline", side_effect=AssertionError("should not call upstream")
        ):
            res = await self.api.post(self.url + "/symbols", json={"symbols": ["000858.SZ"]})
        self.assertEqual(res.status_code, 200, res.text)
        expanded = next(s for s in res.json()["snapshot"]["stocks"] if s["symbol"] == "000858.SZ")
        self.assertEqual(expanded["bars"][-1]["close"], 135.0)
