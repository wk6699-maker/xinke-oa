// 借款还款管理主页（#02 记录保存 + #03 筛选/统计/导出）。
import { useEffect, useMemo, useRef, useState } from "react";
import "./BorrowingPage.css";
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
  externalDocNumber: "",
  note: "",
  attachments: [] as BorrowingAttachment[],
});

export default function BorrowingPage({ canEdit, canExport, apiFetch }: { canEdit: boolean; canExport: boolean; apiFetch: ApiFetch }) {
  const [tab, setTab] = useState<BorrowingTab>("records");
  const addBorrowerRef = useRef<BorrowerPanelHandle>(null);
  const [list, setList] = useState<BorrowingRecordsList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<BorrowingFilters>(emptyBorrowingFilters);
  const [pageSize, setPageSize] = useState<(typeof BORROWING_PAGE_SIZES)[number]>(20);
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<BorrowingSortKey>("occurredOn");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const load = async () => {
    setLoading(true);
    try {
      setList(await fetchBorrowingRecords(apiFetch));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "借款记录加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(
    () => filterBorrowingRecords(list?.records || [], filters, list?.borrowers || [], list?.accounts || []),
    [list, filters],
  );
  const sorted = useMemo(() => sortBorrowingRecords(filtered, sortKey, direction), [filtered, sortKey, direction]);
  const summary = useMemo(() => borrowingSummary(list?.records || []), [list]);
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
    setForm({ ...emptyForm(), occurredOn: list?.today || todayValue(), borrowerId: first?.id || "", accountId: account?.id || "" });
    setError("");
    setFormOpen(true);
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
          type: form.type,
          borrowerId: form.borrowerId,
          amountMinor,
          accountId: form.accountId,
          occurredOn: form.occurredOn,
          externalDocNumber: form.externalDocNumber.trim(),
          note: form.note.trim(),
          attachments: form.attachments,
        },
      });
      setFormOpen(false);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存借款记录失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (record: BorrowingRecord) => {
    if (!window.confirm(`确定删除已驳回的借款记录 ${record.recordNumber || record.id} 吗？`)) return;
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
          onDelete={remove}
        />
      </div>
      {formOpen && (
        <Modal title="登记借款" onClose={() => { if (!saving) setFormOpen(false); }}>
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
                {(list?.borrowers || []).filter(item => item.status === "启用").map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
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
            <label>
              外部借条号
              <input value={form.externalDocNumber} maxLength={100} onChange={event => setForm(currentForm => ({ ...currentForm, externalDocNumber: event.target.value }))} />
            </label>
            <label className="form-grid-wide">
              备注
              <textarea value={form.note} maxLength={500} onChange={event => setForm(currentForm => ({ ...currentForm, note: event.target.value }))} />
            </label>
            <label className="form-grid-wide">
              凭证（至少一份）
              <input type="file" multiple aria-label="借款凭证" disabled={uploading || saving} onChange={event => { void addFiles(event.target.files); event.target.value = ""; }} />
            </label>
            {form.attachments.length > 0 && (
              <ul className="borrowing-attachments form-grid-wide">
                {form.attachments.map(file => (
                  <li key={file.id}>
                    <a href={file.url} target="_blank" rel="noreferrer">{file.name || file.id}</a>
                    {!saving && <button type="button" className="text-btn" onClick={() => setForm(currentForm => ({ ...currentForm, attachments: currentForm.attachments.filter(item => item.id !== file.id) }))}>移除</button>}
                  </li>
                ))}
              </ul>
            )}
            {uploading && <p role="status" className="form-grid-wide">正在上传附件…</p>}
            {error && <p role="alert" className="inline-alert form-grid-wide">{error}</p>}
            <div className="modal-actions form-grid-wide">
              <button type="button" className="secondary-btn" disabled={saving || uploading} onClick={() => setFormOpen(false)}>取消</button>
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
