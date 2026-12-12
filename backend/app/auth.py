import asyncio
import hashlib
import os
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import Field

from .core import DATA, D, Problem
from .schemas import Model


def secret():
    if value := os.getenv("JWT_SECRET"):
        return value
    path = DATA / ".jwt-secret"
    try:
        with path.open("x", encoding="ascii") as f:
            value = secrets.token_hex(48)
            f.write(value)
            return value
    except FileExistsError:
        return path.read_text(encoding="ascii").strip()


KEY = secret()


class Login(Model):
    account: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=256)


Money = Annotated[D, Field(ge=0, max_digits=16, decimal_places=2)]


class Capital(Model):
    initial_cash_cny: Money = D("500000")
    initial_cash_usd: Money = D("50000")
    initial_cash_hkd: Money = D("150000")

    def markets(self):
        return {
            "CN": self.initial_cash_cny,
            "US": self.initial_cash_usd,
            "HK": self.initial_cash_hkd,
        }


class Register(Capital):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[^@\s]+$")
    email: str = Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=6, max_length=256)


class Deposit(Model):
    market: Literal["CN", "US", "HK"]
    amount: Annotated[Money, Field(gt=0)]


class Ticket(Model):
    symbol: str = Field(max_length=24)
    side: Literal["BUY", "SELL"]
    order_type: Literal["MARKET", "LIMIT"]
    price: Annotated[D, Field(gt=0, max_digits=16, decimal_places=6)] | None = None
    quantity: int = Field(strict=True, gt=0, le=1_000_000_000)


async def digest(password, salt):
    result = await asyncio.to_thread(
        hashlib.scrypt,
        password.encode(),
        salt=salt,
        n=2**15,
        r=8,
        p=1,
        maxmem=64 * 1024 * 1024,
        dklen=32,
    )
    return salt.hex() + "." + result.hex()


def profile(user):
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "createdAt": user.created_at,
    }


def session(user):
    payload = {"sub": user.id, "exp": datetime.now(UTC) + timedelta(days=7)}
    return {
        "accessToken": jwt.encode(payload, KEY, algorithm="HS256"),
        "user": profile(user),
    }


def claims(token):
    try:
        return jwt.decode(
            token, KEY, algorithms=["HS256"], options={"require": ["sub", "exp"]}
        )
    except jwt.InvalidTokenError:
        raise Problem("UNAUTHORIZED", "请登录或重新登录", 401)


async def current(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
    ],
):
    return claims(credentials.credentials if credentials else "")["sub"]


UserID = Annotated[str, Depends(current)]
