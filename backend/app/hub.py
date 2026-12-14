import asyncio
import logging
from contextlib import suppress
from dataclasses import dataclass, field
from time import monotonic, time

from fastapi import WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from .auth import claims
from .core import Problem, status
from .db import Order, Position, User, transaction
from .market import BENCH_BY_MARKET, INDICES, STOCK, region
from .portfolio import valuation
from .trading import match, price_matches

log = logging.getLogger("uvicorn.error")


@dataclass(eq=False)
class Peer:
    socket: WebSocket
    user: str | None
    expires: float
    symbols: set = field(default_factory=set)
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=512))


class Hub:
    def __init__(self, market):
        self.market = market
        self.peers = set()

    def send(self, peer, kind, data):
        if peer.queue.full():
            # Close slow clients instead of silently discarding account events.
            self.peers.discard(peer)
            asyncio.create_task(peer.socket.close(code=1013))
        else:
            peer.queue.put_nowait({"type": kind, "data": data})

    def filled(self, user, event):
        for peer in tuple(self.peers):
            if peer.user == user and peer.expires > time():
                self.send(peer, "order_filled", event)

    async def serve(self, ws):
        try:
            token = ws.query_params.get("token")
            identity = claims(token) if token else {}
        except Problem:
            await ws.close(code=1008)
            return
        await ws.accept()
        p = Peer(ws, identity.get("sub"), identity.get("exp", float("inf")))
        self.peers.add(p)

        async def sender():
            while True:
                message = await p.queue.get()
                await ws.send_json(jsonable_encoder(message))

        task = asyncio.create_task(sender())
        try:
            while True:
                msg = await ws.receive_json()
                if not isinstance(msg, dict) or p.expires <= time():
                    await ws.close(code=1008)
                    break
                kind = msg.get("type")
                if kind == "ping":
                    await p.queue.put({"type": "pong", "ts": msg.get("ts")})
                elif kind in ("subscribe", "unsubscribe"):
                    values = msg.get("symbols")
                    if not isinstance(values, list) or len(values) > 200:
                        await ws.close(code=1008)
                        break
                    symbols = {
                        s for s in values if isinstance(s, str) and STOCK.fullmatch(s)
                    }
                    if kind == "subscribe":
                        if len(p.symbols | symbols) > 200:
                            await ws.close(code=1008)
                            break
                        p.symbols.update(symbols)
                    else:
                        p.symbols.difference_update(symbols)
        except (WebSocketDisconnect, ValueError, RuntimeError):
            pass
        finally:
            self.peers.discard(p)
            task.cancel()
            with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
                await task

    async def tick(self):
        orders = Order.__table__.c
        async with transaction() as db:
            pending = (await db.execute(
                select(orders.id, orders.user_id, orders.symbol, orders.order_type, orders.side, orders.price)
                .where(orders.status == "PENDING")
            )).all()
        active = set().union(*(p.symbols for p in self.peers))
        symbols = active | {r.symbol for r in pending}
        if self.peers:
            symbols.update(INDICES)
        quotes = await self.market.batch(symbols, partial=True)
        for order in pending:
            quote = quotes.get(order.symbol)
            # Only reject impossible prices here. match() rechecks ownership,
            # cancellation, session and price under the original write lock.
            if quote is None or not price_matches(order, quote):
                continue
            async with transaction(True, order.user_id) as db:
                event = await match(db, order.user_id, order.id, quote)
            if event:
                self.filled(order.user_id, event)
        for p in tuple(self.peers):
            for symbol in p.symbols | INDICES.keys():
                if q := quotes.get(symbol):
                    keys = ["symbol", "price", "change", "changePercent", "updatedAt"]
                    index = symbol in INDICES
                    if not index:
                        keys += ["high", "low", "volume", "turnover"]
                    self.send(p, "index" if index else "quote", {k: q[k] for k in keys})

    async def poll(self):
        while True:
            start = monotonic()
            try:
                await self.tick()
            except Exception:
                log.exception("行情轮询失败")
            # Slow down automatically when all watched markets are closed to prevent unnecessary upstream traffic.
            any_active = any(status(m) != "CLOSED" for m in ("CN", "US", "HK"))
            target_sleep = 3.0 if any_active else 30.0
            await asyncio.sleep(max(0.2, target_sleep - (monotonic() - start)))

    async def snapshots(self):
        while True:
            try:
                async with transaction() as db:
                    users = list(await db.scalars(select(User.id)))
                    held_symbols = list(await db.scalars(select(Position.symbol).distinct()))
                prefetched = await self.market.batch(
                    [*held_symbols, *BENCH_BY_MARKET.values()], partial=True
                )
                for user in users:
                    try:
                        async with transaction(True, user) as db:
                            await valuation(
                                db,
                                user,
                                self.market,
                                snapshot=True,
                                prefetched=prefetched,
                            )
                    except Problem:
                        log.warning("行情不可用，跳过本次净值快照")
            except Exception:
                log.exception("净值快照失败")
            await asyncio.sleep(60)
