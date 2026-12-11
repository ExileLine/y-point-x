# @Time    : 2026-12-10 16:18:00
# @Author  : yangyuexiong
# @File    : sessions.py

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import api_response
from app.core.security import check_admin_existence
from app.db.session import get_db_session
from app.models.admin import Admin
from app.schemas.sessions.session import MessageFeedbackIn, SessionCreateIn, SessionRunCreateIn, SessionUpdateIn
from app.services.runs import run_service
from app.services.sessions import session_service

router = APIRouter(prefix="/sessions", tags=["会话"])


@router.get("", summary="查询会话列表")
async def get_sessions(
    agent_uid: str | None = Query(default=None, description="按归属 Agent UID 筛选"),
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """返回当前登录用户的会话列表（附带归属 Agent 标识）。"""
    return api_response(data=await session_service.list_sessions(db, admin.id, agent_uid=agent_uid))


@router.post("", summary="创建新会话")
async def create_session(
    payload: SessionCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """创建绑定默认主 Agent 的新对话会话。"""
    return api_response(http_code=201, code=201, data=await session_service.create_session(db, admin.id, payload))


@router.get("/{session_uid}", summary="查询会话详情快照")
async def get_session(
    session_uid: str,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """返回会话消息历史、最近任务拆解进度、产物与待处理中断。"""
    return api_response(data=await session_service.get_session_detail(db, admin.id, session_uid))


@router.put("/{session_uid}", summary="更新会话信息")
async def update_session(
    session_uid: str,
    payload: SessionUpdateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """更新会话标题、状态或默认 Agent。"""
    return api_response(data=await session_service.update_session(db, admin.id, session_uid, payload))


@router.delete("/{session_uid}", summary="删除会话")
async def delete_session(
    session_uid: str,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定会话。"""
    await session_service.delete_session(db, admin.id, session_uid)
    return api_response(code=204)


@router.post("/{session_uid}/runs", summary="解耦提交运行实例")
async def create_session_run(
    session_uid: str,
    payload: SessionRunCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """在指定会话下异步提交运行实例并立即返回 run_uid，前端可随后通过 SSE 订阅事件流。"""
    run_row, _ = await run_service.submit_or_resume_run(
        db,
        user_id=admin.id,
        session_uid=session_uid,
        user_message=payload.message,
        agent_uid=payload.agent_uid,
        thinking_mode=payload.thinking_mode.value,
        idempotency_key=payload.idempotency_key,
        trigger_type=payload.trigger_type.value,
        resumed_from_run_uid=payload.resumed_from_run_uid,
    )
    return api_response(
        http_code=201,
        code=201,
        data={
            "run_uid": run_row.run_uid,
            "session_uid": run_row.session_uid,
            "state": run_row.state,
        },
    )


@router.put("/{session_uid}/messages/{message_uid}/feedback", summary="提交或清除助手回复反馈")
async def update_message_feedback(
    session_uid: str,
    message_uid: str,
    payload: MessageFeedbackIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """保存用户对某轮助手回复的点赞/点踩与原因说明。"""
    data = await session_service.update_message_feedback(db, admin.id, session_uid, message_uid, payload)
    return api_response(data=data, message="反馈已保存")
