/**
 * 客户成本页签：关联并记录该客户的费用成本，自动汇总总成本与累计利润，供查看客户费用明细时使用。
 */
import { Plus, Settings } from "lucide-react";
import { ToolbarClear } from "./ui";
import type { ReactNode } from "react";
import type { CostItem, RecordItem } from "../types/domain";
import { DashboardPagination, ScrollableRecords } from "./Common";
import { RecordPanel } from "./ModulePages";
import type { RecordTab } from "./ModulePages";
import { costPaymentSummary } from "../services/costPaymentSummary";
import { calculateCostProfit } from "../services/feeSettlement";
import { money } from "../services/formatters";

export default function CustomerCostTab({
  canViewCost,
  canViewInfo,
  onTabChange,
  canManageCostReimbursers,
  onOpenReimburserManager,
  canManageCostSuppliers,
  onOpenSupplierManager,
  canManageCostTypes,
  onOpenCostTypeManager,
  canCreateCost,
  onCreateCost,
  records,
  costItems,
  costRecordSelection,
  onCostRecordSelectionChange,
  detailDocId,
  onClearCostFilter,
  pageEntries,
  rows,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
  startDescending = true,
  onToggleStartSort,
}: {
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  canManageCostReimbursers: boolean;
  onOpenReimburserManager: () => void;
  canManageCostSuppliers: boolean;
  onOpenSupplierManager: () => void;
  canManageCostTypes: boolean;
  onOpenCostTypeManager: () => void;
  canCreateCost: boolean;
  onCreateCost: () => void;
  records: RecordItem[];
  costItems: CostItem[];
  costRecordSelection: string;
  onCostRecordSelectionChange: (value: string) => void;
  detailDocId?: string;
  onClearCostFilter: () => void;
  pageEntries: ReactNode;
  rows: unknown[];
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  startDescending?: boolean;
  onToggleStartSort?: () => void;
}) {
  return (
    <RecordPanel
      className="cost-page"
      active="cost"
      canViewCost={canViewCost}
      canViewInfo={canViewInfo}
      onTabChange={onTabChange}
      description="关联费用单据，记录成本并自动计算利润"
      actions={(
        <>
          <button
            className="secondary-btn small"
            onClick={onOpenReimburserManager}
            disabled={!canManageCostReimbursers}
          >
            <Settings size={15} />
            报销人
          </button>
          <button
            className="secondary-btn small"
            onClick={onOpenSupplierManager}
            disabled={!canManageCostSuppliers}
          >
            <Settings size={15} />
            上下游管理
          </button>
          <button
            className="secondary-btn small"
            onClick={onOpenCostTypeManager}
            disabled={!canManageCostTypes}
          >
            <Settings size={15} />
            费用类型
          </button>
          <button
            className="primary-btn small"
            onClick={onCreateCost}
            disabled={
              !canCreateCost || !records.length
            }
          >
            <Plus size={16} />
            添加成本
          </button>
        </>
      )}
    >
      <div className="cost-record-selector">
        <div className="cost-record-selector-head">
          <div>
            <strong>关联费用</strong>
            <span>
              默认关联当前客户全部费用，可按单据筛选成本和利润
            </span>
          </div>
          <select
            className="cost-record-select"
            value={costRecordSelection}
            onChange={(event) => {
              onCostRecordSelectionChange(event.target.value);
            }}
            disabled={!records.length}
          >
            <option value="">全部费用</option>
            {records.map((record) => (
              <option key={record.docId} value={record.docId}>
                {record.docId} · {record.feeType || "费用明细"} ·{" "}
                {money(record.fee)}
              </option>
            ))}
          </select>
          {detailDocId && <ToolbarClear filtered={true} onClear={onClearCostFilter} />}
        </div>
        {!records.length && (
          <div className="empty">暂无可关联费用单据</div>
        )}
      </div>
      <div className="record-summary cost-payment-summary">
        <div>
          <span>关联费用</span>
          <strong>
            {money(
              records.reduce(
                (sum, record) => sum + record.fee,
                0,
              ),
            )}
          </strong>
        </div>
        <div>
          <span>总成本</span>
          <strong className="red">
            {money(
              costItems.reduce(
                (sum, cost) => sum + cost.amount,
                0,
              ),
            )}
          </strong>
        </div>
        <div>
          <span>总利润</span>
          <strong className="green">
            {money(
              calculateCostProfit(records.reduce(
                (sum, record) => sum + record.fee,
                0,
              ),
                costItems.reduce(
                  (sum, cost) => sum + cost.amount,
                  0,
                )),
            )}
          </strong>
        </div>
        <div>
          <span>未付款</span>
          <strong className="red">
            {money(costPaymentSummary(costItems).unpaid)}
          </strong>
        </div>
      </div>
      <ScrollableRecords className="records-table cost-records-table">
        <div className="record-grid cost-grid record-grid-head">
          <span>费用单据</span>
          <span>费用类型</span>
          <span>报销人</span>
          <span>关联费用</span>
          <span>成本费用</span>
          <span>累计利润</span>
          <span>上下游发票要求</span>
          <span>备注</span>
          <span>附件</span>
          <span>操作员</span>
          {onToggleStartSort
            ? <button className="table-sort-button" type="button" onClick={onToggleStartSort} title={startDescending ? "切换为正序" : "切换为倒序"}>开始时间 {startDescending ? "↓" : "↑"}</button>
            : <span>开始时间</span>}
          <span>添加时间</span>
          <span>操作</span>
        </div>
        {pageEntries}
        {!rows.length && (
          <div className="empty">请至少选择一张费用单据</div>
        )}
      </ScrollableRecords>
      {rows.length > 0 &&
        <div className="cost-record-pagination">
          <DashboardPagination
            total={rows.length}
            page={page}
            pageSize={pageSize}
            pageCount={pageCount}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>}
    </RecordPanel>
  );
}
