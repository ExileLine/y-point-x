import { App as AntdApp, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag } from "antd";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ApiError, request } from "../api";
import { StatusBadge } from "../components/StatusBadge";

interface SkillRow {
  skill_uid: string;
  code: string;
  name: string;
  description: string;
  version: string;
  state: string;
  allow_auto_match: boolean;
  is_enabled: boolean;
  instructions_markdown: string | null;
  tags_json: string[];
}

export default function SkillsPage() {
  const { message } = AntdApp.useApp();
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const [skillOpen, setSkillOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRow | null>(null);
  const [savingSkill, setSavingSkill] = useState(false);
  const [skillForm] = Form.useForm();

  const loadSkills = useCallback(async () => {
    setLoading(true);
    try {
      const list = await request<SkillRow[]>("/api/v1/skills");
      setSkills(list);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载技能列表失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return skills;
    }
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.description || "").toLowerCase().includes(q) ||
        (s.tags_json || []).some((t) => t.toLowerCase().includes(q)),
    );
  }, [skills, search]);

  const openCreateSkillModal = () => {
    setEditingSkill(null);
    skillForm.resetFields();
    skillForm.setFieldsValue({ version: "1.0.0", tags_json: [], allow_auto_match: true, is_enabled: true });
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
      tags_json: row.tags_json || [],
      allow_auto_match: row.allow_auto_match ?? true,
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
        tags_json: Array.isArray(values.tags_json) ? values.tags_json : [],
        allow_auto_match: Boolean(values.allow_auto_match),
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
      await loadSkills();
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
      await loadSkills();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "删除技能失败");
    }
  };

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">技能 Skills</h1>
            <p className="yp-page-subtitle">管理可复用的专业技能指南，支持对话按消息自动匹配按需加载或手动勾选常驻注入。</p>
          </div>
          <Button type="primary" icon={<Plus size={14} />} onClick={openCreateSkillModal}>
            新增技能
          </Button>
        </div>

        <div className="yp-panel">
          <div style={{ marginBottom: 16 }}>
            <Input.Search
              allowClear
              placeholder="搜索技能名称、编码、说明或领域标签"
              style={{ maxWidth: 340 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <Table<SkillRow>
            rowKey="skill_uid"
            loading={loading}
            dataSource={filteredSkills}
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
                    {r.tags_json?.length ? (
                      <Space size={4} wrap style={{ marginTop: 4 }}>
                        {r.tags_json.map((t) => (
                          <Tag key={t} style={{ marginInlineEnd: 0 }}>
                            {t}
                          </Tag>
                        ))}
                      </Space>
                    ) : null}
                  </div>
                ),
              },
              { title: "说明", dataIndex: "description" },
              {
                title: "版本",
                dataIndex: "version",
                width: 90,
                render: (v: string) => <span className="yp-mono">{v || "1.0.0"}</span>,
              },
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
        </div>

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
              <Input placeholder="简要说明该技能适用场景（有助于对话自动匹配）" />
            </Form.Item>
            <Form.Item label="领域标签（可选，提升自动匹配精准度）" name="tags_json">
              <Select mode="tags" tokenSeparators={[",", "，", " "]} placeholder="输入标签后回车，如：SQL、慢查询、代码审查" />
            </Form.Item>
            <Form.Item label="技能指令正文（Markdown）" name="instructions_markdown" rules={[{ required: true, message: "请输入技能指令内容" }]}>
              <Input.TextArea rows={6} placeholder="例如：1. 先检查执行计划是否走索引；2. 给出可落地的复合索引建议..." />
            </Form.Item>
            <Space size={16} wrap>
              <Form.Item label="版本" name="version">
                <Input style={{ width: 120 }} />
              </Form.Item>
              <Form.Item
                label="允许对话自动匹配"
                name="allow_auto_match"
                valuePropName="checked"
                tooltip="开启后对话将按用户消息自动召回该技能进入按需候选目录，由模型自主决定是否调用 load_skill；关闭后仅手动勾选或 Agent 绑定时生效"
              >
                <Switch />
              </Form.Item>
              <Form.Item label="启用" name="is_enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
          </Form>
        </Modal>
      </div>
    </div>
  );
}
