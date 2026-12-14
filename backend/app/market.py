"""Public market adapters. Keep exchange timestamps, board lots and share units."""

import asyncio
import json
import re
import ssl
from collections import deque
from datetime import UTC, datetime
from time import monotonic
from urllib.parse import urlencode

import certifi
import httpx

from . import histstore
from .core import CURRENCY, NY, SH, D, Problem, day, missing, status, unavailable


class ProviderGuard:
    """Concurrency semaphore + minimum request spacing + exponential cooldown on 429/403/456."""

    def __init__(self, name: str, *, max_concurrency: int, min_interval: float, base_cooldown: float = 15.0, max_cooldown: float = 180.0):
        self.name = name
        self.sem = asyncio.Semaphore(max_concurrency)
        self.min_interval = min_interval
        self.base_cooldown = base_cooldown
        self.max_cooldown = max_cooldown
        self._lock = asyncio.Lock()
        self._next_at = 0.0
        self._cooldown_until = 0.0
        self._strikes = 0

    def in_cooldown(self) -> bool:
        return monotonic() < self._cooldown_until

    def note_success(self) -> None:
        self._strikes = 0

    def note_rate_limit(self) -> None:
        self._strikes = min(self._strikes + 1, 6)
        delay = min(self.max_cooldown, self.base_cooldown * (2 ** (self._strikes - 1)))
        self._cooldown_until = max(self._cooldown_until, monotonic() + delay)

    async def call(self, coro_factory):
        now_t = monotonic()
        if now_t < self._cooldown_until:
            wait_s = int(self._cooldown_until - now_t) + 1
            raise unavailable(f"{self.name} 触发风控保护冷却中（约 {wait_s}s 后恢复）")
        async with self.sem:
            async with self._lock:
                t = monotonic()
                if t < self._next_at:
                    await asyncio.sleep(self._next_at - t)
                self._next_at = monotonic() + self.min_interval
            try:
                res = await coro_factory()
                self.note_success()
                return res
            except httpx.HTTPStatusError as exc:
                if exc.response is not None and exc.response.status_code in (403, 429, 456, 503):
                    self.note_rate_limit()
                raise
            except (httpx.RemoteProtocolError, httpx.ReadTimeout, httpx.ConnectError):
                self.note_rate_limit()
                raise


def _provider_for_url(url: str) -> str:
    if "yahoo.com" in url:
        return "yahoo"
    if "eastmoney.com" in url:
        return "eastmoney"
    if "sina" in url:
        return "sina"
    if "gtimg.cn" in url:
        return "tencent"
    return "default"

DEFAULT = [
    "600519.SH",
    "000001.SZ",
    "300750.SZ",
    "601318.SH",
    "600036.SH",
    "688981.SH",
    "920002.BJ",
    "AAPL.US",
    "NVDA.US",
    "MSFT.US",
    "TSLA.US",
    "AMZN.US",
    "00700.HK",
    "09988.HK",
    "03690.HK",
    "00941.HK",
    "01810.HK",
]
INDICES = {
    "000001.SH": "sh000001",
    "399001.SZ": "sz399001",
    "399006.SZ": "sz399006",
    "SPX.US": "usINX",
    "NDX.US": "usNDX",
    "HSI.HK": "r_hkHSI",
}
BENCH = "000300.SH"
BENCH_BY_MARKET = {
    "CN": "000300.SH",
    "US": "SPX.US",
    "HK": "HSI.HK",
}
PATTERN = re.compile(r"(?:\d{6}\.(?:SH|SZ|BJ)|\d{5}\.HK|[A-Z][A-Z0-9.-]{0,14}\.US)\Z")
STOCK = re.compile(
    r"(?:(?:60[0135]|68[89])\d{3}\.SH|(?:00[0-3]|30[01])\d{3}\.SZ|[489]\d{5}\.BJ|\d{5}\.HK|[A-Z][A-Z0-9.-]{0,14}\.US)\Z"
)
EM = "https://push2.eastmoney.com/api/qt/stock/"
SUGGEST = "https://searchapi.eastmoney.com/api/suggest/get"
KNOWN = {
    "600519.SH": ("Kweichow Moutai", "白酒"),
    "000001.SZ": ("Ping An Bank", "银行"),
    "300750.SZ": ("CATL", "电池"),
    "NVDA.US": ("NVIDIA", "半导体"),
    "AAPL.US": ("Apple", "消费电子"),
    "00700.HK": ("Tencent", "互联网"),
}


def canonical(symbol):
    symbol = symbol.strip().upper()
    if not STOCK.fullmatch(symbol) or symbol in INDICES:
        raise missing()
    return symbol


def region(symbol):
    suffix = symbol.rsplit(".", 1)[1]
    return suffix if suffix in {"HK", "US"} else "CN"


def ticker(symbol):
    code, suffix = symbol.rsplit(".", 1)
    return INDICES.get(symbol, ("r_hk" if suffix == "HK" else suffix.lower()) + code)


def utc_stamp(dt):
    return dt.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def number(value, default="0"):
    return D(default if value in ("", "-", None) else str(value))


def rules(symbol, name):
    if region(symbol) != "CN":
        return None
    if symbol.endswith(".BJ"):
        return 30
    if symbol.startswith(("68", "30")):
        return 20
    return 5 if "ST" in name.upper() else 10


class Market:
    def __init__(self):
        try:
            ssl_verify = ssl.create_default_context(cadata=certifi.contents())
        except (OSError, ValueError):
            ssl_verify = True
        self.http = httpx.AsyncClient(
            timeout=6,
            verify=ssl_verify,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                "Referer": "https://quote.eastmoney.com/",
            },
        )
        self.guards = {
            "yahoo": ProviderGuard("Yahoo", max_concurrency=2, min_interval=0.35, base_cooldown=20.0, max_cooldown=300.0),
            "eastmoney": ProviderGuard("东方财富", max_concurrency=3, min_interval=0.20, base_cooldown=12.0, max_cooldown=180.0),
            "sina": ProviderGuard("新浪行情", max_concurrency=3, min_interval=0.20, base_cooldown=15.0, max_cooldown=180.0),
            "tencent": ProviderGuard("腾讯行情", max_concurrency=4, min_interval=0.12, base_cooldown=10.0, max_cooldown=120.0),
            "default": ProviderGuard("行情源", max_concurrency=3, min_interval=0.20),
        }
        self.lock = asyncio.Lock()
        self.cache = {}
        self.history = {}
        self.memo = {}
        self.secids = {}

    async def _guarded_get(self, url, **kwargs):
        guard = self.guards[_provider_for_url(url)]
        async def do_get():
            response = await self.http.get(url, **kwargs)
            response.raise_for_status()
            return response
        return await guard.call(do_get)

    async def json(self, url, params):
        try:
            response = await self._guarded_get(url + "?" + urlencode(params, safe=","))
            return response.json()
        except Problem:
            raise
        except (httpx.HTTPError, ValueError) as exc:
            raise unavailable() from exc

    async def cached(self, key, ttl, fetch):
        # A pending slot shares the existing cache budget. Waiters never own
        # the upstream call, so cancelling a waiter cannot cancel the producer.
        while (entry := self.memo.get(key)) is not None:
            expires, value = entry
            if expires is None:
                # Share a failure as well as a result. Retrying once per waiter
                # would turn a single upstream timeout into a chain of timeouts.
                result = await asyncio.shield(value)
                if result is not None:
                    return result[0]
            elif expires > monotonic():
                return value
            else:
                break
        if key not in self.memo and len(self.memo) >= 2048:
            self.memo.pop(next(iter(self.memo)))
        ready = asyncio.get_running_loop().create_future()
        slot = self.memo[key] = (None, ready)
        try:
            value = await fetch()
            if self.memo.get(key) is slot:
                self.memo[key] = monotonic() + ttl, value
            ready.set_result((value,))
            return value
        except Exception as exc:
            ready.set_exception(exc)
            ready.exception()  # There may be no waiters to retrieve the error.
            raise
        finally:
            if self.memo.get(key) is slot:
                del self.memo[key]
            if not ready.done():
                ready.set_result(None)  # Producer cancelled. A waiter can take over.

    async def dictionary(self, query):
        async def fetch():
            data = await self.json(
                SUGGEST,
                {
                    "input": query,
                    "type": 14,
                    "count": 30,
                    "token": "D43BF722C8E33BDC906FB84D85E326E8",
                },
            )
            symbols = []
            for item in (data.get("QuotationCodeTable") or {}).get("Data") or []:
                code, group = item["Code"].upper(), item["MktNum"]
                suffix = {
                    "0": "SZ",
                    "1": "SH",
                    "116": "HK",
                    "105": "US",
                    "106": "US",
                    "107": "US",
                }.get(group)
                if item.get("SecurityTypeName") == "京A":
                    suffix = "BJ"
                symbol = f"{code}.{suffix}"
                if STOCK.fullmatch(symbol) and symbol not in INDICES:
                    self.secids[symbol] = item["QuoteID"]
                    symbols.append(symbol)
            return symbols

        return await self.cached(("search", query.casefold()), 600, fetch)

    async def secid(self, symbol):
        code, suffix = symbol.rsplit(".", 1)
        if suffix != "US":
            group = {"HK": 116, "SH": 1, "SZ": 0, "BJ": 0}[suffix]
            return f"{group}.{code}"
        if symbol not in self.secids:
            await self.dictionary(code)
        if symbol not in self.secids:
            raise missing()
        return self.secids[symbol]

    def parse(self, symbol, fields):
        market = region(symbol)
        unit = 100 if market == "CN" else 1
        price, previous = map(number, fields[3:5])
        if price <= 0 or previous <= 0:
            raise unavailable("上游缺少有效最新价或昨收价")
        stamp = fields[30].replace("/", "-")
        dt = (
            datetime.strptime(stamp, "%Y%m%d%H%M%S")
            if stamp.isdigit()
            else datetime.fromisoformat(stamp)
        )
        updated = utc_stamp(dt.replace(tzinfo=NY if market == "US" else SH))
        name = fields[1]
        en_name, sector = KNOWN.get(symbol, ("", ""))
        quote = {
            "symbol": symbol,
            "code": symbol.rsplit(".", 1)[0],
            "name": name,
            "enName": en_name if market == "CN" else fields[46],
            "market": market,
            "currency": CURRENCY[market],
            "sector": sector,
            "price": price,
            "prevClose": previous,
            "open": number(fields[5]),
            "high": number(fields[33]),
            "low": number(fields[34]),
            "change": number(fields[31]),
            "changePercent": number(fields[32]),
            "volume": int(number(fields[36]) * unit),
            "turnover": number(fields[37]) * (10000 if market == "CN" else 1),
            "marketCap": number(fields[45]) * 10**8,
            "peRatio": number(fields[39]),
            "lotSize": (int(number(fields[60], "100")) or 100)
            if market == "HK"
            else unit,
            "priceLimitPct": rules(symbol, name),
            "tPlus": int(market == "CN"),
            "status": status(market),
            "updatedAt": updated,
        }
        levels = {}
        for side, start in [("asks", 19), ("bids", 9)]:
            levels[side] = [
                {
                    "price": number(fields[i]),
                    "volume": int(number(fields[i + 1]) * unit),
                }
                for i in range(start, start + 10, 2)
                if number(fields[i]) > 0 and number(fields[i + 1]) > 0
            ]
        return quote, levels

    async def east_quote(self, symbol):
        secid = await self.secid(symbol)
        r = (
            await self.json(
                EM + "get",
                {
                    "secid": secid,
                    "fltt": 2,
                    "fields": "f43,f44,f45,f46,f47,f48,f57,f58,f60,f86,f116,f127,f162,f169,f170",
                },
            )
        ).get("data")
        if not r:
            raise missing()
        price, prev = number(r["f43"]), number(r["f60"])
        if min(price, prev) <= 0 or not r.get("f86"):
            raise unavailable()
        market = region(symbol)
        # Tencent supplies the actual HK board lot. Do not assume one when trading.
        if market == "HK":
            raise unavailable("港股每手股数行情暂不可用")
        unit = 100 if market == "CN" else 1
        return {
            "symbol": symbol,
            "code": r["f57"],
            "name": r["f58"],
            "enName": KNOWN.get(symbol, ("",))[0],
            "sector": r.get("f127") or "",
            "market": market,
            "currency": CURRENCY[market],
            "price": price,
            "prevClose": prev,
            "open": number(r["f46"]),
            "high": number(r["f44"]),
            "low": number(r["f45"]),
            "volume": int(number(r["f47"]) * unit),
            "turnover": number(r["f48"]),
            "marketCap": number(r.get("f116")),
            "peRatio": number(r.get("f162")),
            "change": number(r["f169"]),
            "changePercent": number(r["f170"]),
            "lotSize": unit,
            "tPlus": int(market == "CN"),
            "priceLimitPct": rules(symbol, r["f58"]),
            "status": status(market),
            "updatedAt": utc_stamp(datetime.fromtimestamp(r["f86"], UTC)),
        }, {}

    async def extended(self, quote):
        """Use the latest reported extended-session minute when Yahoo supplies one."""

        async def fetch():
            data = await self.json(
                "https://query1.finance.yahoo.com/v8/finance/chart/" + quote["code"],
                {"interval": "1m", "range": "1d", "includePrePost": "true"},
            )
            chart = data["chart"]["result"][0]
            pairs = zip(chart["timestamp"], chart["indicators"]["quote"][0]["close"])
            return next(((t, number(p)) for t, p in reversed(list(pairs)) if p), None)

        try:
            tick = await self.cached(("extended", quote["symbol"]), 5, fetch)
            if tick:
                stamp = utc_stamp(datetime.fromtimestamp(tick[0], UTC))
                if stamp > quote["updatedAt"]:
                    price = tick[1]
                    change = price - quote["prevClose"]
                    quote.update(
                        price=price,
                        change=change,
                        changePercent=100 * change / quote["prevClose"],
                        updatedAt=stamp,
                    )
        except (Problem, ValueError, KeyError, TypeError, IndexError):
            pass

    async def batch(self, symbols, *, partial=False):
        symbols = list(dict.fromkeys(symbols))
        # A different batch may be waiting on the network. A complete, fresh
        # hit needs no lock since the lookup and return contain no await.
        if self.lock.locked():
            at = monotonic()
            if all(self.cache.get(s, (0,))[0] > at for s in symbols):
                return {s: self.cache[s][1] for s in symbols}
        async with self.lock:
            needed = [s for s in symbols if self.cache.get(s, (0,))[0] <= monotonic()]
            for start in range(0, len(needed), 60):
                chunk = needed[start : start + 60]
                try:
                    res = await self._guarded_get(
                        "https://qt.gtimg.cn/q=" + ",".join(map(ticker, chunk))
                    )
                    rows = dict(
                        re.findall(
                            r'v_([\w.]+)="([^"]*)"', res.content.decode("gb18030")
                        )
                    )
                except (Problem, httpx.HTTPError, UnicodeError):
                    rows = {}

                async def load(s, row):
                    if row:
                        q, levels = self.parse(s, row.split("~"))
                    elif s in INDICES:
                        raise unavailable("指数源暂不可用")
                    else:
                        q, levels = await self.east_quote(s)
                    if (
                        region(s) == "US"
                        and s not in INDICES
                        and q["status"] in ("PRE", "POST")
                    ):
                        await self.extended(q)
                    history = self.history.setdefault(s, deque(maxlen=60))
                    sample = q["updatedAt"], q["price"]
                    if not history or history[-1] != sample:
                        history.append(sample)
                    if len(history) >= 2:
                        q["sparkline"] = [q["prevClose"], *(v for _, v in history)]
                    else:
                        q["sparkline"] = [
                            v for v in (q["prevClose"], q["open"], q["price"]) if v > 0
                        ]
                    if len(self.cache) >= 4096 and s not in self.cache:
                        old = next(iter(self.cache))
                        self.cache.pop(old)
                        self.history.pop(old, None)
                    self.cache[s] = monotonic() + 2, q, levels

                results = await asyncio.gather(
                    *(load(s, rows.get(ticker(s))) for s in chunk),
                    return_exceptions=True,
                )
                for s, result in zip(chunk, results):
                    if isinstance(result, Exception):
                        self.cache.pop(s, None)
                        if not partial:
                            raise (
                                result if isinstance(result, Problem) else unavailable()
                            )
            return {s: self.cache[s][1] for s in symbols if s in self.cache}

    async def quote(self, symbol):
        return (await self.batch([symbol]))[symbol]

    async def search(self, query, market):
        query = query.strip()
        exact = query.upper()
        if STOCK.fullmatch(exact):
            symbols = [canonical(exact)]
        else:
            symbols = await self.dictionary(query)
            if not symbols:
                response = await self._guarded_get(
                    "https://smartbox.gtimg.cn/s3/", params={"q": query, "t": "all"}
                )
                for suffix, code in re.findall(
                    r"(sh|sz|bj|us|hk)~([^~]+)~", response.text
                ):
                    code = re.sub(r"\.(oq|n|a)$", "", code, flags=re.IGNORECASE)
                    symbol = f"{code}.{suffix}".upper()
                    if STOCK.fullmatch(symbol):
                        symbols.append(symbol)
        symbols = [s for s in symbols if market == "ALL" or region(s) == market][:20]
        result = await self.batch(symbols, partial=len(symbols) > 1)
        if symbols and not result:
            raise unavailable()
        return list(result.values())

    async def yahoo_bars(self, symbol, interval, limit, *, period=None):
        code, suffix = symbol.rsplit(".", 1)
        if suffix == "HK":
            code = f"{int(code):04d}.HK"
        elif suffix != "US":
            code += "." + ("SS" if suffix == "SH" else suffix)
        else:
            code = code.replace(".", "-")
        timeframe = {
            "1m": "5d",
            "5m": "1mo",
            "15m": "1mo",
            "1h": "2y",
            "1d": "10y",
            "1w": "max",
        }[interval]
        params = {
            "interval": {"1h": "60m", "1w": "1wk"}.get(interval, interval),
            **({"period1": period[0], "period2": period[1]} if period else {"range": timeframe}),
        }
        for host in ("query1", "query2"):
            try:
                data = await self.json(
                    f"https://{host}.finance.yahoo.com/v8/finance/chart/{code}", params
                )
                chart = data["chart"]["result"][0]
                prices = chart["indicators"]["quote"][0]
                rows = []
                for i, t in enumerate(chart.get("timestamp") or []):
                    values = {
                        k: prices[k][i]
                        for k in ("open", "high", "low", "close", "volume")
                    }
                    if any(v is None for v in values.values()):
                        continue
                    rows.append(dict(time=t, **values))
                if rows:
                    return rows[-limit:]
            except (Problem, KeyError, TypeError, IndexError):
                continue
        raise unavailable("Yahoo K 线暂不可用")

    async def kline(self, symbol, interval, limit):
        async def east_bars():
            secid = await self.secid(symbol)
            klt = {"1m": 1, "5m": 5, "15m": 15, "1h": 60, "1d": 101, "1w": 102}[
                interval
            ]
            data = (
                await self.json(
                    "https://push2his.eastmoney.com/api/qt/stock/kline/get",
                    {
                        "secid": secid,
                        "klt": klt,
                        "fqt": 0,
                        "end": "20500101",
                        "lmt": max(120, limit),
                        "fields1": "f1,f2,f3,f4,f5,f6",
                        "fields2": "f51,f52,f53,f54,f55,f56",
                    },
                )
            ).get("data")
            if not data:
                await self.quote(symbol)
                raise unavailable("上游缺少 K 线")
            bars = {}
            for line in data.get("klines") or []:
                dt, op, cl, hi, lo, vol = line.split(",")[:6]
                # Eastmoney minute timestamps use Beijing time, including US bars.
                stamp = datetime.fromisoformat(dt).replace(
                    tzinfo=SH if len(dt) > 10 else UTC
                )
                ts = int(stamp.timestamp())
                bars[ts] = {
                    "time": ts,
                    "open": number(op),
                    "high": number(hi),
                    "low": number(lo),
                    "close": number(cl),
                    "volume": int(number(vol) * (100 if region(symbol) == "CN" else 1)),
                }
            if not bars:
                raise unavailable("上游缺少 K 线")
            return [bars[t] for t in sorted(bars)]

        size = max(120, limit)

        async def fetch():
            mkt = region(symbol)
            if mkt == "US":
                try:
                    rows = await self.yahoo_bars(symbol, interval, size)
                except Problem:
                    rows = await east_bars()
            else:
                try:
                    rows = await east_bars()
                except Problem as exc:
                    if exc.code == "SYMBOL_NOT_FOUND":
                        raise
                    rows = await self.yahoo_bars(symbol, interval, size)
            if interval == "1d" and rows:
                try:
                    cached_q = self.cache.get(symbol)
                    q_meta = cached_q[1] if cached_q else None
                    daily_tuples = [
                        (
                            datetime.fromtimestamp(int(r["time"]), UTC).date().isoformat(),
                            float(r["open"]),
                            float(r["high"]),
                            float(r["low"]),
                            float(r["close"]),
                            int(r["volume"]),
                        )
                        for r in rows
                    ]
                    await histstore.upsert_daily_bars(
                        symbol,
                        mkt,
                        daily_tuples,
                        name=q_meta["name"] if q_meta else None,
                        lot=q_meta["lotSize"] if q_meta else None,
                        sector=q_meta.get("sector", "") if q_meta else "",
                    )
                except Exception:
                    pass
            return rows

        try:
            rows = await self.cached(
                ("bars", symbol, interval, size),
                120 if interval in ("1d", "1w") else 15,
                fetch,
            )
            return rows[-limit:]
        except Problem:
            if interval == "1d":
                local = await histstore.load_daily_kline(symbol, limit)
                if local:
                    return local
            raise

    async def hk_best_prices(self, symbol):
        response = await self._guarded_get(
            "https://hq.sinajs.cn/list=rt_hk" + symbol.split(".")[0],
            headers={"Referer": "https://finance.sina.com.cn/"},
        )
        match = re.search(r'"([^"]+)"', response.content.decode("gb18030"))
        fields = match.group(1).split(",") if match else []
        if len(fields) < 19:
            raise unavailable("港股盘口暂不可用")
        stamp = datetime.fromisoformat(
            fields[17].replace("/", "-") + " " + fields[18]
        ).replace(tzinfo=SH)
        # The public top-of-book feed only reports prices. Declare missing sizes explicitly.
        levels = {
            side: [{"price": number(fields[i]), "volume": 0, "volumeAvailable": False}]
            if number(fields[i]) > 0
            else []
            for side, i in (("asks", 10), ("bids", 9))
        }
        return levels, utc_stamp(stamp)

    async def book(self, symbol):
        async def fetch():
            q = await self.quote(symbol)
            levels = self.cache[symbol][2].copy()
            stamp = q["updatedAt"]
            secid = await self.secid(symbol)
            unit = 100 if region(symbol) == "CN" else 1
            if not levels.get("asks") or not levels.get("bids"):
                try:
                    depth = (
                        await self.json(
                            EM + "get",
                            {"secid": secid, "fields": "f530,f531,f86", "fltt": 2},
                        )
                    ).get("data") or {}
                except Problem:
                    depth = {}
                for side, start in (("asks", 39), ("bids", 19)):
                    rows = []
                    for i in range(start, start - 10, -2):
                        p, v = (
                            number(depth.get(f"f{i}")),
                            number(depth.get(f"f{i + 1}")),
                        )
                        if p > 0 and v > 0:
                            rows.append({"price": p, "volume": int(v * unit)})
                    if rows:
                        levels[side] = rows
                if depth.get("f86"):
                    stamp = utc_stamp(datetime.fromtimestamp(depth["f86"], UTC))
                if region(symbol) == "HK" and not any(levels.values()):
                    levels, stamp = await self.hk_best_prices(symbol)
            trades = []
            tape_params = {
                "secid": secid,
                "fields1": "f1,f2,f3,f4,f5",
                "fields2": "f51,f52,f53,f54,f55",
                "pos": -10,
            }
            try:
                tape = await self.json(EM + "details/get", tape_params)
            except Problem:
                try:
                    tape = await self.json(
                        EM.replace("push2.", "push2delay.") + "details/get", tape_params
                    )
                except Problem:
                    if not any(levels.values()):
                        raise
                    tape = {}
            data = tape.get("data") or {}
            for i, line in enumerate(data.get("details") or []):
                t, p, v, _, side = line.split(",")[:5]
                if side in {"1", "2"}:
                    trades.append(
                        {
                            "id": f"{symbol}-{stamp[:10]}-{t}-{i}",
                            "time": t,
                            "price": number(p),
                            "volume": int(number(v) * unit),
                            "side": "BUY" if side == "2" else "SELL",
                        }
                    )
            asks, bids = levels.get("asks", []), levels.get("bids", [])
            return {
                "symbol": symbol,
                "asks": asks,
                "bids": bids,
                "recentTrades": trades[::-1],
                "updatedAt": stamp,
                "depthType": "fiveLevel"
                if min(len(asks), len(bids)) == 5
                else "availableLevels",
                "tradeFeedAvailable": bool(tape.get("data")),
            }

        ttl = 60 if status(region(symbol)) == "CLOSED" else 3
        return await self.cached(("book", symbol), ttl, fetch)

    async def indices(self):
        quotes = await self.batch(INDICES)
        return [
            {
                k: q[k]
                for k in (
                    "symbol",
                    "name",
                    "market",
                    "price",
                    "change",
                    "changePercent",
                    "status",
                    "updatedAt",
                )
            }
            for q in quotes.values()
        ]

    async def _sina_json(self, url, params):
        try:
            response = await self._guarded_get(
                url,
                params=params,
                headers={"Referer": "https://finance.sina.com.cn/"},
            )
            return response.json()
        except Problem:
            raise
        except (httpx.HTTPError, ValueError) as exc:
            raise unavailable("全市场行情榜单暂不可用") from exc

    async def _sina_us_page(self, page, page_size, sort_key, asc):
        try:
            response = await self._guarded_get(
                "https://stock.finance.sina.com.cn/usstock/api/jsonp.php/cb/US_CategoryService.getList",
                params={
                    "page": page,
                    "num": page_size,
                    "sort": sort_key,
                    "asc": asc,
                    "market": "",
                },
                headers={"Referer": "https://finance.sina.com.cn/"},
            )
            match = re.search(r"cb\((.*)\)", response.text, re.DOTALL)
            if not match:
                raise unavailable("美股全市场榜单解析失败")
            return json.loads(match.group(1))
        except Problem:
            raise
        except (httpx.HTTPError, ValueError) as exc:
            raise unavailable("美股全市场榜单暂不可用") from exc

    async def market_counts(self):
        async def fetch():
            cn_raw, hk_raw, us_raw = await asyncio.gather(
                self._sina_json(
                    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount",
                    {"node": "hs_a"},
                ),
                self._sina_json(
                    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHKStockCount",
                    {"node": "qbgg_hk"},
                ),
                self._sina_us_page(1, 1, "mktcap", 0),
                return_exceptions=True,
            )
            try:
                return {"CN": int(cn_raw), "HK": int(hk_raw), "US": int(us_raw["count"])}
            except (KeyError, ValueError, TypeError) as exc:
                raise unavailable("股票数量暂不可用，请稍后重试") from exc

        return await self.cached(("market_counts",), 600, fetch)

    def _quote_from_sina_cn(self, row):
        raw_sym = str(row.get("symbol", "")).lower()
        code = str(row.get("code", "")).strip()
        if len(raw_sym) < 3 or not code:
            return None
        prefix = raw_sym[:2].upper()
        if prefix not in {"SH", "SZ", "BJ"}:
            return None
        symbol = f"{code}.{prefix}"
        if not STOCK.fullmatch(symbol):
            return None
        price = number(row.get("trade"))
        prev = number(row.get("settlement"))
        if price <= 0:
            price = prev
        if price <= 0 or prev <= 0:
            return None
        name = str(row.get("name", code))
        en_name, sector = KNOWN.get(symbol, ("", ""))
        tick = str(row.get("ticktime") or "")
        stamp = (
            utc_stamp(
                datetime.fromisoformat(f"{day()} {tick}").replace(tzinfo=SH)
            )
            if re.fullmatch(r"\d{2}:\d{2}:\d{2}", tick)
            else utc_stamp(datetime.now(UTC))
        )
        open_p = number(row.get("open"))
        return {
            "symbol": symbol,
            "code": code,
            "name": name,
            "enName": en_name,
            "market": "CN",
            "currency": "CNY",
            "sector": sector or "A股",
            "price": price,
            "prevClose": prev,
            "open": open_p if open_p > 0 else prev,
            "high": number(row.get("high")) or price,
            "low": number(row.get("low")) or price,
            "change": number(row.get("pricechange")),
            "changePercent": number(row.get("changepercent")),
            "volume": int(number(row.get("volume"))),
            "turnover": number(row.get("amount")),
            "marketCap": number(row.get("mktcap")) * 10000,
            "peRatio": number(row.get("per")),
            "lotSize": 100,
            "priceLimitPct": rules(symbol, name),
            "tPlus": 1,
            "status": status("CN"),
            "sparkline": [v for v in (prev, open_p if open_p > 0 else prev, price) if v > 0],
            "updatedAt": stamp,
        }

    def _quote_from_sina_hk(self, row):
        code = str(row.get("symbol", "")).strip().zfill(5)
        symbol = f"{code}.HK"
        if not STOCK.fullmatch(symbol):
            return None
        price = number(row.get("lasttrade"))
        prev = number(row.get("prevclose"))
        if price <= 0:
            price = prev
        if price <= 0 or prev <= 0:
            return None
        name = str(row.get("name") or row.get("engname") or code)
        en_name = str(row.get("engname") or KNOWN.get(symbol, ("",))[0])
        sector = KNOWN.get(symbol, ("", "港股"))[1]
        tick = str(row.get("ticktime") or "").replace("/", "-")
        try:
            stamp = utc_stamp(datetime.fromisoformat(tick).replace(tzinfo=SH))
        except ValueError:
            stamp = utc_stamp(datetime.now(UTC))
        open_p = number(row.get("open"))
        cached_item = self.cache.get(symbol)
        lot_size = cached_item[1]["lotSize"] if cached_item else 100
        market_cap = (
            cached_item[1]["marketCap"]
            if cached_item and cached_item[1]["marketCap"] > 0
            else number(row.get("market_value"))
        )
        return {
            "symbol": symbol,
            "code": code,
            "name": name,
            "enName": en_name,
            "market": "HK",
            "currency": "HKD",
            "sector": sector,
            "price": price,
            "prevClose": prev,
            "open": open_p if open_p > 0 else prev,
            "high": number(row.get("high")) or price,
            "low": number(row.get("low")) or price,
            "change": number(row.get("pricechange")),
            "changePercent": number(row.get("changepercent")),
            "volume": int(number(row.get("volume"))),
            "turnover": number(row.get("amount")),
            "marketCap": market_cap,
            "peRatio": number(row.get("pe_ratio")),
            "lotSize": lot_size,
            "priceLimitPct": None,
            "tPlus": 0,
            "status": status("HK"),
            "sparkline": [v for v in (prev, open_p if open_p > 0 else prev, price) if v > 0],
            "updatedAt": stamp,
        }

    def _quote_from_sina_us(self, row):
        code = str(row.get("symbol", "")).strip().upper()
        symbol = f"{code}.US"
        if not STOCK.fullmatch(symbol):
            return None
        price = number(row.get("price"))
        prev = number(row.get("preclose"))
        if price <= 0:
            price = prev
        if price <= 0 or prev <= 0:
            return None
        vol = int(number(row.get("volume")))
        open_p = number(row.get("open"))
        return {
            "symbol": symbol,
            "code": code,
            "name": str(row.get("cname") or row.get("name") or code),
            "enName": str(row.get("name") or KNOWN.get(symbol, ("",))[0]),
            "market": "US",
            "currency": "USD",
            "sector": str(row.get("category") or row.get("market") or "美股"),
            "price": price,
            "prevClose": prev,
            "open": open_p if open_p > 0 else prev,
            "high": number(row.get("high")) or price,
            "low": number(row.get("low")) or price,
            "change": number(row.get("diff")),
            "changePercent": number(row.get("chg")),
            "volume": vol,
            "turnover": price * vol,
            "marketCap": number(row.get("mktcap")),
            "peRatio": number(row.get("pe")),
            "lotSize": 1,
            "priceLimitPct": None,
            "tPlus": 0,
            "status": status("US"),
            "sparkline": [v for v in (prev, open_p if open_p > 0 else prev, price) if v > 0],
            "updatedAt": utc_stamp(datetime.now(UTC)),
        }

    async def directory_page(self, market, page):
        if market == "CN":
            rows = await self._sina_json(
                "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData",
                {"page": (page + 1) // 2, "num": 10, "sort": "symbol", "asc": 1,
                 "node": "sh_a" if page % 2 else "sz_a"},
            )
            symbols = [str(r.get("code", "")) + "." + str(r.get("symbol", ""))[:2].upper() for r in (rows or [])]
            return [s for s in symbols if STOCK.fullmatch(s)]
        if market == "US":
            rows = await self._catalog_market_page(market, "symbol", "asc", (page + 1) // 2, 20)
            rows = rows[:10] if page % 2 else rows[10:20]
        else:
            rows = await self._catalog_market_page(market, "symbol", "asc", page, 10)
        return [q["symbol"] for q in rows if q and STOCK.fullmatch(q["symbol"]) and q["symbol"] not in INDICES]

    async def _catalog_market_page(self, market, sort, order, page, page_size):
        if (market, sort) in {("US", "turnover"), ("HK", "marketCap")}:
            _, rows = await self._east_ranking(market, sort, order, page, page_size)
            return rows
        asc = 1 if order == "asc" else 0

        async def fetch():
            if market == "CN":
                sort_map = {
                    "turnover": "amount",
                    "changePercent": "changepercent",
                    "volume": "volume",
                    "marketCap": "mktcap",
                    "price": "trade",
                }
                rows = await self._sina_json(
                    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData",
                    {
                        "page": page,
                        "num": page_size,
                        "sort": sort_map[sort],
                        "asc": asc,
                        "node": "hs_a",
                    },
                )
                return [self._quote_from_sina_cn(r) for r in (rows or [])]
            if market == "HK":
                sort_map = {
                    "symbol": "symbol",
                    "turnover": "amount",
                    "changePercent": "changepercent",
                    "volume": "volume",

                    "price": "lasttrade",
                }
                rows = await self._sina_json(
                    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHKStockData",
                    {
                        "page": page,
                        "num": page_size,
                        "sort": sort_map[sort],
                        "asc": asc,
                        "node": "qbgg_hk",
                    },
                )
                return [self._quote_from_sina_hk(r) for r in (rows or [])]
            sort_map = {
                "symbol": "symbol",
                "changePercent": "chg",
                "volume": "volume",
                "marketCap": "mktcap",
                "price": "price",
            }
            payload = await self._sina_us_page(page, page_size, sort_map[sort], asc)
            return [self._quote_from_sina_us(r) for r in (payload.get("data") or [])]

        return await self.cached(
            ("catalog_page", market, sort, order, page, page_size), 30, fetch
        )

    async def _market_highlights(self, market):
        async def leaders(sort, order):
            markets = ("CN", "US", "HK") if market == "ALL" else (market,)
            chunks = await asyncio.gather(*(
                self._catalog_market_page(m, sort, order, 1, 20)
                for m in markets
            ), return_exceptions=True)
            if any(isinstance(chunk, Exception) for chunk in chunks):
                return []
            pool = [q for chunk in chunks for q in chunk if q and q["volume"] > 0]
            return sorted(pool, key=lambda q: q[sort], reverse=order == "desc")[:3]

        async def fetch():
            up, down, active = await asyncio.gather(
                leaders("changePercent", "desc"), leaders("changePercent", "asc"),
                leaders("turnover", "desc"),
            )
            return {"gainers": up, "losers": down, "active": active}

        return await self.cached(("highlights", market), 30, fetch)

    async def _east_ranking(self, market, sort, order, page, size):
        """Sina has no US turnover or HK capitalization ranking."""
        async def fetch():
            try:
                data = (await self.json(
                    "https://push2.eastmoney.com/api/qt/clist/get",
                    {
                        "pn": page, "pz": size, "np": 1, "fltt": 2, "invt": 2,
                        "po": int(order == "desc"),
                        "fid": {"turnover": "f6", "marketCap": "f20"}[sort],
                        "fs": "m:105,m:106,m:107" if market == "US" else "m:128 t:3,m:128 t:4,m:128 t:1,m:128 t:2",
                        "fields": "f2,f3,f4,f5,f6,f9,f12,f13,f14,f15,f16,f17,f18,f20,f124",
                    },
                ))["data"]
                items = []
                for row in data["diff"] or []:
                    clean = {k: (None if v == "-" else v) for k, v in row.items()}
                    info = {
                        "symbol": clean["f12"], "name": clean["f14"], "preclose": clean["f18"],
                        "prevclose": clean["f18"], "price": clean["f2"], "lasttrade": clean["f2"],
                        "chg": clean["f3"], "changepercent": clean["f3"], "diff": clean["f4"],
                        "pricechange": clean["f4"], "volume": clean["f5"], "high": clean["f15"],
                        "low": clean["f16"], "open": clean["f17"], "pe": clean["f9"], "pe_ratio": clean["f9"],
                    }
                    q = self._quote_from_sina_us(info) if market == "US" else self._quote_from_sina_hk(info)
                    if q:
                        q["turnover"] = number(clean["f6"])
                        q["marketCap"] = number(clean["f20"])
                        if clean.get("f124"):
                            q["updatedAt"] = utc_stamp(datetime.fromtimestamp(int(clean["f124"]), UTC))
                    items.append(q)
                return int(data["total"]), items
            except (Problem, ValueError, TypeError, KeyError, OverflowError) as exc:
                label = "美股成交额" if market == "US" else "港股市值"
                raise unavailable(f"{label}排序源暂不可用，请重试或改按涨跌幅排序") from exc

        return await self.cached(("east_rank", market, sort, order, page, size), 30, fetch)

    async def _ranked_slice(self, counts, sort, order, offset, size):
        """Find a window in sorted markets without requesting every preceding page."""
        sizes = {"CN": 100, "HK": 60, "US": 20}
        pages = {}
        direction = 1 if order == "asc" else -1

        async def block(market, page):
            key = market, page
            if key not in pages:
                pages[key] = await self._catalog_market_page(market, sort, order, page, sizes[market])
            return pages[key]

        async def window(market, start, n):
            width = sizes[market]
            end = min(start + n, counts[market])
            chunks = await asyncio.gather(*(
                block(market, i + 1) for i in range(start // width, (end - 1) // width + 1)
            ))
            rows = [q for chunk in chunks for q in chunk]
            return rows[start % width:start % width + end - start]

        if offset >= sum(counts.values()):
            return []
        if len(counts) == 1:
            return [q for q in await window(next(iter(counts)), offset, size) if q]

        # Invalid quotes still occupy upstream ranks. Use the next valid key
        # for comparisons, and omit unusable entries only after pagination.
        async def pivot(m, index):
            while index < counts[m]:
                width = sizes[m]
                rows = await block(m, index // width + 1)
                for q in rows[index % width:]:
                    if q:
                        return direction * q[sort], m
                index += width - index % width
            return D("Infinity"), m

        starts = {m: 0 for m in counts if counts[m]}
        while offset >= len(starts) and len(starts) > 1:
            # The earliest of these pivots has rank at most step * k.
            step = offset // len(starts)
            ends = {m: min(counts[m], i + step) for m, i in starts.items()}
            candidates = await asyncio.gather(*(pivot(m, end - 1) for m, end in ends.items()))
            _, market = min(candidates)
            offset -= ends[market] - starts[market]
            if ends[market] == counts[market]:
                del starts[market]
            else:
                starts[market] = ends[market]
        if len(starts) == 1:
            m, i = next(iter(starts.items()))
            return [q for q in await window(m, i + offset, size) if q]
        windows = await asyncio.gather(*(window(m, i, offset + size) for m, i in starts.items()))
        ranked = []
        for m, rows in zip(starts, windows):
            if not rows:
                continue
            key = await pivot(m, starts[m] + len(rows)) if not rows[-1] else None
            for i in reversed(range(len(rows))):
                if q := rows[i]:
                    key = direction * q[sort], m
                ranked.append((key, i, rows[i]))
        ranked.sort(key=lambda item: item[:2])
        return [q for _, _, q in ranked[offset:offset + size] if q]

    async def catalog(
        self, market="ALL", sort="changePercent", order="desc", page=1, page_size=50,
        include_highlights=False,
    ):
        counts = dict(await self.market_counts())
        markets = list(counts) if market == "ALL" else [market]
        for m in markets:
            if (m, sort) in {("US", "turnover"), ("HK", "marketCap")}:
                counts[m], _ = await self._east_ranking(m, sort, order, 1, 20 if m == "US" else 60)
        selected = {m: counts[m] for m in markets}
        items = await self._ranked_slice(selected, sort, order, (page - 1) * page_size, page_size)
        return {
            "market": market, "page": page, "pageSize": page_size,
            "total": sum(selected.values()), "totalsByMarket": counts,
            "items": items,
            "highlights": await self._market_highlights(market) if include_highlights else None,
        }
