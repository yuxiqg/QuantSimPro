from pydantic.alias_generators import to_camel
from sqlalchemy import delete, select

from .core import AFTER_HOURS, CURRENCY, FX, D, Problem, day, money, now, status
from .db import Cash, Fill, Flow, MarketSnapshot, Order, Position, Snapshot


def public(row):
    fields = {
        to_camel(c.name): getattr(row, c.name)
        for c in row.__table__.columns
        if c.name not in {"user_id", "reserved"}
    }
    fields["id"] = str(fields["id"])
    return fields


async def owned(db, model, user, **filters):
    return (
        await db.scalars(select(model).filter_by(user_id=user, **filters))
    ).one_or_none()


def fee(market, side, price, qty):
    total = price * qty
    if market == "US":
        return money(max(D(1), D(".005") * qty))
    if market == "HK":
        return money(max(D(3), total * D(".0003"))) + money(total * D(".001"))
    stamp = money(total * D(".0005")) if side == "SELL" else D(0)
    return money(max(D(5), total * D(".00025"))) + stamp


def available(pos):
    if not pos:
        return 0
    locked = pos.bought if pos.market == "CN" and pos.buy_day == day() else 0
    return pos.quantity - pos.frozen - locked


def cash_entry(db, cash, kind, amount, symbol=None):
    cash.available += amount
    descriptions = {
        "INIT": "初始模拟资金",
        "DEPOSIT": "模拟充值",
        "RESET": "重置模拟资金",
        "BUY": "买入成交",
        "SELL": "卖出成交",
        "FREEZE": "委托冻结",
        "UNFREEZE": "释放冻结资金",
        "FEE": "交易费用",
    }
    db.add(
        Flow(
            user_id=cash.user_id,
            currency=CURRENCY[cash.market],
            type=kind,
            amount=amount,
            balance_after=cash.available,
            symbol=symbol,
            description=descriptions[kind],
        )
    )


async def initialize(db, user, capitals, reset=False):
    if reset:
        for model in (Fill, Flow, Order, Position, Snapshot, MarketSnapshot, Cash):
            await db.execute(delete(model).where(model.user_id == user))
    equity = D(0)
    today = day()
    for market, initial in capitals.items():
        cash = Cash(
            user_id=user, market=market, available=D(0), frozen=D(0), initial=initial
        )
        db.add(cash)
        cash_entry(db, cash, "RESET" if reset else "INIT", initial)
        db.add(MarketSnapshot(user_id=user, market=market, date=today, value=money(initial)))
        equity += initial * FX[CURRENCY[market]]
    db.add(Snapshot(user_id=user, date=today, value=money(equity)))
    await db.flush()


def executable(order, quote):
    if not AFTER_HOURS and status(order.market) != "OPEN":
        return False
    return price_matches(order, quote)


def price_matches(order, quote):
    if order.order_type == "MARKET":
        return True
    return (
        quote["price"] <= order.price
        if order.side == "BUY"
        else quote["price"] >= order.price
    )


def release(db, order, cash, pos):
    if order.reserved:
        cash.frozen -= order.reserved
        cash_entry(db, cash, "UNFREEZE", order.reserved, order.symbol)
        order.reserved = D(0)
    if order.side == "SELL":
        pos.frozen -= order.quantity


async def fill(db, order, quote, cash, pos, reserved):
    if reserved:
        release(db, order, cash, pos)
    price, qty = quote["price"], order.quantity
    amount = money(price * qty)
    charge = fee(order.market, order.side, price, qty)
    if order.side == "BUY":
        if not pos:
            pos = Position(
                user_id=order.user_id,
                symbol=order.symbol,
                market=order.market,
                name=order.name,
                quantity=0,
                cost=D(0),
                frozen=0,
                bought=0,
                buy_day=day(),
            )
            db.add(pos)
        pos.cost += amount + charge
        pos.quantity += qty
        pos.bought = (pos.bought if pos.buy_day == day() else 0) + qty
        pos.buy_day = day()
        cash_entry(db, cash, "BUY", -amount, order.symbol)
    else:
        pos.cost = pos.cost * (pos.quantity - qty) / pos.quantity
        pos.quantity -= qty
        if not pos.quantity:
            await db.delete(pos)
        cash_entry(db, cash, "SELL", amount, order.symbol)
    cash_entry(db, cash, "FEE", -charge, order.symbol)
    order.status, order.filled_price, order.filled_quantity = "FILLED", price, qty
    order.fee, order.updated_at = charge, now()
    db.add(
        Fill(
            user_id=order.user_id,
            order_id=order.id,
            symbol=order.symbol,
            name=order.name,
            market=order.market,
            currency=order.currency,
            side=order.side,
            price=price,
            quantity=qty,
            amount=amount,
            fee=charge,
            executed_at=order.updated_at,
        )
    )
    await db.flush()


async def place(db, user, req, q):
    market, symbol = q["market"], q["symbol"]
    qty = req.quantity
    pos = await owned(db, Position, user, symbol=symbol)
    cash = await owned(db, Cash, user, market=market)
    avail = available(pos)
    if req.side == "SELL" and qty > avail:
        raise Problem("INSUFFICIENT_POSITION", f"当前可卖 {avail} 股")
    if qty % q["lotSize"] and not (req.side == "SELL" and qty == avail):
        raise Problem("VALIDATION_ERROR", f"整手委托须为 {q['lotSize']} 股的整数倍")
    price = req.price if req.order_type == "LIMIT" else q["price"]
    if price is None:
        raise Problem("VALIDATION_ERROR", "限价单需要委托价")
    if q["priceLimitPct"] is not None and req.order_type == "LIMIT":
        delta = D(q["priceLimitPct"]) / 100
        lower, upper = (money(q["prevClose"] * (1 + x)) for x in (-delta, delta))
        if not lower <= price <= upper:
            raise Problem("VALIDATION_ERROR", f"委托价超出涨跌停区间 {lower}–{upper}")
    amount = money(price * qty)
    charge = fee(market, req.side, price, qty)
    reserve = amount + charge if req.side == "BUY" else max(D(0), charge - amount)
    if cash.available < reserve:
        raise Problem(
            "INSUFFICIENT_FUNDS", f"可用 {cash.available}，委托需要 {reserve}"
        )
    order = Order(
        user_id=user,
        symbol=symbol,
        market=market,
        currency=q["currency"],
        name=q["name"],
        side=req.side,
        order_type=req.order_type,
        price=price,
        quantity=qty,
        reserved=D(0),
        status="PENDING",
    )
    db.add(order)
    await db.flush()
    if executable(order, q):
        await fill(db, order, q, cash, pos, False)
    elif req.order_type == "MARKET":
        raise Problem("VALIDATION_ERROR", "休市期间仅可提交限价委托")
    else:
        if reserve:
            order.reserved = reserve
            cash.frozen += reserve
            cash_entry(db, cash, "FREEZE", -reserve, symbol)
        if order.side == "SELL":
            pos.frozen += qty
    return public(order)


async def cancel(db, user, order_id):
    order = await owned(db, Order, user, id=order_id)
    if not order or order.status != "PENDING":
        raise Problem("ORDER_NOT_CANCELLABLE", "未找到可撤销的委托")
    cash = await owned(db, Cash, user, market=order.market)
    pos = await owned(db, Position, user, symbol=order.symbol)
    release(db, order, cash, pos)
    order.status, order.updated_at = "CANCELLED", now()
    return public(order)


async def match(db, user, order_id, quote):
    order = await owned(db, Order, user, id=order_id)
    if not order or order.status != "PENDING" or not executable(order, quote):
        return None
    cash = await owned(db, Cash, user, market=order.market)
    pos = await owned(db, Position, user, symbol=order.symbol)
    await fill(db, order, quote, cash, pos, True)
    return {
        "orderId": order.id,
        "symbol": order.symbol,
        "side": order.side,
        "filledPrice": order.filled_price,
        "filledQuantity": order.quantity,
    }
