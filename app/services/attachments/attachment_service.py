# @Time    : 2026-12-11 17:08:00
# @Author  : yangyuexiong
# @File    : attachment_service.py

import hashlib
import io
import mimetypes
from pathlib import Path
import re
from typing import Any
import xml.etree.ElementTree as ET
import zipfile
import zlib

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.custom_exception import CustomException
from app.models.base import shanghai_now
from app.models.sessions.attachment import Attachment
import shortuuid

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_UPLOAD_ROOT = _PROJECT_ROOT / "storage" / "uploads"

_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB
_MAX_FILE_BYTES = 15 * 1024 * 1024  # 15 MB
_MAX_EXTRACTED_CHARS = 60_000

_IMAGE_MIME_TO_EXT: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

_TEXT_DOC_EXTS = {
    ".txt",
    ".md",
    ".markdown",
    ".json",
    ".csv",
    ".tsv",
    ".yaml",
    ".yml",
    ".xml",
    ".html",
    ".htm",
    ".log",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".sql",
    ".sh",
    ".go",
    ".rs",
    ".java",
    ".c",
    ".cpp",
    ".h",
    ".css",
    ".ini",
    ".toml",
    ".conf",
    ".env",
}
_DOC_EXTS = _TEXT_DOC_EXTS | {".pdf", ".docx"}

_PDF_STREAM_RE = re.compile(rb"stream\r?\n(.*?)\r?\nendstream", re.DOTALL)
_PDF_PAREN_TEXT_RE = re.compile(rb"\(([^()\\]*(?:\\.[^()\\]*)*)\)")


def _safe_filename(raw_name: str | None, fallback: str) -> str:
    """清洗上传文件名，去除路径分隔符与控制字符。"""
    name = (raw_name or "").replace("\\", "/").split("/")[-1]
    name = name.replace("\r", "").replace("\n", "").replace("\x00", "").strip()
    return name[:200] if name else fallback


def _detect_kind_and_mime(filename: str, content_type: str | None) -> tuple[str, str, str]:
    """根据文件名与 Content-Type 判定附件类别（image/file）、规范化 MIME 与安全扩展名。"""
    ext = Path(filename).suffix.lower()
    raw_mime = (content_type or "").split(";", 1)[0].strip().lower()

    if raw_mime in _IMAGE_MIME_TO_EXT or ext in _IMAGE_EXTS:
        mime = raw_mime if raw_mime in _IMAGE_MIME_TO_EXT else (mimetypes.guess_type(filename)[0] or "image/png")
        if mime == "image/jpg":
            mime = "image/jpeg"
        safe_ext = _IMAGE_MIME_TO_EXT.get(mime) or (ext if ext in _IMAGE_EXTS else ".png")
        return "image", mime, safe_ext

    if ext in _DOC_EXTS or raw_mime.startswith("text/") or raw_mime in {
        "application/json",
        "application/pdf",
        "application/xml",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }:
        guessed = raw_mime or mimetypes.guess_type(filename)[0] or "text/plain"
        safe_ext = ext if ext in _DOC_EXTS else ".txt"
        return "file", guessed, safe_ext

    raise CustomException(
        status_code=400,
        detail=f"暂不支持该文件类型（{ext or raw_mime or '未知'}），目前支持常见图片（PNG/JPG/WebP/GIF）及文档/代码（TXT/MD/JSON/CSV/PDF/DOCX/源码）",
        custom_code=10005,
    )


def _decode_text_bytes(raw_bytes: bytes) -> str:
    """按常见编码顺序尝试解码文本内容。"""
    for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_docx_text(raw_bytes: bytes) -> str:
    """使用 Python 标准库提取 DOCX 正文段落文本。"""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        xml_bytes = zf.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    paragraphs: list[str] = []
    for p in root.iter():
        if p.tag.endswith("}p") or p.tag == "p":
            texts = [node.text for node in p.iter() if (node.tag.endswith("}t") or node.tag == "t") and node.text]
            if texts:
                paragraphs.append("".join(texts))
    return "\n".join(paragraphs).strip()


def _extract_pdf_text(raw_bytes: bytes) -> str:
    """提取 PDF 文本：优先使用 pypdf（如已安装），否则使用纯标准库流解析降级。"""
    try:
        from pypdf import PdfReader  # type: ignore[import-not-found]

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        joined = "\n\n".join(p for p in pages if p).strip()
        if joined:
            return joined
    except Exception:
        pass

    # 纯标准库降级：解压 FlateDecode 内容流并提取文本算子中的字面量字符串
    chunks: list[str] = []
    for match in _PDF_STREAM_RE.finditer(raw_bytes):
        raw_stream = match.group(1)
        data = raw_stream
        try:
            data = zlib.decompress(raw_stream)
        except Exception:
            pass
        if b"BT" not in data and b"Tj" not in data and b"TJ" not in data:
            continue
        for t_match in _PDF_PAREN_TEXT_RE.finditer(data):
            token = t_match.group(1)
            token = token.replace(rb"\(", b"(").replace(rb"\)", b")").replace(rb"\\", b"\\").replace(rb"\n", b"\n")
            try:
                decoded = token.decode("utf-8")
            except UnicodeDecodeError:
                decoded = token.decode("latin-1", errors="ignore")
            cleaned = "".join(ch for ch in decoded if ch.isprintable() or ch in "\n\t ")
            if cleaned.strip():
                chunks.append(cleaned)
    return " ".join(chunks).strip()


def extract_document_text(raw_bytes: bytes, filename: str, mime_type: str) -> tuple[str | None, str]:
    """解析文档正文并返回 (extracted_text, parse_status)。"""
    ext = Path(filename).suffix.lower()
    try:
        if ext == ".docx" or mime_type == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
            text = _extract_docx_text(raw_bytes)
        elif ext == ".pdf" or mime_type == "application/pdf":
            text = _extract_pdf_text(raw_bytes)
        else:
            text = _decode_text_bytes(raw_bytes)

        text = text.strip()
        if not text:
            return None, "unsupported"
        if len(text) > _MAX_EXTRACTED_CHARS:
            text = text[:_MAX_EXTRACTED_CHARS] + "\n...[文档内容过长，已截断]"
        return text, "parsed"
    except Exception:
        return None, "failed"


def serialize_attachment(att: Attachment) -> dict[str, Any]:
    """序列化附件元数据供前端展示与消息 parts_json 复用。"""
    return {
        "attachment_uid": att.attachment_uid,
        "session_uid": att.session_uid,
        "message_uid": att.message_uid,
        "kind": att.kind,
        "filename": att.filename,
        "mime_type": att.mime_type,
        "size_bytes": att.size_bytes,
        "extracted_chars": att.extracted_chars,
        "parse_status": att.parse_status,
        "content_url": f"/api/v1/attachments/{att.attachment_uid}/content",
        "create_time": att.create_time.strftime("%Y-%m-%d %H:%M:%S") if att.create_time else None,
    }


def _resolve_disk_path(storage_rel_path: str) -> Path:
    """将相对存储路径安全解析为绝对磁盘路径，防止路径穿越。"""
    target = (_UPLOAD_ROOT / storage_rel_path).resolve()
    root = _UPLOAD_ROOT.resolve()
    if root not in target.parents and target != root:
        raise CustomException(status_code=400, detail="非法附件存储路径", custom_code=10005)
    return target


async def upload_attachment(
    db: AsyncSession,
    *,
    owner_id: int,
    file: UploadFile,
    session_uid: str | None = None,
) -> dict[str, Any]:
    """校验并持久化上传的文件或图片，文档自动解析正文。"""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise CustomException(status_code=400, detail="上传文件内容不能为空", custom_code=10001)

    att_uid = f"att_{shortuuid.uuid()[:16]}"
    filename = _safe_filename(file.filename, fallback=f"{att_uid}.bin")
    kind, mime_type, safe_ext = _detect_kind_and_mime(filename, file.content_type)

    limit = _MAX_IMAGE_BYTES if kind == "image" else _MAX_FILE_BYTES
    if len(raw_bytes) > limit:
        mb = limit // (1024 * 1024)
        raise CustomException(status_code=400, detail=f"文件体积超过上限（最大 {mb} MB）", custom_code=10005)

    date_dir = shanghai_now(naive=True).strftime("%Y-%m-%d")
    rel_path = f"{date_dir}/{att_uid}{safe_ext}"
    disk_path = _resolve_disk_path(rel_path)
    disk_path.parent.mkdir(parents=True, exist_ok=True)
    disk_path.write_bytes(raw_bytes)

    extracted_text: str | None = None
    parse_status = "image_ready"
    if kind == "file":
        extracted_text, parse_status = extract_document_text(raw_bytes, filename, mime_type)

    item = Attachment(
        attachment_uid=att_uid,
        owner_id=owner_id,
        session_uid=(session_uid or "").strip() or None,
        kind=kind,
        filename=filename,
        mime_type=mime_type,
        size_bytes=len(raw_bytes),
        sha256=hashlib.sha256(raw_bytes).hexdigest(),
        storage_rel_path=rel_path,
        extracted_text=extracted_text,
        extracted_chars=len(extracted_text) if extracted_text else 0,
        parse_status=parse_status,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return serialize_attachment(item)


async def get_attachment_for_user(db: AsyncSession, owner_id: int, attachment_uid: str) -> Attachment:
    """校验附件存在及用户归属权限。"""
    item = (
        await db.execute(
            select(Attachment).where(
                Attachment.attachment_uid == attachment_uid,
                Attachment.is_deleted == 0,
            )
        )
    ).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="附件不存在", custom_code=10002)
    if item.owner_id != owner_id:
        raise CustomException(status_code=403, detail="无权访问该附件", custom_code=403)
    return item


def read_attachment_bytes(att: Attachment) -> bytes:
    """读取已持久化附件的原始二进制内容。"""
    disk_path = _resolve_disk_path(att.storage_rel_path)
    if not disk_path.exists():
        raise CustomException(status_code=404, detail="附件源文件不存在或已被清理", custom_code=10002)
    return disk_path.read_bytes()


async def delete_attachment(db: AsyncSession, owner_id: int, attachment_uid: str) -> None:
    """逻辑删除附件并尝试清理本地磁盘文件。"""
    item = await get_attachment_for_user(db, owner_id, attachment_uid)
    item.is_deleted = 1
    await db.commit()
    try:
        disk_path = _resolve_disk_path(item.storage_rel_path)
        if disk_path.exists():
            disk_path.unlink()
    except Exception:
        pass


async def load_attachments_for_user(
    db: AsyncSession,
    owner_id: int,
    attachment_uids: list[str],
) -> list[Attachment]:
    """按输入顺序批量加载并校验归属的附件列表。"""
    clean_uids = [str(u).strip() for u in (attachment_uids or []) if str(u).strip()]
    if not clean_uids:
        return []
    rows = (
        await db.execute(
            select(Attachment).where(
                Attachment.attachment_uid.in_(clean_uids),
                Attachment.owner_id == owner_id,
                Attachment.is_deleted == 0,
            )
        )
    ).scalars().all()
    by_uid = {r.attachment_uid: r for r in rows}
    return [by_uid[u] for u in clean_uids if u in by_uid]
