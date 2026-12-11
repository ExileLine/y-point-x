import {
  App as AntdApp,
  Button,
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
import { Pencil, Plus, RefreshCw, Trash2, Wrench } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ApiError, request, type PaginatedResult } from "../api";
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
  const [toolsTotal, setToolsTotal] = useState(0);
  const [toolsPage, setToolsPage] = useState(1);
  const [toolsPageSize, setToolsPageSize] = useState(20);
  const [mcps, setMcps] = useState<McpRow[]>([]);
  const [mcpsTotal, setMcpsTotal] = useState(0);
  const [mcpsPage, setMcpsPage] = useState(1);
  const [mcpsPageSize, setMcpsPageSize] = useState(20);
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tPage, mPage] = await Promise.all([
        request<PaginatedResult<ToolRow>>(`/api/v1/tools?page=${toolsPage}&page_size=${toolsPageSize}`),
        request<PaginatedResult<McpRow>>(`/api/v1/mcp-servers?page=${mcpsPage}&page_size=${mcpsPageSize}`),
      ]);
      setTools(tPage.items);
      setToolsTotal(tPage.total);
      setMcps(mPage.items);
      setMcpsTotal(mPage.total);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载工具与 MCP 配置失败");
    } finally {
      setLoading(false);
    }
  }, [mcpsPage, mcpsPageSize, message, toolsPage, toolsPageSize]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // --- 自定义 HTTP Tool ---
  const openCreateToolModal = () => {
    setEditingTool(null);
    toolForm.resetFields();
    toolForm.setFieldsValue({
      http_method: "GET",
      risk_level: "read_only",
      default_requires_approval: false,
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
      default_requires_approval: Boolean(row.default_requires_approval),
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
        default_requires_approval: Boolean(values.default_requires_approval),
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
      default_requires_approval: false,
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
      default_requires_approval: Boolean(row.default_requires_approval),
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
        default_requires_approval: Boolean(values.default_requires_approval),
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

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">工具与 MCP</h1>
            <p className="yp-page-subtitle">集中管理平台外部 MCP Server 连接器与自定义 HTTP Tools。</p>
          </div>
          <Space wrap>
            <Button icon={<Plus size={14} />} onClick={openCreateToolModal}>
              新增 HTTP 工具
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
                label: `MCP Servers (${mcpsTotal})`,
                children: (
                  <Table<McpRow>
                    rowKey="mcp_uid"
                    loading={loading}
                    dataSource={mcps}
                    pagination={
                      mcpsTotal > mcpsPageSize
                        ? {
                            current: mcpsPage,
                            pageSize: mcpsPageSize,
                            total: mcpsTotal,
                            showSizeChanger: true,
                            showTotal: (t) => `共 ${t} 个`,
                            onChange: (p, ps) => {
                              setMcpsPage(ps !== mcpsPageSize ? 1 : p);
                              setMcpsPageSize(ps);
                            },
                          }
                        : false
                    }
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
                              {r.default_requires_approval ? (
                                <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                                  需审批
                                </Tag>
                              ) : null}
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
                label: `Tools (${toolsTotal})`,
                children: (
                  <Table<ToolRow>
                    rowKey="tool_uid"
                    loading={loading}
                    dataSource={tools}
                    pagination={
                      toolsTotal > toolsPageSize
                        ? {
                            current: toolsPage,
                            pageSize: toolsPageSize,
                            total: toolsTotal,
                            showSizeChanger: true,
                            showTotal: (t) => `共 ${t} 个`,
                            onChange: (p, ps) => {
                              setToolsPage(ps !== toolsPageSize ? 1 : p);
                              setToolsPageSize(ps);
                            },
                          }
                        : false
                    }
                    columns={[
                      {
                        title: "名称",
                        dataIndex: "name",
                        render: (_v, r) => (
                          <div>
                            <Space size={6}>
                              <span style={{ fontWeight: 500 }}>{r.name}</span>
                              {r.is_builtin ? <Tag>内置</Tag> : <Tag color="blue">HTTP</Tag>}
                              {r.default_requires_approval || r.risk_level === "write_destructive" || r.risk_level === "external_side_effect" ? (
                                <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                                  需审批
                                </Tag>
                              ) : null}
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
              <Form.Item
                label="默认需人工审批"
                name="default_requires_approval"
                valuePropName="checked"
                tooltip="开启后调用该 MCP 下任意工具前都会暂停等待用户人工批准"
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
              <Form.Item label="风险等级" name="risk_level" style={{ width: 170 }}>
                <Select
                  options={[
                    { value: "read_only", label: "只读 (read_only)" },
                    { value: "write_safe", label: "安全写 (write_safe)" },
                    { value: "external_side_effect", label: "外部副作用 (external_side_effect)" },
                    { value: "write_destructive", label: "高危破坏 (write_destructive)" },
                  ]}
                />
              </Form.Item>
              <Form.Item label="超时秒数" name="timeout_seconds">
                <InputNumber min={1} max={300} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item
                label="默认需人工审批"
                name="default_requires_approval"
                valuePropName="checked"
                tooltip="开启后（或风险等级为副作用/高危且 Agent 审批策略为风险审批时），调用前会暂停等待用户确认"
              >
                <Switch />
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
      </div>
    </div>
  );
}
