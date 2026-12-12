"""Run against a live local server. Creates a separate paper account on each run."""

import asyncio
import json
import secrets
from decimal import Decimal as D

import httpx
import websockets

BASE = "http://127.0.0.1:8000/api/v1"
WS = "ws://127.0.0.1:8000/ws/quotes"


async def run():
    async with httpx.AsyncClient(base_url=BASE, timeout=35) as api:

        async def call(method, path, **kwargs):
            response = await api.request(method, path, **kwargs)
            assert response.is_success, (path, response.status_code, response.text)
            return response.json()

        async def get(path, **params):
            return await call("GET", path, params=params)

        indices = await get("/markets/indices")
        assert set(await get("/markets/fx-rates")) == {"CNY", "USD", "HKD", "updatedAt"}
        assert len(indices) == 6 and {i["market"] for i in indices} == {
            "CN",
            "HK",
            "US",
        }
        for code, symbol in [
            ("600519", "600519.SH"),
            ("NVDA", "NVDA.US"),
            ("00700", "00700.HK"),
            ("920002", "920002.BJ"),
            ("IBM", "IBM.US"),
        ]:
            quotes = await get("/stocks/search", q=code)
            quote = next(q for q in quotes if q["symbol"] == symbol)
            assert isinstance(quote["price"], (int, float)) and quote["price"] > 0
            print(symbol, quote["price"], quote["updatedAt"])
        for symbol in ["600519.SH", "NVDA.US", "00700.HK"]:
            for interval in ["1m", "5m", "15m", "1h", "1d", "1w"]:
                bars = await get(f"/stocks/{symbol}/kline", interval=interval, limit=8)
                times = [b["time"] for b in bars]
                assert len(times) == 8 and times == sorted(set(times)), (
                    symbol,
                    interval,
                    times,
                )
                assert all(b["low"] <= b["close"] <= b["high"] for b in bars)
            book = await get(f"/stocks/{symbol}/orderbook")
            assert book["asks"] or book["bids"]
            print(
                symbol,
                "depth",
                len(book["asks"]),
                len(book["bids"]),
                "trades",
                len(book["recentTrades"]),
            )

        account = "accept_" + secrets.token_hex(6)
        password = secrets.token_urlsafe(18)
        auth = await call(
            "POST",
            "/auth/register",
            json={
                "username": account,
                "email": account + "@example.test",
                "password": password,
            },
        )
        token = auth["accessToken"]
        api.headers["Authorization"] = "Bearer " + token
        summary = await get("/portfolio/summary")
        assert [summary["accounts"][m]["available"] for m in ("CN", "US", "HK")] == [
            500000,
            50000,
            150000,
        ]

        def ticket(symbol, side, qty, price=None):
            data = {
                "symbol": symbol,
                "side": side,
                "quantity": qty,
                "orderType": "MARKET" if price is None else "LIMIT",
            }
            if price is not None:
                data["price"] = price
            return data

        async def order(*args):
            return await call("POST", "/orders", json=ticket(*args))

        a = await order("600519.SH", "BUY", 100)
        assert a["status"] == "FILLED"
        pos = (await get("/portfolio/positions"))[0]
        assert pos["quantity"] == 100 and pos["availableQuantity"] == 0
        for data, code in [
            (ticket("600519.SH", "SELL", 100), "INSUFFICIENT_POSITION"),
            (ticket("600519.SH", "BUY", 1), "VALIDATION_ERROR"),
            (ticket("600519.SH", "BUY", 100, 1), "VALIDATION_ERROR"),
            (ticket("600519.SH", "BUY", 1000000), "INSUFFICIENT_FUNDS"),
        ]:
            res = await api.post("/orders", json=data)
            assert res.status_code == 400 and res.json()["error"]["code"] == code

        # Concurrent orders each fit, but together exceed the USD balance.
        price = 1
        requests = [
            api.post("/orders", json=ticket("NVDA.US", "BUY", 30000, price))
            for _ in range(2)
        ]
        pair = await asyncio.gather(*requests)
        assert sorted(r.status_code for r in pair) == [201, 400]
        pending = (await get("/orders", market="US", status="PENDING"))[0]
        us = (await get("/portfolio/summary"))["accounts"]["US"]
        assert us["frozen"] == 30150 and us["available"] == 19850
        assert (await call("DELETE", "/orders/" + pending["id"]))[
            "status"
        ] == "CANCELLED"
        us = (await get("/portfolio/summary"))["accounts"]["US"]
        assert us["frozen"] == 0 and us["available"] == 50000

        async with websockets.connect(WS + "?token=" + token) as socket:
            await socket.send(
                json.dumps({"type": "subscribe", "symbols": ["600519.SH"]})
            )
            await socket.send(json.dumps({"type": "ping", "ts": 123}))
            us_quote = await get("/stocks/NVDA.US/quote")
            limit_order = await order(
                "NVDA.US", "BUY", 1, round(us_quote["price"] * 1.10, 2)
            )
            assert limit_order["status"] == "FILLED"
            got = set()
            async with asyncio.timeout(18):
                while got != {"pong", "index", "quote", "order_filled"}:
                    msg = json.loads(await socket.recv())
                    if msg["type"] == "order_filled":
                        assert msg["data"]["orderId"] == limit_order["id"]
                    if msg["type"] == "pong":
                        assert msg["ts"] == 123
                    got.add(msg["type"])
            await socket.send(
                json.dumps({"type": "unsubscribe", "symbols": ["600519.SH"]})
            )
        await order("NVDA.US", "SELL", 1)
        hk = await get("/stocks/00941.HK/quote")
        assert hk["lotSize"] == 500
        purchase = await order(hk["symbol"], "BUY", 500)
        assert purchase["status"] == "FILLED"
        await order(hk["symbol"], "SELL", 500)
        assert await call("POST", "/watchlist/600519.SH") == {"symbols": ["600519.SH"]}

        # A fresh session reloads all persisted records using a newly issued JWT.
        login = await call(
            "POST", "/auth/login", json={"account": account, "password": password}
        )
        api.headers["Authorization"] = "Bearer " + login["accessToken"]
        assert (await get("/auth/me"))["id"] == auth["user"]["id"]
        assert (await get("/portfolio/positions"))[0]["availableQuantity"] == 0
        assert len(await get("/orders")) == 6 and len(await get("/trades")) == 5
        assert (await get("/portfolio/equity-curve", range="7D"))[-1][
            "portfolioValue"
        ] > 0
        assert (await get("/watchlist"))["symbols"] == ["600519.SH"]
        flows = await get("/cash-flows")
        for currency, market in [("CNY", "CN"), ("USD", "US"), ("HKD", "HK")]:
            total = sum(D(str(f["amount"])) for f in flows if f["currency"] == currency)
            cash = (await get("/portfolio/summary"))["accounts"][market]
            assert total == D(str(cash["available"]))
        print(
            "PASS: live search, 18 chart series, depth, JWT, CN T+1, US/HK T+0, concurrency, cancel, WS, persistence and ledger"
        )
        return login["accessToken"]


if __name__ == "__main__":
    asyncio.run(run())
