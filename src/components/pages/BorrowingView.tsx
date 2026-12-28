import type { PageAssemblyContext } from "./PageViewContext";
import BorrowingPage from "../BorrowingPage";

export function BorrowingView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canAccess("borrowingView")) return null;
  return (
    <BorrowingPage
      canEdit={ctx.canAccess("borrowingEdit")}
      canDelete={ctx.canAccess("borrowingDelete")}
      canExport={ctx.canAccess("fundsExport")}
      apiFetch={ctx.apiFetch}
      initialKeyword={ctx.fundsSourceFocus?.type === "borrowing" ? ctx.fundsSourceFocus.keyword : undefined}
    />
  );
}
