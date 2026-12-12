# QuantSim Pro 后端

本地交易终端连接 FastAPI、WebSocket 和 SQLite。HTTP 接口位于 `/api/v1`，Swagger UI 位于 `/docs`，行情订阅路径为 `/ws/quotes`。

## 启动

Windows 桌面模式在 `backend/` 下运行 `.\.venv312\Scripts\python.exe launcher.py --desktop`。源码模式下前端静态资源按 `FRONTEND_DIST` → `backend/static/` → `frontend/dist/` 顺序加载（若 `backend/static/` 已有旧构建，建议通过 `FRONTEND_DIST` 指向 `frontend/dist/` 或同步更新）。程序使用 WebView2 和本机回环地址，默认从 18761 开始选择空闲端口。加 `--self-test` 会用临时数据库检查窗口加载及服务退出。打包后的 EXE 默认使用桌面模式。

在 `backend/` 目录下使用 Python 3.12。当前工作区已准备好 `.venv312`，可直接运行最后一行。

```powershell
python -m venv .venv312
.\.venv312\Scripts\python -m pip install -r requirements.txt
.\.venv312\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --log-level warning
```

在 `frontend/` 下运行 `npm run dev` 可打开交易界面。前端通过 `.env.local` 中的 `VITE_DATA_MODE=api` 选择后端。公共行情允许匿名访问，账户操作使用 Bearer JWT。订阅私人成交通知时在 WebSocket 握手中传入 `?token=<jwt>`。登录、切换账号和退出时，前端自动重建连接。

## 行情和交易

- 历史盘使用 `/api/v1/replays`。每局保存压缩行情、独立账户和版本号，客户端按版本推进单根 K 线。所有成交都使用已到达的回放时间，实时行情推送不参与历史撮合。
- 实时盘通过 `POST /api/v1/portfolio/deposit` 增加本金与可用余额，写入 `DEPOSIT` 流水。历史盘充值和归零通过单局操作接口完成。实时账户重置时强制将三个币种归零。历史端使用 `/replays/{id}/symbols` 载入股票，`/replays/{id}/bars` 聚合当前时刻已可见的 K 线。

- 行情大厅默认按涨跌幅展示跨市场分页榜单。新浪提供常规排序，美股成交额和港股市值使用东方财富，源不可用时提示切换排序或重试。搜索另行查询东方财富与腾讯股票字典。行情快照来自腾讯及东方财富，美股盘前盘后补充查询 Yahoo Finance。
- K 线使用东方财富与 Yahoo Finance 的真实 OHLCV。分钟线缓存 10 秒，日线和周线缓存 60 秒。后台每 2.5 秒轮询订阅标的和未成交委托，即使账户断开 WebSocket，挂单仍可撮合。
- 盘口按数据源提供的档数返回。美股公开源通常只有买一卖一。港股五档源不可用时优先展示新浪的买一卖一，缺失的挂量标记为 `volumeAvailable=false`。逐笔源断连时返回空数组和 `tradeFeedAvailable=false`。当前端点没有可用报价时返回 `503 UPSTREAM_UNAVAILABLE`。
- 三个市场独立结算。沪深京股票实行 T+1，按北京时间自然日解除当日买入锁定。美股、港股实行 T+0。卖出限价单占用可卖持仓。买入限价单冻结按委托价算出的金额与费用，成交时按实际成交价结算差额。
- SQLite 文件位于 `data/quantsim.db`。资金、成本和价格以十进制文本无损保存，账务运算使用 Decimal。每次结算在一个数据库事务中完成。净值按北京时间逐日保存，服务运行时每分钟更新当日点，基准采用沪深 300。新账户从注册日开始积累曲线。

## 配置

| 环境变量 | 默认值或用途 |
| --- | --- |
| `DATABASE_URL` | 默认使用 `data/quantsim.db` 的异步 SQLite 连接 |
| `JWT_SECRET` | 本地首次启动自动生成密钥并存入 `data/.jwt-secret`，重启后原 JWT 仍有效 |
| `ALLOW_AFTER_HOURS_SIM` | 默认为 `true`，允许休市时按最新可用价模拟撮合。设为 `false` 后，休市时仅接受限价挂单，开市后再撮合 |
| `USD_CNY`、`HKD_CNY` | 参考折算汇率，默认分别为 7.24、0.93 |
| `FX_AS_OF` | 参考汇率的 UTC 生效时间，更新汇率时一并设置 |

## 打包发布

可在项目根目录（`QuantSimPro/`）双击 `build_release.bat` 一键打包，或在 `backend/` 目录下直接调用 `package_release.py`：

```powershell
.\.venv312\Scripts\python.exe package_release.py --bump patch --build-frontend
```

`quantsim.spec` 直接从 `../frontend/dist` 打包静态页面到 `_desktop/static`，输出目录为 `release/v<版本号>/QuantSimPro/` 及同级 `QuantSimPro-v<版本号>.zip`（自动排除 `.jwt-secret` 与数据库文件）。支持 `--version <X.Y.Z>`、`--bump patch|minor|major`、`--overwrite`、`--build-frontend`。

## 验证

在 `backend/` 目录下执行。在线验收需要本地服务和外网，每次会注册独立模拟账户。

```powershell
.\.venv312\Scripts\python -m unittest discover -s tests -p "test_*.py" -v
.\.venv312\Scripts\python tests/acceptance.py
```

在线验收覆盖跨市场搜索、六周期 K 线、盘口、注册登录、整手及涨跌停校验、T+1/T+0、并发下单、撤单退款、账户流水、净值和 WebSocket 事件。内存库测试覆盖次日解锁、零股清仓、休市委托和挂单跨价成交的结算。
