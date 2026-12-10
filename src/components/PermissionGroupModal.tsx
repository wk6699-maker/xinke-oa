/**
 * 角色权限管理弹窗：维护角色名称与可访问板块、客户标签权限的勾选关系。
 */
import { Check, ChevronDown, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { PermissionTree } from "./PermissionTree";
import { inventoryPermissionHierarchy } from "../../shared/inventory-permissions.mjs";
import { fundsSections } from "../types/funds";
import { payrollPermissions } from "../types/payroll";
import type { PermissionGroup, PermissionKey } from "../types/domain";

export type PermissionHierarchyEntry = {
  parent: PermissionKey;
  children: PermissionKey[];
};

export function buildPermissionHierarchy(hierarchy: {
  feeSubPermissions: PermissionKey[]; paymentSubPermissions: PermissionKey[]; costSubPermissions: PermissionKey[];
  infoSubPermissions: PermissionKey[]; companyExpenseSubPermissions: PermissionKey[];
  companyInfoSubPermissions: PermissionKey[]; dailyExpenseSubPermissions: PermissionKey[];
}): PermissionHierarchyEntry[] {
  return [
    { parent: "clients", children: ["clientGroups", "recentClients"] },
    { parent: "supplierPurchaseView", children: ["supplierPaymentCreate", "supplierPaymentDelete"] },
    { parent: "supplierReturnView", children: ["supplierRefundCreate", "supplierRefundDelete"] },
    { parent: "dashboard", children: ["financialCustomerReminders", "clientProfitAnalysis", "financialSupplierAccounting"] },
    { parent: "financial", children: ["fundsView", "customerRefunds", "supplierPurchaseView", "supplierReturnView", "costPaymentStatistics", "invoiceLedgerView"] },
    // 资金核实与其他三个板块一样是资金账户管理的子项：父项勾选连带授予、全选判定也算它，
    // 两处选择始终一致。服务端仍保留「只有 fundsHistoryView 也能核实」的兼容分支，
    // 供历史数据与直接授予使用，不体现在这棵树上。
    { parent: 'fundsView', children: fundsSections.map(item => item.key) },
    { parent: 'invoiceLedgerView', children: ['invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] },
    { parent: "customerRefunds", children: ["customerRefundCreate", "customerRefundEdit", "customerRefundDelete"] },
    { parent: "clientDetailManagement", children: ["fee", "payment", "cost", "info"] },
    { parent: "clientGroups", children: ["clientProvince", "clientCity", "clientDistrict", "clientCreate", "clientEdit", "clientDelete"] },
    { parent: "costPaymentStatistics", children: ["costPaymentCreate", "costPaymentEdit", "costPaymentDelete"] },
    { parent: 'inventory', children: inventoryPermissionHierarchy.map(item => item.parent) },
    ...inventoryPermissionHierarchy.filter(item => item.children.length > 0),
    { parent: "fee", children: hierarchy.feeSubPermissions },
    { parent: "payment", children: hierarchy.paymentSubPermissions },
    { parent: "cost", children: hierarchy.costSubPermissions },
    { parent: "info", children: hierarchy.infoSubPermissions },
    { parent: "companyExpenses", children: [...hierarchy.companyExpenseSubPermissions, 'payrollAccess', 'borrowingView'] },
    { parent: 'payrollAccess', children: payrollPermissions.filter(item => item.key !== 'payrollAccess').map(item => item.key) },
    { parent: 'borrowingView', children: ['borrowingEdit'] },
    { parent: "companyInfo", children: hierarchy.companyInfoSubPermissions },
    { parent: "dailyExpenses", children: hierarchy.dailyExpenseSubPermissions },
  ];
}

export default function PermissionGroupModal({
  open,
  groups,
  rolesCollapsed,
  onToggleRolesCollapsed,
  checksCollapsed,
  onToggleChecksCollapsed,
  groupName,
  onGroupNameChange,
  editingGroupId,
  permissions,
  feeSubPermissions,
  paymentSubPermissions,
  costSubPermissions,
  infoSubPermissions,
  companyExpenseSubPermissions,
  companyInfoSubPermissions,
  dailyExpenseSubPermissions,
  options,
  onPermissionChange,
  onOpenEdit,
  onRemoveGroup,
  onAddGroup,
  onSaveGroupEdit,
  onComplete,
  onClose,
}: {
  open: boolean;
  groups: (PermissionGroup & { permissionCount?: number })[];
  rolesCollapsed: boolean;
  onToggleRolesCollapsed: () => void;
  checksCollapsed: boolean;
  onToggleChecksCollapsed: () => void;
  groupName: string;
  onGroupNameChange: (value: string) => void;
  editingGroupId: string | null;
  permissions: PermissionKey[];
  feeSubPermissions: PermissionKey[];
  paymentSubPermissions: PermissionKey[];
  costSubPermissions: PermissionKey[];
  infoSubPermissions: PermissionKey[];
  companyExpenseSubPermissions: PermissionKey[];
  companyInfoSubPermissions: PermissionKey[];
  dailyExpenseSubPermissions: PermissionKey[];
  options: { key: PermissionKey; label: string }[];
  onPermissionChange: (key: PermissionKey, enabled: boolean) => void;
  onOpenEdit: (group: PermissionGroup) => void;
  onRemoveGroup: (id: string) => void;
  onAddGroup: () => void;
  onSaveGroupEdit: () => void;
  onComplete: () => void;
  onClose: () => void;
}) {
  const permissionHierarchy = buildPermissionHierarchy({
    feeSubPermissions, paymentSubPermissions, costSubPermissions, infoSubPermissions,
    companyExpenseSubPermissions, companyInfoSubPermissions, dailyExpenseSubPermissions,
  });
  if (!open) return null;
  return (
    <Modal
      title="角色权限管理"
      className="permission-modal"
      onClose={onClose}
    >
      <section className="permission-section permission-roles-section">
        <button
          className="permission-section-head"
          onClick={onToggleRolesCollapsed}
          aria-expanded={!rolesCollapsed}
        >
          <span>
            <ChevronDown size={15} />
            已有角色
          </span>
          <small>{groups.length} 个角色</small>
        </button>
        {!rolesCollapsed && (
          <div className="group-manager">
            {groups.map((group) => (
              <div className="group-row" key={group.id}>
                <div>
                  <strong>{group.name}</strong>
                  <small className="group-permission-summary">
                    {group.permissionCount ?? group.permissions.length} 项权限
                  </small>
                </div>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => onOpenEdit(group)}
                    aria-label={`编辑${group.name}`}
                    title="编辑角色"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => onRemoveGroup(group.id)}
                    aria-label={`删除${group.name}`}
                    title="删除角色"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="permission-section permission-add-role-fixed">
        <div className="permission-section-head">
          <span>添加角色</span>
          <small>
            {editingGroupId ? "修改当前角色" : "新增角色"}
          </small>
        </div>
        <div className="group-add-form">
          <input
            value={groupName}
            onChange={(e) => onGroupNameChange(e.target.value)}
            placeholder={
              editingGroupId ? "修改角色名称" : "新增角色名称"
            }
          />
          <button
            className={
              editingGroupId
                ? "secondary-btn edit-role-save-hidden"
                : "secondary-btn"
            }
            onClick={
              editingGroupId
                ? onSaveGroupEdit
                : onAddGroup
            }
          >
            {editingGroupId ? (
              <Check size={15} />
            ) : (
              <Plus size={15} />
            )}
            {editingGroupId ? "保存修改" : "添加角色"}
          </button>
        </div>
      </section>
      <section className="permission-section">
        <button
          className="permission-section-head"
          onClick={onToggleChecksCollapsed}
          aria-expanded={!checksCollapsed}
        >
          <span>
            <ChevronDown size={15} />
            角色可访问板块与标签
          </span>
          <small>{permissions.length} 项已选</small>
        </button>
        {!checksCollapsed && (
          <div className="permission-checks">
            <PermissionTree options={options} hierarchy={permissionHierarchy} selected={permissions} onChange={(key, enabled) => onPermissionChange(key as PermissionKey, enabled)} />
          </div>
        )}
      </section>
      <div className="modal-actions">
        <button
          className="primary-btn"
          onClick={onComplete}
        >
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}
