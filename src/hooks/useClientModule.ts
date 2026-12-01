/**
 * 客户列表的选择与搜索：按选中 id 取出客户，并按姓名、公司、联系方式、地区与客户类型名过滤。
 */
import { useMemo } from "react";
import type { Client, ClientGroup } from "../types/domain";
export function useClientModule(clients: Client[], groups: ClientGroup[], selectedId: string, search = "") {
  const selected = useMemo(() => clients.find((client) => client.id === selectedId), [clients, selectedId]);
  const filtered = useMemo(() => { const keyword = search.trim().toLocaleLowerCase(); if (!keyword) return clients; return clients.filter((client) => [client.name, client.company, client.phone, client.email, client.province, client.city, client.district, groups.find((group) => group.id === (client.customerTypeId || client.groupId))?.name].some((value) => String(value || "").toLocaleLowerCase().includes(keyword))); }, [clients, groups, search]);
  return { selected, filtered };
}
