// 借款人员名册弹窗（#01）：增改、停用/删除、唯一性由服务端强制。
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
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

  if (!open) return null;

  return (
    <Modal title="借款人员名册" className="borrower-roster-modal" onClose={onClose}>
      <div className="borrower-roster">
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="borrower-table-wrap">
          <table className="data-table" aria-label="借款人员名册">
            <thead>
              <tr>
                <th>姓名</th>
                <th>卡号末四位</th>
                <th>开户行</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.borrowers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell">暂无借款人员</td>
                </tr>
              ) : (
                list.borrowers.map((borrower) => (
                  <tr key={borrower.id}>
                    <td>{borrower.name}</td>
                    <td>{borrower.cardLast4 || "—"}</td>
                    <td>{borrower.bank || "—"}</td>
                    <td>{borrower.status}</td>
                    <td>
                      {canEdit && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setDraft({ id: borrower.id, version: borrower.version, name: borrower.name, cardLast4: borrower.cardLast4, bank: borrower.bank, status: borrower.status })}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busy}
                            onClick={() => void remove(borrower)}
                          >
                            <Trash2 size={14} /> 移除
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {canEdit && (
          <form
            className="borrower-form"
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
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={resetDraft} disabled={busy}>
                清空
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !draft.name.trim()}>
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
