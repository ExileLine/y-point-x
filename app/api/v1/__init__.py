# -*- coding: utf-8 -*-
# @Time    : 2026-12-10 11:51:49
# @Author  : yangyuexiong
# @File    : __init__.py

from fastapi import APIRouter

from app.api.v1.health import router as health_router

api_router = APIRouter(prefix="/v1")
api_router.include_router(health_router)
