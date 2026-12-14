export interface StoreZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
  readonly modifiedAt?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeZipEntryName(rawName: string): string {
  const withoutDrive = rawName.replace(/^[a-zA-Z]:/, "").replace(/\\/g, "/");
  const segments = withoutDrive
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
  const clean = segments.join("/");
  return clean.length > 0 ? clean : "file";
}

function deduplicateEntryName(name: string, seen: Map<string, number>): string {
  const key = name.toLowerCase();
  const count = seen.get(key) ?? 0;
  seen.set(key, count + 1);
  if (count === 0) return name;

  const lastSlash = name.lastIndexOf("/");
  const dir = lastSlash >= 0 ? name.slice(0, lastSlash + 1) : "";
  const base = lastSlash >= 0 ? name.slice(lastSlash + 1) : name;
  const lastDot = base.lastIndexOf(".");

  if (lastDot > 0) {
    const stem = base.slice(0, lastDot);
    const ext = base.slice(lastDot);
    let candidate = `${dir}${stem} (${count + 1})${ext}`;
    while (seen.has(candidate.toLowerCase())) {
      const next = (seen.get(key) ?? count + 1) + 1;
      seen.set(key, next);
      candidate = `${dir}${stem} (${next})${ext}`;
    }
    seen.set(candidate.toLowerCase(), 1);
    return candidate;
  }

  let candidate = `${dir}${base} (${count + 1})`;
  while (seen.has(candidate.toLowerCase())) {
    const next = (seen.get(key) ?? count + 1) + 1;
    seen.set(key, next);
    candidate = `${dir}${base} (${next})`;
  }
  seen.set(candidate.toLowerCase(), 1);
  return candidate;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Builds an uncompressed (STORE method 0) ZIP archive strictly in browser RAM.
 * Uses UTF-8 filenames (GPBF bit 11) and IEEE 802.3 CRC-32 checksums.
 */
export function buildStoreZip(
  entries: readonly StoreZipEntry[],
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const seenNames = new Map<string, number>();

  interface PreparedEntry {
    readonly nameBytes: Uint8Array;
    readonly data: Uint8Array;
    readonly crc: number;
    readonly dosTime: number;
    readonly dosDate: number;
    readonly localHeaderOffset: number;
  }

  const prepared: PreparedEntry[] = [];
  let localSectionBytes = 0;
  let centralDirBytes = 0;

  for (const entry of entries) {
    const cleanName = sanitizeZipEntryName(entry.name);
    const uniqueName = deduplicateEntryName(cleanName, seenNames);
    const nameBytes = encoder.encode(uniqueName);
    const crc = computeCrc32(entry.data);
    const { dosTime, dosDate } = toDosTimeDate(entry.modifiedAt ?? new Date());

    prepared.push({
      nameBytes,
      data: entry.data,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: localSectionBytes,
    });

    localSectionBytes += 30 + nameBytes.length + entry.data.length;
    centralDirBytes += 46 + nameBytes.length;
  }

  const totalBytes = localSectionBytes + centralDirBytes + 22;
  const buffer = new ArrayBuffer(totalBytes);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let offset = 0;

  // Write Local File Headers and raw STORE payloads
  for (const item of prepared) {
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, 0, true); // Compression method (0 = STORE)
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.data.length, true); // Compressed size
    view.setUint32(offset + 22, item.data.length, true); // Uncompressed size
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    out.set(item.nameBytes, offset + 30);
    offset += 30 + item.nameBytes.length;
    out.set(item.data, offset);
    offset += item.data.length;
  }

  const centralDirOffset = offset;

  // Write Central Directory File Headers
  for (const item of prepared) {
    view.setUint32(offset, 0x02014b50, true); // Central directory header signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed to extract
    view.setUint16(offset + 8, 0x0800, true); // GPBF (UTF-8)
    view.setUint16(offset + 10, 0, true); // Compression method (STORE)
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.data.length, true);
    view.setUint32(offset + 24, item.data.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra field length
    view.setUint16(offset + 32, 0, true); // File comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0, true); // External file attributes
    view.setUint32(offset + 42, item.localHeaderOffset, true);
    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // Write End of Central Directory Record (EOCD)
  view.setUint32(offset, 0x06054b50, true); // EOCD signature
  view.setUint16(offset + 4, 0, true); // Disk number
  view.setUint16(offset + 6, 0, true); // Disk with central directory
  view.setUint16(offset + 8, prepared.length, true); // Entries on disk
  view.setUint16(offset + 10, prepared.length, true); // Total entries
  view.setUint32(offset + 12, centralDirBytes, true); // Central directory size
  view.setUint32(offset + 16, centralDirOffset, true); // Central directory offset
  view.setUint16(offset + 20, 0, true); // Comment length

  return out;
}
