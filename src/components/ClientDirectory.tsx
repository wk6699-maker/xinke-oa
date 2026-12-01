/**
 * 客户目录：按省份、地市、区县和客户类型列出客户，支持编辑、删除与选择客户查看。
 */
import { ChevronRight, Edit3, Trash2 } from "lucide-react";
import type { Client } from "../types/domain";

export function ClientDirectory({
  clients,
  clientTypes,
  canEdit,
  canDelete,
  onSelect,
  onEdit,
  onDelete,
}: {
  clients: Client[];
  clientTypes: Map<string, string>;
  canEdit: boolean;
  canDelete: boolean;
  onSelect: (clientId: string) => void;
  onEdit: (client: Client) => void;
  onDelete: (clientId: string) => void;
}) {
  const rows = [...clients].sort((a, b) => {
    const left = [a.province || "未设置省份", a.city || "未设置地市", a.district || "未设置区县", a.company].join("");
    const right = [b.province || "未设置省份", b.city || "未设置地市", b.district || "未设置区县", b.company].join("");
    return left.localeCompare(right, "zh-CN");
  });
  return (
    <div className="client-directory region-directory panel">
      <div className="directory-head">
        <div><h3>客户目录</h3><span>省份/直辖市 → 地市 → 区/县 → 客户类型 → 客户名称</span></div>
        <span>{clients.length} 位客户</span>
      </div>
      <div className="region-client-grid">
        {rows.map((client) => (
          <div className="region-client-row" key={client.id}>
            <div className="region-breadcrumb">
              <span>{client.province || "未设置省份"}</span><ChevronRight size={13} />
              <span>{client.city || "未设置地市"}</span><ChevronRight size={13} />
              <span>{client.district || "未设置区县"}</span><ChevronRight size={13} />
              <strong>{clientTypes.get(client.customerTypeId || client.groupId) || "未设置客户类型"}</strong>
            </div>
            <div className="directory-client">
              <button className="directory-client-main" onClick={() => onSelect(client.id)}>
                <span className="client-avatar">{client.name.slice(0, 1)}</span>
                <span><strong>{client.company}</strong><small>{client.name} · {client.phone || "未设置电话"}</small></span>
              </button>
              <div className="directory-client-actions">
                <button className="icon-btn" onClick={() => onEdit(client)} disabled={!canEdit} aria-label={`编辑${client.name}`} title="编辑客户"><Edit3 size={15} /></button>
                <button className="icon-btn danger" onClick={() => onDelete(client.id)} disabled={!canDelete} aria-label={`删除${client.name}`} title="删除客户"><Trash2 size={15} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {!rows.length && <div className="empty">暂无匹配客户</div>}
    </div>
  );
}
