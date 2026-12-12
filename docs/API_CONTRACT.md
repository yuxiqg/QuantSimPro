# QuantSim Pro — 前后端 API & WebSocket 接口契约

> 本文档为前端（`frontend/`）与后续由 Codex 实现的 FastAPI 后端（`backend/`）之间的**唯一真相源（Single Source of Truth）**。
> 前端 `frontend/src/types/domain.ts` 与 `frontend/src/services/liveClient.ts` 已严格按照本契约编写。

---

## 1. 通用约定

- **Base URL**：`/api/v1`（开发环境通过 Vite 代理至 `http://127.0.0.1:8000`）
- **WebSocket URL**：`/ws/quotes`（开发环境代理至 `ws://127.0.0.1:8000/ws/quotes`）
- **内容格式**：`application/json; charset=utf-8`
- **认证方式**：`Authorization: Bearer <access_token>`（JWT）
- **时间格式**：ISO 8601 UTC 字符串（例如 `2026-12-11T05:30:00Z`），K 线时间戳支持 Unix 秒级整数 `number`。
- **代码规范（`symbol`）**：全站统一唯一代码格式：
  - A 股：`600519.SH`、`000001.SZ`、`300750.SZ`
  - 美股：`AAPL.US`、`NVDA.US`、`TSLA.US`
  - 港股：`00700.HK`、`09988.HK`、`03690.HK`

### 统一响应包装与错误结构

成功响应直接返回 JSON 数据对象/数组（HTTP `200` / `201`）；失败响应统一返回非 2xx 状态码与以下结构：

```json
{
  "error": {
    "code": "INSUFFICIENT_FUNDS",
    "message": "可用资金不足，当前可用 ¥12,500.00，本次预计需要 ¥18,420.00",
    "details": {}
  }
}
```

标准错误码清单：
- `UNAUTHORIZED` (401)：未登录或 Token 过期
- `INVALID_CREDENTIALS` (401)：账号或密码错误
- `VALIDATION_ERROR` (400)：参数校验失败（如非整手下单、超出涨跌停）
- `INSUFFICIENT_FUNDS` (400)：可用资金不足
- `INSUFFICIENT_POSITION` (400)：可卖持仓不足（含 A 股 T+1 当日买入冻结）
- `ORDER_NOT_CANCELLABLE` (400)：订单已成交或已撤销
- `SYMBOL_NOT_FOUND` (404)：股票代码不存在
- `UPSTREAM_UNAVAILABLE` (503)：上游真实行情源暂时不可用

---

## 2. 核心数据类型定义

### 2.1 `MarketType` / `CurrencyType`
```ts
type MarketType = 'CN' | 'US' | 'HK';
type CurrencyType = 'CNY' | 'USD' | 'HKD';
type MarketStatus = 'OPEN' | 'PRE' | 'POST' | 'CLOSED';
```

### 2.2 `MarketIndex`（大盘指数）
```json
{
  "symbol": "000001.SH",
  "name": "上证指数",
  "market": "CN",
  "price": 3412.68,
  "change": 24.35,
  "changePercent": 0.72,
  "status": "OPEN",
  "updatedAt": "2026-12-11T05:30:00Z"
}
```

### 2.3 `StockQuote`（个股实时快照）
```json
{
  "symbol": "600519.SH",
  "code": "600519",
  "name": "贵州茅台",
  "enName": "Kweichow Moutai",
  "market": "CN",
  "currency": "CNY",
  "sector": "食品饮料",
  "price": 1568.50,
  "prevClose": 1546.20,
  "open": 1550.00,
  "high": 1574.00,
  "low": 1545.80,
  "change": 22.30,
  "changePercent": 1.44,
  "volume": 2845100,
  "turnover": 4456200000,
  "marketCap": 1970300000000,
  "peRatio": 23.4,
  "lotSize": 100,
  "priceLimitPct": 10,
  "tPlus": 1,
  "status": "OPEN",
  "sparkline": [1546.2, 1550.0, 1553.5, 1559.0, 1564.2, 1568.5],
  "updatedAt": "2026-12-11T05:30:02Z"
}
```

### 2.4 `KlineBar`（K 线单根数据）
```json
{
  "time": 1765411200,
  "open": 1550.0,
  "high": 1574.0,
  "low": 1545.8,
  "close": 1568.5,
  "volume": 2845100
}
```

### 2.5 `OrderBook`（五档盘口与逐笔成交）
```json
{
  "symbol": "600519.SH",
  "asks": [
    { "price": 1568.60, "volume": 1200 },
    { "price": 1568.70, "volume": 800 }
  ],
  "bids": [
    { "price": 1568.50, "volume": 2300 },
    { "price": 1568.40, "volume": 1500 }
  ],
  "recentTrades": [
    { "id": "t1", "time": "13:30:01", "price": 1568.50, "volume": 300, "side": "BUY" }
  ],
  "updatedAt": "2026-12-11T05:30:02Z"
}
```

---

## 3. REST API 端点清单

### 3.1 账户与认证（Auth）
| 方法 | 路径 | 说明 | 请求体 / 响应 |
| --- | --- | --- | --- |
| `POST` | `/api/v1/auth/register` | 注册模拟盘账号 | Req: `{ username, email, password, initialCashCny?, initialCashUsd?, initialCashHkd? }` → Res: `{ accessToken, user }` |
| `POST` | `/api/v1/auth/login` | 账号登录 | Req: `{ account, password }` → Res: `{ accessToken, user }` |
| `GET` | `/api/v1/auth/me` | 获取当前用户信息 | Res: `UserProfile` |
| `POST` | `/api/v1/auth/reset-account` | 清空实时盘并将全部币种归零 | 无需请求体，返回 `PortfolioSummary` |

### 3.2 实时行情与搜索（Market Data）
| 方法 | 路径 | 说明 | 参数 / 响应 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/markets/indices` | 获取三大市场核心指数 | Res: `MarketIndex[]` |
| `GET` | `/api/v1/markets/fx-rates` | 获取参考汇率（兑 CNY） | Res: `{ CNY: 1, USD: 7.24, HKD: 0.93, updatedAt }` |
| `GET` | `/api/v1/stocks` | 默认观察榜单列表 | Query: `market=ALL\|CN\|US\|HK`, `sort=changePercent\|turnover\|volume`, `order=desc\|asc`, `limit=50` → Res: `StockQuote[]` |
| `GET` | `/api/v1/stocks/catalog` | 全市场实时分页榜单（2.6 万+ 只股票） | Query: `market=ALL\|CN\|US\|HK`, `sort=turnover\|changePercent\|volume\|marketCap\|price`, `order=desc\|asc`, `page=1`, `pageSize=50`, `highlights=false` → Res: `StockCatalogPage` |
| `GET` | `/api/v1/stocks/search` | 跨市场实时模糊搜索 | Query: `q=茅台` & `market=ALL\|CN\|US\|HK` → Res: `StockQuote[]` |
| `GET` | `/api/v1/stocks/{symbol}/quote` | 获取单个标的实时快照 | Res: `StockQuote` |
| `GET` | `/api/v1/stocks/{symbol}/kline` | 获取历史/分时 K 线 | Query: `interval=1m\|5m\|15m\|1h\|1d\|1w`, `limit=120` → Res: `KlineBar[]` |
| `GET` | `/api/v1/stocks/{symbol}/orderbook` | 获取五档盘口与逐笔 | Res: `OrderBook` |

`/stocks/catalog` 默认按 `changePercent` 降序排序。页码从 1 开始，`pageSize` 支持 1 到 100，超出尾页返回空列表。总数以当前排序数据源为准，缺少有效报价的记录会占用原始排名但不展示。美股成交额与港股市值使用东方财富，排序源不可用时返回 503。

### 3.3 模拟交易与订单（Orders）
| 方法 | 路径 | 说明 | 参数 / 响应 |
| --- | --- | --- | --- |
| `POST` | `/api/v1/orders` | 提交买入/卖出委托 | Req: `{ symbol, side: "BUY"\|"SELL", orderType: "MARKET"\|"LIMIT", price?, quantity }` → Res: `OrderRecord` |
| `GET` | `/api/v1/orders` | 查询委托列表 | Query: `status=ALL\|PENDING\|FILLED\|CANCELLED`, `market=ALL\|CN\|US\|HK` → Res: `OrderRecord[]` |
| `DELETE` | `/api/v1/orders/{orderId}` | 撤销待成交限价委托 | Res: `OrderRecord` |
| `GET` | `/api/v1/trades` | 查询成交明细 | Res: `TradeFill[]` |
| `GET` | `/api/v1/cash-flows` | 查询资金流水 | Res: `CashFlowRecord[]` |

### 3.4 持仓、资产与自选（Portfolio & Watchlist）
| 方法 | 路径 | 说明 | 参数 / 响应 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/portfolio/summary` | 获取账户总览（多币种余额、总资产、今日/累计盈亏） | Res: `PortfolioSummary` |
| `GET` | `/api/v1/portfolio/positions` | 获取全部持仓明细 | Res: `PositionItem[]` |
| `GET` | `/api/v1/portfolio/equity-curve` | 获取账户净值曲线 | Query: `range=7D\|1M\|3M\|ALL` → Res: `EquityPoint[]` |
| `GET` | `/api/v1/watchlist` | 获取自选股列表 | Res: `{ symbols: string[] }` |
| `POST` | `/api/v1/watchlist/{symbol}` | 添加自选 | Res: `{ symbols: string[] }` |
| `DELETE` | `/api/v1/watchlist/{symbol}` | 移除自选 | Res: `{ symbols: string[] }` |

---

### 模拟充值和历史炒股

以下接口均需登录。实时充值为 `POST /api/v1/portfolio/deposit`，请求 `{ market, amount }`，响应 `{ market, available }`。充值金额必须为正数，本局本金允许为零，最多两位小数。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/replays` | 当前用户的存档摘要，按最近更新倒序排列 |
| POST | `/api/v1/replays` | 用 `{ symbols, start, interval, capital }` 新建一局，返回 201 和快照 |
| GET | `/api/v1/replays/{id}` | 读取本局快照 |
| POST | `/api/v1/replays/{id}` | 提交 `{ version, kind, symbol?, quantity?, price?, orderId?, amount? }`，返回更新后的快照 |
| POST | `/api/v1/replays/{id}/symbols` | 按 `query`、`page`、`symbols` 或默认目录加载同市场股票，返回 `snapshot` 和 `matches` |
| GET | `/api/v1/replays/{id}/bars` | 按 `symbol` 和 `interval` 获取当前时刻可见的 K 线，支持 1m、5m、15m、1h、1d、1w |

开局参数 `symbols` 为同一市场的 1 至 5 只股票，之后可继续添加，`start` 格式为 YYYY-MM-DD，`interval` 可选 `1d` 和 `1m`。快照包含 `id`、`version`、交易所当地时间 `clock`、`finished`、`market`、`currency`、`capital`、可用资金 `cash`、总资产 `equity`、`stocks`、`pending` 、撤单 `cancelled`、净值曲线 `curve` 和 `events`。`stocks[].bars` 仅返回截至当前时刻的最近 180 根，图表时间按交易所当地钟面编码为 UTC 秒。

`kind` 支持 `step`、`buy`、`sell`、`cancel`、`deposit` 和 `reset`。`reset` 将当前局资金归零，保留股票和回放时刻。买卖需指定股票和股数，省略价格表示市价。撤单需传 `orderId`，充值需传 `amount`。版本过期返回 409，客户端应重新取回存档。

## 4. WebSocket 实时行情协议（`/ws/quotes`）

连接建立后，可选携带 Query Token：`/ws/quotes?token=<jwt>`（若不带 Token 仅推送公共行情，携带 Token 额外推送该用户的限价单成交通知）。

单个连接最多订阅 200 个代码。前端优先订阅当前股票、持仓、自选股，切换账号时自动重连。

### 客户端 → 服务端消息
```json
{ "type": "subscribe", "symbols": ["600519.SH", "AAPL.US", "00700.HK"] }
```
```json
{ "type": "unsubscribe", "symbols": ["00700.HK"] }
```
```json
{ "type": "ping", "ts": 1765411200000 }
```

### 服务端 → 客户端消息
1. **行情跳动推送 (`quote`)**：
```json
{
  "type": "quote",
  "data": {
    "symbol": "AAPL.US",
    "price": 248.62,
    "change": 3.41,
    "changePercent": 1.39,
    "high": 249.10,
    "low": 244.80,
    "volume": 38412000,
    "turnover": 9512000000,
    "updatedAt": "2026-12-11T05:30:05Z"
  }
}
```
2. **指数更新 (`index`)**：
```json
{
  "type": "index",
  "data": {
    "symbol": "000001.SH",
    "price": 3413.12,
    "change": 24.79,
    "changePercent": 0.73,
    "updatedAt": "2026-12-11T05:30:05Z"
  }
}
```
3. **限价单成交推送 (`order_filled`)**（认证连接）：
```json
{
  "type": "order_filled",
  "data": {
    "orderId": "ord_123456",
    "symbol": "AAPL.US",
    "side": "BUY",
    "filledPrice": 248.50,
    "filledQuantity": 10
  }
}
```
4. **心跳回复 (`pong`)**：
```json
{ "type": "pong", "ts": 1765411200000 }
```
