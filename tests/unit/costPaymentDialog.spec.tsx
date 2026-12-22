import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Modal } from '../../src/components/Common';

it('Modal 支持在遮罩层追加类名，默认不追加', () => {
  const plain = renderToStaticMarkup(createElement(Modal, { title: '标题', onClose: () => {} }, '内容'));
  expect(plain).toContain('class="modal-backdrop"');
  const tagged = renderToStaticMarkup(createElement(Modal, { title: '标题', onClose: () => {}, backdropClassName: 'cost-payment-backdrop' }, '内容'));
  expect(tagged).toContain('class="modal-backdrop cost-payment-backdrop"');
});
