/**
 * 公司信息记录面板：集中展示公司账号、用户名、密码、网址与备注，支持搜索、分页及增删改。
 */
import { Edit3, Eye, Plus, Search, Trash2 } from "lucide-react";
import { DashboardPagination, ScrollableRecords } from "./Common";

export type CompanyInfoEntryView = { operatorId?: string; operatorName?: string; id: string; name: string; username: string; password: string; url: string; note: string };
const externalUrl = (value: string) => /^(https?:\/\/|mailto:|tel:)/i.test(value.trim()) ? value.trim() : `https://${value.trim()}`;

export function CompanyInfoPanel({ entries, pageEntries, search, onSearchChange, page, pageSize, pageCount, onPageChange, onPageSizeChange, canCreate, canEdit, canDelete, canViewPassword, onAdd, onEdit, onDelete, revealedPasswords, onReveal }: {
  entries: CompanyInfoEntryView[]; pageEntries: CompanyInfoEntryView[]; search: string; onSearchChange: (value: string) => void; page: number; pageSize: number; pageCount: number; onPageChange: (page: number) => void; onPageSizeChange: (size: number) => void; canCreate: boolean; canEdit: boolean; canDelete: boolean; canViewPassword: boolean; onAdd: () => void; onEdit: (entry: CompanyInfoEntryView) => void; onDelete: (id: string) => void; revealedPasswords: Record<string, string>; onReveal: (id: string) => void;
}) {
  return <section className="daily-expenses-page company-info-page">
    <div className="panel-head daily-expenses-head"><div className="daily-expenses-title"><h3>公司信息记录</h3><label className="daily-expense-search company-info-search" aria-label="搜索公司信息记录"><Search size={15} /><input value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="搜索名称、用户名、网址、备注" /></label><span>集中管理公司账号、网址和备注信息</span></div><div className="toolbar-actions"><button className="primary-btn small" disabled={!canCreate} onClick={onAdd}><Plus size={16} />添加信息记录</button></div></div>
    <ScrollableRecords className="company-info-table"><div className="company-info-row company-info-head"><span>名称</span><span>用户名</span><span>密码</span><span>网址</span><span>备注</span><span>操作员</span><span>操作</span></div>{pageEntries.map((entry) => <div className="company-info-row" key={entry.id}><strong>{entry.name}</strong><span>{entry.username}</span><span>{revealedPasswords[entry.id] || "******"}</span>{entry.url ? <a href={externalUrl(entry.url)} target="_blank" rel="noopener noreferrer">{entry.url}</a> : <span>无网址</span>}<span>{entry.note}</span><span>{entry.operatorName || entry.operatorId || "未记录"}</span><div className="record-actions"><button className="icon-btn" disabled={!canViewPassword} onClick={() => onReveal(entry.id)} aria-label={`查看${entry.name}密码`} title="查看密码"><Eye size={15} /></button><button className="icon-btn" disabled={!canEdit} onClick={() => onEdit(entry)} aria-label={`编辑${entry.name}`} title="编辑"><Edit3 size={15} /></button><button className="icon-btn danger" disabled={!canDelete} onClick={() => onDelete(entry.id)} aria-label={`删除${entry.name}`} title="删除"><Trash2 size={15} /></button></div></div>)}</ScrollableRecords>
    <DashboardPagination total={entries.length} page={page} pageSize={pageSize} pageCount={pageCount} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
  </section>;
}
