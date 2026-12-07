import type { PageAssemblyContext } from "./PageViewContext";
import { ProfitAnalysisPanel } from "../ProfitAnalysisPanel";

export function ProfitView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewClientProfitAnalysis) return null;
  return (
    <div className="clients-profit-analysis">
      <ProfitAnalysisPanel
        collapsed={ctx.profitAnalysisCollapsed}
        onToggleCollapsed={() => ctx.setProfitAnalysisCollapsed((current: boolean) => !current)}
        search={ctx.profitSearch}
        onSearchChange={ctx.setProfitSearch}
        arrearsOnly={ctx.profitArrearsOnly}
        onToggleArrearsOnly={() => ctx.setProfitArrearsOnly((current: boolean) => !current)}
        zeroCostOnly={ctx.profitZeroCostOnly}
        onToggleZeroCostOnly={() => ctx.setProfitZeroCostOnly((current: boolean) => !current)}
        filters={ctx.profitFilters}
        onFiltersChange={(update: any) => ctx.setProfitFilters(update)}
        employees={ctx.profitAnalysisEmployees}
        clients={ctx.profitAnalysisClients}
        customerTypes={ctx.clientGroups}
        feeTypes={ctx.feeTypes}
        rows={ctx.profitAnalysisPageEntries}
        exportRows={ctx.profitAnalysisRows}
        totalRows={ctx.profitAnalysisRows.length}
        summary={ctx.profitAnalysisSummary}
        page={ctx.profitAnalysisPage}
        pageSize={ctx.profitAnalysisPageSize}
        pageCount={ctx.profitAnalysisPageCount}
        onPageChange={ctx.setProfitAnalysisPage}
        onPageSizeChange={ctx.setProfitAnalysisPageSize}
        onReset={() => {
          ctx.setProfitFilters({ startDate: "", endDate: "", employee: "", customerTypeId: "", feeType: "" });
          ctx.setProfitSearch("");
          ctx.setProfitArrearsOnly(false);
          ctx.setProfitZeroCostOnly(false);
        }}
        formatMoney={ctx.money}
        onOpenClient={(clientId: string, docId?: string) => {
          ctx.setProfitDetailScope({ clientId, docId });
          ctx.setFeeRecordSearch("");
          ctx.setDetailFeePage(1);
          ctx.setDetailPaymentPage(1);
          ctx.setDetailCostPage(1);
          ctx.setRecordTab("fee");
          ctx.setSelectedId(clientId);
          ctx.setActive("clients");
        }}
      />
    </div>
  );
}
