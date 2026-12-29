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

/** 树节点键（含只做分组、不落权限集合的容器键，如 expensePaymentTab、companyExpenseSubgroups）。 */
export type PermissionHierarchyKey = PermissionKey | 'expensePaymentTab' | 'refundManagement' | 'companyExpenseSubgroups';

export type PermissionHierarchyEntry = {
  parent: PermissionHierarchyKey;
  children: PermissionHierarchyKey[];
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
    // 往来统计（financialSupplierAccounting）本身是总览的「上游往来统计」；成本付款统计
    // （costPaymentStatistics）是客户零星付款管理的旧入口，页面已下线但服务端仍使用它，
    // 单独列组，不放进财务管理五项里。
    { parent: "dashboard", children: ["financialCustomerReminders", "clientProfitAnalysis", "financialSupplierAccounting", "costPaymentStatistics"] },
    { parent: "costPaymentStatistics", children: ["costPaymentCreate", "costPaymentEdit", "costPaymentDelete"] },
    // 财务管理的直属子项与侧栏五项一一对应（顺序一致）：退款管理 / 资金账户管理 /
    // 借款还款管理 / 上下游付款管理 / 公司费用付款管理。退款管理下再分 客户退款 / 上下游退款 两块；
    // 公司费用付款 = 日常费用登记付款（dailyExpensePay）+ 工资登记付款（payrollPay）两个页签。
    { parent: "financial", children: ["refundManagement", "fundsView", "borrowingView", "supplierPurchaseView", "expensePaymentTab"] },
    { parent: "refundManagement", children: ["customerRefunds", "supplierReturnView"] },
    { parent: "expensePaymentTab", children: ["dailyExpensePay", "payrollPay"] },
    { parent: "customerRefunds", children: ["customerRefundCreate", "customerRefundEdit", "customerRefundDelete"] },
    // 资金账户管理的各子板块（账户流水 / 资金划转 / 账户管理）都是 fundsView 的子项：
    // 父项勾选连带授予、全选判定也算它们，两处选择始终一致。资金核实页签已下线（票 05）。
    { parent: 'fundsView', children: fundsSections.map(item => item.key) },
    { parent: 'invoiceLedgerView', children: ['invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] },
    { parent: "clientDetailManagement", children: ["fee", "payment", "cost", "info"] },
    { parent: "clientGroups", children: ["clientProvince", "clientCity", "clientDistrict", "clientCreate", "clientEdit", "clientDelete"] },
    { parent: 'inventory', children: inventoryPermissionHierarchy.map(item => item.parent) },
    ...inventoryPermissionHierarchy.filter(item => item.children.length > 0),
    { parent: "fee", children: hierarchy.feeSubPermissions },
    { parent: "payment", children: hierarchy.paymentSubPermissions },
    { parent: "cost", children: hierarchy.costSubPermissions },
    { parent: "info", children: hierarchy.infoSubPermissions },
    // 公司台账管理在侧栏是三个二级分类：发票台账管理 / 公司费用管理 / 公司信息管理。
    // 权限树与之一一对应：公司费用管理是只做分组的容器（不落权限集合），下挂
    // 日常费用管理 + 工资管理两块；payrollPay（登记工资发放）仍留在财务管理的
    // 「公司费用付款管理」页签里，不在这里重复出现。
    { parent: "companyExpenses", children: ['invoiceLedgerView', 'companyExpenseSubgroups', 'companyInfo'] },
    { parent: "companyExpenseSubgroups", children: ['dailyExpenses', 'payrollAccess'] },
    { parent: "dailyExpenses", children: hierarchy.dailyExpenseSubPermissions },
    { parent: "companyInfo", children: hierarchy.companyInfoSubPermissions },
    { parent: 'payrollAccess', children: payrollPermissions.filter(item => item.key !== 'payrollAccess' && item.key !== 'payrollPay').map(item => item.key) },
    { parent: 'borrowingView', children: ['borrowingEdit'] },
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
