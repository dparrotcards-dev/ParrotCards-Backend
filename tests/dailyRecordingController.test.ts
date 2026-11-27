import { describe, expect, it } from 'vitest';
import { parseByteRange } from '../src/controllers/dailyRecordingController';

describe('daily recording audio byte ranges', () => {
  it('parses an explicit byte range', () => {
    expect(parseByteRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
  });

  it('supports open-ended and suffix byte ranges', () => {
    expect(parseByteRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange('bytes=-12', 100)).toEqual({ start: 88, end: 99 });
  });

  it('clamps a requested end to the file size and rejects invalid ranges', () => {
    expect(parseByteRange('bytes=95-120', 100)).toEqual({ start: 95, end: 99 });
    expect(parseByteRange('bytes=100-120', 100)).toBeNull();
    expect(parseByteRange('bytes=20-10', 100)).toBeNull();
    expect(parseByteRange('items=1-2', 100)).toBeNull();
  });
});
