// 客户目录的过滤与排序（#19 批 6c）：计算逻辑在 services/clientDirectory，
// 这里只负责 useMemo 缓存与把入参转成视图。
import { useMemo } from "react";
import type { Client, ClientGroup, RegionCatalog } from "../types/domain";
import {
  buildClientDirectoryOptions,
  filterClientsByRegion,
  filterClientsByType,
  sortClientRows,
} from "../services/clientDirectory";
import type { ClientDirectoryFilters } from "../services/clientDirectory";

export type { ClientDirectoryFilters };

export type ClientDirectoryInputs = {
  clients: Client[];
  regionFilters: ClientDirectoryFilters;
  regionCatalog: RegionCatalog;
  clientGroups: ClientGroup[];
};

export function useClientDirectoryFilters({
  clients,
  regionFilters,
  regionCatalog,
  clientGroups,
}: ClientDirectoryInputs) {
  return useMemo(() => {
    const regionView = filterClientsByRegion(clients, regionFilters);
    const options = buildClientDirectoryOptions({
      clients,
      filters: regionFilters,
      regionCatalog,
      clientGroups,
      cityFilterClients: regionView.cityFilterClients,
      districtFilterClients: regionView.districtFilterClients,
      typeFilterClients: regionView.typeFilterClients,
    });
    const filteredClients = filterClientsByType(regionView.typeFilterClients, regionFilters.customerTypeId);
    return {
      ...regionView,
      ...options,
      filteredClients,
      sortedClientRows: sortClientRows(filteredClients, clientGroups),
    };
  }, [clients, regionFilters, regionCatalog, clientGroups]);
}
