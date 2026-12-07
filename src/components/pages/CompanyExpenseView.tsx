import type { PageAssemblyContext } from "./PageViewContext";
import CompanyExpensePage from "../CompanyExpensePage";

export function CompanyExpenseView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewCompanyExpenses) return null;
  return (
    <CompanyExpensePage
      collapsed={ctx.companyExpenseCollapsed}
      onToggleCollapse={() => ctx.setCompanyExpenseCollapsed((current: boolean) => !current)}
      search={ctx.companyExpenseSearch}
      onSearchChange={ctx.setCompanyExpenseSearch}
      rows={ctx.companyExpenseRows}
      filters={ctx.companyExpenseFilters}
      onFiltersChange={ctx.setCompanyExpenseFilters}
      expenseTypes={ctx.dailyExpenseTypes}
      reimbursers={ctx.reimbursers}
      total={ctx.companyExpenseTotal}
      dateDescending={ctx.companyExpenseDateDescending}
      onToggleDateSort={() => ctx.setCompanyExpenseDateDescending((current: boolean) => !current)}
      pageEntries={ctx.companyExpensePageEntries}
      page={ctx.companyExpensePage}
      pageSize={ctx.companyExpensePageSize}
      pageCount={ctx.companyExpensePageCount}
      onPageChange={ctx.setCompanyExpensePage}
      onPageSizeChange={ctx.setCompanyExpensePageSize}
      formatMoney={ctx.money}
      canViewPayroll={ctx.canAccess("payroll")}
      apiFetch={ctx.apiFetch}
    />
  );
}
