# @Time    : 2026-12-10 16:05:00
# @Author  : yangyuexiong
# @File    : tool_service.py

import httpx
import shortuuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.custom_exception import CustomException
from app.core.enums import McpHealthState, McpTransportType
from app.core.security import encrypt_secret, mask_secret
from app.models.base import shanghai_now
from app.models.tools.mcp_server import McpServer
from app.models.tools.tool_definition import ToolDefinition
from app.schemas.tools.tool import (
    McpServerCreateIn,
    McpServerUpdateIn,
    ToolCreateIn,
    ToolUpdateIn,
)


def _serialize_tool(item: ToolDefinition) -> dict:
    """序列化工具定义记录。"""
    return {
        "tool_uid": item.tool_uid,
        "code": item.code,
        "name": item.name,
        "description": item.description,
        "source_type": item.source_type,
        "execution_type": item.execution_type,
        "risk_level": item.risk_level,
        "callability": item.callability,
        "input_schema_json": item.input_schema_json or {},
        "execution_config_json": item.execution_config_json or {},
        "default_requires_approval": item.default_requires_approval,
        "timeout_seconds": item.timeout_seconds,
        "is_enabled": item.is_enabled,
        "is_builtin": item.is_builtin,
    }


def _serialize_mcp(item: McpServer) -> dict:
    """序列化 MCP Server 配置并屏蔽密文字段。"""
    return {
        "mcp_uid": item.mcp_uid,
        "code": item.code,
        "name": item.name,
        "description": item.description,
        "transport_type": item.transport_type,
        "endpoint_url": item.endpoint_url,
        "auth_type": item.auth_type,
        "auth_config_masked": item.auth_config_masked,
        "has_auth_config": bool(item.auth_config_encrypted),
        "timeout_seconds": item.timeout_seconds,
        "health_state": item.health_state,
        "last_health_check_at": item.last_health_check_at.strftime("%Y-%m-%d %H:%M:%S") if item.last_health_check_at else None,
        "cached_tools_json": item.cached_tools_json or [],
        "default_requires_approval": item.default_requires_approval,
        "is_enabled": item.is_enabled,
    }


async def list_tools(db: AsyncSession) -> list[dict]:
    """查询全部未删除工具定义。"""
    rows = (await db.execute(select(ToolDefinition).where(ToolDefinition.is_deleted == 0).order_by(ToolDefinition.id.asc()))).scalars().all()
    return [_serialize_tool(r) for r in rows]


async def create_tool(db: AsyncSession, payload: ToolCreateIn, owner_id: int) -> dict:
    """新增自定义工具定义。"""
    dup = (await db.execute(select(ToolDefinition).where(ToolDefinition.code == payload.code, ToolDefinition.is_deleted == 0))).scalars().first()
    if dup:
        raise CustomException(status_code=400, detail=f"工具编码 {payload.code} 已存在", custom_code=10003)

    item = ToolDefinition(
        tool_uid=f"tol_{shortuuid.uuid()[:16]}",
        code=payload.code.strip(),
        name=payload.name.strip(),
        description=payload.description,
        source_type=payload.source_type.value,
        execution_type=payload.execution_type.value,
        risk_level=payload.risk_level.value,
        callability=payload.callability.value,
        input_schema_json=payload.input_schema_json,
        execution_config_json=payload.execution_config_json,
        default_requires_approval=payload.default_requires_approval,
        timeout_seconds=payload.timeout_seconds,
        is_enabled=payload.is_enabled,
        is_builtin=False,
        owner_id=owner_id,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _serialize_tool(item)


async def update_tool(db: AsyncSession, tool_uid: str, payload: ToolUpdateIn) -> dict:
    """更新工具定义。"""
    item = (await db.execute(select(ToolDefinition).where(ToolDefinition.tool_uid == tool_uid, ToolDefinition.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="工具不存在", custom_code=10002)

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(item, key, value.value if hasattr(value, "value") else value)

    await db.commit()
    await db.refresh(item)
    return _serialize_tool(item)


async def delete_tool(db: AsyncSession, tool_uid: str) -> None:
    """逻辑删除自定义工具（内置工具不可删除）。"""
    item = (await db.execute(select(ToolDefinition).where(ToolDefinition.tool_uid == tool_uid, ToolDefinition.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="工具不存在", custom_code=10002)
    if item.is_builtin:
        raise CustomException(status_code=400, detail="系统内置工具不可删除", custom_code=10005)
    item.is_deleted = 1
    item.is_enabled = False
    await db.commit()


async def list_mcp_servers(db: AsyncSession) -> list[dict]:
    """查询全部未删除 MCP Server。"""
    rows = (await db.execute(select(McpServer).where(McpServer.is_deleted == 0).order_by(McpServer.id.asc()))).scalars().all()
    return [_serialize_mcp(r) for r in rows]


async def create_mcp_server(db: AsyncSession, payload: McpServerCreateIn, owner_id: int) -> dict:
    """注册新的 MCP Server。"""
    dup = (await db.execute(select(McpServer).where(McpServer.code == payload.code, McpServer.is_deleted == 0))).scalars().first()
    if dup:
        raise CustomException(status_code=400, detail=f"MCP 编码 {payload.code} 已存在", custom_code=10003)

    item = McpServer(
        mcp_uid=f"mcp_{shortuuid.uuid()[:16]}",
        code=payload.code.strip(),
        name=payload.name.strip(),
        description=payload.description,
        transport_type=payload.transport_type.value,
        endpoint_url=payload.endpoint_url.strip() if payload.endpoint_url else None,
        command_json=payload.command_json,
        auth_type=payload.auth_type.value,
        auth_config_encrypted=encrypt_secret(payload.auth_config_raw) if payload.auth_config_raw else None,
        auth_config_masked=mask_secret(payload.auth_config_raw) if payload.auth_config_raw else None,
        timeout_seconds=payload.timeout_seconds,
        health_state=McpHealthState.UNKNOWN,
        cached_tools_json=[],
        default_requires_approval=payload.default_requires_approval,
        is_enabled=payload.is_enabled,
        owner_id=owner_id,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _serialize_mcp(item)


async def update_mcp_server(db: AsyncSession, mcp_uid: str, payload: McpServerUpdateIn) -> dict:
    """更新 MCP Server 配置。"""
    item = (await db.execute(select(McpServer).where(McpServer.mcp_uid == mcp_uid, McpServer.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="MCP Server 不存在", custom_code=10002)

    data = payload.model_dump(exclude_unset=True)
    raw_auth = data.pop("auth_config_raw", None)
    if raw_auth is not None and raw_auth.strip():
        item.auth_config_encrypted = encrypt_secret(raw_auth.strip())
        item.auth_config_masked = mask_secret(raw_auth.strip())

    for key, value in data.items():
        setattr(item, key, value.value if hasattr(value, "value") else value)

    await db.commit()
    await db.refresh(item)
    return _serialize_mcp(item)


async def delete_mcp_server(db: AsyncSession, mcp_uid: str) -> None:
    """逻辑删除 MCP Server。"""
    item = (await db.execute(select(McpServer).where(McpServer.mcp_uid == mcp_uid, McpServer.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="MCP Server 不存在", custom_code=10002)
    item.is_deleted = 1
    item.is_enabled = False
    await db.commit()


async def test_mcp_server(db: AsyncSession, mcp_uid: str) -> dict:
    """探测 MCP Server 端点连通性并更新健康状态。"""
    item = (await db.execute(select(McpServer).where(McpServer.mcp_uid == mcp_uid, McpServer.is_deleted == 0))).scalars().first()
    if not item:
        raise CustomException(status_code=404, detail="MCP Server 不存在", custom_code=10002)

    item.last_health_check_at = shanghai_now(naive=True)
    if item.transport_type == McpTransportType.STDIO:
        item.health_state = McpHealthState.DEGRADED
        await db.commit()
        return {
            "ok": False,
            "health_state": item.health_state,
            "message": "stdio 传输模式仅限本机白名单进程启动，不支持 HTTP 探测",
        }

    if not item.endpoint_url:
        item.health_state = McpHealthState.UNREACHABLE
        await db.commit()
        return {
            "ok": False,
            "health_state": item.health_state,
            "message": "未配置 MCP 端点 URL",
        }

    try:
        async with httpx.AsyncClient(timeout=min(item.timeout_seconds, 10)) as client:
            resp = await client.get(item.endpoint_url)
        item.health_state = McpHealthState.HEALTHY if resp.status_code < 500 else McpHealthState.DEGRADED
        await db.commit()
        return {
            "ok": resp.status_code < 500,
            "health_state": item.health_state,
            "message": f"端点已响应（HTTP {resp.status_code}）",
        }
    except Exception as exc:
        item.health_state = McpHealthState.UNREACHABLE
        await db.commit()
        return {
            "ok": False,
            "health_state": item.health_state,
            "message": f"连接 MCP Server 失败：{type(exc).__name__}",
        }
