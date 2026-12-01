/**
 * 客户目录面板：按地区、客户类型筛选并搜索客户，展示客户列表与分页，提供查看、编辑、删除和新增客户的入口。
 */
import { ChevronDown, ChevronRight, Edit3, Plus, Search, Settings, Trash2 } from "lucide-react";
import { DashboardPagination } from "./Common";
import type { Client, ClientGroup, RegionLevel } from "../types/domain";

export type RegionFilters = {
  province: string;
  city: string;
  district: string;
  customerTypeId: string;
};

export default function CustomerDirectoryPanel({
  collapsed,
  onToggleCollapsed,
  search,
  onSearchChange,
  clientCount,
  canCreateClient,
  onCreateClient,
  filters,
  onFiltersChange,
  provinceOptions,
  cityOptions,
  districtOptions,
  typeOptions,
  canManageRegionLevel,
  onOpenRegionManager,
  canManageClientGroups,
  onOpenGroupManager,
  entries,
  clientGroups,
  canEditClient,
  canDeleteClient,
  deletingCustomer,
  onOpenClient,
  onRemoveClient,
  onSelectClient,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  clientCount: number;
  canCreateClient: boolean;
  onCreateClient: () => void;
  filters: RegionFilters;
  onFiltersChange: (next: RegionFilters) => void;
  provinceOptions: string[];
  cityOptions: string[];
  districtOptions: string[];
  typeOptions: Array<{ id: string; name: string }>;
  canManageRegionLevel: (level: RegionLevel) => boolean;
  onOpenRegionManager: (level: RegionLevel) => void;
  canManageClientGroups: boolean;
  onOpenGroupManager: () => void;
  entries: Client[];
  clientGroups: ClientGroup[];
  canEditClient: boolean;
  canDeleteClient: boolean;
  deletingCustomer: boolean;
  onOpenClient: (client: Client) => void;
  onRemoveClient: (id: string) => void;
  onSelectClient: (client: Client) => void;
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const updateRegionFilter = (
    key: keyof RegionFilters,
    value: string,
  ) => {
    if (key === "province")
      onFiltersChange({
        province: value,
        city: "",
        district: "",
        customerTypeId: "",
      });
    else if (key === "city")
      onFiltersChange({
        ...filters,
        city: value,
        district: "",
        customerTypeId: "",
      });
    else if (key === "district")
      onFiltersChange({
        ...filters,
        district: value,
        customerTypeId: "",
      });
    else
      onFiltersChange({ ...filters, customerTypeId: value });
  };
  const filterSelect = (
    label: string,
    placeholder: string,
    value: string,
    options: string[],
    key: keyof RegionFilters,
    level: RegionLevel,
  ) => (
    <label className="region-filter">
      <span className="region-filter-label">
        <span>{label}</span>
        <button
          type="button"
          className="region-manage-btn"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenRegionManager(level);
          }}
          disabled={!canManageRegionLevel(level)}
          aria-label={`管理${label}分类`}
          title={`管理${label}分类`}
        >
          <Settings size={13} />
        </button>
      </span>
      <select
        value={value}
        onChange={(event) => updateRegionFilter(key, event.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
  const hasRegionFilters = Object.values(filters).some(Boolean);
  return (
    <div className={"client-directory region-directory panel " + (collapsed ? "is-collapsed" : "")}>
      <div className="directory-head directory-filter-head">
        <button
          className="panel-collapse-head"
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
        >
        <div>
          <h3>客户目录</h3>
          <span>按地区与客户类型快速筛选客户</span>
        </div>
        <ChevronDown size={17} />
        </button>
        <div className="search-wrap directory-search">
          <Search size={15} />
          <input
            placeholder="搜索客户、地区或客户类型"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
        <div className="directory-head-actions">
          <button
            className="primary-btn small"
            onClick={onCreateClient}
            disabled={!canCreateClient}
          >
            <Plus size={15} />
            添加客户
          </button>
          <span>{clientCount} 位客户</span>
          <button
            className="text-btn"
            onClick={() =>
              onFiltersChange({
                province: "",
                city: "",
                district: "",
                customerTypeId: "",
              })
            }
            disabled={!hasRegionFilters}
          >
            清除筛选
          </button>
        </div>
      </div>
      <div className="region-filter-bar">
        {filterSelect(
          "省份/直辖市",
          "请选择省份/直辖市",
          filters.province,
          provinceOptions,
          "province",
          "province",
        )}
        {filterSelect(
          "地市",
          "请选择地市",
          filters.city,
          cityOptions,
          "city",
          "city",
        )}
        {filterSelect(
          "区/县",
          "请选择区/县",
          filters.district,
          districtOptions,
          "district",
          "district",
        )}
        <label className="region-filter">
          <span className="region-filter-label">
            <span>客户类型</span>
            <button
              type="button"
              className="region-manage-btn"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpenGroupManager();
              }}
              disabled={!canManageClientGroups}
              aria-label="管理客户类型分类"
              title="管理客户类型分类"
            >
              <Settings size={13} />
            </button>
          </span>
          <select
            value={filters.customerTypeId}
            onChange={(event) =>
              updateRegionFilter("customerTypeId", event.target.value)
            }
          >
            <option value="">请选择客户类型</option>
            {typeOptions.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
        </label>
        <span className="region-filter-count">
          当前显示 {clientCount} 位
        </span>
      </div>
      <div className="region-client-grid">
        {entries.map((client) => {
          const type =
            clientGroups.find(
              (group) =>
                group.id === (client.customerTypeId || client.groupId),
            )?.name || "未设置客户类型";
          return (
            <div className="directory-client" key={client.id}>
              <button
                className="directory-client-main"
                onClick={() => onSelectClient(client)}
              >
                <span className="client-avatar">
                  {client.name.slice(0, 1)}
                </span>
                <span>
                  <strong>{client.company}</strong>
                  <small>
                    {client.name} · {client.phone || "未设置电话"}
                  </small>
                  <small>
                    {client.province || "未设置省份"} ·{" "}
                    {client.city || "未设置地市"} ·{" "}
                    {client.district || "未设置区县"} · {type}
                  </small>
                </span>
              </button>
              <div className="directory-client-actions">
                <button
                  className="icon-btn"
                  onClick={() => onSelectClient(client)}
                  aria-label={`查看${client.name}`}
                  title="查看客户详情"
                >
                  <ChevronRight size={15} />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => onOpenClient(client)}
                  disabled={!canEditClient}
                  aria-label={`编辑${client.name}`}
                  title="编辑客户"
                >
                  <Edit3 size={15} />
                </button>
                <button
                  className="icon-btn danger"
                  onClick={() => onRemoveClient(client.id)}
                  disabled={!canDeleteClient || deletingCustomer}
                  data-deletion-pending={canDeleteClient && deletingCustomer || undefined}
                  aria-label={`删除${client.name}`}
                  title="删除客户"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          );
        })}
        {!clientCount && <div className="empty">暂无匹配客户</div>}
      </div>
      <DashboardPagination
        total={clientCount}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
