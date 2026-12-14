import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Superstore categories, two levels deep like the catalog (Category → Subcategory, e.g.
 * Food → Meat, Vegetables, Fruit). Admins create them under Catalog → Categories.
 */

/** Products in this category or any of its subcategories. */
export function inCategory(categoryId: string): Prisma.ProductWhereInput {
  return { OR: [{ categoryId }, { category: { parentId: categoryId } }] };
}

export interface CategoryRow {
  id: string;
  parentId: string | null;
  slug: string;
  name: unknown;
  iconUrl: string | null;
  imageUrl: string | null;
  sortOrder: number;
}

export interface CategoryNode {
  id: string;
  slug: string;
  name: unknown;
  iconUrl: string | null;
  imageUrl: string | null;
  /** Products here and in every subcategory. */
  productCount: number;
  /** Subcategories that have products, in admin order. */
  children: { id: string; slug: string; name: unknown; iconUrl: string | null; productCount: number }[];
}

/**
 * The store's category chips: every main category with products (directly or in a
 * subcategory), each with its subcategories that have products. `rows` holds the categories
 * products are filed under plus their parents; `counts` is products per category id.
 */
export function categoryTree(rows: CategoryRow[], counts: Map<string, number>): CategoryNode[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const roots = new Map<string, CategoryNode & { sortOrder: number; childOrder: Map<string, number> }>();
  const rootOf = (r: CategoryRow) => (r.parentId && byId.get(r.parentId)) || r;
  for (const r of rows) {
    const n = counts.get(r.id) ?? 0;
    if (!n) continue;
    const root = rootOf(r);
    let node = roots.get(root.id);
    if (!node) {
      node = { id: root.id, slug: root.slug, name: root.name, iconUrl: root.iconUrl, imageUrl: root.imageUrl, productCount: 0, children: [], sortOrder: root.sortOrder, childOrder: new Map() };
      roots.set(root.id, node);
    }
    node.productCount += n;
    if (root.id !== r.id) {
      node.children.push({ id: r.id, slug: r.slug, name: r.name, iconUrl: r.iconUrl, productCount: n });
      node.childOrder.set(r.id, r.sortOrder);
    }
  }
  return [...roots.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(({ sortOrder: _s, childOrder, ...node }) => ({ ...node, children: node.children.sort((a, b) => (childOrder.get(a.id) ?? 0) - (childOrder.get(b.id) ?? 0)) }));
}
