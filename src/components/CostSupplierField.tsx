/**
 * 成本弹窗的上下游字段：输入框按名称筛选上下游，选中后在下方展示上下游信息；
 * 输入了未匹配的名称时，字段后面出现 + 按钮，点击弹出「添加上下游」表单（名称、联系人、电话）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { SupplierDetails } from '../types/domain';
import { AddSupplierModal, type NewSupplierInput } from './AddSupplierModal';

export function CostSupplierField({
  value,
  onChange,
  suppliers,
  supplierDetails,
  canAdd,
  onAddSupplier,
  disabled = false,
}: {
  value: string;
  onChange: (name: string) => void;
  suppliers: string[];
  supplierDetails?: SupplierDetails;
  canAdd: boolean;
  onAddSupplier?: (input: NewSupplierInput) => Promise<boolean>;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const listId = useRef(`cost-supplier-options-${Math.random().toString(36).slice(2)}`).current;
  const current = query ?? value;
  const keyword = current.trim().toLocaleLowerCase();
  const matches = useMemo(
    () => (keyword ? suppliers.filter(name => name.toLocaleLowerCase().includes(keyword)) : showAll ? suppliers : []),
    [keyword, showAll, suppliers],
  );
  // 只认精确同名才算「已有上下游」；正在输入的新名称不算，也不显示信息条。
  const hasExact = value.trim() !== '' && suppliers.includes(value.trim());
  const showAdd = canAdd && Boolean(onAddSupplier) && keyword !== '' && !matches.includes(current.trim());
  const detail = hasExact ? supplierDetails?.[value.trim()] : undefined;
  const hasDetail = Boolean(detail && (detail.contact || detail.phone));

  useEffect(() => {
    // 外部重置（弹窗重开、表单回填）时丢掉输入态，回到以已选值为准。
    setQuery(null);
    setOpen(false);
    setShowAll(false);
  }, [value]);

  function choose(name: string) {
    onChange(name);
    setQuery(null);
    setOpen(false);
    setShowAll(false);
  }

  return (
    <div className="cost-supplier-field">
      <span>上下游</span>
      <div className="cost-supplier-control">
        <div className="cost-supplier-combobox">
          <input
            role="combobox"
            aria-label="上下游"
            aria-expanded={open && matches.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            required
            placeholder="请选择或输入上下游"
            value={current}
            disabled={disabled}
            onFocus={() => { setOpen(true); setShowAll(true); }}
            onClick={() => { setOpen(true); setShowAll(true); }}
            onChange={event => { setQuery(event.target.value); setOpen(true); }}
            onKeyDown={event => {
              if (event.key === 'Escape') { setOpen(false); setShowAll(false); setQuery(null); return; }
              if (event.key === 'Enter' && open && matches.length > 0) { event.preventDefault(); choose(matches[0]); }
            }}
          />
          {hasExact && (
            <button type="button" className="cost-supplier-clear" aria-label="清除上下游" title="清除" disabled={disabled} onClick={() => choose('')}>
              <X size={14} />
            </button>
          )}
          {open && matches.length > 0 && (
            <div className="cost-supplier-options" id={listId} role="listbox" aria-label="上下游选择列表">
              {matches.map(name => (
                <button type="button" role="option" aria-selected={name === value} key={name} onMouseDown={event => event.preventDefault()} onClick={() => choose(name)}>{name}</button>
              ))}
            </div>
          )}
        </div>
        {showAdd && (
          <button type="button" className="icon-btn cost-supplier-add" aria-label="新增上下游" title="新增上下游" disabled={disabled} onClick={() => { setOpen(false); setShowAll(false); setAdding(true); }}>
            <Plus size={16} />
          </button>
        )}
      </div>
      {hasExact && (
        <p className="cost-supplier-info" aria-label="上下游信息">
          {hasDetail ? `联系人：${detail?.contact || '-'} · 电话：${detail?.phone || '-'}` : '暂无联系人、电话信息'}
        </p>
      )}
      {adding && onAddSupplier && (
        <AddSupplierModal
          initialName={current.trim()}
          busy={disabled}
          onClose={() => setAdding(false)}
          onSubmit={async input => {
            const saved = await onAddSupplier(input);
            if (saved) choose(input.name);
            return saved;
          }}
        />
      )}
    </div>
  );
}
