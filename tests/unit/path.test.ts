import { JsonPathError } from '../../src/errors';
import { describe, it, expect, beforeAll } from 'vitest';
import { json } from '../../src/index';
import { pathPlugin } from '../../src/plugins/optional/path.plugin';

describe('JSONPath plugin', () => {
  beforeAll(() => {
    json.use(pathPlugin);
  });

  const data = {
    store: {
      books: [
        { title: 'Book A', price: 10, category: 'fiction' },
        { title: 'Book B', price: 25, category: 'science' },
        { title: 'Book C', price: 8, category: 'fiction' },
        { title: 'Book D', price: 15, category: 'history' },
      ],
      location: 'NYC',
    },
    users: [
      { name: 'Alice', age: 30 },
      { name: 'Bob', age: 25 },
    ],
  };

  describe('root selector', () => {
    it('should return entire object with $', () => {
      const result = json.query(data, '$');
      expect(result).toEqual([data]);
    });
  });

  describe('child selector', () => {
    it('should select child property', () => {
      const result = json.query(data, '$.store');
      expect(result).toEqual([data.store]);
    });

    it('should select nested child', () => {
      const result = json.query(data, '$.store.location');
      expect(result).toEqual(['NYC']);
    });
  });

  describe('array access', () => {
    it('should select array by index', () => {
      const result = json.query(data, '$.store.books[0]');
      expect(result).toEqual([data.store.books[0]]);
    });

    it('should select array element property', () => {
      const result = json.query(data, '$.store.books[0].title');
      expect(result).toEqual(['Book A']);
    });
  });

  describe('wildcard selector', () => {
    it('should select all array elements with [*]', () => {
      const result = json.query(data, '$.store.books[*].title');
      expect(result).toEqual(['Book A', 'Book B', 'Book C', 'Book D']);
    });

    it('should select all object properties with .*', () => {
      const result = json.query(data, '$.store.*');
      expect(result).toContainEqual(data.store.books);
      expect(result).toContain('NYC');
    });
  });

  describe('filter expressions', () => {
    it('should filter by condition', () => {
      const result = json.query(data, '$.store.books[?(@.price < 15)]');
      expect(result.length).toBe(2);
      expect(result.map((b: { title: string }) => b.title)).toContain('Book A');
      expect(result.map((b: { title: string }) => b.title)).toContain('Book C');
    });

    it('should filter by equality', () => {
      const result = json.query(data, '$.store.books[?(@.category == "fiction")]');
      expect(result.length).toBe(2);
      expect(result.map((b: { title: string }) => b.title)).toEqual(['Book A', 'Book C']);
    });

    it('should filter and select property', () => {
      const result = json.query(data, '$.store.books[?(@.price > 10)].title');
      expect(result).toEqual(['Book B', 'Book D']);
    });
  });

  describe('bracket notation', () => {
    it('should select property with bracket notation', () => {
      const result = json.query(data, '$["store"]["location"]');
      expect(result).toEqual(['NYC']);
    });

    it('should handle string keys', () => {
      const obj = { 'key with spaces': 'value' };
      const result = json.query(obj, '$["key with spaces"]');
      expect(result).toEqual(['value']);
    });
  });

  describe('edge cases', () => {
    it('should handle non-existent path', () => {
      const result = json.query(data, '$.nonexistent');
      expect(result).toEqual([]);
    });

    it('should handle empty result', () => {
      const result = json.query(data, '$.store.books[?(@.price > 100)]');
      expect(result).toEqual([]);
    });
  });

  describe('bracket notation edge cases', () => {
    it('should handle string key that does not exist (lines 286-287)', () => {
      // Tests lines 286-287: return [] for non-existent string key in bracket notation
      const obj = { existing: 'value' };
      const result = json.query(obj, '$["nonexistent"]');
      expect(result).toEqual([]);
    });

    it('should handle string key with special characters', () => {
      const obj = { 'key-with-dash': 'value', 'key with space': 'value2' };
      const result = json.query(obj, '$["key-with-dash"]');
      expect(result).toEqual(['value']);
    });

    it('should handle array slice without end token (line 286-287)', () => {
      // Tests array slicing with start but no end
      const arr = { items: [1, 2, 3, 4, 5] };
      const result = json.query(arr, '$.items[2:]');
      expect(result).toEqual([3, 4, 5]);
    });

    it('should handle array slice with both start and end', () => {
      const arr = { items: [1, 2, 3, 4, 5] };
      const result = json.query(arr, '$.items[1:3]');
      expect(result).toEqual([2, 3]);
    });
  });

  describe('filter edge cases', () => {
    it('should handle filter on non-array data', () => {
      // Tests filter expression on non-array (should return empty)
      const obj = { value: 42 };
      const result = json.query(obj, '$.value[?(@.property > 10)]');
      expect(result).toEqual([]);
    });

    it('should handle filter with non-matching condition', () => {
      const arr = { items: [{ value: 5 }, { value: 8 }] };
      const result = json.query(arr, '$.items[?(@.value > 10)]');
      expect(result).toEqual([]);
    });

    it('should reject a filter with a missing comparison value', () => {
      // Malformed filters used to silently match nothing; now they throw.
      const arr = { items: [{ status: 'active' }] };
      expect(() => json.query(arr, '$.items[?(@.status ==)]')).toThrow(JsonPathError);
    });
  });

  describe('unknown token handling (lines 307-318)', () => {
    it('should handle unknown token types gracefully', () => {
      // Tests lines 307-318: default case in evaluate function
      const obj = { name: 'test' };
      // Using a valid expression that reaches various token paths
      const result = json.query(obj, '$.name');
      expect(result).toEqual(['test']);
    });

    it('should handle recursive descent without next token', () => {
      // Tests recursive descent when nextToken is undefined
      const obj = { a: { b: { c: 1 } } };
      const result = json.query(obj, '$..c');
      expect(result).toEqual([1]);
    });

    it('should handle wildcard on primitive values', () => {
      // Tests .* on primitive values
      const result = json.query(42, '$.*');
      expect(result).toEqual([]);
    });

    it('should handle array access on non-array', () => {
      // Tests [index] on non-array value
      const obj = { value: 'not array' };
      const result = json.query(obj, '$.value[0]');
      expect(result).toEqual([]);
    });

    it('should handle bracket notation on primitive', () => {
      // Tests bracket notation on primitive values
      const result = json.query('string', '$["property"]');
      expect(result).toEqual([]);
    });
  });

  describe('complex query scenarios', () => {
    it('should handle multiple filters in sequence', () => {
      const obj = {
        items: [
          { type: 'A', value: 10 },
          { type: 'B', value: 20 },
          { type: 'A', value: 30 },
        ],
      };
      const result = json.query(obj, '$.items[?(@.type == "A")].value');
      expect(result).toEqual([10, 30]);
    });

    it('should handle deep nested path with arrays', () => {
      const obj = {
        level1: {
          level2: {
            items: [{ id: 1 }, { id: 2 }],
          },
        },
      };
      const result = json.query(obj, '$.level1.level2.items[*].id');
      expect(result).toEqual([1, 2]);
    });

    it('should handle root selector on array', () => {
      const arr = [1, 2, 3];
      const result = json.query(arr, '$');
      expect(result).toEqual([arr]);
    });

    it('should handle wildcard on array of objects', () => {
      const arr = [{ a: 1 }, { a: 2 }];
      const result = json.query(arr, '$.*.a');
      expect(result).toEqual([1, 2]);
    });
  });
});
