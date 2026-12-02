import { describe, expect, test } from 'bun:test';
import { computeLineDiff } from '../../frontend/app/src/lib/lineDiff';

describe('computeLineDiff', () => {
  test('computes context, removed, and added lines accurately', () => {
    const before = 'line1\nold2\nline3';
    const after = 'line1\nnew2\nline3\nline4';
    const diff = computeLineDiff(before, after);

    expect(diff.map((d) => `${d.type}:${d.text}`)).toEqual([
      'context:line1',
      'remove:old2',
      'add:new2',
      'context:line3',
      'add:line4',
    ]);
  });

  test('handles identical inputs as pure context', () => {
    const diff = computeLineDiff('a\nb', 'a\nb');
    expect(diff.every((d) => d.type === 'context')).toBe(true);
    expect(diff.length).toBe(2);
  });
});
