import os
from contextlib import asynccontextmanager
from decimal import Decimal
from typing import ClassVar
from uuid import uuid4

from sqlalchemy import ForeignKey, String, UniqueConstraint, event, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import TypeDecorator

from .core import DATA, now


class Exact(TypeDecorator):
    """Store base-10 decimals without SQLite's binary REAL conversion."""

    impl = String
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return None if value is None else format(Decimal(value), "f")

    def process_result_value(self, value, dialect):
        return Decimal(value) if value is not None else None


class Base(DeclarativeBase):
    type_annotation_map: ClassVar = {Decimal: Exact()}


def uid():
    return uuid4().hex


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    username: Mapped[str]
    email: Mapped[str]
    username_key: Mapped[str] = mapped_column(unique=True)
    email_key: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=now)


class Owned:
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)


class Replay(Owned, Base):
    __tablename__ = "replays"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    updated_at: Mapped[str] = mapped_column(default=now)
    version: Mapped[int] = mapped_column(default=0)
    state: Mapped[str]
    tape: Mapped[bytes] = mapped_column(deferred=True)


class Cash(Owned, Base):
    __tablename__ = "cash"
    __table_args__ = (UniqueConstraint("user_id", "market"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    market: Mapped[str]
    available: Mapped[Decimal]
    frozen: Mapped[Decimal] = mapped_column(default=0)
    initial: Mapped[Decimal]


class Position(Owned, Base):
    __tablename__ = "positions"
    __table_args__ = (UniqueConstraint("user_id", "symbol"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    symbol: Mapped[str]
    market: Mapped[str]
    name: Mapped[str]
    quantity: Mapped[int]
    cost: Mapped[Decimal]  # remaining total acquisition cost including fees
    frozen: Mapped[int]
    buy_day: Mapped[str]
    bought: Mapped[int]


class Order(Owned, Base):
    __tablename__ = "orders"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    symbol: Mapped[str] = mapped_column(index=True)
    name: Mapped[str]
    market: Mapped[str]
    currency: Mapped[str]
    side: Mapped[str]
    order_type: Mapped[str]
    price: Mapped[Decimal]
    quantity: Mapped[int]
    reserved: Mapped[Decimal]
    status: Mapped[str] = mapped_column(index=True)
    filled_price: Mapped[Decimal | None]
    filled_quantity: Mapped[int] = mapped_column(default=0)
    fee: Mapped[Decimal] = mapped_column(default=0)
    created_at: Mapped[str] = mapped_column(default=now)
    updated_at: Mapped[str] = mapped_column(default=now)


class Fill(Owned, Base):
    __tablename__ = "fills"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), unique=True)
    symbol: Mapped[str]
    name: Mapped[str]
    market: Mapped[str]
    currency: Mapped[str]
    side: Mapped[str]
    price: Mapped[Decimal]
    quantity: Mapped[int]
    amount: Mapped[Decimal]
    fee: Mapped[Decimal]
    executed_at: Mapped[str] = mapped_column(default=now)


class Flow(Owned, Base):
    __tablename__ = "flows"
    id: Mapped[int] = mapped_column(primary_key=True)
    currency: Mapped[str]
    type: Mapped[str]
    amount: Mapped[Decimal]
    balance_after: Mapped[Decimal]
    symbol: Mapped[str | None]
    description: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=now)


class Watch(Owned, Base):
    __tablename__ = "watchlist"
    __table_args__ = (UniqueConstraint("user_id", "symbol"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    symbol: Mapped[str]


class Snapshot(Owned, Base):
    __tablename__ = "equity"
    __table_args__ = (UniqueConstraint("user_id", "date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[str]
    value: Mapped[Decimal]
    benchmark: Mapped[Decimal | None]


class MarketSnapshot(Owned, Base):
    __tablename__ = "market_equity"
    __table_args__ = (UniqueConstraint("user_id", "market", "date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    market: Mapped[str]
    date: Mapped[str]
    value: Mapped[Decimal]
    benchmark: Mapped[Decimal | None]


url = os.getenv("DATABASE_URL", f"sqlite+aiosqlite:///{DATA / 'quantsim.db'}")
engine = create_async_engine(
    url, connect_args={"timeout": 30} if url.startswith("sqlite") else {}
)
if engine.dialect.name == "sqlite":

    @event.listens_for(engine.sync_engine, "connect")
    def configure_sqlite(connection, _):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


Session = async_sessionmaker(engine, expire_on_commit=False)


@asynccontextmanager
async def transaction(write=False, user_id=None):
    async with Session.begin() as db:
        if engine.dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE" if write else "BEGIN"))
        elif write and user_id:
            from sqlalchemy import select

            await db.execute(
                select(User.id).where(User.id == user_id).with_for_update()
            )
        yield db
