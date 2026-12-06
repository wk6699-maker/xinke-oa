/**
 * 客户目录的过滤与排序纯计算：省/市/区县逐级过滤、客户类型过滤、
 * 区域下拉选项推导与五级排序规则。hook 只做缓存与参数接线。
 */
import type { Client, ClientGroup, RegionCatalog } from "../types/domain";
import { compareTextLength, sortTextValues } from "./formatters";

export type ClientDirectoryFilters = {
  province: string;
  city: string;
  district: string;
  customerTypeId: string;
};

export type ClientRegionFilterView = {
  cityFilterClients: Client[];
  districtFilterClients: Client[];
  typeFilterClients: Client[];
};

export function filterClientsByRegion(clients: Client[], filters: ClientDirectoryFilters): ClientRegionFilterView {
  const cityFilterClients = clients.filter(
    (client) => !filters.province || client.province === filters.province,
  );
  const districtFilterClients = cityFilterClients.filter(
    (client) => !filters.city || client.city === filters.city,
  );
  const typeFilterClients = districtFilterClients.filter(
    (client) => !filters.district || client.district === filters.district,
  );
  return { cityFilterClients, districtFilterClients, typeFilterClients };
}

export type ClientDirectoryOptions = {
  regionProvinceOptions: string[];
  regionCityOptions: string[];
  regionDistrictOptions: string[];
  regionTypeOptions: ClientGroup[];
};

export function buildClientDirectoryOptions({
  clients,
  filters,
  regionCatalog,
  clientGroups,
  cityFilterClients,
  districtFilterClients,
  typeFilterClients,
}: {
  clients: Client[];
  filters: ClientDirectoryFilters;
  regionCatalog: RegionCatalog;
  clientGroups: ClientGroup[];
  cityFilterClients: Client[];
  districtFilterClients: Client[];
  typeFilterClients: Client[];
}): ClientDirectoryOptions {
  const uniqueValues = (values: Array<string | undefined>) =>
    sortTextValues([...new Set(values.filter((value): value is string => Boolean(value)))]);
  const availableTypes = new Set(
    typeFilterClients.map((client) => client.customerTypeId || client.groupId),
  );
  return {
    regionProvinceOptions: uniqueValues([
      ...Object.keys(regionCatalog),
      ...clients.map((client) => client.province),
    ]),
    regionCityOptions: uniqueValues([
      ...Object.keys(regionCatalog[filters.province] || {}),
      ...cityFilterClients.map((client) => client.city),
    ]),
    regionDistrictOptions: uniqueValues([
      ...(regionCatalog[filters.province]?.[filters.city] || []),
      ...districtFilterClients.map((client) => client.district),
    ]),
    regionTypeOptions: clientGroups
      .filter((type) => availableTypes.has(type.id))
      .sort((a, b) => compareTextLength(a.name, b.name)),
  };
}

export function filterClientsByType(typeFilterClients: Client[], customerTypeId: string): Client[] {
  return typeFilterClients.filter(
    (client) => !customerTypeId || (client.customerTypeId || client.groupId) === customerTypeId,
  );
}

export function sortClientRows(clients: Client[], clientGroups: ClientGroup[]): Client[] {
  const typeName = (client: Client) =>
    clientGroups.find((group) => group.id === (client.customerTypeId || client.groupId))?.name ||
    "未设置客户类型";
  return [...clients].sort((a, b) => {
    const left = [
      a.province || "未设置省份",
      a.city || "未设置地市",
      a.district || "未设置区县",
      typeName(a),
      a.company || a.name,
    ];
    const right = [
      b.province || "未设置省份",
      b.city || "未设置地市",
      b.district || "未设置区县",
      typeName(b),
      b.company || b.name,
    ];
    for (let index = 0; index < left.length; index += 1) {
      const difference = compareTextLength(left[index], right[index]);
      if (difference) return difference;
    }
    return a.id.localeCompare(b.id);
  });
}
