export type ProductImportRow = Partial<Record<'code' | 'category' | 'name' | 'specification' | 'unit' | 'purchasePrice' | 'wholesalePrice' | 'salePrice' | 'warning' | 'serialized', string | number | boolean>> & { rowNumber?: number };
export const productImportColumns: [Exclude<keyof ProductImportRow, 'rowNumber'>, string][];
export function productImportPlan(rows: ProductImportRow[], products: { code?: string; category: string; name: string; specification?: string }[], categories: { name: string }[], permissions: string[]): {
  rows: { rowNumber: number; code: string; product: { category: string; name: string; specification: string; unit: string; purchasePrice: number; wholesalePrice: number; salePrice: number; warning: number; precision: number; serialized: boolean; enabled: boolean }; status: 'error' | 'duplicate' | 'new'; errors: string[]; warnings: string[] }[];
  newCategories: string[]; added: number; skipped: number; errors: number;
};
