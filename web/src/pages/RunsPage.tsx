import { App as AntdApp, Button, Drawer, Input, Select, Space, Table, Tag } from "antd";
import { ExternalLink, Eye, FileText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiError, request, type ArtifactMeta, type PaginatedResult, type RunSummaryItem } from "../api";
import { ArtifactPreviewDrawer } from "../components/ArtifactPreviewDrawer";
import { StatusBadge } from "../components/StatusBadge";
import { useDebouncedValue } from "../hooks/useDebouncedValue";

interface RunTreeData {
  root_run_uid: string;
  session_uid: string;
  runs: RunSummaryItem[];
  plan_tasks: Array<{ task_uid: string; run_uid: string; title: string; state: string; progress_percent: number }>;
  tool_invocations: Array<{
    invocation_uid: string;
    run_uid: string;
    tool_name: string;
    state: string;
    duration_ms: number | null;
  }>;
  artifacts: ArtifactMeta[];
}

export default function RunsPage() {
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();
  const [runs, setRuns] = useState<RunSummaryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [stateFilter, setStateFilter] = useState<string | undefined>(undefined);
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);

  useEffect(() => {
    const trimmed = debouncedSearch.trim();
    if (trimmed !== appliedQuery) {
      setAppliedQuery(trimmed);
      setPage(1);
    }
  }, [appliedQuery, debouncedSearch]);
  const [loading, setLoading] = useState(true);
  const [tree, setTree] = useState<RunTreeData | null>(null);
  const [previewArt, setPreviewArt] = useState<ArtifactMeta | null>(null);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("page_size", String(pageSize));
      if (stateFilter) {
        params.set("state", stateFilter);
      }
      if (appliedQuery) {
        params.set("q", appliedQuery);
      }
      const res = await request<PaginatedResult<RunSummaryItem>>(`/api/v1/runs?${params.toString()}`);
      setRuns(res.items);
      setTotal(res.total);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载运行记录失败");
    } finally {
      setLoading(false);
    }
  }, [appliedQuery, message, page, pageSize, stateFilter]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  const openTree = async (runUid: string) => {
    try {
      const data = await request<RunTreeData>(`/api/v1/runs/${runUid}/tree`);
      setTree(data);
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : "加载运行树失败");
    }
  };

  return (
    <div className="yp-page-scroll">
      <div className="yp-page-container">
        <div className="yp-page-header">
          <div>
            <h1 className="yp-page-title">运行记录（Execution Trace）</h1>
            <p className="yp-page-subtitle">查看历史主/子 Agent 运行树、任务拆解进度、工具调用与失败归因。</p>
          </div>
          <Space size={8} wrap>
            <Input.Search
              allowClear
              placeholder="搜索 Run ID / Agent / 摘要"
              style={{ width: 240 }}
              value={searchText}
              onChange={(e) => {
                const v = e.target.value;
                setSearchText(v);
                if (!v.trim() && appliedQuery) {
                  setAppliedQuery("");
                  setPage(1);
                }
              }}
              onSearch={(v) => {
                setAppliedQuery(v.trim());
                setPage(1);
              }}
            />
            <Select
              allowClear
              style={{ width: 150 }}
              placeholder="按状态筛选"
              value={stateFilter}
              onChange={(val) => {
                setStateFilter(val);
                setPage(1);
              }}
              options={[
                { value: "running", label: "运行中" },
                { value: "waiting_resume", label: "等待审批" },
                { value: "completed", label: "已完成" },
                { value: "failed", label: "失败" },
                { value: "cancelled", label: "已取消" },
              ]}
            />
          </Space>
        </div>

        <div className="yp-panel">
          <Table<RunSummaryItem>
            rowKey="run_uid"
            loading={loading}
            dataSource={runs}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50, 100],
              showTotal: (t) => `共 ${t} 条`,
              onChange: (nextPage, nextSize) => {
                setPage(nextSize !== pageSize ? 1 : nextPage);
                setPageSize(nextSize);
              },
            }}
            columns={[
              {
                title: "Run ID",
                dataIndex: "run_uid",
                render: (v: string) => <span className="yp-mono">{v}</span>,
              },
              { title: "主 Agent", dataIndex: "agent_name" },
              { title: "触发方式", dataIndex: "trigger_type", render: (v: string) => <Tag>{v}</Tag> },
              { title: "状态", dataIndex: "state", render: (v: string) => <StatusBadge value={v} /> },
              { title: "创建时间", dataIndex: "create_time", render: (v: string | null) => <span className="yp-mono">{v || "-"}</span> },
              {
                title: "操作",
                key: "actions",
                render: (_v, row) => (
                  <Space size={4}>
                    <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => openTree(row.run_uid)}>
                      查看树
                    </Button>
                    <Button
                      type="link"
                      size="small"
                      icon={<ExternalLink size={13} />}
                      onClick={() => navigate(`/chat?session=${row.session_uid}`)}
                    >
                      回到会话
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </div>

        <Drawer
          title={tree ? `运行树 · ${tree.root_run_uid}` : "运行树"}
          open={Boolean(tree)}
          onClose={() => setTree(null)}
          width={640}
        >
          {tree ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <div style={{ fontWeight: 500, marginBottom: 8 }}>主 / 子 Agent 节点（{tree.runs.length}）</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {tree.runs.map((r) => (
                    <div key={r.run_uid} className="yp-process-box" style={{ marginLeft: r.depth * 16 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <Space size={6}>
                          <span style={{ fontWeight: 500 }}>{r.agent_name}</span>
                          <Tag>深度 {r.depth}</Tag>
                        </Space>
                        <StatusBadge value={r.state} />
                      </div>
                      <div className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)", marginTop: 4 }}>
                        {r.run_uid}
                      </div>
                      {r.error_message ? (
                        <div style={{ marginTop: 6, color: "var(--yp-color-error-text)", fontSize: 12 }}>
                          错误：{r.error_message}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontWeight: 500, marginBottom: 8 }}>任务拆解清单（{tree.plan_tasks.length}）</div>
                {tree.plan_tasks.map((t) => (
                  <div key={t.task_uid} className="yp-plan-row" style={{ padding: "4px 0" }}>
                    <span>
                      <span className="yp-mono" style={{ fontSize: 11, marginRight: 6, color: "var(--yp-color-text-muted)" }}>
                        [{t.run_uid.slice(-6)}]
                      </span>
                      {t.title}
                    </span>
                    <StatusBadge value={t.state} />
                  </div>
                ))}
              </div>

              <div>
                <div style={{ fontWeight: 500, marginBottom: 8 }}>工具调用审计（{tree.tool_invocations.length}）</div>
                {tree.tool_invocations.map((inv) => (
                  <div key={inv.invocation_uid} className="yp-plan-row" style={{ padding: "4px 0" }}>
                    <span className="yp-mono">{inv.tool_name}</span>
                    <Space size={6}>
                      <span className="yp-mono" style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>
                        {inv.duration_ms ?? 0} ms
                      </span>
                      <StatusBadge value={inv.state} />
                    </Space>
                  </div>
                ))}
              </div>

              {tree.artifacts.length > 0 ? (
                <div>
                  <div style={{ fontWeight: 500, marginBottom: 8 }}>关联产物（{tree.artifacts.length}）</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {tree.artifacts.map((art) => (
                      <div
                        key={art.artifact_uid}
                        className="yp-plan-row"
                        style={{
                          padding: "8px 10px",
                          border: "1px solid var(--yp-color-border)",
                          borderRadius: "var(--yp-radius-md)",
                          background: "var(--yp-color-surface-muted)",
                        }}
                      >
                        <Space size={8} style={{ minWidth: 0 }}>
                          <FileText size={14} style={{ flexShrink: 0, color: "var(--yp-color-text-muted)" }} />
                          <span className="yp-mono" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {art.name}
                          </span>
                          <Tag style={{ marginInlineEnd: 0, fontSize: 10 }}>{art.kind}</Tag>
                        </Space>
                        <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => setPreviewArt(art)}>
                          预览
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </Drawer>

        <ArtifactPreviewDrawer artifact={previewArt} onClose={() => setPreviewArt(null)} />
      </div>
    </div>
  );
}
