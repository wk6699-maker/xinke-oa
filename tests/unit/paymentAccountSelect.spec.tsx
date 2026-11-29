import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PaymentAccountSelect, accountPaymentMethod } from '../../src/components/PaymentAccountSelect';
import type { FundsAccount, FundsAccountsData } from '../../src/types/funds';

const account = (id: string, name: string, extra: Partial<FundsAccount> = {}): FundsAccount => ({
  id, name, version: 1, kind: 'bank', ownership: 'corporate', custodian: '', institution: '', last4: '',
  currency: 'CNY', openingDate: '2026-11-25', openingBalanceMinor: 0, enabled: true,
  effectiveRights: ['post'], createdBy: '', createdAt: '', updatedBy: '', updatedAt: '', ...extra,
});
const accounts: FundsAccountsData = { version: 1, audit: [], accounts: [
  account('a', '公司基本户'), account('b', '公司一般户'),
  account('c', '停用账户', { enabled: false, effectiveRights: ['reconcile'] }),
  account('d', '只读账户', { effectiveRights: ['view'] }),
] };
const render = (props: Partial<React.ComponentProps<typeof PaymentAccountSelect>> = {}) => renderToStaticMarkup(
  <PaymentAccountSelect accounts={accounts} value="银行转账" onChange={() => {}} {...props} />,
);

it('lists authorized enabled account names with distinct account IDs', () => {
  const html = render({ accountId: 'b' });
  expect(html).toContain('value="a">公司基本户');
  expect(html).toContain('value="b" selected="">公司一般户');
  expect(html).not.toContain('停用账户');
  expect(html).not.toContain('只读账户');
  expect(html).not.toContain('>银行转账</option>');
});

it('allows disabled historical accounts only for reconciliation', () => {
  expect(render({ right: 'reconcile' })).toContain('停用账户');
  expect(render({ right: 'reconcile' })).not.toContain('公司基本户');
});

it('retains the non-cash offset option where explicitly allowed', () => {
  expect(render({ allowOffset: true, value: '来往顶账' })).toContain('value="offset" selected="">来往顶账');
  expect(render()).not.toContain('来往顶账');
});

it('keeps pending historical methods visible without requiring a new selection', () => {
  const html = render({ disabled: true, value: '现金' });
  expect(html).toContain('disabled=""');
  expect(html).toContain('value="" selected="">现金');
});

it('prefills the saved method when editing without guessing an account', () => {
  const html = render({ preserveSavedMethod: true });
  expect(html).toContain('value="saved-method" selected="">银行转账');
  expect(html).not.toContain('value="a" selected=""');
  expect(render()).not.toContain('value="saved-method"');
  expect(render({ preserveSavedMethod: true, accountId: 'b' })).not.toContain('value="saved-method"');
});

it('requires a selection and reports an empty authorized account list', () => {
  const html = render({ accounts: { version: 1, audit: [], accounts: [] } });
  expect(html).toContain('required=""');
  expect(html).toContain('没有可登记收支的启用账户');
});

it('maps account kinds to existing accounting channels', () => {
  expect(['bank', 'cash', 'wechat', 'alipay'].map(kind => accountPaymentMethod({ kind: kind as FundsAccount['kind'] })))
    .toEqual(['银行转账', '现金', '微信支付', '支付宝']);
});
