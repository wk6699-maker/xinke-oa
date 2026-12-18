/**
 * 仪表盘财务汇总：展示供应商应付与已付、客户零星付款和当前库存价值统计，供总览页使用。
 */
import { useEffect, useState } from 'react';
import { supplierAccounting } from '../services/supplierAccounting';
import { costPaymentSummary } from '../services/costPaymentSummary';
import type { CostItem } from '../types/domain';
import type { InventoryData } from '../types/inventory';
import './DashboardFinanceSummary.css';

export function DashboardFinanceSummary({ costs, start, end, canViewSupplier, canViewStock, canViewPayments, formatMoney, onUnknownPayments, onUnknownCostPayments, onSupplierOffsets, onSupplierAmount, onCostAmount, onStockValue }: {
  costs: CostItem[]; start: string; end: string; canViewSupplier: boolean; canViewStock: boolean;
  canViewPayments: boolean; formatMoney: (amount: number) => string;
  onUnknownPayments?: () => void;
  onUnknownCostPayments?: () => void;
  onSupplierOffsets?: () => void;
  onSupplierAmount?: (metric: 'total' | 'paid' | 'unpaid') => void;
  onCostAmount?: (metric: 'total' | 'paid' | 'unpaid') => void;
  onStockValue?: () => void;
}) {
  const [inventory, setInventory] = useState<InventoryData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!canViewSupplier && !canViewStock) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/inventory', { credentials: 'include', signal: controller.signal });
        if (!response.ok) throw new Error('库存及供应商统计加载失败');
        const data: InventoryData = await response.json();
        if (!controller.signal.aborted) { setInventory(data); setError(''); }
      } catch {
        if (!controller.signal.aborted) setError('库存及供应商统计加载失败');
      }
    }
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [canViewSupplier, canViewStock]);
  const expenses = (inventory?.supplierExpenses || []).filter(expense => (!start || expense.createdAt.slice(0, 10) >= start) && (!end || expense.createdAt.slice(0, 10) <= end));
  const suppliers = supplierAccounting((inventory?.documents || []).filter(doc => (!start || doc.date >= start) && (!end || doc.date <= end)), expenses);
  const supplierNetPayable = (Math.round(suppliers.payable * 100) - Math.round(suppliers.purchaseOffsets * 100)) / 100;
  const payments = costPaymentSummary(costs);
  const stockValue = (inventory?.balances || []).reduce((sum, balance) => sum + Math.round((balance.value || 0) * 100), 0) / 100;
  const inventoryMoney = (amount: number) => error ? '加载失败' : !inventory ? '加载中' : formatMoney(amount);
  const amountLink = (label: string, value: string, onClick?: () => void) => onClick
    ? <button type="button" className="dashboard-finance-amount-link" aria-label={`查看${label}明细`} onClick={onClick}>{value}</button> : value;
  if (!canViewSupplier && !canViewStock && !canViewPayments) return null;
  return <section className="dashboard-finance-summary" aria-label="应付与库存统计">
    {canViewSupplier && <section aria-label="供应商付款统计">
      <div className="dashboard-finance-heading">
        <h3>供应商付款统计</h3>
        {!!suppliers.purchaseOffsets && <small>供应商退货冲抵金额：{onSupplierOffsets ? <button type="button" className="dashboard-finance-count-link" aria-label="查看供应商退货冲抵单据" onClick={onSupplierOffsets}>{formatMoney(suppliers.purchaseOffsets)}</button> : formatMoney(suppliers.purchaseOffsets)}</small>}
        {!!suppliers.unknownPayments && <small>另有 {onUnknownPayments ? <button type="button" className="dashboard-finance-count-link" aria-label={`查看${suppliers.unknownPayments}笔付款状态待核实单据`} onClick={onUnknownPayments}>{suppliers.unknownPayments}</button> : suppliers.unknownPayments} 笔付款状态待核实，暂未计入已付款和未付款。</small>}
      </div>
      <div className="dashboard-finance-amounts">
        <span>应付总额<strong>{amountLink('供应商应付总额', inventoryMoney(supplierNetPayable), inventory && !error && onSupplierAmount ? () => onSupplierAmount('total') : undefined)}</strong></span>
        <span>已付款<strong className="green">{amountLink('供应商已付款', inventoryMoney(suppliers.paid), inventory && !error && onSupplierAmount ? () => onSupplierAmount('paid') : undefined)}</strong></span>
        <span>未付款<strong className="red">{amountLink('供应商未付款', inventoryMoney(suppliers.unpaid), inventory && !error && onSupplierAmount ? () => onSupplierAmount('unpaid') : undefined)}</strong></span>
      </div>
    </section>}
    {canViewPayments && <section aria-label="客户零星付款统计">
      <div className="dashboard-finance-heading">
        <h3>客户零星付款统计</h3>
        {!!payments.unknown && <small>未设置付款状态金额：{onUnknownCostPayments ? <button type="button" className="dashboard-finance-count-link" aria-label="查看未设置付款状态单据" onClick={onUnknownCostPayments}>{formatMoney(payments.unknown)}</button> : formatMoney(payments.unknown)}，暂未计入未付款。</small>}
      </div>
      <div className="dashboard-finance-amounts">
        <span>应付总额<strong>{amountLink('客户零星应付总额', formatMoney(payments.total), onCostAmount ? () => onCostAmount('total') : undefined)}</strong></span>
        <span>已付款<strong className="green">{amountLink('客户零星已付款', formatMoney(payments.paid), onCostAmount ? () => onCostAmount('paid') : undefined)}</strong></span>
        <span>未付款<strong className="red">{amountLink('客户零星未付款', formatMoney(payments.unpaid), onCostAmount ? () => onCostAmount('unpaid') : undefined)}</strong></span>
      </div>
    </section>}
    {canViewStock && <section aria-label="库存价值统计">
      <div className="dashboard-finance-heading">
        <h3>库存价值统计</h3>
        <small>当前可售及待处理库存账面成本，不受时间筛选影响</small>
      </div>
      <div className="dashboard-finance-amounts"><span>当前库存价值<strong>{amountLink('当前库存价值', inventoryMoney(stockValue), inventory && !error ? onStockValue : undefined)}</strong></span></div>
    </section>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
