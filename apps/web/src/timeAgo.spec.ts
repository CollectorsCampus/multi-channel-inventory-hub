import { describe, expect, it } from 'vitest';
import { timeAgo } from './timeAgo';

describe('timeAgo', () => {
  const now = new Date('2026-12-14T12:00:00Z');

  it('rounds down to the largest whole unit', () => {
    expect(timeAgo('2026-12-14T11:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-14T11:59:00Z', now)).toBe('1 minute ago');
    expect(timeAgo('2026-12-14T09:30:00Z', now)).toBe('2 hours ago');
    expect(timeAgo('2026-12-11T11:00:00Z', now)).toBe('3 days ago');
  });

  it('never reports the future as the past', () => {
    expect(timeAgo('2026-12-14T12:05:00Z', now)).toBe('just now');
  });
});
