// 借还人名册面板（#02 #05）：主页面只用卡片展示，新增与编辑走弹窗，唯一性与停用/删除规则不变。
import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { EmptyState } from "./ui";
import {
  fetchBorrowers,
  removeBorrowerCommand,
  saveBorrowerCommand,
  type BorrowerList,
} from "../services/borrowingApi";
import type { Borrower } from "../types/domain";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type BorrowerPanelHandle = { openCreate: () => void };

type BorrowerDraft = {
  id?: string;
  version?: number;
  name: string;
  phone: string;
  cardNumber: string;
  status: "启用" | "停用";
};

const EMPTY_DRAFT: BorrowerDraft = { name: "", phone: "", cardNumber: "", status: "启用" };

const BorrowerPanel = forwardRef<BorrowerPanelHandle, {
  apiFetch: ApiFetch;
  canEdit: boolean;
  onChange: () => void;
  initialList?: BorrowerList;
}>(function BorrowerPanel({ apiFetch, canEdit, onChange, initialList }, ref) {
  const [list, setList] = useState<BorrowerList>(() => initialList ?? { borrowers: [], version: 0 });
  const [draft, setDraft] = useState<BorrowerDraft>(EMPTY_DRAFT);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useImperativeHandle(ref, () => ({
    openCreate() {
      setDraft(EMPTY_DRAFT);
      setEditing(true);
    },
  }), []);

  useEffect(() => {
    let cancelled = false;
    setError("");
    fetchBorrowers(apiFetch)
      .then((data) => {
        if (!cancelled) setList(data);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "借还人加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [apiFetch]);

  const closeEditor = () => {
    setEditing(false);
    setDraft(EMPTY_DRAFT);
  };

  const openEdit = (borrower: Borrower) => {
    setDraft({
      id: borrower.id,
      version: borrower.version,
      name: borrower.name,
      phone: borrower.phone,
      cardNumber: borrower.cardNumber,
      status: borrower.status,
    });
    setEditing(true);
  };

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
        phone: draft.phone,
        cardNumber: draft.cardNumber,
        status: draft.status,
      });
      setList({ version: saved.version, borrowers: replaceBorrower(list.borrowers, saved.borrower) });
      closeEditor();
      onChange();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "借还人保存失败");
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
      onChange();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "借还人移除失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="borrower-roster">
      {error && <p className="inline-alert" role="alert">{error}</p>}
      {list.borrowers.length === 0 ? (
        <EmptyState
          title="暂无借还人"
          ariaLabel="借还人名册"
          description={canEdit
            ? "新增第一位借还人后即可登记借款。"
            : "当前账号只有查看权限，不能新增借还人。"}
        />
      ) : (
        <ul className="borrower-cards" aria-label="借还人名册">
          {list.borrowers.map((borrower) => (
            <li key={borrower.id} className="borrower-card">
              <div className="borrower-card-head">
                <strong>{borrower.name}</strong>
                <span className={`borrower-status${borrower.status === "停用" ? " off" : ""}`}>
                  {borrower.status}
                </span>
              </div>
              <dl className="borrower-card-meta">
                <div>
                  <dt>电话</dt>
                  <dd>{borrower.phone || "—"}</dd>
                </div>
                <div>
                  <dt>卡号</dt>
                  <dd>{borrower.cardNumber || "—"}</dd>
                </div>
              </dl>
              {canEdit && (
                <div className="borrower-card-actions">
                  <button type="button" className="text-btn" onClick={() => openEdit(borrower)}>
                    编辑
                  </button>
                  <button type="button" className="text-btn danger" disabled={busy} onClick={() => void remove(borrower)}>
                    <Trash2 size={14} /> 移除
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && editing && (
        <Modal title={draft.id ? "编辑借还人" : "添加借还人"} onClose={closeEditor} className="borrower-editor-modal">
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
                autoFocus
                name="borrowerName"
                value={draft.name}
                maxLength={50}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              />
            </label>
            <label>
              电话
              <input
                name="borrowerPhone"
                value={draft.phone}
                inputMode="tel"
                maxLength={20}
                onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))}
              />
            </label>
            <label>
              卡号
              <input
                name="borrowerCardNumber"
                value={draft.cardNumber}
                inputMode="numeric"
                maxLength={30}
                onChange={(event) => setDraft((current) => ({ ...current, cardNumber: event.target.value }))}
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
              <button type="button" className="secondary-btn" onClick={closeEditor} disabled={busy}>
                取消
              </button>
              <button type="submit" className="primary-btn" disabled={busy || !draft.name.trim()}>
                {draft.id ? "保存修改" : <><Plus size={14} /> 新增借还人</>}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
});

BorrowerPanel.displayName = "BorrowerPanel";
export default BorrowerPanel;

function replaceBorrower(borrowers: Borrower[], borrower: Borrower): Borrower[] {
  const exists = borrowers.some((item) => item.id === borrower.id);
  return exists ? borrowers.map((item) => (item.id === borrower.id ? borrower : item)) : [...borrowers, borrower];
}
