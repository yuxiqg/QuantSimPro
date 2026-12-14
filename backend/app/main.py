import asyncio
import hmac
import os
import secrets
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, FastAPI, Query, WebSocket
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException

from . import auth, histstore, replay, trading
from . import schemas as wire
from .auth import Login, Register, Ticket, UserID
from .core import CURRENCY, FX, FX_AS_OF, D, Problem, unavailable
from .db import (
    Base,
    Cash,
    Fill,
    Flow,
    Order,
    Position,
    User,
    Watch,
    engine,
    transaction,
)
from .hub import Hub
from .market import BENCH_BY_MARKET, DEFAULT, Market, canonical, region
from .portfolio import curve, valuation

feed = Market()
hub = Hub(feed)


@asynccontextmanager
async def lifespan(app):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    await histstore.ensure_schema()
    tasks = [asyncio.create_task(hub.poll()), asyncio.create_task(hub.snapshots())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await feed.http.aclose()
        await engine.dispose()
        await histstore.dispose_history_engine()


app = FastAPI(title="QuantSim Pro", version="1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
api = APIRouter(prefix="/api/v1")
MarketFilter = Literal["ALL", "CN", "HK", "US"]


def error(code, message, status):
    return JSONResponse(
        {"error": {"code": code, "message": message, "details": {}}}, status_code=status
    )


@app.exception_handler(Problem)
async def problem(req, exc):
    return error(exc.code, str(exc), exc.status)


@app.exception_handler(RequestValidationError)
async def invalid(req, exc):
    issue = exc.errors()[0]
    return error(
        "VALIDATION_ERROR", ".".join(map(str, issue["loc"])) + " " + issue["msg"], 400
    )


@app.exception_handler(HTTPException)
async def http_error(req, exc):
    return error("VALIDATION_ERROR", str(exc.detail), exc.status_code)


@app.exception_handler(httpx.HTTPError)
async def upstream(req, exc):
    return await problem(req, unavailable())


@api.post("/auth/register", status_code=201, response_model=wire.AuthResult)
async def register(req: Register):
    user = User(
        username=req.username,
        email=req.email,
        username_key=req.username.casefold(),
        email_key=req.email.casefold(),
        password_hash=await auth.digest(req.password, secrets.token_bytes(16)),
    )
    try:
        async with transaction(True) as db:
            db.add(user)
            await db.flush()
            await trading.initialize(db, user.id, req.markets())
    except IntegrityError:
        raise Problem("VALIDATION_ERROR", "用户名或邮箱已注册")
    return auth.session(user)


@api.post("/auth/login", response_model=wire.AuthResult)
async def login(req: Login):
    key = req.account.strip().casefold()
    async with transaction() as db:
        user = await db.scalar(
            select(User).where(or_(User.username_key == key, User.email_key == key))
        )
    if not user or not hmac.compare_digest(
        user.password_hash,
        await auth.digest(
            req.password, bytes.fromhex(user.password_hash.split(".")[0])
        ),
    ):
        raise Problem("INVALID_CREDENTIALS", "账号或密码错误", 401)
    return auth.session(user)


@api.get("/auth/me", response_model=wire.Profile)
async def me(user: UserID):
    async with transaction() as db:
        row = await db.get(User, user)
        if not row:
            raise Problem("UNAUTHORIZED", "账号不存在", 401)
        return auth.profile(row)


@api.post("/auth/reset-account", response_model=wire.Summary)
async def reset(user: UserID):
    async with transaction(True, user) as db:
        await trading.initialize(db, user, dict.fromkeys(CURRENCY, D(0)), reset=True)
        summary, _ = await valuation(db, user, feed)
        return summary


@api.post("/portfolio/deposit")
async def deposit(req: auth.Deposit, user: UserID):
    async with transaction(True, user) as db:
        cash = await trading.owned(db, Cash, user, market=req.market)
        if cash is None:
            raise Problem("UNAUTHORIZED", "账户不存在", 401)
        cash.initial += req.amount
        trading.cash_entry(db, cash, "DEPOSIT", req.amount)
        return {"market": req.market, "available": float(cash.available)}


api.include_router(replay.routes(feed))


@api.get("/history-store/stats")
async def history_store_stats():
    return await histstore.store_stats()


@api.get("/markets/indices", response_model=list[wire.MarketIndex])
async def indices():
    return await feed.indices()


@api.get("/markets/fx-rates", response_model=wire.Rates)
async def fx():
    return dict(**FX, updatedAt=FX_AS_OF)


@api.get("/stocks", response_model=list[wire.Quote])
async def stocks(
    market: MarketFilter = "ALL",
    sort: Literal["turnover", "changePercent", "volume", "price"] = "changePercent",
    order: Literal["asc", "desc"] = "desc",
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
):
    quotes = await feed.batch(
        [s for s in DEFAULT if market == "ALL" or market == region(s)], partial=True
    )
    if not quotes:
        raise unavailable()
    return sorted(quotes.values(), key=lambda q: q[sort], reverse=order == "desc")[
        :limit
    ]


@api.get("/stocks/catalog", response_model=wire.CatalogPage)
async def catalog(
    market: MarketFilter = "ALL",
    sort: Literal["turnover", "changePercent", "volume", "marketCap", "price"] = "changePercent",
    order: Literal["asc", "desc"] = "desc",
    page: Annotated[int, Query(ge=1)] = 1,
    pageSize: Annotated[int, Query(ge=1, le=100)] = 50,
    highlights: bool = False,
):
    return await feed.catalog(
        market=market,
        sort=sort,
        order=order,
        page=page,
        page_size=pageSize,
        include_highlights=highlights,
    )


@api.get("/stocks/search", response_model=list[wire.Quote])
async def search(
    q: Annotated[str, Query(min_length=1, max_length=80)], market: MarketFilter = "ALL"
):
    return await feed.search(q, market)


@api.get("/stocks/{symbol}/quote", response_model=wire.Quote)
async def quote(symbol: str):
    return await feed.quote(canonical(symbol))


@api.get("/stocks/{symbol}/orderbook", response_model=wire.OrderBook)
async def book(symbol: str):
    return await feed.book(canonical(symbol))


@api.get("/stocks/{symbol}/kline", response_model=list[wire.Bar])
async def bars(
    symbol: str,
    interval: Literal["1m", "5m", "15m", "1h", "1d", "1w"] = "1d",
    limit: Annotated[int, Query(ge=1, le=5000)] = 1000,
):
    return await feed.kline(canonical(symbol), interval, limit)


@api.post("/orders", status_code=201, response_model=wire.OrderRecord)
async def place(req: Ticket, user: UserID):
    q = await feed.quote(canonical(req.symbol))
    async with transaction(True, user) as db:
        order = await trading.place(db, user, req, q)
    if order["status"] == "FILLED" and order["orderType"] == "LIMIT":
        hub.filled(
            user,
            {
                "orderId": order["id"],
                "symbol": q["symbol"],
                "side": order["side"],
                "filledPrice": order["filledPrice"],
                "filledQuantity": order["quantity"],
            },
        )
    return order


@api.get("/orders", response_model=list[wire.OrderRecord])
async def orders(
    user: UserID,
    status: Literal["ALL", "PENDING", "CANCELLED", "FILLED", "REJECTED"] = "ALL",
    market: MarketFilter = "ALL",
    side: Literal["ALL", "BUY", "SELL"] = "ALL",
):
    stmt = select(Order).filter_by(user_id=user)
    for col, value in (
        (Order.status, status),
        (Order.market, market),
        (Order.side, side),
    ):
        if value != "ALL":
            stmt = stmt.where(col == value)
    async with transaction() as db:
        return [
            trading.public(o)
            for o in await db.scalars(stmt.order_by(Order.created_at.desc()))
        ]


@api.delete("/orders/{orderId}", response_model=wire.OrderRecord)
async def cancel(orderId: str, user: UserID):
    async with transaction(True, user) as db:
        return await trading.cancel(db, user, orderId)


@api.get("/trades", response_model=list[wire.TradeFill])
async def trades(user: UserID):
    async with transaction() as db:
        return [
            trading.public(t)
            for t in await db.scalars(
                select(Fill).filter_by(user_id=user).order_by(Fill.executed_at.desc())
            )
        ]


@api.get("/cash-flows", response_model=list[wire.CashFlow])
async def flows(user: UserID):
    async with transaction() as db:
        return [
            trading.public(f)
            for f in await db.scalars(
                select(Flow).filter_by(user_id=user).order_by(Flow.id.desc())
            )
        ]


@api.get("/portfolio/summary", response_model=wire.Summary)
async def portfolio(user: UserID):
    async with transaction() as db:
        summary, _ = await valuation(db, user, feed)
        return summary


@api.get("/portfolio/positions", response_model=list[wire.PositionItem])
async def positions(user: UserID):
    async with transaction() as db:
        _, rows = await valuation(db, user, feed)
        return rows


@api.get("/portfolio/equity-curve", response_model=list[wire.EquityPoint] | wire.AccountOverview)
async def equity(
    user: UserID,
    range: Literal["7D", "1M", "3M", "ALL"] = "ALL",
    market: MarketFilter = "ALL",
    overview: bool = False,
):
    async with transaction() as db:
        held = list(await db.scalars(select(Position.symbol).filter_by(user_id=user)))
    prefetched = await feed.batch(held, partial=False) if held else {}
    bench = await feed.batch(list(BENCH_BY_MARKET.values()), partial=True)
    prefetched.update(bench)
    async with transaction(True, user) as db:
        return await curve(db, user, feed, range, market=market, prefetched=prefetched, overview=overview)


async def watch_symbols(db, user):
    return {
        "symbols": list(
            await db.scalars(
                select(Watch.symbol).filter_by(user_id=user).order_by(Watch.id)
            )
        )
    }


@api.get("/watchlist", response_model=wire.Watchlist)
async def watchlist(user: UserID):
    async with transaction() as db:
        return await watch_symbols(db, user)


@api.post("/watchlist/{symbol}", response_model=wire.Watchlist)
async def watch(symbol: str, user: UserID):
    symbol = canonical(symbol)
    await feed.quote(symbol)
    async with transaction(True, user) as db:
        if not await trading.owned(db, Watch, user, symbol=symbol):
            db.add(Watch(user_id=user, symbol=symbol))
        return await watch_symbols(db, user)


@api.delete("/watchlist/{symbol}", response_model=wire.Watchlist)
async def unwatch(symbol: str, user: UserID):
    async with transaction(True, user) as db:
        row = await trading.owned(db, Watch, user, symbol=canonical(symbol))
        if row:
            await db.delete(row)
        return await watch_symbols(db, user)


@app.websocket("/ws/quotes")
async def websocket(socket: WebSocket):
    await hub.serve(socket)


app.include_router(api)


def _resolve_frontend_dist() -> Path | None:
    candidates = []
    if env_dir := os.getenv("FRONTEND_DIST"):
        candidates.append(Path(env_dir))
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "static")
        candidates.append(Path(sys.executable).resolve().parent / "static")
    backend_dir = Path(__file__).resolve().parents[1]
    candidates.append(backend_dir / "static")
    candidates.append(backend_dir.parent / "frontend" / "dist")
    for candidate in candidates:
        if (candidate / "index.html").is_file():
            return candidate.resolve()
    return None


FRONTEND_DIST = _resolve_frontend_dist()
if FRONTEND_DIST:
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith(("api/", "ws/")):
            raise HTTPException(status_code=404, detail="Not Found")
        if full_path:
            target = (FRONTEND_DIST / full_path).resolve()
            if target.is_relative_to(FRONTEND_DIST) and target.is_file():
                return FileResponse(target)
        return FileResponse(FRONTEND_DIST / "index.html")
