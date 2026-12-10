# -*- coding: utf-8 -*-
# @Time    : 2026-12-10 11:51:49
# @Author  : yangyuexiong
# @File    : security.py

import json
import secrets

from fastapi import Depends, Header
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.custom_exception import CustomException
from app.db.redis_client import get_redis_pool, get_value, set_key_value
from app.db.session import get_db_session
from app.models.admin import Admin


class Token:
    def __init__(self):
        """初始化令牌及有效期。"""
        self.token = None
        self.timeout = 3600 * 24 * 30

    async def gen_token(self):
        """生成并保存随机登录令牌。"""
        token = secrets.token_urlsafe(32)
        self.token = token
        return token

    @staticmethod
    async def get_user_info(token: str):
        """按令牌读取用户信息。"""
        query_user_info = await get_value(token)
        if not query_user_info:
            return False
        user_info = json.loads(query_user_info)
        return user_info

    @staticmethod
    def _token_index_key(key: str) -> str:
        """构建按用户键维护活跃令牌集合的 Redis 索引键。"""
        return f"{key}__tokens"

    async def revoke_tokens(self, key: str) -> int:
        """通过用户令牌集合索引撤销该用户的全部旧令牌，避免使用 KEYS 扫描。"""
        pool = await get_redis_pool()
        index_key = self._token_index_key(key)
        old_tokens = [token for token in await pool.smembers(index_key) if token]
        if not old_tokens:
            return 0
        logger.debug(f"revoke tokens: index={index_key} count={len(old_tokens)}")
        await pool.delete(*old_tokens, index_key)
        return len(old_tokens)

    async def _store_token(self, key: str, user_info_json_str: str) -> str:
        """生成新令牌并写入用户信息与用户令牌集合索引。"""
        await self.gen_token()
        pool = await get_redis_pool()
        index_key = self._token_index_key(key)
        await set_key_value(self.token, user_info_json_str, self.timeout)
        await pool.sadd(index_key, self.token)
        await pool.expire(index_key, self.timeout)
        return self.token

    async def single_login(self, key: str, user_info_json_str: str):
        """撤销同一用户的旧令牌后登记本次登录。"""
        await self.revoke_tokens(key)
        await self._store_token(key, user_info_json_str)

    async def many_login(self, key: str, user_info_json_str: str):
        """登记允许多端并存的登录令牌。"""
        await self._store_token(key, user_info_json_str)


async def get_token_header(token: str = Header()):
    """校验请求头令牌并返回用户信息。"""
    query_user_info = await get_value(token)
    if not query_user_info:
        raise CustomException(status_code=401, detail="未授权")
    user_info = json.loads(query_user_info)
    return user_info


async def check_admin_existence(user_info: dict = Depends(get_token_header), db: AsyncSession = Depends(get_db_session)):
    """检查当前用户在数据库中的记录。"""
    try:
        admin_id = int(user_info.get("id"))
    except (TypeError, ValueError):
        raise CustomException(status_code=401, detail="无效的用户身份")
    stmt = select(Admin).where(Admin.id == admin_id)
    admin = (await db.execute(stmt)).scalars().first()
    if not admin:
        raise CustomException(status_code=404, detail=f"后台用户 {admin_id} 不存在", custom_code=10002)
    return admin
