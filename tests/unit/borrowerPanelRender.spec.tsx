import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import BorrowerPanel from '../../src/components/BorrowerPanel';
import type { Borrower } from '../../src/types/domain';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{}')) as unknown as ApiFetch;

const borrowers: Borrower[] = [
  { id: 'b1', name: '王科', phone: '13800000000', cardNumber: '6222021234567890', status: '启用' },
  { id: 'b2', name: '李伟', phone: '', cardNumber: '', status: '停用' },
];

it('renders borrowers as cards without a search box', () => {
  const html = renderToStaticMarkup(
    <BorrowerPanel apiFetch={apiFetch} canEdit onChange={() => {}} initialList={{ borrowers, version: 1 }} />,
  );
  expect(html).toContain('borrower-cards');
  expect(html).toContain('王科');
  expect(html).toContain('13800000000');
  expect(html).toContain('6222021234567890');
  expect(html).toContain('<dt>卡号</dt>');
  expect(html).toContain('>编辑<');
  expect(html).toContain('移除');
  expect(html).not.toContain('搜索借还人');
  expect(html).not.toContain('name="borrowerName"');
});

it('shows an empty state when the roster has nobody', () => {
  const html = renderToStaticMarkup(
    <BorrowerPanel apiFetch={apiFetch} canEdit onChange={() => {}} initialList={{ borrowers: [], version: 0 }} />,
  );
  expect(html).toContain('暂无借还人');
  expect(html).not.toContain('王科');
});

it('hides every edit affordance for viewers', () => {
  const html = renderToStaticMarkup(
    <BorrowerPanel apiFetch={apiFetch} canEdit={false} onChange={() => {}} initialList={{ borrowers, version: 1 }} />,
  );
  expect(html).toContain('王科');
  expect(html).not.toContain('name="borrowerName"');
  expect(html).not.toContain('新增借还人');
  expect(html).not.toContain('>编辑<');
  expect(html).not.toContain('移除');
});
