// 公司信息搜索与分页（#19 批 6c）：从 App.tsx 的 useMemo + 两个 effect 抽出。
import { useEffect, useMemo } from "react";
import type { CompanyInfoEntry } from "../types/domain";
import { usePagination } from "./usePagination";

type Options = {
  entries: CompanyInfoEntry[];
  search: string;
  page: number;
  pageSize: number;
  setPage: (updater: number | ((current: number) => number)) => void;
  snapshotRestoring: boolean;
};

export function useCompanyInfoSearch({
  entries,
  search,
  page,
  pageSize,
  setPage,
  snapshotRestoring,
}: Options) {
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return entries;
    return entries.filter((entry) =>
      [entry.name, entry.username, entry.password, entry.url, entry.note].some((value) =>
        String(value || "").toLowerCase().includes(keyword),
      ),
    );
  }, [entries, search]);

  const { pageCount, entries: pageEntries } = usePagination(filtered, page, pageSize);

  useEffect(() => {
    setPage((current) => Math.min(current, pageCount));
  }, [pageCount, setPage]);

  useEffect(() => {
    if (snapshotRestoring) return;
    setPage(1);
  }, [search, snapshotRestoring, setPage]);

  return { filtered, pageCount, pageEntries };
}
