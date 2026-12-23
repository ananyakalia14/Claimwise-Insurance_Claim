"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

interface OrgUser {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "employee" | "reviewer" | "merchant";
  employment_type: "permanent" | "intern";
  department: string;
  expires_at: string | null;
  approval_status: "pending" | "approved" | "rejected";
  is_active: boolean;
  last_login_at: string | null;
}

export function UsersManagement() {
  const [users, setUsers] = useState<OrgUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"admin" | "employee" | "reviewer" | "merchant">("employee");
  const [employmentType, setEmploymentType] = useState<"permanent" | "intern">(
    "permanent"
  );
  const [department, setDepartment] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [approvalStatus, setApprovalStatus] = useState<"approved" | "pending">(
    "approved"
  );

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/users`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setError(data?.message || data?.detail || `Access denied (HTTP ${res.status}).`);
        return;
      }
      setUsers(data.users || []);
    } catch {
      setError("Could not connect to the ClaimWise backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadUsers(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email,
          full_name: fullName,
          password,
          role,
          employment_type: employmentType,
          department: department || null,
          expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
          approval_status: approvalStatus,
          is_active: approvalStatus === "approved",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setNotice({
          text: data?.message || data?.detail || `Failed to create user (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setNotice({ text: `Created user ${data.user.email}.`, type: "success" });
      setEmail("");
      setFullName("");
      setPassword("");
      setDepartment("");
      setExpiresAt("");
      setShowForm(false);
      await loadUsers();
    } catch {
      setNotice({ text: "Could not connect to backend.", type: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateUser(
    userId: string,
    patch: Partial<{
      role: string;
      approval_status: string;
      is_active: boolean;
    }>
  ) {
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/api/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setNotice({
          text: data?.message || data?.detail || `Update failed (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setNotice({ text: "User updated.", type: "success" });
      await loadUsers();
    } catch {
      setNotice({ text: "Could not connect to backend.", type: "error" });
    }
  }

  return (
    <div className="cw-stack">
      <div className="cw-dash-bar" style={{ marginBottom: 0 }}>
        <div className="cw-toolbar-controls">
          <span className="cw-live-badge">Admin Only</span>
          <p>Manage Admin, Employee (Permanent / Intern), and Reviewer accounts.</p>
        </div>
        <div className="cw-toolbar-controls">
          <button
            type="button"
            className="cw-btn"
            onClick={() => setShowForm((p) => !p)}
          >
            <Plus size={16} style={{ marginRight: 6 }} />
            {showForm ? "Close Form" : "Add User"}
          </button>
          <button
            type="button"
            className="cw-btn-secondary"
            onClick={loadUsers}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && <p className="cw-status cw-status-error">{error}</p>}
      {notice && <p className={`cw-status cw-status-${notice.type}`}>{notice.text}</p>}

      {showForm && (
        <section className="cw-card">
          <div className="cw-accent-bar" />
          <h2>Create Organization User</h2>
          <form onSubmit={handleCreateUser} className="cw-form-grid">
            <div className="cw-field">
              <label htmlFor="u-name">Full Name *</label>
              <input
                id="u-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="u-email">Email *</label>
              <input
                id="u-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="u-pass">Password (min 8 chars) *</label>
              <input
                id="u-pass"
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="u-role">Role *</label>
              <select
                id="u-role"
                value={role}
                onChange={(e) =>
                  setRole(e.target.value as "admin" | "employee" | "reviewer" | "merchant")
                }
              >
                <option value="employee">Employee</option>
                <option value="reviewer">Reviewer</option>
                <option value="merchant">Merchant</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="cw-field">
              <label htmlFor="u-emp">Employment Type</label>
              <select
                id="u-emp"
                value={employmentType}
                onChange={(e) =>
                  setEmploymentType(e.target.value as "permanent" | "intern")
                }
              >
                <option value="permanent">Permanent</option>
                <option value="intern">Intern</option>
              </select>
            </div>
            <div className="cw-field">
              <label htmlFor="u-dept">Department</label>
              <input
                id="u-dept"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Claims Operations"
              />
            </div>
            <div className="cw-field">
              <label htmlFor="u-exp">Expires At (optional, for interns)</label>
              <input
                id="u-exp"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </div>
            <div className="cw-field">
              <label htmlFor="u-app">Approval Status</label>
              <select
                id="u-app"
                value={approvalStatus}
                onChange={(e) =>
                  setApprovalStatus(e.target.value as "approved" | "pending")
                }
              >
                <option value="approved">Approved</option>
                <option value="pending">Pending Approval</option>
              </select>
            </div>
            <div className="cw-field cw-field-full">
              <button type="submit" className="cw-btn" disabled={saving}>
                {saving ? "Creating..." : "Create User"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="cw-card">
        <div className="cw-table-wrap">
          <table className="cw-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Employment</th>
                <th>Department</th>
                <th>Approval</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td colSpan={8} className="cw-empty-cell">
                    {loading ? "Loading users..." : "No users found."}
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.full_name}</td>
                    <td>{u.email}</td>
                    <td>
                      <select
                        className="cw-select"
                        value={u.role}
                        onChange={(e) =>
                          handleUpdateUser(u.id, { role: e.target.value })
                        }
                        aria-label={`Role for ${u.email}`}
                      >
                        <option value="admin">admin</option>
                        <option value="employee">employee</option>
                        <option value="reviewer">reviewer</option>
                        <option value="merchant">merchant</option>
                      </select>
                    </td>
                    <td>{u.employment_type}</td>
                    <td>{u.department || "-"}</td>
                    <td>
                      <span
                        className={`cw-badge ${
                          u.approval_status === "approved"
                            ? "cw-badge-approved"
                            : "cw-badge-info_requested"
                        }`}
                      >
                        {u.approval_status.toUpperCase()}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`cw-badge ${
                          u.is_active ? "cw-badge-approved" : "cw-badge-rejected"
                        }`}
                      >
                        {u.is_active ? "ACTIVE" : "DISABLED"}
                      </span>
                    </td>
                    <td>
                      <div className="cw-toolbar-controls">
                        {u.approval_status === "pending" && (
                          <button
                            type="button"
                            className="cw-btn-secondary"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            onClick={() =>
                              handleUpdateUser(u.id, {
                                approval_status: "approved",
                                is_active: true,
                              })
                            }
                          >
                            Approve
                          </button>
                        )}
                        <button
                          type="button"
                          className="cw-btn-secondary"
                          style={{ padding: "4px 8px", fontSize: "12px" }}
                          onClick={() =>
                            handleUpdateUser(u.id, { is_active: !u.is_active })
                          }
                        >
                          {u.is_active ? "Deactivate" : "Activate"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
