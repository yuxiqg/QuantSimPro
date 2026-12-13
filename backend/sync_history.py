"""Offline historical daily bar sync & CSV import CLI for QuantSim Pro.

Populates `history_bars.db` so historical replay can browse and trade thousands of
stocks at any historical date with zero online rate-limit risk.

Examples:
  python sync_history.py --stats
  python sync_history.py --market CN --limit 300 --delay 0.6 --years 10
  python sync_history.py --market US --limit 200 --delay 0.8 --years 10
  python sync_history.py --market HK --limit 200 --delay 0.6 --years 10
  python sync_history.py --symbols 600519.SH,NVDA.US,00700.HK
  python sync_history.py --import-csv D:\\path\\to\\csv_dir --market CN
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import os
import random
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from sqlalchemy import text


def _configure_db_override(db_path: str | None) -> None:
    if db_path:
        resolved = Path(db_path).expanduser().resolve()
        resolved.parent.mkdir(parents=True, exist_ok=True)
        os.environ["HISTORY_DB_URL"] = f"sqlite+aiosqlite:///{resolved}"


def _normalize_symbol(raw: str, default_market: str) -> tuple[str, str] | None:
    s = raw.strip().upper()
    if not s:
        return None
    if "." in s:
        suffix = s.rsplit(".", 1)[1]
        if suffix in ("SH", "SZ", "BJ"):
            return s, "CN"
        if suffix == "HK":
            code = s.split(".")[0].zfill(5)
            return f"{code}.HK", "HK"
        if suffix == "US":
            return s, "US"
        if suffix == "SS":
            return s.split(".")[0] + ".SH", "CN"
    if default_market == "CN" and s.isdigit() and len(s) == 6:
        if s.startswith(("60", "68")):
            return f"{s}.SH", "CN"
        if s.startswith(("00", "30")):
            return f"{s}.SZ", "CN"
        if s.startswith(("4", "8", "9")):
            return f"{s}.BJ", "CN"
    if default_market == "HK" and s.isdigit() and len(s) <= 5:
        return f"{s.zfill(5)}.HK", "HK"
    if default_market == "US":
        return f"{s}.US", "US"
    return None


def _pick_col(headers: list[str], candidates: tuple[str, ...]) -> str | None:
    lower_map = {h.strip().lower(): h for h in headers}
    for cand in candidates:
        if cand in lower_map:
            return lower_map[cand]
    return None


async def import_csv_path(target: Path, default_market: str) -> None:
    from app import histstore

    await histstore.ensure_schema()
    files = sorted(target.rglob("*.csv")) if target.is_dir() else [target]
    if not files:
        print(f"[!] 未找到任何 CSV 文件: {target}")
        return

    total_symbols = 0
    total_bars = 0
    for idx, fp in enumerate(files, 1):
        grouped: dict[str, dict] = {}
        with fp.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            if not reader.fieldnames:
                continue
            headers = list(reader.fieldnames)
            c_sym = _pick_col(headers, ("symbol", "ts_code", "code", "ticker"))
            c_date = _pick_col(headers, ("date", "trade_date", "time", "datetime", "day"))
            c_open = _pick_col(headers, ("open", "o"))
            c_high = _pick_col(headers, ("high", "h"))
            c_low = _pick_col(headers, ("low", "l"))
            c_close = _pick_col(headers, ("close", "c"))
            c_vol = _pick_col(headers, ("volume", "vol", "v"))
            c_name = _pick_col(headers, ("name", "stock_name"))
            c_lot = _pick_col(headers, ("lot", "lot_size", "lotsize"))
            c_sector = _pick_col(headers, ("sector", "industry"))
            if not (c_date and c_open and c_high and c_low and c_close):
                print(f"[skip] {fp.name}: 缺少必需列 (date/open/high/low/close)")
                continue

            fallback_sym = fp.stem
            for row in reader:
                raw_sym = (row.get(c_sym) if c_sym else fallback_sym) or ""
                parsed = _normalize_symbol(raw_sym, default_market)
                if not parsed:
                    continue
                sym, mkt = parsed
                raw_d = (row.get(c_date) or "").strip().replace("/", "-")
                if len(raw_d) == 8 and raw_d.isdigit():
                    raw_d = f"{raw_d[:4]}-{raw_d[4:6]}-{raw_d[6:8]}"
                raw_d = raw_d[:10]
                if len(raw_d) != 10:
                    continue
                try:
                    op = float(row[c_open])
                    hi = float(row[c_high])
                    lo = float(row[c_low])
                    cl = float(row[c_close])
                    vol = int(float(row[c_vol])) if c_vol and row.get(c_vol) else 0
                except (ValueError, TypeError):
                    continue
                bucket = grouped.setdefault(
                    sym,
                    {
                        "market": mkt,
                        "name": (row.get(c_name) or "").strip() if c_name else "",
                        "lot": int(float(row[c_lot])) if c_lot and row.get(c_lot) else None,
                        "sector": (row.get(c_sector) or "").strip() if c_sector else "",
                        "rows": [],
                    },
                )
                bucket["rows"].append((raw_d, op, hi, lo, cl, vol))

        for sym, info in grouped.items():
            written = await histstore.upsert_daily_bars(
                sym,
                info["market"],
                info["rows"],
                name=info["name"] or None,
                lot=info["lot"],
                sector=info["sector"],
            )
            total_symbols += 1
            total_bars += written
        if idx % 20 == 0 or idx == len(files):
            print(f"[import] {idx}/{len(files)} 文件 | 累计 {total_symbols} 只标的, {total_bars:,} 根日线")

    print(f"[done] CSV 导入完成：共 {total_symbols} 只标的，{total_bars:,} 根日线。")


async def _fetch_directory(feed, market: str, limit: int, delay: float) -> list[dict]:
    """Fetch top `limit` stocks of a market politely via paginated catalog."""
    collected: dict[str, dict] = {}
    page = 1
    page_size = 50
    while len(collected) < limit:
        try:
            res = await feed.catalog(market=market, sort="changePercent", order="desc", page=page, page_size=page_size)
        except Exception as exc:
            print(f"[warn] 拉取 {market} 第 {page} 页目录失败: {exc}")
            break
        items = res.get("items") or []
        if not items:
            break
        for q in items:
            sym = q["symbol"]
            if sym not in collected:
                collected[sym] = q
            if len(collected) >= limit:
                break
        if len(items) < page_size or page * page_size >= res.get("total", 0):
            break
        page += 1
        await asyncio.sleep(max(0.25, delay * 0.7))
    return list(collected.values())


async def sync_online(
    markets: list[str],
    symbols_arg: list[str],
    *,
    limit: int,
    years: int,
    delay: float,
    skip_recent_days: int,
) -> None:
    from app import histstore
    from app.core import Problem
    from app.market import Market, canonical, region

    await histstore.ensure_schema()
    feed = Market()
    cutoff_date = (date.today() - timedelta(days=skip_recent_days)).isoformat()
    bars_limit = max(250, min(5000, years * 260))

    async with histstore.history_engine.connect() as conn:
        existing_rows = (await conn.execute(text("SELECT symbol, last_date FROM hist_symbols"))).all()
    existing_last = {sym: last_d for sym, last_d in existing_rows}

    queue: list[tuple[str, str, str | None, int | None, str]] = []
    if symbols_arg:
        for raw in symbols_arg:
            try:
                sym = canonical(raw)
                queue.append((sym, region(sym), None, None, ""))
            except Problem:
                print(f"[skip] 无效代码: {raw}")
    else:
        for m in markets:
            print(f"[dir] 正在获取 {m} 市场目录（目标 {limit} 只）...")
            entries = await _fetch_directory(feed, m, limit, delay)
            print(f"[dir] {m} 获取到 {len(entries)} 只标的")
            for q in entries:
                queue.append((q["symbol"], m, q.get("name"), q.get("lotSize"), q.get("sector", "")))

    todo = [
        item for item in queue
        if not (existing_last.get(item[0], "") >= cutoff_date and skip_recent_days > 0)
    ]
    skipped = len(queue) - len(todo)
    print(f"[sync] 待同步 {len(todo)} 只（跳过近期已同步 {skipped} 只），单只目标 {bars_limit} 根日线，间隔 ~{delay:.2f}s")

    ok = 0
    failed = 0
    consecutive_errors = 0
    try:
        for idx, (sym, mkt, name, lot, sector) in enumerate(todo, 1):
            try:
                rows = await feed.kline(sym, "1d", bars_limit)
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
                written = await histstore.upsert_daily_bars(
                    sym, mkt, daily_tuples, name=name, lot=lot, sector=sector
                )
                ok += 1
                consecutive_errors = 0
                if idx % 10 == 0 or idx == len(todo) or idx <= 3:
                    print(f"  [{idx}/{len(todo)}] {sym} ({name or sym}) -> {written} 根日线")
            except Exception as exc:
                failed += 1
                consecutive_errors += 1
                print(f"  [{idx}/{len(todo)}] {sym} 失败: {exc}")
                if consecutive_errors >= 5:
                    print("[cooldown] 连续失败 5 次，自动冷却 30 秒以防触发风控...")
                    await asyncio.sleep(30)
                    consecutive_errors = 0
            # Polite jittered sleep between symbols.
            await asyncio.sleep(delay * random.uniform(0.8, 1.25))
    except KeyboardInterrupt:
        print("\n[interrupted] 已安全中断，下次运行会自动断点续传跳过已同步标的。")
    finally:
        await feed.http.aclose()
        await histstore.dispose_history_engine()

    print(f"[done] 本次同步完成：成功 {ok} 只，失败 {failed} 只，跳过 {skipped} 只。")


async def print_stats() -> None:
    from app import histstore

    stats = await histstore.store_stats()
    print(f"离线历史数据库: {histstore.history_url}")
    for m in ("CN", "US", "HK"):
        s = stats[m]
        span = f"{s['minDate']} ~ {s['maxDate']}" if s["minDate"] else "暂无数据"
        print(f"  {m}: {s['symbols']:>5} 只标的 | {s['bars']:>9,} 根日线 | 区间 {span}")
    await histstore.dispose_history_engine()


def main() -> None:
    parser = argparse.ArgumentParser(description="QuantSim Pro 离线历史日线同步与 CSV 导入工具")
    parser.add_argument("--stats", action="store_true", help="查看本地离线历史库统计")
    parser.add_argument("--market", choices=["ALL", "CN", "US", "HK"], default="CN", help="目标市场（默认 CN）")
    parser.add_argument("--limit", type=int, default=200, help="每个市场最多同步多少只股票（默认 200）")
    parser.add_argument("--years", type=int, default=10, help="每只股票拉取多少年日线（默认 10）")
    parser.add_argument("--delay", type=float, default=0.6, help="每次请求间隔秒数（默认 0.6s，防风控）")
    parser.add_argument("--skip-recent-days", type=int, default=3, help="跳过近 N 天内已更新的标的（0=强制重拉）")
    parser.add_argument("--symbols", type=str, default="", help="逗号分隔指定股票代码，如 600519.SH,NVDA.US")
    parser.add_argument("--import-csv", type=str, default="", help="从本地 CSV 文件或目录零风控导入")
    parser.add_argument("--db", type=str, default="", help="自定义 history_bars.db 路径（可选）")
    args = parser.parse_args()

    _configure_db_override(args.db or None)
    sys.path.insert(0, str(Path(__file__).resolve().parent))

    if args.stats:
        asyncio.run(print_stats())
        return
    if args.import_csv:
        asyncio.run(import_csv_path(Path(args.import_csv), "CN" if args.market == "ALL" else args.market))
        return

    markets = ["CN", "US", "HK"] if args.market == "ALL" else [args.market]
    symbols_arg = [s.strip() for s in args.symbols.split(",") if s.strip()]
    asyncio.run(
        sync_online(
            markets,
            symbols_arg,
            limit=max(1, args.limit),
            years=max(1, args.years),
            delay=max(0.25, args.delay),
            skip_recent_days=max(0, args.skip_recent_days),
        )
    )


if __name__ == "__main__":
    main()
