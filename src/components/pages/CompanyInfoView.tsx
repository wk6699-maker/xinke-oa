import type { PageAssemblyContext } from "./PageViewContext";
import { CompanyInfoPanel } from "../CompanyInfoPanel";

export function CompanyInfoView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewCompanyInfo) return null;
  return (
    <CompanyInfoPanel
      entries={ctx.filteredCompanyInfoEntries}
      pageEntries={ctx.companyInfoPageEntries}
      search={ctx.companyInfoSearch}
      onSearchChange={ctx.setCompanyInfoSearch}
      page={ctx.companyInfoPage}
      pageSize={ctx.companyInfoPageSize}
      pageCount={ctx.companyInfoPageCount}
      onPageChange={ctx.setCompanyInfoPage}
      onPageSizeChange={ctx.setCompanyInfoPageSize}
      canCreate={!!ctx.canCreateCompanyInfo}
      canEdit={!!ctx.canEditCompanyInfo}
      canDelete={!!ctx.canDeleteCompanyInfo}
      canViewPassword={!!ctx.canViewCompanyInfoPassword}
      revealedPasswords={ctx.revealedCompanyInfoPasswords}
      onReveal={async (id: string) => {
        for (let attempt = 0; ctx.pendingCompanyInfoPasswords.current.has(id) && attempt < 50; attempt += 1)
          await new Promise((resolve) => window.setTimeout(resolve, 100));
        if (ctx.pendingCompanyInfoPasswords.current.has(id)) return ctx.notify("信息尚未保存，请稍后重试");
        try {
          const response = await ctx.apiFetch(`/api/company-info/${encodeURIComponent(id)}/password`);
          if (!response.ok) return ctx.notify("无权查看或密码读取失败");
          const result = (await response.json()) as { password: string };
          ctx.setRevealedCompanyInfoPasswords((current: Record<string, string>) => ({ ...current, [id]: result.password }));
        } catch {
          ctx.notify("密码读取失败，请稍后重试");
        }
      }}
      onAdd={ctx.openCompanyInfoCreate}
      onEdit={ctx.openCompanyInfoEdit}
      onDelete={ctx.removeCompanyInfo}
    />
  );
}
