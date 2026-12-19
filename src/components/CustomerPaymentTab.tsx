/**
 * 客户回款页签：展示该客户的欠款单据和回款明细，提供添加回款与处理未确认回款的入口。
 */
import { ChevronDown, Plus } from "lucide-react";
import { DashboardPagination, ScrollableRecords } from "./Common";
import { PaymentRecordPanel, PaymentRecordRow } from "./ModulePages";
import type { RecordTab } from "./ModulePages";
import { paymentInvoiceSources as findPaymentInvoiceSources } from "../services/paymentInvoiceSources";
import { money } from "../services/formatters";
import { isPostedReviewProjection } from "../services/fundsHistoryPresentation";
import type { PaymentItem, RecordItem } from "../types/domain";

export default function CustomerPaymentTab({
  canViewCost,
  canViewInfo,
  onTabChange,
  hasUnconfirmedPayment,
  canCreatePayment,
  onOpenPaymentModal,
  arrearsCollapsed,
  onToggleArrears,
  arrearsRecords,
  allRecords,
  paidFor,
  paymentEntries,
  totalPayments,
  canViewInvoiceLedger,
  onOpenSingleInvoice,
  onOpenInvoiceSources,
  fundsSourceFocusId,
  canEditPaymentRecord,
  canDeletePayment,
  onEditPayment,
  onDeletePayment,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
}: {
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  hasUnconfirmedPayment: boolean;
  canCreatePayment: boolean;
  onOpenPaymentModal: () => void;
  arrearsCollapsed: boolean;
  onToggleArrears: () => void;
  arrearsRecords: RecordItem[];
  allRecords: RecordItem[];
  paidFor: (record: RecordItem) => number;
  paymentEntries: PaymentItem[];
  totalPayments: number;
  canViewInvoiceLedger: boolean;
  onOpenSingleInvoice: (source: RecordItem) => void;
  onOpenInvoiceSources: (sources: RecordItem[]) => void;
  fundsSourceFocusId?: string;
  canEditPaymentRecord: boolean;
  canDeletePayment: boolean;
  onEditPayment: (record: PaymentItem) => void;
  onDeletePayment: (record: PaymentItem) => void;
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  return (
    <PaymentRecordPanel
      canViewCost={canViewCost}
      canViewInfo={canViewInfo}
      onTabChange={onTabChange}
      description="查看当前客户的回款单据与明细"
      actions={(
        <>
          {hasUnconfirmedPayment && (
            <button className="primary-btn small" onClick={() => onOpenPaymentModal()}>
              处理未确认回款
            </button>
          )}
          <button
            className="primary-btn small"
            onClick={() => onOpenPaymentModal()}
            disabled={
              !canCreatePayment ||
              !arrearsRecords.some((r) => r.fee > paidFor(r))
            }
          >
            <Plus size={16} />
            添加回款
          </button>
        </>
      )}
    >
      <section
        className={
          "arrears-section " +
          (arrearsCollapsed ? "is-collapsed" : "")
        }
      >
        <button
          type="button"
          className="arrears-section-head"
          onClick={onToggleArrears}
          aria-expanded={!arrearsCollapsed}
        >
          <span>
            <strong>欠款单据</strong>
            <small>查看当前客户未结清的回款单据</small>
          </span>
          <ChevronDown size={17} />
        </button>
        {!arrearsCollapsed && (
          <ScrollableRecords>
            <div className="record-grid record-grid-head">
              <span>欠款单据ID</span>
              <span>费用类型</span>
              <span>应收金额</span>
              <span>已收金额</span>
              <span>剩余欠款</span>
              <span>预计支付时间</span>
            </div>
            {arrearsRecords
              .filter((r) => r.fee > paidFor(r))
              .map((r) => (
                <div className="record-grid" key={r.id}>
                  <strong>{r.docId}</strong>
                  <span>{r.feeType}</span>
                  <strong>{money(r.fee)}</strong>
                  <strong className="green">
                    {money(paidFor(r))}
                  </strong>
                  <strong className="red">
                    {money(r.fee - paidFor(r))}
                  </strong>
                  <span>{r.paymentDate || "待定"}</span>
                </div>
              ))}
            {!arrearsRecords.some((r) => r.fee > paidFor(r)) && (
              <div className="empty">暂无欠款单据</div>
            )}
          </ScrollableRecords>
        )}
      </section>
      <div className="record-head">
        <div>
          <h3>回款明细</h3>
          <span>记录客户回款单据与明细</span>
        </div>
      </div>
      <ScrollableRecords>
        <div className="record-grid payment-detail-grid record-grid-head">
          <span>单据ID</span>
          <span>收款时间</span>
          <span>收款方式</span>
          <span>收款金额</span>
          <span>备注信息</span>
          <span>附件</span>
          <span>操作员</span>
          <span>操作</span>
        </div>
        {paymentEntries.map((p) => (
          <div key={p.id} className={fundsSourceFocusId === p.id ? 'funds-source-highlight' : undefined}>
          <PaymentRecordRow
            key={p.id}
            record={p}
            formatMoney={money}
            canEdit={canEditPaymentRecord && !p.sourceId && p.receiptReview?.status !== 'verified' && !isPostedReviewProjection(p.receiptReview)}
            canDelete={canDeletePayment && !p.sourceId && !p.receiptReview}
            onEdit={(record) => onEditPayment(record as PaymentItem)}
            onDelete={(record) => onDeletePayment(record as PaymentItem)}
            invoiceDetailsDisabled={(() => {
              const sources = findPaymentInvoiceSources(allRecords, p);
              return !sources.some(source => source.inventoryInvoiceRequired ?? source.invoiceRequirement?.status === 'required');
            })()}
            onViewInvoices={canViewInvoiceLedger ? () => {
              const sources = findPaymentInvoiceSources(allRecords, p);
              if (sources.length === 1) onOpenSingleInvoice(sources[0]);
              else onOpenInvoiceSources(sources);
            } : undefined}
          />
          </div>
        ))}
        {!totalPayments && (
          <div className="empty">暂无回款明细</div>
        )}
      </ScrollableRecords>
      {totalPayments > 0 &&
        <DashboardPagination
          total={totalPayments}
          page={page}
          pageSize={pageSize}
          pageCount={pageCount}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />}
    </PaymentRecordPanel>
  );
}
