const MPEG_SAMPLE_RATES: Record<number, readonly [number, number, number]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000],  // MPEG 2.5
};

const MPEG1_L1_BITRATES = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0];
const MPEG1_L2_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0];
const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_L1_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0];
const MPEG2_L23_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

interface MpegFrameHeader {
  bitrateBps: number;
  sampleRate: number;
  samplesPerFrame: number;
  frameSize: number;
  isMpeg1: boolean;
  isMono: boolean;
}

const parseMpegFrameHeader = (buffer: Buffer, offset: number): MpegFrameHeader | null => {
  if (offset + 4 > buffer.length) return null;
  if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) return null;

  const header = buffer.readUInt32BE(offset);
  const versionBits = (header >>> 19) & 0x3;
  const layerBits = (header >>> 17) & 0x3;
  const bitrateIdx = (header >>> 12) & 0xf;
  const sampleRateIdx = (header >>> 10) & 0x3;
  const padding = (header >>> 9) & 0x1;
  const channelMode = (header >>> 6) & 0x3;

  const sampleRates = MPEG_SAMPLE_RATES[versionBits];
  if (!sampleRates || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
    return null;
  }

  const isMpeg1 = versionBits === 3;
  let kbps = 0;
  if (isMpeg1) {
    kbps =
      layerBits === 3
        ? MPEG1_L1_BITRATES[bitrateIdx]
        : layerBits === 2
          ? MPEG1_L2_BITRATES[bitrateIdx]
          : MPEG1_L3_BITRATES[bitrateIdx];
  } else {
    kbps = layerBits === 3 ? MPEG2_L1_BITRATES[bitrateIdx] : MPEG2_L23_BITRATES[bitrateIdx];
  }

  if (!kbps) return null;
  const bitrateBps = kbps * 1000;
  const sampleRate = sampleRates[sampleRateIdx];

  let samplesPerFrame: number;
  let frameSize: number;
  if (layerBits === 3) {
    samplesPerFrame = 384;
    frameSize = Math.floor((12 * bitrateBps) / sampleRate + padding) * 4;
  } else if (layerBits === 2 || isMpeg1) {
    samplesPerFrame = 1152;
    frameSize = Math.floor((144 * bitrateBps) / sampleRate + padding);
  } else {
    samplesPerFrame = 576;
    frameSize = Math.floor((72 * bitrateBps) / sampleRate + padding);
  }

  if (frameSize < 4) return null;

  return {
    bitrateBps,
    sampleRate,
    samplesPerFrame,
    frameSize,
    isMpeg1,
    isMono: channelMode === 3,
  };
};

const getId3v2EndOffset = (buffer: Buffer): number => {
  if (buffer.length < 10) return 0;
  if (buffer.toString('ascii', 0, 3) !== 'ID3') return 0;

  const majorVersion = buffer[3];
  const flags = buffer[5];
  const tagSize =
    ((buffer[6] & 0x7f) << 21) |
    ((buffer[7] & 0x7f) << 14) |
    ((buffer[8] & 0x7f) << 7) |
    (buffer[9] & 0x7f);
  const footerSize = majorVersion === 4 && (flags & 0x10) !== 0 ? 10 : 0;
  return Math.min(buffer.length, 10 + tagSize + footerSize);
};

const parseMp3Duration = (buffer: Buffer): number | undefined => {
  const start = getId3v2EndOffset(buffer);
  const end =
    buffer.length >= 128 && buffer.toString('ascii', buffer.length - 128, buffer.length - 125) === 'TAG'
      ? buffer.length - 128
      : buffer.length;

  let firstOffset = -1;
  let firstFrame: MpegFrameHeader | null = null;
  for (let i = start; i + 4 <= end; i++) {
    const candidate = parseMpegFrameHeader(buffer, i);
    if (!candidate) continue;
    const nextOffset = i + candidate.frameSize;
    if (nextOffset + 4 <= end && !parseMpegFrameHeader(buffer, nextOffset)) {
      continue;
    }
    firstOffset = i;
    firstFrame = candidate;
    break;
  }

  if (firstOffset < 0 || !firstFrame) return undefined;

  // Check Xing / Info VBR/CBR header inside the first MPEG frame
  const sideInfoSize = firstFrame.isMpeg1 ? (firstFrame.isMono ? 17 : 32) : firstFrame.isMono ? 9 : 17;
  const xingOffset = firstOffset + 4 + sideInfoSize;
  if (xingOffset + 12 <= Math.min(end, firstOffset + firstFrame.frameSize)) {
    const tag = buffer.toString('ascii', xingOffset, xingOffset + 4);
    if (tag === 'Xing' || tag === 'Info') {
      const flags = buffer.readUInt32BE(xingOffset + 4);
      if ((flags & 0x1) !== 0) {
        const totalFrames = buffer.readUInt32BE(xingOffset + 8);
        if (totalFrames > 0) {
          return (totalFrames * firstFrame.samplesPerFrame) / firstFrame.sampleRate;
        }
      }
    }
  }

  // Check VBRI header (fixed offset 36 bytes after MPEG frame start)
  const vbriOffset = firstOffset + 36;
  if (vbriOffset + 18 <= Math.min(end, firstOffset + firstFrame.frameSize)) {
    if (buffer.toString('ascii', vbriOffset, vbriOffset + 4) === 'VBRI') {
      const totalFrames = buffer.readUInt32BE(vbriOffset + 14);
      if (totalFrames > 0) {
        return (totalFrames * firstFrame.samplesPerFrame) / firstFrame.sampleRate;
      }
    }
  }

  // Scan consecutive MPEG frames to support both VBR without Xing and CBR accurately
  let totalSeconds = 0;
  let cursor = firstOffset;
  let frameCount = 0;
  while (cursor + 4 <= end) {
    const frame = parseMpegFrameHeader(buffer, cursor);
    if (!frame || cursor + frame.frameSize > end + 4) {
      cursor += 1;
      continue;
    }
    totalSeconds += frame.samplesPerFrame / frame.sampleRate;
    frameCount += 1;
    cursor += frame.frameSize;
  }

  return frameCount > 0 && totalSeconds > 0 ? totalSeconds : undefined;
};

const parseWavDuration = (buffer: Buffer): number | undefined => {
  if (buffer.length < 44) return undefined;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    return undefined;
  }

  let byteRate = 0;
  let dataSize = 0;
  let offset = 12;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 12 && dataStart + 12 <= buffer.length) {
      byteRate = buffer.readUInt32LE(dataStart + 8);
    } else if (chunkId === 'data') {
      dataSize = Math.min(chunkSize, buffer.length - dataStart);
      break;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  return byteRate > 0 && dataSize > 0 ? dataSize / byteRate : undefined;
};

const parseFlacDuration = (buffer: Buffer): number | undefined => {
  if (buffer.length < 42 || buffer.toString('ascii', 0, 4) !== 'fLaC') return undefined;
  const headerByte = buffer[4];
  if ((headerByte & 0x7f) !== 0) return undefined; // STREAMINFO must be block type 0

  // Sample rate (20 bits) + channels (3 bits) + bps (5 bits) + total samples (36 bits)
  // starts at byte offset 18 inside STREAMINFO (8 + 10 bytes from STREAMINFO block start = 4 + 4 + 10)
  const sampleRate = (buffer[18] << 12) | (buffer[19] << 4) | (buffer[20] >>> 4);
  const totalSamplesHigh = buffer[21] & 0x0f;
  const totalSamplesLow = buffer.readUInt32BE(22);
  const totalSamples = totalSamplesHigh * 2 ** 32 + totalSamplesLow;
  return sampleRate > 0 && totalSamples > 0 ? totalSamples / sampleRate : undefined;
};

const parseMp4Duration = (buffer: Buffer): number | undefined => {
  const walkAtoms = (start: number, end: number): number | undefined => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = buffer.readUInt32BE(offset);
      const type = buffer.toString('ascii', offset + 4, offset + 8);
      let headerSize = 8;

      if (size === 1) {
        if (offset + 16 > end) break;
        const bigSize = Number(buffer.readBigUInt64BE(offset + 8));
        size = Number.isFinite(bigSize) ? bigSize : 0;
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }

      if (size < headerSize || offset + size > end) break;

      if (type === 'moov') {
        const inner = walkAtoms(offset + headerSize, offset + size);
        if (inner !== undefined) return inner;
      } else if (type === 'mvhd') {
        const bodyStart = offset + headerSize;
        if (bodyStart + 20 <= offset + size) {
          const version = buffer[bodyStart];
          if (version === 0 && bodyStart + 20 <= offset + size) {
            const timescale = buffer.readUInt32BE(bodyStart + 12);
            const duration = buffer.readUInt32BE(bodyStart + 16);
            if (timescale > 0 && duration > 0) return duration / timescale;
          } else if (version === 1 && bodyStart + 32 <= offset + size) {
            const timescale = buffer.readUInt32BE(bodyStart + 20);
            const duration = Number(buffer.readBigUInt64BE(bodyStart + 24));
            if (timescale > 0 && Number.isFinite(duration) && duration > 0) {
              return duration / timescale;
            }
          }
        }
      }

      offset += size;
    }
    return undefined;
  };

  return walkAtoms(0, buffer.length);
};

export const extractAudioDurationSeconds = (
  buffer: Buffer,
  contentType?: string,
): number | undefined => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return undefined;

  const normalizedType = contentType?.toLowerCase() || '';
  let duration: number | undefined;

  if (
    normalizedType.includes('mpeg') ||
    normalizedType.includes('mp3') ||
    buffer.toString('ascii', 0, 3) === 'ID3'
  ) {
    duration = parseMp3Duration(buffer);
  } else if (normalizedType.includes('wav') || buffer.toString('ascii', 0, 4) === 'RIFF') {
    duration = parseWavDuration(buffer);
  } else if (normalizedType.includes('flac') || buffer.toString('ascii', 0, 4) === 'fLaC') {
    duration = parseFlacDuration(buffer);
  } else if (normalizedType.includes('mp4') || normalizedType.includes('m4a')) {
    duration = parseMp4Duration(buffer);
  }

  if (duration === undefined || !Number.isFinite(duration) || duration <= 0 || duration > 86_400) {
    return undefined;
  }

  return Math.round(duration * 1000) / 1000;
};
