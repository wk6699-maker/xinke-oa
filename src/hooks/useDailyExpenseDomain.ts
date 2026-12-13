/**
 * 日常支出域：支出弹窗与表单、付款登记、附件上传、导出与删除，以及列表的筛选与日期排序。
 */
import { useEffect, useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import type { ChangeEvent, Dispatch, MutableRefObject, SetStateAction, RefObject } from "react";
import { dailyExpenseSaveData, type DailyExpenseFormDraft } from "../services/dailyExpensePaymentDraft";
import type { Attachment, AuditAction, DailyExpense, PendingAttachment } from "../types/domain";
import { apiFetch } from "../services/apiClient";
import { makeDailyExpenseDocId, toLocalDateTimeInputValue } from "../services/formatters";
import { dailyExpenseCsv } from "../services/dailyExpenseExport";
import { useDailyExpenseModule } from "./useDailyExpenseModule";
import { usePagination } from "./usePagination";

type DailyExpenseSyncPort = {
  pollNow: () => Promise<unknown>;
};

type DailyExpenseOperationsPort = {
  addExpense: (expense: DailyExpense) => void;
  updateExpense: (id: string, changes: Partial<DailyExpense>) => void;
  removeExpense: (id: string) => void;
};

type AttachmentHelpersPort = {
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

export type DailyExpenseDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  getCanCreateDailyExpense: () => boolean;
  getCanEditDailyExpense: () => boolean;
  getCanDeleteDailyExpense: () => boolean;
  getDailyExpenseOperations: () => DailyExpenseOperationsPort;
  getServerSync: () => DailyExpenseSyncPort;
  getAttachmentHelpers: () => AttachmentHelpersPort;
  getCanViewDailyExpenses: () => boolean;
  isPageRestoring: () => boolean;
};

export type DailyExpenseDomainDeps = {
  dailyExpenses: DailyExpense[];
  dailyExpenseTypes: string[];
  reimbursers: string[];
  attachmentUploadGeneration: MutableRefObject<number>;
  /**
   * 资金来源定位（票 06）。直接传值而不是走 callbacks：callbacks 由父层的 effect 更新，
   * 渲染期读到的还是上一轮闭包，定位被清掉后列表要等一次无关重渲染才恢复。
   */
  fundsSourceFocus: { type: string; id: string } | null;
  callbacks: RefObject<DailyExpenseDomainCallbacks>;
};

export function useDailyExpenseDomain({
  dailyExpenses,
  dailyExpenseTypes,
  reimbursers,
  attachmentUploadGeneration,
  fundsSourceFocus,
  callbacks,
}: DailyExpenseDomainDeps) {
  const dailyExpenseAttachmentInput = useRef<HTMLInputElement | null>(null);
  const dailyExpenseNewUploadIds = useRef<Set<string>>(new Set());

  const [dailyExpenseModal, setDailyExpenseModal] = useState<
    DailyExpense | "new" | null
  >(null);
  const [formDailyExpense, setFormDailyExpense] = useState<DailyExpenseFormDraft>({
    docId: "",
    recordDate: toLocalDateTimeInputValue().slice(0, 10),
    expenseType: "",
    reimburser: "",
    amount: "",
    note: "",
    accountId: "",
    method: "",
    payMode: "unpaid",
  });
  const dailyExpenseRequest = useRef<{ signature: string; operationId: string } | null>(null);
  const [pendingDailyExpenseAttachments, setPendingDailyExpenseAttachments] =
    useState<PendingAttachment[]>([]);
  const [savedDailyExpenseAttachments, setSavedDailyExpenseAttachments] =
    useState<Attachment[]>([]);
  const [dailyExpenseAttachmentsToDelete, setDailyExpenseAttachmentsToDelete] =
    useState<Attachment[]>([]);
  const [dailyExpenseSaving, setDailyExpenseSaving] = useState(false);
  const [dailyExpensePayment, setDailyExpensePayment] = useState<DailyExpense | null>(null);
  const [dailyExpensePageSize, setDailyExpensePageSize] = useState(10);
  const [dailyExpensePage, setDailyExpensePage] = useState(1);
  const [dailyExpenseSearch, setDailyExpenseSearch] = useState("");
  const [dailyExpenseFilters, setDailyExpenseFilters] = useState({ startDate: '', endDate: '', expenseType: '', reimburser: '' });
  const [dailyExpenseFilterOpen, setDailyExpenseFilterOpen] = useState(false);
  const [dailyExpenseDateDescending, setDailyExpenseDateDescending] = useState(true);

  const notify = (message: string) => callbacks.current.notify(message);
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => callbacks.current.recordAudit(action, entity, summary, entityId);
  const getCanCreateDailyExpense = () => callbacks.current.getCanCreateDailyExpense();
  const getCanEditDailyExpense = () => callbacks.current.getCanEditDailyExpense();
  const getCanDeleteDailyExpense = () => callbacks.current.getCanDeleteDailyExpense();
  const getDailyExpenseOperations = () => callbacks.current.getDailyExpenseOperations();
  const getServerSync = () => callbacks.current.getServerSync();
  const getCanViewDailyExpenses = () => callbacks.current.getCanViewDailyExpenses();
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

  function openDailyExpenseModal(expense: DailyExpense | "new") {
    dailyExpenseRequest.current = null;
    attachmentUploadGeneration.current += 1;
    dailyExpenseNewUploadIds.current.clear();
    if (expense === "new" ? !getCanCreateDailyExpense() : !getCanEditDailyExpense()) {
      notify(
        expense === "new"
          ? "当前角色没有添加日常费用权限"
          : "当前角色没有修改日常费用权限",
      );
      return;
    }
    if (expense === "new") {
      setFormDailyExpense({
        docId: makeDailyExpenseDocId("", dailyExpenses),
        recordDate: toLocalDateTimeInputValue().slice(0, 10),
        expenseType: dailyExpenseTypes[0] || "",
        reimburser: reimbursers[0] || "",
        amount: "",
        note: "",
        accountId: "",
        method: "",
        // 默认未付款：进弹窗先记费用本身的账，要付款再选已付款展开账户。
        payMode: "unpaid",
      });
      setSavedDailyExpenseAttachments([]);
    } else {
      setFormDailyExpense({
        docId: expense.docId,
        recordDate: expense.recordDate,
        expenseType: expense.expenseType,
        reimburser: expense.reimburser,
        amount: String(expense.amount),
        note: expense.note,
        accountId: expense.accountId || "",
        method: expense.method || "",
        // 编辑不改付款状态，弹窗里也不给这个下拉；占位值只为让表单草稿结构一致。
        payMode: "unpaid",
      });
      setSavedDailyExpenseAttachments(
        Array.isArray(expense.attachments) ? expense.attachments : [],
      );
    }
    setPendingDailyExpenseAttachments([]);
    setDailyExpenseAttachmentsToDelete([]);
    setDailyExpenseModal(expense);
  }
  function closeDailyExpenseModal() {
    attachmentUploadGeneration.current += 1;
    pendingDailyExpenseAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...dailyExpenseNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    dailyExpenseNewUploadIds.current.clear();
    setPendingDailyExpenseAttachments([]);
    setSavedDailyExpenseAttachments([]);
    setDailyExpenseAttachmentsToDelete([]);
    setDailyExpenseModal(null);
  }
  function handleDailyExpenseAttachments(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const attachments = collectPendingAttachments(event, [
      ...savedDailyExpenseAttachments,
      ...pendingDailyExpenseAttachments,
    ]);
    if (attachments.length) {
      setPendingDailyExpenseAttachments((current) => [
        ...current,
        ...attachments,
      ]);
      uploadSelectedAttachments(
        attachments,
        setPendingDailyExpenseAttachments,
        setSavedDailyExpenseAttachments,
        dailyExpenseNewUploadIds,
      );
    }
  }
  function removePendingDailyExpenseAttachment(id: string) {
    setPendingDailyExpenseAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((item) => item.id !== id);
    });
  }
  function removeSavedDailyExpenseAttachment(attachment: Attachment) {
    setSavedDailyExpenseAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setDailyExpenseAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveDailyExpense() {
    if (
      dailyExpenseModal === "new"
        ? !getCanCreateDailyExpense()
        : !getCanEditDailyExpense()
    ) {
      notify(
        dailyExpenseModal === "new"
          ? "当前角色没有添加日常费用权限"
          : "当前角色没有修改日常费用权限",
      );
      return;
    }
    const amount = Number(formDailyExpense.amount) || 0;
    if (!formDailyExpense.recordDate) {
      notify("请选择费用日期");
      return;
    }
    if (!formDailyExpense.expenseType) {
      notify("请选择费用类型");
      return;
    }
    if (!formDailyExpense.reimburser) {
      notify("请选择报销人");
      return;
    }
    if (amount <= 0) {
      notify("请输入大于 0 的费用金额");
      return;
    }
    // 付款账户只在「这次保存会带付款」时必填：新建选已付款，或编辑一条被驳回待重提的费用。
    // 选未付款时账户控件整块不渲染，这里再拦就是把人卡死在看不见的字段上。
    const paymentsOnSave =
      dailyExpenseModal === "new"
        ? formDailyExpense.payMode === "paid"
        : Boolean(dailyExpenseModal?.paymentRecords?.length);
    if (paymentsOnSave && !formDailyExpense.accountId) {
      notify("请选择付款账户");
      return;
    }
    if (pendingDailyExpenseAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    if (!savedDailyExpenseAttachments.length) {
      notify("请先添加至少一个附件作为费用凭证");
      return;
    }
    setDailyExpenseSaving(true);
    try {
      const attachments = [...savedDailyExpenseAttachments];
      const data = dailyExpenseSaveData({
        form: formDailyExpense,
        attachments,
        existing: dailyExpenseModal === "new" ? null : dailyExpenseModal,
      });
      const signature = JSON.stringify(data);
      if (dailyExpenseRequest.current?.signature !== signature) dailyExpenseRequest.current = { signature, operationId: randomUUID() };
      const response = await apiFetch('/api/inventory/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'dailyExpense.save', operationId: dailyExpenseRequest.current.operationId, data }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用登记或付款权限' : result.error || '保存日常费用失败');
      await getServerSync().pollNow();
      notify(
        dailyExpenseModal === "new" && formDailyExpense.payMode === "unpaid"
          ? "日常费用已保存，这笔尚未付款"
          : "日常费用已保存，已提交资金核实待核实",
      );
      await Promise.all(
        dailyExpenseAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      dailyExpenseNewUploadIds.current.clear();
      closeDailyExpenseModal();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "保存日常费用失败");
    } finally {
      setDailyExpenseSaving(false);
    }
  }
  async function removeDailyExpense(id: string) {
    if (!getCanDeleteDailyExpense()) {
      notify("当前角色没有删除日常费用权限");
      return;
    }
    if (!confirm("确定删除这条日常费用吗？")) return;
    const expense = dailyExpenses.find((item) => item.id === id);
    getDailyExpenseOperations().removeExpense(id);
    const deletionResults = await Promise.all(
      (expense?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "日常费用",
      `删除日常费用：${expense?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "日常费用已删除，但部分附件删除失败"
        : "日常费用已删除",
    );
  }

  const dailyExpenseRows = useDailyExpenseModule(dailyExpenses, dailyExpenseSearch, dailyExpenseDateDescending, dailyExpenseFilters).entries.filter(item => fundsSourceFocus?.type !== 'dailyExpensePayment' || item.id === fundsSourceFocus.id);
  function exportDailyExpenses() {
    if (!getCanViewDailyExpenses() || !dailyExpenseRows.length) return;
    const url = URL.createObjectURL(new Blob([dailyExpenseCsv(dailyExpenseRows)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '日常费用.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const { pageCount: dailyExpensePageCount, entries: dailyExpensePageEntries } = usePagination(dailyExpenseRows, dailyExpensePage, dailyExpensePageSize);
  const toggleDailyExpenseDateSort = () => setDailyExpenseDateDescending((current) => !current);
  useEffect(() => {
    setDailyExpensePage((current) => Math.min(current, dailyExpensePageCount));
  }, [dailyExpensePageCount]);
  useEffect(() => {
    if (callbacks.current.isPageRestoring()) return;
    setDailyExpensePage(1);
  }, [dailyExpenseSearch, dailyExpenseDateDescending, dailyExpenseFilters, callbacks]);

  return {
    dailyExpenseAttachmentInput,
    dailyExpenseNewUploadIds,
    dailyExpenseModal,
    setDailyExpenseModal,
    formDailyExpense,
    setFormDailyExpense,
    dailyExpenseRequest,
    pendingDailyExpenseAttachments,
    setPendingDailyExpenseAttachments,
    savedDailyExpenseAttachments,
    setSavedDailyExpenseAttachments,
    dailyExpenseAttachmentsToDelete,
    setDailyExpenseAttachmentsToDelete,
    dailyExpenseSaving,
    dailyExpensePayment,
    setDailyExpensePayment,
    openDailyExpenseModal,
    closeDailyExpenseModal,
    handleDailyExpenseAttachments,
    removePendingDailyExpenseAttachment,
    removeSavedDailyExpenseAttachment,
    saveDailyExpense,
    removeDailyExpense,
    dailyExpensePageSize,
    setDailyExpensePageSize,
    dailyExpensePage,
    setDailyExpensePage,
    dailyExpenseSearch,
    setDailyExpenseSearch,
    dailyExpenseFilters,
    setDailyExpenseFilters,
    dailyExpenseFilterOpen,
    setDailyExpenseFilterOpen,
    dailyExpenseDateDescending,
    setDailyExpenseDateDescending,
    dailyExpenseRows,
    exportDailyExpenses,
    dailyExpensePageCount,
    dailyExpensePageEntries,
    toggleDailyExpenseDateSort,
  };
}