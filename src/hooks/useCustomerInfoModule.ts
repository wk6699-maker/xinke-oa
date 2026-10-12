import { useMemo } from "react";
import type { CustomerInfo } from "../types/domain";
export function useCustomerInfoModule(entries: CustomerInfo[], clientId?: string) {
  return useMemo(() => entries.filter((entry) => entry.clientId === clientId), [entries, clientId]);
}
