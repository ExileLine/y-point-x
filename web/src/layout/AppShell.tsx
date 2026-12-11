import { App as AntdApp, Button, Tooltip } from "antd";
import {
  Activity,
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  Cpu,
  KeyRound,
  LogOut,
  MessageSquare,
  Moon,
  Sparkles,
  Sun,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";

import { request, setAuthToken, type UserProfile } from "../api";
import { BrandLogo } from "../components/BrandLogo";
import { useTheme } from "../ThemeProvider";

const NAV_ITEMS = [
  { to: "/chat", label: "对话", icon: MessageSquare },
  { to: "/agents", label: "Agent 管理", icon: Bot },
  { to: "/models", label: "模型管理", icon: Cpu },
  { to: "/tools", label: "工具与 MCP", icon: Wrench },
  { to: "/skills", label: "技能 Skills", icon: Sparkles },
  { to: "/knowledge-bases", label: "知识库", icon: BookOpen },
  { to: "/runs", label: "运行记录", icon: Activity },
  { to: "/api-keys", label: "API Keys", icon: KeyRound },
];

const SIDEBAR_STORAGE_KEY = "yp.sidebar.collapsed";

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppShell() {
  const navigate = useNavigate();
  const { resolvedTheme, setPreference } = useTheme();
  const { message } = AntdApp.useApp();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(() => readSidebarCollapsed());

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // 忽略受限存储环境异常
      }
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    request<UserProfile>("/api/v1/auth/me")
      .then((profile) => {
        if (active) {
          setUser(profile);
        }
      })
      .catch(() => {
        // 401 已由 request() 统一跳转登录页
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await request("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // 忽略退出异常，强制清理本地令牌
    }
    setAuthToken(null);
    message.success("已退出登录");
    navigate("/login", { replace: true });
  };

  const toggleTheme = () => {
    setPreference(resolvedTheme === "dark" ? "light" : "dark");
  };

  return (
    <div className="yp-app-shell">
      <aside className={`yp-sidebar${collapsed ? " collapsed" : ""}`} aria-label="主导航">
        <Tooltip placement="right" title={collapsed ? "展开导航栏" : "收起导航栏"}>
          <button
            type="button"
            className="yp-sidebar-edge-toggle"
            aria-label={collapsed ? "展开导航栏" : "收起导航栏"}
            onClick={toggleCollapsed}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </Tooltip>
        <div className="yp-sidebar-header">
          <BrandLogo size={collapsed ? 24 : 26} showWordmark={!collapsed} />
        </div>
        <nav className="yp-sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const link = (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `yp-nav-item${isActive ? " active" : ""}`}
              >
                <Icon size={16} />
                {!collapsed ? <span>{item.label}</span> : null}
              </NavLink>
            );
            return collapsed ? (
              <Tooltip key={item.to} placement="right" title={item.label}>
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </nav>
        <div className="yp-sidebar-footer">
          {!collapsed ? (
            <div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{user?.nickname || user?.username || "管理员"}</div>
              <div style={{ fontSize: 12, color: "var(--yp-color-text-muted)" }}>{user?.username || "admin"}</div>
            </div>
          ) : null}
          <div style={{ display: "flex", flexDirection: collapsed ? "column" : "row", alignItems: "center", gap: 4 }}>
            <Tooltip placement={collapsed ? "right" : "top"} title={resolvedTheme === "dark" ? "切换浅色主题" : "切换深色主题"}>
              <Button
                type="text"
                size="small"
                aria-label="切换主题"
                icon={resolvedTheme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                onClick={toggleTheme}
              />
            </Tooltip>
            <Tooltip placement={collapsed ? "right" : "top"} title="退出登录">
              <Button
                type="text"
                size="small"
                aria-label="退出登录"
                icon={<LogOut size={15} />}
                onClick={handleLogout}
              />
            </Tooltip>
          </div>
        </div>
      </aside>
      <main className="yp-main-area">
        <Outlet />
      </main>
    </div>
  );
}
