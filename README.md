# QuantSim Pro · 实时模拟交易与历史炒股

支持 A 股、美股和港股的模拟交易。行情大厅默认按涨跌幅降序排列，股票数量随行情源和排序字段变化。

## Windows 桌面版

先退出旧版服务，再双击 [股票模拟器](./股票模拟器.lnk) 或 [QuantSimDesktop.exe](./release/QuantSimPro/QuantSimDesktop.exe)。窗口打开后，右键任务栏中的图标，选择“固定到任务栏”。关闭窗口会同时停止本地服务，无需保留 CMD 窗口。

桌面版依赖 Windows WebView2。使用新打包的版本时，先完整解压 ZIP，再运行 `QuantSimPro/QuantSimPro.exe`。请将同目录的 `_desktop/` 与 EXE 放在一起，避免同时运行两个版本。

## 一键打包 Windows 桌面版

在已配置依赖的电脑上，双击项目根目录的 [build_release.bat](./build_release.bat)。脚本会调用 `backend/package_release.py`，默认执行 `--bump patch --build-frontend`：自动重新编译前端到 `frontend/dist/`、递增 `VERSION` 与 `frontend/package.json` 的修订版本号、使用 PyInstaller 构建桌面程序，再校验未混入本机数据并压缩生成版本化分发包。

| 输出路径 | 用途 |
| --- | --- |
| `release/v<版本号>/QuantSimPro-v<版本号>.zip` | 分发给其他电脑的完整压缩包 |
| `release/v<版本号>/QuantSimPro/QuantSimPro.exe` | 本机验证刚生成的程序 |

**验证新包时请直接打开新 EXE。** 根目录快捷方式仍指向原安装目录 `release/QuantSimPro/QuantSimDesktop.exe`。在项目根目录 `QuantSimPro/` 的 PowerShell 中也可按需传参执行（退出码 0 表示成功）：

```powershell
# 自动化打包（默认 --bump patch，不暂停等待按键）
& '.\build_release.bat' --no-pause

# 按次版本或主版本递增打包
& '.\build_release.bat' --bump minor --no-pause

# 指定版本号或覆盖重打当前 VERSION 目录
& '.\build_release.bat' --version 1.3.0 --no-pause
& '.\build_release.bat' --overwrite --no-pause
```

更多参数可通过 `& '.\build_release.bat' --help` 查看（如 `--skip-frontend` 跳过前端编译）。

在解压后的 `QuantSimPro/` 目录可运行以下自检。程序使用临时数据库检查桌面页面加载和服务退出。退出码应为 0。

```powershell
$p = Start-Process -FilePath .\QuantSimPro.exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
$p.ExitCode
```

## 资金与历史炒股

- 注册时可以分别填写人民币、美元、港币本金。已有账户可在实时盘点“充值”，增加指定市场的模拟本金，保留交易和持仓。充值不计入盈利，无需支付。
- 在实时盘确认重置后，三个币种的资金都会归零，实时持仓、委托和流水清空。历史盘的重置仅影响当前存档。已有资金只需通过“充值”追加。
- 登录后点“历史炒股”自动打开最近使用的存档。首次进入默认从约一年前的日线开始，本金为 50 万人民币、5 万美元和 15 万港币。点顶部“选择日期”可另存一局，选择日期、日线或分钟线，并分别填写三种本金，允许填 0。原存档可在“存档”中继续。
- 交易终端、行情大厅、持仓资产、委托流水共用同一个历史时钟。切换页面时继续运行，返回实时盘后保留最后进度。默认每 60 秒推进一个交易分钟，日线每 24 小时推进一个交易日。可直接点下一分钟、下一交易日，或选倍速。日线 86400× 约每秒推进一个交易日。
- 每局可同时交易 A 股、美股和港股，三种货币分别记账。分钟盘统一按北京时间推进，只有当前时刻有有效成交的股票可以下单。行情大厅按本局已加载的股票排名，可搜索或点“加载更多股票”。榜单不代表历史全市场。
- 日线使用已过去的交易日。分钟盘可请求近 30 天内的起点，每局最多覆盖 7 个自然日，实际以数据源为准。更早日期可选日线。
- 开局联网获取 Yahoo Finance 或东方财富历史行情。K 线只显示到当前回放时刻，市价按当前收盘价模拟成交，未成交限价单按后续 K 线的开盘价和高低价撮合。使用现行名称、手数和模拟费率，未还原历史逐笔盘口、分红送股或规则变更。

## 本地数据与迁移

- 桌面版将模拟账户、历史存档、持仓、流水和本机认证密钥保存在 EXE 旁的 `data/`。源码版使用 `backend/data/`。分发时只发送新生成的 ZIP，保留本机数据和备份。
- 如需沿用旧版账户，先完全关闭旧版，在第一次启动新版前将旧程序旁的整个 `data/` 复制到新程序旁。保留原目录做备份。若目标已有数据，请勿覆盖。

## 首次配置与源码启动

构建需要 Python 3.12、Node.js 和 npm。新环境在项目根目录的 PowerShell 中执行以下命令。已有可用依赖时可跳过。

```powershell
py -3.12 -m venv backend\.venv312
.\backend\.venv312\Scripts\python.exe -m pip install -r backend\requirements.txt pyinstaller
npm.cmd --prefix frontend ci
```

从源码启动浏览器版时，以下命令让 FastAPI 使用刚构建的页面。默认地址为 `http://127.0.0.1:8000`，端口被占用时以终端显示为准。按 `Ctrl+C` 停止服务。

```powershell
npm.cmd --prefix frontend run build
$env:FRONTEND_DIST = (Resolve-Path .\frontend\dist).Path
.\backend\.venv312\Scripts\python.exe .\backend\launcher.py
```

在 `frontend/` 下用 `node --test tests/terminal.cjs` 运行前端回归测试。后端验证方式见 [后端说明](./backend/README.md)。

## 目录结构（`QuantSimPro/`）

- **`build_release.bat`**：一键构建前端并调用 `backend/package_release.py` 打包 Windows 桌面程序与版本化 ZIP 分发包
- **`VERSION`**：当前语义化版本号（打包递增或指定版本时与 `frontend/package.json` 同步更新）
- **`release/`**：版本化打包产物（`release/v<版本号>/`）与本机桌面版安装目录（`release/QuantSimPro/`）
- **`backend/`**：Python FastAPI + WebSocket + SQLite 后端、打包脚本（`package_release.py` / `quantsim.spec`）与静态资源（`backend/static/`）
- **`frontend/`**：React 19 + TypeScript + Vite + Tailwind CSS v4 + TradingView Lightweight Charts 前端源码
- **`docs/`**：[PRD.md](./docs/PRD.md)、[API_CONTRACT.md](./docs/API_CONTRACT.md)、[BACKEND_CODEX_HANDOFF.md](./docs/BACKEND_CODEX_HANDOFF.md)
