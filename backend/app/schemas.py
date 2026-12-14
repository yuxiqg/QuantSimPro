"""Wire models. Currency calculations retain Decimal precision until JSON serialization."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

MarketCode = Literal["CN", "HK", "US"]
Currency = Literal["CNY", "HKD", "USD"]
Side = Literal["BUY", "SELL"]


class Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid"
    )


class Profile(Model):
    id: str
    username: str
    email: str
    created_at: str


class AuthResult(Model):
    access_token: str
    user: Profile


class MarketIndex(Model):
    symbol: str
    name: str
    market: MarketCode
    price: float
    change: float
    change_percent: float
    status: Literal["OPEN", "PRE", "POST", "CLOSED"]
    updated_at: str


class Quote(MarketIndex):
    code: str
    en_name: str
    currency: Currency
    sector: str
    prev_close: float
    open: float
    high: float
    low: float
    volume: int
    turnover: float
    market_cap: float
    pe_ratio: float
    lot_size: int
    price_limit_pct: int | None
    t_plus: Literal[0, 1]
    sparkline: list[float]


class Rates(Model):
    cny: float = Field(alias="CNY")
    usd: float = Field(alias="USD")
    hkd: float = Field(alias="HKD")
    updated_at: str


class Bar(Model):
    time: int
    open: float
    high: float
    low: float
    close: float
    volume: int


class Level(Model):
    price: float
    volume: int
    volume_available: bool = True


class RecentTrade(Model):
    id: str
    time: str
    price: float
    volume: int
    side: Side


class OrderBook(Model):
    symbol: str
    asks: list[Level]
    bids: list[Level]
    recent_trades: list[RecentTrade]
    updated_at: str
    depth_type: str
    trade_feed_available: bool


class Security(Model):
    symbol: str
    name: str
    market: MarketCode
    currency: Currency


class OrderRecord(Security):
    id: str
    side: Side
    order_type: Literal["MARKET", "LIMIT"]
    quantity: int
    price: float
    fee: float
    status: Literal["FILLED", "CANCELLED", "PENDING", "REJECTED"]
    filled_price: float | None
    filled_quantity: int
    created_at: str
    updated_at: str


class TradeFill(Security):
    id: str
    order_id: str
    side: Side
    quantity: int
    price: float
    amount: float
    fee: float
    executed_at: str


class CashFlow(Model):
    id: str
    currency: Currency
    type: str
    amount: float
    balance_after: float
    symbol: str | None
    description: str
    created_at: str


class Balance(Model):
    market: MarketCode
    currency: Currency
    available: float
    frozen: float
    market_value: float
    initial_capital: float


class Summary(Model):
    base_currency: Literal["CNY"]
    total_equity_cny: float
    total_cash_cny: float
    total_market_value_cny: float
    initial_equity_cny: float
    total_pnl_cny: float
    total_pnl_percent: float
    today_pnl_cny: float
    today_pnl_percent: float
    accounts: dict[MarketCode, Balance]
    updated_at: str


class PositionItem(Security):
    quantity: int
    available_quantity: int
    frozen_quantity: int
    avg_cost: float
    current_price: float
    market_value: float
    unrealized_pnl: float
    unrealized_pnl_percent: float
    today_pnl: float
    weight_percent: float


class EquityPoint(Model):
    date: str
    portfolio_value: float
    portfolio_return_pct: float
    benchmark_return_pct: float


class AccountOverview(Model):
    portfolio: Summary
    positions: list[PositionItem]
    equity_curve: list[EquityPoint]


class Watchlist(Model):
    symbols: list[str]


class MarketHighlights(Model):
    gainers: list[Quote]
    losers: list[Quote]
    active: list[Quote]


class CatalogPage(Model):
    market: Literal["ALL", "CN", "HK", "US"]
    page: int
    page_size: int
    total: int
    totals_by_market: dict[MarketCode, int]
    items: list[Quote]
    highlights: MarketHighlights | None = None
