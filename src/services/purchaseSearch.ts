type SearchProduct = { id: string; name?: string; code?: string; specification?: string };
type SearchDocument = { lines: { productId: string; productName?: string }[] };

export function matchesPurchaseSearch(document: SearchDocument | undefined, products: SearchProduct[], cells: unknown[], id: string, search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return true;
  const values = [id, ...cells, ...(document?.lines || []).flatMap(line => {
    const product = products.find(item => item.id === line.productId);
    return [line.productName, product?.name, product?.code, product?.specification];
  })];
  return values.filter(value => value != null).join(' ').toLocaleLowerCase().includes(query);
}
