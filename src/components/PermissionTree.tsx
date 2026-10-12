import type { JSX } from "react";

export type PermissionOption = { key: string; label: string };
export type PermissionHierarchy = { parent: string; children: string[] };

export function PermissionTree({ options, hierarchy, selected, onChange }: {
  options: PermissionOption[]; hierarchy: PermissionHierarchy[]; selected: string[]; onChange: (key: string, enabled: boolean) => void;
}) {
  const renderNode = (permission: PermissionOption): JSX.Element => {
    const group = hierarchy.find((item) => item.parent === permission.key);
    if (!group) return <label key={permission.key}><input type="checkbox" checked={selected.includes(permission.key)} onChange={(event) => onChange(permission.key, event.target.checked)} />{permission.label}</label>;
    return <div className="permission-client-group" key={permission.key}><label><input type="checkbox" checked={selected.includes(permission.key) || group.children.some((key) => selected.includes(key))} onChange={(event) => onChange(permission.key, event.target.checked)} />{permission.label}</label><div className="permission-subitems">{options.filter((item) => group.children.includes(item.key)).map(renderNode)}</div></div>;
  };
  return <>{options.filter((item) => !hierarchy.some((group) => group.children.includes(item.key))).map(renderNode)}</>;
}
