/**
 * 权限勾选树：按父子层级渲染带展开收起的分组，勾选结果回传给调用方。
 */
import { useEffect, useState, type JSX } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export type PermissionOption = { key: string; label: string };
export type PermissionHierarchy = { parent: string; children: string[] };

/** 父项复选框的勾选判定：全部子项都选中才算选中，部分选中显示半选。 */
export function parentCheckboxState(group: PermissionHierarchy, selected: string[]) {
  const allChildrenSelected = group.children.every((key) => selected.includes(key));
  const anySelected = selected.includes(group.parent) || group.children.some((key) => selected.includes(key));
  return { allChildrenSelected, indeterminate: !allChildrenSelected && anySelected };
}

/** 只做分组、不是权限项的容器键的显示名（不落权限集合，所以不进权限目录 options）。 */
const containerLabels: Record<string, string> = {
  expensePaymentTab: '公司费用付款管理（页签：日常费用登记付款 / 工资登记付款）',
  refundManagement: '退款管理（页签：客户退款管理 / 上下游退款管理）',
  companyExpenseSubgroups: '公司费用管理',
};

export function PermissionTree({ options, hierarchy, selected, onChange }: {
  options: PermissionOption[]; hierarchy: PermissionHierarchy[]; selected: string[]; onChange: (key: string, enabled: boolean) => void;
}) {
  const optionByKey = new Map(options.map((item) => [item.key, item]));
  const safeLabels = containerLabels;
  const topLevelGroups = options
    .filter((item) => !hierarchy.some((group) => group.children.includes(item.key)))
    .filter((item) => hierarchy.some((group) => group.parent === item.key))
    .map((item) => item.key);
  const [collapsed, setCollapsed] = useState<string[]>(topLevelGroups);
  const topLevelGroupSignature = topLevelGroups.join(",");
  useEffect(() => {
    setCollapsed(topLevelGroupSignature ? topLevelGroupSignature.split(",") : []);
    // Reset defaults when the permission catalog changes, while keeping nested groups expanded.
  }, [topLevelGroupSignature]);
  const toggle = (key: string) => setCollapsed((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  const renderNode = (permission: PermissionOption, depth = 0): JSX.Element => {
    const group = hierarchy.find((item) => item.parent === permission.key);
    if (!group) return <label key={permission.key}><input type="checkbox" checked={selected.includes(permission.key)} onChange={(event) => onChange(permission.key, event.target.checked)} />{permission.label}</label>;
    const isCollapsed = collapsed.includes(permission.key);
    const canCollapse = depth === 0;
    const isClientRoot = permission.key === "dashboard" || permission.key === "clients" || permission.key === "financial" || permission.key === "inventory";
    // 只做分组的容器键（如「公司费用付款管理」下的两个页签）不在权限目录里：它不是权限项，
    // 不渲染复选框、不参与全选与半选判定，只把子项归到它名下。
    if (!options.some((item) => item.key === permission.key)) {
      return <div className={`permission-client-group permission-group-${permission.key}`} key={permission.key}><div className="permission-group-head">{permission.label}</div><div className="permission-subitems">{group.children.map(key => optionByKey.get(key) ?? { key, label: safeLabels[key] ?? key }).map((item) => renderNode(item, depth + 1))}</div></div>;
    }
    const { allChildrenSelected, indeterminate } = parentCheckboxState(group, selected);
    return <div className={`permission-client-group permission-group-${permission.key}`} key={permission.key}><div className="permission-group-head"><label><input type="checkbox" ref={(element) => { if (element) element.indeterminate = indeterminate; }} checked={allChildrenSelected} onChange={(event) => onChange(permission.key, event.target.checked)} />{permission.label}</label>{canCollapse && <button type="button" className="permission-collapse-btn" aria-label={isCollapsed ? `展开${permission.label}` : `收起${permission.label}`} title={isCollapsed ? `展开${permission.label}` : `收起${permission.label}`} onClick={() => toggle(permission.key)}>{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}</div>{(!canCollapse || !isCollapsed) && <div className={`permission-subitems${isClientRoot ? " permission-client-subitems" : ""}`} style={isClientRoot ? { display: "flex", flexDirection: "column", flexWrap: "nowrap", alignItems: "stretch" } : undefined}>{group.children.map(key => optionByKey.get(key) ?? { key, label: safeLabels[key] ?? key }).map((item) => renderNode(item, depth + 1))}</div>}</div>;
  };
  return <>{options.filter((item) => !hierarchy.some((group) => group.children.includes(item.key))).map((item) => renderNode(item, 0))}</>;
}
