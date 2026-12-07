/**
 * 客户档案命令：表单校验（公司名去重、起止日期顺序）、新增/修改/删除客户，并记录操作日志、回写选中客户。
 */
import type { Dispatch, SetStateAction } from "react";
import type { Client } from "../types/domain";

export type ClientForm = Pick<Client, "name" | "company" | "phone" | "email" | "startDate" | "endDate" | "customerTypeId" | "groupId" | "subgroupId"> & {
  province: string;
  city: string;
  district: string;
};

export function normalizeClientCompanyName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function useClientOperations({
  clients, clientModal, formClient, canCreateClient, canEditClient, canDeleteClient,
  setClients, setSelectedId, setClientModal,
  deleteOnServer, confirmAction, recordAudit, notify, onCreated,
}: {
  clients: Client[];
  clientModal: Client | "new" | null; formClient: ClientForm;
  canCreateClient: boolean; canEditClient: boolean; canDeleteClient: boolean;
  setClients: Dispatch<SetStateAction<Client[]>>; setSelectedId: Dispatch<SetStateAction<string>>;
  setClientModal: Dispatch<SetStateAction<Client | "new" | null>>;
  confirmAction: (message: string) => boolean;
  deleteOnServer: (id: string) => Promise<{ cleanupPending: boolean }>;
  recordAudit: (action: "create" | "update" | "delete", entity: string, summary: string, entityId?: string) => void;
  notify: (message: string) => void;
  onCreated?: (client: Client) => void;
}) {
  function saveClient() {
    const company = formClient.company.trim().replace(/\s+/g, " ");
    if (!formClient.name.trim() || !company) return notify("请填写公司名称和客户姓名");
    if (!formClient.customerTypeId) return notify("请选择客户类型");
    if (formClient.startDate && formClient.endDate && formClient.endDate < formClient.startDate) {
      return notify("结束时间不能早于开始时间");
    }
    const editingId = clientModal === "new" ? "" : clientModal?.id;
    if (clients.some((client) => client.id !== editingId && normalizeClientCompanyName(client.company || "") === normalizeClientCompanyName(company))) {
      return notify("公司名称已存在，请勿重复添加");
    }
    const nextClient = { ...formClient, company, groupId: formClient.customerTypeId, customerTypeId: formClient.customerTypeId };
    if (clientModal === "new") {
      if (!canCreateClient) return notify("当前角色没有添加客户权限");
      const id = "c" + Date.now();
      setClients((current) => [{ id, ...nextClient, createdAt: new Date().toISOString() }, ...current]);
      setSelectedId(id);
      recordAudit("create", "客户", `新增客户：${formClient.company}`, id);
      notify("客户已添加");
      onCreated?.({ id, ...nextClient, createdAt: new Date().toISOString() });
    } else if (clientModal) {
      if (!canEditClient) return notify("当前角色没有修改客户权限");
      setClients((current) => current.map((client) => client.id === clientModal.id ? { ...client, ...nextClient } : client));
      recordAudit("update", "客户", `修改客户：${formClient.company}`, clientModal.id);
      notify("客户资料已更新");
    }
    setClientModal(null);
  }

  async function removeClient(id: string) {
    if (!canDeleteClient) return notify("当前角色没有删除客户权限");
    if (!confirmAction("确定删除该客户及关联费用、回款、成本和运维资料吗？库存关联业务会阻止删除。")) return;
    try {
      const result = await deleteOnServer(id);
      setSelectedId((current) => current === id ? "" : current);
      notify(result.cleanupPending ? "客户已删除，部分附件待清理" : "客户已删除");
    } catch (error) {
      notify(error instanceof Error ? error.message : "客户删除失败，请重试");
    }
  }

  return { saveClient, removeClient };
}
