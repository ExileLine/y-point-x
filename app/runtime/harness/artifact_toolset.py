# @Time    : 2026-12-10 16:08:00
# @Author  : yangyuexiong
# @File    : artifact_toolset.py

import hashlib
from typing import Any

import shortuuid
from sqlalchemy import select

from app.core.enums import ArtifactKind, ArtifactState, ArtifactStorageType
from app.db.session import AsyncSessionLocal
from app.models.runs.run_artifact import RunArtifact
from app.runtime.events import ag_ui_mapper
from app.runtime.events.event_bus import run_event_bus


def _serialize_artifact(row: RunArtifact) -> dict[str, Any]:
    """序列化产物元数据用于 AG-UI 状态同步。"""
    return {
        "artifact_uid": row.artifact_uid,
        "run_uid": row.run_uid,
        "name": row.name,
        "kind": row.kind,
        "mime_type": row.mime_type,
        "size_bytes": row.size_bytes,
        "state": row.state,
    }


async def create_run_artifact(
    *,
    session_uid: str,
    root_run_uid: str,
    run_uid: str,
    name: str,
    content_text: str,
    kind: ArtifactKind = ArtifactKind.MARKDOWN,
    mime_type: str = "text/markdown",
    message_uid: str | None = None,
    tool_invocation_uid: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """创建运行产物并向 AG-UI 共享状态同步产物列表。"""
    raw_bytes = content_text.encode("utf-8")
    digest = hashlib.sha256(raw_bytes).hexdigest()
    artifact_uid = f"art_{shortuuid.uuid()[:14]}"

    async with AsyncSessionLocal() as db:
        row = RunArtifact(
            artifact_uid=artifact_uid,
            session_uid=session_uid,
            root_run_uid=root_run_uid,
            run_uid=run_uid,
            message_uid=message_uid,
            tool_invocation_uid=tool_invocation_uid,
            name=name,
            kind=kind.value,
            mime_type=mime_type,
            storage_type=ArtifactStorageType.INLINE_DB,
            content_text=content_text,
            size_bytes=len(raw_bytes),
            sha256=digest,
            state=ArtifactState.READY,
            metadata_json=metadata or {},
        )
        db.add(row)
        await db.commit()
        rows = (
            await db.execute(
                select(RunArtifact)
                .where(RunArtifact.root_run_uid == root_run_uid, RunArtifact.is_deleted == 0)
                .order_by(RunArtifact.id.asc())
            )
        ).scalars().all()

    artifacts = [_serialize_artifact(r) for r in rows]
    await run_event_bus.publish(
        session_uid=session_uid,
        root_run_uid=root_run_uid,
        run_uid=run_uid,
        payload=ag_ui_mapper.state_delta(
            [
                {
                    "op": "add",
                    "path": "/artifacts",
                    "value": artifacts,
                },
            ]
        ),
    )
    return _serialize_artifact(row)
