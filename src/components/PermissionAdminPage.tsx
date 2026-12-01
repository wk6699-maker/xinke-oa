/**
 * 团队成员管理页：展示成员及其角色与状态，提供新增、编辑、重置密码、启用停用与删除操作。
 */
import { ChevronDown, Edit3, Plus, Settings, ShieldCheck, Trash2 } from "lucide-react";
import type { User } from "../types/domain";
import { ScrollableRecords } from "./Common";
import { PermissionManagementPage } from "./ModulePages";

export default function PermissionAdminPage({
  className,
  collapsed,
  onToggleCollapsed,
  canManage,
  sessionId,
  users,
  onOpenRolePermissions,
  onCreateUser,
  onEditUser,
  onResetPassword,
  onToggleStatus,
  onRemoveUser,
}: {
  className: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  canManage: boolean;
  sessionId: string;
  users: User[];
  onOpenRolePermissions: () => void;
  onCreateUser: () => void;
  onEditUser: (user: User) => void;
  onResetPassword: (user: User) => void;
  onToggleStatus: (user: User) => void;
  onRemoveUser: (user: User) => void;
}) {
  return (
    <PermissionManagementPage
      className={className}
    >
      <div className="panel-head">
        <button
          className="panel-collapse-head"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
        >
          <div>
            <h3>团队成员</h3>
            <span>管理登录权限与角色范围</span>
          </div>
          <ChevronDown size={17} />
        </button>
        <div className="toolbar-actions">
          <button
            className="secondary-btn"
            onClick={onOpenRolePermissions}
            disabled={!canManage}
          >
            <Settings size={16} />
            角色权限
          </button>
          <button
            className="primary-btn"
            onClick={onCreateUser}
            disabled={!canManage}
          >
            <Plus size={17} />
            添加成员
          </button>
        </div>
      </div>
      <div className="permission-note">
        <ShieldCheck size={18} />
        <div>
          <strong>角色权限说明</strong>
          <span>
            角色直接关联后台板块和客户详情标签权限。新成员首次登录需设置密码，管理员可重置其他成员密码。
          </span>
        </div>
      </div>
      <ScrollableRecords className="users-table">
        <div className="user-grid user-head user-grid-with-group">
          <span>姓名</span>
          <span>用户名</span>
          <span>邮箱</span>
          <span>手机号</span>
          <span>角色</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {users.map((u) => (
          <div className="user-grid user-grid-with-group" key={u.id}>
            <div className="user-cell">
              <div className="client-avatar">{u.name.slice(0, 1)}</div>
              <strong>{u.name}</strong>
            </div>
            <span>{u.username || "未设置"}</span>
            <span>{u.email}</span>
            <span>{u.phone || "未设置"}</span>
            <span className="role-badge">{u.role}</span>
            <span className="status-badge">{u.status}</span>
            <div className="record-actions">
              <button
                className="icon-btn"
                onClick={() => onEditUser(u)}
                disabled={!canManage}
                aria-label={`编辑${u.name}`}
                title="编辑成员"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn"
                onClick={() => onResetPassword(u)}
                disabled={
                  u.id === sessionId || !canManage
                }
                aria-label={`重置${u.name}密码`}
                title="重置密码"
              >
                <ShieldCheck size={15} />
              </button>
              <button
                className="text-btn"
                disabled={
                  u.id === sessionId || !canManage
                }
                onClick={() => onToggleStatus(u)}
              >
                {u.status === "正常" ? "停用" : "启用"}
              </button>
              <button
                className="icon-btn danger"
                disabled={
                  u.id === sessionId || !canManage
                }
                onClick={() => onRemoveUser(u)}
                aria-label={`删除${u.name}`}
                title="删除成员"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </ScrollableRecords>
    </PermissionManagementPage>
  );
}
