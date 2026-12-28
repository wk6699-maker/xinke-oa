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

/** 票 59：父项显示状态要沿层级向下看——某个直属子项是父组且自身处于半选（如 customerRefunds 的半选），
 * 祖先（financial）也应显示半选而不是仅看直属子项的 key 是否在集合里。 */
export function isGroupPartial(group: PermissionHierarchy, selected: string[], hierarchy: PermissionHierarchy[]): boolean {
  return group.children.some((key) => {
    if (!selected.includes(key)) return false;
    const childGroup = hierarchy.find(item => item.parent === key);
    if (!childGroup) return false;
    const state = parentCheckboxState(childGroup, selected);
    return !state.allChildrenSelected && state.indeterminate || isGroupPartial(childGroup, selected, hierarchy);
  });
}

export function PermissionTree({ options, hierarchy, selected, onChange }: {
  options: PermissionOption[]; hierarchy: PermissionHierarchy[]; selected: string[]; onChange: (key: string, enabled: boolean) => void;
}) {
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
    const baseState = parentCheckboxState(group, selected);
    const allChildrenSelected = baseState.allChildrenSelected && !isGroupPartial(group, selected, hierarchy);
    const indeterminate = !allChildrenSelected && (baseState.indeterminate || isGroupPartial(group, selected, hierarchy));
    return <div className={`permission-client-group permission-group-${permission.key}`} key={permission.key}><div className="permission-group-head"><label><input type="checkbox" ref={(element) => { if (element) element.indeterminate = indeterminate; }} checked={allChildrenSelected} onChange={(event) => onChange(permission.key, event.target.checked)} />{permission.label}</label>{canCollapse && <button type="button" className="permission-collapse-btn" aria-label={isCollapsed ? `展开${permission.label}` : `收起${permission.label}`} title={isCollapsed ? `展开${permission.label}` : `收起${permission.label}`} onClick={() => toggle(permission.key)}>{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}</div>{(!canCollapse || !isCollapsed) && <div className={`permission-subitems${isClientRoot ? " permission-client-subitems" : ""}`} style={isClientRoot ? { display: "flex", flexDirection: "column", flexWrap: "nowrap", alignItems: "stretch" } : undefined}>{group.children.map(key => options.find(item => item.key === key)).filter((item): item is typeof permission => Boolean(item)).map((item) => renderNode(item, depth + 1))}</div>}</div>;
  };
  return <>{options.filter((item) => !hierarchy.some((group) => group.children.includes(item.key))).map((item) => renderNode(item, 0))}</>;
}
