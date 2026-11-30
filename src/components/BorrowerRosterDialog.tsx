// 借款人员名册弹窗（#01）：增改、停用/删除、唯一性由服务端强制。
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { DataTable, EmptyState } from "./ui";
import type { DataTableColumn } from "./ui";
import {
  fetchBorrowers,
  removeBorrowerCommand,
  saveBorrowerCommand,
  type BorrowerList,
} from "../services/borrowingApi";
import type { Borrower } from "../types/domain";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type BorrowerDraft = {
  id?: string;
  version?: number;
  name: string;
  cardLast4: string;
  bank: string;
  status: "启用" | "停用";
};

const EMPTY_DRAFT: BorrowerDraft = { name: "", cardLast4: "", bank: "", status: "启用" };

const ROSTER_COLUMNS: DataTableColumn[] = [
  { key: "name", label: "姓名" },
  { key: "cardLast4", label: "卡号末四位" },
  { key: "bank", label: "开户行" },
  { key: "status", label: "状态" },
  { key: "actions", label: "操作" },
];

export default function BorrowerRosterDialog({
  open,
  apiFetch,
  canEdit,
  onClose,
}: {
  open: boolean;
  apiFetch: ApiFetch;
  canEdit: boolean;
  onClose: () => void;
}) {
  const [list, setList] = useState<BorrowerList>({ borrowers: [], version: 0 });
  const [draft, setDraft] = useState<BorrowerDraft>(EMPTY_DRAFT);
  const [keyword, setKeyword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError("");
    fetchBorrowers(apiFetch)
      .then((data) => {
        if (!cancelled) setList(data);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "借款人员加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [open, apiFetch]);

  const resetDraft = () => setDraft(EMPTY_DRAFT);

  const submit = async () => {
    if (!canEdit) return;
    setBusy(true);
    setError("");
    try {
      const fresh = await fetchBorrowers(apiFetch);
      setList(fresh);
      const saved = await saveBorrowerCommand(apiFetch, {
        version: fresh.version,
        id: draft.id,
        borrowerVersion: draft.version,
        name: draft.name,
        cardLast4: draft.cardLast4,
        bank: draft.bank,
        status: draft.status,
      });
      setList({ version: saved.version, borrowers: replaceBorrower(list.borrowers, saved.borrower) });
      resetDraft();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "借款人员保存失败");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (borrower: Borrower) => {
    if (!canEdit) return;
    setBusy(true);
    setError("");
    try {
      const fresh = await fetchBorrowers(apiFetch);
      setList(fresh);
      const removed = await removeBorrowerCommand(apiFetch, {
        version: fresh.version,
        borrowerId: borrower.id,
        borrowerVersion: borrower.version,
      });
      setList({
        version: removed.version,
        borrowers: removed.action === "deleted"
          ? fresh.borrowers.filter((item) => item.id !== borrower.id)
          : replaceBorrower(fresh.borrowers, removed.borrower),
      });
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "借款人员移除失败");
    } finally {
      setBusy(false);
    }
  };

  const needle = keyword.trim().toLowerCase();
  const visibleBorrowers = needle
    ? list.borrowers.filter((borrower) => [borrower.name, borrower.cardLast4, borrower.bank].some((value) => String(value || "").toLowerCase().includes(needle)))
    : list.borrowers;

  if (!open) return null;

  const renderCell = (borrower: Borrower, key: string) => {
    switch (key) {
      case "name": return borrower.name;
      case "cardLast4": return borrower.cardLast4 || "—";
      case "bank": return borrower.bank || "—";
      case "status": return borrower.status;
      case "actions":
        return canEdit
          ? (
              <div className="toolbar-actions">
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setDraft({ id: borrower.id, version: borrower.version, name: borrower.name, cardLast4: borrower.cardLast4, bank: borrower.bank, status: borrower.status })}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="text-btn danger"
                  disabled={busy}
                  onClick={() => void remove(borrower)}
                >
                  <Trash2 size={14} /> 移除
                </button>
              </div>
            )
          : "—";
      default: return null;
    }
  };

  return (
    <Modal title="借款人员名册" className="borrower-roster-modal" onClose={onClose}>
      <div className="borrower-roster">
        {error && <p className="inline-alert" role="alert">{error}</p>}
        <label className="borrower-roster-search">
          搜索借款人
          <input
            type="search"
            aria-label="搜索借款人"
            placeholder="姓名、卡号末四位或开户行"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </label>
        {visibleBorrowers.length === 0 ? (
          <EmptyState
            title={list.borrowers.length === 0 ? "暂无借款人员" : "没有匹配的借款人"}
            ariaLabel="借款人员名册"
            description={list.borrowers.length === 0 ? "新增第一位借款人员后即可登记借款。" : "换个姓名、卡号末四位或开户行再试。"}
          />
        ) : (
          <DataTable
            ariaLabel="借款人员名册"
            gridClassName="borrower-roster-table"
            columns={ROSTER_COLUMNS}
            rows={visibleBorrowers}
            rowKey={(borrower) => borrower.id}
            renderCell={renderCell}
          />
        )}

        {canEdit && (
          <form
            className="form-grid borrower-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label>
              姓名
              <input
                name="borrowerName"
                value={draft.name}
                maxLength={50}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              />
            </label>
            <label>
              卡号末四位
              <input
                name="borrowerCardLast4"
                value={draft.cardLast4}
                inputMode="numeric"
                maxLength={4}
                onChange={(event) => setDraft((current) => ({ ...current, cardLast4: event.target.value }))}
              />
            </label>
            <label>
              开户行
              <input
                name="borrowerBank"
                value={draft.bank}
                maxLength={50}
                onChange={(event) => setDraft((current) => ({ ...current, bank: event.target.value }))}
              />
            </label>
            <label>
              状态
              <select
                name="borrowerStatus"
                value={draft.status}
                onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as BorrowerDraft["status"] }))}
              >
                <option value="启用">启用</option>
                <option value="停用">停用</option>
              </select>
            </label>
            <div className="modal-actions form-grid-wide">
              <button type="button" className="secondary-btn" onClick={resetDraft} disabled={busy}>
                清空
              </button>
              <button type="submit" className="primary-btn" disabled={busy || !draft.name.trim()}>
                {draft.id ? "保存修改" : <><Plus size={14} /> 新增借款人</>}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

function replaceBorrower(borrowers: Borrower[], borrower: Borrower): Borrower[] {
  const exists = borrowers.some((item) => item.id === borrower.id);
  return exists ? borrowers.map((item) => (item.id === borrower.id ? borrower : item)) : [...borrowers, borrower];
}
