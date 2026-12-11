# @Time    : 2026-12-10 16:18:00
# @Author  : yangyuexiong
# @File    : resources.py

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import api_response
from app.core.security import check_admin_existence
from app.db.session import get_db_session
from app.models.admin import Admin
from app.schemas.resources.resource import (
    KnowledgeBaseCreateIn,
    KnowledgeBaseUpdateIn,
    SkillCreateIn,
    SkillUpdateIn,
)
from app.services.resources import resource_service

router = APIRouter(tags=["技能与知识库"])


@router.get("/skills", summary="查询技能列表")
async def get_skills(
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """返回技能最小注册列表。"""
    return api_response(data=await resource_service.list_skills(db))


@router.post("/skills", summary="注册技能")
async def create_skill(
    payload: SkillCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """注册新技能定义。"""
    return api_response(http_code=201, code=201, data=await resource_service.create_skill(db, payload, admin.id))


@router.put("/skills/{skill_uid}", summary="更新技能")
async def update_skill(
    skill_uid: str,
    payload: SkillUpdateIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """更新指定技能定义。"""
    return api_response(data=await resource_service.update_skill(db, skill_uid, payload))


@router.delete("/skills/{skill_uid}", summary="删除技能")
async def delete_skill(
    skill_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定技能。"""
    await resource_service.delete_skill(db, skill_uid)
    return api_response(code=204)


@router.get("/knowledge-bases", summary="查询知识库列表")
async def get_knowledge_bases(
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """返回知识库最小注册列表。"""
    return api_response(data=await resource_service.list_knowledge_bases(db))


@router.post("/knowledge-bases", summary="注册知识库")
async def create_knowledge_base(
    payload: KnowledgeBaseCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """注册新知识库。"""
    return api_response(http_code=201, code=201, data=await resource_service.create_knowledge_base(db, payload, admin.id))


@router.put("/knowledge-bases/{kb_uid}", summary="更新知识库")
async def update_knowledge_base(
    kb_uid: str,
    payload: KnowledgeBaseUpdateIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """更新知识库注册信息。"""
    return api_response(data=await resource_service.update_knowledge_base(db, kb_uid, payload))


@router.delete("/knowledge-bases/{kb_uid}", summary="删除知识库")
async def delete_knowledge_base(
    kb_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定知识库。"""
    await resource_service.delete_knowledge_base(db, kb_uid)
    return api_response(code=204)
