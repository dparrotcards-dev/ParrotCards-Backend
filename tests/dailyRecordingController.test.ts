import { describe, expect, it } from 'vitest';
import { parseByteRange } from '../src/controllers/dailyRecordingController';
import { extractAudioDurationSeconds } from '../src/utils/audioDuration';

const buildMinimalWav = (seconds: number, sampleRate = 8000): Buffer => {
  const numSamples = Math.round(seconds * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
};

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

describe('audio duration extractor', () => {
  it('computes duration for valid WAV buffers and safely ignores non-audio payloads', () => {
    expect(extractAudioDurationSeconds(buildMinimalWav(3.5), 'audio/wav')).toBeCloseTo(3.5, 2);
    expect(extractAudioDurationSeconds(Buffer.from('daily-recording-test-audio-payload'), 'audio/mpeg')).toBeUndefined();
  });

  it('extracts exact MP3 duration from an Info/Xing frame header', () => {
    // Minimal MPEG-1 Layer III frame (128kbps, 44100Hz, stereo -> frameSize = 417 bytes, 1152 samples/frame)
    const frame = Buffer.alloc(417);
    frame[0] = 0xff;
    frame[1] = 0xfb;
    frame[2] = 0x90;
    frame[3] = 0x00;
    frame.write('Info', 36, 'ascii');
    frame.writeUInt32BE(0x1, 40);
    frame.writeUInt32BE(10639, 44);
    const expectedSeconds = Math.round(((10639 * 1152) / 44100) * 1000) / 1000;
    expect(extractAudioDurationSeconds(frame, 'audio/mpeg')).toBe(expectedSeconds);
  });
});
