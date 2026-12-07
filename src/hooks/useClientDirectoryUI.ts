import { useRef, useState } from "react";

/** 客户目录 UI 状态：展开状态与分组/子组展开集合，以及折叠切换的上一态引用。 */
export function useClientDirectoryUI() {
  const [clientsExpanded, setClientsExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [expandedSubgroups, setExpandedSubgroups] = useState<string[]>([]);
  const previousClientsExpanded = useRef(clientsExpanded);

  return {
    clientsExpanded,
    setClientsExpanded,
    expandedGroups,
    setExpandedGroups,
    expandedSubgroups,
    setExpandedSubgroups,
    previousClientsExpanded,
  };
}
