/**
 * 客户模块共享布局：提供费用、回款、成本、运维资料页签与最近客户面板、客户详情头部等通用页面结构。
 */
import { recordNumber } from '../services/recordNumber';
import { recordStartKey } from '../services/recordStartSort';
import { isLegacyReceiptReview } from '../services/fundsHistoryPresentation';
import { costHasPostedPayment, costPaidAmount, costRemainingAmount, costPaymentStatus } from '../services/costPaymentSummary';
import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import type { Attachment, CostPaymentRecord, CustomerReturnRecord, RecordItem } from "../types/domain";
import { calculateCostProfit } from "../services/feeSettlement";
import { Banknote, Check, Copy, ChevronDown, ChevronRight, Edit3, ExternalLink, FileText, Paperclip, Plus, Search, Trash2 } from "lucide-react";
import { DashboardPagination, Modal } from "./Common";
import "./CustomerInfoRow.css";

type ModulePageProps = {
  children: ReactNode;
  className?: string;
};

/** Shared page boundary for business modules. Keeps layout concerns out of App. */
export function ModulePage({ children, className = "" }: ModulePageProps) {
  return <section className={className}>{children}</section>;
}

export function ClientManagementPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "clients-page"}>{props.children}</ModulePage>;
}

export function FeeDetailPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "panel detail"}>{props.children}</ModulePage>;
}

export function PermissionManagementPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "users-page panel"}>{props.children}</ModulePage>;
}

export function ExpensesPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "company-expenses-page"}>{props.children}</ModulePage>;
}

export function PaymentsPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "payments-page"}>{props.children}</ModulePage>;
}

export type RecordTab = "fee" | "payment" | "cost" | "info";

type RecordTabsProps = {
  active: RecordTab;
  canViewCost: boolean;
  canViewInfo: boolean;
  onChange: (tab: RecordTab) => void;
};

/** Shared tab strip used by customer fee, payment, cost and info details. */
export function RecordTabs({ active, canViewCost, canViewInfo, onChange }: RecordTabsProps) {
  return (
    <div className="record-tabs">
      <button className={`record-tab-fee ${active === "fee" ? "active" : ""}`} onClick={() => onChange("fee")}>费用明细</button>
      <button className={`record-tab-payment ${active === "payment" ? "active" : ""}`} onClick={() => onChange("payment")}>回款明细</button>
      {canViewCost && <button className={`record-tab-cost ${active === "cost" ? "active" : ""}`} onClick={() => onChange("cost")}>成本明细</button>}
      {canViewInfo && <button className={`record-tab-info ${active === "info" ? "active" : ""}`} onClick={() => onChange("info")}>运维资料</button>}
    </div>
  );
}

export type RecentClientItem = {
  id: string;
  name: string;
  company: string;
  phone?: string;
  createdAt?: string;
};

type RecentClientsPanelProps = {
  entries: RecentClientItem[];
  totalClients: number;
  collapsed: boolean;
  page: number;
  pageSize: number;
  pageCount: number;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  formatCreatedAt: (value: string) => string;
  onViewAll?: () => void;
};

export function RecentClientsPanel({ entries, totalClients, collapsed, page, pageSize, pageCount, onToggle, onSelect, onPageChange, onPageSizeChange, formatCreatedAt, onViewAll }: RecentClientsPanelProps) {
  return (
    <div className={`panel dashboard-panel latest-clients-panel ${collapsed ? "is-collapsed" : ""}`}>
      <div className="panel-head">
        <button className="panel-collapse-head" onClick={onToggle} aria-expanded={!collapsed}>
          <div><h3>最近客户</h3><span>按增加时间倒序 · 最近 {entries.length} / {totalClients} 位</span></div>
          <ChevronDown size={17} />
        </button>
        {onViewAll ? <button className="text-btn" onClick={onViewAll}>查看全部 <ChevronRight size={15} /></button> : <span className="latest-clients-count">共 {entries.length} 位</span>}
      </div>
      <div className="dashboard-panel-body">
        <div className="dashboard-client-grid">
          {entries.map((client) => (
            <button className="dashboard-client-card" key={client.id} onClick={() => onSelect(client.id)}>
              <span className="client-avatar">{String(client.name ?? "").slice(0, 1)}</span>
              <span className="dashboard-client-copy">
                <strong>{client.company}</strong>
                <small>{client.name} · {client.phone || "未设置电话"}</small>
                <small>增加时间 {formatCreatedAt(client.createdAt || "")}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
          {!entries.length && <div className="empty">暂无客户记录</div>}
        </div>
        <DashboardPagination total={entries.length} page={page} pageSize={pageSize} pageCount={pageCount} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
      </div>
    </div>
  );
}

type RecordPanelProps = {
  className: string;
  active: RecordTab;
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function RecordPanel({ className, active, canViewCost, canViewInfo, onTabChange, description, actions, children }: RecordPanelProps) {
  return (
    <div className={className}>
      <RecordPanelHeader active={active} canViewCost={canViewCost} canViewInfo={canViewInfo} onTabChange={onTabChange} description={description} actions={actions} />
      {children}
    </div>
  );
}

type RecordPanelHeaderProps = {
  active: RecordTab;
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  description: string;
  actions?: ReactNode;
};

export function RecordPanelHeader({ active, canViewCost, canViewInfo, onTabChange, description, actions }: RecordPanelHeaderProps) {
  return (
    <div className="record-head">
      <div className="record-heading record-heading-stack">
        <RecordTabs active={active} canViewCost={canViewCost} canViewInfo={canViewInfo} onChange={onTabChange} />
        <span>{description}</span>
      </div>
      {actions && <div className="toolbar-actions">{actions}</div>}
    </div>
  );
}

type PaymentRecordPanelProps = Omit<RecordPanelHeaderProps, "active"> & {
  children: ReactNode;
};

export function PaymentRecordPanel({ canViewCost, canViewInfo, onTabChange, description, actions, children }: PaymentRecordPanelProps) {
  return (
    <PaymentsPage className="arrears-page">
      <RecordPanelHeader active="payment" canViewCost={canViewCost} canViewInfo={canViewInfo} onTabChange={onTabChange} description={description} actions={actions} />
      {children}
    </PaymentsPage>
  );
}

type CustomerDetailHeaderProps = {
  company: string;
  name: string;
  createdAt: string;
  phone?: string;
  email?: string;
  onBack: () => void;
};

export function CustomerDetailHeader({ company, name, createdAt, phone, email, onBack }: CustomerDetailHeaderProps) {
  return (
    <>
      <div className="detail-head">
        <div>
          <div className="detail-avatar">{name.slice(0, 1)}</div>
          <div><h3>{company}</h3><span>{name} · 添加于 {createdAt}</span></div>
        </div>
        <div className="detail-actions">
          <button className="secondary-btn small" onClick={onBack} aria-label="返回客户管理" title="返回客户管理">
            返回客户管理
          </button>
        </div>
      </div>
      <div className="contact-strip">
        <span>{name}</span>
        <span>{phone || "未设置电话"}</span>
        <span>微信号：{email || "未设置"}</span>
      </div>
    </>
  );
}

type ClientListToolbarProps = {
  search: string;
  canCreate: boolean;
  onSearchChange: (value: string) => void;
  onAdd: () => void;
};

export function ClientListToolbar({ search, canCreate, onSearchChange, onAdd }: ClientListToolbarProps) {
  return (
    <div className="page-toolbar client-list-toolbar">
      <div className="client-list-toolbar-spacer" aria-hidden="true" />
      <div className="toolbar-actions">
        <div className="search-wrap">
          <Search size={17} />
          <input placeholder="搜索客户、地区或客户类型" value={search} onChange={(event) => onSearchChange(event.target.value)} />
        </div>
        <button className="primary-btn" onClick={onAdd} disabled={!canCreate}><Plus size={17} />添加客户</button>
      </div>
    </div>
  );
}

type RecordSummaryProps = {
  total: string;
  paid: string;
  unpaid: string;
  refundable?: string;
  refunded?: string;
};

export function RecordSummary({ total, paid, unpaid, refundable, refunded }: RecordSummaryProps) {
  return (
    <div className={`record-summary${refundable !== undefined ? ' fee-refund-summary' : ''}`}>
      <div><span>应收金额</span><strong>{total}</strong></div>
      <div><span>累计收款</span><strong className="green">{paid}</strong></div>
      {refunded !== undefined && <div><span>累计退款</span><strong>{refunded}</strong></div>}
      <div><span>待收款</span><strong className="red">{unpaid}</strong></div>
      {refundable !== undefined && <div><span>待退款</span><strong className="red">{refundable}</strong></div>}
    </div>
  );
}

export function FeeRecordTableHeader({ startDescending, onToggleStartSort }: { startDescending?: boolean; onToggleStartSort?: () => void } = {}) {
  return (
    <div className="record-grid fee-record-grid record-grid-head">
      <span>单据ID</span><span>费用类型</span><span>业务经理</span><span>费用</span>
      <span>累计收款 / 退款</span><span>待收 / 待退</span>
      {onToggleStartSort
        ? <button className="table-sort-button" type="button" onClick={onToggleStartSort} title={startDescending ? "切换为正序" : "切换为倒序"}>开始时间 {startDescending ? "↓" : "↑"}</button>
        : <span>开始时间</span>}
      <span>结束时间</span><span>预计支付时间</span><span>客户发票要求</span><span>附件</span><span>备注</span><span>操作员</span><span />
    </div>
  );
}

type RecordAttachment = { id: string; name: string; url: string };

export function RecordAttachmentLinks({ attachments, iconOnly = false }: { attachments?: RecordAttachment[]; iconOnly?: boolean }) {
  return <div className={`detail-attachment-links${iconOnly ? " detail-attachment-icons" : ""}`}>{attachments?.length
    ? attachments.map((attachment) => <a key={attachment.id} className={iconOnly ? "icon-btn" : undefined} href={attachment.url} target="_blank" rel="noopener noreferrer" aria-label={`打开附件 ${attachment.name}`} title={`打开附件 ${attachment.name}`}>{iconOnly ? <Paperclip size={16} aria-hidden="true" /> : attachment.name}</a>)
    : <span className={iconOnly ? 'record-empty-value' : undefined}>{iconOnly ? '-' : '无附件'}</span>}</div>;
}

export type FeeRecordRowItem = { recordNumber?: string;
  invoiceRequirementLabel?: string;
  invoiceRequirement?: RecordItem['invoiceRequirement'];
  originalFee?: number;
  customerReturns?: CustomerReturnRecord[];
  reversed?: boolean;
  operatorId?: string;
  operatorName?: string;
  id: string;
  docId?: string;
  projectName?: string;
  note?: string;
  feeType?: string;
  employee?: string;
  fee: number;
  method?: string;
  recordDate?: string;
  start?: string;
  end?: string;
  paymentDate?: string;
  attachments?: RecordAttachment[];
};

type FeeRecordRowProps = {
  onViewInvoices?: () => void;
  onViewSource?: () => void;
  onViewReturn?: (id: string) => void;
  record: FeeRecordRowItem;
  paid: number;
  refunded?: number;
  formatMoney: (value: number) => string;
  canEdit: boolean;
  canAddPayment: boolean;
  canDelete: boolean;
  onEdit: (record: FeeRecordRowItem) => void;
  onAddPayment: (record: FeeRecordRowItem) => void;
  onDelete: (record: FeeRecordRowItem) => void;
  onNotify: (message: string) => void;
};

export function FeeRecordRow({
  onViewInvoices,
  onViewSource,
  onViewReturn,
  record,
  paid,
  refunded = 0,
  formatMoney,
  canEdit,
  canAddPayment,
  canDelete,
  onEdit,
  onAddPayment,
  onDelete,
  onNotify,
}: FeeRecordRowProps) {
  const [returnsExpanded, setReturnsExpanded] = useState(false);
  const unpaid = Math.max(0, record.fee - paid);
  const refundable = Math.max(0, paid - record.fee);
  const returns = record.customerReturns || [];
  const returnedAmount = returns.filter(item => item.reducesFee).reduce((sum, item) => sum + item.amount, 0);
  const returnRefundAmount = returns.reduce((sum, item) => sum + (item.refundAmount ?? 0), 0);
  const fullyReturned = returnedAmount > 0 && record.fee === 0;
  const displayedFee = fullyReturned ? record.originalFee ?? returnedAmount : record.fee;
  return (
    <>
    <div className="record-grid fee-record-grid" key={record.id}>
      <div>
        <strong>{record.docId || record.id}</strong>
        {record.reversed && <span className="fee-reversed-status">已撤销</span>}
        {record.projectName && <small>{record.projectName}</small>}
        {onViewSource && <button type="button" className="fee-source-link" onClick={onViewSource}><ExternalLink size={12} />来源单据</button>}
      </div>
      <span>{record.feeType || "维护费"}</span>
      <span>{record.employee || "未设置"}</span>
      <div className="fee-return-amount"><strong title={fullyReturned ? '原费用金额（当前应收为0）' : returnedAmount > 0 ? '退货后应收' : '费用金额'}>{formatMoney(displayedFee)}</strong>{returnedAmount > 0 && !fullyReturned && <small className="fee-amount-caption">退货后应收</small>}</div>
      <div className="fee-money-cell"><strong className="green" title="累计收款">{formatMoney(paid + refunded)}</strong>{refunded > 0 && <small className="fee-refunded-caption">已退 {formatMoney(refunded)}</small>}</div>
      <div className={`fee-money-cell${refundable > 0 ? ' fee-refund-pending' : ''}`}><strong className={unpaid || refundable ? "red" : "green"}>{formatMoney(refundable > 0 ? refundable : unpaid)}</strong><small className="fee-amount-caption">{refundable > 0 ? '待退款' : unpaid > 0 ? '待收款' : '已结清'}</small></div>
      <div><strong>{record.recordDate || record.start}</strong></div>
      <span>{record.end || "待定"}</span>
      <span>{record.paymentDate || "待定"}</span>
      <span className="fee-invoice-requirement">{record.invoiceRequirementLabel || (record.invoiceRequirement?.status === 'required' ? invoiceTypes[record.invoiceRequirement.invoiceType || ''] || '需要发票' : record.invoiceRequirement?.status === 'notRequired' ? '不需要发票' : '请选择')}</span>
      <RecordAttachmentLinks attachments={record.attachments} iconOnly />
      <span className={`fee-note-cell${record.note?.trim() ? '' : ' record-empty-value'}`}>{record.note?.trim() || "-"}</span>
      <span>{record.operatorName || record.operatorId || "未记录"}</span>
      <div className="record-actions">
        <button className="icon-btn" onClick={() => onEdit(record)} disabled={!canEdit || record.reversed} aria-label="编辑费用明细" title="编辑费用明细">
          <Edit3 size={15} />
        </button>
        {onViewInvoices && <button type="button" className="icon-btn" title={record.invoiceRequirement?.status === 'notRequired' ? '不需要发票' : '发票明细'} aria-label="查看费用发票" disabled={record.invoiceRequirement?.status === 'notRequired'} onClick={onViewInvoices}><FileText size={15} /></button>}
        <button
          className="icon-btn payment-action"
          onClick={() => unpaid > 0 ? onAddPayment(record) : onNotify("该单据已结清")}
          disabled={!canAddPayment || record.reversed}
          aria-label="添加回款"
          title={unpaid > 0 ? "添加回款" : "该单据已结清"}
        >
          <Banknote size={15} />
        </button>
        <button className="icon-btn danger" onClick={() => onDelete(record)} disabled={!canDelete || record.reversed} aria-label="删除费用明细" title="删除费用明细">
          <Trash2 size={15} />
        </button>
        {returns.length > 0 && <button className="icon-btn" aria-label={returnsExpanded ? '收起退货记录' : '展开退货记录'} title={`退货记录（${returns.length}）`} aria-expanded={returnsExpanded} onClick={() => setReturnsExpanded(value => !value)}>{returnsExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>}
      </div>
    </div>
    {returns.length > 0 && returnsExpanded && <div className="fee-return-records">
      <div className="fee-return-summary"><strong>退货记录 <span>{returns.length} 笔</span></strong>{returnedAmount > 0 && <div><span>原金额 <b>{formatMoney(record.originalFee ?? record.fee + returnedAmount)}</b></span><span>应退款金额 <b>{formatMoney(returnRefundAmount)}</b></span><span>当前应收 <b>{formatMoney(record.fee)}</b></span></div>}</div>
      <div className="fee-return-row fee-return-head"><span>退货单号</span><span>日期</span><span>应退款金额</span><span>费用调整</span><span>操作员</span><span>备注</span></div>
      {returns.map(item => <div className="fee-return-row" key={item.id}>
        {onViewReturn ? <button className="fee-return-link" onClick={() => onViewReturn(item.id)} title="查看退货单">{item.id}</button> : <span>{item.id}</span>}
        <span>{item.date}</span><strong>{formatMoney(item.refundAmount ?? 0)}</strong><span>{item.reducesFee ? '已冲减应收' : '原费用不变'}</span><span>{item.operatorName || item.operatorId || '未记录'}</span><span>{item.note || '无备注'}</span>
      </div>)}
    </div>}
    </>
  );
}

export type PaymentRecordRowItem = { recordNumber?: string;
  receiptReview?: import('../types/domain').ReceiptReview;
  operatorId?: string;
  operatorName?: string;
  id: string;
  docId: string;
  paymentDate: string;
  method: string;
  amount: number;
  note?: string;
  attachments?: RecordAttachment[];
};

type PaymentRecordRowProps = {
  record: PaymentRecordRowItem;
  formatMoney: (value: number) => string;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: (record: PaymentRecordRowItem) => void;
  onDelete: (record: PaymentRecordRowItem) => void;
  onViewInvoices?: (record: PaymentRecordRowItem) => void;
  invoiceDetailsDisabled?: boolean;
};

export function PaymentRecordRow({ record, formatMoney, canEdit, canDelete, onEdit, onDelete, onViewInvoices, invoiceDetailsDisabled = false }: PaymentRecordRowProps) {
  const legacyReview = isLegacyReceiptReview(record.receiptReview) ? record.receiptReview : undefined;
  const rejected = legacyReview?.status === 'rejected';
  return (
    <div className={`record-grid payment-detail-grid${rejected ? ' payment-rejected-row' : ''}`} key={record.id}>
      <div><strong className={rejected ? 'payment-rejected-value' : undefined}>{record.docId}</strong>{record.recordNumber && <small>记录编号：{recordNumber(record)}</small>}{legacyReview && <small className={rejected ? 'funds-rejected-status payment-rejected-value' : ''}>{({ pending: '待补录', rejected: '已驳回', verified: '已入账' })[legacyReview.status]}</small>}</div>
      <span>{record.paymentDate}</span>
      <span>{record.method}</span>
      <strong className={rejected ? 'payment-rejected-value' : 'green'}>{formatMoney(record.amount)}</strong>
      <span>{record.note || "无备注"}</span>
      <RecordAttachmentLinks attachments={record.attachments} />
      <span>{record.operatorName || record.operatorId || "未记录"}</span>
      <div className="record-actions">
        {onViewInvoices && !invoiceDetailsDisabled && <button type="button" className="icon-btn business-invoice-detail-icon" title="发票明细" onClick={() => onViewInvoices(record)} aria-label={`查看回款关联发票 ${record.id}`}><FileText size={15} /></button>}
        <button className="icon-btn" onClick={() => onEdit(record)} disabled={!canEdit} aria-label="修改回款" title="修改回款">
          <Edit3 size={15} />
        </button>
        <button className="icon-btn danger" onClick={() => onDelete(record)} disabled={!canDelete} aria-label="删除回款" title="删除回款">
          <Trash2 size={15} />
        </button>
      </div>
    </div>
  );
}

export type CostRecordRowItem = { id: string; docId: string; projectName?: string; feeType?: string; fee: number; start?: string; recordDate?: string };
export type CostRecordItem = { sourceId?: string; invoiceRequirement?: RecordItem['invoiceRequirement']; recordNumber?: string; operatorId?: string; operatorName?: string; id: string; createdAt?: string; reimburser?: string; amount: number; costType?: string; paymentStatus?: "paid" | "unpaid"; paymentRecords?: CostPaymentRecord[]; note?: string; attachments?: RecordAttachment[] };
export function costInvoiceRequirementLabel(cost?: CostRecordItem | null) {
  const requirement = cost?.invoiceRequirement;
  return requirement?.status === 'required' ? invoiceTypes[requirement.invoiceType || ''] || '需要发票' : requirement?.status === 'notRequired' ? '不含票' : '-';
}

export function CostRecordGroup({ record, costs, formatMoney, canCreate, onCreate, children, targetCostId, expanded: expandedProp, onToggle }: { record: CostRecordRowItem; costs: CostRecordItem[]; formatMoney: (value: number) => string; canCreate: boolean; onCreate: (docId: string) => void; children: ReactNode; targetCostId?: string; expanded?: boolean; onToggle?: () => void }) {
  // 展开状态由 App 的 expandedCostGroups 受控（并入导航快照），未传时退回 targetCostId 判定。
  const expanded = expandedProp ?? Boolean(targetCostId);
  useEffect(() => {
    if (!expanded || !targetCostId) return;
    let target: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let tries = 0;
    const locate = () => {
      target = document.getElementById(`cost-record-${targetCostId}`);
      if (!target) {
        // 目标行可能在分页切换后才挂载：继续等几帧。
        if (++tries < 120) frame = requestAnimationFrame(locate);
        return;
      }
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("cost-record-target");
      timer = setTimeout(() => target?.classList.remove("cost-record-target"), 3000);
    };
    frame = requestAnimationFrame(locate);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      target?.classList.remove("cost-record-target");
    };
  }, [expanded, targetCostId]);
  const total = costs.reduce((sum, cost) => sum + cost.amount, 0);
  const profit = calculateCostProfit(record.fee, total);
  return <div className={`cost-record-group${expanded ? " is-expanded" : ""}`}>
    <div className="record-grid cost-grid cost-record-summary">
      <div><strong>{record.docId}</strong>{record.projectName && <small>{record.projectName}</small>}<small>共 {costs.length} 笔成本</small></div>
      <span>{record.feeType || "未设置"}</span><span>-</span><strong>{formatMoney(record.fee)}</strong><strong>{formatMoney(total)}</strong><strong className={profit >= 0 ? "green" : "red"}>{formatMoney(profit)}</strong><span>-</span><span>费用单据汇总</span><span>-</span><span>-</span><span>{recordStartKey(record) || "-"}</span><span>-</span>
      <div className="record-actions"><button className="icon-btn" disabled={!canCreate} title="添加成本费用" aria-label={`为${record.docId}添加成本费用`} onClick={() => onCreate(record.docId)}><Plus size={15} /></button><button type="button" className="icon-btn" title={expanded ? "收缩成本明细" : "展开成本明细"} aria-label={`${expanded ? "收缩" : "展开"}${record.docId}成本明细`} aria-expanded={expanded} onClick={() => onToggle?.()}>{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></div>
    </div>
    {expanded && children}
  </div>;
}

type CostRecordRowProps = { record: CostRecordRowItem; cost: CostRecordItem | null; previousCost: number; index: number; showCreate?: boolean; invoiceAction?: ReactNode; formatMoney: (value: number) => string; canEdit: boolean; canDelete: boolean; canCreate: boolean; onEdit: (cost: CostRecordItem) => void; onDelete: (cost: CostRecordItem) => void; onCreate: (docId: string) => void };
export function CostRecordRow({ record, cost, previousCost, index, showCreate = true, invoiceAction, formatMoney, canEdit, canDelete, canCreate, onEdit, onDelete, onCreate }: CostRecordRowProps) {
  const income = record.fee;
  const profit = calculateCostProfit(income, previousCost + (cost?.amount ?? 0));
  const costLabel = cost?.costType === "商品退货" && cost.amount <= 0 ? "退货冲回" : `第 ${index + 1} 笔成本`;
  const paymentReviews = cost?.paymentRecords?.filter(payment => isLegacyReceiptReview(payment.paymentReview)) || [];
  // 票 31：有已入账付款的成本不能直接删除，要先在付款记录里删除那笔付款（作废资金分录）。
  const postedPayment = costHasPostedPayment(cost);
  const deleteHint = postedPayment ? '请先删除付款记录' : undefined;
  return <div className="record-grid cost-grid cost-record-row" key={cost?.id || `${record.docId}-empty`}>
    <div>{cost && !cost.sourceId && cost.recordNumber
      ? <button type="button" className="cost-expense-number" aria-label={`打开上下游费用单据 ${recordNumber(cost)}`} onClick={() => onEdit(cost)}>{recordNumber(cost)}</button>
      : <strong>{record.docId}</strong>}
      {cost && <small>{costLabel}{cost.recordNumber ? `${cost.sourceId ? ' · ' : ' · 客户费用单据 '}${cost.sourceId ? recordNumber(cost) : record.docId}` : ''}</small>}</div>
    <span>{record.feeType || "未设置"}</span><span>{cost?.reimburser || "未设置"}</span><strong>{formatMoney(income)}</strong>
    <div><strong className={cost ? "red" : "cost-empty-value"}>{cost ? formatMoney(cost.amount) : "暂无成本记录"}</strong>{cost && <>{costPaymentStatus(cost) && <small className={costPaymentStatus(cost) === "paid" ? "green" : "red"}>{costPaymentStatus(cost) === "paid" ? "已付款" : cost.paymentRecords?.length ? null : "未付款"}</small>}{!!cost.paymentRecords?.length && <small>已付 {formatMoney(costPaidAmount(cost))} · 未付 {formatMoney(costRemainingAmount(cost))}</small>}</>}</div>
    <strong className={profit >= 0 ? "green" : "red"} title="关联费用减去截至本条的累计净成本（退货冲回成本）">{formatMoney(profit)}</strong>
    <span className="cost-invoice-requirement">{costInvoiceRequirementLabel(cost)}</span>
    <span className="cost-note-cell">{cost?.note || "暂无备注"}{paymentReviews.map(payment => <small key={payment.id} className={payment.paymentReview?.status === 'rejected' ? 'red' : ''}>{payment.paymentReview?.status === 'rejected' ? `付款已驳回：${payment.paymentReview.rejectionReason}` : payment.paymentReview?.status === 'verified' ? '付款已入账' : '付款待补录'}</small>)}</span><RecordAttachmentLinks attachments={cost?.attachments} />
    <span>{cost ? cost.operatorName || cost.operatorId || "未记录" : "-"}</span>
    <span>{recordStartKey(record) || "-"}</span>
    <span>{cost?.createdAt ? <time dateTime={cost.createdAt}>{cost.createdAt.slice(0, 10)}</time> : "-"}</span>
    <div className="record-actions">{cost && <><button className="icon-btn" onClick={() => onEdit(cost)} disabled={!canEdit} aria-label={`修改${record.docId}第${index + 1}笔成本费用`} title="修改成本费用"><Edit3 size={15} /></button>{invoiceAction}<button className="icon-btn danger" onClick={() => onDelete(cost)} disabled={!canDelete} aria-label={`删除${record.docId}第${index + 1}笔成本费用`} title={deleteHint || "删除成本费用"}><Trash2 size={15} /></button></>}{showCreate && index === 0 ? <button className="icon-btn" onClick={() => onCreate(record.docId)} disabled={!canCreate} aria-label={`为${record.docId}添加成本费用`} title="添加成本费用"><Plus size={15} /></button> : !invoiceAction && <span className="cost-action-placeholder" aria-hidden="true" />}</div>
  </div>;
}

type CustomerInfoRowProps = { attachments?: Attachment[]; operatorName?: string; operatorId?: string; id: string; name: string; note?: string; canEdit: boolean; canDelete: boolean; onEdit: () => void; onDelete: () => void };
export function CustomerInfoRow({ id, name, note, attachments = [], operatorName, operatorId, canEdit, canDelete, onEdit, onDelete }: CustomerInfoRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const displayNote = (note || "无备注").replace(/\r\n?/g, "\n").replace(/\n[\t ]*\n(?:[\t ]*\n)+/g, "\n\n");
  const summaryRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const element = summaryRef.current;
    if (!element) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [note]);
  useEffect(() => {
    if (!detailOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetailOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [detailOpen]);
  const operator = operatorName || operatorId || "未记录";
  const attachmentLinks = <div className="attachment-list">{attachments.map(file => <a key={file.id} className="icon-btn" href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={`打开附件 ${file.name}`}><Paperclip size={16} /></a>)}</div>;
  return <>
    <div className="customer-info-row" key={id}>
      <button type="button" className="customer-info-name" onClick={() => setDetailOpen(true)}>{name}</button>
      <div className="customer-info-summary">
        <p ref={summaryRef} className={`customer-info-note${expanded ? " expanded" : ""}`}>{displayNote}</p>
        {(overflows || expanded) && <button type="button" className="customer-info-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : "展开全文"}<ChevronDown size={14} /></button>}
      </div>
      <div className="customer-info-attachments">{attachments.length > 0 ? attachmentLinks : "—"}</div>
      <span className="customer-info-operator">{operator}</span>
      <div className="record-actions"><button className="icon-btn" onClick={onEdit} disabled={!canEdit} aria-label={`编辑${name}`} title="编辑运维资料"><Edit3 size={15} /></button><button className="icon-btn danger" onClick={onDelete} disabled={!canDelete} aria-label={`删除${name}`} title="删除运维资料"><Trash2 size={15} /></button></div>
    </div>
    {detailOpen && <Modal title="运维资料详情" className="customer-info-detail" onClose={() => setDetailOpen(false)}>
      <section role="dialog" aria-label="运维资料详情" aria-modal="true" className="customer-info-detail-body">
        <div className="customer-info-detail-heading"><h4>{name}</h4><button type="button" className="icon-btn" aria-label="复制全文" title="复制全文" onClick={async () => {
          try { await navigator.clipboard.writeText(note || ""); setCopyStatus("已复制"); }
          catch { setCopyStatus("复制失败，请选择文本复制"); }
        }}>{copyStatus === "已复制" ? <Check size={16} /> : <Copy size={16} />}</button></div>
        <div className="customer-info-detail-meta">操作员：{operator}<span role="status">{copyStatus}</span></div>
        <div className="customer-info-detail-note">{displayNote}</div>
        {attachments.length > 0 && attachmentLinks}
      </section>
    </Modal>}
  </>;
}
