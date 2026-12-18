#!/usr/bin/env node
/**
 * @file scripts/verify-qemu-frame.mts
 * @description Zero-dependency binary PPM (P6) parser & QEMU OVMF UEFI GOP
 * visual framebuffer assertion tool.
 *
 * Parses raw `screendump` PPM (`P6`) captures from QEMU HMP and verifies that
 * the framebuffer has valid resolution (`>= 320x200`) and non-black rendered pixels.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RgbAverage {
  r: number;
  g: number;
  b: number;
}

export interface PpmFrameMetrics {
  width: number;
  height: number;
  totalPixels: number;
  nonBlackPixels: number;
  nonBlackRatio: number;
  avgRgb: RgbAverage;
}

export interface BootFrameVerification {
  valid: boolean;
  width: number;
  height: number;
  totalPixels: number;
  nonBlackPixels: number;
  nonBlackRatio: number;
  avgRgb: RgbAverage;
  reason?: string;
}

function isWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

/**
 * Parses a binary PPM (`P6`) buffer and computes framebuffer pixel metrics.
 */
export function parsePpmP6(bytes: Uint8Array): PpmFrameMetrics {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 11) {
    throw new Error('Invalid PPM buffer: too short');
  }

  let offset = 0;
  const len = bytes.byteLength;

  const readToken = (): string => {
    while (offset < len) {
      const b = bytes[offset];
      if (isWhitespace(b)) {
        offset++;
        continue;
      }
      if (b === 0x23) {
        // '#' comment until end of line
        while (offset < len && bytes[offset] !== 0x0a) {
          offset++;
        }
        continue;
      }
      break;
    }

    const start = offset;
    while (offset < len && !isWhitespace(bytes[offset]) && bytes[offset] !== 0x23) {
      offset++;
    }
    if (offset === start) {
      throw new Error('Unexpected end of PPM header');
    }
    return new TextDecoder('ascii').decode(bytes.subarray(start, offset));
  };

  const magic = readToken();
  if (magic !== 'P6') {
    throw new Error(`Unsupported PPM magic "${magic}" (expected "P6")`);
  }

  const width = Number.parseInt(readToken(), 10);
  const height = Number.parseInt(readToken(), 10);
  const maxval = Number.parseInt(readToken(), 10);

  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error(`Invalid PPM dimensions: ${width}x${height}`);
  }
  if (!Number.isFinite(maxval) || maxval <= 0 || maxval > 65535) {
    throw new Error(`Invalid PPM maxval: ${maxval}`);
  }

  // PPM P6 spec: exactly one single whitespace byte separates maxval from raw pixel data
  if (offset >= len || !isWhitespace(bytes[offset])) {
    throw new Error('Missing single whitespace separator after PPM maxval');
  }
  offset += 1;

  const bytesPerChannel = maxval <= 255 ? 1 : 2;
  const totalPixels = width * height;
  const expectedBytes = totalPixels * 3 * bytesPerChannel;
  const remaining = len - offset;

  if (remaining < expectedBytes) {
    throw new Error(
      `Truncated PPM pixel payload: expected ${expectedBytes} bytes for ${width}x${height}, got ${remaining}`,
    );
  }

  let nonBlackPixels = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  if (bytesPerChannel === 1) {
    const end = offset + expectedBytes;
    for (let i = offset; i < end; i += 3) {
      const r = bytes[i];
      const g = bytes[i + 1];
      const b = bytes[i + 2];
      if (r !== 0 || g !== 0 || b !== 0) {
        nonBlackPixels++;
      }
      sumR += r;
      sumG += g;
      sumB += b;
    }
  } else {
    const end = offset + expectedBytes;
    for (let i = offset; i < end; i += 6) {
      const r = (bytes[i] << 8) | bytes[i + 1];
      const g = (bytes[i + 2] << 8) | bytes[i + 3];
      const b = (bytes[i + 4] << 8) | bytes[i + 5];
      if (r !== 0 || g !== 0 || b !== 0) {
        nonBlackPixels++;
      }
      sumR += r;
      sumG += g;
      sumB += b;
    }
  }

  const nonBlackRatio = totalPixels > 0 ? Number((nonBlackPixels / totalPixels).toFixed(6)) : 0;
  const avgRgb: RgbAverage = {
    r: Number((sumR / totalPixels).toFixed(2)),
    g: Number((sumG / totalPixels).toFixed(2)),
    b: Number((sumB / totalPixels).toFixed(2)),
  };

  return {
    width,
    height,
    totalPixels,
    nonBlackPixels,
    nonBlackRatio,
    avgRgb,
  };
}

/**
 * Verifies a QEMU OVMF screendump PPM buffer has valid GOP dimensions (>= 320x200)
 * and at least one non-black pixel rendered.
 */
export function verifyBootFrame(bytes: Uint8Array): BootFrameVerification {
  try {
    const metrics = parsePpmP6(bytes);
    if (metrics.width < 320 || metrics.height < 200) {
      return {
        valid: false,
        ...metrics,
        reason: `Resolution ${metrics.width}x${metrics.height} is below minimum 320x200`,
      };
    }
    if (metrics.nonBlackPixels <= 0) {
      return {
        valid: false,
        ...metrics,
        reason: 'Framebuffer is completely black (0 non-black pixels)',
      };
    }
    return {
      valid: true,
      ...metrics,
    };
  } catch (err) {
    return {
      valid: false,
      width: 0,
      height: 0,
      totalPixels: 0,
      nonBlackPixels: 0,
      nonBlackRatio: 0,
      avgRgb: { r: 0, g: 0, b: 0 },
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const framePath = process.argv[2];
  if (!framePath) {
    console.error('Usage: node scripts/verify-qemu-frame.mts <path-to-boot-frame.ppm>');
    process.exit(1);
  }
  const bytes = readFileSync(framePath);
  const result = verifyBootFrame(bytes);
  console.log(JSON.stringify(result));
  process.exit(result.valid ? 0 : 1);
}
