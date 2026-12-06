import { lazy } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import { DeferredModule } from "../DeferredModule";

const PayrollPanel = lazy(() => import("../PayrollPanel").then((module) => ({ default: module.PayrollPanel })));

export function PayrollView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!(ctx.canAccess("payroll") || ctx.canAccess("payrollOwn"))) return null;
  const session = ctx.session;
  return (
    <DeferredModule name="工资管理">
      <PayrollPanel
        key={`${session.id}:${ctx.payrollPermissions.map((permission: { key: string }) => (ctx.canAccess(permission.key as never) ? "1" : "0")).join("")}`}
        sourceId={ctx.fundsSourceFocus?.type === "payrollPayment" ? ctx.fundsSourceFocus.id : undefined}
        onClearSource={() => ctx.setFundsSourceFocus(null)}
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
