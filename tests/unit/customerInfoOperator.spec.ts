import { expect, it } from 'vitest';
import { customerInfoOperator, feeRecordOperator } from '../../src/services/customerInfoOperator';
import type { AuditLog } from '../../src/types/domain';

it('费用明细从自身操作日志恢复操作员，不使用其他单据或其他业务日志', () => {
  const log: AuditLog = { id: 'audit', entity: '费用明细', entityId: 'fee', action: 'create', userId: 'user', username: '历史操作员', createdAt: '2026-07-10', summary: '' };
  expect(feeRecordOperator({ id: 'fee' }, [log], [])).toBe('历史操作员');
  expect(feeRecordOperator({ id: 'fee' }, [{ ...log, entityId: 'other' }], [])).toBeUndefined();
  expect(feeRecordOperator({ id: 'fee' }, [{ ...log, entity: '回款明细' }], [])).toBeUndefined();
  expect(feeRecordOperator({ id: 'fee', operatorName: '已记录人员' }, [log], [])).toBe('已记录人员');
  expect(feeRecordOperator({ id: 'fee', operatorId: 'unknown' }, [log], [])).toBe('unknown');
  expect(feeRecordOperator({ id: 'fee' }, [log, { ...log, id: 'updated', action: 'update', username: '最近操作员', createdAt: '2026-07-11' }], [])).toBe('最近操作员');
});

it('按运维资料ID匹配最近操作日志，不把其他记录的人员填入', () => {
  const info = { id: 'info', clientId: 'client', name: '资料', note: '' };
  const log: AuditLog = { id: 'audit', entity: '运维资料', entityId: 'info', action: 'create', userId: 'user', username: '历史人员', createdAt: '2026-11-16', summary: '' };
  expect(customerInfoOperator(info, [log], [])).toBe('历史人员');
  expect(customerInfoOperator(info, [{ ...log, entityId: 'other' }], [])).toBeUndefined();
  expect(customerInfoOperator({ ...info, operatorName: '已记录人员' }, [log], [])).toBe('已记录人员');
});
