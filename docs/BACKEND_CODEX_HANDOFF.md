# Codex 后端开发交接手册（FastAPI + 真实行情 + 模拟撮合）

本手册用于直接交给 **Codex** 在 `backend/` 目录中实现与前端 100% 兼容的真实股票模拟后端。

---

## 1. 任务目标
在 `D:\File\Documents\Code\QuantSimPro\backend\` 中构建 Python **FastAPI** 服务，严格实现 [docs/API_CONTRACT.md](./API_CONTRACT.md) 中的所有 REST API 与 `/ws/quotes` WebSocket 协议，并满足 [docs/PRD.md](./PRD.md) 的多市场交易规则。

---

## 2. 推荐技术栈与目录结构

- **Web 框架**：FastAPI + Uvicorn (`uvicorn app.main:app --reload --port 8000`)
- **数据库**：SQLAlchemy 2.0 (async) + SQLite（默认开箱即用，通过 `DATABASE_URL` 一键切 PostgreSQL）
- **认证**：JWT (`python-jose` / `PyJWT`) + `passlib[bcrypt]`
- **行情采集与缓存**：`httpx` + `akshare` / `yfinance`（或东方财富/新浪/腾讯公开行情接口 + Yahoo Finance API），配合内存 TTL 缓存（如 `cachetools` / `asyncio` 字典缓存）避免高频请求被上游限流。

建议目录结构：
```text
backend/
├── pyproject.toml / requirements.txt
├── .env.example
└── app/
    ├── main.py                # FastAPI 入口、CORS、生命周期与路由挂载
    ├── config.py              # 环境变量配置（JWT_SECRET, DATABASE_URL, ALLOW_AFTER_HOURS_SIM 等）
    ├── db.py                  # SQLAlchemy 异步引擎与 Session
    ├── models/                # User, CashAccount, Position, Order, TradeFill, CashFlow, Watchlist, EquitySnapshot
    ├── schemas/               # Pydantic v2 模型（字段 camelCase 序列化与 API_CONTRACT.md 保持一致）
    ├── providers/
    │   ├── base.py            # 统一行情 Provider 抽象（quote, batch_quotes, kline, search, indices, orderbook）
    │   ├── cn_hk_provider.py  # A 股 & 港股真实行情源（东方财富 / 腾讯 / 新浪 / akshare，带降级兜底）
    │   └── us_provider.py     # 美股真实行情源（Yahoo Finance / yfinance / Finnhub API Key 可选）
    ├── services/
    │   ├── market_hub.py      # 全局行情缓存池 + 定时轮询订阅标的 + WebSocket 广播中心
    │   ├── trading_engine.py  # 规则校验、市价撮合、限价挂单监控与资金/持仓 Decimal 原子结算
    │   └── portfolio_svc.py   # 多币种汇总、浮动盈亏、每日净值快照与收益曲线
    └── routers/
        ├── auth.py
        ├── markets.py
        ├── stocks.py
        ├── orders.py
        ├── portfolio.py
        ├── watchlist.py
        └── ws.py
```

---

## 3. 真实行情源接入策略（关键要求）

1. **真实性保障**：
   - 严禁在真实后端中伪造随机价格替代真实股票数据。
   - **A 股 (`*.SH` / `*.SZ`) 与港股 (`*.HK`)**：优先通过东方财富（push2.eastmoney.com）或腾讯行情接口（qt.gtimg.cn）获取毫秒级低延迟真实快照与五档盘口，使用东方财富/akshare 获取多周期真实 K 线（1m/5m/15m/1h/1d/1w）。
   - **美股 (`*.US`)**：优先使用 Yahoo Finance Chart/Quote 接口（或 `yfinance` / 可选 `FINNHUB_API_KEY`），同步获取真实实时/盘前盘后价格与多周期 K 线；若公开接口不提供真实五档，可使用最新买一/卖一（bid/ask）构建标准盘口并明确标注。
2. **缓存与防限流**：
   - `market_hub.py` 维护当前被 WebSocket 订阅的 `active_symbols` 集合，后台协程每 **2~3 秒** 批量拉取一次真实报价并广播到对应客户端，绝不要每个客户端单独触发上游 HTTP 请求。
   - K 线数据按 `(symbol, interval)` 缓存（日K/周K 缓存 60s，分钟K 缓存 10s）。
   - 搜索接口 `/api/v1/stocks/search` 应支持直查真实股票字典（A/US/HK 全市场股票均可搜到并下单，不限于初始默认列表）。

---

## 4. 模拟撮合与账务关键约束

1. **金额与数量精度**：数据库及撮合逻辑中所有价格、金额、手续费一律使用 `Decimal`（禁止 float 累乘造成分厘误差）。
2. **原子事务**：下单冻结资金/持仓、市价成交扣款加仓、限价单撤单解冻必须在同一个数据库事务内完成（防并发超卖/双花）。
3. **A 股 T+1 逻辑**：
   - `Position` 表需记录 `quantity`（总持仓）与 `available_quantity`（可卖持仓）或按成交日期计算当日买入锁定量。
   - 买入 A 股增加 `quantity`，不增加当日 `available_quantity`；每日收盘/次日开盘（或按自然日/交易日切换）将 `available_quantity` 归位为 `quantity`。
   - 美股与港股为 T+0，买入后 `available_quantity` 同步增加。
4. **限价单后台撮合**：
   - 当 `market_hub` 收到某标的最新真实价格 `P` 时，触发检查该标的的 `PENDING` 限价单：
     - 限价买单：`P <= limit_price` 时按 `min(P, limit_price)` 成交；
     - 限价卖单：`P >= limit_price` 时按 `max(P, limit_price)` 成交。
   - 成交后通过 WebSocket 向对应登录用户推送 `order_filled` 事件。
5. **字段命名对齐**：
   - 前端 TypeScript 类型全部使用 **camelCase**（如 `changePercent`, `prevClose`, `lotSize`, `availableQuantity`），Pydantic Schema 务必配置 `alias_generator=to_camel, populate_by_name=True` 并以 alias 输出 JSON。

---

## 5. 前端无缝切换联调步骤

后端在 `http://127.0.0.1:8000` 启动后：
1. 修改 `frontend/.env.local`：
   ```env
   VITE_DATA_MODE=api
   VITE_API_BASE_URL=http://127.0.0.1:8000
   VITE_WS_BASE_URL=ws://127.0.0.1:8000
   ```
2. 重启前端 `npm run dev`，确认顶栏状态徽章自动变为 **「真实后端 · 已连接」**。
3. 执行验收清单：
   - [ ] 搜索任意真实股票（如 `600519`、`NVDA`、`00700`）能返回与主流股票网站一致的真实实时价格。
   - [ ] 打开交易终端，K 线与价格跳动通过 `/ws/quotes` 正常实时刷新。
   - [ ] 注册新账号 → 获得初始分币种模拟资金 → 市价买入 100 股 A 股 → 验证 A 股当日可卖为 0（T+1 生效）。
   - [ ] 下单美股限价单 → 挂单出现在当日委托 → 撤单后冻结资金准确退回。
   - [ ] 刷新页面后持仓、委托、成交记录与净值曲线持久保留。
