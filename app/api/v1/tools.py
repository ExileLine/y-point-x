# @Time    : 2026-12-10 16:18:00
# @Author  : yangyuexiong
# @File    : tools.py

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.response import api_response
from app.core.security import check_admin_existence
from app.db.session import get_db_session
from app.models.admin import Admin
from app.schemas.tools.tool import (
    McpServerCreateIn,
    McpServerUpdateIn,
    ToolCreateIn,
    ToolTestRunIn,
    ToolUpdateIn,
)
from app.services.tools import tool_service

router = APIRouter(tags=["工具与 MCP"])


@router.get("/tools", summary="分页查询工具定义列表")
async def get_tools(
    q: str | None = Query(default=None, description="按名称、编码或说明搜索"),
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回平台内置及自定义工具列表。"""
    return api_response(data=await tool_service.list_tools(db, q=q, page=page, page_size=page_size))


@router.post("/tools", summary="新增自定义工具")
async def create_tool(
    payload: ToolCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """注册新的自定义工具定义。"""
    return api_response(http_code=201, code=201, data=await tool_service.create_tool(db, payload, admin.id))


@router.put("/tools/{tool_uid}", summary="更新工具定义")
async def update_tool(
    tool_uid: str,
    payload: ToolUpdateIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """更新指定工具配置。"""
    return api_response(data=await tool_service.update_tool(db, tool_uid, payload))


@router.delete("/tools/{tool_uid}", summary="删除自定义工具")
async def delete_tool(
    tool_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除非内置自定义工具。"""
    await tool_service.delete_tool(db, tool_uid)
    return api_response(code=204)


@router.post("/tools/{tool_uid}/test", summary="在线试运行自定义工具")
async def test_tool(
    tool_uid: str,
    payload: ToolTestRunIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """在线试运行自定义 Python/Shell 脚本工具或 HTTP Webhook 工具，返回退出码、耗时与输出。"""
    return api_response(data=await tool_service.test_custom_tool(db, tool_uid, payload))


@router.get("/mcp-servers", summary="分页查询 MCP Server 列表")
async def get_mcp_servers(
    q: str | None = Query(default=None, description="按名称、编码或说明搜索"),
    page: int = Query(default=1, ge=1, description="页码（从 1 开始）"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """分页返回未删除的 MCP Server 配置。"""
    return api_response(data=await tool_service.list_mcp_servers(db, q=q, page=page, page_size=page_size))


@router.post("/mcp-servers", summary="注册 MCP Server")
async def create_mcp_server(
    payload: McpServerCreateIn,
    admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """注册外部 MCP Server 并加密保存鉴权凭据。"""
    return api_response(http_code=201, code=201, data=await tool_service.create_mcp_server(db, payload, admin.id))


@router.put("/mcp-servers/{mcp_uid}", summary="更新 MCP Server")
async def update_mcp_server(
    mcp_uid: str,
    payload: McpServerUpdateIn,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """更新指定 MCP Server 配置。"""
    return api_response(data=await tool_service.update_mcp_server(db, mcp_uid, payload))


@router.delete("/mcp-servers/{mcp_uid}", summary="删除 MCP Server")
async def delete_mcp_server(
    mcp_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """逻辑删除指定 MCP Server。"""
    await tool_service.delete_mcp_server(db, mcp_uid)
    return api_response(code=204)


@router.post("/mcp-servers/{mcp_uid}/test", summary="测试 MCP Server 连通性并同步工具")
async def test_mcp_server(
    mcp_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """通过真实 MCP 协议探测健康状态、拉取工具目录快照并落库。"""
    return api_response(data=await tool_service.test_mcp_server(db, mcp_uid))


@router.post("/mcp-servers/{mcp_uid}/sync-tools", summary="同步 MCP Server 工具目录")
async def sync_mcp_server_tools(
    mcp_uid: str,
    _admin: Admin = Depends(check_admin_existence),
    db: AsyncSession = Depends(get_db_session),
):
    """通过真实 MCP 协议连接服务端并同步工具列表到 cached_tools_json。"""
    return api_response(data=await tool_service.test_mcp_server(db, mcp_uid))
