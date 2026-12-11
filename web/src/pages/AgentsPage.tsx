import { App as AntdApp, Button, Empty, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Spin, Table, Tag } from "antd";
import { Bot, LayoutGrid, List, MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiError, isEmbeddingModel, request, type AgentItem, type ModelConfigItem, type SessionItem } from "../api";
import { StatusBadge } from "../components/StatusBadge";

export default function AgentsPage() {
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [models, setModels] = useState<ModelConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"card" | "table">("card");
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [agentList, modelList] = await Promise.all([
        request<AgentItem[]>("/api/v1/agents"),
        request<ModelConfigItem[]>("/api/v1/llm/models"),
      ]);
      setAgents(agentList);
      setModels(modelList);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载 Agent 列表失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const created = await request<AgentItem>("/api/v1/agents", {
        method: "POST",
        body: JSON.stringify(values),
      });
      message.success("已创建 Agent");
      setCreateOpen(false);
      form.resetFields();
      navigate(`/agents/${created.agent_uid}`);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "创建 Agent 失败");
    } finally {
      setSaving(false);
    }
  };

  const handleStartChat = async (agentUid: string) => {
    try {
      const sess = await request<SessionItem>("/api/v1/sessions", {
        method: "POST",
        body: JSON.stringify({ default_agent_uid: agentUid, title: "新对话" }),
      });
      navigate(`/chat?session=${sess.session_uid}`);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "创建对话失败");
    }
  };

  const handleDelete = async (agentUid: string) => {
    try {
      await request(`/api/v1/agents/${agentUid}`, { method: "DELETE" });
      message.success("已删除 Agent");
      await loadData();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除失败");
    }
  };

  const chatModels = useMemo(() => models.filter((m) => !isEmbeddingModel(m)), [models]);

  const modelNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of models) {
      map.set(m.model_uid, m.display_name || m.model_code);
    }
    return map;
  }, [models]);

  const filtered = agents.filter((a) => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return true;
    }
    return (
      a.name.toLowerCase().includes(q) ||
      a.code.toLowerCase().includes(q) ||
      (a.description || "").toLowerCase().includes(q) ||
      (a.tags_json || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">Agent 管理</h1>
            <p className="yp-page-subtitle">
              全局唯一的默认主 Agent 由系统初始化自动生成，对话时按用户消息动态匹配并调度下方已启用的业务 Agent，无需手动绑定。
            </p>
          </div>
          <Button type="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
            新建 Agent
          </Button>
        </div>

        <div className="yp-panel">
          <div style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <Input.Search
              allowClear
              placeholder="搜索 Agent 名称、编码、简介或标签"
              style={{ maxWidth: 340 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Segmented
              value={viewMode}
              onChange={(val) => setViewMode(val as "card" | "table")}
              options={[
                {
                  value: "card",
                  label: (
                    <Space size={4}>
                      <LayoutGrid size={13} />
                      <span>卡片</span>
                    </Space>
                  ),
                },
                {
                  value: "table",
                  label: (
                    <Space size={4}>
                      <List size={13} />
                      <span>表格</span>
                    </Space>
                  ),
                },
              ]}
            />
          </div>

          {viewMode === "card" ? (
            loading ? (
              <div style={{ padding: "48px 0", textAlign: "center" }}>
                <Spin />
              </div>
            ) : filtered.length === 0 ? (
              <Empty description="暂无匹配的 Agent" style={{ padding: "40px 0" }} />
            ) : (
              <div className="yp-agent-grid">
                {filtered.map((row) => (
                  <div key={row.agent_uid} className="yp-agent-card">
                    <div className="yp-agent-card-head">
                      <div className="yp-agent-card-title-wrap">
                        <span className="yp-agent-card-icon">
                          <Bot size={16} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <Space size={6} wrap>
                            <span className="yp-agent-card-name" title={row.name}>
                              {row.name}
                            </span>
                            {row.is_default ? <Tag color="blue" style={{ marginInlineEnd: 0 }}>默认主 Agent</Tag> : null}
                          </Space>
                        </div>
                      </div>
                      <StatusBadge value={row.is_enabled ? "active" : "disabled"} />
                    </div>

                    <div className="yp-agent-card-meta yp-mono">
                      <span>{row.code}</span>
                      <span>·</span>
                      <span>v{row.config_version}</span>
                      <span>·</span>
                      <span>{modelNameMap.get(row.model_uid) || row.model_uid}</span>
                    </div>

                    <div className="yp-agent-card-desc" title={row.description || "未填写简介"}>
                      {row.description || "未填写简介"}
                    </div>

                    {row.tags_json?.length ? (
                      <Space size={4} wrap>
                        {row.tags_json.map((tag) => (
                          <Tag key={tag} style={{ marginInlineEnd: 0 }}>
                            {tag}
                          </Tag>
                        ))}
                      </Space>
                    ) : null}

                    <div className="yp-agent-card-footer">
                      <Space size={4}>
                        <Button
                          size="small"
                          icon={<Pencil size={13} />}
                          onClick={() => navigate(`/agents/${row.agent_uid}`)}
                        >
                          配置
                        </Button>
                        <Button
                          type="primary"
                          ghost
                          size="small"
                          icon={<MessageSquare size={13} />}
                          onClick={() => handleStartChat(row.agent_uid)}
                        >
                          对话
                        </Button>
                      </Space>
                      {!row.is_default ? (
                        <Popconfirm
                          title={`确定删除 Agent「${row.name}」吗？`}
                          onConfirm={() => handleDelete(row.agent_uid)}
                        >
                          <Button type="text" danger size="small" icon={<Trash2 size={13} />}>
                            删除
                          </Button>
                        </Popconfirm>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <Table<AgentItem>
              rowKey="agent_uid"
              loading={loading}
              dataSource={filtered}
              pagination={filtered.length > 20 ? { pageSize: 20 } : false}
              columns={[
                {
                  title: "名称",
                  dataIndex: "name",
                  width: 240,
                  render: (_val, row) => (
                    <div>
                      <Space size={6}>
                        <span style={{ fontWeight: 500 }}>{row.name}</span>
                        {row.is_default ? <Tag color="blue">默认主 Agent</Tag> : null}
                      </Space>
                      <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                        {row.code} · v{row.config_version}
                      </div>
                    </div>
                  ),
                },
                {
                  title: "职责简介与匹配标签",
                  dataIndex: "description",
                  render: (_val, row) => (
                    <div>
                      <div style={{ fontSize: 13 }}>{row.description || "未填写简介"}</div>
                      {row.tags_json?.length ? (
                        <Space size={4} wrap style={{ marginTop: 4 }}>
                          {row.tags_json.map((tag) => (
                            <Tag key={tag}>{tag}</Tag>
                          ))}
                        </Space>
                      ) : null}
                    </div>
                  ),
                },
                {
                  title: "启停",
                  dataIndex: "is_enabled",
                  width: 90,
                  render: (val: boolean) => <StatusBadge value={val ? "active" : "disabled"} />,
                },
                {
                  title: "操作",
                  key: "actions",
                  width: 200,
                  render: (_val, row) => (
                    <Space size={4}>
                      <Button
                        type="link"
                        size="small"
                        icon={<Pencil size={13} />}
                        onClick={() => navigate(`/agents/${row.agent_uid}`)}
                      >
                        配置
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        icon={<MessageSquare size={13} />}
                        onClick={() => handleStartChat(row.agent_uid)}
                      >
                        对话
                      </Button>
                      {!row.is_default ? (
                        <Popconfirm
                          title={`确定删除 Agent「${row.name}」吗？`}
                          onConfirm={() => handleDelete(row.agent_uid)}
                        >
                          <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                            删除
                          </Button>
                        </Popconfirm>
                      ) : null}
                    </Space>
                  ),
                },
              ]}
            />
          )}
        </div>

        <Modal
          title="新建 Agent"
          open={createOpen}
          confirmLoading={saving}
          onOk={handleCreate}
          onCancel={() => setCreateOpen(false)}
        >
          <Form
            form={form}
            layout="vertical"
            initialValues={{
              model_uid: chatModels[0]?.model_uid || "mdl_demo_multi_agent",
              visibility: "workspace",
              tags_json: [],
              system_prompt: "你是一个专业、严谨的 AI 助手。",
            }}
          >
            <Form.Item label="名称" name="name" rules={[{ required: true, message: "请输入名称" }]}>
              <Input placeholder="例如：代码审查专家" />
            </Form.Item>
            <Form.Item label="唯一编码" name="code" rules={[{ required: true, message: "请输入编码" }]}>
              <Input placeholder="例如：code_reviewer" />
            </Form.Item>
            <Form.Item label="默认模型" name="model_uid" rules={[{ required: true, message: "请选择模型" }]}>
              <Select
                options={chatModels.map((m) => ({
                  value: m.model_uid,
                  label: `${m.display_name} (${m.model_code})`,
                }))}
              />
            </Form.Item>
            <Form.Item
              label="职责简介"
              name="description"
              extra="默认主 Agent 在对话中会依据名称、职责简介与能力标签自动匹配并调用该 Agent。"
            >
              <Input.TextArea rows={2} placeholder="清晰描述该 Agent 擅长处理的任务类型与场景" />
            </Form.Item>
            <Form.Item label="能力标签" name="tags_json">
              <Select mode="tags" tokenSeparators={[",", "，", " "]} placeholder="输入标签后回车，如：调研、架构、SQL" />
            </Form.Item>
            <Form.Item label="系统指令" name="system_prompt">
              <Input.TextArea rows={3} />
            </Form.Item>
          </Form>
        </Modal>
      </div>
    </div>
  );
}
