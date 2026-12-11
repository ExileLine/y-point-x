import {
  Alert,
  App as AntdApp,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
} from "antd";
import { BookOpen, Eye, FileUp, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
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

export default function KnowledgeBasesPage() {
  const { message } = AntdApp.useApp();
  const [kbs, setKbs] = useState<KbRow[]>([]);
  const [models, setModels] = useState<ModelConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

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
      const [kList, mList] = await Promise.all([
        request<KbRow[]>("/api/v1/knowledge-bases"),
        request<ModelConfigItem[]>("/api/v1/llm/models"),
      ]);
      setKbs(kList);
      setModels(mList);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载知识库列表失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredKbs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return kbs;
    }
    return kbs.filter(
      (k) =>
        k.name.toLowerCase().includes(q) ||
        k.code.toLowerCase().includes(q) ||
        (k.description || "").toLowerCase().includes(q),
    );
  }, [kbs, search]);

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
            <h1 className="yp-page-title">知识库</h1>
            <p className="yp-page-subtitle">上传文档并生成向量索引，支持语义 + BM25 混合召回、对话自动匹配与原文引用溯源。</p>
          </div>
          <Button type="primary" icon={<Plus size={14} />} onClick={openCreateKbModal}>
            新增知识库
          </Button>
        </div>

        <div className="yp-panel">
          <div style={{ marginBottom: 16 }}>
            <Input.Search
              allowClear
              placeholder="搜索知识库名称、编码或说明"
              style={{ maxWidth: 340 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <Table<KbRow>
            rowKey="kb_uid"
            loading={loading}
            dataSource={filteredKbs}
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
                  return <Tag color="purple">{mdl ? mdl.display_name : uid}</Tag>;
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
        </div>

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
