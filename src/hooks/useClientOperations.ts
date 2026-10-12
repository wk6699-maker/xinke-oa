import type { Dispatch, SetStateAction } from "react";
import type { ApiFetch } from "../services/moduleSyncQueue";
import type { Client, RecordItem, PaymentItem, CostItem, CustomerInfo } from "../types/domain";

type ClientForm = Pick<Client, "name" | "company" | "phone" | "email" | "startDate" | "endDate" | "province" | "city" | "district" | "customerTypeId" | "groupId" | "subgroupId">;

export function normalizeClientCompanyName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function useClientOperations({
  clients, records, payments, costs, clientModal, formClient, canCreateClient, canEditClient, canDeleteClient,
  setClients, setRecords, setPayments, setCosts, setCustomerInfos, setSelectedId, setClientModal,
  apiFetch, confirmAction, recordAudit, notify,
}: {
  clients: Client[]; records: RecordItem[]; payments: PaymentItem[]; costs: CostItem[];
  clientModal: Client | "new" | null; formClient: ClientForm;
  canCreateClient: boolean; canEditClient: boolean; canDeleteClient: boolean;
  setClients: Dispatch<SetStateAction<Client[]>>;
  setRecords: Dispatch<SetStateAction<RecordItem[]>>; setPayments: Dispatch<SetStateAction<PaymentItem[]>>;
  setCosts: Dispatch<SetStateAction<CostItem[]>>; setCustomerInfos: Dispatch<SetStateAction<CustomerInfo[]>>;
  setSelectedId: Dispatch<SetStateAction<string>>;
  setClientModal: Dispatch<SetStateAction<Client | "new" | null>>;
  apiFetch: ApiFetch; confirmAction: (message: string) => boolean;
  recordAudit: (action: "create" | "update" | "delete", entity: string, summary: string, entityId?: string) => void;
  notify: (message: string) => void;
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
    } else if (clientModal) {
      if (!canEditClient) return notify("当前角色没有修改客户权限");
      setClients((current) => current.map((client) => client.id === clientModal.id ? { ...client, ...nextClient } : client));
      recordAudit("update", "客户", `修改客户：${formClient.company}`, clientModal.id);
      notify("客户资料已更新");
    }
    setClientModal(null);
  }

  async function removeClient(id: string) {
    if (!canDeleteClient) {
      notify("当前角色没有删除客户权限");
      return;
    }
    if (!confirmAction("确定删除该客户及其费用明细吗？")) return;
    const client = clients.find((item) => item.id === id);
    const related = [
      ...records.filter((r) => r.clientId === id),
      ...payments.filter((p) => p.clientId === id),
      ...costs.filter((c) => c.clientId === id),
    ];
    const attachments = related.flatMap((item) => item.attachments || []);
    setClients((current) => current.filter((c) => c.id !== id));
    setRecords((current) => current.filter((r) => r.clientId !== id));
    setPayments((current) =>
      current.filter((payment) => payment.clientId !== id),
    );
    setCosts((current) => current.filter((cost) => cost.clientId !== id));
    setCustomerInfos((current) =>
      current.filter((info) => info.clientId !== id),
    );
    setSelectedId((current) => (current === id ? "" : current));
    const deletionResults = await Promise.all(
      attachments.map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit("delete", "客户", `删除客户：${client?.company ?? id}`, id);
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "客户已删除，但部分附件删除失败"
        : "客户已删除",
    );
  }

  return { saveClient, removeClient };
}
