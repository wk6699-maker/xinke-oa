import { useState } from "react";
import { readStored, seedGroups, seedSubgroups } from "../services/appBootstrap";

/** 客户目录折叠状态：分组、子组折叠集合与地区层级展开集合。 */
export function useDirectoryCollapseState() {
  const [directoryCollapsedGroups, setDirectoryCollapsedGroups] = useState<string[]>(
    () => readStored("clientGroups", seedGroups).map((group) => group.id),
  );
  const [directoryCollapsedSubgroups, setDirectoryCollapsedSubgroups] = useState<string[]>(
    () => readStored("clientSubgroups", seedSubgroups).map((subgroup) => subgroup.id),
  );
  const [expandedRegionLevels, setExpandedRegionLevels] = useState<string[]>([]);

  return {
    directoryCollapsedGroups,
    setDirectoryCollapsedGroups,
    directoryCollapsedSubgroups,
    setDirectoryCollapsedSubgroups,
    expandedRegionLevels,
    setExpandedRegionLevels,
  };
}
