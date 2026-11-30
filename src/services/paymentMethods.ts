import type { FundsAccount } from "../types/funds";

export const paymentMethods = ['银行转账', '微信支付', '支付宝', '现金'];
export const receiptMethods = [...paymentMethods, '来往顶账'];

export function accountPaymentMethod(account: Pick<FundsAccount, 'kind'>): string {
  return { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind];
}
