# @Time    : 2026-12-11 17:10:00
# @Author  : yangyuexiong
# @File    : attachments.py

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import api_response
from app.core.security import check_admin_existence
from app.db.session import get_db_session
from app.models.admin import Admin
from app.services.attachments import attachment_service

router = APIRouter(prefix="/attachments", tags=["附件与多模态"])


@router.post("", summary="上传对话附件或图片")
async def upload_attachment(
    file: UploadFile = File(..., description="上传的文件或图片"),
    session_uid: str | None = Form(default=None, description="可选所属会话 UID"),
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """上传对话附件或图片，自动完成文档文本解析并返回元数据。"""
    data = await attachment_service.upload_attachment(db, owner_id=admin.id, file=file, session_uid=session_uid)
    return api_response(http_code=201, code=201, data=data, message="上传成功")


@router.get("/{attachment_uid}/content", summary="授权查看或下载附件内容")
async def get_attachment_content(
    attachment_uid: str,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """校验归属权限后返回附件或图片原始内容（兼容中文文件名与浏览器内联预览）。"""
    att = await attachment_service.get_attachment_for_user(db, admin.id, attachment_uid)
    raw_bytes = attachment_service.read_attachment_bytes(att)
    clean_name = att.filename.replace("\r", "").replace("\n", "").replace('"', "").strip() or att.attachment_uid
    ascii_fallback = clean_name.encode("ascii", "ignore").decode("ascii").strip() or f"{att.attachment_uid}.bin"
    encoded_name = quote(clean_name, safe="")
    return Response(
        content=raw_bytes,
        media_type=att.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": f"inline; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded_name}",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        },
    )


@router.delete("/{attachment_uid}", summary="删除已上传附件")
async def delete_attachment(
    attachment_uid: str,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定附件并清理磁盘源文件。"""
    await attachment_service.delete_attachment(db, admin.id, attachment_uid)
    return api_response(code=204)
