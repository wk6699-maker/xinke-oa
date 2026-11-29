import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InvoiceCustomerLink } from '../../src/components/InvoiceCustomerLink';

it('opens the selected customer and exact fee document', () => {
  const onOpen = vi.fn();
  const element = InvoiceCustomerLink({ clientId: 'customer-1', documentId: 'fee-20261124-00001', label: 'fee-20261124-00001', onOpen });
  element.props.onClick();
  expect(onOpen).toHaveBeenCalledWith('customer-1', 'fee-20261124-00001');
  expect(renderToStaticMarkup(element)).toContain('fee-20261124-00001</button>');
});

it('opens customer details without a fee scope', () => {
  const onOpen = vi.fn();
  const element = InvoiceCustomerLink({ clientId: 'customer-1', label: 'Customer', onOpen });
  element.props.onClick();
  expect(onOpen).toHaveBeenCalledWith('customer-1', undefined);
});

it('keeps unavailable destinations as plain text', () => {
  expect(renderToStaticMarkup(<InvoiceCustomerLink clientId="customer-1" label="Customer" />)).toBe('Customer');
  expect(renderToStaticMarkup(<InvoiceCustomerLink label="fee-1" onOpen={vi.fn()} />)).toBe('fee-1');
});
