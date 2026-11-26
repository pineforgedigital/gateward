/**
 * Pure TypeScript ISO/IEC 18004 Byte-mode QR Code encoder (Versions 1-14, ECC Level M).
 * Zero external dependencies and zero network calls so URLs carrying secret `#fragment`
 * keys stay strictly inside browser memory.
 */

export interface QrMatrixResult {
  readonly version: number;
  readonly size: number;
  /** Row-major bitmap (`1` = dark module, `0` = light module). */
  readonly modules: Uint8Array;
  readonly quietZone: number;
}

export interface QrSvgPathResult {
  readonly viewBoxSize: number;
  readonly pathData: string;
}

interface VersionEcSpec {
  readonly version: number;
  readonly ecPerBlock: number;
  readonly g1Blocks: number;
  readonly g1Data: number;
  readonly g2Blocks: number;
  readonly g2Data: number;
  readonly remainderBits: number;
}

const QUIET_ZONE_MODULES = 4;

// ISO/IEC 18004 Table 9 — ECC Level M (15% recovery), Versions 1..14
const VERSION_SPECS_M: readonly VersionEcSpec[] = [
  { version: 1, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 2, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 3, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 4, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 5, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 6, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 7, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 8, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, remainderBits: 0 },
  { version: 9, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, remainderBits: 0 },
  { version: 10, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, remainderBits: 0 },
  { version: 11, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, remainderBits: 0 },
  { version: 12, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, remainderBits: 0 },
  { version: 13, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, remainderBits: 0 },
  { version: 14, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, remainderBits: 3 },
];

// ISO/IEC 18004 Annex E alignment pattern center coordinates for Versions 1..14
const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

// GF(256) lookup tables modulo x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function buildRsGenerator(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const generator = buildRsGenerator(ecCount);
  const buffer = new Uint8Array(data.length + ecCount);
  buffer.set(data, 0);

  for (let i = 0; i < data.length; i++) {
    const coef = buffer[i]!;
    if (coef !== 0) {
      for (let j = 0; j < generator.length; j++) {
        buffer[i + j]! ^= gfMul(generator[j]!, coef);
      }
    }
  }
  return buffer.slice(data.length);
}

function appendBits(target: number[], value: number, bitCount: number): void {
  for (let i = bitCount - 1; i >= 0; i--) {
    target.push((value >>> i) & 1);
  }
}

function pickVersionSpec(byteLength: number): VersionEcSpec {
  for (const spec of VERSION_SPECS_M) {
    const totalDataCodewords =
      spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
    const countBits = spec.version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((totalDataCodewords * 8 - 4 - countBits) / 8);
    if (byteLength <= maxBytes) {
      return spec;
    }
  }
  throw new Error(
    `Input exceeds QR Level M byte capacity (max 362 UTF-8 bytes, got ${byteLength}).`,
  );
}

function buildCodewordBits(utf8Bytes: Uint8Array, spec: VersionEcSpec): number[] {
  const totalDataCodewords =
    spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits: number[] = [];

  // Byte mode indicator (0100) + byte length
  appendBits(bits, 0b0100, 4);
  appendBits(bits, utf8Bytes.length, spec.version <= 9 ? 8 : 16);
  for (const byte of utf8Bytes) {
    appendBits(bits, byte, 8);
  }

  const maxDataBits = totalDataCodewords * 8;
  const terminatorBits = Math.min(4, maxDataBits - bits.length);
  appendBits(bits, 0, terminatorBits);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  let padToggle = 0;
  while (bits.length < maxDataBits) {
    appendBits(bits, padToggle % 2 === 0 ? 0xec : 0x11, 8);
    padToggle += 1;
  }

  const dataCodewords = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < totalDataCodewords; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b]!;
    }
    dataCodewords[i] = val;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = dataCodewords.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = dataCodewords.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
  }

  const finalBits: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        appendBits(finalBits, block[col]!, 8);
      }
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const block of ecBlocks) {
      appendBits(finalBits, block[col]!, 8);
    }
  }
  appendBits(finalBits, 0, spec.remainderBits);
  return finalBits;
}

function createFunctionGrid(version: number): {
  size: number;
  modules: Uint8Array;
  isFunction: Uint8Array;
} {
  const size = 17 + 4 * version;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    isFunction[idx] = 1;
  };

  // Finder patterns (7x7) + 1-module white separator
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const isBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isRing =
          !isBorder && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const isCore = !isBorder && dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, isRing || isCore);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version - 1] ?? [];
  for (const rCenter of centers) {
    for (const cCenter of centers) {
      const overlapsFinder =
        (rCenter <= 8 && cCenter <= 8) ||
        (rCenter <= 8 && cCenter >= size - 9) ||
        (rCenter >= size - 9 && cCenter <= 8);
      if (overlapsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(rCenter + dr, cCenter + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i <= size - 9; i++) {
    const dark = i % 2 === 0;
    if (!isFunction[6 * size + i]) setFn(6, i, dark);
    if (!isFunction[i * size + 6]) setFn(i, 6, dark);
  }

  // Dark module
  setFn(4 * version + 9, 8, true);

  // Reserve format info modules (populated after mask selection)
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 8 + i, false);
  }
  for (let i = 0; i < 7; i++) {
    setFn(size - 7 + i, 8, false);
  }

  // Version info (Versions 7..14): BCH(18,6) generator 0x1F25
  if (version >= 7) {
    let vBits = version << 12;
    let rem = vBits;
    for (let i = 5; i >= 0; i--) {
      if ((rem >>> (i + 12)) & 1) {
        rem ^= 0x1f25 << i;
      }
    }
    vBits |= rem;
    for (let k = 0; k < 18; k++) {
      const dark = ((vBits >>> k) & 1) === 1;
      const major = Math.floor(k / 3);
      const minor = size - 11 + (k % 3);
      setFn(major, minor, dark);
      setFn(minor, major, dark);
    }
  }

  return { size, modules, isFunction };
}

function writeFormatInfo(
  modules: Uint8Array,
  size: number,
  maskPattern: number,
): void {
  // ECC Level M indicator bits = 00
  const data = (0b00 << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if ((rem >>> (i + 10)) & 1) {
      rem ^= 0x537 << i;
    }
  }
  const formatWord = ((data << 10) | rem) ^ 0x5412;

  // Copy 1 (top-left around finder)
  const copy1Coords: readonly [number, number][] = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  for (let bit = 0; bit < 15; bit++) {
    const dark = ((formatWord >>> bit) & 1) === 1 ? 1 : 0;
    const [r1, c1] = copy1Coords[bit]!;
    modules[r1 * size + c1] = dark;

    // Copy 2: bits 0..7 top-right (size-1 -> size-8, row 8), bits 8..14 bottom-left (size-7 -> size-1, col 8)
    if (bit < 8) {
      modules[8 * size + (size - 1 - bit)] = dark;
    } else {
      modules[(size - 15 + bit) * size + 8] = dark;
    }
  }
}

function maskMatches(maskPattern: number, r: number, c: number): boolean {
  switch (maskPattern) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function computePenaltyScore(modules: Uint8Array, size: number): number {
  let penalty = 0;

  // N1: 5+ consecutive same-color modules in rows and columns
  for (let r = 0; r < size; r++) {
    let runColor = -1;
    let runLen = 0;
    for (let c = 0; c < size; c++) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = -1;
    let runLen = 0;
    for (let r = 0; r < size; r++) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // N2: 2x2 blocks of identical color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c]!;
      if (
        modules[r * size + c + 1] === v &&
        modules[(r + 1) * size + c] === v &&
        modules[(r + 1) * size + c + 1] === v
      ) {
        penalty += 3;
      }
    }
  }

  // N3: 1:1:3:1:1 finder-like patterns with 4 light modules on either side
  const isPattern = (line: number[], start: number): boolean =>
    line[start] === 1 &&
    line[start + 1] === 0 &&
    line[start + 2] === 1 &&
    line[start + 3] === 1 &&
    line[start + 4] === 1 &&
    line[start + 5] === 0 &&
    line[start + 6] === 1;

  for (let r = 0; r < size; r++) {
    const row: number[] = [];
    for (let c = 0; c < size; c++) row.push(modules[r * size + c]!);
    for (let i = 0; i <= size - 11; i++) {
      if (
        (isPattern(row, i) &&
          row[i + 7] === 0 &&
          row[i + 8] === 0 &&
          row[i + 9] === 0 &&
          row[i + 10] === 0) ||
        (row[i] === 0 &&
          row[i + 1] === 0 &&
          row[i + 2] === 0 &&
          row[i + 3] === 0 &&
          isPattern(row, i + 4))
      ) {
        penalty += 40;
      }
    }
  }

  for (let c = 0; c < size; c++) {
    const col: number[] = [];
    for (let r = 0; r < size; r++) col.push(modules[r * size + c]!);
    for (let i = 0; i <= size - 11; i++) {
      if (
        (isPattern(col, i) &&
          col[i + 7] === 0 &&
          col[i + 8] === 0 &&
          col[i + 9] === 0 &&
          col[i + 10] === 0) ||
        (col[i] === 0 &&
          col[i + 1] === 0 &&
          col[i + 2] === 0 &&
          col[i + 3] === 0 &&
          isPattern(col, i + 4))
      ) {
        penalty += 40;
      }
    }
  }

  // N4: dark module balance deviation from 50%
  let darkCount = 0;
  const total = size * size;
  for (let i = 0; i < total; i++) {
    darkCount += modules[i]!;
  }
  const percent = (darkCount * 100) / total;
  const prev5 = Math.abs(Math.floor(percent / 5) * 5 - 50) / 5;
  const next5 = Math.abs(Math.ceil(percent / 5) * 5 - 50) / 5;
  penalty += Math.min(prev5, next5) * 10;

  return penalty;
}

/**
 * Encodes an arbitrary UTF-8 string into an ISO/IEC 18004 QR matrix (ECC Level M).
 */
export function encodeQrMatrix(text: string): QrMatrixResult {
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersionSpec(bytes.length);
  const bits = buildCodewordBits(bytes, spec);
  const { size, modules: baseModules, isFunction } = createFunctionGrid(
    spec.version,
  );

  // Place interleaved data + EC + remainder bits along standard zigzag scan
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        const idx = r * size + c;
        if (!isFunction[idx]) {
          baseModules[idx] = bits[bitIdx] ?? 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = new Uint8Array(baseModules);

  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(baseModules);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (!isFunction[idx] && maskMatches(mask, r, c)) {
          candidate[idx] = candidate[idx]! ^ 1;
        }
      }
    }
    writeFormatInfo(candidate, size, mask);
    const score = computePenaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  // Ensure format bits on winning candidate match bestMask explicitly
  writeFormatInfo(bestModules, size, bestMask);

  return {
    version: spec.version,
    size,
    modules: bestModules,
    quietZone: QUIET_ZONE_MODULES,
  };
}

/**
 * Converts a QR matrix into merged horizontal SVG path commands (`M x y h<len> v1 h-<len> z`)
 * framed inside the 4-module white quiet zone.
 */
export function qrMatrixToSvgPath(matrix: QrMatrixResult): QrSvgPathResult {
  const { size, modules, quietZone } = matrix;
  const viewBoxSize = size + quietZone * 2;
  const parts: string[] = [];

  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c;
        while (c < size && modules[r * size + c] === 1) {
          c += 1;
        }
        const run = c - start;
        parts.push(`M${start + quietZone} ${r + quietZone}h${run}v1h-${run}z`);
      } else {
        c += 1;
      }
    }
  }

  return {
    viewBoxSize,
    pathData: parts.join(""),
  };
}
