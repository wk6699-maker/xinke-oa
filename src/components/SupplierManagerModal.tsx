/**
 * 供应商管理弹窗：搜索、分页展示供应商及其联系人电话，支持新增、修改与删除。
 */
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { DashboardPagination, Modal } from "./Common";
import type { SupplierDetails } from "../types/domain";

export default function SupplierManagerModal({
  open,
  suppliers,
  details,
  canManage,
  search,
  setSearch,
  pageSize,
  entries,
  matches,
  currentPage,
  pageCount,
  setPage,
  setPageSize,
  editingSupplier,
  setEditingSupplier,
  name,
  setName,
  contact,
  setContact,
  phone,
  setPhone,
  onRemove,
  onSaveEdit,
  onAdd,
  onClose,
  onComplete,
}: {
  open: boolean;
  suppliers: string[];
  details: SupplierDetails;
  canManage: boolean;
  search: string;
  setSearch: (value: string) => void;
  pageSize: number;
  entries: string[];
  matches: string[];
  currentPage: number;
  pageCount: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  editingSupplier: string | null;
  setEditingSupplier: (value: string | null) => void;
  name: string;
  setName: (value: string) => void;
  contact: string;
  setContact: (value: string) => void;
  phone: string;
  setPhone: (value: string) => void;
  onRemove: (value: string) => void;
  onSaveEdit: () => void;
  onAdd: () => void;
  onClose: () => void;
  onComplete: () => void;
}) {
  if (!open) return null;
  return (
    <Modal title="供应商管理" onClose={onClose} className="supplier-manager-modal">
      <label className="supplier-manager-search">
        搜索供应商
        <input type="search" placeholder="供应商名称 / 联系人 / 电话" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      </label>
      <div className="supplier-manager-list">
        <div className="supplier-manager-head">
          <span>供应商（按名称长度排序）</span>
          <span>联系人</span>
          <span>联系电话</span>
          <span>操作</span>
        </div>
        {entries.map((supplier) => {
          const detailsRow = details[supplier] || {
            contact: "",
            phone: "",
          };
          return (
            <div className="supplier-manager-row" key={supplier}>
              <strong title={supplier}>{supplier}</strong>
              <span>{detailsRow.contact || "未设置"}</span>
              <span>{detailsRow.phone || "未设置"}</span>
              <div className="group-row-actions">
                <button
                  className="icon-btn"
                  onClick={() => {
                    setEditingSupplier(supplier);
                    setName(supplier);
                  }}
                  disabled={!canManage}
                  aria-label={`编辑${supplier}`}
                  title="编辑供应商"
                >
                  <Edit3 size={15} />
                </button>
                <button
                  className="icon-btn danger"
                  onClick={() => onRemove(supplier)}
                  disabled={!canManage}
                  aria-label={`删除${supplier}`}
                  title="删除供应商"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {matches.length === 0 && <p className="empty-state">{suppliers.length === 0 ? '暂无供应商' : '没有匹配的供应商'}</p>}
      <DashboardPagination total={matches.length} page={currentPage} pageSize={pageSize} pageCount={pageCount} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="supplier-add-form">
        <label>
          供应商名称
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!canManage}
            placeholder={editingSupplier ? "修改供应商名称" : "新增供应商名称"}
          />
        </label>
        <label>
          联系人
          <input
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            disabled={!canManage}
            placeholder="请输入联系人"
          />
        </label>
        <label>
          联系电话
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            disabled={!canManage}
            placeholder="请输入联系电话"
          />
        </label>
        <button
          className="secondary-btn"
          onClick={editingSupplier ? onSaveEdit : onAdd}
          disabled={!canManage}
        >
          {editingSupplier ? <Check size={15} /> : <Plus size={15} />}
          {editingSupplier ? "保存修改" : "添加供应商"}
        </button>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onComplete}>
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}
