# @Time    : 2026-12-10 16:30:00
# @Author  : yangyuexiong
# @File    : test_multi_agent_runtime.py

import asyncio
import json

from fastapi.testclient import TestClient

from app.main import create_app


def _parse_sse_events(raw_text: str) -> list[tuple[int, dict]]:
    """解析标准 SSE 响应文本为 (event_id, payload_dict) 列表。"""
    items: list[tuple[int, dict]] = []
    cur_id = 0
    for block in raw_text.strip().split("\n\n"):
        if not block.strip() or block.startswith(":"):
            continue
        data_line = None
        for line in block.splitlines():
            if line.startswith("id:"):
                cur_id = int(line.split(":", 1)[1].strip())
            elif line.startswith("data:"):
                data_line = line.split(":", 1)[1].strip()
        if data_line:
            items.append((cur_id, json.loads(data_line)))
    return items


def _login_headers(client: TestClient) -> dict[str, str]:
    """使用开发环境默认管理员账号登录并返回 Authorization 请求头。"""
    resp = client.post(
        "/api/v1/auth/login",
        json={
            "username": "admin",
            "password": "admin123",
        },
    )
    assert resp.status_code == 200
    token = resp.json()["data"]["token"]
    return {
        "Authorization": f"Bearer {token}",
    }


def test_auth_and_agent_optimistic_lock():
    """验证默认管理员登录、Agent 查询与乐观锁冲突保护。"""
    with TestClient(create_app()) as client:
        headers = _login_headers(client)

        me = client.get("/api/v1/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["data"]["username"] == "admin"

        agents_resp = client.get("/api/v1/agents", headers=headers)
        assert agents_resp.status_code == 200
        agents = agents_resp.json()["data"]
        default_agent = next(a for a in agents if a["is_default"])
        uid = default_agent["agent_uid"]

        conflict = client.put(
            f"/api/v1/agents/{uid}",
            headers=headers,
            json={
                "config_version": 9999,
                "name": "冲突测试",
            },
        )
        assert conflict.status_code == 409


def _force_demo_snapshot(monkeypatch) -> None:
    """确保离线测试使用本地演示模型，不受开发库中真实模型配置影响。"""
    from app.runtime.engine import pydantic_runner
    from app.services.runs import run_service

    orig_build = run_service.build_agent_config_snapshot

    async def _wrapped(db, agent_uid: str, **kwargs):
        snap = await orig_build(db, agent_uid, **kwargs)
        snap["model"]["provider_code"] = "local_demo"
        snap["model"]["model_code"] = "yp-demo-multi-agent"
        return snap

    monkeypatch.setattr(run_service, "build_agent_config_snapshot", _wrapped)
    monkeypatch.setattr(pydantic_runner, "build_agent_config_snapshot", _wrapped)


def test_ag_ui_multi_agent_stream_and_sse_resume(monkeypatch):
    """验证主/子 Agent 递归任务拆解、思考流、工具调用、产物及 Last-Event-ID 断线恢复。"""
    _force_demo_snapshot(monkeypatch)
    with TestClient(create_app()) as client:
        headers = _login_headers(client)

        sess_resp = client.post("/api/v1/sessions", headers=headers, json={"title": "多 Agent 集成测试"})
        assert sess_resp.status_code == 201
        session_uid = sess_resp.json()["data"]["session_uid"]

        stream_resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": session_uid,
                "messages": [
                    {
                        "id": "m1",
                        "role": "user",
                        "content": "请调研多 Agent 架构选型并输出对比报告",
                    },
                ],
                "forwardedProps": {
                    "thinking_mode": "enabled",
                    "idempotency_key": f"idem_{session_uid}",
                },
            },
        )
        assert stream_resp.status_code == 200
        run_uid = stream_resp.headers["X-Run-Uid"]
        events = _parse_sse_events(stream_resp.text)
        types = [ev["type"] for _, ev in events]

        assert "RUN_STARTED" in types
        assert "STATE_DELTA" in types
        assert "REASONING_MESSAGE_CONTENT" in types
        assert "TOOL_CALL_START" in types
        assert "SUBAGENT_STARTED" in types
        assert "SUBAGENT_FINISHED" in types
        assert "TEXT_MESSAGE_CONTENT" in types
        assert "RUN_FINISHED" in types

        # 验证子 Agent 也产生了带 subagentRunId 的思考与工具事件
        sub_events = [ev for _, ev in events if ev.get("subagentRunId") and ev["type"] == "REASONING_MESSAGE_CONTENT"]
        assert len(sub_events) > 0

        # 验证 Last-Event-ID 断线重连回放（无丢失、无重复）
        midpoint_seq = events[len(events) // 2][0]
        replay_resp = client.get(
            f"/api/v1/runs/{run_uid}/events",
            headers={
                **headers,
                "Last-Event-ID": str(midpoint_seq),
            },
        )
        assert replay_resp.status_code == 200
        replayed = _parse_sse_events(replay_resp.text)
        assert len(replayed) > 0
        assert all(seq > midpoint_seq for seq, _ in replayed)
        assert [seq for seq, _ in replayed] == [seq for seq, _ in events if seq > midpoint_seq]

        # 验证 Run Tree 包含主 Run 与子 Run
        tree_resp = client.get(f"/api/v1/runs/{run_uid}/tree", headers=headers)
        assert tree_resp.status_code == 200
        tree = tree_resp.json()["data"]
        assert len(tree["runs"]) >= 2
        assert len(tree["plan_tasks"]) >= 4
        assert len(tree["artifacts"]) >= 1


def test_hitl_approval_interrupt_and_resume(monkeypatch):
    """验证高风险工具审批触发 waiting_resume 及 AG-UI resume 恢复完成。"""
    _force_demo_snapshot(monkeypatch)
    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "审批测试"}).json()["data"]["session_uid"]

        first_resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "messages": [{"id": "m_app", "role": "user", "content": "请写入报告并触发审批"}],
                "forwardedProps": {"thinking_mode": "enabled"},
            },
        )
        assert first_resp.status_code == 200
        run_uid = first_resp.headers["X-Run-Uid"]

        detail = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        assert len(detail["pending_interrupts"]) == 1
        intr = detail["pending_interrupts"][0]

        resume_resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "runId": run_uid,
                "messages": [],
                "resume": [
                    {
                        "interruptId": intr["interrupt_uid"],
                        "toolCallId": intr["tool_call_id"],
                        "status": "resolved",
                        "payload": {"approved": True},
                    },
                ],
            },
        )
        assert resume_resp.status_code == 200
        resumed_events = _parse_sse_events(resume_resp.text)
        assert any(ev["type"] == "RUN_FINISHED" for _, ev in resumed_events)


def test_failure_history_repair_and_continue(monkeypatch):
    """验证模拟失败后产生悬空 tool_call，下一轮继续对话时自动修复并正常完成。"""
    _force_demo_snapshot(monkeypatch)
    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "失败续聊测试"}).json()["data"]["session_uid"]

        fail_resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "messages": [{"id": "m_fail", "role": "user", "content": "请模拟失败场景"}],
                "forwardedProps": {"thinking_mode": "enabled"},
            },
        )
        assert fail_resp.status_code == 200
        fail_events = _parse_sse_events(fail_resp.text)
        assert any(ev["type"] == "RUN_ERROR" for _, ev in fail_events)

        cont_resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "messages": [{"id": "m_cont", "role": "user", "content": "换种方式继续完成分析"}],
                "forwardedProps": {
                    "thinking_mode": "enabled",
                    "trigger_type": "retry_continue",
                },
            },
        )
        assert cont_resp.status_code == 200
        cont_events = _parse_sse_events(cont_resp.text)
        assert any(ev["type"] == "RUN_FINISHED" for _, ev in cont_events)

        detail = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        assert any(m.get("repair_action") == "synthetic_tool_error" for m in detail["messages"])


def test_real_pydantic_ai_stream_events_context(monkeypatch):
    """验证真实 PydanticAI 路径使用 async with run_stream_events() 并正常流式推送文本与工具事件。"""
    import asyncio

    from pydantic_ai.models.test import TestModel

    from app.runtime.engine import pydantic_runner

    async def fake_creds(_provider_uid: str):
        """返回模拟密钥以跳过外部凭据查询。"""
        return "sk-test-fake", None, "openai"

    monkeypatch.setattr(pydantic_runner, "resolve_provider_credentials", fake_creds)
    monkeypatch.setattr(pydantic_runner, "build_pydantic_ai_model", lambda **_kwargs: TestModel(call_tools=[]))

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "PydanticAI 流测试"}).json()["data"]["session_uid"]

        snapshot = {
            "agent": {
                "agent_uid": "agt_test_real",
                "code": "test_real",
                "name": "真实流测试助手",
            },
            "model": {
                "provider_uid": "prv_fake",
                "provider_code": "openai_fake",
                "model_code": "gpt-4o",
            },
            "instructions": {
                "system_prompt": "简短回答。",
                "prompt_merge_strategy": "append_harness",
            },
            "runtime_settings": {
                "max_subagent_depth": 1,
            },
            "subagents": [],
            "skills": [],
        }

        final_text, _arts, waiting = asyncio.run(
            pydantic_runner._execute_real_pydantic_ai(
                run_uid=f"run_real_{sess_uid[-6:]}",
                session_uid=sess_uid,
                root_run_uid=f"run_real_{sess_uid[-6:]}",
                snapshot=snapshot,
                user_prompt="你好",
                thinking_mode="enabled",
                depth=0,
                is_subagent=False,
                history_messages=[],
            )
        )
        assert waiting is False
        assert isinstance(final_text, str) and len(final_text) > 0


def test_global_default_agent_protection_and_dynamic_subagent_matching():
    """验证默认主 Agent 全局唯一保护、新建 Agent 无需 role_type，以及按用户消息动态匹配子 Agent（无需手动绑定）。"""
    import asyncio

    import shortuuid

    from app.db.session import AsyncSessionLocal
    from app.services.agents.agent_service import build_agent_config_snapshot

    with TestClient(create_app()) as client:
        headers = _login_headers(client)

        agents = client.get("/api/v1/agents", headers=headers).json()["data"]
        defaults = [a for a in agents if a["is_default"]]
        assert len(defaults) == 1
        default_agent = defaults[0]

        # 默认主 Agent 不允许删除、不允许停用
        del_resp = client.delete(f"/api/v1/agents/{default_agent['agent_uid']}", headers=headers)
        assert del_resp.status_code == 400
        disable_resp = client.put(
            f"/api/v1/agents/{default_agent['agent_uid']}",
            headers=headers,
            json={
                "config_version": default_agent["config_version"],
                "is_enabled": False,
            },
        )
        assert disable_resp.status_code == 400

        # 新建业务 Agent 无需传 role_type，且恒为非默认 Agent
        suffix = shortuuid.uuid()[:6].lower()
        create_resp = client.post(
            "/api/v1/agents",
            headers=headers,
            json={
                "code": f"sql_auditor_{suffix}",
                "name": "SQL 慢查询审计助手",
                "description": "专注 PostgreSQL 与 MySQL 索引优化、慢查询排查与 SQL 性能审查。",
                "tags_json": ["SQL", "慢查询", "索引优化"],
                "model_uid": "mdl_demo_multi_agent",
                "system_prompt": "你是 SQL 性能审计专家。",
            },
        )
        assert create_resp.status_code == 201
        created = create_resp.json()["data"]
        assert created["is_default"] is False
        new_uid = created["agent_uid"]

        try:
            # 无需任何手动绑定，默认主 Agent 按用户消息直接动态匹配到新建的 SQL 审计 Agent
            async def _match_snapshot(msg: str) -> dict:
                async with AsyncSessionLocal() as db:
                    return await build_agent_config_snapshot(db, default_agent["agent_uid"], user_message=msg)

            sql_snap = asyncio.run(_match_snapshot("帮我做一下 MySQL 慢查询和索引优化审查"))
            assert sql_snap["subagent_routing"]["strategy"] == "two_stage_dynamic_match"
            assert sql_snap["subagents"][0]["agent_uid"] == new_uid
            assert sql_snap["subagents"][0]["recommended"] is True
            assert len(sql_snap["subagents"][0]["match_reasons"]) > 0
        finally:
            client.delete(f"/api/v1/agents/{new_uid}", headers=headers)


def test_download_artifact_with_chinese_filename():
    """验证产物文件名为中文时 Content-Disposition 按 RFC 5987 编码且接口正常返回 200。"""
    import asyncio

    from app.core.enums import ArtifactKind
    from app.runtime.harness.artifact_toolset import create_run_artifact

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "中文产物测试"}).json()["data"]["session_uid"]
        art = asyncio.run(
            create_run_artifact(
                session_uid=sess_uid,
                root_run_uid=f"run_art_{sess_uid[-6:]}",
                run_uid=f"run_art_{sess_uid[-6:]}",
                name="高并发订单改造方案.md",
                content_text="# 改造方案\n\n已完成验证。",
                kind=ArtifactKind.MARKDOWN,
                mime_type="text/markdown; charset=utf-8",
            )
        )
        resp = client.get(f"/api/v1/artifacts/{art['artifact_uid']}/download", headers=headers)
        assert resp.status_code == 200
        assert "filename*=UTF-8''" in resp.headers["content-disposition"]
        assert "改造方案" in resp.text


def test_removed_publish_routes_and_session_agent_badges():
    """验证发布接口已下线，且会话列表返回归属 Agent 标识并支持按 agent_uid 筛选。"""
    with TestClient(create_app()) as client:
        headers = _login_headers(client)

        pub_resp = client.post("/api/v1/agents/agt_default_coordinator/publish", headers=headers, json={})
        assert pub_resp.status_code == 404
        ver_resp = client.get("/api/v1/agents/agt_default_coordinator/versions", headers=headers)
        assert ver_resp.status_code == 404

        sess = client.post(
            "/api/v1/sessions",
            headers=headers,
            json={
                "default_agent_uid": "agt_research_specialist",
                "title": "调研专属会话",
            },
        ).json()["data"]
        assert sess["default_agent_name"] == "调研专家"
        assert sess["default_agent_is_default"] is False

        filtered = client.get("/api/v1/sessions?agent_uid=agt_research_specialist", headers=headers).json()["data"]
        assert any(s["session_uid"] == sess["session_uid"] for s in filtered)
        assert all(s["default_agent_uid"] == "agt_research_specialist" for s in filtered)


def test_provider_model_discovery_and_no_context_window(monkeypatch):
    """验证多协议模型发现（本地演示/DeepSeek/Anthropic/Gemini）以及模型目录不再返回 context_window。"""
    import shortuuid

    from app.services.llm import llm_service

    captured_calls: list[dict] = []

    class _FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, headers: dict | None = None, params: dict | None = None):
            captured_calls.append({"url": url, "headers": headers or {}, "params": params or {}})
            if "deepseek" in url:
                return _FakeResp(
                    200,
                    {
                        "data": [
                            {"id": "deepseek-reasoner", "owned_by": "deepseek"},
                            {"id": "deepseek-chat", "owned_by": "deepseek"},
                        ]
                    },
                )
            if "anthropic" in url:
                return _FakeResp(
                    200,
                    {
                        "data": [
                            {"id": "claude-sonnet-4-20250514", "display_name": "Claude Sonnet 4"},
                        ]
                    },
                )
            if "generativelanguage" in url:
                return _FakeResp(
                    200,
                    {
                        "models": [
                            {"name": "models/gemini-2.5-pro", "displayName": "Gemini 2.5 Pro"},
                        ]
                    },
                )
            return _FakeResp(404, {})

    monkeypatch.setattr(llm_service.httpx, "AsyncClient", _FakeAsyncClient)

    created_provider_uids: list[str] = []
    created_model_uids: list[str] = []

    with TestClient(create_app()) as client:
        headers = _login_headers(client)

        # 1. 模型目录不再包含 context_window
        models = client.get("/api/v1/llm/models", headers=headers).json()["data"]
        assert len(models) >= 1
        assert "context_window" not in models[0]

        # 2. local_demo 供应商可直接发现本地演示模型并标记 already_added
        providers = client.get("/api/v1/llm/providers", headers=headers).json()["data"]
        demo_provider = next(p for p in providers if p["code"] == "local_demo")
        demo_disc = client.get(
            f"/api/v1/llm/providers/{demo_provider['provider_uid']}/discover-models",
            headers=headers,
        ).json()["data"]
        assert demo_disc["ok"] is True
        assert demo_disc["models"][0]["model_code"] == "yp-demo-multi-agent"
        assert demo_disc["models"][0]["already_added"] is True

        suffix = shortuuid.uuid()[:6].lower()
        try:
            # 3. DeepSeek / OpenAI 兼容协议发现 + 已添加去重标记
            ds_provider = client.post(
                "/api/v1/llm/providers",
                headers=headers,
                json={
                    "code": f"ds_test_{suffix}",
                    "name": "DeepSeek Test",
                    "provider_type": "deepseek",
                    "api_key": "sk-test-deepseek",
                },
            ).json()["data"]
            created_provider_uids.append(ds_provider["provider_uid"])

            ds_disc = client.get(
                f"/api/v1/llm/providers/{ds_provider['provider_uid']}/discover-models",
                headers=headers,
            ).json()["data"]
            assert ds_disc["ok"] is True
            by_code = {m["model_code"]: m for m in ds_disc["models"]}
            assert set(by_code.keys()) == {"deepseek-chat", "deepseek-reasoner"}
            assert by_code["deepseek-reasoner"]["supports_reasoning"] is True
            assert by_code["deepseek-chat"]["already_added"] is False

            added_model = client.post(
                "/api/v1/llm/models",
                headers=headers,
                json={
                    "provider_uid": ds_provider["provider_uid"],
                    "model_code": "deepseek-chat",
                    "display_name": "DeepSeek Chat",
                },
            ).json()["data"]
            created_model_uids.append(added_model["model_uid"])
            assert "context_window" not in added_model

            ds_disc_after = client.get(
                f"/api/v1/llm/providers/{ds_provider['provider_uid']}/discover-models",
                headers=headers,
            ).json()["data"]
            after_map = {m["model_code"]: m for m in ds_disc_after["models"]}
            assert after_map["deepseek-chat"]["already_added"] is True
            assert after_map["deepseek-reasoner"]["already_added"] is False

            # 4. Anthropic 协议发现（校验 x-api-key 与 anthropic-version）
            ant_provider = client.post(
                "/api/v1/llm/providers",
                headers=headers,
                json={
                    "code": f"ant_test_{suffix}",
                    "name": "Anthropic Test",
                    "provider_type": "anthropic",
                    "api_key": "sk-ant-test",
                },
            ).json()["data"]
            created_provider_uids.append(ant_provider["provider_uid"])

            ant_disc = client.get(
                f"/api/v1/llm/providers/{ant_provider['provider_uid']}/discover-models",
                headers=headers,
            ).json()["data"]
            assert ant_disc["ok"] is True
            assert ant_disc["models"][0]["model_code"] == "claude-sonnet-4-20250514"
            assert ant_disc["models"][0]["display_name"] == "Claude Sonnet 4"
            assert ant_disc["models"][0]["supports_reasoning"] is True
            ant_req = next(c for c in captured_calls if "anthropic" in c["url"])
            assert ant_req["headers"]["x-api-key"] == "sk-ant-test"
            assert ant_req["headers"]["anthropic-version"] == "2023-06-01"

            # 5. Google Gemini 协议发现（校验 key 参数与 models/ 前缀剥离）
            gem_provider = client.post(
                "/api/v1/llm/providers",
                headers=headers,
                json={
                    "code": f"gem_test_{suffix}",
                    "name": "Gemini Test",
                    "provider_type": "google_gemini",
                    "api_key": "AIza-test",
                },
            ).json()["data"]
            created_provider_uids.append(gem_provider["provider_uid"])

            gem_disc = client.get(
                f"/api/v1/llm/providers/{gem_provider['provider_uid']}/discover-models",
                headers=headers,
            ).json()["data"]
            assert gem_disc["ok"] is True
            assert gem_disc["models"][0]["model_code"] == "gemini-2.5-pro"
            assert gem_disc["models"][0]["display_name"] == "Gemini 2.5 Pro"
            assert gem_disc["models"][0]["supports_reasoning"] is True
            assert gem_disc["models"][0]["supports_vision"] is True
            gem_req = next(c for c in captured_calls if "generativelanguage" in c["url"])
            assert gem_req["params"]["key"] == "AIza-test"
        finally:
            for m_uid in created_model_uids:
                client.delete(f"/api/v1/llm/models/{m_uid}", headers=headers)
            for p_uid in created_provider_uids:
                client.delete(f"/api/v1/llm/providers/{p_uid}", headers=headers)


def test_pydantic_history_normalization():
    """验证连续 user 消息与尾部未回复的 user 消息会被规整为严格交替的对话历史。"""
    from types import SimpleNamespace

    from pydantic_ai.messages import ModelRequest, ModelResponse

    from app.core.enums import MessageRole
    from app.runtime.engine.pydantic_runner import _build_pydantic_history

    msgs = [
        SimpleNamespace(role=MessageRole.USER, content_text="使用c++实现快速排序"),
        SimpleNamespace(role=MessageRole.USER, content_text="使用c++实现快速排序"),
        SimpleNamespace(role=MessageRole.USER, content_text="继续"),
    ]
    history = _build_pydantic_history(msgs)
    assert len(history) == 2
    assert isinstance(history[0], ModelRequest)
    assert isinstance(history[1], ModelResponse)


def test_openai_compatible_model_builder_and_no_keepalive():
    """验证 openai_compatible 供应商使用 OpenAICompatibleProvider、透传超时/重试/请求头且禁用 keep-alive 复用。"""
    import asyncio

    from pydantic_ai.providers.openai_compatible import OpenAICompatibleProvider

    from app.runtime.engine.agent_factory import build_pydantic_ai_model, close_pydantic_ai_model

    model = build_pydantic_ai_model(
        provider_type="openai_compatible",
        provider_code="jl_proxy",
        model_code="Qwen3_5",
        api_key="sk-test",
        base_url="http://127.0.0.1:8006/v1",
        timeout_seconds=180,
        max_retries=3,
        extra_headers={"X-Tenant": "demo"},
    )
    try:
        provider = model._provider
        assert isinstance(provider, OpenAICompatibleProvider)
        assert provider.name == "jl_proxy"
        assert provider.client.max_retries == 1
        assert provider.client._client.timeout.read >= 180.0
        pool = provider.client._client._transport._pool
        assert pool._max_keepalive_connections == 0
    finally:
        asyncio.run(close_pydantic_ai_model(model))


def test_real_pydantic_ai_retries_after_midrun_connection_error(monkeypatch):
    """验证真实 PydanticAI 执行中遇到工具完成后的瞬时 APIConnectionError 会自动携带进展重试并成功完成。"""
    import asyncio
    from contextlib import asynccontextmanager

    import httpx2
    import openai
    from pydantic_ai.messages import FunctionToolResultEvent, PartStartEvent, TextPart, ToolReturnPart

    from app.runtime.engine import pydantic_runner

    async def fake_creds(_provider_uid: str):
        return "sk-test-fake", "http://127.0.0.1:8006/v1", "openai_compatible"

    async def fake_cfg(_provider_uid: str):
        return {
            "provider_code": "jl_proxy",
            "provider_type": "openai_compatible",
            "base_url": "http://127.0.0.1:8006/v1",
            "api_key": "sk-test-fake",
            "timeout_seconds": 120,
            "max_retries": 2,
            "extra_headers": {},
        }

    async def fast_sleep(_sec: float):
        return None

    monkeypatch.setattr(pydantic_runner, "resolve_provider_credentials", fake_creds)
    monkeypatch.setattr(pydantic_runner, "resolve_provider_runtime_config", fake_cfg)
    monkeypatch.setattr(pydantic_runner, "build_pydantic_ai_model", lambda **_kwargs: object())
    monkeypatch.setattr(pydantic_runner.asyncio, "sleep", fast_sleep)

    attempts: list[str] = []

    class _FakeAgent:
        def __init__(self, *args, **kwargs):
            pass

        def tool_plain(self, fn):
            return fn

        @asynccontextmanager
        async def run_stream_events(self, prompt: str, message_history=None):
            attempts.append(prompt)
            attempt_idx = len(attempts)

            async def _gen():
                if attempt_idx == 1:
                    yield FunctionToolResultEvent(
                        part=ToolReturnPart(
                            tool_name="save_artifact",
                            content='{"artifact_uid":"art_1","name":"quicksort.cpp"}',
                            tool_call_id="call_retry_1",
                        )
                    )
                    req = httpx2.Request("POST", "http://127.0.0.1:8006/v1/chat/completions")
                    cause = httpx2.RemoteProtocolError("Server disconnected without sending a response.")
                    raise openai.APIConnectionError(request=req) from cause
                yield PartStartEvent(index=0, part=TextPart(content="已完成快速排序代码产物与总结。"))

            yield _gen()

    import pydantic_ai

    monkeypatch.setattr(pydantic_ai, "Agent", _FakeAgent)

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "连接中断自动重试测试"}).json()["data"]["session_uid"]
        snapshot = {
            "agent": {"agent_uid": "agt_retry", "code": "retry_agent", "name": "重试测试助手"},
            "model": {
                "provider_uid": "prv_fake",
                "provider_code": "jl_proxy",
                "provider_type": "openai_compatible",
                "base_url": "http://127.0.0.1:8006/v1",
                "model_code": "Qwen3_5",
            },
            "instructions": {"system_prompt": "测试", "prompt_merge_strategy": "append_harness"},
            "runtime_settings": {"max_subagent_depth": 1},
            "subagents": [],
            "skills": [],
        }

        final_text, _arts, waiting = asyncio.run(
            pydantic_runner._execute_real_pydantic_ai(
                run_uid=f"run_retry_{sess_uid[-6:]}",
                session_uid=sess_uid,
                root_run_uid=f"run_retry_{sess_uid[-6:]}",
                snapshot=snapshot,
                user_prompt="使用c++实现快速排序",
                thinking_mode="enabled",
                depth=0,
                is_subagent=False,
                history_messages=[],
            )
        )
        assert waiting is False
        assert "快速排序" in final_text
        assert len(attempts) == 2
        assert "save_artifact" in attempts[1]


def test_real_pydantic_ai_records_error_detail_and_partial_checkpoint_on_persistent_error(monkeypatch):
    """验证重试耗尽后，Run 落库根因诊断详情，且已完成的工具进展会以 incomplete 消息持久化供继续对话使用。"""
    import asyncio
    from contextlib import asynccontextmanager

    import httpx2
    import openai
    from pydantic_ai.messages import FunctionToolResultEvent, ToolReturnPart
    from sqlalchemy import select

    from app.core.enums import MessageRole, MessageState, RunState
    from app.db.session import AsyncSessionLocal
    from app.models.runs.agent_run import AgentRun
    from app.models.sessions.session_message import SessionMessage
    from app.runtime.engine import pydantic_runner

    async def fake_creds(_provider_uid: str):
        return "sk-test-fake", "http://127.0.0.1:8006/v1", "openai_compatible"

    async def fake_cfg(_provider_uid: str):
        return {
            "provider_code": "jl_proxy",
            "provider_type": "openai_compatible",
            "base_url": "http://127.0.0.1:8006/v1",
            "api_key": "sk-test-fake",
            "timeout_seconds": 120,
            "max_retries": 1,
            "extra_headers": {},
        }

    async def fast_sleep(_sec: float):
        return None

    monkeypatch.setattr(pydantic_runner, "resolve_provider_credentials", fake_creds)
    monkeypatch.setattr(pydantic_runner, "resolve_provider_runtime_config", fake_cfg)
    monkeypatch.setattr(pydantic_runner, "build_pydantic_ai_model", lambda **_kwargs: object())
    monkeypatch.setattr(pydantic_runner.asyncio, "sleep", fast_sleep)

    class _AlwaysFailAgent:
        def __init__(self, *args, **kwargs):
            pass

        def tool_plain(self, fn):
            return fn

        @asynccontextmanager
        async def run_stream_events(self, _prompt: str, message_history=None):
            async def _gen():
                yield FunctionToolResultEvent(
                    part=ToolReturnPart(
                        tool_name="save_artifact",
                        content='{"artifact_uid":"art_fail","name":"quicksort.cpp"}',
                        tool_call_id="call_fail_1",
                    )
                )
                req = httpx2.Request("POST", "http://127.0.0.1:8006/v1/chat/completions")
                cause = httpx2.RemoteProtocolError("peer closed connection without sending complete message body")
                raise openai.APIConnectionError(request=req) from cause

            yield _gen()

    import pydantic_ai

    monkeypatch.setattr(pydantic_ai, "Agent", _AlwaysFailAgent)

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "持续断连诊断测试"}).json()["data"]["session_uid"]
        run_uid = f"run_fail_{sess_uid[-6:]}"

        async def _seed_and_run():
            async with AsyncSessionLocal() as db:
                db.add(
                    AgentRun(
                        run_uid=run_uid,
                        session_uid=sess_uid,
                        root_run_uid=run_uid,
                        agent_uid="agt_fail",
                        agent_name="断连测试助手",
                        run_kind="root",
                        depth=0,
                        trigger_type="user_message",
                        state=RunState.QUEUED,
                        thinking_mode="enabled",
                        input_payload_json={"message": "使用c++实现快速排序"},
                        agent_config_snapshot_json={
                            "agent": {"agent_uid": "agt_fail", "code": "fail_agent", "name": "断连测试助手"},
                            "model": {
                                "provider_uid": "prv_fake",
                                "provider_code": "jl_proxy",
                                "provider_type": "openai_compatible",
                                "base_url": "http://127.0.0.1:8006/v1",
                                "model_code": "Qwen3_5",
                            },
                            "instructions": {"system_prompt": "测试", "prompt_merge_strategy": "append_harness"},
                            "runtime_settings": {"max_subagent_depth": 1},
                            "subagents": [],
                            "skills": [],
                        },
                    )
                )
                await db.commit()
            await pydantic_runner.execute_root_run(root_run_uid=run_uid)
            async with AsyncSessionLocal() as db:
                run_row = (await db.execute(select(AgentRun).where(AgentRun.run_uid == run_uid))).scalars().first()
                asst_msgs = (
                    (
                        await db.execute(
                            select(SessionMessage).where(
                                SessionMessage.session_uid == sess_uid,
                                SessionMessage.role == MessageRole.ASSISTANT,
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                return run_row, asst_msgs

        run_row, asst_msgs = asyncio.run(_seed_and_run())
        assert run_row is not None
        assert run_row.state == RunState.FAILED
        assert "RemoteProtocolError" in (run_row.error_message or "")
        assert run_row.error_detail_json is not None
        assert run_row.error_detail_json["cause_type"] == "RemoteProtocolError"
        assert run_row.error_detail_json["base_url"] == "http://127.0.0.1:8006/v1"
        assert len(asst_msgs) == 1
        assert asst_msgs[0].state == MessageState.INCOMPLETE


def test_mark_task_progress_unknown_task_uid_does_not_emit_empty_plan():
    """验证更新不存在的 task_uid 时不会推送空 tasks: [] 的 STATE_DELTA。"""
    import asyncio

    from sqlalchemy import select

    from app.core.enums import PlanTaskState
    from app.db.session import AsyncSessionLocal
    from app.models.runs.run_event import RunEvent
    from app.runtime.harness.planning_toolset import update_plan_task

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "无效任务更新测试"}).json()["data"]["session_uid"]
        run_uid = f"run_plan_{sess_uid[-6:]}"

        async def _run():
            tasks = await update_plan_task(
                session_uid=sess_uid,
                root_run_uid=run_uid,
                run_uid=run_uid,
                agent_name="测试助手",
                task_uid="task_not_exists",
                state=PlanTaskState.COMPLETED,
                progress_percent=100,
            )
            async with AsyncSessionLocal() as db:
                evs = (await db.execute(select(RunEvent).where(RunEvent.root_run_uid == run_uid))).scalars().all()
            return tasks, evs

        tasks, evs = asyncio.run(_run())
        assert tasks == []
        assert len(evs) == 0


def test_subagent_blocks_cyclic_delegation_and_excludes_ancestors():
    """验证子 Agent 禁止循环委派祖先链中的 Agent，且子 Agent 指令不注入同级候选目录。"""
    import asyncio

    from app.db.session import AsyncSessionLocal
    from app.runtime.engine.agent_factory import compose_system_instructions
    from app.runtime.engine.pydantic_runner import _spawn_and_run_subagent
    from app.services.agents.agent_service import build_agent_config_snapshot

    with TestClient(create_app()) as _client:
        async def _check():
            async with AsyncSessionLocal() as db:
                snap = await build_agent_config_snapshot(
                    db,
                    "agt_analysis_specialist",
                    user_message="竞品调研与架构选型",
                    exclude_agent_uids={"agt_default_coordinator", "agt_research_specialist"},
                )
            sub_uids = {s["agent_uid"] for s in snap["subagents"]}
            assert "agt_research_specialist" not in sub_uids
            assert "agt_default_coordinator" not in sub_uids

            sub_instr = compose_system_instructions(snap, is_subagent=True)
            assert "子 Agent 专项执行规范" in sub_instr
            assert "候选子 Agent 目录" not in sub_instr

            res = await _spawn_and_run_subagent(
                session_uid="sess_cycle_test",
                root_run_uid="run_cycle_root",
                parent_run_uid="run_cycle_child",
                parent_tool_call_id="call_cycle",
                parent_depth=1,
                max_depth=3,
                subagent_spec={"agent_uid": "agt_research_specialist", "alias_name": "research_specialist"},
                task_prompt="再调研一次",
                thinking_mode="enabled",
                ancestor_agent_uids={"agt_default_coordinator", "agt_research_specialist"},
            )
            assert res["ok"] is False
            assert "循环委派" in res["error"]

        asyncio.run(_check())


def test_timeout_error_does_not_stack_outer_retries(monkeypatch):
    """验证 ModelTimeoutError 不会叠加外层多次重试，而是快速失败并保留超时根因。"""
    import asyncio
    from contextlib import asynccontextmanager

    import pytest
    from pydantic_ai.exceptions import ModelTimeoutError

    from app.runtime.engine import pydantic_runner

    async def fake_creds(_provider_uid: str):
        return "sk-test-fake", "http://127.0.0.1:8006/v1", "openai_compatible"

    async def fake_cfg(_provider_uid: str):
        return {
            "provider_code": "jl_proxy",
            "provider_type": "openai_compatible",
            "base_url": "http://127.0.0.1:8006/v1",
            "api_key": "sk-test-fake",
            "timeout_seconds": 120,
            "max_retries": 2,
            "extra_headers": {},
        }

    monkeypatch.setattr(pydantic_runner, "resolve_provider_credentials", fake_creds)
    monkeypatch.setattr(pydantic_runner, "resolve_provider_runtime_config", fake_cfg)
    monkeypatch.setattr(pydantic_runner, "build_pydantic_ai_model", lambda **_kwargs: object())

    call_count = 0

    class _TimeoutAgent:
        def __init__(self, *args, **kwargs):
            pass

        def tool_plain(self, fn):
            return fn

        @asynccontextmanager
        async def run_stream_events(self, _prompt: str, message_history=None):
            nonlocal call_count
            call_count += 1

            async def _gen():
                if False:
                    yield None
                raise ModelTimeoutError(model_name="Qwen3_5", message="Request timed out.")

            yield _gen()

    import pydantic_ai

    monkeypatch.setattr(pydantic_ai, "Agent", _TimeoutAgent)

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "超时不叠加重试测试"}).json()["data"]["session_uid"]
        snapshot = {
            "agent": {"agent_uid": "agt_timeout", "code": "timeout_agent", "name": "超时测试助手"},
            "model": {
                "provider_uid": "prv_fake",
                "provider_code": "jl_proxy",
                "provider_type": "openai_compatible",
                "base_url": "http://127.0.0.1:8006/v1",
                "model_code": "Qwen3_5",
            },
            "instructions": {"system_prompt": "测试", "prompt_merge_strategy": "append_harness"},
            "runtime_settings": {"max_subagent_depth": 1},
            "subagents": [],
            "skills": [],
        }

        with pytest.raises(ModelTimeoutError):
            asyncio.run(
                pydantic_runner._execute_real_pydantic_ai(
                    run_uid=f"run_to_{sess_uid[-6:]}",
                    session_uid=sess_uid,
                    root_run_uid=f"run_to_{sess_uid[-6:]}",
                    snapshot=snapshot,
                    user_prompt="测试超时",
                    thinking_mode="enabled",
                    depth=0,
                    is_subagent=False,
                    history_messages=[],
                )
            )
        assert call_count == 1


class _FakePubSub:
    """离线模拟 redis.asyncio.PubSub，支持多订阅者异步收发与优雅关闭。"""

    def __init__(self, broker: "_FakePubSubRedis") -> None:
        self._broker = broker
        self._channels: set[str] = set()
        self._queue: asyncio.Queue[dict] = asyncio.Queue()

    async def subscribe(self, *channels: str) -> None:
        for ch in channels:
            self._channels.add(ch)
            self._broker.channels.setdefault(ch, set()).add(self._queue)

    async def unsubscribe(self, *channels: str) -> None:
        for ch in channels:
            self._channels.discard(ch)
            bucket = self._broker.channels.get(ch)
            if bucket:
                bucket.discard(self._queue)

    async def get_message(self, ignore_subscribe_messages: bool = False, timeout: float = 0.0):
        del ignore_subscribe_messages
        try:
            return await asyncio.wait_for(self._queue.get(), timeout=max(timeout, 0.01))
        except asyncio.TimeoutError:
            return None

    async def aclose(self) -> None:
        for ch in list(self._channels):
            await self.unsubscribe(ch)


class _FakePubSubRedis:
    """离线模拟 Redis 客户端，覆盖 INCR / SET NX / EXISTS / EXPIRE / PUBLISH / PUBSUB。"""

    def __init__(self) -> None:
        self.kv: dict[str, str] = {}
        self.sets: dict[str, set[str]] = {}
        self.channels: dict[str, set[asyncio.Queue[dict]]] = {}

    async def exists(self, key: str) -> int:
        return 1 if key in self.kv else 0

    async def get(self, key: str):
        return self.kv.get(key)

    async def set(self, key: str, value, ex=None, nx: bool = False) -> bool:
        del ex
        if nx and key in self.kv:
            return False
        self.kv[key] = str(value)
        return True

    async def sadd(self, key: str, *members: str) -> int:
        bucket = self.sets.setdefault(key, set())
        bucket.update(members)
        return len(members)

    async def smembers(self, key: str):
        return {m for m in self.sets.get(key, ())}

    async def srem(self, key: str, *members: str) -> int:
        bucket = self.sets.get(key)
        if not bucket:
            return 0
        removed = 0
        for m in members:
            if m in bucket:
                bucket.discard(m)
                removed += 1
        return removed

    async def delete(self, *keys: str) -> int:
        removed = 0
        for key in keys:
            if key in self.kv:
                del self.kv[key]
                removed += 1
            if key in self.sets:
                del self.sets[key]
                removed += 1
        return removed

    async def incr(self, key: str) -> int:
        val = int(self.kv.get(key, "0")) + 1
        self.kv[key] = str(val)
        return val

    async def expire(self, key: str, seconds: int) -> bool:
        del key, seconds
        return True

    async def publish(self, channel: str, message: str) -> int:
        queues = list(self.channels.get(channel, set()))
        for q in queues:
            q.put_nowait({"type": "message", "channel": channel, "data": message.encode("utf-8")})
        return len(queues)

    def pubsub(self) -> _FakePubSub:
        return _FakePubSub(self)


def test_redis_event_bus_incr_and_pubsub_replay_dedup(monkeypatch):
    """验证 Redis 模式下冷启动 INCR 对齐 DB MAX(seq)、跨节点 Pub/Sub 实时扇出与历史回放去重。"""
    import shortuuid

    from app.core.enums import RunState
    from app.db import redis_client
    from app.db.session import AsyncSessionLocal
    from app.models.runs.agent_run import AgentRun
    from app.runtime.events.event_bus import RunEventBus

    fake_redis = _FakePubSubRedis()
    monkeypatch.setattr(redis_client, "redis_pool", fake_redis)

    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "Redis SSE 测试"}).json()["data"]["session_uid"]
        root_uid = f"run_rds_{shortuuid.uuid()[:10]}"

        async def _scenario():
            async with AsyncSessionLocal() as db:
                db.add(
                    AgentRun(
                        run_uid=root_uid,
                        session_uid=sess_uid,
                        root_run_uid=root_uid,
                        agent_uid="agt_default_coordinator",
                        agent_name="Y-Point 协调助手",
                        run_kind="root",
                        depth=0,
                        trigger_type="user_message",
                        state=RunState.RUNNING,
                        thinking_mode="enabled",
                        input_payload_json={"message": "redis test"},
                        agent_config_snapshot_json={},
                    )
                )
                await db.commit()

            # 模拟两个独立 Worker 的总线实例（不共享进程内存）
            worker_a_bus = RunEventBus()
            worker_b_bus = RunEventBus()

            seq1 = await worker_a_bus.publish(
                session_uid=sess_uid,
                root_run_uid=root_uid,
                run_uid=root_uid,
                payload={"type": "RUN_STARTED", "runId": root_uid},
            )
            seq2 = await worker_a_bus.publish(
                session_uid=sess_uid,
                root_run_uid=root_uid,
                run_uid=root_uid,
                payload={"type": "TEXT_MESSAGE_CONTENT", "delta": "hello "},
            )
            assert (seq1, seq2) == (1, 2)

            # 模拟 Redis 键过期/重启后冷启动，INCR 必须从 DB MAX(seq)=2 对齐到 3
            fake_redis.kv.pop(f"yp:run:seq:{root_uid}", None)

            received: list[tuple[int, dict]] = []

            async def _consumer():
                async for frame in worker_b_bus.stream_events(root_run_uid=root_uid, after_seq=1, heartbeat_seconds=2.0):
                    if frame.startswith(":"):
                        continue
                    lines = [line for line in frame.strip().splitlines() if line]
                    ev_id = int(lines[0].removeprefix("id: "))
                    data_line = next(line for line in lines if line.startswith("data: "))
                    received.append((ev_id, json.loads(data_line.removeprefix("data: "))))

            consumer_task = asyncio.create_task(_consumer())
            await asyncio.sleep(0.05)

            seq3 = await worker_a_bus.publish(
                session_uid=sess_uid,
                root_run_uid=root_uid,
                run_uid=root_uid,
                payload={"type": "TEXT_MESSAGE_CONTENT", "delta": "world"},
            )
            seq4 = await worker_a_bus.publish(
                session_uid=sess_uid,
                root_run_uid=root_uid,
                run_uid=root_uid,
                payload={"type": "RUN_FINISHED", "runId": root_uid},
            )
            assert (seq3, seq4) == (3, 4)

            await asyncio.wait_for(consumer_task, timeout=5.0)
            return received

        received = asyncio.run(_scenario())
        assert [seq for seq, _ in received] == [2, 3, 4]
        assert received[-1][1]["type"] == "RUN_FINISHED"


def test_redis_cross_worker_cancel_broadcast(monkeypatch):
    """验证多 Worker 模式下通过 Redis Pub/Sub 广播跨节点取消运行中的后台协程。"""
    import asyncio

    import shortuuid

    from app.db import redis_client
    from app.runtime.executor.run_executor import RunExecutor

    fake_redis = _FakePubSubRedis()
    monkeypatch.setattr(redis_client, "redis_pool", fake_redis)

    async def _scenario():
        worker_a = RunExecutor()
        worker_b = RunExecutor()
        root_uid = f"run_cancel_{shortuuid.uuid()[:10]}"
        cancelled_flag = False

        await worker_a.start_cancel_listener()
        await asyncio.sleep(0.05)

        async def _long_task():
            nonlocal cancelled_flag
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                cancelled_flag = True
                raise

        task = worker_a.submit(root_uid, _long_task)
        await asyncio.sleep(0.05)

        # Worker B 并不持有该本地 Task，但通过 Redis 广播触发 Worker A 取消
        hit = await worker_b.request_cancel_async(root_uid)
        assert hit is True

        await asyncio.wait_for(task, timeout=3.0)
        assert cancelled_flag is True
        assert await worker_b.is_cancelled_async(root_uid) is True
        await worker_a.stop_cancel_listener()

    asyncio.run(_scenario())


def test_auth_hardening_hashed_redis_keys_no_query_token_and_cookie(monkeypatch):
    """验证 Redis 命名空间哈希键、单令牌注销清理集合索引、拒绝 ?token= 查询参数与 HttpOnly Cookie 认证。"""
    from app.core.security import AUTH_TOKEN_KEY_PREFIX, hash_token
    from app.db import redis_client

    fake_redis = _FakePubSubRedis()
    monkeypatch.setattr(redis_client, "redis_pool", fake_redis)

    with TestClient(create_app()) as client:
        login_resp = client.post("/api/v1/auth/login", json={"username": "admin", "password": "admin123"})
        assert login_resp.status_code == 200
        raw_token = login_resp.json()["data"]["token"]

        # 1. Redis 绝不存储明文 token，仅存 yp:auth:token:{sha256(token)}
        expected_key = f"{AUTH_TOKEN_KEY_PREFIX}{hash_token(raw_token)}"
        assert raw_token not in fake_redis.kv
        assert expected_key in fake_redis.kv

        # 2. 登录自动下发 HttpOnly 会话 Cookie，无需 Authorization 头即可访问 /auth/me
        set_cookie_hdr = login_resp.headers.get("set-cookie", "")
        assert "yp_session=" in set_cookie_hdr
        assert "httponly" in set_cookie_hdr.lower()
        me_cookie = client.get("/api/v1/auth/me")
        assert me_cookie.status_code == 200
        assert me_cookie.json()["data"]["username"] == "admin"

        # 3. 清除 Cookie 后，URL 查询参数 ?token=... 必须被拒绝（401）
        client.cookies.clear()
        query_resp = client.get(f"/api/v1/auth/me?token={raw_token}")
        assert query_resp.status_code == 401

        # 4. Bearer 登出后，Redis 哈希键被删除且用户令牌索引集合同步 SREM 清理
        logout_resp = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {raw_token}"})
        assert logout_resp.status_code == 200
        assert expected_key not in fake_redis.kv
        for members in fake_redis.sets.values():
            assert expected_key not in members


def test_programmatic_api_key_lifecycle_and_separation():
    """验证程序调用 API Key（yp_sk_）的创建、双请求头鉴权、与人工会话隔离及吊销失效。"""
    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        client.cookies.clear()

        # 1. 人工会话创建 API Key，明文仅创建时返回一次
        create_resp = client.post(
            "/api/v1/auth/api-keys",
            headers=headers,
            json={"name": "自动化测试密钥", "scopes": ["*"], "expires_in_days": 30},
        )
        assert create_resp.status_code == 201
        created = create_resp.json()["data"]
        raw_key = created["api_key"]
        key_uid = created["key_uid"]
        assert raw_key.startswith("yp_sk_")

        # 列表接口绝不回显明文或哈希
        list_resp = client.get("/api/v1/auth/api-keys", headers=headers)
        assert list_resp.status_code == 200
        listed = next(k for k in list_resp.json()["data"] if k["key_uid"] == key_uid)
        assert "api_key" not in listed
        assert "key_hash" not in listed
        assert listed["key_prefix"].startswith("yp_sk_")

        # 2. 使用 Authorization: Bearer yp_sk_... 和 X-API-Key 均可正常调用业务接口
        agents_bearer = client.get("/api/v1/agents", headers={"Authorization": f"Bearer {raw_key}"})
        assert agents_bearer.status_code == 200
        sessions_xkey = client.get("/api/v1/sessions", headers={"X-API-Key": raw_key})
        assert sessions_xkey.status_code == 200

        # 3. API Key 严禁调用人工会话专属接口（创建密钥 / 登出）
        forbid_create = client.post(
            "/api/v1/auth/api-keys",
            headers={"Authorization": f"Bearer {raw_key}"},
            json={"name": "越权创建"},
        )
        assert forbid_create.status_code == 401
        forbid_logout = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {raw_key}"})
        assert forbid_logout.status_code == 401

        # 4. 吊销后立即失效
        del_resp = client.delete(f"/api/v1/auth/api-keys/{key_uid}", headers=headers)
        assert del_resp.status_code == 200
        after_revoke = client.get("/api/v1/agents", headers={"X-API-Key": raw_key})
        assert after_revoke.status_code == 401


def test_session_metrics_context_breakdown_and_model_override(monkeypatch):
    """验证会话累计轮次/耗时/Token、每轮请求构成明细（Context Breakdown）以及单轮 model_uid 覆写。"""
    _force_demo_snapshot(monkeypatch)
    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "观测指标测试"}).json()["data"]["session_uid"]

        resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "messages": [{"id": "m_obs_1", "role": "user", "content": "帮我调研并对比方案"}],
                "forwardedProps": {
                    "model_uid": "mdl_demo_multi_agent",
                    "thinking_mode": "enabled",
                    "idempotency_key": f"obs_{sess_uid[-6:]}",
                },
            },
        )
        assert resp.status_code == 200
        events = _parse_sse_events(resp.text)
        assert any(ev.get("type") == "RUN_FINISHED" for _, ev in events)

        detail = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        metrics = detail["metrics"]
        assert metrics["turn_count"] >= 1
        assert metrics["total_duration_ms"] > 0
        assert metrics["total_tokens"] > 0

        asst_msgs = [m for m in detail["messages"] if m["role"] == "assistant"]
        assert len(asst_msgs) >= 1
        usage = asst_msgs[-1]["token_usage"]
        assert usage is not None
        assert usage["duration_ms"] > 0
        assert usage["total_tokens"] > 0
        bd = usage["context_breakdown"]
        assert bd["total_request_bytes"] > 0
        for key in ("system_prompt", "tool_schemas", "history_and_tools", "current_input", "attachments", "images"):
            assert key in bd
            assert "tokens" in bd[key] and "bytes" in bd[key]


def test_message_feedback_persistence(monkeypatch):
    """验证助手回复点赞、点踩（含原因标签与补充说明）、清除反馈持久化，以及禁止对 user 消息评分。"""
    _force_demo_snapshot(monkeypatch)
    with TestClient(create_app()) as client:
        headers = _login_headers(client)
        sess_uid = client.post("/api/v1/sessions", headers=headers, json={"title": "消息反馈测试"}).json()["data"]["session_uid"]

        resp = client.post(
            "/api/v1/ag-ui/runs",
            headers=headers,
            json={
                "threadId": sess_uid,
                "messages": [{"id": "m_fb_1", "role": "user", "content": "请简要说明多 Agent 协作机制"}],
                "forwardedProps": {
                    "thinking_mode": "auto",
                    "idempotency_key": f"fb_{sess_uid[-6:]}",
                },
            },
        )
        assert resp.status_code == 200

        detail = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        user_msg = next(m for m in detail["messages"] if m["role"] == "user")
        asst_msg = next(m for m in detail["messages"] if m["role"] == "assistant")
        assert asst_msg["feedback"] is None

        # 1. 点赞
        like_resp = client.put(
            f"/api/v1/sessions/{sess_uid}/messages/{asst_msg['message_uid']}/feedback",
            headers=headers,
            json={"rating": "like"},
        )
        assert like_resp.status_code == 200
        assert like_resp.json()["data"]["feedback"]["rating"] == "like"

        detail_after_like = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        asst_after_like = next(m for m in detail_after_like["messages"] if m["message_uid"] == asst_msg["message_uid"])
        assert asst_after_like["feedback"]["rating"] == "like"

        # 2. 点踩并附带标签和说明
        dislike_resp = client.put(
            f"/api/v1/sessions/{sess_uid}/messages/{asst_msg['message_uid']}/feedback",
            headers=headers,
            json={
                "rating": "dislike",
                "tags": ["逻辑不清晰", "内容不完整"],
                "reason": "希望给出更具体的步骤",
            },
        )
        assert dislike_resp.status_code == 200
        fb = dislike_resp.json()["data"]["feedback"]
        assert fb["rating"] == "dislike"
        assert fb["tags"] == ["逻辑不清晰", "内容不完整"]
        assert fb["reason"] == "希望给出更具体的步骤"
        assert fb["updated_at"]

        # 3. 清除反馈
        clear_resp = client.put(
            f"/api/v1/sessions/{sess_uid}/messages/{asst_msg['message_uid']}/feedback",
            headers=headers,
            json={"rating": "none"},
        )
        assert clear_resp.status_code == 200
        assert clear_resp.json()["data"]["feedback"] is None

        detail_after_clear = client.get(f"/api/v1/sessions/{sess_uid}", headers=headers).json()["data"]
        asst_after_clear = next(m for m in detail_after_clear["messages"] if m["message_uid"] == asst_msg["message_uid"])
        assert asst_after_clear["feedback"] is None

        # 4. 禁止对用户消息提交反馈
        bad_resp = client.put(
            f"/api/v1/sessions/{sess_uid}/messages/{user_msg['message_uid']}/feedback",
            headers=headers,
            json={"rating": "like"},
        )
        assert bad_resp.status_code == 400
