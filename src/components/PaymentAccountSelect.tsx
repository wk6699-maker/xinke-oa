/**
 * 付款方式选择：按账户可用权限列出资金账户，并支持登记「来往顶账」。
 */
import { useEffect, useState } from 'react';
import type { FundsAccountsData, FundsRight } from '../types/funds';
import { accountPaymentMethod } from '../services/paymentMethods';

export { accountPaymentMethod };

export function PaymentAccountSelect({ value, onChange, accounts: supplied, accountId, disabled, label = '付款方式', right = 'post', allowOffset = false, preserveSavedMethod = false }: {
  value: string; onChange: (method: string, accountId: string) => void;
  accounts?: FundsAccountsData | null; accountId?: string; disabled?: boolean; label?: string; right?: FundsRight; allowOffset?: boolean; preserveSavedMethod?: boolean;
}) {
  const [loaded, setLoaded] = useState<FundsAccountsData>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    if (supplied !== undefined) return;
    let live = true;
    void fetch('/api/funds/accounts', { credentials: 'include' }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '资金账户加载失败');
      if (live) setLoaded(data);
    }).catch(cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [supplied]);
  const data = supplied === undefined ? loaded : supplied;
  const available = data?.accounts.filter(account => (account.enabled || right === 'reconcile') && account.effectiveRights?.includes(right)) || [];
  const id = accountId ?? selected;
  const current = available.find(account => account.id === id);
  const savedMethod = preserveSavedMethod && Boolean(value) && !id && !(allowOffset && value === '来往顶账');
  const selection = allowOffset && value === '来往顶账' ? 'offset' : current && accountPaymentMethod(current) === value ? id : savedMethod ? 'saved-method' : '';
  return <>
    <select required aria-label={label} disabled={disabled} value={selection} onChange={event => {
      if (event.target.value === 'saved-method') return;
      if (allowOffset && event.target.value === 'offset') {
        setSelected('');
        onChange('来往顶账', '');
        return;
      }
      const account = available.find(item => item.id === event.target.value);
      setSelected(account?.id || '');
      onChange(account ? accountPaymentMethod(account) : '', account?.id || '');
    }}>
      <option value="">{disabled && value && !selection ? value : !data ? '正在加载账户' : '请选择账户'}</option>
      {savedMethod && <option value="saved-method">{value}</option>}
      {available.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
      {allowOffset && <option value="offset">来往顶账</option>}
    </select>
    {error && <span role="alert">{error}</span>}
    {data && !available.length && <span role="alert">没有可登记收支的启用账户</span>}
  </>;
}
