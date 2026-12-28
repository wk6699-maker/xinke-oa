// 借款还款管理主页（#02 记录保存 + #03 筛选/统计/导出）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import "./BorrowingPage.css";
import "./borrow-entity.css";
import BorrowerPanel, { type BorrowerPanelHandle } from "./BorrowerPanel";
import BorrowingLedger, { type BorrowingTab } from "./BorrowingLedger";
import { Modal } from "./Common";
import { downloadCsv } from "../services/csvExport";
import { uploadAttachment } from "../services/attachments";
import {
  fetchBorrowingRecords,
  removeRecordCommand,
  saveRecordCommand,
  type BorrowingAttachment,
  type BorrowingRecord,
  type BorrowingRecordType,
  type BorrowingRecordsList,
} from "../services/borrowingApi";
import {
  BORROWING_PAGE_SIZES,
  borrowingCsvFilename,
  borrowingCsvRows,
  borrowingSummary,
  emptyBorrowingFilters,
  filterBorrowingRecords,
  sortBorrowingRecords,
  type BorrowingFilters,
  type BorrowingSortKey,
  type SortDirection,
} from "../services/borrowingQuery";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const TYPES: BorrowingRecordType[] = ["借出", "收回", "借入", "归还"];

const todayValue = () => {
  const date = new Date();
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`;
};

const emptyForm = () => ({
  type: "借出" as BorrowingRecordType,
  borrowerId: "",
  amount: "",
  accountId: "",
  occurredOn: todayValue(),
  note: "",
  attachments: [] as BorrowingAttachment[],
});

export default function BorrowingPage({ canEdit, canDelete, canExport, apiFetch, initialKeyword }: { canEdit: boolean; canDelete: boolean; canExport: boolean; apiFetch: ApiFetch; initialKeyword?: string }) {
  const [tab, setTab] = useState<BorrowingTab>("records");
  const addBorrowerRef = useRef<BorrowerPanelHandle>(null);
  const [list, setList] = useState<BorrowingRecordsList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<BorrowingFilters>(() => initialKeyword ? { ...emptyBorrowingFilters, keyword: initialKeyword } : emptyBorrowingFilters);
  const [pageSize, setPageSize] = useState<(typeof BORROWING_PAGE_SIZES)[number]>(20);
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<BorrowingSortKey>("occurredOn");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<BorrowingRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await fetchBorrowingRecords(apiFetch));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "借款记录加载失败");
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (initialKeyword === undefined) return;
    setTab("records");
    setFilters((current) => ({ ...current, keyword: initialKeyword }));
    setPage(1);
  }, [initialKeyword]);

  const filtered = useMemo(
    () => filterBorrowingRecords(list?.records || [], filters, list?.borrowers || [], list?.accounts || []),
    [list, filters],
  );
  const sorted = useMemo(() => sortBorrowingRecords(filtered, sortKey, direction), [filtered, sortKey, direction]);
  const summary = useMemo(() => borrowingSummary(filtered), [filtered]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const current = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  const updateFilters = (next: BorrowingFilters) => {
    setFilters(next);
    setPage(1);
  };

  const toggleSort = (key: BorrowingSortKey) => {
    if (key === sortKey) setDirection(current => current === "desc" ? "asc" : "desc");
    else {
      setSortKey(key);
      setDirection("desc");
    }
  };

  const openForm = () => {
    const first = list?.borrowers.find(item => item.status === "启用");
    const account = list?.accounts.find(item => item.enabled);
    setEditing(null);
    setForm({ ...emptyForm(), occurredOn: list?.today || todayValue(), borrowerId: first?.id || "", accountId: account?.id || "" });
    setError("");
    setFormOpen(true);
  };

  const openEdit = (record: BorrowingRecord) => {
    setEditing(record);
    setForm({
      type: record.type,
      borrowerId: record.borrowerId,
      amount: (record.amountMinor / 100).toFixed(2),
      accountId: record.accountId,
      occurredOn: record.occurredOn,
      note: record.note || "",
      attachments: record.attachments || [],
    });
    setError("");
    setFormOpen(true);
  };

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setEditing(null);
  };

  const save = async () => {
    const amountMinor = Math.round(Number(form.amount) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) return setError("金额须为正数（精确到分）");
    if (!form.borrowerId) return setError("请选择借还人");
    if (!form.accountId) return setError("请选择资金账户");
    if (!form.attachments.length) return setError("请至少上传一份凭证");
    setSaving(true);
    setError("");
    try {
      const fresh = await fetchBorrowingRecords(apiFetch);
      setList(fresh);
      await saveRecordCommand(apiFetch, {
        version: fresh.version,
        data: {
          ...(editing ? { id: editing.id, version: editing.version } : {}),
          type: form.type,
          borrowerId: form.borrowerId,
          amountMinor,
          accountId: form.accountId,
          occurredOn: form.occurredOn,
          note: form.note.trim(),
          attachments: form.attachments,
        },
      });
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存借款记录失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (record: BorrowingRecord) => {
    if (!window.confirm(`确定删除借款记录 ${record.recordNumber || record.id} 吗？删除后原资金分录作废、账户余额同步恢复。`)) return;
    setError("");
    try {
      await removeRecordCommand(apiFetch, { version: list?.version ?? 0, recordId: record.id, recordVersion: record.version });
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "删除借款记录失败");
    }
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setError("");
    try {
      const uploaded = await Promise.all(Array.from(files).map(file => uploadAttachment(file)));
      setForm(currentForm => ({
        ...currentForm,
        attachments: [...currentForm.attachments, ...uploaded.map(item => ({ id: item.id, name: item.name, url: item.url }))],
      }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "附件上传失败");
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="inventory-page borrowing-page" aria-label="借款还款管理">
      {error && <p role="alert" className="inline-alert borrowing-alert">{error}</p>}
      <div className="panel">
        <BorrowingLedger
          records={current}
          totalCount={sorted.length}
          page={safePage}
          pageCount={pageCount}
          pageSize={pageSize}
          borrowers={list?.borrowers || []}
          accounts={list?.accounts || []}
          filters={filters}
          sortKey={sortKey}
          direction={direction}
          summary={summary}
          canEdit={canEdit}
          canDelete={canDelete}
          canExport={canExport}
          loading={loading}
          tab={tab}
          borrowersPanel={(
            <BorrowerPanel
              ref={addBorrowerRef}
              apiFetch={apiFetch}
              canEdit={canEdit}
              onChange={() => { void load(); }}
              initialList={{ borrowers: list?.borrowers ?? [], version: list?.version ?? 0 }}
            />
          )}
          onTab={setTab}
          onAddBorrower={() => addBorrowerRef.current?.openCreate()}
          onFilters={updateFilters}
          onPageSize={size => {
            setPageSize(size);
            setPage(1);
          }}
          onPage={setPage}
          onSort={toggleSort}
          onExport={() => downloadCsv(borrowingCsvRows(sorted, list?.borrowers || [], list?.accounts || []), borrowingCsvFilename())}
          onRegister={openForm}
          onEdit={openEdit}
          onDelete={remove}
        />
      </div>
      {formOpen && (
        <Modal title={editing ? "编辑借款" : "登记借款"} onClose={closeForm}>
          <div className="form-grid borrowing-form">
            <label>
              类型
              <select value={form.type} onChange={event => setForm(currentForm => ({ ...currentForm, type: event.target.value as BorrowingRecordType }))}>
                {TYPES.map(type => <option key={type} value={type}>{type}</option>)}
              </select>
            </label>
            <label>
              借还人
              <select value={form.borrowerId} onChange={event => setForm(currentForm => ({ ...currentForm, borrowerId: event.target.value }))}>
                <option value="">请选择</option>
                {(list?.borrowers || []).filter(item => item.status === "启用" || item.id === editing?.borrowerId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>
              金额（元）
              <input type="number" min="0.01" step="0.01" value={form.amount} onChange={event => setForm(currentForm => ({ ...currentForm, amount: event.target.value }))} />
            </label>
            <label>
              资金账户
              <select value={form.accountId} onChange={event => setForm(currentForm => ({ ...currentForm, accountId: event.target.value }))}>
                <option value="">请选择</option>
                {(list?.accounts || []).filter(item => item.enabled).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>
              发生日期
              <input type="date" value={form.occurredOn} max={list?.today || todayValue()} onChange={event => setForm(currentForm => ({ ...currentForm, occurredOn: event.target.value }))} />
            </label>
            <label className="form-grid-wide">
              备注
              <textarea value={form.note} maxLength={500} onChange={event => setForm(currentForm => ({ ...currentForm, note: event.target.value }))} />
            </label>
            <label className="secondary-btn attachment-upload-btn form-grid-wide">
              <Paperclip size={15} />
              借款凭证（至少一份）
              <input hidden type="file" multiple aria-label="借款凭证" disabled={uploading || saving} onChange={event => { void addFiles(event.target.files); event.target.value = ""; }} />
            </label>
            <div className="record-attachments form-grid-wide" aria-label="借款凭证列表">
              {form.attachments.map(file => (
                <span key={file.id}>
                  <a href={file.url} target="_blank" rel="noreferrer">{file.name || file.id}</a>
                  {!saving && (
                    <button type="button" title="移除凭证" aria-label={`移除${file.name || file.id}`} onClick={() => setForm(currentForm => ({ ...currentForm, attachments: currentForm.attachments.filter(item => item.id !== file.id) }))}>
                      <X size={13} />
                    </button>
                  )}
                </span>
              ))}
              {!form.attachments.length && <span className="attachment-empty">{uploading ? "上传中…" : "暂无附件"}</span>}
            </div>
            {uploading && <p role="status" className="form-grid-wide">正在上传附件…</p>}
            {error && <p role="alert" className="inline-alert form-grid-wide">{error}</p>}
            <div className="modal-actions form-grid-wide">
              <button type="button" className="secondary-btn" disabled={saving || uploading} onClick={closeForm}>取消</button>
              <button type="button" className="primary-btn" disabled={saving || uploading} onClick={() => { void save(); }}>
                {saving ? "正在保存…" : "保存"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
