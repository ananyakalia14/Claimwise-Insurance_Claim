"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  CheckSquare,
  CreditCard,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "employee", "reviewer"] },
  { href: "/claims", label: "Claims", icon: ClipboardList, roles: ["admin", "employee", "reviewer"] },
  {
    href: "/hospital-bill-assessment",
    label: "Bill Assessment",
    icon: FileText,
    roles: ["admin", "employee"],
  },
  { href: "/policies", label: "Policies", icon: ShieldCheck, roles: ["admin", "employee"] },
  { href: "/merchant", label: "Payment Review", icon: CreditCard, roles: ["admin", "merchant"] },
  { href: "/reviews", label: "Reviews", icon: CheckSquare, roles: ["admin", "reviewer"] },
  { href: "/communications", label: "Communications", icon: MessageSquare, roles: ["admin", "employee"] },
  { href: "/reports", label: "Reports", icon: BarChart3, roles: ["admin", "employee", "reviewer"] },
  { href: "/users", label: "Users", icon: Users, roles: ["admin"] },
];

function isRouteActive(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  if (href === "/claims" && pathname.startsWith("/claims/")) return true;
  return false;
}

export interface PortalShellProps {
  title: string;
  children: React.ReactNode;
}

interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
}

export function PortalShell({ title, children }: PortalShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (res) => {
        if (res.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(pathname)}`);
          return;
        }
        const data = await res.json().catch(() => null);
        if (active && data?.status === "success" && data.user) {
          setCurrentUser(data.user);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [pathname, router]);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } finally {
      setSidebarOpen(false);
      router.replace("/login");
      router.refresh();
    }
  };

  return (
    <div className="cw-portal">
      <div
        className={`cw-sidebar-backdrop ${sidebarOpen ? "is-open" : ""}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`cw-sidebar ${sidebarOpen ? "is-open" : ""} ${
          isCollapsed ? "is-collapsed" : ""
        }`}
      >
        <div className="cw-sidebar-top">
          <div className="cw-sidebar-header">
            {!isCollapsed && (
              <Link
                href="/dashboard"
                className="cw-brand"
                onClick={() => setSidebarOpen(false)}
              >
                <img src="/logoclaimwise.png" alt="ClaimWise" />
                <div className="cw-brand-title">
                  <strong>ClaimWise</strong>
                  <span>Operations</span>
                </div>
              </Link>
            )}
            <button
              type="button"
              className="cw-collapse-btn"
              onClick={() => setIsCollapsed((prev) => !prev)}
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <Menu size={18} />
            </button>
          </div>

          {!isCollapsed && <div className="cw-nav-label">Operations</div>}
          <nav className="cw-nav" aria-label="Portal Navigation">
            {NAV_ITEMS.filter(
              (item) =>
                !currentUser || item.roles.includes(currentUser.role.toLowerCase())
            ).map((item) => {
              const Icon = item.icon;
              const active = isRouteActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={isCollapsed ? item.label : undefined}
                  onClick={() => setSidebarOpen(false)}
                  className={`cw-nav-link ${active ? "is-active" : ""} ${
                    isCollapsed ? "is-collapsed" : ""
                  }`}
                >
                  <Icon size={18} />
                  {!isCollapsed && <span>{item.label}</span>}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="cw-sidebar-foot">
          {currentUser && !isCollapsed && (
            <div
              style={{
                padding: "8px 12px",
                marginBottom: "6px",
                fontSize: "12px",
                lineHeight: 1.4,
                opacity: 0.85,
              }}
            >
              <div style={{ fontWeight: 600 }}>
                {currentUser.full_name}{" "}
                <span
                  className="cw-badge cw-badge-assessed"
                  style={{ marginLeft: 4, fontSize: "10px" }}
                >
                  {currentUser.role.toUpperCase()}
                </span>
              </div>
              <div style={{ fontSize: "11px", opacity: 0.75 }}>
                {currentUser.email}
              </div>
            </div>
          )}
          <button
            type="button"
            className={`cw-nav-link ${isCollapsed ? "is-collapsed" : ""}`}
            title={isCollapsed ? "Sign Out" : undefined}
            onClick={handleSignOut}
            style={{
              width: "100%",
              textAlign: "left",
              background: "transparent",
              border: "none",
              cursor: "pointer",
            }}
          >
            <LogOut size={18} />
            {!isCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      <div className="cw-portal-body">
        <header className="cw-topbar">
          <div className="cw-topbar-left">
            <button
              type="button"
              className="cw-menu-btn"
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-label={sidebarOpen ? "Close menu" : "Open menu"}
            >
              {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <h1 className="cw-topbar-title">{title}</h1>
          </div>
        </header>

        <main className="cw-portal-content">{children}</main>
      </div>
    </div>
  );
}
