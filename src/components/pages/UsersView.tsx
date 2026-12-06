import type { PageAssemblyContext } from "./PageViewContext";
import PermissionAdminPage from "../PermissionAdminPage";
import EmailSchedulePage from "../EmailSchedulePage";
import AuditLogPanel from "../AuditLogPanel";

export function UsersView({ ctx }: { ctx: PageAssemblyContext }) {
  const session = ctx.session;
  return (
    <>
      <PermissionAdminPage
        className={"users-page panel " + (ctx.usersSectionCollapsed ? "is-collapsed" : "")}
        collapsed={ctx.usersSectionCollapsed}
        onToggleCollapsed={() => ctx.setUsersSectionCollapsed((current: boolean) => !current)}
        canManage={session.role === "管理员"}
        sessionId={session.id}
        users={ctx.sortedUsers}
        onOpenRolePermissions={() => {
          ctx.setEditingPermissionGroupId(null);
          ctx.setPermissionGroupName("");
          ctx.setPermissionGroupPermissions(["dashboard"]);
          ctx.setPermissionGroupModal(true);
        }}
        onCreateUser={() => {
          ctx.setFormUser({ name: "", username: "", email: "", phone: "", password: "", role: "财务" });
          ctx.setUserModal("new");
        }}
        onEditUser={ctx.openUserEdit}
        onResetPassword={ctx.resetUserPassword}
        onToggleStatus={ctx.toggleUserStatus}
        onRemoveUser={ctx.removeUser}
      />
      <EmailSchedulePage
        collapsed={ctx.emailScheduleCollapsed}
        onToggle={() => ctx.setEmailScheduleCollapsed((current: boolean) => !current)}
        schedule={ctx.emailSchedule}
        onScheduleChange={ctx.setEmailSchedule}
        recipientsInput={ctx.emailRecipientsInput}
        onRecipientsChange={ctx.setEmailRecipientsInput}
        serviceStatus={ctx.emailServiceStatus}
        canManage={session.role === "管理员"}
        onSave={ctx.saveEmailSchedule}
        onTestSend={ctx.openReminderDraft}
      />
      <AuditLogPanel
        collapsed={ctx.auditLogCollapsed}
        onToggle={() => ctx.setAuditLogCollapsed((current: boolean) => !current)}
        search={ctx.auditSearch}
        setSearch={ctx.setAuditSearch}
        setPage={ctx.setAuditPage}
        entries={ctx.auditPageEntries}
        hasEntries={ctx.auditSearchEntries.length}
        pagination={ctx.auditPagination}
      />
    </>
  );
}
