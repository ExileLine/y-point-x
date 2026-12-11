# @Time    : 2026-12-10 16:18:00
# @Author  : yangyuexiong
# @File    : resources.py

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import api_response
from app.core.security import check_admin_existence
from app.db.session import get_db_session
from app.models.admin import Admin
from app.schemas.resources.resource import (
    KbRetrieveIn,
    KnowledgeBaseCreateIn,
    KnowledgeBaseUpdateIn,
    SkillCreateIn,
    SkillUpdateIn,
)
from app.services.knowledge import rag_service
from app.services.resources import resource_service

router = APIRouter(tags=["技能与知识库"])


@router.get("/skills", summary="分页查询技能列表")
async def get_skills(
    q: str | None = Query(default=None, description="按名称、编码或说明搜索"),
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回技能注册列表（不含大体积 instructions_markdown）。"""
    return api_response(data=await resource_service.list_skills(db, q=q, page=page, page_size=page_size))


@router.get("/skills/{skill_uid}", summary="查询技能详情")
async def get_skill_detail(
    skill_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """返回指定技能完整详情（包含完整 instructions_markdown）。"""
    return api_response(data=await resource_service.get_skill_detail(db, skill_uid))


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


@router.get("/knowledge-bases", summary="分页查询知识库列表")
async def get_knowledge_bases(
    q: str | None = Query(default=None, description="按名称、编码或说明搜索"),
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回知识库注册列表。"""
    return api_response(data=await resource_service.list_knowledge_bases(db, q=q, page=page, page_size=page_size))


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


@router.get("/knowledge-bases/{kb_uid}/documents", summary="分页查询知识库文档列表")
async def list_kb_documents(
    kb_uid: str,
    q: str | None = Query(default=None, description="按文件名关键词搜索"),
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回指定知识库下已入库的文档列表。"""
    return api_response(data=await rag_service.list_kb_documents(db, kb_uid, q=q, page=page, page_size=page_size))


@router.post("/knowledge-bases/{kb_uid}/documents", summary="上传知识库文档并自动切片索引")
async def upload_kb_document(
    kb_uid: str,
    file: UploadFile = File(..., description="文档文件（TXT/MD/代码/DOCX/PDF）"),
    chunk_size: int = Form(default=650, ge=120, le=4000, description="切片目标字符数"),
    chunk_overlap: int = Form(default=100, ge=0, le=1000, description="切片重叠字符数"),
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """解析文档、按段落滑窗切片并按知识库 Embedding 配置向量化入库。"""
    data = await rag_service.upload_kb_document(
        db,
        kb_uid=kb_uid,
        owner_id=admin.id,
        file=file,
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
    )
    return api_response(http_code=201, code=201, data=data, message="文档已解析入库")


@router.get("/knowledge-bases/{kb_uid}/documents/{doc_uid}/chunks", summary="分页查看文档切片明细")
async def list_kb_document_chunks(
    kb_uid: str,
    doc_uid: str,
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=50, ge=1, le=200, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回指定文档的切片文本与向量状态。"""
    return api_response(data=await rag_service.list_document_chunks(db, kb_uid, doc_uid, page=page, page_size=page_size))


@router.delete("/knowledge-bases/{kb_uid}/documents/{doc_uid}", summary="删除知识库文档")
async def delete_kb_document(
    kb_uid: str,
    doc_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定文档及其所有切片并更新知识库计数。"""
    await rag_service.delete_kb_document(db, kb_uid, doc_uid)
    return api_response(code=204)


@router.post("/knowledge-bases/{kb_uid}/reindex", summary="重建知识库向量索引")
async def reindex_knowledge_base(
    kb_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """使用知识库当前绑定的 Embedding 模型重新向量化全部切片。"""
    return api_response(data=await rag_service.reindex_knowledge_base(db, kb_uid))


@router.post("/knowledge-bases/{kb_uid}/retrieve", summary="知识库在线召回测试")
async def retrieve_knowledge_base(
    kb_uid: str,
    payload: KbRetrieveIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """执行混合（向量 + BM25）或关键词检索并返回带分数的命中切片。"""
    data = await rag_service.retrieve_from_knowledge_bases(
        db,
        kb_uids=[kb_uid],
        query=payload.query,
        top_k=payload.top_k,
        score_threshold=payload.score_threshold,
        retrieval_mode=payload.retrieval_mode.value if payload.retrieval_mode else None,
    )
    return api_response(data=data)
