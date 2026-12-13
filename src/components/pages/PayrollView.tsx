import { lazy } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import { DeferredModule } from "../DeferredModule";

const PayrollPanel = lazy(() => import("../PayrollPanel").then((module) => ({ default: module.PayrollPanel })));

export function PayrollView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!(ctx.canAccess("payroll") || ctx.canAccess("payrollOwn"))) return null;
  const session = ctx.session;
  return (
    <DeferredModule name="工资管理">
      {/* 票 06 起，来源编号的落点是「公司费用付款管理」的工资记录页签，
          工资管理页不再接收 fundsSourceFocus；PayrollPanel 的 sourceId 属性留给票 05 处理。 */}
      <PayrollPanel
        key={`${session.id}:${ctx.payrollPermissions.map((permission: { key: string }) => (ctx.canAccess(permission.key as never) ? "1" : "0")).join("")}`}
        apiFetch={ctx.apiFetch}
        canAccess={ctx.canAccess}
        userId={session.id}
        readOnly={session.role === "查看者"}
        onChanged={() => {
          void ctx.serverSync.pollNow();
        }}
      />
    </DeferredModule>
  );
}
