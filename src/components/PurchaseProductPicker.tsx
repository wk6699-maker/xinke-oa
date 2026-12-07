/**
 * 商品选择与搜索控件：按名称、型号或序列号筛选商品，并支持在无匹配时新增。
 */
import { useEffect, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import type { InventoryData, Product } from '../types/inventory';

const label = (product: Product) => [product.name, product.specification].filter(Boolean).join(' · ');

export function PurchaseProductPicker({ products, devices, value, onChange, onAdd, onScan }: { products: Product[]; devices?: InventoryData['devices']; value: string; onChange: (id: string) => void; onAdd?: (query: string) => void; onScan?: (code: string) => boolean }) {
  return <InventorySearchPicker name="商品" placeholder={devices ? '请输入商品名称 / 型号 / 序列号' : '请选择或输入商品名称 / 型号'} options={products.map(product => ({ id: product.id, name: label(product), enabled: product.enabled, keywords: [product.code, product.name, product.specification, ...(devices?.filter(device => device.productId === product.id && device.state === 'sellable').flatMap(device => [device.serial, device.mac || '']) || [])] }))} value={value} onChange={onChange} onAdd={onAdd} onEnterQuery={onScan} />;
}

export function InventorySearchPicker({ name, placeholder, options, value, onChange, onAdd, onEnterQuery, autoOpenKey = '', defaultOptionIds }: { name: string; placeholder: string; options: { id: string; name: string; enabled?: boolean; keywords?: string[] }[]; value: string; onChange: (id: string) => void; onAdd?: (query: string) => void; onEnterQuery?: (query: string) => boolean; autoOpenKey?: string; defaultOptionIds?: string[] }) {
  const id = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (autoOpenKey) { setQuery(null); setOpen(true); setActive(0); }
  }, [autoOpenKey]);
  const selected = options.find(option => option.id === value);
  const keyword = (query ?? (autoOpenKey && open ? '' : selected?.name) ?? '').trim().toLocaleLowerCase();
  const expanded = open && Boolean(keyword || autoOpenKey);
  const matches = keyword || autoOpenKey ? options.filter(option => option.enabled !== false && (keyword ? [option.name, ...(option.keywords || [])].some(part => part.toLocaleLowerCase().includes(keyword)) : !defaultOptionIds || defaultOptionIds.includes(option.id))) : [];
  const showAdd = Boolean(onAdd && query?.trim() && !matches.length);
  function choose(option: { id: string }) { onChange(option.id); setQuery(null); setOpen(false); }
  return <div className="inventory-product-combobox" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); if (!(onEnterQuery && event.relatedTarget instanceof Element && event.relatedTarget.closest('dialog'))) setQuery(null); } }}>
    <input role="combobox" aria-label={name} aria-expanded={expanded} aria-controls={id} aria-autocomplete="list" aria-activedescendant={expanded && matches[active] ? `${id}-${active}` : undefined} required autoComplete="off" placeholder={placeholder} value={query ?? selected?.name ?? ''}
      onFocus={() => { setOpen(true); setActive(0); }}
      onClick={() => setOpen(true)}
      onChange={event => { setQuery(event.target.value); if (value && !onEnterQuery) onChange(''); setOpen(true); setActive(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setQuery(null); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(current => Math.max(0, Math.min(matches.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))); }
        if (event.key === 'Enter' && onEnterQuery && query?.trim()) { event.preventDefault(); event.stopPropagation(); if (onEnterQuery(query.trim())) { setQuery(''); setOpen(false); return; } }
        if (event.key === 'Enter' && open) { event.preventDefault(); if (matches[active]) choose(matches[active]); }
      }} />
    {showAdd && <button type="button" aria-label={`新增${name}`} title={`新增${name}`} onPointerDown={event => event.preventDefault()} onClick={() => { onAdd?.(query?.trim() || ''); setOpen(false); }}><Plus size={16} /></button>}
    {expanded && <div className="inventory-product-options" id={id} role="listbox" aria-label={`${name}选择列表`}>
      {matches.map((option, index) => <button type="button" role="option" id={`${id}-${index}`} key={option.id} aria-selected={option.id === value} className={active === index ? 'is-active' : ''} onPointerDown={event => event.preventDefault()} onClick={() => choose(option)}>{option.name}</button>)}
      {!matches.length && <span role="status">未找到匹配{name}{showAdd ? '，可点击加号新增' : ''}</span>}
    </div>}
  </div>;
}
