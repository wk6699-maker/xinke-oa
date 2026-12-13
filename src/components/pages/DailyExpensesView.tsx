import type { PageAssemblyContext } from "./PageViewContext";
import DailyExpensesPage from "../DailyExpensesPage";
import { DailyExpensePayment } from "../DailyExpensePayment";

export function DailyExpensesView({ ctx }: { ctx: PageAssemblyContext }) {
  const session = ctx.session;
  const canView = ctx.canViewDailyExpenses;
  const canPay = ctx.canAccess("dailyExpenses");
  // 弹窗持有的是打开那一刻的对象快照；轮询刷新后列表里的同 id 对象才是最新的
  // 汇总与明细来源，所以每次渲染都按 id 取最新的那一份，取不到再退回快照。
  const paymentExpense = ctx.dailyExpensePayment
    ? ctx.dailyExpenses?.find((entry: { id: string }) => entry.id === ctx.dailyExpensePayment!.id) ?? ctx.dailyExpensePayment
    : null;
  return (
    <>
      {canView && (
        <DailyExpensesPage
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
          canManageExpenseTypes={ctx.canManageDailyExpenseTypes}
          onOpenExpenseTypeManager={ctx.openDailyExpenseTypeManager}
          canManageReimbursers={ctx.canManageDailyExpenseReimbursers}
          onOpenReimburserManager={ctx.openDailyExpenseReimburserManager}
          canCreate={ctx.canCreateDailyExpense}
          onCreate={() => ctx.openDailyExpenseModal("new")}
          pageEntries={ctx.dailyExpensePageEntries}
          canPay={ctx.canAccess("dailyExpensePay") && session.role !== "查看者"}
          canEdit={ctx.canEditDailyExpense}
          canDelete={ctx.canDeleteDailyExpense}
          dateDescending={ctx.dailyExpenseDateDescending}
          onToggleDateSort={ctx.toggleDailyExpenseDateSort}
          onPay={ctx.setDailyExpensePayment}
          onEdit={ctx.openDailyExpenseModal}
          onDelete={ctx.removeDailyExpense}
          totalRows={ctx.dailyExpenseRows.length}
          page={ctx.dailyExpensePage}
          pageSize={ctx.dailyExpensePageSize}
          pageCount={ctx.dailyExpensePageCount}
          onPageChange={ctx.setDailyExpensePage}
          onPageSizeChange={ctx.setDailyExpensePageSize}
        />
      )}
      {canPay && (
        <DailyExpensePayment
          expense={paymentExpense}
          onClose={() => ctx.setDailyExpensePayment(null)}
          onSaved={() => {
            void ctx.serverSync.pollNow();
          }}
        />
      )}
    </>
  );
}
