"""Replay and funding API tests, with fixed bars and no live user database."""
import json
import os
import random
import sqlite3
import unittest
import zlib
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import patch

import httpx
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.orm import undefer

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ["HISTORY_DB_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ.setdefault("JWT_SECRET", os.urandom(32).hex())

from app import histstore, replay, replay_tape
from app.core import SH
from app.db import Base, Replay, engine, transaction
from app.main import app, feed

SYMBOL = "600519.SH"
BARS = [
    ["100", "105", "98", "100", 10000],
    ["98", "102", "93", "97", 10000],
    ["90", "95", "89", "94", 20000],
]


def long_series(count, minute=False):
    rng = random.Random(42)
    step = timedelta(minutes=1) if minute else timedelta(days=1)
    start = datetime(2024, 1, 4, 22, 30) if minute else datetime(2020, 1, 1)
    times = [(start + step * i).isoformat(" ", timespec="minutes")[:16 if minute else 10]
             for i in range(count)]
    bars = [[str(rng.randint(100, 10000)) for _ in range(4)] + [rng.randint(1, 1000000)]
            for _ in times]
    return {"name": "test", "lot": 100, "times": times, "bars": bars}


class TapeTests(unittest.TestCase):
    def test_seek_verifies_directory_and_read_pages_and_supports_old_indexes(self):
        series = long_series(3000)
        tape = {"times": series["times"], "series": {SYMBOL: series}}
        data = replay_tape.pack(tape)
        footer = replay_tape._FOOTER
        size, _, magic = footer.unpack_from(data, -footer.size)
        start = len(data) - size - footer.size
        decoder = zlib.decompressobj()
        directory = json.loads(decoder.decompress(data[start:-footer.size]))
        price_offset = directory[2][SYMBOL][-1][0]
        # A P2 directory ends exactly at the end of its compressed JSON.
        payload = data[:start + size - len(decoder.unused_data)]
        p2 = payload + footer.pack(len(payload) - start, zlib.crc32(payload), magic)

        class Reader:
            def __init__(self, source):
                self.source = source
                self.bytes_read = 0

            def __len__(self):
                return len(self.source)

            def __getitem__(self, sl):
                chunk = self.source[sl]
                self.bytes_read += len(chunk)
                return chunk

        def step(blob):
            return replay_tape.read(blob, series["times"][30], step=True, limit=2)

        reader = Reader(data)
        self.assertEqual(step(reader), step(Reader(p2)))
        self.assertLess(reader.bytes_read, len(data) // 2)
        self.assertEqual(json.loads(zlib.decompress(p2)), tape)
        for pos in (price_offset, len(data) - footer.size - 1):
            damaged = bytearray(data)
            damaged[pos] ^= 1
            with self.assertRaises(ValueError):
                step(Reader(damaged))

    def test_size_guard_preserves_legacy_data(self):
        series = long_series(3000)
        tape = {"times": series["times"], "series": {SYMBOL: series}}
        legacy = zlib.compress(replay.encode(tape).encode())
        state = {}
        with patch.object(replay_tape, "pack", return_value=legacy + b"larger"):
            self.assertEqual(replay.storage_tape(state, tape, legacy), legacy)
        self.assertTrue(state["compactTape"])
        tape["extra"] = "preserve"
        self.assertEqual(replay.decode_tape(replay.storage_tape(state, tape)), tape)

    def test_index_matches_legacy_at_boundaries_and_rejects_damage(self):
        series = long_series(2100)
        times = series["times"]
        tape = {"series": {SYMBOL: series, "B.US": {**series, "times": times[300:],
                "bars": series["bars"][300:]}}, "times": times}
        blob = replay_tape.pack(tape)
        self.assertEqual(json.loads(zlib.decompress(blob)), tape)
        for i in (0, 254, 255, 256, 298, 299, 512, 1499, 1500, 2047, 2099):
            state = {"clock": times[i], "interval": "1d"}
            for limit in (2, 30, 1500):
                view = replay.decode_tape(blob, state, step=True, limit=limit)
                for sym, old in tape["series"].items():
                    new = view["series"][sym]
                    end = min(i + 2, len(times))
                    stop = max(0, end - (300 if sym == "B.US" else 0))
                    for key in ("times", "bars"):
                        self.assertEqual(new[key][-limit:], old[key][max(0, stop - limit):stop])
                    self.assertLessEqual(len(new["bars"]), limit + 255)
        one = replay.decode_tape(blob, state, symbol=SYMBOL, limit=None)
        self.assertEqual(one["series"], {SYMBOL: series})
        damaged = bytearray(blob)
        damaged[len(blob) // 2] ^= 1
        with self.assertRaises(ValueError):
            replay.decode_tape(bytes(damaged), state)

    def test_minutes_across_midnight_keep_whole_session_and_previous_close(self):
        series = long_series(3200, minute=True)
        times = series["times"]
        tape = {"times": times, "series": {"AAPL.US": series}}
        for daily in ({}, {"2024-01-03": [90, 100, 80, 99, 1], "2024-01-05": [1, 2, 1, 999, 1]}):
            series["daily"] = daily
            blob = replay_tape.pack(tape)
            for i in (89, 255, 389, 1023, 1500, 1791, 3071):
                state = {"interval": "1m", "clock": times[i]}
                part = replay.decode_tape(blob, state, step=True, limit=2)["series"]["AAPL.US"]
                self.assertEqual(part["times"][-1], times[i + 1])
                self.assertEqual(replay.minute_session(part, len(part["times"]), "US"),
                                 replay.minute_session(series, i + 2, "US"))


class ReplayWireTests(unittest.TestCase):
    def test_chart_labels_match_previous_utc_encoding(self):
        for label in ("1900-01-01", "1969-12-31 23:59:59.50", "1970-01-01", "2024-02-29",
                      "2024-11-03 01:30", "2024-01-05 00:01+08:00", "2026-12-12T22:30:00Z"):
            local = datetime.fromisoformat(label)
            self.assertEqual(replay.chart_timestamp(local), int(local.replace(tzinfo=UTC).timestamp()))

    def test_encoder_matches_fastapi_without_changing_save_format(self):
        payload = {"stocks": [{"name": "测试", "bars": [{"close": 3.25, "volume": 42}]}],
                   "amounts": [Decimal("12"), Decimal("1E+5"), Decimal("0.000001"),
                               Decimal("99999999999999.99"), Decimal("-0.00")],
                   "previous": None, "finished": False}
        original = JSONResponse(jsonable_encoder(payload), status_code=201)
        encoded = replay.replay_response(payload, status_code=201)
        self.assertEqual(encoded.body, original.body)
        self.assertEqual(encoded.headers, original.headers)
        self.assertEqual(encoded.status_code, original.status_code)
        self.assertIn('"99999999999999.99"', replay.encode(payload))
        for value in (float("nan"), float("inf"), Decimal("-Infinity")):
            with self.assertRaises(ValueError):
                replay.replay_response({"price": value})

    def test_exchange_cutoffs_at_close_and_dst(self):
        for market, before, closed, day in [
            ("CN", "2024-01-04 14:59", "2024-01-04 15:00", "2024-01-04"),
            ("HK", "2024-01-04 15:59", "2024-01-04 16:00", "2024-01-04"),
            ("US", "2024-01-05 04:59", "2024-01-05 05:00", "2024-01-04"),
            ("US", "2024-07-10 03:59", "2024-07-10 04:00", "2024-07-09"),
            ("US", "2024-07-04 00:59", "2024-07-04 01:00", "2024-07-03"),
        ]:
            with self.subTest(market=market, day=day):
                earlier = datetime.fromisoformat(before).replace(tzinfo=SH)
                at_close = datetime.fromisoformat(closed).replace(tzinfo=SH)
                self.assertLess(histstore._daily_cutoff(market, earlier)[0].isoformat(), day)
                self.assertEqual(histstore._daily_cutoff(market, at_close)[0].isoformat(), day)


class ReplayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.assertEqual(engine.url.database, ":memory:")
        self.assertEqual(histstore.history_engine.url.database, ":memory:")
        self.addAsyncCleanup(histstore.dispose_history_engine)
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

    async def test_deltas_match_full_snapshots_and_reset(self):
        await self.create(minute=True)
        for kind in ("buy", "cancel", "buy", "step", "step", "deposit", "reset"):
            base = self.game
            params = {"kind": kind, "version": base["version"]}
            if kind == "buy":
                params.update(symbol=SYMBOL, quantity=100, price=95)
            elif kind == "cancel":
                params.update(orderId=base["pending"][0]["id"])
            elif kind == "deposit":
                params.update(amount=1.25, market="US")
            resp = await self.api.post(self.url, params={"deltaFrom": base["clock"]}, json=params)
            self.assertEqual(resp.status_code, 200, resp.text)
            next_game = resp.json()
            if kind != "reset":
                self.assertEqual(next_game.pop("deltaFrom"), {
                    "version": base["version"], "clock": base["clock"],
                    "events": len(base["events"]), "cancelled": len(base["cancelled"]),
                })
                for before, stock in zip(base["stocks"], next_game["stocks"]):
                    self.assertEqual(len(stock["bars"]), int(kind == "step"))
                    stock["bars"] = (before["bars"] + stock["bars"])[-1500:]
                next_game["events"] += base["events"]
                next_game["cancelled"] = base["cancelled"] + next_game["cancelled"]
                next_game["curve"] = {**base["curve"], **next_game["curve"]}
                for m, values in next_game["marketCurve"].items():
                    next_game["marketCurve"][m] = {**base["marketCurve"][m], **values}
            self.assertEqual(next_game, (await self.api.get(self.url)).json())
            self.game = next_game
        self.assertNotIn("deltaFrom", self.game)
        self.assertEqual(self.game["events"], [])

    async def test_legacy_upgrade_is_atomic_and_new_steps_use_index(self):
        series = long_series(3000)
        with patch("app.replay.history", return_value=series):
            res = await self.api.post("replays", json={
                "symbols": [SYMBOL], "interval": "1d", "start": "2024-01-04",
            })
        self.assertEqual(res.status_code, 201, res.text)
        self.game = res.json()
        self.url = "replays/" + self.game["id"]
        async with transaction(True) as db:
            row = await db.scalar(select(Replay).options(undefer(Replay.tape)))
            full = replay.decode_tape(row.tape)
            legacy = zlib.compress(replay.encode(full).encode())
            row.tape = legacy
        with patch.object(replay_tape, "pack", wraps=replay_tape.pack) as pack:
            await self.act("step", 409, version=42)
            pack.assert_not_called()
            await self.act("step")
            pack.assert_called_once()
        async with transaction() as db:
            blob = await db.scalar(select(Replay.tape))
        self.assertLessEqual(len(blob), len(legacy))
        self.assertTrue(replay_tape.indexed(blob))
        self.assertEqual(replay.decode_tape(blob), full)
        with patch.object(replay_tape, "read", wraps=replay_tape.read) as read:
            await self.act("step")
            read.assert_called_once()
        self.assertEqual(self.game, (await self.api.get(self.url)).json())
        end = series["times"].index(self.game["clock"]) + 1
        self.assertEqual(self.game["stocks"][0]["bars"], replay.chart_rows(series, end))

    async def test_delta_clock_mismatch_and_stale_write(self):
        await self.create()
        params = {"deltaFrom": "1999-01-01"}
        action = {"kind": "step", "version": self.game["version"]}
        full = (await self.api.post(self.url, params=params, json=action)).json()
        self.assertEqual(full, (await self.api.get(self.url)).json())
        self.assertEqual(len(full["stocks"][0]["bars"]), 2)
        self.assertEqual((await self.api.post(self.url, params=params, json=action)).status_code, 409)

    @unittest.skipUnless(hasattr(sqlite3.Connection, "blobopen"), "SQLite incremental BLOB support")
    async def test_blob_read_failure_keeps_saved_clock_and_version(self):
        await self.create()
        series = long_series(3000)
        tape = {"times": series["times"], "series": {SYMBOL: series}}
        damaged = bytearray(replay_tape.pack(tape))
        damaged[0] ^= 1  # First page includes the symbol metadata.
        async with transaction(True) as db:
            row = await db.get(Replay, self.game["id"])
            row.tape = bytes(damaged)
            before = row.state, row.version
        with self.assertRaisesRegex(ValueError, "Damaged replay history"):
            await self.act("step")
        async with transaction() as db:
            row = await db.get(Replay, self.game["id"])
            self.assertEqual((row.state, row.version), before)

    async def test_daily_catalog_decodes_tape_only_when_needed(self):
        await self.create()
        await histstore.upsert_daily_bars("000001.SZ", "CN", [("2024-01-04", 10, 11, 9, 11, 100)])
        with patch.object(replay, "decode_tape", wraps=replay.decode_tape) as decode:
            page = (await self.api.get(self.url + "/catalog?market=CN")).json()
            self.assertEqual(page["items"][0]["symbol"], "000001.SZ")
            decode.assert_not_called()
            fallback = (await self.api.get(self.url + "/catalog?q=demo")).json()
            self.assertEqual(fallback["items"][0]["symbol"], SYMBOL)
            self.assertEqual(decode.call_count, 1)
            await self.register("other")
            self.assertEqual((await self.api.get(self.url + "/catalog")).status_code, 404)
            self.assertEqual(decode.call_count, 1)

    async def test_account_overview_matches_individual_reads(self):
        with patch("app.main.feed.batch", return_value={}):
            for m in ("ALL", "CN", "US", "HK"):
                path = f"portfolio/equity-curve?range=7D&market={m}"
                overview = (await self.api.get(path + "&overview=true")).json()
                self.assertEqual(overview["equityCurve"], (await self.api.get(path)).json())
                self.assertEqual(overview["positions"], (await self.api.get("portfolio/positions")).json())
                summary = (await self.api.get("portfolio/summary")).json()
                summary.pop("updatedAt")
                overview["portfolio"].pop("updatedAt")
                self.assertEqual(overview["portfolio"], summary)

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

    async def test_minute_catalog_merges_before_ranking_without_future_prices(self):
        for symbol, close in [(SYMBOL, 888), ("000001.SZ", 999), ("000002.SZ", 777)]:
            rows = [("2024-01-04", 80, 999, 10, close, 9000)]
            if symbol != "000002.SZ":
                rows.insert(0, ("2024-01-03", 90, 110, 80, 103, 800))
            await histstore.upsert_daily_bars(symbol, "CN", rows, sector="测试板块")
        await self.create(minute=True)
        path = self.url + "/catalog?market=CN&sort=price&highlights=true"
        page = (await self.api.get(path + "&pageSize=1")).json()
        self.assertEqual(page["total"], 2)
        self.assertEqual(page["totalsByMarket"]["CN"], 2)
        self.assertEqual(page["items"][0]["price"], 103)
        self.assertEqual(page["items"][0]["status"], "CLOSED")
        self.assertEqual([x["price"] for x in page["highlights"]["active"]], [100, 103])
        second = (await self.api.get(path + "&pageSize=1&page=2")).json()["items"][0]
        self.assertEqual(second["symbol"], SYMBOL)
        self.assertEqual(second["updatedAt"], "2024-01-04T14:58:00")
        self.assertEqual(second["prevClose"], 103)
        self.assertEqual(second["status"], "OPEN")
        await histstore.upsert_daily_bars(SYMBOL, "CN", [("2024-01-04", 20, 40, 10, 30, 999999)])
        self.assertEqual((await self.api.get(path + "&pageSize=1")).json(), page)
        await self.act("step")
        rows = (await self.api.get(path, params={"q": "测试板块", "sort": "price"})).json()["items"]
        self.assertEqual([x["price"] for x in rows], [103, 97])
        self.assertEqual((rows[1]["open"], rows[1]["volume"]), (100, 20000))

    async def test_us_midnight_keeps_one_unfinished_session(self):
        times = ["2024-01-04 22:30", "2024-01-05 00:00", "2024-01-05 00:01"]
        series = {"name": "demo", "lot": 1, "times": times, "bars": BARS,
                  "daily": {"2024-01-03": [100, 110, 90, 103, 1000],
                            "2024-01-04": [100, 999, 1, 888, 100000]}}
        with patch("app.replay.history", return_value=series):
            res = await self.api.post("replays", json={
                "symbols": ["NVDA.US"], "start": "2024-01-04", "interval": "1m",
            })
        self.game = res.json()
        self.url = "replays/" + self.game["id"]
        await self.act("step")
        stock = self.game["stocks"][0]
        self.assertEqual(stock["previous"], 103)
        self.assertEqual(stock["session"]["volume"], 20000)
        for interval in ("1d", "1w"):
            rows = (await self.api.get(self.url + "/bars?symbol=NVDA.US&interval=" + interval)).json()
            self.assertEqual(rows[-1]["close"], 97)
            self.assertLess(rows[-1]["high"], 999)
            self.assertEqual(len(rows), 2 if interval == "1d" else 1)
        await histstore.upsert_daily_bars("AAPL.US", "US", [
            ("2024-01-03", 40, 50, 35, 45, 100), ("2024-01-04", 40, 999, 1, 888, 999),
        ])
        cat = (await self.api.get(self.url + "/catalog?market=US&sort=price")).json()
        self.assertEqual([q["price"] for q in cat["items"]], [97, 45])
        self.assertEqual(cat["totalsByMarket"]["US"], 2)
        # A provider can also return the full day when the save has no daily cache.
        del series["daily"]
        stamp = int(datetime.fromisoformat("2024-01-04T00:00:00+00:00").timestamp())
        future = {"time": stamp, "open": 100, "high": 999, "low": 1, "close": 888, "volume": 900}
        with patch.object(feed, "cached", return_value=[future]):
            chart = await replay.chart_at(feed, self.game, series, "NVDA.US", "1d")
        self.assertEqual([b["close"] for b in chart], [97])

    async def test_cross_section_window_ties_and_missing_sessions(self):
        for symbol in ("000002.SZ", "000001.SZ"):
            await histstore.upsert_daily_bars(symbol, "CN", [
                ("2023-12-20", 10, 12, 9, 12, 100), ("2023-12-21", 20, 21, 18, 21, 100),
                ("2024-01-03", 22, 26, 21, 25, 0), ("2024-01-05", 25, 999, 21, 888, 100),
            ])
        await histstore.upsert_daily_bars("ABC.US", "US", [
            ("2023-12-20", 10, 12, 9, 12, 100), ("2024-01-04", 30, 40, 28, 39, 500),
        ])
        page = await histstore.cross_section("CN", "2024-01-04", page_size=1, page=2, include_highlights=True)
        self.assertEqual(page["totalsByMarket"], {"CN": 2, "HK": 0, "US": 1})
        self.assertEqual(page["items"][0]["symbol"], "000002.SZ")
        self.assertEqual(page["items"][0]["prevClose"], 21)
        self.assertEqual(page["items"][0]["status"], "CLOSED")
        self.assertEqual(len(page["highlights"]["active"]), 2)
        lone = await histstore.cross_section("ALL", "2024-01-04", query="abc")
        self.assertEqual(lone["items"][0]["prevClose"], 30)
        self.assertEqual(lone["total"], 1)

    async def test_single_market_matches_grouped_query_without_metadata(self):
        await histstore.ensure_schema()
        async with histstore.history_engine.begin() as db:
            await db.execute(text("""
                INSERT INTO hist_daily VALUES
                    ('000001.SZ', 'CN', '2024-01-02', 10, 11, 9, 10, 200),
                    ('000001.SZ', 'CN', '2024-01-04', 10, 13, 9, 12, 300),
                    ('000001.SZ', 'CN', '2024-01-05', 12, 15, 9, 14, 500)
            """))
        page = await histstore.cross_section("CN", "2024-01-04", include_highlights=True)
        with patch.object(histstore, "_SQLITE_SINGLE", histstore._LATEST_SINGLE):
            expected = await histstore.cross_section("CN", "2024-01-04", include_highlights=True)
        self.assertEqual(page, expected)
        self.assertEqual(page["items"][0]["price"], 12)
        self.assertEqual(page["items"][0]["prevClose"], 10)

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

        # An expansion can commit before an action from a tab which still
        # only has the original symbol. Its recovery GET must see both.
        self.assertEqual(res.json()["snapshot"]["version"], self.game["version"])
        update = await self.api.post(
            self.url, params={"deltaFrom": self.game["clock"]},
            json={"kind": "step", "version": self.game["version"]},
        )
        self.assertEqual(update.status_code, 200, update.text)
        delta = update.json()
        self.assertNotEqual(delta["symbols"], self.game["symbols"])
        recovered = (await self.api.get(self.url)).json()
        self.assertEqual(recovered["symbols"], delta["symbols"])
        self.assertEqual(recovered["version"], self.game["version"] + 1)
        self.assertEqual(recovered["clock"], "2024-01-05")
        for before, added, full in zip(res.json()["snapshot"]["stocks"], delta["stocks"], recovered["stocks"], strict=True):
            self.assertEqual(before["bars"] + added["bars"], full["bars"])
