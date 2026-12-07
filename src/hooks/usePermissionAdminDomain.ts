/**
 * 用户与权限组管理：用户新增、编辑、删除、启用停用与密码修改重置，以及权限组的新建、编辑、删除与保存确认。
 */
import { useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { AuditAction, PermissionGroup, PermissionKey, Role, User } from "../types/domain";
import { apiFetch } from "../services/apiClient";
import { isPasswordValid } from "../services/formatters";
import { permissionGroupSelection } from "../services/permissions";

/** 新增角色默认只勾选总览，避免点「添加角色」即创建出拥有全部权限的角色。 */
function initialRolePermissions(all: { key: PermissionKey }[]): PermissionKey[] {
  return all.some((item) => item.key === "dashboard")
    ? ["dashboard"]
    : all.slice(0, 1).map((item) => item.key);
}

export interface PermissionAdminOptions {
  users: User[];
  setUsers: Dispatch<SetStateAction<User[]>>;
  permissionGroups: PermissionGroup[];
  setPermissionGroups: Dispatch<SetStateAction<PermissionGroup[]>>;
  session: User | null;
  setSession: Dispatch<SetStateAction<User | null>>;
  allPermissions: { key: PermissionKey; label: string }[];
  pendingUserPasswords: RefObject<Map<string, string>>;
  onCredentialsChanged: () => void;
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
}

export function usePermissionAdminDomain(options: PermissionAdminOptions) {
  const {
    users,
    setUsers,
    permissionGroups,
    setPermissionGroups,
    session,
    setSession,
    allPermissions,
    pendingUserPasswords,
    onCredentialsChanged,
    notify,
    recordAudit,
  } = options;

  const [userModal, setUserModal] = useState<"new" | User | null>(null);
  const [passwordModal, setPasswordModal] = useState(false);
  const [mustChangeOnFirstLogin, setMustChangeOnFirstLogin] = useState(true);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [permissionGroupModal, setPermissionGroupModal] = useState(false);
  const [permissionRolesCollapsed, setPermissionRolesCollapsed] =
    useState(false);
  const [permissionAddRoleCollapsed, setPermissionAddRoleCollapsed] =
    useState(false);
  const [permissionChecksCollapsed, setPermissionChecksCollapsed] =
    useState(false);
  const [permissionSaveConfirmOpen, setPermissionSaveConfirmOpen] =
    useState(false);
  const [formUser, setFormUser] = useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    password: "",
    role: "财务" as Role,
  });
  const [permissionGroupName, setPermissionGroupName] = useState("");
  const [editingPermissionGroupId, setEditingPermissionGroupId] = useState<
    string | null
  >(null);
  const [permissionGroupPermissions, setPermissionGroupPermissions] = useState<
    PermissionKey[]
  >(() => initialRolePermissions(allPermissions));

  function addPermissionGroup(): boolean {
    const name = permissionGroupName.trim();
    if (!name || permissionGroups.some((group) => group.name === name)) {
      notify("请输入不重复的角色名称");
      return false;
    }
    const id = "pg" + Date.now();
    setPermissionGroups((current) => [
      ...current,
      { id, name, permissions: permissionGroupPermissions },
    ]);
    recordAudit("create", "角色", `新增角色：${name}`, id);
    setPermissionGroupName("");
    setPermissionGroupPermissions(initialRolePermissions(allPermissions));
    notify("角色已添加");
    return true;
  }
  function openPermissionGroupEdit(group: PermissionGroup) {
    setEditingPermissionGroupId(group.id);
    setPermissionGroupName(group.name);
    setPermissionGroupPermissions(permissionGroupSelection(group, users, allPermissions.map(item => item.key)));
  }
  function savePermissionGroupEdit() {
    const name = permissionGroupName.trim();
    if (
      !editingPermissionGroupId ||
      !name ||
      permissionGroups.some(
        (group) => group.id !== editingPermissionGroupId && group.name === name,
      )
    ) {
      notify("请输入不重复的角色名称");
      return;
    }
    setPermissionSaveConfirmOpen(true);
  }
  function completePermissionGroupModal() {
    if (editingPermissionGroupId) {
      savePermissionGroupEdit();
      return;
    }
    if (permissionGroupName.trim() && !addPermissionGroup()) return;
    setPermissionGroupModal(false);
    setPermissionGroupName("");
    setPermissionGroupPermissions(initialRolePermissions(allPermissions));
  }
  function confirmPermissionGroupSave() {
    const name = permissionGroupName.trim();
    if (!editingPermissionGroupId || !name) {
      setPermissionSaveConfirmOpen(false);
      return;
    }
    setPermissionGroups((current) =>
      current.map((group) =>
        group.id === editingPermissionGroupId
          ? { ...group, name, permissions: permissionGroupPermissions }
          : group,
      ),
    );
    recordAudit(
      "update",
      "角色",
      `修改角色权限：${name}`,
      editingPermissionGroupId,
    );
    setPermissionGroupName("");
    setEditingPermissionGroupId(null);
    setPermissionGroupPermissions(initialRolePermissions(allPermissions));
    setPermissionSaveConfirmOpen(false);
    setPermissionGroupModal(false);
    notify("角色已更新");
  }
  function removePermissionGroup(id: string) {
    if (users.some((user) => user.permissionGroupId === id)) {
      notify("该角色已有成员，不能删除");
      return;
    }
    if (!confirm("确定删除该角色吗？")) return;
    const group = permissionGroups.find((item) => item.id === id);
    setPermissionGroups((current) =>
      current.filter((group) => group.id !== id),
    );
    recordAudit("delete", "角色", `删除角色：${group?.name ?? id}`, id);
    if (editingPermissionGroupId === id) {
      setEditingPermissionGroupId(null);
      setPermissionGroupName("");
      setPermissionGroupPermissions(initialRolePermissions(allPermissions));
    }
    notify("角色已删除");
  }
  function openUserEdit(user: User) {
    setFormUser({
      name: user.name,
      username: user.username || "",
      email: user.email,
      phone: user.phone || "",
      password: "",
      role: user.role,
    });
    setUserModal(user);
  }
  function saveUser() {
    if (
      !formUser.name.trim() ||
      !formUser.username.trim() ||
      !formUser.email.trim() ||
      !formUser.phone.trim()
    ) {
      notify("请完整填写成员信息");
      return;
    }
    if (userModal === "new" && !formUser.password) {
      notify("请设置成员初始密码");
      return;
    }
    if (formUser.password && !isPasswordValid(formUser.password)) {
      notify("密码至少8位，且需包含四类字符中的至少三类");
      return;
    }
    const roleGroupId = permissionGroups.find(
      (group) => group.name === formUser.role,
    )?.id;
    const { password, ...userFields } = formUser;
    if (userModal === "new") {
      const id = "u" + Date.now();
      pendingUserPasswords.current.set(id, password);
      setUsers((current) => [
        {
          id,
          ...userFields,
          mustChangePassword: mustChangeOnFirstLogin,
          permissionGroupId: roleGroupId,
          status: "正常",
        },
        ...current,
      ]);
      recordAudit(
        "create",
        "成员",
        `新增成员：${formUser.name}（${formUser.username}）`,
        id,
      );
      notify("成员已添加");
    } else if (userModal) {
      if (password) pendingUserPasswords.current.set(userModal.id, password);
      setUsers((current) =>
        current.map((user) =>
          user.id === userModal.id
            ? {
                ...user,
                ...userFields,
                mustChangePassword: formUser.password
                  ? true
                  : user.mustChangePassword,
                permissionGroupId: roleGroupId ?? user.permissionGroupId,
              }
            : user,
        ),
      );
      recordAudit(
        "update",
        "成员",
        `修改成员：${formUser.name}（${formUser.username}）`,
        userModal.id,
      );
      notify("成员资料已更新");
    }
    onCredentialsChanged();
    setUserModal(null);
    setFormUser({
      name: "",
      username: "",
      email: "",
      phone: "",
      password: "",
      role: "财务",
    });
  }
  function saveOwnPassword() {
    if (!isPasswordValid(newPassword)) {
      notify("密码至少8位，且需包含大写、小写、数字、特殊符号中的至少三类");
      return;
    }
    if (newPassword !== confirmPassword) {
      notify("两次输入的密码不一致");
      return;
    }
    if (!session) return;
    void apiFetch("/api/auth/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: newPassword }),
    })
      .then(async (response) => {
        if (!response.ok) {
          notify("密码更新失败，请稍后重试");
          return;
        }
        const result = (await response.json()) as { user?: User };
        if (result.user) {
          setUsers((current) =>
            current.map((user) =>
              user.id === result.user?.id ? (result.user as User) : user,
            ),
          );
          setSession(result.user);
        }
        recordAudit("security", "密码", "用户修改了自己的登录密码", session.id);
        setPasswordModal(false);
        setNewPassword("");
        setConfirmPassword("");
        notify("密码已更新");
      })
      .catch(() => notify("密码服务暂时不可用"));
  }
  function resetUserPassword(user: User) {
    if (session?.role !== "管理员") return;
    const password = window.prompt(
      `请输入${user.name}的新密码（至少8位，含三类字符）`,
      "TempA1!change",
    );
    if (!password) return;
    if (!isPasswordValid(password)) {
      notify("密码至少8位，且需包含三类字符");
      return;
    }
    void apiFetch(`/api/users/${encodeURIComponent(user.id)}/reset-password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    })
      .then(async (response) => {
        if (!response.ok) {
          notify("密码重置失败");
          return;
        }
        const result = (await response.json()) as { user?: User };
        if (result.user)
          setUsers((current) =>
            current.map((item) =>
              item.id === result.user?.id ? (result.user as User) : item,
            ),
          );
        recordAudit(
          "security",
          "密码",
          `管理员重置成员密码：${user.name}`,
          user.id,
        );
        notify("密码已重置，用户下次登录需修改密码");
      })
      .catch(() => notify("密码服务暂时不可用"));
  }
  function toggleUserStatus(user: User) {
    if (session?.role !== "管理员") return;
    const nextStatus = user.status === "正常" ? "停用" : "正常";
    setUsers((current) =>
      current.map((item) =>
        item.id === user.id ? { ...item, status: nextStatus } : item,
      ),
    );
    recordAudit(
      "update",
      "成员",
      `${nextStatus === "正常" ? "启用" : "停用"}成员：${user.name}`,
      user.id,
    );
  }
  function removeUser(user: User) {
    if (session?.role !== "管理员" || user.id === session.id) return;
    if (!confirm(`确定删除成员“${user.name}”吗？`)) return;
    setUsers((current) => current.filter((item) => item.id !== user.id));
    recordAudit(
      "delete",
      "成员",
      `删除成员：${user.name}（${user.username || "未设置用户名"}）`,
      user.id,
    );
    notify("成员已删除");
  }

  return {
    userModal, setUserModal,
    passwordModal, setPasswordModal,
    mustChangeOnFirstLogin, setMustChangeOnFirstLogin,
    newPassword, setNewPassword,
    confirmPassword, setConfirmPassword,
    permissionGroupModal, setPermissionGroupModal,
    permissionRolesCollapsed, setPermissionRolesCollapsed,
    permissionAddRoleCollapsed, setPermissionAddRoleCollapsed,
    permissionChecksCollapsed, setPermissionChecksCollapsed,
    permissionSaveConfirmOpen, setPermissionSaveConfirmOpen,
    formUser, setFormUser,
    permissionGroupName, setPermissionGroupName,
    editingPermissionGroupId, setEditingPermissionGroupId,
    permissionGroupPermissions, setPermissionGroupPermissions,
    addPermissionGroup,
    openPermissionGroupEdit,
    savePermissionGroupEdit,
    completePermissionGroupModal,
    confirmPermissionGroupSave,
    removePermissionGroup,
    openUserEdit,
    saveUser,
    saveOwnPassword,
    resetUserPassword,
    toggleUserStatus,
    removeUser,
  };
}
