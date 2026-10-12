import { useMemo } from "react";
import type { PaymentItem } from "../types/domain";
export function usePaymentModule(payments: PaymentItem[], clientId?: string) { return { entries: useMemo(() => payments.filter((payment) => payment.clientId === clientId), [payments, clientId]) }; }
