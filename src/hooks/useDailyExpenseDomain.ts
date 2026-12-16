/**
 * 日常支出域：支出弹窗与表单、付款登记、导出与删除，以及列表的筛选与日期排序。
 * 票 02：录入弹窗不再管付款状态、付款账户与附件（附件界面已下掉），保存只认录入权限。
 */
import { useEffect, useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import type { RefObject } from "react";
import { dailyExpenseSaveData, type DailyExpenseFormDraft } from "../services/dailyExpensePaymentDraft";
import type { AuditAction, DailyExpense } from "../types/domain";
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

export type DailyExpenseDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  getCanCreateDailyExpense: () => boolean;
  getCanEditDailyExpense: () => boolean;
  getCanDeleteDailyExpense: () => boolean;
  getDailyExpenseOperations: () => DailyExpenseOperationsPort;
  getServerSync: () => DailyExpenseSyncPort;
  getCanViewDailyExpenses: () => boolean;
  isPageRestoring: () => boolean;
};

export type DailyExpenseDomainDeps = {
  dailyExpenses: DailyExpense[];
  dailyExpenseTypes: string[];
  reimbursers: string[];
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
  fundsSourceFocus,
  callbacks,
}: DailyExpenseDomainDeps) {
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
  });
  const dailyExpenseRequest = useRef<{ signature: string; operationId: string } | null>(null);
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
  function openDailyExpenseModal(expense: DailyExpense | "new") {
    dailyExpenseRequest.current = null;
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
      });
    } else {
      setFormDailyExpense({
        docId: expense.docId,
        recordDate: expense.recordDate,
        expenseType: expense.expenseType,
        reimburser: expense.reimburser,
        amount: String(expense.amount),
        note: expense.note,
      });
    }
    setDailyExpenseModal(expense);
  }
  function closeDailyExpenseModal() {
    setDailyExpenseModal(null);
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
    setDailyExpenseSaving(true);
    try {
      const data = dailyExpenseSaveData({
        form: formDailyExpense,
        existing: dailyExpenseModal === "new" ? null : dailyExpenseModal,
      });
      const signature = JSON.stringify(data);
      if (dailyExpenseRequest.current?.signature !== signature) dailyExpenseRequest.current = { signature, operationId: randomUUID() };
      const response = await apiFetch('/api/inventory/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'dailyExpense.save', operationId: dailyExpenseRequest.current.operationId, data }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用登记权限' : result.error || '保存日常费用失败');
      await getServerSync().pollNow();
      notify("日常费用已保存");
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
    dailyExpenseModal,
    setDailyExpenseModal,
    formDailyExpense,
    setFormDailyExpense,
    dailyExpenseRequest,
    dailyExpenseSaving,
    dailyExpensePayment,
    setDailyExpensePayment,
    openDailyExpenseModal,
    closeDailyExpenseModal,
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