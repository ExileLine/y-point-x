# @Time    : 2026-12-10 16:05:00
# @Author  : yangyuexiong
# @File    : resource_service.py

import shortuuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.custom_exception import CustomException
from app.models.knowledge.knowledge_base import KnowledgeBase
from app.models.skills.skill_definition import SkillDefinition
from app.schemas.resources.resource import (
    KnowledgeBaseCreateIn,
    KnowledgeBaseUpdateIn,
    SkillCreateIn,
    SkillUpdateIn,
)


def _serialize_skill(item: SkillDefinition) -> dict:
    """序列化技能记录。"""
    return {
        "skill_uid": item.skill_uid,
        "code": item.code,
        "name": item.name,
        "description": item.description,
        "version": item.version,
        "state": item.state,
        "allow_auto_match": bool(item.allow_auto_match),
        "is_enabled": item.is_enabled,
        "instructions_markdown": item.instructions_markdown,
        "tags_json": item.tags_json or [],
    }


def _serialize_kb(item: KnowledgeBase) -> dict:
    """序列化知识库记录。"""
    return {
        "kb_uid": item.kb_uid,
        "code": item.code,
        "name": item.name,
        "description": item.description,
        "state": item.state,
        "allow_auto_match": bool(item.allow_auto_match),
        "is_enabled": item.is_enabled,
        "embedding_model_uid": item.embedding_model_uid,
        "default_retrieval_mode": item.default_retrieval_mode,
        "document_count": item.document_count,
    }


async def list_skills(db: AsyncSession) -> list[dict]:
    """查询全部未删除技能列表。"""
    rows = (await db.execute(select(SkillDefinition).where(SkillDefinition.is_deleted == 0).order_by(SkillDefinition.id.asc()))).scalars().all()
    return [_serialize_skill(r) for r in rows]


async def create_skill(db: AsyncSession, payload: SkillCreateIn, owner_id: int) -> dict:
    """注册新技能。"""
    dup = (await db.execute(select(SkillDefinition).where(SkillDefinition.code == payload.code, SkillDefinition.is_deleted == 0))).scalars().first()
    if dup:
        raise CustomException(status_code=400, detail=f"技能编码 {payload.code} 已存在", custom_code=10003)

    item = SkillDefinition(
        skill_uid=f"skl_{shortuuid.uuid()[:16]}",
        code=payload.code.strip(),
        name=payload.name.strip(),
        description=payload.description,
        version=payload.version,
        state=payload.state.value,
        allow_auto_match=payload.allow_auto_match,
        is_enabled=payload.is_enabled,
        instructions_markdown=payload.instructions_markdown,
        tags_json=payload.tags_json,
        owner_id=owner_id,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _serialize_skill(item)


async def update_skill(db: AsyncSession, skill_uid: str, payload: SkillUpdateIn) -> dict:
    """更新技能定义。"""
    item = (await db.execute(select(SkillDefinition).where(SkillDefinition.skill_uid == skill_uid, SkillDefinition.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="技能不存在", custom_code=10002)

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(item, key, value.value if hasattr(value, "value") else value)

    await db.commit()
    await db.refresh(item)
    return _serialize_skill(item)


async def delete_skill(db: AsyncSession, skill_uid: str) -> None:
    """逻辑删除技能。"""
    item = (await db.execute(select(SkillDefinition).where(SkillDefinition.skill_uid == skill_uid, SkillDefinition.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="技能不存在", custom_code=10002)
    item.is_deleted = 1
    item.is_enabled = False
    await db.commit()


async def list_knowledge_bases(db: AsyncSession) -> list[dict]:
    """查询全部未删除知识库列表。"""
    rows = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.is_deleted == 0).order_by(KnowledgeBase.id.asc()))).scalars().all()
    return [_serialize_kb(r) for r in rows]


async def create_knowledge_base(db: AsyncSession, payload: KnowledgeBaseCreateIn, owner_id: int) -> dict:
    """注册新知识库。"""
    dup = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.code == payload.code, KnowledgeBase.is_deleted == 0))).scalars().first()
    if dup:
        raise CustomException(status_code=400, detail=f"知识库编码 {payload.code} 已存在", custom_code=10003)

    item = KnowledgeBase(
        kb_uid=f"kb_{shortuuid.uuid()[:16]}",
        code=payload.code.strip(),
        name=payload.name.strip(),
        description=payload.description,
        state=payload.state.value,
        allow_auto_match=payload.allow_auto_match,
        is_enabled=payload.is_enabled,
        embedding_model_uid=payload.embedding_model_uid,
        default_retrieval_mode=payload.default_retrieval_mode.value,
        document_count=0,
        owner_id=owner_id,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _serialize_kb(item)


async def update_knowledge_base(db: AsyncSession, kb_uid: str, payload: KnowledgeBaseUpdateIn) -> dict:
    """更新知识库注册信息。"""
    item = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.kb_uid == kb_uid, KnowledgeBase.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="知识库不存在", custom_code=10002)

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(item, key, value.value if hasattr(value, "value") else value)

    await db.commit()
    await db.refresh(item)
    return _serialize_kb(item)


async def delete_knowledge_base(db: AsyncSession, kb_uid: str) -> None:
    """逻辑删除知识库。"""
    item = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.kb_uid == kb_uid, KnowledgeBase.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="知识库不存在", custom_code=10002)
    item.is_deleted = 1
    item.is_enabled = False
    await db.commit()
