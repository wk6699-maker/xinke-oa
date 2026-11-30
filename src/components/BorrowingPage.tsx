// 借款还款管理主页（#01 最小版：入口 + 借款人员名册；列表/表单在 #02 补齐）。
import { useState } from "react";
import { Users } from "lucide-react";
import BorrowerRosterDialog from "./BorrowerRosterDialog";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export default function BorrowingPage({
  canEdit,
  apiFetch,
}: {
  canEdit: boolean;
  apiFetch: ApiFetch;
}) {
  const [rosterOpen, setRosterOpen] = useState(false);
  return (
    <section className="page borrowing-page" aria-label="借款还款管理">
      <header className="page-header">
        <div>
          <h1>借款还款管理</h1>
          <p className="page-subtitle">记录公司借出、借入与还款；核实后计入资金余额。</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setRosterOpen(true)}>
            <Users size={16} /> 借款人员
          </button>
        </div>
      </header>
      <div className="panel empty-state" role="region" aria-label="借款记录">
        <h2>暂无借款记录</h2>
        <p>
          {canEdit
            ? "先在「借款人员」里维护名册，随后可在这里登记借出与还款。"
            : "当前账号只有查看权限，不能登记借款记录。"}
        </p>
      </div>
      <BorrowerRosterDialog open={rosterOpen} apiFetch={apiFetch} canEdit={canEdit} onClose={() => setRosterOpen(false)} />
    </section>
  );
}
