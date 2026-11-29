import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryState, inventoryView } from '../../server/inventory.mjs';

function scenario(initial = {}) {
  let state = { users: [{ id: 'admin', role: '管理员' }, { id: 'operator', role: '操作员', permissionGroupId: 'read' }], permissionGroups: [{ id: 'read', permissions: ['inventory'] }], ...initial };
  return {
    command(type, data, userId = 'admin', operationId = crypto.randomUUID()) {
      const response = inventoryCommand(state, userId, { type, data, operationId });
      state = response.payload;
      return response.result;
    },
    state: () => state,
  };
}

describe('商品分类管理', () => {
  it('保留历史分类并为未填写分类的商品补上未分类，不修改原始状态', () => {
    const payload = { inventory: { products: [{ category: '网络设备' }, { category: '' }, { category: '网络设备' }] } };
    const { inventory } = inventoryState(payload);
    expect(inventory.categories.map(item => item.name)).toEqual(['未分类', '网络设备']);
    expect(inventory.products[1].category).toBe('未分类');
    expect(payload.inventory.products[1].category).toBe('');
    expect(inventoryState(payload).inventory.categories).toEqual(inventory.categories);
  });

  it('新增商品只能使用已有分类，拒绝自由文本或空分类', () => {
    const s = scenario();
    const category = s.command('category.save', { name: '网络设备' });
    const product = s.command('product.save', { name: '路由器', unit: '台', category: category.name });
    expect(product.category).toBe(category.name);
    expect(() => s.command('product.save', { name: '设备', unit: '台', category: '不存在' })).toThrow('请选择已有商品分类');
    expect(() => s.command('product.save', { name: '设备', unit: '台', category: '' })).toThrow('商品分类不能为空');
    expect(inventoryView(s.state(), 'admin').categories).toContainEqual(category);
  });

  it('禁止空名称和重复名称，包括去除首尾空格后重复', () => {
    const s = scenario();
    s.command('category.save', { name: '网络设备' });
    expect(() => s.command('category.save', { name: ' 网络设备 ' })).toThrow('商品分类名称重复');
    expect(() => s.command('category.save', { name: '  ' })).toThrow('分类名称不能为空');
  });

  it('改名同步关联商品，并拒绝改名前打开的商品编辑提交', () => {
    const s = scenario();
    const category = s.command('category.save', { name: '设备' });
    const product = s.command('product.save', { name: '路由器', unit: '台', category: category.name });
    const renamed = s.command('category.save', { ...category, name: '网络设备' });
    expect(renamed.id).toBe(category.id);
    expect(s.state().inventory.products[0]).toMatchObject({ category: '网络设备', version: product.version + 1 });
    expect(() => s.command('product.save', { ...product, name: '旧编辑' })).toThrow('单据版本已变化');
    expect(() => s.command('category.save', { ...category, name: '过期修改' })).toThrow('分类已变化');
  });

  it('分类下有商品时禁止删除，包括停用商品', () => {
    const s = scenario();
    const category = s.command('category.save', { name: '设备' });
    s.command('product.save', { name: '路由器', unit: '台', category: category.name, enabled: false });
    expect(() => s.command('category.delete', category)).toThrow('该分类下已有商品，禁止删除');
    expect(s.state().inventory.categories).toContainEqual(category);
  });

  it('移走全部商品后可以删除空分类，删除后不可再用于商品', () => {
    const s = scenario();
    const category = s.command('category.save', { name: '设备' });
    const target = s.command('category.save', { name: '新分类' });
    const product = s.command('product.save', { name: '路由器', unit: '台', category: category.name });
    s.command('product.save', { ...product, category: target.name });
    s.command('category.delete', category);
    expect(s.state().inventory.categories.some(item => item.id === category.id)).toBe(false);
    expect(() => s.command('product.save', { name: '设备', unit: '台', category: category.name })).toThrow('请选择已有商品分类');
  });

  it('分类维护需要商品维护权限，重复请求不重复创建或改名', () => {
    const s = scenario();
    expect(() => s.command('category.save', { name: '设备' }, 'operator')).toThrow('FORBIDDEN');
    const operationId = crypto.randomUUID();
    const category = s.command('category.save', { name: '设备' }, 'admin', operationId);
    expect(s.command('category.save', { name: '设备' }, 'admin', operationId)).toEqual(category);
    expect(s.state().inventory.categories.filter(item => item.name === '设备')).toHaveLength(1);
    expect(() => s.command('category.delete', category, 'operator')).toThrow('FORBIDDEN');
  });
});
