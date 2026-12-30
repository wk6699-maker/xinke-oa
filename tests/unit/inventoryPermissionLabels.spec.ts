import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { scopedInventoryPermissions } from '../../shared/inventory-permissions.mjs';
import { allPermissions } from '../../src/services/appBootstrap';

const labelOf = (key: string) => allPermissions.find(item => item.key === key)?.label;

function sidebarTabLabels(): string[] {
  const source = readFileSync(new URL('../../src/services/inventoryNavigation.ts', import.meta.url), 'utf8');
  const match = source.match(/inventoryTabs[^=]*=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('inventoryTabs 定义没有找到');
  return [...match[1].matchAll(/\['[^']+',\s*'([^']+)'\]/g)].map(item => item[1]);
}

describe('票 61 进销存权限标签与侧栏一致', () => {
  it('上下游板块在权限树与侧栏都叫「上下游」', () => {
    expect(labelOf('inventorySupplierView')).toBe('上下游');
    expect(sidebarTabLabels()).toContain('上下游');
    expect(scopedInventoryPermissions.find(item => item.key === 'inventorySupplierView')?.label).toBe('上下游');
  });

  it('导出权限在权限树与页面按钮都叫「导出」', () => {
    expect(labelOf('inventoryExport')).toBe('导出');
    expect(scopedInventoryPermissions.find(item => item.key === 'inventoryExport')?.label).toBe('导出');
    const toolbar = readFileSync(new URL('../../src/components/ui/ToolbarExport.tsx', import.meta.url), 'utf8');
    expect(toolbar).toContain('label = "导出"');
  });

  it('进销存权限清单不再出现旧名「上下游管理」「导出及打印」（客户成本明细的上下游管理按钮不是这一项）', () => {
    const rows = allPermissions.filter(item => item.key.startsWith('inventory'));
    const labels = rows.map(item => item.label);
    expect(labels).not.toContain('上下游管理');
    expect(labels).not.toContain('导出及打印');
  });
});
