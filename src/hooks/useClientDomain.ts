/**
 * 客户目录域：客户弹窗与表单、客户类型与二级分类维护、地区目录编辑，以及运维资料的增删改；客户增删命令委托 useClientOperations。
 */
import { useRef, useState } from "react";
import type { ChangeEvent, Dispatch, RefObject, SetStateAction } from "react";
import type {
  Attachment,
  AuditAction,
  Client,
  ClientGroup,
  ClientSubgroup,
  CustomerInfo,
  PendingAttachment,
  RegionCatalog,
  RegionLevel,
} from "../types/domain";
import { defaultCity, defaultDistrict, defaultProvince } from "../services/regionDefaults";
import {
  collectPendingAttachments,
  uploadAttachment,
} from "../services/attachments";
import { apiFetch } from "../services/apiClient";
import { useClientOperations, type ClientForm } from "./useClientOperations";

export type ClientDomainSession = {
  id: string;
  name?: string;
  username: string;
};

export type ClientDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  deleteOnServer: (id: string) => Promise<{ cleanupPending: boolean }>;
  onCreated: (client: Client) => void;
  getSelected: () => Client | undefined;
  getSession: () => ClientDomainSession | null;
  getCustomerInfos: () => CustomerInfo[];
};

export type ClientDomainDeps = {
  clients: Client[];
  clientGroups: ClientGroup[];
  clientSubgroups: ClientSubgroup[];
  setClients: Dispatch<SetStateAction<Client[]>>;
  setClientGroups: Dispatch<SetStateAction<ClientGroup[]>>;
  setClientSubgroups: Dispatch<SetStateAction<ClientSubgroup[]>>;
  setRegionCatalog: Dispatch<SetStateAction<RegionCatalog>>;
  regionCatalog: RegionCatalog;
  setCustomerInfos: Dispatch<SetStateAction<CustomerInfo[]>>;
  setSelectedId: Dispatch<SetStateAction<string>>;
  canCreateClient: boolean;
  canEditClient: boolean;
  canDeleteClient: boolean;
  canManageClientGroups: boolean;
  canManageClientProvince: boolean;
  canManageClientCity: boolean;
  canManageClientDistrict: boolean;
  callbacks: RefObject<ClientDomainCallbacks>;
};

/**
 * 客户目录域：客户编辑弹窗、分组/二级分类、地区目录，以及客户增删命令。
 * 依赖项一律由调用方注入；跨域副作用（notify/审计/服务端删除）经 ref 惰性调用，
 * 因为这些 setter 在 App 组件树里定义在本 hook 之后。
 */
export function useClientDomain({
  clients,
  clientGroups,
  clientSubgroups,
  setClients,
  setClientGroups,
  setClientSubgroups,
  setRegionCatalog,
  regionCatalog,
  setCustomerInfos,
  setSelectedId,
  canCreateClient,
  canEditClient,
  canDeleteClient,
  canManageClientGroups,
  canManageClientProvince,
  canManageClientCity,
  canManageClientDistrict,
  callbacks,
}: ClientDomainDeps) {
  const [regionFilters, setRegionFilters] = useState({
    province: "",
    city: "",
    district: "",
    customerTypeId: "",
  });
  const [clientModal, setClientModal] = useState<Client | "new" | null>(null);
  const [regionManager, setRegionManager] = useState<{
    level: RegionLevel;
    province: string;
    city: string;
  } | null>(null);
  const [regionName, setRegionName] = useState("");
  const [editingRegionName, setEditingRegionName] = useState<string | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [clientDirectoryCollapsed, setClientDirectoryCollapsed] = useState(true);
  const [clientPageSize, setClientPageSize] = useState(10);
  const [clientPage, setClientPage] = useState(1);
  const [formClient, setFormClient] = useState<ClientForm>({
    name: "",
    company: "",
    phone: "",
    email: "",
    startDate: "",
    endDate: "",
    province: defaultProvince,
    city: defaultCity,
    district: defaultDistrict,
    customerTypeId: "g1",
    groupId: "g1",
    subgroupId: "",
  });
  const [groupName, setGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [subgroupName, setSubgroupName] = useState("");
  const [subgroupParentId, setSubgroupParentId] = useState<string | null>(null);
  const [editingSubgroupId, setEditingSubgroupId] = useState<string | null>(null);
  const [customerInfoModal, setCustomerInfoModal] = useState(false);
  const [editingCustomerInfoId, setEditingCustomerInfoId] = useState<string | null>(null);
  const [formCustomerInfo, setFormCustomerInfo] = useState({ name: "", note: "" });
  const [infoAttachments, setInfoAttachments] = useState<Attachment[]>([]);
  const [infoPendingAttachments, setInfoPendingAttachments] = useState<PendingAttachment[]>([]);
  const infoUploadIds = useRef(new Set<string>());
  const infoPendingIds = useRef(new Set<string>());

  const canManageRegionLevel = (level: RegionLevel) =>
    level === "province"
      ? canManageClientProvince
      : level === "city"
        ? canManageClientCity
        : canManageClientDistrict;

  const { saveClient, removeClient } = useClientOperations({
    clients,
    clientModal,
    formClient,
    canCreateClient,
    canEditClient,
    canDeleteClient,
    setClients,
    setSelectedId,
    setClientModal,
    deleteOnServer: (id) => callbacks.current.deleteOnServer(id),
    confirmAction: (message) => window.confirm(message),
    recordAudit: (action, entity, summary, entityId) => callbacks.current.recordAudit(action, entity, summary, entityId),
    notify: (message) => callbacks.current.notify(message),
    onCreated: (client) => callbacks.current.onCreated(client),
  });

  function openClient(c: Client | "new") {
    if (c === "new" ? !canCreateClient : !canEditClient) {
      callbacks.current.notify("当前角色没有此操作权限");
      return;
    }
    const customerTypeId =
      c === "new" ? (clientGroups[0]?.id ?? "") : c.customerTypeId || c.groupId;
    setClientModal(c);
    setFormClient(
      c === "new"
        ? {
            name: "",
            company: "",
            phone: "",
            email: "",
            startDate: "",
            endDate: "",
            province: defaultProvince,
            city: defaultCity,
            district: defaultDistrict,
            customerTypeId,
            groupId: customerTypeId,
            subgroupId: "",
          }
        : {
            name: c.name,
            company: c.company,
            phone: c.phone,
            email: c.email,
            startDate: c.startDate,
            endDate: c.endDate,
            province: c.province || "",
            city: c.city || "",
            district: c.district || "",
            customerTypeId,
            groupId: customerTypeId,
            subgroupId: c.subgroupId || "",
          },
    );
  }

  function addGroup() {
    if (!canManageClientGroups) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    const name = groupName.trim();
    if (!name || clientGroups.some((group) => group.name === name)) return;
    const id = "g" + Date.now();
    setClientGroups((current) =>
      current.some((group) => group.name === name)
        ? current
        : [...current, { id, name }],
    );
    setGroupName("");
    callbacks.current.recordAudit("create", "客户分组", `新增分组：${name}`, id);
    callbacks.current.notify("客户分组已添加");
  }

  function saveGroupEdit() {
    if (!canManageClientGroups) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    const name = groupName.trim();
    if (
      !editingGroupId ||
      !name ||
      clientGroups.some(
        (group) => group.id !== editingGroupId && group.name === name,
      )
    )
      return;
    setClientGroups((current) =>
      current.map((group) =>
        group.id === editingGroupId ? { ...group, name } : group,
      ),
    );
    setGroupName("");
    callbacks.current.recordAudit("update", "客户分组", `修改分组：${name}`, editingGroupId);
    setEditingGroupId(null);
    callbacks.current.notify("客户分组已更新");
  }

  function openGroupManager() {
    if (!canManageClientGroups) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    setEditingGroupId(null);
    setGroupName("");
    setGroupModalOpen(true);
  }

  function removeGroup(id: string) {
    if (!canManageClientGroups) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    if (clients.some((client) => client.groupId === id)) {
      callbacks.current.notify("该分组有客户信息，不能删除");
      return;
    }
    if (clientSubgroups.some((subgroup) => subgroup.groupId === id)) {
      callbacks.current.notify("该分组有二级分类，不能删除");
      return;
    }
    if (!confirm("确定删除该客户分类吗？")) return;
    const name = clientGroups.find((group) => group.id === id)?.name ?? id;
    setClientGroups((current) => current.filter((group) => group.id !== id));
    if (editingGroupId === id) {
      setEditingGroupId(null);
      setGroupName("");
    }
    callbacks.current.recordAudit("delete", "客户分组", `删除分组：${name}`, id);
    callbacks.current.notify("客户分组已删除");
  }

  function openSubgroupEditor(groupId: string, subgroup?: ClientSubgroup) {
    setSubgroupParentId(groupId);
    setEditingSubgroupId(subgroup?.id ?? null);
    setSubgroupName(subgroup?.name ?? "");
  }

  function saveSubgroup() {
    if (!canManageClientGroups || !subgroupParentId) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    const name = subgroupName.trim();
    if (
      !name ||
      clientSubgroups.some(
        (subgroup) =>
          subgroup.groupId === subgroupParentId &&
          subgroup.id !== editingSubgroupId &&
          subgroup.name === name,
      )
    ) {
      callbacks.current.notify("请输入不重复的二级分类名称");
      return;
    }
    if (editingSubgroupId) {
      setClientSubgroups((current) =>
        current.map((subgroup) =>
          subgroup.id === editingSubgroupId ? { ...subgroup, name } : subgroup,
        ),
      );
      callbacks.current.recordAudit(
        "update",
        "客户二级分类",
        `修改二级分类：${name}`,
        editingSubgroupId,
      );
      callbacks.current.notify("二级分类已更新");
    } else {
      const id = "sg" + Date.now();
      setClientSubgroups((current) => [
        ...current,
        { id, groupId: subgroupParentId, name },
      ]);
      callbacks.current.recordAudit("create", "客户二级分类", `新增二级分类：${name}`, id);
      callbacks.current.notify("二级分类已添加");
    }
    setSubgroupName("");
    setSubgroupParentId(null);
    setEditingSubgroupId(null);
  }

  function moveSubgroup(id: string, direction: -1 | 1) {
    if (!canManageClientGroups) return;
    setClientSubgroups((current) => {
      const item = current.find((subgroup) => subgroup.id === id);
      if (!item) return current;
      const positions = current
        .map((subgroup, index) =>
          subgroup.groupId === item.groupId ? index : -1,
        )
        .filter((index) => index >= 0);
      const index = positions.findIndex(
        (position) => current[position].id === id,
      );
      const target = index + direction;
      if (index < 0 || target < 0 || target >= positions.length) return current;
      const next = [...current];
      [next[positions[index]], next[positions[target]]] = [
        next[positions[target]],
        next[positions[index]],
      ];
      return next;
    });
    callbacks.current.recordAudit(
      "update",
      "客户二级分类",
      `调整二级分类排序：${clientSubgroups.find((item) => item.id === id)?.name ?? id}`,
      id,
    );
  }

  function removeSubgroup(subgroup: ClientSubgroup) {
    if (!canManageClientGroups) {
      callbacks.current.notify("当前角色没有分组管理权限");
      return;
    }
    if (clients.some((client) => client.subgroupId === subgroup.id)) {
      callbacks.current.notify("该二级分类有客户信息，不能删除");
      return;
    }
    if (!confirm(`确定删除二级分类“${subgroup.name}”吗？`)) return;
    setClientSubgroups((current) =>
      current.filter((item) => item.id !== subgroup.id),
    );
    if (editingSubgroupId === subgroup.id) {
      setSubgroupName("");
      setSubgroupParentId(null);
      setEditingSubgroupId(null);
    }
    callbacks.current.recordAudit(
      "delete",
      "客户二级分类",
      `删除二级分类：${subgroup.name}`,
      subgroup.id,
    );
    callbacks.current.notify("二级分类已删除");
  }

  const regionLevelLabels: Record<RegionLevel, string> = {
    province: "省份/直辖市",
    city: "地市",
    district: "区/县",
  };

  function openRegionManager(level: RegionLevel) {
    if (!canManageRegionLevel(level)) {
      callbacks.current.notify(`当前角色没有${regionLevelLabels[level]}分类管理权限`);
      return;
    }
    const province =
      regionFilters.province || Object.keys(regionCatalog)[0] || "";
    const city =
      regionFilters.city || Object.keys(regionCatalog[province] || {})[0] || "";
    setRegionManager({ level, province, city });
    setRegionName("");
    setEditingRegionName(null);
  }

  function getManagedRegionItems(
    manager: { level: RegionLevel; province: string; city: string } | null,
  ) {
    if (!manager) return [];
    if (manager.level === "province") return Object.keys(regionCatalog);
    if (manager.level === "city")
      return Object.keys(regionCatalog[manager.province] || {});
    return regionCatalog[manager.province]?.[manager.city] || [];
  }

  function updateRegionManagerParent(
    field: "province" | "city",
    value: string,
  ) {
    if (!regionManager) return;
    if (field === "province") {
      setRegionManager({
        ...regionManager,
        province: value,
        city: Object.keys(regionCatalog[value] || {})[0] || "",
      });
    } else {
      setRegionManager({ ...regionManager, city: value });
    }
    setRegionName("");
    setEditingRegionName(null);
  }

  function saveRegionCategory() {
    if (!regionManager || !canManageRegionLevel(regionManager.level)) return;
    const name = regionName.trim();
    if (!name) {
      callbacks.current.notify(`请输入${regionLevelLabels[regionManager.level]}名称`);
      return;
    }
    const items = getManagedRegionItems(regionManager);
    if (items.some((item) => item !== editingRegionName && item === name)) {
      callbacks.current.notify("分类名称已存在");
      return;
    }
    const oldName = editingRegionName;
    setRegionCatalog((current) => {
      const next = JSON.parse(JSON.stringify(current)) as RegionCatalog;
      if (regionManager.level === "province") {
        if (oldName) {
          next[name] = next[oldName] || {};
          delete next[oldName];
        } else next[name] = {};
      } else if (regionManager.level === "city") {
        next[regionManager.province] = {
          ...(next[regionManager.province] || {}),
        };
        if (oldName) {
          next[regionManager.province][name] =
            next[regionManager.province][oldName] || [];
          delete next[regionManager.province][oldName];
        } else next[regionManager.province][name] = [];
      } else {
        next[regionManager.province] = {
          ...(next[regionManager.province] || {}),
        };
        next[regionManager.province][regionManager.city] = [
          ...(next[regionManager.province][regionManager.city] || []),
        ];
        if (oldName)
          next[regionManager.province][regionManager.city] = next[
            regionManager.province
          ][regionManager.city].map((item) => (item === oldName ? name : item));
        else next[regionManager.province][regionManager.city].push(name);
      }
      return next;
    });
    if (oldName) {
      const managedProvince = regionManager.province;
      const managedCity = regionManager.city;
      setClients((current) =>
        current.map((client) => {
          const matches =
            regionManager.level === "province"
              ? client.province === oldName
              : regionManager.level === "city"
                ? client.province === managedProvince && client.city === oldName
                : client.province === managedProvince &&
                  client.city === managedCity &&
                  client.district === oldName;
          return matches
            ? {
                ...client,
                ...(regionManager.level === "province"
                  ? { province: name }
                  : regionManager.level === "city"
                    ? { city: name }
                    : { district: name }),
              }
            : client;
        }),
      );
      setRegionFilters((current) => ({
        ...current,
        ...(regionManager.level === "province" && current.province === oldName
          ? { province: name, city: "", district: "" }
          : {}),
        ...(regionManager.level === "city" &&
        current.province === managedProvince &&
        current.city === oldName
          ? { city: name, district: "" }
          : {}),
        ...(regionManager.level === "district" &&
        current.province === managedProvince &&
        current.city === managedCity &&
        current.district === oldName
          ? { district: name }
          : {}),
      }));
      setRegionManager((current) => {
        if (!current) return current;
        if (
          regionManager.level === "city" &&
          current.level === "city" &&
          current.province === managedProvince &&
          current.city === oldName
        )
          return { ...current, city: name };
        if (
          regionManager.level === "province" &&
          current.level === "province" &&
          current.province === oldName
        )
          return { ...current, province: name };
        return current;
      });
      callbacks.current.notify(`${regionLevelLabels[regionManager.level]}已修改`);
    } else callbacks.current.notify(`${regionLevelLabels[regionManager.level]}已添加`);
    setRegionName("");
    setEditingRegionName(null);
  }

  function removeRegionCategory(name: string) {
    if (!regionManager || !canManageRegionLevel(regionManager.level)) return;
    const inUse = clients.some((client) =>
      regionManager.level === "province"
        ? client.province === name
        : regionManager.level === "city"
          ? client.province === regionManager.province && client.city === name
          : client.province === regionManager.province &&
            client.city === regionManager.city &&
            client.district === name,
    );
    if (inUse) {
      callbacks.current.notify("该地区分类已有客户使用，不能删除");
      return;
    }
    if (
      !confirm(`确定删除${regionLevelLabels[regionManager.level]}“${name}”吗？`)
    )
      return;
    setRegionCatalog((current) => {
      const next = JSON.parse(JSON.stringify(current)) as RegionCatalog;
      if (regionManager.level === "province") delete next[name];
      else if (regionManager.level === "city") {
        if (next[regionManager.province])
          delete next[regionManager.province][name];
      } else if (next[regionManager.province]?.[regionManager.city])
        next[regionManager.province][regionManager.city] = next[
          regionManager.province
        ][regionManager.city].filter((item) => item !== name);
      return next;
    });
    if (editingRegionName === name) {
      setEditingRegionName(null);
      setRegionName("");
    }
    callbacks.current.notify(`${regionLevelLabels[regionManager.level]}已删除`);
  }

  function openCustomerInfoModal() {
    setInfoAttachments([]);
    setInfoPendingAttachments([]);
    setEditingCustomerInfoId(null);
    setFormCustomerInfo({ name: "", note: "" });
    setCustomerInfoModal(true);
  }

  function openCustomerInfoEdit(info: CustomerInfo) {
    setInfoAttachments(info.attachments || []);
    setInfoPendingAttachments([]);
    setEditingCustomerInfoId(info.id);
    setFormCustomerInfo({ name: info.name, note: info.note });
    setCustomerInfoModal(true);
  }

  function closeCustomerInfoModal() {
    infoPendingIds.current.clear();
    infoPendingAttachments.forEach((item) =>
      URL.revokeObjectURL(item.previewUrl),
    );
    for (const id of infoUploadIds.current) {
      void apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }).catch(() => null);
    }
    infoUploadIds.current.clear();
    setInfoPendingAttachments([]);
    setInfoAttachments([]);
    setCustomerInfoModal(false);
    setEditingCustomerInfoId(null);
  }

  function handleInfoAttachments(event: ChangeEvent<HTMLInputElement>) {
    const pending = collectPendingAttachments(
      event,
      [...infoAttachments, ...infoPendingAttachments],
      (message) => callbacks.current.notify(message),
    );
    pending.forEach((item) => infoPendingIds.current.add(item.id));
    setInfoPendingAttachments((current) => [...current, ...pending]);
    pending.forEach(async (item) => {
      try {
        const uploaded = await uploadAttachment(item.file, (progress) => {
          setInfoPendingAttachments((current) =>
            current.map((file) =>
              file.id === item.id ? { ...file, progress } : file,
            ),
          );
        });
        if (!infoPendingIds.current.delete(item.id)) {
          await apiFetch(`/api/uploads/${encodeURIComponent(uploaded.id)}`, {
            method: "DELETE",
          }).catch(() => null);
          return;
        }
        infoUploadIds.current.add(uploaded.id);
        setInfoAttachments((current) => [...current, uploaded]);
        setInfoPendingAttachments((current) =>
          current.filter((file) => file.id !== item.id),
        );
      } catch (error) {
        setInfoPendingAttachments((current) =>
          current.map((file) =>
            file.id === item.id
              ? {
                  ...file,
                  status: "error",
                  error: error instanceof Error ? error.message : "上传失败",
                }
              : file,
          ),
        );
      } finally {
        URL.revokeObjectURL(item.previewUrl);
      }
    });
  }

  function saveCustomerInfo() {
    const session = callbacks.current.getSession();
    if (!session) return;
    if (infoPendingAttachments.length) {
      callbacks.current.notify("请等待附件上传完成，或移除上传失败的附件");
      return;
    }
    const selected = callbacks.current.getSelected();
    if (!selected || !formCustomerInfo.name.trim()) {
      callbacks.current.notify("请填写运维资料名称");
      return;
    }
    // 只快照操作者身份，不盖 `operatorUpdatedAt`：那是服务端所有权字段，
    // 由 `server/record-operators.mjs` 落盘时权威赋值（票 #19）。
    const details = {
      name: formCustomerInfo.name.trim(),
      note: formCustomerInfo.note.trim(),
      attachments: infoAttachments,
      operatorId: session.id,
      operatorName: session.name || session.username,
    };
    if (editingCustomerInfoId) {
      setCustomerInfos((current) =>
        current.map((info) =>
          info.id === editingCustomerInfoId ? { ...info, ...details } : info,
        ),
      );
      callbacks.current.recordAudit(
        "update",
        "运维资料",
        `修改运维资料：${selected.company}，${details.name}`,
        editingCustomerInfoId,
      );
      callbacks.current.notify("运维资料已更新");
    } else {
      const id = "ci" + Date.now();
      setCustomerInfos((current) => [
        { id, clientId: selected.id, ...details },
        ...current,
      ]);
      callbacks.current.recordAudit(
        "create",
        "运维资料",
        `新增运维资料：${selected.company}，${details.name}`,
        id,
      );
      callbacks.current.notify("运维资料已添加");
    }
    infoUploadIds.current.clear();
    setCustomerInfoModal(false);
    setEditingCustomerInfoId(null);
  }

  function removeCustomerInfo(id: string) {
    if (!window.confirm("确定删除这条运维资料吗？")) return;
    const info = callbacks.current
      .getCustomerInfos()
      .find((item) => item.id === id);
    const selected = callbacks.current.getSelected();
    setCustomerInfos((current) => current.filter((item) => item.id !== id));
    callbacks.current.recordAudit(
      "delete",
      "运维资料",
      `删除运维资料：${selected?.company ?? ""}，${info?.name ?? id}`,
      id,
    );
    callbacks.current.notify("运维资料已删除");
  }

  return {
    regionFilters,
    setRegionFilters,
    clientModal,
    setClientModal,
    regionManager,
    setRegionManager,
    regionName,
    setRegionName,
    editingRegionName,
    setEditingRegionName,
    groupModalOpen,
    setGroupModalOpen,
    clientDirectoryCollapsed,
    setClientDirectoryCollapsed,
    clientPageSize,
    setClientPageSize,
    clientPage,
    setClientPage,
    formClient,
    setFormClient,
    groupName,
    setGroupName,
    editingGroupId,
    setEditingGroupId,
    subgroupName,
    setSubgroupName,
    subgroupParentId,
    setSubgroupParentId,
    editingSubgroupId,
    setEditingSubgroupId,
    canManageRegionLevel,
    regionLevelLabels,
    saveClient,
    removeClient,
    openClient,
    addGroup,
    saveGroupEdit,
    openGroupManager,
    removeGroup,
    openSubgroupEditor,
    saveSubgroup,
    moveSubgroup,
    removeSubgroup,
    openRegionManager,
    getManagedRegionItems,
    updateRegionManagerParent,
    saveRegionCategory,
    removeRegionCategory,
    customerInfoModal,
    setCustomerInfoModal,
    editingCustomerInfoId,
    setEditingCustomerInfoId,
    formCustomerInfo,
    setFormCustomerInfo,
    infoAttachments,
    setInfoAttachments,
    infoPendingAttachments,
    setInfoPendingAttachments,
    infoUploadIds,
    infoPendingIds,
    openCustomerInfoModal,
    openCustomerInfoEdit,
    closeCustomerInfoModal,
    handleInfoAttachments,
    saveCustomerInfo,
    removeCustomerInfo,
  };
}
