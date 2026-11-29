import { afterEach, describe, expect, it, vi } from 'vitest';
import { financeApprovalRequest } from '../../src/components/FinanceApprovals';

afterEach(() => vi.unstubAllGlobals());
describe('审批接口响应', () => {
  it('HTML兜底页面应提示重启后端，不暴露JSON解析错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<!doctype html><html></html>', { headers: { 'content-type': 'text/html' } })));
    await expect(financeApprovalRequest('/api/finance-approvals')).rejects.toThrow('后端服务是否已更新并重启');
  });
  it('正常返回审批数据，权限错误继续显示业务提示', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ enabled: false, requests: [] })).mockResolvedValueOnce(Response.json({ error: 'FORBIDDEN' }, { status: 403 })));
    await expect(financeApprovalRequest('/api/finance-approvals')).resolves.toEqual({ enabled: false, requests: [] });
    await expect(financeApprovalRequest('/api/finance-approvals')).rejects.toThrow('没有付款审批权限');
  });
});
