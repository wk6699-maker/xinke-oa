import type { PageAssemblyContext } from "./PageViewContext";
import OverviewPage from "../OverviewPage";

export function DashboardView({ ctx }: { ctx: PageAssemblyContext }) {
  const session = ctx.session;
  return (
    <OverviewPage
      sessionName={session.name}
      totals={ctx.totals}
      filterOpen={ctx.dashboardFilterOpen}
      dateRange={ctx.dashboardDateRange}
      onFilterOpenChange={ctx.setDashboardFilterOpen}
      onStartChange={ctx.updateDashboardStart}
      onEndChange={ctx.updateDashboardEnd}
      onClearFilter={() => {
        ctx.setDashboardDateRange({ start: "", end: "" });
        ctx.setDashboardFilterOpen(false);
      }}
      dailyExpenses={ctx.dashboardDailyExpenses}
      costs={ctx.dashboardCosts}
      canViewCosts={ctx.canViewCost || ctx.canViewClientProfitAnalysis}
      canViewPayroll={ctx.canAccess("payroll")}
      canViewDailyExpenses={ctx.canViewDailyExpenses}
      userId={session.id}
      canViewSupplier={ctx.canViewInventory && ctx.canAccess("inventoryCost") && (ctx.canAccess("supplierPurchaseView") || ctx.canAccess("financialSupplierAccounting"))}
      canViewStock={ctx.canViewInventory && ctx.canAccess("inventoryCost") && ctx.canAccess("inventoryStockView")}
      canViewPayments={ctx.canViewCostPaymentStatistics}
      financeActions={{
        onSupplierAmount: ctx.canAccess("supplierPurchaseView")
          ? (metric: string) => {
              ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: false, amountFilter: metric === "total" ? undefined : metric, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
              ctx.setFinancialView("supplierPurchases");
              ctx.setActive("financial");
            }
          : undefined,
        onCostAmount: ctx.canViewCostPaymentStatistics
          ? (metric: string) => {
              ctx.setDashboardUnknownCostFilter({ start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end, metric });
              ctx.setFinancialView("customerPayments");
              ctx.setActive("financial");
            }
          : undefined,
        onStockValue: () => {
          ctx.setInventoryView("stock");
          ctx.setActive("inventory");
        },
        onSupplierOffsets: ctx.canAccess("supplierPurchaseView")
          ? () => {
              ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: false, offsetOnly: true, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
              ctx.setFinancialView("supplierPurchases");
              ctx.setActive("financial");
            }
          : undefined,
        onUnknownCostPayments: ctx.canViewCostPaymentStatistics
          ? () => {
              ctx.setDashboardUnknownCostFilter({ start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
              ctx.setFinancialView("customerPayments");
              ctx.setActive("financial");
            }
          : undefined,
        onUnknownPayments: ctx.canAccess("supplierPurchaseView")
          ? () => {
              ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: true, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
              ctx.setFinancialView("supplierPurchases");
              ctx.setActive("financial");
            }
          : undefined,
      }}
      recentClients={{
        entries: ctx.recentClientsPageEntries,
        totalClients: ctx.clients.length,
        collapsed: ctx.recentClientsCollapsed,
        page: ctx.recentClientsPage,
        pageSize: ctx.recentClientsPageSize,
        pageCount: ctx.recentClientsPageCount,
        onToggle: () => ctx.setRecentClientsCollapsed((current: boolean) => !current),
        onSelect: (id: string) => {
          ctx.setSelectedId(id);
          ctx.setActive("clients");
        },
        onViewAll: () => ctx.setActive("clients"),
        onPageChange: ctx.setRecentClientsPage,
        onPageSizeChange: ctx.setRecentClientsPageSize,
        formatCreatedAt: ctx.formatClientCreatedAt,
      }}
      formatMoney={ctx.money}
    />
  );
}
