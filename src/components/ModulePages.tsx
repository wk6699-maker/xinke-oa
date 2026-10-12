import type { ReactNode } from "react";
import { Banknote, ChevronDown, ChevronRight, Edit3, Plus, Search, Trash2 } from "lucide-react";
import { DashboardPagination } from "./Common";

type ModulePageProps = {
  children: ReactNode;
  className?: string;
};

/** Shared page boundary for business modules. Keeps layout concerns out of App. */
export function ModulePage({ children, className = "" }: ModulePageProps) {
  return <section className={className}>{children}</section>;
}

export function ClientsPage(props: ModulePageProps) {
  return <ModulePage className={props.className || "clients-page"}>{props.children}</ModulePage>;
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
  onChange: (tab: RecordTab) => void;
};

/** Shared tab strip used by customer fee, payment, cost and info details. */
export function RecordTabs({ active, canViewCost, onChange }: RecordTabsProps) {
  return (
    <div className="record-tabs">
      <button className={active === "fee" ? "active" : ""} onClick={() => onChange("fee")}>费用明细</button>
      <button className={active === "payment" ? "active" : ""} onClick={() => onChange("payment")}>回款明细</button>
      {canViewCost && <button className={active === "cost" ? "active" : ""} onClick={() => onChange("cost")}>成本明细</button>}
      <button className={active === "info" ? "active" : ""} onClick={() => onChange("info")}>运维资料</button>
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
              <span className="client-avatar">{client.name.slice(0, 1)}</span>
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
  onTabChange: (tab: RecordTab) => void;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function RecordPanel({ className, active, canViewCost, onTabChange, description, actions, children }: RecordPanelProps) {
  return (
    <div className={className}>
      <RecordPanelHeader active={active} canViewCost={canViewCost} onTabChange={onTabChange} description={description} actions={actions} />
      {children}
    </div>
  );
}

type RecordPanelHeaderProps = {
  active: RecordTab;
  canViewCost: boolean;
  onTabChange: (tab: RecordTab) => void;
  description: string;
  actions?: ReactNode;
};

export function RecordPanelHeader({ active, canViewCost, onTabChange, description, actions }: RecordPanelHeaderProps) {
  return (
    <div className="record-head">
      <div className="record-heading record-heading-stack">
        <RecordTabs active={active} canViewCost={canViewCost} onChange={onTabChange} />
        <span>{description}</span>
      </div>
      {actions && <div className="toolbar-actions">{actions}</div>}
    </div>
  );
}

type PaymentRecordPanelProps = Omit<RecordPanelHeaderProps, "active"> & {
  children: ReactNode;
};

export function PaymentRecordPanel({ canViewCost, onTabChange, description, actions, children }: PaymentRecordPanelProps) {
  return (
    <PaymentsPage className="arrears-page">
      <RecordPanelHeader active="payment" canViewCost={canViewCost} onTabChange={onTabChange} description={description} actions={actions} />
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
};

export function RecordSummary({ total, paid, unpaid }: RecordSummaryProps) {
  return (
    <div className="record-summary">
      <div><span>总费用</span><strong>{total}</strong></div>
      <div><span>已支付</span><strong className="green">{paid}</strong></div>
      <div><span>未支付</span><strong className="red">{unpaid}</strong></div>
    </div>
  );
}

export function FeeRecordTableHeader() {
  return (
    <div className="record-grid fee-record-grid record-grid-head">
      <span>单据ID</span><span>费用类型</span><span>业务经理</span><span>费用</span>
      <span>已支付</span><span>未支付</span><span>支付信息</span><span>开始时间</span>
      <span>结束时间</span><span>预计支付时间</span><span>附件</span><span />
    </div>
  );
}

type RecordAttachment = { id: string; name: string; url: string };

function RecordAttachmentLinks({ attachments }: { attachments?: RecordAttachment[] }) {
  return <div className="detail-attachment-links">{attachments?.length
    ? attachments.map((attachment) => <a key={attachment.id} href={attachment.url} target="_blank" rel="noopener noreferrer" title={`打开附件 ${attachment.name}`}>{attachment.name}</a>)
    : <span>无附件</span>}</div>;
}

export type FeeRecordRowItem = {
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
  record: FeeRecordRowItem;
  paid: number;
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
  record,
  paid,
  formatMoney,
  canEdit,
  canAddPayment,
  canDelete,
  onEdit,
  onAddPayment,
  onDelete,
  onNotify,
}: FeeRecordRowProps) {
  const unpaid = record.fee - paid;
  return (
    <div className="record-grid fee-record-grid" key={record.id}>
      <div>
        <strong>{record.docId || record.id}</strong>
        <small>
          {[record.projectName && `项目：${record.projectName}`, record.note || "无备注"]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      <span>{record.feeType || "维护费"}</span>
      <span>{record.employee || "未设置"}</span>
      <strong>{formatMoney(record.fee)}</strong>
      <strong className="green">{formatMoney(paid)}</strong>
      <strong className={unpaid ? "red" : "green"}>{formatMoney(unpaid)}</strong>
      <div><span>{record.method || "未设置"}</span></div>
      <div><strong>{record.recordDate || record.start}</strong></div>
      <span>{record.end || "待定"}</span>
      <span>{record.paymentDate || "待定"}</span>
      <RecordAttachmentLinks attachments={record.attachments} />
      <div className="record-actions">
        <button className="icon-btn" onClick={() => onEdit(record)} disabled={!canEdit} aria-label="编辑费用明细" title="编辑费用明细">
          <Edit3 size={15} />
        </button>
        <button
          className="icon-btn payment-action"
          onClick={() => unpaid > 0 ? onAddPayment(record) : onNotify("该单据已结清")}
          disabled={!canAddPayment}
          aria-label="添加回款"
          title={unpaid > 0 ? "添加回款" : "该单据已结清"}
        >
          <Banknote size={15} />
        </button>
        <button className="icon-btn danger" onClick={() => onDelete(record)} disabled={!canDelete} aria-label="删除费用明细" title="删除费用明细">
          <Trash2 size={15} />
        </button>
      </div>
    </div>
  );
}

export type PaymentRecordRowItem = {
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
};

export function PaymentRecordRow({ record, formatMoney, canEdit, canDelete, onEdit, onDelete }: PaymentRecordRowProps) {
  return (
    <div className="record-grid payment-detail-grid" key={record.id}>
      <strong>{record.docId}</strong>
      <span>{record.paymentDate}</span>
      <span>{record.method}</span>
      <strong className="green">{formatMoney(record.amount)}</strong>
      <span>{record.note || "无备注"}</span>
      <RecordAttachmentLinks attachments={record.attachments} />
      <div className="record-actions">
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

export type CostRecordRowItem = { id: string; docId: string; feeType?: string; fee: number };
export type CostRecordItem = { id: string; reimburser?: string; amount: number; note?: string; attachments?: RecordAttachment[] };
type CostRecordRowProps = { record: CostRecordRowItem; cost: CostRecordItem | null; index: number; formatMoney: (value: number) => string; canEdit: boolean; canDelete: boolean; canCreate: boolean; onEdit: (cost: CostRecordItem) => void; onDelete: (cost: CostRecordItem) => void; onCreate: (docId: string) => void };
export function CostRecordRow({ record, cost, index, formatMoney, canEdit, canDelete, canCreate, onEdit, onDelete, onCreate }: CostRecordRowProps) {
  const profit = record.fee - (cost?.amount ?? 0);
  return <div className="record-grid cost-grid cost-record-row" key={cost?.id || `${record.docId}-empty`}>
    <div><strong>{record.docId}</strong>{index > 0 && <small>第 {index + 1} 笔成本</small>}</div>
    <span>{record.feeType || "未设置"}</span><span>{cost?.reimburser || "未设置"}</span><strong>{formatMoney(record.fee)}</strong>
    <strong className={cost ? "red" : "cost-empty-value"}>{cost ? formatMoney(cost.amount) : "暂无成本记录"}</strong>
    <strong className={profit >= 0 ? "green" : "red"}>{formatMoney(profit)}</strong><span className="cost-note-cell">{cost?.note || "暂无备注"}</span><RecordAttachmentLinks attachments={cost?.attachments} />
    <div className="record-actions">{cost && <><button className="icon-btn" onClick={() => onEdit(cost)} disabled={!canEdit} aria-label={`修改${record.docId}第${index + 1}笔成本费用`} title="修改成本费用"><Edit3 size={15} /></button><button className="icon-btn danger" onClick={() => onDelete(cost)} disabled={!canDelete} aria-label={`删除${record.docId}第${index + 1}笔成本费用`} title="删除成本费用"><Trash2 size={15} /></button></>}{index === 0 ? <button className="icon-btn" onClick={() => onCreate(record.docId)} disabled={!canCreate} aria-label={`为${record.docId}添加成本费用`} title="添加成本费用"><Plus size={15} /></button> : <span className="cost-action-placeholder" aria-hidden="true" />}</div>
  </div>;
}

type CustomerInfoRowProps = { id: string; name: string; note?: string; canEdit: boolean; canDelete: boolean; onEdit: () => void; onDelete: () => void };
export function CustomerInfoRow({ id, name, note, canEdit, canDelete, onEdit, onDelete }: CustomerInfoRowProps) {
  return <div className="customer-info-row" key={id}><strong>{name}</strong><span>{note || "无备注"}</span><div className="record-actions"><button className="icon-btn" onClick={onEdit} disabled={!canEdit} aria-label={`编辑${name}`} title="编辑运维资料"><Edit3 size={15} /></button><button className="icon-btn danger" onClick={onDelete} disabled={!canDelete} aria-label={`删除${name}`} title="删除运维资料"><Trash2 size={15} /></button></div></div>;
}
