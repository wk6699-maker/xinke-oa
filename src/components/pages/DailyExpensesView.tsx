import { useContext, useState } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import DailyExpensesPage from "../DailyExpensesPage";
import { DailyExpensePayment } from "../DailyExpensePayment";
import { DailyExpensePaymentRecordsDialog } from "../DailyExpensePaymentRecordsDialog";
import { expensePaymentToolbarContext } from "../expensePaymentToolbar";
import { boardHeaderToolbarContext } from "../boardHeaderToolbar";
import { deleteDailyExpensePayment } from "../../services/dailyExpensePayment";
import { randomUUID } from "../../services/uuid";

/**
 * 日常费用列表本体：列表、登记付款弹窗与它们依赖的上下文都收在这里，
 * 日常费用管理页与公司费用管理的「日常费用」页签共用这一份。
 *
 * 录入与付款分工（票 02）：只有 `paymentOnly`（财务组「公司费用付款管理」的
 * 「日常费用登记付款」页签）才给「登记付款」；台账组与独立日常费用管理页只做录入管理，
 * 不再出现「登记付款」按钮。`paymentOnly` 下也不给新建、编辑、删除、费用类型、报销人入口。
 */
export function DailyExpensesPanel({ ctx, heading, paymentOnly = false }: { ctx: PageAssemblyContext; heading?: string; paymentOnly?: boolean }) {
  const session = ctx.session;
  // 卡片头签行槽位（公司费用管理板块）优先：工具条紧挨标题；否则退回财务组付款板块的标题行槽位。
  const boardHeaderToolbar = useContext(boardHeaderToolbarContext);
  const paymentToolbar = useContext(expensePaymentToolbarContext);
  const toolbar = boardHeaderToolbar.embedded ? boardHeaderToolbar : paymentToolbar;
  const canPay = paymentOnly && ctx.canAccess("dailyExpensePay");
  // 弹窗持有的是打开那一刻的对象快照；轮询刷新后列表里的同 id 对象才是最新的
  // 汇总与明细来源，所以每次渲染都按 id 取最新的那一份，取不到再退回快照。
  const paymentExpense = ctx.dailyExpensePayment
    ? ctx.dailyExpenses?.find((entry: { id: string }) => entry.id === ctx.dailyExpensePayment!.id) ?? ctx.dailyExpensePayment
    : null;
  // 票 24：已付清的行点「查看」打开只读付款记录弹窗；同样按 id 取列表里的最新一份。
  const [viewExpenseId, setViewExpenseId] = useState<string | null>(null);
  // 票 34：在「查看」弹窗里点「修改」时，记下要修改的那一笔付款，关掉查看弹窗后进入付款弹窗的编辑态。
  const [editPaymentId, setEditPaymentId] = useState<string | null>(null);
  const viewExpense = viewExpenseId
    ? ctx.dailyExpenses?.find((entry: { id: string }) => entry.id === viewExpenseId) ?? null
    : null;
  const canEditPayment = ctx.canAccess("dailyExpenseEdit") && ctx.session?.role !== "查看者";
  const canDeletePayment = ctx.canAccess("dailyExpenseDelete") && ctx.session?.role !== "查看者";
  return (
    <>
      <DailyExpensesPage
        heading={heading}
        filterOpen={ctx.dailyExpenseFilterOpen}
        onFilterOpenChange={ctx.setDailyExpenseFilterOpen}
        filters={ctx.dailyExpenseFilters}
        onFiltersChange={ctx.setDailyExpenseFilters}
        search={ctx.dailyExpenseSearch}
        onSearchChange={ctx.setDailyExpenseSearch}
        expenseTypes={ctx.dailyExpenseTypes}
        allExpenses={ctx.dailyExpenses}
        reimbursers={ctx.reimbursers}
        exportEnabled={Boolean(ctx.dailyExpenseRows.length)}
        onExport={ctx.exportDailyExpenses}
        fundsSourceFiltered={ctx.fundsSourceFocus?.type === "dailyExpensePayment"}
        onClearFundsSource={() => ctx.setFundsSourceFocus(null)}
        canManageExpenseTypes={!paymentOnly && ctx.canManageDailyExpenseTypes}
        onOpenExpenseTypeManager={ctx.openDailyExpenseTypeManager}
        canManageReimbursers={!paymentOnly && ctx.canManageDailyExpenseReimbursers}
        onOpenReimburserManager={ctx.openDailyExpenseReimburserManager}
        canCreate={!paymentOnly && ctx.canCreateDailyExpense}
        onCreate={() => ctx.openDailyExpenseModal("new")}
        pageEntries={ctx.dailyExpensePageEntries}
        canPay={canPay && session.role !== "查看者"}
        canEdit={!paymentOnly && ctx.canEditDailyExpense}
        canDelete={!paymentOnly && ctx.canDeleteDailyExpense}
        dateDescending={ctx.dailyExpenseDateDescending}
        onToggleDateSort={ctx.toggleDailyExpenseDateSort}
        onPay={(expense: { id: string }) => {
          setEditPaymentId(null);
          ctx.setDailyExpensePayment(expense);
        }}
        onView={canPay ? (expense: { id: string }) => setViewExpenseId(expense.id) : undefined}
        onEdit={ctx.openDailyExpenseModal}
        onDelete={ctx.removeDailyExpense}
        totalRows={ctx.dailyExpenseRows.length}
        page={ctx.dailyExpensePage}
        pageSize={ctx.dailyExpensePageSize}
        pageCount={ctx.dailyExpensePageCount}
        onPageChange={ctx.setDailyExpensePage}
        onPageSizeChange={ctx.setDailyExpensePageSize}
        paymentOnly={paymentOnly}
        toolbarSlot={toolbar.slot}
        toolbarEmbedded={toolbar.embedded}
      />
      {viewExpense && (
        <DailyExpensePaymentRecordsDialog
          expense={viewExpense}
          onClose={() => setViewExpenseId(null)}
          canEditPayment={canEditPayment}
          canDeletePayment={canDeletePayment}
          onEditPayment={(payment) => {
            setViewExpenseId(null);
            setEditPaymentId(payment.id);
            ctx.setDailyExpensePayment(viewExpense);
          }}
          onDeletePayment={async (payment) => {
            await deleteDailyExpensePayment(ctx.apiFetch, viewExpense.id, payment.id, randomUUID);
            await ctx.serverSync.pollNow();
          }}
        />
      )}
      {canPay && (
        <DailyExpensePayment
          expense={paymentExpense}
          canEditPayment={canEditPayment}
          canDeletePayment={canDeletePayment}
          initialPaymentId={editPaymentId ?? undefined}
          onClose={() => {
            setEditPaymentId(null);
            ctx.setDailyExpensePayment(null);
          }}
          onSaved={() => {
            void ctx.serverSync.pollNow();
          }}
        />
      )}
    </>
  );
}

export function DailyExpensesView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewDailyExpenses) return null;
  return <DailyExpensesPanel ctx={ctx} />;
}
