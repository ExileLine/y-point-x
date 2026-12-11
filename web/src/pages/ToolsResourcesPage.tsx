import {
  Alert,
  App as AntdApp,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
} from "antd";
import { BookOpen, Eye, FileUp, Pencil, Plus, RefreshCw, Search, Trash2, Wrench } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  isEmbeddingModel,
  request,
  uploadKbDocument,
  type KbChunkItem,
  type KbDocumentItem,
  type KbRetrieveResult,
  type ModelConfigItem,
} from "../api";
import { StatusBadge } from "../components/StatusBadge";

interface ToolRow {
  tool_uid: string;
  code: string;
  name: string;
  description: string;
  source_type: string;
  execution_type: string;
  risk_level: string;
  callability: string;
  input_schema_json: Record<string, unknown>;
  execution_config_json: Record<string, unknown>;
  default_requires_approval: boolean;
  timeout_seconds: number;
  is_enabled: boolean;
  is_builtin: boolean;
}

interface CachedMcpTool {
  name: string;
  description?: string;
}

interface McpRow {
  mcp_uid: string;
  code: string;
  name: string;
  description: string | null;
  transport_type: string;
  endpoint_url: string | null;
  command_json: Record<string, unknown> | null;
  auth_type: string;
  auth_config_masked: string | null;
  has_auth_config: boolean;
  timeout_seconds: number;
  health_state: string;
  cached_tools_json: CachedMcpTool[];
  default_requires_approval: boolean;
  allow_auto_match: boolean;
  is_enabled: boolean;
}

interface SkillRow {
  skill_uid: string;
  code: string;
  name: string;
  description: string;
  version: string;
  state: string;
  is_enabled: boolean;
  instructions_markdown: string | null;
  tags_json: string[];
}

interface KbRow {
  kb_uid: string;
  code: string;
  name: string;
  description: string;
  state: string;
  allow_auto_match: boolean;
  embedding_model_uid: string | null;
  default_retrieval_mode: string;
  document_count: number;
  is_enabled: boolean;
}

const DEFAULT_TOOL_SCHEMA_TEXT = JSON.stringify(
  {
    type: "object",
    properties: {
      query: { type: "string", description: "检索关键词或查询参数" },
    },
    required: ["query"],
  },
  null,
  2,
);

export default function ToolsResourcesPage() {
  const { message } = AntdApp.useApp();
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [mcps, setMcps] = useState<McpRow[]>([]);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [kbs, setKbs] = useState<KbRow[]>([]);
  const [models, setModels] = useState<ModelConfigItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [toolOpen, setToolOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<ToolRow | null>(null);
  const [savingTool, setSavingTool] = useState(false);
  const [toolForm] = Form.useForm();

  const [mcpOpen, setMcpOpen] = useState(false);
  const [editingMcp, setEditingMcp] = useState<McpRow | null>(null);
  const [savingMcp, setSavingMcp] = useState(false);
  const [syncingMcpUid, setSyncingMcpUid] = useState<string | null>(null);
  const [inspectMcpTools, setInspectMcpTools] = useState<McpRow | null>(null);
  const [mcpForm] = Form.useForm();
  const watchedTransport = Form.useWatch("transport_type", mcpForm) as string | undefined;

  const [skillOpen, setSkillOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRow | null>(null);
  const [savingSkill, setSavingSkill] = useState(false);
  const [skillForm] = Form.useForm();

  // --- Knowledge Base CRUD + Documents & Retrieval Drawer ---
  const [kbOpen, setKbOpen] = useState(false);
  const [editingKb, setEditingKb] = useState<KbRow | null>(null);
  const [savingKb, setSavingKb] = useState(false);
  const [kbForm] = Form.useForm();

  const [activeKb, setActiveKb] = useState<KbRow | null>(null);
  const [kbDocs, setKbDocs] = useState<KbDocumentItem[]>([]);
  const [loadingKbDocs, setLoadingKbDocs] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [reindexingKb, setReindexingKb] = useState(false);
  const [inspectDoc, setInspectDoc] = useState<KbDocumentItem | null>(null);
  const [docChunks, setDocChunks] = useState<KbChunkItem[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);
  const [retrieveQuery, setRetrieveQuery] = useState("");
  const [retrieving, setRetrieving] = useState(false);
  const [retrieveResult, setRetrieveResult] = useState<KbRetrieveResult | null>(null);
  const kbFileInputRef = useRef<HTMLInputElement | null>(null);

  const embeddingModels = useMemo(() => models.filter((m) => m.is_enabled && isEmbeddingModel(m)), [models]);
  const modelMap = useMemo(() => {
    const map = new Map<string, ModelConfigItem>();
    for (const m of models) {
      map.set(m.model_uid, m);
    }
    return map;
  }, [models]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [t, m, s, k, mdl] = await Promise.all([
        request<ToolRow[]>("/api/v1/tools"),
        request<McpRow[]>("/api/v1/mcp-servers"),
        request<SkillRow[]>("/api/v1/skills"),
        request<KbRow[]>("/api/v1/knowledge-bases"),
        request<ModelConfigItem[]>("/api/v1/llm/models"),
      ]);
      setTools(t);
      setMcps(m);
      setSkills(s);
      setKbs(k);
      setModels(mdl);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载资源失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // --- 自定义 HTTP Tool ---
  const openCreateToolModal = () => {
    setEditingTool(null);
    toolForm.resetFields();
    toolForm.setFieldsValue({
      http_method: "GET",
      risk_level: "read_only",
      timeout_seconds: 30,
      is_enabled: true,
      input_schema_text: DEFAULT_TOOL_SCHEMA_TEXT,
      headers_text: "{}",
    });
    setToolOpen(true);
  };

  const openEditToolModal = (row: ToolRow) => {
    setEditingTool(row);
    const cfg = row.execution_config_json || {};
    toolForm.resetFields();
    toolForm.setFieldsValue({
      name: row.name,
      code: row.code,
      description: row.description,
      http_url: String(cfg.url || ""),
      http_method: String(cfg.method || "POST").toUpperCase(),
      headers_text: JSON.stringify(cfg.headers || {}, null, 2),
      input_schema_text: JSON.stringify(row.input_schema_json || { type: "object", properties: {} }, null, 2),
      risk_level: row.risk_level,
      timeout_seconds: row.timeout_seconds ?? 30,
      is_enabled: row.is_enabled,
    });
    setToolOpen(true);
  };

  const handleSaveTool = async () => {
    const values = await toolForm.validateFields();
    let parsedSchema: Record<string, unknown> = { type: "object", properties: {} };
    let parsedHeaders: Record<string, unknown> = {};
    try {
      const rawSchema = String(values.input_schema_text || "").trim();
      if (rawSchema) parsedSchema = JSON.parse(rawSchema) as Record<string, unknown>;
    } catch {
      message.error("参数 JSON Schema 格式不正确");
      return;
    }
    try {
      const rawHeaders = String(values.headers_text || "").trim();
      if (rawHeaders) parsedHeaders = JSON.parse(rawHeaders) as Record<string, unknown>;
    } catch {
      message.error("自定义请求头 JSON 格式不正确");
      return;
    }

    setSavingTool(true);
    try {
      const common = {
        name: String(values.name || "").trim(),
        description: String(values.description || "").trim(),
        risk_level: values.risk_level,
        input_schema_json: parsedSchema,
        execution_config_json: {
          url: String(values.http_url || "").trim(),
          method: values.http_method || "POST",
          headers: parsedHeaders,
        },
        timeout_seconds: values.timeout_seconds ?? 30,
        is_enabled: Boolean(values.is_enabled),
      };
      if (editingTool) {
        await request(`/api/v1/tools/${editingTool.tool_uid}`, {
          method: "PUT",
          body: JSON.stringify(common),
        });
        message.success("已更新自定义工具");
      } else {
        await request("/api/v1/tools", {
          method: "POST",
          body: JSON.stringify({
            ...common,
            code: String(values.code || "").trim(),
            source_type: "custom_tool",
            execution_type: "http_webhook",
          }),
        });
        message.success("已新增自定义 HTTP 工具");
      }
      setToolOpen(false);
      setEditingTool(null);
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "保存工具失败");
    } finally {
      setSavingTool(false);
    }
  };

  const handleDeleteTool = async (toolUid: string) => {
    try {
      await request(`/api/v1/tools/${toolUid}`, { method: "DELETE" });
      message.success("已删除工具");
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除工具失败");
    }
  };

  // --- MCP Server ---
  const openCreateMcpModal = () => {
    setEditingMcp(null);
    mcpForm.resetFields();
    mcpForm.setFieldsValue({
      transport_type: "streamable_http",
      auth_type: "none",
      timeout_seconds: 30,
      allow_auto_match: true,
      is_enabled: true,
    });
    setMcpOpen(true);
  };

  const openEditMcpModal = (row: McpRow) => {
    setEditingMcp(row);
    const cmd = row.command_json || {};
    mcpForm.resetFields();
    mcpForm.setFieldsValue({
      name: row.name,
      code: row.code,
      description: row.description || "",
      transport_type: row.transport_type,
      endpoint_url: row.endpoint_url || "",
      stdio_command: String(cmd.command || ""),
      stdio_args: Array.isArray(cmd.args) ? (cmd.args as string[]).join(" ") : "",
      auth_type: row.auth_type || "none",
      auth_config_raw: "",
      timeout_seconds: row.timeout_seconds ?? 30,
      allow_auto_match: row.allow_auto_match ?? true,
      is_enabled: row.is_enabled,
    });
    setMcpOpen(true);
  };

  const handleSaveMcp = async () => {
    const values = await mcpForm.validateFields();
    setSavingMcp(true);
    try {
      const isStdio = values.transport_type === "stdio";
      const commandJson = isStdio
        ? {
            command: String(values.stdio_command || "").trim(),
            args: String(values.stdio_args || "")
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : null;

      const common: Record<string, unknown> = {
        name: String(values.name || "").trim(),
        description: String(values.description || "").trim() || null,
        transport_type: values.transport_type,
        endpoint_url: isStdio ? null : String(values.endpoint_url || "").trim() || null,
        command_json: commandJson,
        auth_type: values.auth_type || "none",
        timeout_seconds: values.timeout_seconds ?? 30,
        allow_auto_match: Boolean(values.allow_auto_match),
        is_enabled: Boolean(values.is_enabled),
      };
      const rawAuth = String(values.auth_config_raw || "").trim();
      if (rawAuth) {
        common.auth_config_raw = rawAuth;
      }

      if (editingMcp) {
        await request(`/api/v1/mcp-servers/${editingMcp.mcp_uid}`, {
          method: "PUT",
          body: JSON.stringify(common),
        });
        message.success("已更新 MCP Server");
      } else {
        await request("/api/v1/mcp-servers", {
          method: "POST",
          body: JSON.stringify({
            ...common,
            code: String(values.code || "").trim(),
          }),
        });
        message.success("已注册 MCP Server");
      }
      setMcpOpen(false);
      setEditingMcp(null);
      mcpForm.resetFields();
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "保存 MCP Server 失败");
    } finally {
      setSavingMcp(false);
    }
  };

  const handleDeleteMcp = async (mcpUid: string) => {
    try {
      await request(`/api/v1/mcp-servers/${mcpUid}`, { method: "DELETE" });
      message.success("已删除 MCP Server");
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除失败");
    }
  };

  const handleSyncMcp = async (mcpUid: string) => {
    setSyncingMcpUid(mcpUid);
    try {
      const res = await request<{ ok: boolean; message: string; tool_count?: number }>(
        `/api/v1/mcp-servers/${mcpUid}/sync-tools`,
        { method: "POST" },
      );
      if (res.ok) {
        message.success(res.message);
      } else {
        message.warning(res.message);
      }
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "探测同步失败");
    } finally {
      setSyncingMcpUid(null);
    }
  };

  // --- Skills ---
  const openCreateSkillModal = () => {
    setEditingSkill(null);
    skillForm.resetFields();
    skillForm.setFieldsValue({ version: "1.0.0", is_enabled: true });
    setSkillOpen(true);
  };

  const openEditSkillModal = (row: SkillRow) => {
    setEditingSkill(row);
    skillForm.resetFields();
    skillForm.setFieldsValue({
      name: row.name,
      code: row.code,
      description: row.description,
      version: row.version || "1.0.0",
      instructions_markdown: row.instructions_markdown || "",
      is_enabled: row.is_enabled,
    });
    setSkillOpen(true);
  };

  const handleSaveSkill = async () => {
    const values = await skillForm.validateFields();
    setSavingSkill(true);
    try {
      const common = {
        name: String(values.name || "").trim(),
        description: String(values.description || "").trim(),
        version: String(values.version || "1.0.0").trim(),
        instructions_markdown: String(values.instructions_markdown || "").trim() || null,
        is_enabled: Boolean(values.is_enabled),
      };
      if (editingSkill) {
        await request(`/api/v1/skills/${editingSkill.skill_uid}`, {
          method: "PUT",
          body: JSON.stringify(common),
        });
        message.success("已更新技能");
      } else {
        await request("/api/v1/skills", {
          method: "POST",
          body: JSON.stringify({
            ...common,
            code: String(values.code || "").trim(),
          }),
        });
        message.success("已注册技能");
      }
      setSkillOpen(false);
      setEditingSkill(null);
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "保存技能失败");
    } finally {
      setSavingSkill(false);
    }
  };

  const handleDeleteSkill = async (skillUid: string) => {
    try {
      await request(`/api/v1/skills/${skillUid}`, { method: "DELETE" });
      message.success("已删除技能");
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除技能失败");
    }
  };

  // --- Knowledge Base ---
  const openCreateKbModal = () => {
    setEditingKb(null);
    kbForm.resetFields();
    kbForm.setFieldsValue({
      embedding_model_uid: embeddingModels[0]?.model_uid || undefined,
      default_retrieval_mode: "hybrid",
      allow_auto_match: true,
      is_enabled: true,
    });
    setKbOpen(true);
  };

  const openEditKbModal = (row: KbRow) => {
    setEditingKb(row);
    kbForm.resetFields();
    kbForm.setFieldsValue({
      name: row.name,
      code: row.code,
      description: row.description || "",
      embedding_model_uid: row.embedding_model_uid || undefined,
      default_retrieval_mode: row.default_retrieval_mode || "hybrid",
      allow_auto_match: row.allow_auto_match ?? true,
      is_enabled: row.is_enabled ?? true,
    });
    setKbOpen(true);
  };

  const handleSaveKb = async () => {
    const values = await kbForm.validateFields();
    setSavingKb(true);
    try {
      const common = {
        name: String(values.name || "").trim(),
        description: String(values.description || "").trim(),
        embedding_model_uid: values.embedding_model_uid || null,
        default_retrieval_mode: values.default_retrieval_mode || "hybrid",
        allow_auto_match: Boolean(values.allow_auto_match),
        is_enabled: Boolean(values.is_enabled),
      };
      if (editingKb) {
        await request(`/api/v1/knowledge-bases/${editingKb.kb_uid}`, {
          method: "PUT",
          body: JSON.stringify(common),
        });
        message.success("已更新知识库");
      } else {
        await request("/api/v1/knowledge-bases", {
          method: "POST",
          body: JSON.stringify({
            ...common,
            code: String(values.code || "").trim(),
          }),
        });
        message.success("已创建知识库");
      }
      setKbOpen(false);
      setEditingKb(null);
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "保存知识库失败");
    } finally {
      setSavingKb(false);
    }
  };

  const handleDeleteKb = async (kbUid: string) => {
    try {
      await request(`/api/v1/knowledge-bases/${kbUid}`, { method: "DELETE" });
      message.success("已删除知识库");
      if (activeKb?.kb_uid === kbUid) {
        setActiveKb(null);
      }
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除知识库失败");
    }
  };

  const loadKbDocuments = useCallback(
    async (kbUid: string) => {
      setLoadingKbDocs(true);
      try {
        const docs = await request<KbDocumentItem[]>(`/api/v1/knowledge-bases/${kbUid}/documents`);
        setKbDocs(docs);
      } catch (err) {
        message.error(err instanceof ApiError ? err.message : "加载知识库文档失败");
      } finally {
        setLoadingKbDocs(false);
      }
    },
    [message],
  );

  const openKbDrawer = (row: KbRow) => {
    setActiveKb(row);
    setKbDocs([]);
    setRetrieveQuery("");
    setRetrieveResult(null);
    void loadKbDocuments(row.kb_uid);
  };

  const handleUploadKbFiles = async (files: FileList | null) => {
    if (!activeKb || !files || files.length === 0) return;
    setUploadingDoc(true);
    let okCount = 0;
    try {
      for (const file of Array.from(files)) {
        const doc = await uploadKbDocument(activeKb.kb_uid, file);
        okCount += 1;
        if (doc.error_message) {
          message.warning(`${file.name} 已入库（${doc.chunk_count} 分块）：${doc.error_message}`);
        }
      }
      if (okCount > 0) {
        message.success(`成功上传并切分 ${okCount} 个文档`);
      }
      await Promise.all([loadKbDocuments(activeKb.kb_uid), loadAll()]);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "上传文档失败");
    } finally {
      setUploadingDoc(false);
      if (kbFileInputRef.current) {
        kbFileInputRef.current.value = "";
      }
    }
  };

  const handleDeleteKbDoc = async (docUid: string) => {
    if (!activeKb) return;
    try {
      await request(`/api/v1/knowledge-bases/${activeKb.kb_uid}/documents/${docUid}`, { method: "DELETE" });
      message.success("已删除文档");
      await Promise.all([loadKbDocuments(activeKb.kb_uid), loadAll()]);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除文档失败");
    }
  };

  const handleViewDocChunks = async (doc: KbDocumentItem) => {
    if (!activeKb) return;
    setInspectDoc(doc);
    setDocChunks([]);
    setLoadingChunks(true);
    try {
      const list = await request<KbChunkItem[]>(`/api/v1/knowledge-bases/${activeKb.kb_uid}/documents/${doc.doc_uid}/chunks`);
      setDocChunks(list);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "读取分块失败");
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleReindexKb = async () => {
    if (!activeKb) return;
    setReindexingKb(true);
    try {
      const res = await request<{ kb_uid: string; reindexed_chunks: number; embedding_dim: number }>(
        `/api/v1/knowledge-bases/${activeKb.kb_uid}/reindex`,
        { method: "POST" },
      );
      message.success(`已完成向量重建：${res.reindexed_chunks} 个分块（维度 ${res.embedding_dim}）`);
      await loadKbDocuments(activeKb.kb_uid);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "重建向量索引失败");
    } finally {
      setReindexingKb(false);
    }
  };

  const handleTestRetrieve = async () => {
    if (!activeKb || !retrieveQuery.trim()) return;
    setRetrieving(true);
    try {
      const res = await request<KbRetrieveResult>(`/api/v1/knowledge-bases/${activeKb.kb_uid}/retrieve`, {
        method: "POST",
        body: JSON.stringify({ query: retrieveQuery.trim(), top_k: 5 }),
      });
      setRetrieveResult(res);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "召回测试失败");
    } finally {
      setRetrieving(false);
    }
  };

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">工具与资源</h1>
            <p className="yp-page-subtitle">集中管理平台自定义 HTTP Tools、MCP Server 连接器、Skills 技能与知识库。</p>
          </div>
          <Space wrap>
            <Button icon={<Plus size={14} />} onClick={openCreateToolModal}>
              新增 HTTP 工具
            </Button>
            <Button icon={<Plus size={14} />} onClick={openCreateSkillModal}>
              新增技能
            </Button>
            <Button icon={<Plus size={14} />} onClick={openCreateKbModal}>
              新增知识库
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={openCreateMcpModal}>
              注册 MCP Server
            </Button>
          </Space>
        </div>

        <div className="yp-panel">
          <Tabs
            items={[
              {
                key: "mcp",
                label: `MCP Servers (${mcps.length})`,
                children: (
                  <Table<McpRow>
                    rowKey="mcp_uid"
                    loading={loading}
                    dataSource={mcps}
                    pagination={false}
                    columns={[
                      {
                        title: "名称",
                        dataIndex: "name",
                        render: (_v, r) => (
                          <div>
                            <Space size={6} wrap>
                              <span style={{ fontWeight: 500 }}>{r.name}</span>
                              {r.allow_auto_match ? (
                                <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                                  自动匹配
                                </Tag>
                              ) : (
                                <Tag style={{ marginInlineEnd: 0 }}>仅手动</Tag>
                              )}
                            </Space>
                            <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                              {r.code} · {r.transport_type}
                            </div>
                          </div>
                        ),
                      },
                      {
                        title: "端点 / 命令",
                        key: "target",
                        render: (_v, r) => (
                          <span className="yp-mono" style={{ fontSize: 12 }}>
                            {r.transport_type === "stdio"
                              ? `${String(r.command_json?.command || "-")} ${Array.isArray(r.command_json?.args) ? (r.command_json?.args as string[]).join(" ") : ""}`.trim()
                              : r.endpoint_url || "-"}
                          </span>
                        ),
                      },
                      {
                        title: "已同步工具",
                        key: "cached_tools",
                        width: 120,
                        render: (_v, r) => {
                          const cnt = r.cached_tools_json?.length || 0;
                          return cnt > 0 ? (
                            <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => setInspectMcpTools(r)}>
                              {cnt} 个工具
                            </Button>
                          ) : (
                            <span style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>未同步</span>
                          );
                        },
                      },
                      { title: "健康状态", dataIndex: "health_state", width: 110, render: (v: string) => <StatusBadge value={v} /> },
                      {
                        title: "操作",
                        key: "actions",
                        render: (_v, r) => (
                          <Space size={6} wrap>
                            <Button
                              size="small"
                              icon={<RefreshCw size={13} />}
                              loading={syncingMcpUid === r.mcp_uid}
                              onClick={() => handleSyncMcp(r.mcp_uid)}
                            >
                              探测同步
                            </Button>
                            <Button size="small" icon={<Pencil size={13} />} onClick={() => openEditMcpModal(r)}>
                              编辑
                            </Button>
                            <Popconfirm title={`确定删除 MCP「${r.name}」吗？`} onConfirm={() => handleDeleteMcp(r.mcp_uid)}>
                              <Button size="small" danger icon={<Trash2 size={13} />}>
                                删除
                              </Button>
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]}
                  />
                ),
              },
              {
                key: "tools",
                label: `Tools (${tools.length})`,
                children: (
                  <Table<ToolRow>
                    rowKey="tool_uid"
                    loading={loading}
                    dataSource={tools}
                    pagination={false}
                    columns={[
                      {
                        title: "名称",
                        dataIndex: "name",
                        render: (_v, r) => (
                          <div>
                            <Space size={6}>
                              <span style={{ fontWeight: 500 }}>{r.name}</span>
                              {r.is_builtin ? <Tag>内置</Tag> : <Tag color="blue">HTTP</Tag>}
                            </Space>
                            <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                              {r.code}
                            </div>
                          </div>
                        ),
                      },
                      { title: "用途说明", dataIndex: "description" },
                      { title: "风险等级", dataIndex: "risk_level", width: 110, render: (v: string) => <Tag>{v}</Tag> },
                      {
                        title: "状态",
                        dataIndex: "is_enabled",
                        width: 90,
                        render: (v: boolean) => <StatusBadge value={v ? "active" : "disabled"} />,
                      },
                      {
                        title: "操作",
                        key: "actions",
                        width: 160,
                        render: (_v, r) =>
                          r.is_builtin ? (
                            <span style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>系统内置</span>
                          ) : (
                            <Space size={6}>
                              <Button size="small" icon={<Pencil size={13} />} onClick={() => openEditToolModal(r)}>
                                编辑
                              </Button>
                              <Popconfirm title={`确定删除工具「${r.name}」吗？`} onConfirm={() => handleDeleteTool(r.tool_uid)}>
                                <Button size="small" danger icon={<Trash2 size={13} />}>
                                  删除
                                </Button>
                              </Popconfirm>
                            </Space>
                          ),
                      },
                    ]}
                  />
                ),
              },
              {
                key: "skills",
                label: `Skills (${skills.length})`,
                children: (
                  <Table<SkillRow>
                    rowKey="skill_uid"
                    loading={loading}
                    dataSource={skills}
                    pagination={false}
                    columns={[
                      { title: "名称", dataIndex: "name" },
                      { title: "编码", dataIndex: "code", render: (v: string) => <span className="yp-mono">{v}</span> },
                      { title: "说明", dataIndex: "description" },
                      { title: "状态", dataIndex: "is_enabled", width: 90, render: (v: boolean) => <StatusBadge value={v ? "active" : "disabled"} /> },
                      {
                        title: "操作",
                        key: "actions",
                        width: 160,
                        render: (_v, r) => (
                          <Space size={6}>
                            <Button size="small" icon={<Pencil size={13} />} onClick={() => openEditSkillModal(r)}>
                              编辑
                            </Button>
                            <Popconfirm title={`确定删除技能「${r.name}」吗？`} onConfirm={() => handleDeleteSkill(r.skill_uid)}>
                              <Button size="small" danger icon={<Trash2 size={13} />}>
                                删除
                              </Button>
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]}
                  />
                ),
              },
              {
                key: "kbs",
                label: `知识库 (${kbs.length})`,
                children: (
                  <Table<KbRow>
                    rowKey="kb_uid"
                    loading={loading}
                    dataSource={kbs}
                    pagination={false}
                    columns={[
                      {
                        title: "名称",
                        dataIndex: "name",
                        render: (_v, r) => (
                          <div>
                            <Space size={6} wrap>
                              <span style={{ fontWeight: 500 }}>{r.name}</span>
                              {r.allow_auto_match ? (
                                <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                                  自动匹配
                                </Tag>
                              ) : (
                                <Tag style={{ marginInlineEnd: 0 }}>仅手动</Tag>
                              )}
                            </Space>
                            <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                              {r.code}
                            </div>
                          </div>
                        ),
                      },
                      {
                        title: "Embedding 模型",
                        dataIndex: "embedding_model_uid",
                        render: (uid: string | null) => {
                          if (!uid) {
                            return <Tag>仅关键词 BM25</Tag>;
                          }
                          const mdl = modelMap.get(uid);
                          return (
                            <Tag color="purple">
                              {mdl ? mdl.display_name : uid}
                            </Tag>
                          );
                        },
                      },
                      { title: "检索模式", dataIndex: "default_retrieval_mode", width: 100, render: (v: string) => <Tag>{v}</Tag> },
                      { title: "文档数", dataIndex: "document_count", width: 90, render: (v: number) => <span className="yp-mono">{v}</span> },
                      { title: "状态", dataIndex: "state", width: 100, render: (v: string) => <StatusBadge value={v} /> },
                      {
                        title: "操作",
                        key: "actions",
                        width: 240,
                        render: (_v, r) => (
                          <Space size={6} wrap>
                            <Button size="small" icon={<BookOpen size={13} />} onClick={() => openKbDrawer(r)}>
                              文档与召回
                            </Button>
                            <Button size="small" icon={<Pencil size={13} />} onClick={() => openEditKbModal(r)}>
                              编辑
                            </Button>
                            <Popconfirm title={`确定删除知识库「${r.name}」吗？`} onConfirm={() => handleDeleteKb(r.kb_uid)}>
                              <Button size="small" danger icon={<Trash2 size={13} />}>
                                删除
                              </Button>
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </div>

        <Modal
          title={editingMcp ? "编辑 MCP Server" : "注册 MCP Server"}
          open={mcpOpen}
          confirmLoading={savingMcp}
          onOk={handleSaveMcp}
          onCancel={() => {
            setMcpOpen(false);
            setEditingMcp(null);
          }}
        >
          <Form form={mcpForm} layout="vertical" initialValues={{ transport_type: "streamable_http", auth_type: "none", timeout_seconds: 30, allow_auto_match: true, is_enabled: true }}>
            <Form.Item label="名称" name="name" rules={[{ required: true, message: "请输入名称" }]}>
              <Input placeholder="例如：GitHub MCP" />
            </Form.Item>
            <Form.Item label="唯一编码" name="code" rules={[{ required: !editingMcp, message: "请输入唯一编码" }]}>
              <Input placeholder="例如：github_mcp" disabled={Boolean(editingMcp)} />
            </Form.Item>
            <Form.Item
              label="用途说明（可选，有助于对话自动匹配）"
              name="description"
              extra="建议保存后点击「探测同步」，同步工具描述可显著提升自动匹配准确度。"
            >
              <Input placeholder="例如：查询开源框架与库的最新官方文档和代码示例" maxLength={512} />
            </Form.Item>
            <Form.Item label="传输协议" name="transport_type">
              <Select
                options={[
                  { value: "streamable_http", label: "Streamable HTTP（推荐）" },
                  { value: "sse", label: "SSE" },
                  { value: "stdio", label: "stdio（本机进程）" },
                ]}
              />
            </Form.Item>
            {watchedTransport === "stdio" ? (
              <>
                <Form.Item label="启动命令" name="stdio_command" rules={[{ required: true, message: "请输入可执行程序路径或命令" }]}>
                  <Input placeholder="例如：uvx 或 npx" />
                </Form.Item>
                <Form.Item label="启动参数（空格分隔）" name="stdio_args">
                  <Input placeholder="例如：mcp-server-fetch" />
                </Form.Item>
              </>
            ) : (
              <Form.Item label="端点 URL" name="endpoint_url" rules={[{ required: true, message: "请输入端点 URL" }]}>
                <Input placeholder="https://mcp.example.com/mcp" />
              </Form.Item>
            )}
            <Form.Item label="鉴权方式" name="auth_type">
              <Select
                options={[
                  { value: "none", label: "无鉴权" },
                  { value: "bearer_token", label: "Bearer Token" },
                  { value: "api_key_header", label: "API Key Header" },
                  { value: "custom_headers", label: "自定义 Headers（JSON）" },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="凭据（可选，加密保存）"
              name="auth_config_raw"
              extra={editingMcp?.has_auth_config ? `当前已配置：${editingMcp.auth_config_masked || "已加密"}；留空保留原凭据。` : undefined}
            >
              <Input.Password placeholder={editingMcp?.has_auth_config ? "留空保持原凭据不变" : "Token / API Key / JSON Headers"} />
            </Form.Item>
            <Space size={16} wrap>
              <Form.Item label="超时秒数" name="timeout_seconds">
                <InputNumber min={5} max={300} style={{ width: 120 }} />
              </Form.Item>
              <Form.Item
                label="允许对话自动匹配"
                name="allow_auto_match"
                valuePropName="checked"
                tooltip="开启后对话将按用户消息自动召回该 MCP；高危或私密 MCP 建议关闭，仅手动勾选时使用"
              >
                <Switch />
              </Form.Item>
              <Form.Item label="启用" name="is_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
          </Form>
        </Modal>

        <Modal
          title={editingTool ? "编辑自定义 HTTP 工具" : "新增自定义 HTTP 工具"}
          open={toolOpen}
          confirmLoading={savingTool}
          onOk={handleSaveTool}
          onCancel={() => {
            setToolOpen(false);
            setEditingTool(null);
          }}
          width={620}
        >
          <Form form={toolForm} layout="vertical">
            <Form.Item label="工具名称" name="name" rules={[{ required: true, message: "请输入工具名称" }]}>
              <Input placeholder="例如：查询内部工单" />
            </Form.Item>
            <Form.Item label="唯一编码（供模型调用的函数名）" name="code" rules={[{ required: !editingTool, message: "请输入唯一编码" }]}>
              <Input placeholder="例如：query_internal_ticket" disabled={Boolean(editingTool)} />
            </Form.Item>
            <Form.Item label="用途说明" name="description" rules={[{ required: true, message: "请描述工具用途供模型判断何时调用" }]}>
              <Input.TextArea rows={2} placeholder="例如：按关键词或工单号查询内部运维工单详情" />
            </Form.Item>
            <Space size={12} style={{ width: "100%" }} wrap>
              <Form.Item label="HTTP 方法" name="http_method" style={{ width: 120 }}>
                <Select options={["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => ({ value: m, label: m }))} />
              </Form.Item>
              <Form.Item label="风险等级" name="risk_level" style={{ width: 150 }}>
                <Select
                  options={[
                    { value: "read_only", label: "只读 (read_only)" },
                    { value: "side_effect", label: "副作用 (side_effect)" },
                    { value: "destructive", label: "高危 (destructive)" },
                  ]}
                />
              </Form.Item>
              <Form.Item label="超时秒数" name="timeout_seconds">
                <InputNumber min={1} max={300} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item label="启用" name="is_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
            <Form.Item label="请求 URL（支持 {param} 占位符）" name="http_url" rules={[{ required: true, message: "请输入 http/https URL" }]}>
              <Input placeholder="https://api.example.com/tickets?q={query}" />
            </Form.Item>
            <Form.Item label="参数 JSON Schema" name="input_schema_text">
              <Input.TextArea rows={5} className="yp-mono" style={{ fontSize: 12 }} />
            </Form.Item>
            <Form.Item label="静态请求头（JSON，可选）" name="headers_text">
              <Input.TextArea rows={2} className="yp-mono" style={{ fontSize: 12 }} />
            </Form.Item>
          </Form>
        </Modal>

        <Modal
          title={editingSkill ? "编辑技能" : "新增技能"}
          open={skillOpen}
          confirmLoading={savingSkill}
          onOk={handleSaveSkill}
          onCancel={() => {
            setSkillOpen(false);
            setEditingSkill(null);
          }}
          width={600}
        >
          <Form form={skillForm} layout="vertical">
            <Form.Item label="技能名称" name="name" rules={[{ required: true, message: "请输入技能名称" }]}>
              <Input placeholder="例如：SQL 慢查询审计规范" />
            </Form.Item>
            <Form.Item label="唯一编码" name="code" rules={[{ required: !editingSkill, message: "请输入技能编码" }]}>
              <Input placeholder="例如：sql_audit_skill" disabled={Boolean(editingSkill)} />
            </Form.Item>
            <Form.Item label="简介说明" name="description">
              <Input placeholder="简要说明该技能适用场景" />
            </Form.Item>
            <Form.Item label="技能指令正文（Markdown）" name="instructions_markdown" rules={[{ required: true, message: "请输入技能指令内容" }]}>
              <Input.TextArea rows={6} placeholder="例如：1. 先检查执行计划是否走索引；2. 给出可落地的复合索引建议..." />
            </Form.Item>
            <Space size={16}>
              <Form.Item label="版本" name="version">
                <Input style={{ width: 120 }} />
              </Form.Item>
              <Form.Item label="启用" name="is_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
          </Form>
        </Modal>

        <Modal
          title={inspectMcpTools ? `${inspectMcpTools.name} · 已同步工具 (${inspectMcpTools.cached_tools_json?.length || 0})` : "已同步工具"}
          open={Boolean(inspectMcpTools)}
          footer={null}
          onCancel={() => setInspectMcpTools(null)}
          width={560}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 400, overflowY: "auto" }}>
            {(inspectMcpTools?.cached_tools_json || []).map((t) => (
              <div key={t.name} className="yp-inspector-tool-row">
                <Space size={6}>
                  <Wrench size={13} />
                  <span className="yp-mono" style={{ fontWeight: 500 }}>
                    {t.name}
                  </span>
                </Space>
                {t.description ? <div style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>{t.description}</div> : null}
              </div>
            ))}
          </div>
        </Modal>

        <Modal
          title={editingKb ? "编辑知识库" : "新增知识库"}
          open={kbOpen}
          confirmLoading={savingKb}
          onOk={handleSaveKb}
          onCancel={() => {
            setKbOpen(false);
            setEditingKb(null);
          }}
        >
          <Form form={kbForm} layout="vertical" initialValues={{ default_retrieval_mode: "hybrid", allow_auto_match: true, is_enabled: true }}>
            <Form.Item label="知识库名称" name="name" rules={[{ required: true, message: "请输入知识库名称" }]}>
              <Input placeholder="例如：产品架构与运维手册" />
            </Form.Item>
            <Form.Item label="唯一编码" name="code" rules={[{ required: !editingKb, message: "请输入唯一编码" }]}>
              <Input placeholder="例如：product_docs_kb" disabled={Boolean(editingKb)} />
            </Form.Item>
            <Form.Item label="说明" name="description">
              <Input.TextArea rows={2} placeholder="描述知识库覆盖范围，便于 Agent 判断何时检索" />
            </Form.Item>
            <Form.Item
              label="Embedding 向量模型（可选）"
              name="embedding_model_uid"
              extra={
                embeddingModels.length === 0
                  ? "当前尚未在「模型管理」中添加用途为 Embedding 的模型；留空时将自动使用中英双语关键词（BM25）召回。"
                  : "绑定后上传文档将自动生成向量并启用混合召回；留空时仅使用关键词（BM25）召回。"
              }
            >
              <Select
                allowClear
                placeholder="不选则回退纯关键词 BM25 召回"
                options={embeddingModels.map((m) => ({
                  value: m.model_uid,
                  label: `${m.display_name} (${m.model_code})`,
                }))}
              />
            </Form.Item>
            <Space size={16} wrap>
              <Form.Item label="默认检索模式" name="default_retrieval_mode">
                <Select
                  style={{ width: 180 }}
                  options={[
                    { value: "hybrid", label: "混合召回（推荐）" },
                    { value: "semantic", label: "纯向量语义" },
                    { value: "keyword", label: "纯关键词 BM25" },
                  ]}
                />
              </Form.Item>
              <Form.Item
                label="允许对话自动匹配"
                name="allow_auto_match"
                valuePropName="checked"
                tooltip="开启后对话将按用户消息自动召回该知识库进入候选集；私密或专项知识库建议关闭，仅手动勾选或 Agent 绑定时使用"
              >
                <Switch />
              </Form.Item>
              <Form.Item label="启用" name="is_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
          </Form>
        </Modal>

        <Drawer
          title={activeKb ? `知识库文档与召回 · ${activeKb.name}` : "知识库文档与召回"}
          open={Boolean(activeKb)}
          onClose={() => setActiveKb(null)}
          width={780}
        >
          {activeKb ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <input
                ref={kbFileInputRef}
                type="file"
                multiple
                accept=".txt,.md,.markdown,.pdf,.docx,.csv,.json,.yaml,.yml,.py,.ts,.tsx,.js,.sql,.log"
                style={{ display: "none" }}
                onChange={(e) => void handleUploadKbFiles(e.target.files)}
              />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <Space size={8} wrap>
                  <Button
                    type="primary"
                    icon={<FileUp size={14} />}
                    loading={uploadingDoc}
                    onClick={() => kbFileInputRef.current?.click()}
                  >
                    上传文档
                  </Button>
                  <Button
                    icon={<RefreshCw size={14} />}
                    loading={reindexingKb}
                    disabled={!activeKb.embedding_model_uid}
                    onClick={handleReindexKb}
                  >
                    重建向量索引
                  </Button>
                </Space>
                <Space size={6}>
                  <Tag color={activeKb.embedding_model_uid ? "purple" : "default"}>
                    {activeKb.embedding_model_uid
                      ? `Embedding: ${modelMap.get(activeKb.embedding_model_uid)?.display_name || activeKb.embedding_model_uid}`
                      : "纯关键词 BM25"}
                  </Tag>
                  <Tag>{activeKb.default_retrieval_mode}</Tag>
                </Space>
              </div>

              <Table<KbDocumentItem>
                rowKey="doc_uid"
                size="small"
                loading={loadingKbDocs}
                dataSource={kbDocs}
                pagination={false}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无文档，点击上方「上传文档」入库" /> }}
                columns={[
                  {
                    title: "文件名",
                    dataIndex: "filename",
                    render: (v: string, r) => (
                      <div>
                        <div style={{ fontWeight: 500 }}>{v}</div>
                        {r.error_message ? (
                          <div style={{ fontSize: 11, color: "var(--yp-color-warning, #d97706)" }}>{r.error_message}</div>
                        ) : null}
                      </div>
                    ),
                  },
                  { title: "分块", dataIndex: "chunk_count", width: 70, render: (v: number) => <span className="yp-mono">{v}</span> },
                  { title: "字符数", dataIndex: "char_count", width: 85, render: (v: number) => <span className="yp-mono">{v}</span> },
                  {
                    title: "向量维",
                    dataIndex: "embedding_dim",
                    width: 80,
                    render: (v: number) => <span className="yp-mono">{v > 0 ? v : "-"}</span>,
                  },
                  { title: "状态", dataIndex: "state", width: 95, render: (v: string) => <StatusBadge value={v} /> },
                  {
                    title: "操作",
                    key: "actions",
                    width: 130,
                    render: (_v, r) => (
                      <Space size={4}>
                        <Button size="small" icon={<Eye size={12} />} onClick={() => void handleViewDocChunks(r)}>
                          分块
                        </Button>
                        <Popconfirm title={`确定删除文档「${r.filename}」吗？`} onConfirm={() => void handleDeleteKbDoc(r.doc_uid)}>
                          <Button size="small" danger icon={<Trash2 size={12} />} />
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]}
              />

              <div
                style={{
                  borderTop: "1px solid var(--yp-color-border)",
                  paddingTop: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 14 }}>在线召回测试</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input
                    value={retrieveQuery}
                    onChange={(e) => setRetrieveQuery(e.target.value)}
                    onPressEnter={() => void handleTestRetrieve()}
                    placeholder="输入测试问题，验证向量 + BM25 混合召回效果..."
                  />
                  <Button
                    type="primary"
                    icon={<Search size={14} />}
                    loading={retrieving}
                    onClick={() => void handleTestRetrieve()}
                  >
                    召回测试
                  </Button>
                </div>

                {retrieveResult ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <Space size={6} wrap>
                      <Tag color={retrieveResult.used_vector ? "purple" : "default"}>
                        {retrieveResult.used_vector ? "已启用向量语义 + BM25" : "纯关键词 BM25 召回"}
                      </Tag>
                      <span style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                        共命中 {retrieveResult.hits.length} 条分块
                      </span>
                    </Space>
                    {retrieveResult.warning ? <Alert type="warning" showIcon message={retrieveResult.warning} /> : null}
                    {retrieveResult.hits.length === 0 ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未命中相关片段" />
                    ) : (
                      retrieveResult.hits.map((h) => (
                        <div key={h.chunk_uid} className="yp-inspector-tool-row">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <Space size={6}>
                              <span style={{ fontWeight: 500, fontSize: 13 }}>{h.filename}</span>
                              <Tag className="yp-mono" style={{ marginInlineEnd: 0 }}>
                                #{h.chunk_index}
                              </Tag>
                            </Space>
                            <Space size={6} className="yp-mono" style={{ fontSize: 11, color: "var(--yp-color-text-muted)" }}>
                              <span>综合 {h.score.toFixed(3)}</span>
                              <span>· 语义 {h.semantic_score.toFixed(3)}</span>
                              <span>· 关键词 {h.keyword_score.toFixed(3)}</span>
                            </Space>
                          </div>
                          <div style={{ fontSize: 12.5, whiteSpace: "pre-wrap", color: "var(--yp-color-text-secondary)", marginTop: 4 }}>
                            {h.content_text}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </Drawer>

        <Modal
          title={inspectDoc ? `${inspectDoc.filename} · 分块预览 (${docChunks.length})` : "分块预览"}
          open={Boolean(inspectDoc)}
          footer={null}
          onCancel={() => setInspectDoc(null)}
          width={680}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 460, overflowY: "auto" }}>
            {loadingChunks ? (
              <div style={{ padding: 24, textAlign: "center", color: "var(--yp-color-text-muted)" }}>正在加载分块...</div>
            ) : (
              docChunks.map((ch) => (
                <div key={ch.chunk_uid} className="yp-inspector-tool-row">
                  <Space size={8} style={{ marginBottom: 4 }}>
                    <Tag className="yp-mono" style={{ marginInlineEnd: 0 }}>
                      #{ch.chunk_index}
                    </Tag>
                    <span className="yp-mono" style={{ fontSize: 11, color: "var(--yp-color-text-muted)" }}>
                      约 {ch.token_estimate} tokens · {ch.has_embedding ? `${ch.embedding_dim}维向量` : "无向量"}
                    </span>
                  </Space>
                  <div style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>{ch.content_text}</div>
                </div>
              ))
            )}
          </div>
        </Modal>
      </div>
    </div>
  );
}
