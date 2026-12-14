import { describe, expect, it } from 'vitest';
import { categoryTree, type CategoryRow } from './superstore-categories.js';

const row = (id: string, parentId: string | null, sortOrder = 0): CategoryRow => ({ id, parentId, slug: id, name: { en: id }, iconUrl: null, imageUrl: null, sortOrder });

describe('categoryTree', () => {
  it('groups subcategories under their main category and sums the counts', () => {
    const rows = [row('food', null, 0), row('meat', 'food', 1), row('fruit', 'food', 0), row('clothes', null, 1), row('shirt', 'clothes')];
    const tree = categoryTree(rows, new Map([['meat', 3], ['fruit', 2], ['shirt', 4], ['food', 1]]));
    expect(tree.map((c) => [c.id, c.productCount])).toEqual([['food', 6], ['clothes', 4]]);
    expect(tree[0]!.children.map((c) => c.id)).toEqual(['fruit', 'meat']);
  });

  it('leaves out categories and subcategories without products', () => {
    const rows = [row('food', null), row('meat', 'food'), row('fruit', 'food'), row('drinks', null)];
    const tree = categoryTree(rows, new Map([['meat', 2]]));
    expect(tree).toHaveLength(1);
    expect(tree[0]!.children.map((c) => c.id)).toEqual(['meat']);
  });

  it('keeps a main category with no subcategories as a plain chip', () => {
    const tree = categoryTree([row('drinks', null)], new Map([['drinks', 5]]));
    expect(tree).toEqual([expect.objectContaining({ id: 'drinks', productCount: 5, children: [] })]);
  });
});
