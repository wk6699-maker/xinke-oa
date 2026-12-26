/**
 * 客户成本域：成本弹窗与表单、成本付款命令、发票来源与上下游选择、附件上传，以及成本删除。
 */
import { useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import type { ChangeEvent, Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { invoiceRequirement } from "../../shared/invoice-model.mjs";
import type {
  Attachment,
  AuditAction,
  Client,
  CostItem,
  PendingAttachment,
  RecordItem,
  User,
} from "../types/domain";
import type { FundsAccountsData } from "../types/funds";
import type { CostPaymentCommand } from "../types/costPayment";
import type { BusinessInvoiceSource } from "../services/businessInvoiceSources";
import { apiFetch } from "../services/apiClient";
import { costInvoiceSupplierId } from "../services/costInvoiceSupplier";
import { accountPaymentMethod } from "../services/paymentMethods";
import { money, toLocalDateTimeInputValue } from "../services/formatters";
import { costHasPostedPayment } from "../services/costPaymentSummary";

/** 成本弹窗的表单草稿。 */
export type CostDraft = {
  invoiceStatus: string;
  invoiceSupplierId: string;
  /** 新手工成本归属的客户；客户成本页签固定为当前客户，上下游结算入口需用户选择。 */
  clientId: string;
  docId: string;
  supplier: string;
  reimburser: string;
  costType: string;
  amount: string;
  paymentStatus: "paid" | "unpaid" | "";
  note: string;
  createdAt: string;
};

type CostSyncPort = {
  payCosts: (command: CostPaymentCommand) => Promise<unknown>;
};

type CostOperationsPort = {
  addCost: (cost: CostItem) => void;
  updateCost: (id: string, changes: Partial<CostItem>) => void;
  removeCost: (id: string) => void;
};

export type AttachmentHelpersPort = {
  collectPendingAttachments: (
    event: ChangeEvent<HTMLInputElement>,
    existingAttachments: Array<Attachment | PendingAttachment>,
  ) => PendingAttachment[];
  uploadSelectedAttachments: (
    attachments: PendingAttachment[],
    setPending: Dispatch<SetStateAction<PendingAttachment[]>>,
    setSaved: Dispatch<SetStateAction<Attachment[]>>,
    newUploadIds: MutableRefObject<Set<string>>,
  ) => void;
};

export type CostDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  getSelected: () => Client | undefined;
  getSelectedRecords: () => RecordItem[];
  getRecords: () => RecordItem[];
  getClients: () => Client[];
  getSelectedCostRecords: () => RecordItem[];
  getSelectedCostItems: () => CostItem[];
  getServerSync: () => CostSyncPort;
  getCostOperations: () => CostOperationsPort;
  getCanEditCostPayment: () => boolean;
  getCanDeleteCost: () => boolean;
  getAttachmentHelpers: () => AttachmentHelpersPort;
};

export type CostDomainDeps = {
  costs: CostItem[];
  suppliers: string[];
  reimbursers: string[];
  costTypes: string[];
  session: User | null;
  costAccountId: string;
  setCostAccountId: Dispatch<SetStateAction<string>>;
  receiptAccounts: FundsAccountsData | null;
  receiptAccountError: string;
  setReceiptAccountRevision: Dispatch<SetStateAction<number>>;
  setSelectedId: Dispatch<SetStateAction<string>>;
  attachmentUploadGeneration: MutableRefObject<number>;
  callbacks: RefObject<CostDomainCallbacks>;
};

export function useCostDomain({
  costs,
  suppliers,
  reimbursers,
  costTypes,
  session,
  costAccountId,
  setCostAccountId,
  receiptAccounts,
  receiptAccountError,
  setReceiptAccountRevision,
  attachmentUploadGeneration,
  callbacks,
}: CostDomainDeps) {
  const costAttachmentInput = useRef<HTMLInputElement | null>(null);
  const costSaveRequest = useRef<CostPaymentCommand | null>(null);
  const costNewUploadIds = useRef<Set<string>>(new Set());

  const [costModal, setCostModal] = useState<CostItem | "new" | null>(null);
  const [directCostPaymentId, setDirectCostPaymentId] = useState<string | null>(null);
  // 票 21：从「查看记录」弹窗的「修改付款记录」进入登记成本付款弹窗的编辑态。
  const [directCostPaymentEditId, setDirectCostPaymentEditId] = useState<string | null>(null);
  const rejectedCostPayment = costModal && costModal !== 'new'
    ? costModal.paymentRecords?.find(payment => payment.paymentReview?.status === 'rejected') : undefined;
  const [businessInvoiceSource, setBusinessInvoiceSource] = useState<BusinessInvoiceSource | null>(null);
  const [paymentInvoiceSources, setPaymentInvoiceSources] = useState<RecordItem[] | null>(null);
  const [invoiceSuppliers, setInvoiceSuppliers] = useState<{ id: string; name: string; archived: boolean }[]>([]);
  const [formCost, setFormCost] = useState<CostDraft>({
    invoiceStatus: "unknown",
    invoiceSupplierId: "",
    clientId: "",
    docId: "",
    supplier: "",
    reimburser: "",
    costType: "",
    amount: "",
    paymentStatus: "unpaid",
    note: "",
    createdAt: "",
  });
  const [pendingCostAttachments, setPendingCostAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedCostAttachments, setSavedCostAttachments] = useState<
    Attachment[]
  >([]);
  const [costAttachmentsToDelete, setCostAttachmentsToDelete] = useState<
    Attachment[]
  >([]);
  const [costSaving, setCostSaving] = useState(false);

  const notify = (message: string) => callbacks.current.notify(message);
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => callbacks.current.recordAudit(action, entity, summary, entityId);
  const getSelected = () => callbacks.current.getSelected();
  const getRecords = () => callbacks.current.getRecords();
  const getClients = () => callbacks.current.getClients();
  const getSelectedRecords = () => callbacks.current.getSelectedRecords();
  const getSelectedCostRecords = () => callbacks.current.getSelectedCostRecords();
  const getSelectedCostItems = () => callbacks.current.getSelectedCostItems();
  const getServerSync = () => callbacks.current.getServerSync();
  const getCostOperations = () => callbacks.current.getCostOperations();
  const getCanEditCostPayment = () => callbacks.current.getCanEditCostPayment();
  const getCanDeleteCost = () => callbacks.current.getCanDeleteCost();
  const collectPendingAttachments = (
    event: ChangeEvent<HTMLInputElement>,
    existingAttachments: Array<Attachment | PendingAttachment>,
  ) => callbacks.current.getAttachmentHelpers().collectPendingAttachments(event, existingAttachments);
  const uploadSelectedAttachments = (
    attachments: PendingAttachment[],
    setPending: Dispatch<SetStateAction<PendingAttachment[]>>,
    setSaved: Dispatch<SetStateAction<Attachment[]>>,
    newUploadIds: MutableRefObject<Set<string>>,
  ) => callbacks.current.getAttachmentHelpers().uploadSelectedAttachments(attachments, setPending, setSaved, newUploadIds);

  function openCostModal(cost: CostItem | "new", docId?: string) {
    if (costSaveRequest.current) { notify('成本保存结果尚未确认，请重试原请求'); return; }
    const rejectedPayment = cost !== 'new' ? cost.paymentRecords?.find(payment => payment.paymentReview?.status === 'rejected') : undefined;
    setCostAccountId(rejectedPayment?.paymentReview?.accountId || '');
    attachmentUploadGeneration.current += 1;
    costNewUploadIds.current.clear();
    if (cost === "new") {
      const client = getSelected();
      setFormCost({
        invoiceStatus: "unknown",
        invoiceSupplierId: "",
        clientId: client?.id ?? "",
        docId:
          docId ??
          getSelectedCostRecords()[0]?.docId ??
          getSelectedRecords()[0]?.docId ??
          "",
        supplier: "",
        reimburser: reimbursers[0] ?? "",
        costType: costTypes[0] ?? "",
        amount: "",
        paymentStatus: "unpaid",
        note: "",
        createdAt: toLocalDateTimeInputValue().slice(0, 10),
      });
      setSavedCostAttachments([]);
    } else {
      setFormCost({
        invoiceStatus: cost.invoiceRequirement?.status === 'required' ? cost.invoiceRequirement.invoiceType || 'required' : cost.invoiceRequirement?.status || "unknown",
        invoiceSupplierId: cost.invoiceSupplierId || "",
        clientId: cost.clientId || getSelected()?.id || "",
        docId: cost.docId,
        supplier: cost.supplier || suppliers[0] || "",
        reimburser: cost.reimburser || reimbursers[0] || "",
        costType: cost.costType || cost.feeTypes?.[0] || costTypes[0] || "",
        amount: String(cost.amount),
        // 票 22：历史手工成本可能没有 paymentStatus，回填成未付款而不是空串。
        paymentStatus: rejectedPayment ? 'paid' : cost.paymentStatus || 'unpaid',
        note: cost.note,
        createdAt: toLocalDateTimeInputValue(cost.createdAt).slice(0, 10),
      });
      setSavedCostAttachments(
        Array.isArray(cost.attachments) ? cost.attachments : [],
      );
    }
    setPendingCostAttachments([]);
    setCostAttachmentsToDelete([]);
    setCostModal(cost);
  }
  function closeCostModal() {
    if (costSaving) return;
    if (costSaveRequest.current) { notify('成本保存结果尚未确认，请重试原请求'); return; }
    attachmentUploadGeneration.current += 1;
    pendingCostAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...costNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    costNewUploadIds.current.clear();
    setPendingCostAttachments([]);
    setSavedCostAttachments([]);
    setCostAttachmentsToDelete([]);
    setCostModal(null);
  }
  function handleCostAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const attachments = collectPendingAttachments(event, [
      ...savedCostAttachments,
      ...pendingCostAttachments,
    ]);
    if (attachments.length) {
      setPendingCostAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingCostAttachments,
        setSavedCostAttachments,
        costNewUploadIds,
      );
    }
  }
  function removePendingCostAttachment(id: string) {
    setPendingCostAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((attachment) => attachment.id !== id);
    });
  }
  function removeSavedCostAttachment(attachment: Attachment) {
    setSavedCostAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setCostAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveCost() {
    const selected = getSelected();
    if (costSaveRequest.current) {
      setCostSaving(true);
      try {
        await getServerSync().payCosts(costSaveRequest.current);
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
        costNewUploadIds.current.clear();
        closeCostModal();
      } catch (error) {
        if ([400, 403, 409].includes((error as { status?: number }).status || 0)) {
          sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
          costSaveRequest.current = null;
          setReceiptAccountRevision(value => value + 1);
        }
        notify(error instanceof Error ? error.message : '保存结果未确认，请重试原请求');
      } finally { setCostSaving(false); }
      return;
    }
    const amount = Number(formCost.amount) || 0;
    const client = selected ?? getClients().find((item) => item.id === formCost.clientId);
    const clientRecords = client ? getRecords().filter((item) => item.clientId === client.id) : [];
    const record = clientRecords.find(
      (item) => item.docId === formCost.docId,
    ) ?? clientRecords[0];
    if (
      !client ||
      !record ||
      !formCost.supplier ||
      !formCost.reimburser ||
      !formCost.costType ||
      amount <= 0 ||
      !formCost.note.trim()
    ) {
      notify("请选择客户、上下游、报销人、费用类型并完整填写成本和备注");
      return;
    }
    if (pendingCostAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    const invoiceSupplierId = costInvoiceSupplierId(formCost.supplier, invoiceSuppliers, costModal && costModal !== 'new' ? costModal : undefined);
    if (invoiceRequirement(formCost.invoiceStatus).status === 'required' && !invoiceSupplierId
      && !(costModal && costModal !== 'new' && costModal.sourceId)) {
      notify('当前上下游未匹配到唯一有效的上下游档案，请先完善上下游资料');
      return;
    }
    if (formCost.paymentStatus !== "unpaid" && !savedCostAttachments.length && !(costModal && costModal !== "new" && costModal.paymentRecords?.some(record => record.attachments.length))) {
      notify("请先添加至少一个附件作为成本凭证");
      return;
    }
    setCostSaving(true);
    try {
      const attachments = [...savedCostAttachments];
      const createdAt = new Date(formCost.createdAt);
      const details = {
        docId: record.docId,
        clientId: client.id,
        supplier: formCost.supplier,
        ...(!(costModal && costModal !== "new" && costModal.sourceId)
          && (formCost.invoiceStatus !== "unknown" || costModal && costModal !== "new" && costModal.invoiceRequirement)
          ? { invoiceSupplierId, invoiceRequirement: invoiceRequirement(formCost.invoiceStatus) } : {}),
        reimburser: formCost.reimburser,
        costType: formCost.costType,
        // 票 22：不再把空值写成 undefined，否则这类记录永远拿不到登记/查看入口。
        paymentStatus: formCost.paymentStatus || 'unpaid',
        amount,
        note: formCost.note.trim(),
        createdAt: Number.isNaN(createdAt.getTime())
          ? new Date().toISOString()
          : createdAt.toISOString(),
        attachments,
      };
      if (rejectedCostPayment || formCost.paymentStatus === 'paid' && (costModal === 'new' || costModal && !costModal.paymentRecords?.length && !costModal.sourceId)) {
        if (rejectedCostPayment && !getCanEditCostPayment()) throw new Error('当前角色没有修改成本付款权限');
        const account = receiptAccounts?.accounts.find(item => item.id === costAccountId && item.enabled && item.effectiveRights?.includes('post'));
        if (!account || !receiptAccounts) throw new Error(receiptAccountError || '请选择付款账户');
        const cost = { ...(costModal !== 'new' && costModal ? costModal : {}), id: costModal !== 'new' && costModal ? costModal.id : randomUUID(), ...details };
        const paymentAmount = rejectedCostPayment?.totalAmount ?? amount;
        const command = { operationId: randomUUID(), costIds: rejectedCostPayment?.costIds || [cost.id], amount: paymentAmount, paymentDate: rejectedCostPayment?.paymentDate || formCost.createdAt.slice(0, 10), attachments, cost, ...(costModal !== 'new' && costModal ? { expectedCost: costModal } : {}), ...(rejectedCostPayment ? { paymentId: rejectedCostPayment.id, reviewVersion: rejectedCostPayment.paymentReview?.version } : {}), funds: { version: receiptAccounts.version, method: accountPaymentMethod(account), splits: [{ accountId: account.id, amountMinor: Math.round(paymentAmount * 100) }] } };
        sessionStorage.setItem(`yunqiao-paid-cost:${session?.id}`, JSON.stringify(command));
        costSaveRequest.current = command;
        await getServerSync().payCosts(command);
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
      } else if (costModal === "new") {
        const id = "co" + Date.now();
        getCostOperations().addCost({ id, ...details });
        recordAudit(
          "create",
          "成本明细",
          `新增成本：${client.company}，单据ID ${record.docId}，${money(amount)}`,
          id,
        );
        notify("成本已添加");
      } else if (costModal) {
        getCostOperations().updateCost(costModal.id, details);
        recordAudit(
          "update",
          "成本明细",
          `修改成本：${client.company}，单据ID ${record.docId}，${money(amount)}`,
          costModal.id,
        );
        notify("成本明细已更新");
      }
      await Promise.all(
        costAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      costNewUploadIds.current.clear();
      closeCostModal();
    } catch (error) {
      if ([400, 403, 409].includes((error as { status?: number }).status || 0)) {
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
        setReceiptAccountRevision(value => value + 1);
      }
      notify(error instanceof Error ? error.message : '成本保存失败，请重试');
    } finally {
      setCostSaving(false);
    }
  }
  async function removeCost(id: string) {
    if (!getCanDeleteCost()) {
      notify("当前角色没有删除成本费用权限");
      return;
    }
    const cost = costs.find((item) => item.id === id);
    // 票 31：有已入账付款的成本不能直接删——先删付款记录作废资金分录，否则整包保存会被资金账保护拒下。
    if (costHasPostedPayment(cost)) {
      notify("请先删除付款记录");
      return;
    }
    if (!confirm("确定删除这条成本明细吗？")) return;
    getCostOperations().removeCost(id);
    const deletionResults = await Promise.all(
      (cost?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "成本明细",
      `删除成本：${getSelected()?.company ?? ""}，单据ID ${cost?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "成本明细已删除，但部分附件删除失败"
        : "成本明细已删除",
    );
  }  function costAmountForRecord(docId: string) {
    return getSelectedCostItems()
      .filter((cost) => cost.docId === docId)
      .reduce((sum, cost) => sum + cost.amount, 0);
  }

  return {
    costAttachmentInput,
    costNewUploadIds,
    costSaveRequest,
    costModal,
    setCostModal,
    directCostPaymentId,
    setDirectCostPaymentId,
    directCostPaymentEditId,
    setDirectCostPaymentEditId,
    rejectedCostPayment,
    businessInvoiceSource,
    setBusinessInvoiceSource,
    paymentInvoiceSources,
    setPaymentInvoiceSources,
    invoiceSuppliers,
    setInvoiceSuppliers,
    formCost,
    setFormCost,
    pendingCostAttachments,
    setPendingCostAttachments,
    savedCostAttachments,
    setSavedCostAttachments,
    costAttachmentsToDelete,
    setCostAttachmentsToDelete,
    costSaving,
    openCostModal,
    closeCostModal,
    handleCostAttachments,
    removePendingCostAttachment,
    removeSavedCostAttachment,
    saveCost,
    removeCost,
    costAmountForRecord,
  };
}
