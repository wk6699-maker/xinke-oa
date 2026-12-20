/**
 * 客户档案的标签页域：费用单据与回款弹窗、附件上传、增删操作、回款保存与未确认回款恢复。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import type { ChangeEvent, Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { invoiceRequirement } from "../../shared/invoice-model.mjs";
import type {
  Attachment,
  AuditAction,
  Client,
  CostItem,
  PendingAttachment,
  PaymentItem,
  PermissionKey,
  RecordItem,
  User,
} from "../types/domain";
import type { FundsAccountsData } from "../types/funds";
import type { CustomerReceiptCommand, CustomerReceiptDeleteCommand } from "../types/customerReceipt";
import type { BusinessInvoiceSource } from "../services/businessInvoiceSources";
import { apiFetch } from "../services/apiClient";
import {
  collectPendingAttachments as collectPendingAttachmentsFromService,
  normalizeAttachments,
  uploadAttachment,
} from "../services/attachments";
import { makeDocId, money, toLocalDateTimeInputValue } from "../services/formatters";
import { finishRecordSave } from "../services/serverStateSync";
import { fundsDecimalToMinor, fundsMinorToDecimal } from "../services/fundsMoney";
import { paymentInvoiceSources as findPaymentInvoiceSources } from "../services/paymentInvoiceSources";
import { readPaymentRecovery } from "../services/paymentRecovery";
import {
  clearCustomerReceiptRecovery,
  readCustomerReceiptRecovery,
  writeCustomerReceiptRecovery,
} from "../services/customerReceiptRecovery";

export type RecordTab = "fee" | "payment" | "cost" | "info";

/** 与 pageAccess 的 `AppPage` 同口径的一级页面值；票 06 删掉 payroll / dailyExpenses 两个独立页。 */
export type AppSection =
  | "dashboard"
  | "clients"
  | "inventory"
  | "financial"
  | "companyExpenses"
  | "companyInfo"
  | "users";

type ServerSyncPort = {
  restoreSavedPayment: (id: string, clientId: string) => Promise<unknown>;
  receivePayment: (command: CustomerReceiptCommand) => Promise<unknown>;
  deletePayment: (command: CustomerReceiptDeleteCommand) => Promise<unknown>;
  savePayment: (payment: PaymentItem, editing: boolean) => Promise<unknown>;
  /** 等本次本地修改真正落盘：`true` = 已与服务端一致，`false` = 写了但失败（不抛异常）。 */
  flushSave: () => Promise<boolean>;
};

type FeeOperationsPort = {
  addRecord: (record: RecordItem) => void;
  updateRecord: (id: string, changes: Partial<RecordItem>) => void;
  removeRecordAndRelated: (id: string, docId?: string) => void;
};

type PaymentOperationsPort = {
  removePayment: (id: string, currentPayments: PaymentItem[]) => void;
};

export type RecordDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  getSelected: () => Client | undefined;
  getSelectedRecords: () => RecordItem[];
  getPaidFor: (record: RecordItem) => number;
  getServerSync: () => ServerSyncPort;
  getFeeOperations: () => FeeOperationsPort;
  getPaymentOperations: () => PaymentOperationsPort;
};

export type RecordDomainDeps = {
  records: RecordItem[];
  payments: PaymentItem[];
  costs: CostItem[];
  clients: Client[];
  feeTypes: string[];
  employees: string[];
  session: User | null;
  isServerHydrated: () => boolean;
  initialRecordTab: RecordTab;
  setSelectedId: Dispatch<SetStateAction<string>>;
  setActive: Dispatch<SetStateAction<AppSection>>;
  setBusinessInvoiceSource: (source: BusinessInvoiceSource) => void;
  setPaymentInvoiceSources: (sources: RecordItem[]) => void;
  canViewClients: boolean;
  canViewPayment: boolean;
  canDeleteFee: boolean;
  canCreatePayment: boolean;
  canEditPaymentRecord: boolean;
  canAccess: (permission: PermissionKey) => boolean;
  receiptAccounts: FundsAccountsData | null;
  setReceiptAccounts: Dispatch<SetStateAction<FundsAccountsData | null>>;
  receiptAccountError: string;
  receiptSplits: { accountId: string; amount: string }[];
  setReceiptSplits: Dispatch<SetStateAction<{ accountId: string; amount: string }[]>>;
  setReceiptRecoveryPending: Dispatch<SetStateAction<boolean>>;
  setReceiptAccountRevision: Dispatch<SetStateAction<number>>;
  attachmentUploadGeneration: MutableRefObject<number>;
  callbacks: RefObject<RecordDomainCallbacks>;
};

/**
 * 记录与回款域：费用明细草稿/保存/删除、回款草稿/保存/删除、附件收发。
 * 依赖项一律由调用方注入；跨域副作用（notify/审计/客户选中/服务端命令）
 * 经 ref 惰性调用，因为这些值在 App 组件树里定义在本 hook 之后。
 */
export function useRecordDomain({
  records,
  payments,
  costs,
  clients,
  feeTypes,
  employees,
  session,
  isServerHydrated,
  initialRecordTab,
  setSelectedId,
  setActive,
  setBusinessInvoiceSource,
  setPaymentInvoiceSources,
  canViewClients,
  canViewPayment,
  canDeleteFee,
  canCreatePayment,
  canEditPaymentRecord,
  canAccess,
  receiptAccounts,
  setReceiptAccounts,
  receiptAccountError,
  receiptSplits,
  setReceiptSplits,
  setReceiptRecoveryPending,
  setReceiptAccountRevision,
  attachmentUploadGeneration,
  callbacks,
}: RecordDomainDeps) {
  const recordAttachmentInput = useRef<HTMLInputElement | null>(null);
  const recordDateInput = useRef<HTMLInputElement | null>(null);
  const recordPaymentDateInput = useRef<HTMLInputElement | null>(null);
  const paymentAttachmentInput = useRef<HTMLInputElement | null>(null);
  const recordNewUploadIds = useRef<Set<string>>(new Set());
  const paymentNewUploadIds = useRef<Set<string>>(new Set());
  const paymentDraftId = useRef<string | null>(null);
  const paymentSaveRunning = useRef(false);
  const paymentSaveUnconfirmed = useRef(false);
  const receiptPending = useRef<CustomerReceiptCommand | null>(null);
  const legacyPaymentPending = useRef(false);
  const paymentRecoverySession = useRef<string | null>(null);

  const [recordModal, setRecordModal] = useState<RecordItem | "new" | null>(
    null,
  );
  const [paymentModal, setPaymentModal] = useState(false);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [recordTab, setRecordTab] = useState<
    "fee" | "payment" | "cost" | "info"
  >(initialRecordTab);
  const [formRecord, setFormRecord] = useState({
    invoiceStatus: "notRequired" as string,
    start: "",
    end: "",
    recordDate: toLocalDateTimeInputValue().slice(0, 10),
    fee: "0",
    paid: "0",
    paymentDate: toLocalDateTimeInputValue().slice(0, 10),
    method: "",
    feeType: "",
    employee: "",
    projectName: "",
    note: "",
  });
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedAttachments, setSavedAttachments] = useState<Attachment[]>([]);
  const [attachmentsToDelete, setAttachmentsToDelete] = useState<Attachment[]>(
    [],
  );
  const [recordSaving, setRecordSaving] = useState(false);
  const [formPayment, setFormPayment] = useState({
    docId: "",
    paymentDate: toLocalDateTimeInputValue().slice(0, 10),
    expectedPaymentDate: "",
    method: "",
    amount: "",
    note: "",
  });
  const [pendingPaymentAttachments, setPendingPaymentAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedPaymentAttachments, setSavedPaymentAttachments] = useState<
    Attachment[]
  >([]);
  const [paymentAttachmentsToDelete, setPaymentAttachmentsToDelete] = useState<
    Attachment[]
  >([]);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  const notify = useCallback((message: string) => callbacks.current.notify(message), [callbacks]);
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => callbacks.current.recordAudit(action, entity, summary, entityId);
  const getSelected = () => callbacks.current.getSelected();
  const getSelectedRecords = () => callbacks.current.getSelectedRecords();
  const getPaidFor = (record: RecordItem) => callbacks.current.getPaidFor(record);
  const getServerSync = () => callbacks.current.getServerSync();
  const getFeeOperations = () => callbacks.current.getFeeOperations();

  useEffect(() => {
    paymentSaveUnconfirmed.current = false;
    receiptPending.current = null;
    legacyPaymentPending.current = false;
    setReceiptRecoveryPending(false);
    setReceiptAccounts(null);
    paymentDraftId.current = null;
    setPaymentModal(false);
  }, [session?.id, setReceiptAccounts, setReceiptRecoveryPending]);
  useEffect(() => {
    if (!session?.id) { paymentRecoverySession.current = null; return; }
    if (!isServerHydrated() || paymentRecoverySession.current === session.id) return;
    paymentRecoverySession.current = session.id;
    try {
      const receipt = readCustomerReceiptRecovery(window.sessionStorage, session.id);
      const recovery = readPaymentRecovery(window.localStorage, session.id);
      if (receipt && recovery) throw new Error('存在多条未确认回款');
      if (receipt) {
        receiptPending.current = receipt;
        setReceiptRecoveryPending(true);
        paymentSaveUnconfirmed.current = true;
        paymentDraftId.current = receipt.payment.id;
        if (!canViewClients || !canViewPayment || !(receipt.reviewVersion === undefined ? canCreatePayment : canEditPaymentRecord) || !clients.some(client => client.id === receipt.payment.clientId) || !records.some(record => record.clientId === receipt.payment.clientId && record.docId === receipt.payment.docId)) {
          notify('原回款关联业务或权限不可访问，请核实原回款，勿重复新建');
          return;
        }
        setSelectedId(receipt.payment.clientId);
        setActive('clients'); setRecordTab('payment'); setEditingPaymentId(receipt.reviewVersion === undefined ? null : receipt.payment.id);
        setFormPayment({ docId: receipt.payment.docId, paymentDate: receipt.payment.paymentDate, expectedPaymentDate: receipt.payment.expectedPaymentDate || '', method: receipt.payment.method, amount: String(receipt.payment.amount), note: receipt.payment.note });
        setSavedPaymentAttachments(receipt.payment.attachments);
        setPendingPaymentAttachments([]); setPaymentAttachmentsToDelete([]);
        setReceiptSplits(receipt.funds.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) })));
        notify('存在未确认回款，请在回款明细中打开原窗口处理，勿重复登记');
        return;
      }
      if (!recovery) return;
      const pending = recovery.payment;
      paymentSaveUnconfirmed.current = true;
      legacyPaymentPending.current = true;
      paymentDraftId.current = pending.id;
      if (!canViewClients || !canViewPayment || (recovery.editing ? !canEditPaymentRecord : !canCreatePayment)) {
        notify('当前权限无法恢复原回款，请联系管理员核实，勿重复新建');
        return;
      }
      if (!clients.some(client => client.id === pending.clientId) || !records.some(record => record.clientId === pending.clientId && record.docId === pending.docId)) {
        notify('原回款关联业务暂不可访问，请核实原回款，勿重复新建');
        return;
      }
      setSelectedId(pending.clientId);
      setActive('clients');
      setRecordTab('payment');
      setEditingPaymentId(recovery.editing ? pending.id : null);
      setFormPayment({ docId: pending.docId, paymentDate: pending.paymentDate, expectedPaymentDate: pending.expectedPaymentDate || '', method: pending.method, amount: String(pending.amount), note: pending.note });
      setSavedPaymentAttachments(pending.attachments || []);
      setPendingPaymentAttachments([]);
      setPaymentAttachmentsToDelete([]);
      notify('存在未确认回款，请在回款明细中打开原窗口核实，勿重复登记');
    } catch {
      paymentSaveUnconfirmed.current = true;
      notify('未确认回款恢复信息无法读取，请核实原回款，勿重复新建');
    }
  }, [session?.id, isServerHydrated, clients, records, canViewClients, canViewPayment, canEditPaymentRecord, canCreatePayment, notify, setActive, setReceiptRecoveryPending, setReceiptSplits, setSelectedId]);

  function openRecord(record: RecordItem | "new") {
    attachmentUploadGeneration.current += 1;
    recordNewUploadIds.current.clear();
    if (record === "new") {
      setFormRecord({
        invoiceStatus: "notRequired",
        start: getSelected()?.startDate ?? "",
        end: toLocalDateTimeInputValue().slice(0, 10),
        recordDate: toLocalDateTimeInputValue().slice(0, 10),
        fee: "0",
        paid: "0",
        paymentDate: toLocalDateTimeInputValue().slice(0, 10),
        method: "",
        feeType: "",
        employee: "",
        projectName: "",
        note: "",
      });
      setSavedAttachments([]);
    } else {
      setFormRecord({
        invoiceStatus: record.invoiceRequirement?.status === 'required' ? record.invoiceRequirement.invoiceType || 'required' : record.invoiceRequirement?.status || "unknown",
        start: record.start,
        end: record.end,
        recordDate: record.recordDate || record.start,
        fee: String(record.fee),
        paid: String(record.paid),
        paymentDate: record.paymentDate,
        method: record.method,
        feeType: record.feeType || feeTypes[0] || "",
        employee: record.employee || employees[0] || "",
        projectName: record.projectName || "",
        note: record.note,
      });
      setSavedAttachments(normalizeAttachments(record.attachments));
    }
    setPendingAttachments([]);
    setAttachmentsToDelete([]);
    setRecordModal(record);
  }
  function closeRecordModal() {
    attachmentUploadGeneration.current += 1;
    pendingAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...recordNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordNewUploadIds.current.clear();
    setPendingAttachments([]);
    setSavedAttachments([]);
    setAttachmentsToDelete([]);
    setRecordModal(null);
  }
  function collectPendingAttachments(
    event: ChangeEvent<HTMLInputElement>,
    existingAttachments: Array<Attachment | PendingAttachment>,
  ) {
    return collectPendingAttachmentsFromService(
      event,
      existingAttachments,
      notify,
    );
  }
  function uploadSelectedAttachments(
    attachments: PendingAttachment[],
    setPending: Dispatch<SetStateAction<PendingAttachment[]>>,
    setSaved: Dispatch<SetStateAction<Attachment[]>>,
    newUploadIds: MutableRefObject<Set<string>>,
  ) {
    const generation = attachmentUploadGeneration.current;
    void Promise.all(
      attachments.map(async (pending) => {
        try {
          const uploaded = await uploadAttachment(pending.file, (progress) =>
            setPending((current) =>
              current.map((item) =>
                item.id === pending.id ? { ...item, progress } : item,
              ),
            ),
          );
          if (generation !== attachmentUploadGeneration.current) {
            await apiFetch(`/api/uploads/${encodeURIComponent(uploaded.id)}`, {
              method: "DELETE",
            }).catch(() => null);
            URL.revokeObjectURL(pending.previewUrl);
            return;
          }
          newUploadIds.current.add(uploaded.id);
          URL.revokeObjectURL(pending.previewUrl);
          setPending((current) =>
            current.filter((item) => item.id !== pending.id),
          );
          setSaved((current) => [...current, uploaded]);
        } catch (error) {
          setPending((current) =>
            current.map((item) =>
              item.id === pending.id
                ? {
                    ...item,
                    status: "error",
                    error: error instanceof Error ? error.message : "上传失败",
                  }
                : item,
            ),
          );
        }
      }),
    );
  }
  function handleRecordAttachments(event: ChangeEvent<HTMLInputElement>) {
    const attachments = collectPendingAttachments(event, [
      ...savedAttachments,
      ...pendingAttachments,
    ]);
    if (attachments.length) {
      setPendingAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingAttachments,
        setSavedAttachments,
        recordNewUploadIds,
      );
    }
  }
  function removePendingAttachment(id: string) {
    setPendingAttachments((current) => {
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
  function removeSavedAttachment(attachment: Attachment) {
    setSavedAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveRecord() {
    const fee = Number(formRecord.fee) || 0,
      paid = Number(formRecord.paid) || 0;
    // Date inputs can update their DOM value before React receives the change event.
    // Read the live values at submit time so edits are never lost.
    const recordDate = String(
      recordDateInput.current
        ? recordDateInput.current.value
        : formRecord.recordDate || "",
    ).trim();
    const paymentDate = String(
      recordPaymentDateInput.current
        ? recordPaymentDateInput.current.value
        : formRecord.paymentDate || "",
    ).trim();
    const selected = getSelected();
    if (!selected) {
      notify("请先选择客户");
      return;
    }
    if (!fee || fee <= 0) {
      notify("请输入大于 0 的费用金额");
      return;
    }
    if (!recordDate) {
      notify("请选择开始时间");
      return;
    }
    if (formRecord.end && formRecord.end < recordDate) {
      notify("结束时间不能早于开始时间");
      return;
    }
    if (!formRecord.employee) {
      notify("请选择业务经理");
      return;
    }
    if (!formRecord.feeType) {
      notify("请选择费用类型");
      return;
    }
    if (pendingAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    setRecordSaving(true);
    try {
      const attachments = [...savedAttachments];
      const details = {
        start: recordDate,
        end: formRecord.end || recordDate,
        recordDate,
        fee,
        paid,
        paymentDate,
        method: formRecord.method,
        feeType: formRecord.feeType,
        employee: formRecord.employee,
        projectName: formRecord.projectName.trim(),
        ...(!(recordModal && recordModal !== "new" && recordModal.sourceId)
          && (formRecord.invoiceStatus !== "unknown" || recordModal && recordModal !== "new" && recordModal.invoiceRequirement)
          ? { invoiceRequirement: invoiceRequirement(formRecord.invoiceStatus) } : {}),
        note: formRecord.note.trim(),
        attachments,
      };
      if (recordModal === "new") {
        const id = "r" + Date.now();
        const docId = makeDocId(recordDate, records);
        getFeeOperations().addRecord({ id, docId, clientId: selected.id, ...details });
        recordAudit(
          "create",
          "费用明细",
          `新增费用明细：${selected.company}，单据ID ${docId}，${money(fee)}`,
          id,
        );
        notify("费用明细已添加");
      } else if (recordModal) {
        const changes: string[] = [];
        const addChange = (label: string, before: unknown, after: unknown) => {
          const oldValue = String(before ?? '').trim() || '未填写';
          const newValue = String(after ?? '').trim() || '未填写';
          if (oldValue !== newValue) changes.push(`${label}：${oldValue} → ${newValue}`);
        };
        addChange('开始时间', recordModal.recordDate || recordModal.start, details.recordDate);
        addChange('结束时间', recordModal.end, details.end);
        addChange('费用金额', recordModal.fee, details.fee);
        addChange('费用类型', recordModal.feeType, details.feeType);
        addChange('业务经理', recordModal.employee, details.employee);
        addChange('项目名称', recordModal.projectName, details.projectName);
        addChange('备注', recordModal.note, details.note);
        if ('invoiceRequirement' in details) {
          const invoiceLabel = (value?: { status: string; invoiceType?: string | null }) =>
            value?.status === 'required' ? (value.invoiceType || '需要发票') : value?.status === 'notRequired' ? '不需要发票' : '未选择';
          addChange('客户发票要求', invoiceLabel(recordModal.invoiceRequirement), invoiceLabel(details.invoiceRequirement));
        }
        const oldAttachments = recordModal.attachments || [];
        const added = attachments.filter((item) => !oldAttachments.some((old) => old.id === item.id));
        const removed = oldAttachments.filter((item) => !attachments.some((current) => current.id === item.id));
        if (added.length) changes.push(`新增附件：${added.map((item) => item.name).join('、')}`);
        if (removed.length) changes.push(`移除附件：${removed.map((item) => item.name).join('、')}`);
        getFeeOperations().updateRecord(recordModal.id, details);
        recordAudit(
          "update",
          "费用明细",
          `修改费用明细：${selected.company}，单据ID ${recordModal.docId}；${changes.length ? changes.join('；') : '未检测到字段变化'}`,
          recordModal.id,
        );
        notify("费用明细已更新");
      }
      const deletionResults = await Promise.all(
        attachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      if (
        deletionResults.some(
          (response) => response && !response.ok && response.status !== 404,
        )
      )
        notify("费用明细已保存，但部分旧附件删除失败");
      // 票 17：真正的 PUT 是 450ms 防抖后才发的，`Promise.all([])`（无待删附件时）
      // 立即 resolve 会让弹窗在数据发出去之前就关掉 —— 用户看不到「正在同步」，
      // 还会以为已经生效。这里在关窗之前等一次真实落盘，让同步反馈的时长对应真实等待。
      // 落盘失败时不关窗：用户留在表单上可以直接重试，而不是对着消失的弹窗猜结果。
      const outcome = await finishRecordSave(
        () => getServerSync().flushSave(),
        () => {
          // 先清掉新上传 id，closeRecordModal 才不会把它们 DELETE 掉（它们已归属这条记录）。
          recordNewUploadIds.current.clear();
          closeRecordModal();
        },
      );
      if (!outcome.closed) notify(outcome.message);
    } catch {
      notify("附件上传失败，请检查文件后重试");
    } finally {
      setRecordSaving(false);
    }
  }
  function openPaymentModal(docId?: string) {
    setPaymentError('');
    if (paymentSaveUnconfirmed.current) {
      notify("上一笔回款保存结果尚未确认，请在原窗口重试保存");
      setPaymentModal(true);
      return;
    }
    paymentDraftId.current = randomUUID();
    setReceiptSplits([{ accountId: '', amount: '' }]);
    attachmentUploadGeneration.current += 1;
    paymentNewUploadIds.current.clear();
    setEditingPaymentId(null);
    const selectedRecords = getSelectedRecords();
    const unpaidRecord = docId
      ? selectedRecords.find(
          (record) => record.docId === docId && record.fee > getPaidFor(record),
        )
      : selectedRecords.find((record) => record.fee > getPaidFor(record));
    setFormPayment({
      docId: unpaidRecord?.docId ?? "",
      paymentDate: toLocalDateTimeInputValue().slice(0, 10),
      expectedPaymentDate: unpaidRecord?.paymentDate ?? "",
      method: "",
      amount: "",
      note: "",
    });
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments([]);
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(true);
  }
  function openPaymentEdit(payment: PaymentItem) {
    setPaymentError('');
    if (paymentSaveUnconfirmed.current) {
      notify("存在未确认回款，请先点击“处理未确认回款”核实原请求，再编辑本条记录");
      return;
    }
    paymentDraftId.current = payment.id;
    attachmentUploadGeneration.current += 1;
    paymentNewUploadIds.current.clear();
    setEditingPaymentId(payment.id);
    setReceiptSplits([{ accountId: payment.fundsAccountId || payment.receiptReview?.accountId || '', amount: String(payment.amount) }]);
    const linkedRecord = getSelectedRecords().find(
      (record) => record.docId === payment.docId,
    );
    setFormPayment({
      docId: payment.docId,
      paymentDate: payment.paymentDate,
      expectedPaymentDate:
        payment.expectedPaymentDate || linkedRecord?.paymentDate || "",
      method: payment.method,
      amount: String(payment.amount),
      note: payment.note,
    });
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments(
      Array.isArray(payment.attachments) ? payment.attachments : [],
    );
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(true);
  }
  function closePaymentModal() {
    if (paymentSaveRunning.current) return;
    if (paymentSaveUnconfirmed.current) {
      // Preserve the pending request and uploads when hiding an uncertain save.
      setPaymentModal(false);
      notify("窗口已关闭，待确认回款已保留，重新打开可继续处理");
      return;
    }
    attachmentUploadGeneration.current += 1;
    pendingPaymentAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...paymentNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    paymentNewUploadIds.current.clear();
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments([]);
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(false);
    setEditingPaymentId(null);
  }
  function handlePaymentAttachments(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const attachments = collectPendingAttachments(event, [
      ...savedPaymentAttachments,
      ...pendingPaymentAttachments,
    ]);
    if (attachments.length) {
      setPendingPaymentAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingPaymentAttachments,
        setSavedPaymentAttachments,
        paymentNewUploadIds,
      );
    }
  }
  function removePendingPaymentAttachment(id: string) {
    setPendingPaymentAttachments((current) => {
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
  function removeSavedPaymentAttachment(attachment: Attachment) {
    setSavedPaymentAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setPaymentAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function keepServerSavedPayment() {
    const selected = getSelected();
    if (paymentSaveRunning.current || !paymentDraftId.current || !selected?.id || !legacyPaymentPending.current) return;
    if (!confirm('使用服务器已保存的原回款，放弃本窗口尚未保存的修改？不会新增收款或改变账户余额。')) return;
    paymentSaveRunning.current = true;
    setPaymentSaving(true);
    try {
      await getServerSync().restoreSavedPayment(paymentDraftId.current, selected.id);
      paymentSaveUnconfirmed.current = false;
      legacyPaymentPending.current = false;
      setPaymentError('');
      setPaymentModal(false);
      notify('已保留服务器原回款，未确认状态已解除，未新增收款');
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : '无法读取原回款，待确认内容已保留');
    } finally {
      paymentSaveRunning.current = false;
      setPaymentSaving(false);
    }
  }
  async function savePayment(openInvoices = false) {
    if (paymentSaveRunning.current) return;
    setPaymentError('');
    const reportPaymentError = (message: string) => {
      setPaymentError(message);
      notify(message);
    };
    if (receiptPending.current) {
      if (!session?.id || !(receiptPending.current.reviewVersion === undefined ? canCreatePayment : canEditPaymentRecord)) { reportPaymentError('当前权限无法重试原回款'); return; }
      const command = receiptPending.current;
      setPaymentSaving(true); paymentSaveRunning.current = true;
      try {
        await getServerSync().receivePayment(command);
        clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
        receiptPending.current = null; setReceiptRecoveryPending(false);
        paymentSaveUnconfirmed.current = false;
        paymentSaveRunning.current = false;
        closePaymentModal();
        notify('回款已保存');
        if (openInvoices && canAccess('invoiceLedgerView')) {
          const sources = findPaymentInvoiceSources(records, { clientId: command.payment.clientId, docId: command.payment.docId });
          if (sources.length === 1) setBusinessInvoiceSource({ sourceType: 'fee', sourceId: sources[0].id, documentId: sources[0].docId });
          else setPaymentInvoiceSources(sources);
        }
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 400 || status === 409) {
          try {
            clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
            receiptPending.current = null; setReceiptRecoveryPending(false); paymentSaveUnconfirmed.current = false;
            setReceiptAccountRevision(value => value + 1);
          } catch { /* Keep the original request locked if cleanup fails. */ }
        }
        reportPaymentError(error instanceof Error ? error.message : '回款结果尚未确认，请重试原请求');
      } finally { paymentSaveRunning.current = false; setPaymentSaving(false); }
      return;
    }
    const selectedRecords = getSelectedRecords();
    const selected = getSelected();
    const record = selectedRecords.find(
      (item) => item.docId === formPayment.docId,
    );
    const amount = Number(formPayment.amount) || 0;
    const missing: string[] = [];
    if (!record) {
      reportPaymentError("请选择欠款单据");
      return;
    }
    const clientId = selected?.id;
    const clientCompany = selected?.company ?? "";
    if (!clientId) {
      reportPaymentError("请先选择客户");
      return;
    }
    if (!formPayment.paymentDate) missing.push("收款时间");
    if (!formPayment.expectedPaymentDate) missing.push("预计支付时间");
    if (!formPayment.method) missing.push("收款方式");
    if (!amount) missing.push("收款金额");
    if (!formPayment.note.trim()) missing.push("备注信息");
    if (missing.length) {
      reportPaymentError(`请填写：${missing.join("、")}`);
      return;
    }
    if (pendingPaymentAttachments.length) {
      reportPaymentError("请等待附件上传完成");
      return;
    }
    const editingPayment = paymentDraftId.current
      ? payments.find((payment) => payment.id === paymentDraftId.current)
      : undefined;
    const remaining =
      record.fee -
      (getPaidFor(record) -
        (editingPayment?.docId === record.docId ? editingPayment.amount : 0));
    if (amount > remaining) {
      reportPaymentError(`回款金额不能超过欠款 ${money(remaining)}`);
      return;
    }
    let funds: CustomerReceiptCommand['funds'] | undefined;
    if (!legacyPaymentPending.current) {
      try {
        const amountMinor = fundsDecimalToMinor(formPayment.amount);
        const available = receiptAccounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')) || [];
        if (!receiptAccounts || !available.length) throw new Error(receiptAccountError || '没有可收款资金账户，请先配置账户及入账权限');
        const splits = [{ accountId: receiptSplits[0]?.accountId || '', amountMinor }];
        if (amountMinor <= 0 || splits.some(split => !available.some(account => account.id === split.accountId))) throw new Error('请选择可收款资金账户并填写大于0的收款金额');
        funds = { version: receiptAccounts.version, splits };
      } catch (error) { reportPaymentError(error instanceof Error ? error.message : '收款账户不正确'); return; }
    }
    setPaymentSaving(true);
    paymentSaveRunning.current = true;
    try {
      const attachments = [...savedPaymentAttachments];
      const id = editingPaymentId || paymentDraftId.current || randomUUID();
      paymentDraftId.current = id;
      if (funds) {
        if (!session?.id) throw new Error('登录状态已变更');
        const command: CustomerReceiptCommand = { operationId: editingPaymentId ? randomUUID() : id, ...(editingPaymentId ? { action: 'edit' as const, reviewVersion: editingPayment?.receiptReview?.version || 0 } : {}), payment: { id, clientId, docId: record.docId, paymentDate: formPayment.paymentDate, expectedPaymentDate: formPayment.expectedPaymentDate, method: formPayment.method, amount, note: formPayment.note.trim(), attachments }, funds };
        writeCustomerReceiptRecovery(window.sessionStorage, session.id, command);
        receiptPending.current = command; setReceiptRecoveryPending(true);
        paymentNewUploadIds.current.clear();
        paymentSaveUnconfirmed.current = true;
        try { await getServerSync().receivePayment(command); }
        catch (error) {
          const status = (error as { status?: number }).status;
          if (status === 400 || status === 409) {
            clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
            receiptPending.current = null; setReceiptRecoveryPending(false); paymentSaveUnconfirmed.current = false;
            setReceiptAccountRevision(value => value + 1);
          }
          throw error;
        }
        clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
        receiptPending.current = null; setReceiptRecoveryPending(false);
      } else {
        paymentNewUploadIds.current.clear();
        paymentSaveUnconfirmed.current = true;
        await getServerSync().savePayment({ ...editingPayment, ...formPayment, id, clientId, docId: record.docId, note: formPayment.note.trim(), amount, attachments }, !!editingPaymentId);
      }
      paymentSaveUnconfirmed.current = false;
      legacyPaymentPending.current = false;
      if (editingPaymentId) {
        recordAudit(
          "update",
          "回款明细",
          `修改回款：${clientCompany}，单据ID ${formPayment.docId}，${money(amount)}`,
          editingPaymentId,
        );
        notify("回款明细已更新");
      } else {
        recordAudit(
          "create",
          "回款明细",
          `新增回款：${clientCompany}，单据ID ${formPayment.docId}，${money(amount)}`,
          id,
        );
        notify("回款已添加");
      }
      await Promise.all(
        paymentAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      setSelectedId(clientId);
      setActive("clients");
      setRecordTab("payment");
      paymentNewUploadIds.current.clear();
      paymentSaveRunning.current = false;
      closePaymentModal();
      if (openInvoices && canAccess('invoiceLedgerView')) {
        const sources = findPaymentInvoiceSources(records, { clientId, docId: record.docId });
        if (sources.length === 1) setBusinessInvoiceSource({ sourceType: 'fee', sourceId: sources[0].id, documentId: sources[0].docId });
        else setPaymentInvoiceSources(sources);
      }
    } catch (error) {
      reportPaymentError(error instanceof Error ? error.message : '回款保存结果尚未确认，请重试，勿重复新建回款');
    } finally {
      paymentSaveRunning.current = false;
      setPaymentSaving(false);
    }
  }
  async function removePayment(id: string) {
    if (!confirm("确定删除这条回款明细吗？删除后对应的资金分录会作废，账户余额恢复。")) return;
    const payment = payments.find((item) => item.id === id);
    if (!payment) return;
    // 票 06：删除已入账回款必须走服务端命令，让原资金分录先作废；整包保存会被资金账保护拒下。
    try {
      await getServerSync().deletePayment({ operationId: randomUUID(), action: 'delete', paymentId: id });
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除回款失败，请重试');
      return;
    }
    const deletionResults = await Promise.all(
      (payment?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "回款明细",
      `删除回款：${getSelected()?.company ?? ""}，单据ID ${payment?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "回款明细已删除，但部分附件删除失败"
        : "回款明细已删除",
    );
  }
  async function removeRecord(id: string) {
    if (!canDeleteFee) {
      notify("当前角色没有删除记录权限");
      return;
    }
    const record = records.find((item) => item.id === id);
    if (!confirm("确定删除这条费用明细吗？")) return;
    const relatedCosts = record?.docId
      ? costs.filter((cost) => cost.docId === record.docId)
      : [];
    const relatedPayments = record?.docId
      ? payments.filter((payment) => payment.docId === record.docId)
      : [];
    getFeeOperations().removeRecordAndRelated(id, record?.docId);
    const attachments = [
      ...(record?.attachments || []),
      ...relatedCosts.flatMap((cost) => cost.attachments || []),
      ...relatedPayments.flatMap((payment) => payment.attachments || []),
    ];
    const deletionResults = await Promise.all(
      attachments.map((attachment) =>
        fetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "费用明细",
      `删除费用明细：${getSelected()?.company ?? ""}，单据ID ${record?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "记录已删除，但部分附件删除失败"
        : "记录已删除",
    );
  }

  return {
    recordAttachmentInput,
    recordDateInput,
    recordPaymentDateInput,
    paymentAttachmentInput,
    recordNewUploadIds,
    paymentNewUploadIds,
    paymentDraftId,
    paymentSaveRunning,
    paymentSaveUnconfirmed,
    receiptPending,
    legacyPaymentPending,
    paymentRecoverySession,
    recordModal,
    setRecordModal,
    paymentModal,
    setPaymentModal,
    editingPaymentId,
    setEditingPaymentId,
    recordTab,
    setRecordTab,
    formRecord,
    setFormRecord,
    pendingAttachments,
    setPendingAttachments,
    savedAttachments,
    setSavedAttachments,
    attachmentsToDelete,
    setAttachmentsToDelete,
    recordSaving,
    setRecordSaving,
    formPayment,
    setFormPayment,
    pendingPaymentAttachments,
    setPendingPaymentAttachments,
    savedPaymentAttachments,
    setSavedPaymentAttachments,
    paymentAttachmentsToDelete,
    setPaymentAttachmentsToDelete,
    paymentSaving,
    setPaymentSaving,
    paymentError,
    setPaymentError,
    collectPendingAttachments,
    uploadSelectedAttachments,
    openRecord,
    closeRecordModal,
    handleRecordAttachments,
    removePendingAttachment,
    removeSavedAttachment,
    saveRecord,
    openPaymentModal,
    openPaymentEdit,
    closePaymentModal,
    handlePaymentAttachments,
    removePendingPaymentAttachment,
    removeSavedPaymentAttachment,
    keepServerSavedPayment,
    savePayment,
    removePayment,
    removeRecord,
  };
}
