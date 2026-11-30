// 客户目录的过滤与排序（#19 批 6c）：把 App.tsx 内联的 region 过滤、客户类型过滤
// 与多级排序抽成独立 hook，行为不变。
import { useMemo } from "react";
import type { Client, ClientGroup, RegionCatalog } from "../types/domain";
import { compareTextLength, sortTextValues } from "../services/formatters";

export type ClientDirectoryFilters = {
  province: string;
  city: string;
  district: string;
  customerTypeId: string;
};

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
  const {
    cityFilterClients,
    districtFilterClients,
    typeFilterClients,
    regionProvinceOptions,
    regionCityOptions,
    regionDistrictOptions,
    regionTypeOptions,
  } = useMemo(() => {
    const cityClients = clients.filter(
      (client) => !regionFilters.province || client.province === regionFilters.province,
    );
    const districtClients = cityClients.filter(
      (client) => !regionFilters.city || client.city === regionFilters.city,
    );
    const typeClients = districtClients.filter(
      (client) => !regionFilters.district || client.district === regionFilters.district,
    );
    const uniqueValues = (values: Array<string | undefined>) =>
      sortTextValues([...new Set(values.filter((value): value is string => Boolean(value)))]);

    const availableTypes = new Set(
      typeClients.map((client) => client.customerTypeId || client.groupId),
    );

    return {
      cityFilterClients: cityClients,
      districtFilterClients: districtClients,
      typeFilterClients: typeClients,
      regionProvinceOptions: uniqueValues([
        ...Object.keys(regionCatalog),
        ...clients.map((client) => client.province),
      ]),
      regionCityOptions: uniqueValues([
        ...Object.keys(regionCatalog[regionFilters.province] || {}),
        ...cityClients.map((client) => client.city),
      ]),
      regionDistrictOptions: uniqueValues([
        ...(regionCatalog[regionFilters.province]?.[regionFilters.city] || []),
        ...districtClients.map((client) => client.district),
      ]),
      regionTypeOptions: clientGroups
        .filter((type) => availableTypes.has(type.id))
        .sort((a, b) => compareTextLength(a.name, b.name)),
    };
  }, [clients, regionFilters, regionCatalog, clientGroups]);

  const filteredClients = typeFilterClients.filter(
    (client) =>
      !regionFilters.customerTypeId ||
      (client.customerTypeId || client.groupId) === regionFilters.customerTypeId,
  );

  const sortedClientRows = useMemo(() => {
    const typeName = (client: Client) =>
      clientGroups.find((group) => group.id === (client.customerTypeId || client.groupId))?.name ||
      "未设置客户类型";
    return [...filteredClients].sort((a, b) => {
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
  }, [filteredClients, clientGroups]);

  return {
    cityFilterClients,
    districtFilterClients,
    typeFilterClients,
    filteredClients,
    sortedClientRows,
    regionProvinceOptions,
    regionCityOptions,
    regionDistrictOptions,
    regionTypeOptions,
  };
}
