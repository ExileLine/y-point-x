import { App as AntdApp, Button, Form, Input, Modal, Select, Table, Tabs, Tag } from "antd";
import { Plus, Wifi } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ApiError, request } from "../api";
import { StatusBadge } from "../components/StatusBadge";

interface ToolRow {
  tool_uid: string;
  code: string;
  name: string;
  description: string;
  risk_level: string;
  callability: string;
  default_requires_approval: boolean;
  is_enabled: boolean;
}

interface McpRow {
  mcp_uid: string;
  code: string;
  name: string;
  transport_type: string;
  endpoint_url: string | null;
  health_state: string;
  is_enabled: boolean;
}

interface SkillRow {
  skill_uid: string;
  code: string;
  name: string;
  description: string;
  version: string;
  state: string;
}

interface KbRow {
  kb_uid: string;
  code: string;
  name: string;
  description: string;
  state: string;
  default_retrieval_mode: string;
  document_count: number;
}

export default function ToolsResourcesPage() {
  const { message } = AntdApp.useApp();
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [mcps, setMcps] = useState<McpRow[]>([]);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [kbs, setKbs] = useState<KbRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpForm] = Form.useForm();

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [t, m, s, k] = await Promise.all([
        request<ToolRow[]>("/api/v1/tools"),
        request<McpRow[]>("/api/v1/mcp-servers"),
        request<SkillRow[]>("/api/v1/skills"),
        request<KbRow[]>("/api/v1/knowledge-bases"),
      ]);
      setTools(t);
      setMcps(m);
      setSkills(s);
      setKbs(k);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载资源失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateMcp = async () => {
    const values = await mcpForm.validateFields();
    try {
      await request("/api/v1/mcp-servers", { method: "POST", body: JSON.stringify(values) });
      message.success("已注册 MCP Server");
      setMcpOpen(false);
      mcpForm.resetFields();
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "注册失败");
    }
  };

  const handleTestMcp = async (mcpUid: string) => {
    try {
      const res = await request<{ ok: boolean; message: string }>(`/api/v1/mcp-servers/${mcpUid}/test`, {
        method: "POST",
      });
      if (res.ok) {
        message.success(res.message);
      } else {
        message.warning(res.message);
      }
      await loadAll();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "探测失败");
    }
  };

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">工具与资源</h1>
            <p className="yp-page-subtitle">集中管理平台 Tools、MCP-Server、Skills 与知识库注册目录。</p>
          </div>
          <Button type="primary" icon={<Plus size={14} />} onClick={() => setMcpOpen(true)}>
            注册 MCP Server
          </Button>
        </div>

        <div className="yp-panel">
          <Tabs
            items={[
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
                            <div style={{ fontWeight: 500 }}>{r.name}</div>
                            <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                              {r.code}
                            </div>
                          </div>
                        ),
                      },
                      { title: "用途说明", dataIndex: "description" },
                      { title: "风险等级", dataIndex: "risk_level", render: (v: string) => <Tag>{v}</Tag> },
                      {
                        title: "可调用性",
                        dataIndex: "callability",
                        render: (v: string) => <StatusBadge value={v} />,
                      },
                    ]}
                  />
                ),
              },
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
                            <div style={{ fontWeight: 500 }}>{r.name}</div>
                            <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                              {r.code} · {r.transport_type}
                            </div>
                          </div>
                        ),
                      },
                      { title: "端点 URL", dataIndex: "endpoint_url", render: (v: string | null) => <span className="yp-mono">{v || "-"}</span> },
                      { title: "健康状态", dataIndex: "health_state", render: (v: string) => <StatusBadge value={v} /> },
                      {
                        title: "操作",
                        key: "actions",
                        render: (_v, r) => (
                          <Button size="small" icon={<Wifi size={13} />} onClick={() => handleTestMcp(r.mcp_uid)}>
                            探测连通性
                          </Button>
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
                      { title: "状态", dataIndex: "state", render: (v: string) => <StatusBadge value={v} /> },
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
                      { title: "名称", dataIndex: "name" },
                      { title: "编码", dataIndex: "code", render: (v: string) => <span className="yp-mono">{v}</span> },
                      { title: "检索模式", dataIndex: "default_retrieval_mode", render: (v: string) => <Tag>{v}</Tag> },
                      { title: "文档数", dataIndex: "document_count", render: (v: number) => <span className="yp-mono">{v}</span> },
                      { title: "状态", dataIndex: "state", render: (v: string) => <StatusBadge value={v} /> },
                    ]}
                  />
                ),
              },
            ]}
          />
        </div>

        <Modal title="注册 MCP Server" open={mcpOpen} onOk={handleCreateMcp} onCancel={() => setMcpOpen(false)}>
          <Form form={mcpForm} layout="vertical" initialValues={{ transport_type: "streamable_http", auth_type: "none" }}>
            <Form.Item label="名称" name="name" rules={[{ required: true }]}>
              <Input placeholder="例如：GitHub MCP" />
            </Form.Item>
            <Form.Item label="唯一编码" name="code" rules={[{ required: true }]}>
              <Input placeholder="例如：github_mcp" />
            </Form.Item>
            <Form.Item label="传输协议" name="transport_type">
              <Select
                options={[
                  { value: "streamable_http", label: "Streamable HTTP（推荐）" },
                  { value: "sse", label: "SSE" },
                ]}
              />
            </Form.Item>
            <Form.Item label="端点 URL" name="endpoint_url" rules={[{ required: true }]}>
              <Input placeholder="https://mcp.example.com/sse" />
            </Form.Item>
            <Form.Item label="鉴权方式" name="auth_type">
              <Select
                options={[
                  { value: "none", label: "无鉴权" },
                  { value: "bearer_token", label: "Bearer Token" },
                  { value: "api_key_header", label: "API Key Header" },
                ]}
              />
            </Form.Item>
            <Form.Item label="凭据（可选，加密保存）" name="auth_config_raw">
              <Input.Password />
            </Form.Item>
          </Form>
        </Modal>
      </div>
    </div>
  );
}
