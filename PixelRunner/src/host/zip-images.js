import { detectImageFileType, validateImageCompleteness } from "./photoshop/deps.js";

export const MAX_ZIP_ARCHIVE_BYTES = 200 * 1024 * 1024;
export const MAX_ZIP_IMAGES = 50;
export const MAX_ZIP_SINGLE_IMAGE_BYTES = 80 * 1024 * 1024;
export const MAX_ZIP_TOTAL_EXTRACTED_BYTES = 250 * 1024 * 1024;

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

const SUPPORTED_IMAGE_EXTENSIONS = new Set(["png", "jpg", "webp"]);
const NON_IMAGE_EXTENSION_RE = /\.(?:txt|json|csv|xml|html?|md|log|ya?ml|ini|cfg|mp4|mov|webm|mkv|avi|flv|wmv|mp3|wav|flac|ogg|m4a|aac|pdf|psd|psb|ai|eps|svg|glb|gltf|obj|fbx|stl|blend|zip|rar|7z|tar|gz|bz2|xz|exe|dll|bat|sh|py|js|ts|css|ds_store)$/i;

const LENGTH_BASE = new Uint16Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
]);
const LENGTH_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
]);
const DIST_BASE = new Uint16Array([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
]);
const DIST_EXTRA = new Uint8Array([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
]);
const CODE_LENGTH_ORDER = new Uint8Array([
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipError(code, message) {
  const error = new Error(message);
  error.zipCode = code;
  return error;
}

function reverseBits(code, length) {
  let reversed = 0;
  for (let i = 0; i < length; i += 1) {
    reversed = (reversed << 1) | (code & 1);
    code >>>= 1;
  }
  return reversed;
}

function buildHuffmanTable(lengths, allowEmpty = false) {
  let maxLen = 0;
  const blCount = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i];
    if (len > 15) throw createZipError("corrupt", "Invalid Huffman code length");
    if (len > 0) {
      blCount[len] += 1;
      if (len > maxLen) maxLen = len;
    }
  }
  if (maxLen === 0) {
    if (allowEmpty) return null;
    throw createZipError("corrupt", "Empty Huffman table");
  }

  const nextCode = new Uint16Array(16);
  let code = 0;
  for (let bits = 1; bits <= maxLen; bits += 1) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }

  const size = 1 << maxLen;
  const table = new Uint16Array(size);
  for (let sym = 0; sym < lengths.length; sym += 1) {
    const len = lengths[sym];
    if (len === 0) continue;
    const canonical = nextCode[len];
    nextCode[len] += 1;
    const rev = reverseBits(canonical, len);
    const step = 1 << len;
    const packed = (sym << 5) | len;
    for (let fill = rev; fill < size; fill += step) {
      table[fill] = packed;
    }
  }
  return { table, maxLen, mask: size - 1 };
}

let fixedTablesCache = null;
function getFixedHuffmanTables() {
  if (fixedTablesCache) return fixedTablesCache;
  const litLengths = new Uint8Array(288);
  litLengths.fill(8, 0, 144);
  litLengths.fill(9, 144, 256);
  litLengths.fill(7, 256, 280);
  litLengths.fill(8, 280, 288);
  const distLengths = new Uint8Array(32);
  distLengths.fill(5);
  fixedTablesCache = {
    litLen: buildHuffmanTable(litLengths),
    dist: buildHuffmanTable(distLengths)
  };
  return fixedTablesCache;
}

/**
 * Pure-JS RFC 1951 raw DEFLATE decoder with hard uncompressed size cap.
 * Works identically in UXP, Desktop WebView, and Node without DecompressionStream.
 */
export function inflateRaw(input, maxOutputBytes = MAX_ZIP_SINGLE_IMAGE_BYTES) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  const limit = Math.max(1, Number(maxOutputBytes) || MAX_ZIP_SINGLE_IMAGE_BYTES);
  let bytePos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  let out = new Uint8Array(Math.min(limit, Math.max(4096, src.length * 2)));
  let outLen = 0;

  function ensureOutputCapacity(extra) {
    const required = outLen + extra;
    if (required > limit) {
      throw createZipError("size-limit", "ZIP entry exceeds maximum allowed uncompressed size");
    }
    if (required <= out.length) return;
    let nextSize = out.length;
    while (nextSize < required) {
      nextSize = Math.min(limit, nextSize * 2);
    }
    const grown = new Uint8Array(nextSize);
    grown.set(out.subarray(0, outLen));
    out = grown;
  }

  function readBits(count) {
    if (count === 0) return 0;
    while (bitCount < count) {
      if (bytePos >= src.length) throw createZipError("corrupt", "Unexpected end of DEFLATE stream");
      bitBuf |= src[bytePos++] << bitCount;
      bitCount += 8;
    }
    const value = bitBuf & ((1 << count) - 1);
    bitBuf >>>= count;
    bitCount -= count;
    return value;
  }

  function alignToByte() {
    const drop = bitCount & 7;
    bitBuf >>>= drop;
    bitCount -= drop;
    if (bitCount > 0) {
      bytePos -= bitCount >>> 3;
      bitBuf = 0;
      bitCount = 0;
    }
  }

  function decodeSymbol(huff) {
    while (bitCount < huff.maxLen && bytePos < src.length) {
      bitBuf |= src[bytePos++] << bitCount;
      bitCount += 8;
    }
    const entry = huff.table[bitBuf & huff.mask];
    const len = entry & 31;
    if (len === 0 || len > bitCount) {
      throw createZipError("corrupt", "Invalid Huffman symbol in DEFLATE stream");
    }
    bitBuf >>>= len;
    bitCount -= len;
    return entry >>> 5;
  }

  let isFinal = 0;
  while (!isFinal) {
    isFinal = readBits(1);
    const blockType = readBits(2);

    if (blockType === 0) {
      alignToByte();
      if (bytePos + 4 > src.length) throw createZipError("corrupt", "Truncated stored DEFLATE block");
      const len = src[bytePos] | (src[bytePos + 1] << 8);
      const nlen = src[bytePos + 2] | (src[bytePos + 3] << 8);
      if ((len ^ 0xffff) !== nlen) throw createZipError("corrupt", "Invalid stored DEFLATE block length");
      bytePos += 4;
      if (bytePos + len > src.length) throw createZipError("corrupt", "Truncated stored DEFLATE payload");
      ensureOutputCapacity(len);
      out.set(src.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bytePos += len;
      continue;
    }

    if (blockType !== 1 && blockType !== 2) {
      throw createZipError("corrupt", "Invalid DEFLATE block type");
    }

    let litLenTable;
    let distTable;
    if (blockType === 1) {
      const fixed = getFixedHuffmanTables();
      litLenTable = fixed.litLen;
      distTable = fixed.dist;
    } else {
      const hlit = readBits(5) + 257;
      const hdist = readBits(5) + 1;
      const hclen = readBits(4) + 4;
      if (hlit > 286 || hdist > 32) {
        throw createZipError("corrupt", "Invalid dynamic Huffman header");
      }
      const clLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i += 1) {
        clLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
      }
      const clTable = buildHuffmanTable(clLengths);
      const totalLengths = hlit + hdist;
      const allLengths = new Uint8Array(totalLengths);
      let idx = 0;
      while (idx < totalLengths) {
        const sym = decodeSymbol(clTable);
        if (sym < 16) {
          allLengths[idx++] = sym;
        } else if (sym === 16) {
          if (idx === 0) throw createZipError("corrupt", "Invalid repeat code at start of Huffman table");
          const repeat = readBits(2) + 3;
          if (idx + repeat > totalLengths) throw createZipError("corrupt", "Huffman code lengths overflow");
          const prev = allLengths[idx - 1];
          allLengths.fill(prev, idx, idx + repeat);
          idx += repeat;
        } else if (sym === 17) {
          const repeat = readBits(3) + 3;
          if (idx + repeat > totalLengths) throw createZipError("corrupt", "Huffman zero run overflow");
          idx += repeat;
        } else if (sym === 18) {
          const repeat = readBits(7) + 11;
          if (idx + repeat > totalLengths) throw createZipError("corrupt", "Huffman long zero run overflow");
          idx += repeat;
        } else {
          throw createZipError("corrupt", "Unexpected code-length symbol");
        }
      }
      litLenTable = buildHuffmanTable(allLengths.subarray(0, hlit));
      distTable = buildHuffmanTable(allLengths.subarray(hlit, totalLengths), true);
    }

    while (true) {
      const sym = decodeSymbol(litLenTable);
      if (sym < 256) {
        ensureOutputCapacity(1);
        out[outLen++] = sym;
      } else if (sym === 256) {
        break;
      } else {
        const lenIdx = sym - 257;
        if (lenIdx >= LENGTH_BASE.length) {
          throw createZipError("corrupt", "Invalid DEFLATE length symbol");
        }
        const copyLen = LENGTH_BASE[lenIdx] + readBits(LENGTH_EXTRA[lenIdx]);
        if (!distTable) throw createZipError("corrupt", "Missing DEFLATE distance table");
        const distSym = decodeSymbol(distTable);
        if (distSym >= DIST_BASE.length) {
          throw createZipError("corrupt", "Invalid DEFLATE distance symbol");
        }
        const distance = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym]);
        if (distance > outLen) {
          throw createZipError("corrupt", "Invalid DEFLATE back-reference distance");
        }
        ensureOutputCapacity(copyLen);
        let srcPos = outLen - distance;
        if (distance >= copyLen) {
          out.copyWithin(outLen, srcPos, srcPos + copyLen);
          outLen += copyLen;
        } else {
          for (let i = 0; i < copyLen; i += 1) {
            out[outLen++] = out[srcPos++];
          }
        }
      }
    }
  }

  return out.subarray(0, outLen);
}

function readUint64LE(view, offset) {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  const value = hi * 4294967296 + lo;
  if (!Number.isSafeInteger(value)) {
    throw createZipError("size-limit", "ZIP64 offset exceeds safe integer bounds");
  }
  return value;
}

function decodeZipEntryName(bytes, utf8Flag) {
  if (typeof TextDecoder === "function") {
    try {
      return new TextDecoder("utf-8", { fatal: Boolean(utf8Flag) }).decode(bytes);
    } catch (_) {}
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += 1) {
    text += String.fromCharCode(bytes[i]);
  }
  return text;
}

function normalizeEntryPath(rawName) {
  return String(rawName || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function isIgnorableZipEntry(normalizedPath) {
  if (!normalizedPath || normalizedPath.endsWith("/")) return true;
  const segments = normalizedPath.split("/").filter(Boolean);
  if (segments.length === 0) return true;
  if (segments.some((seg) => seg === "__MACOSX" || seg === "." || seg === "..")) return true;
  const baseName = segments[segments.length - 1];
  if (!baseName || baseName.startsWith(".") || baseName.startsWith("._")) return true;
  return false;
}

function isNonImageEntryName(baseName) {
  return NON_IMAGE_EXTENSION_RE.test(String(baseName || "").trim());
}

function compareNaturalPath(left, right) {
  const aParts = String(left || "").split(/(\d+)/);
  const bParts = String(right || "").split(/(\d+)/);
  const len = Math.min(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    const aPart = aParts[i];
    const bPart = bParts[i];
    if (aPart === bPart) continue;
    const aNum = /^\d+$/.test(aPart);
    const bNum = /^\d+$/.test(bPart);
    if (aNum && bNum) {
      const diff = Number(aPart) - Number(bPart);
      if (diff !== 0) return diff;
      if (aPart.length !== bPart.length) return aPart.length - bPart.length;
      continue;
    }
    const aLower = aPart.toLowerCase();
    const bLower = bPart.toLowerCase();
    if (aLower !== bLower) return aLower < bLower ? -1 : 1;
    return aPart < bPart ? -1 : 1;
  }
  return aParts.length - bParts.length;
}

function parseZip64Extra(view, extraOffset, extraLength, sizes) {
  let pos = extraOffset;
  const end = extraOffset + extraLength;
  while (pos + 4 <= end) {
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    pos += 4;
    if (pos + dataSize > end) break;
    if (headerId === 0x0001) {
      let fieldPos = pos;
      const fieldEnd = pos + dataSize;
      if (sizes.uncompressedSize === 0xffffffff && fieldPos + 8 <= fieldEnd) {
        sizes.uncompressedSize = readUint64LE(view, fieldPos);
        fieldPos += 8;
      }
      if (sizes.compressedSize === 0xffffffff && fieldPos + 8 <= fieldEnd) {
        sizes.compressedSize = readUint64LE(view, fieldPos);
        fieldPos += 8;
      }
      if (sizes.localHeaderOffset === 0xffffffff && fieldPos + 8 <= fieldEnd) {
        sizes.localHeaderOffset = readUint64LE(view, fieldPos);
      }
      return;
    }
    pos += dataSize;
  }
}

function findCentralDirectory(bytes, view) {
  if (bytes.length < 22) throw createZipError("corrupt", "ZIP archive is too small");
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let offset = bytes.length - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === bytes.length) {
        eocdOffset = offset;
        break;
      }
    }
  }
  if (eocdOffset < 0) throw createZipError("corrupt", "ZIP End of Central Directory not found");

  let entryCount = view.getUint16(eocdOffset + 10, true);
  let cdSize = view.getUint32(eocdOffset + 12, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locatorOffset = eocdOffset - 20;
    if (locatorOffset >= 0 && view.getUint32(locatorOffset, true) === ZIP64_EOCD_LOCATOR_SIGNATURE) {
      const zip64Offset = readUint64LE(view, locatorOffset + 8);
      if (zip64Offset + 56 <= bytes.length && view.getUint32(zip64Offset, true) === ZIP64_EOCD_SIGNATURE) {
        entryCount = readUint64LE(view, zip64Offset + 32);
        cdSize = readUint64LE(view, zip64Offset + 40);
        cdOffset = readUint64LE(view, zip64Offset + 48);
      }
    }
  }

  if (cdOffset + cdSize > bytes.length) {
    throw createZipError("corrupt", "ZIP Central Directory out of bounds");
  }
  return { entryCount, cdOffset, cdSize };
}

export function isZipBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : null;
  if (!bytes || bytes.length < 4) return false;
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (
    (bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[2] === 0x05 && bytes[3] === 0x06)
  );
}

/**
 * Extract PNG/JPG/WebP images from a ZIP archive buffer in natural filename order.
 * Enforces strict size, entry-count, CRC-32, and image integrity guards.
 */
export function extractImagesFromZipBuffer(rawBuffer, options = {}) {
  const bytes = rawBuffer instanceof Uint8Array
    ? rawBuffer
    : rawBuffer instanceof ArrayBuffer
      ? new Uint8Array(rawBuffer)
      : ArrayBuffer.isView(rawBuffer)
        ? new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength)
        : null;
  if (!bytes || bytes.byteLength === 0) {
    throw createZipError("corrupt", "ZIP archive buffer is empty");
  }
  const maxArchiveBytes = Math.max(1024, Number(options.maxArchiveBytes) || MAX_ZIP_ARCHIVE_BYTES);
  const maxImages = Math.max(1, Number(options.maxImages) || MAX_ZIP_IMAGES);
  const maxSingleImageBytes = Math.max(1024, Number(options.maxSingleImageBytes) || MAX_ZIP_SINGLE_IMAGE_BYTES);
  const maxTotalBytes = Math.max(1024, Number(options.maxTotalBytes) || MAX_ZIP_TOTAL_EXTRACTED_BYTES);

  if (bytes.byteLength > maxArchiveBytes) {
    throw createZipError("size-limit", "ZIP archive exceeds maximum allowed size");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { entryCount, cdOffset, cdSize } = findCentralDirectory(bytes, view);
  const cdEnd = cdOffset + cdSize;
  const candidates = [];
  let pos = cdOffset;
  let parsedEntries = 0;

  while (pos + 46 <= cdEnd && parsedEntries < entryCount) {
    if (view.getUint32(pos, true) !== CD_SIGNATURE) {
      throw createZipError("corrupt", "Invalid ZIP Central Directory header");
    }
    const flags = view.getUint16(pos + 8, true);
    const compressionMethod = view.getUint16(pos + 10, true);
    const crc32 = view.getUint32(pos + 16, true);
    const sizes = {
      compressedSize: view.getUint32(pos + 20, true),
      uncompressedSize: view.getUint32(pos + 24, true),
      localHeaderOffset: view.getUint32(pos + 42, true)
    };
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const nameStart = pos + 46;
    const extraStart = nameStart + nameLen;
    const nextPos = extraStart + extraLen + commentLen;
    if (nextPos > cdEnd) throw createZipError("corrupt", "Truncated ZIP Central Directory entry");

    if (
      sizes.compressedSize === 0xffffffff ||
      sizes.uncompressedSize === 0xffffffff ||
      sizes.localHeaderOffset === 0xffffffff
    ) {
      parseZip64Extra(view, extraStart, extraLen, sizes);
    }

    const rawName = decodeZipEntryName(bytes.subarray(nameStart, extraStart), Boolean(flags & 0x0800));
    const normalizedPath = normalizeEntryPath(rawName);
    if (!isIgnorableZipEntry(normalizedPath)) {
      const baseName = normalizedPath.split("/").pop() || "";
      if (!isNonImageEntryName(baseName)) {
        candidates.push({
          path: normalizedPath,
          filename: baseName,
          flags,
          compressionMethod,
          crc32,
          compressedSize: sizes.compressedSize,
          uncompressedSize: sizes.uncompressedSize,
          localHeaderOffset: sizes.localHeaderOffset
        });
      }
    }

    pos = nextPos;
    parsedEntries += 1;
  }

  candidates.sort((left, right) => compareNaturalPath(left.path, right.path));

  const images = [];
  let totalExtractedBytes = 0;
  let encryptedCount = 0;
  let unsupportedMethodCount = 0;
  let skippedInvalidCount = 0;
  let truncatedCount = 0;

  for (const entry of candidates) {
    if (images.length >= maxImages) {
      truncatedCount += 1;
      continue;
    }
    if (entry.flags & 0x01) {
      encryptedCount += 1;
      continue;
    }
    if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
      unsupportedMethodCount += 1;
      continue;
    }
    if (entry.uncompressedSize === 0 && entry.compressedSize === 0) {
      skippedInvalidCount += 1;
      continue;
    }
    const remainingBudget = maxTotalBytes - totalExtractedBytes;
    const entryBudget = Math.min(maxSingleImageBytes, remainingBudget);
    if (entryBudget <= 0 || entry.uncompressedSize > entryBudget) {
      throw createZipError("size-limit", "Extracted ZIP images exceed maximum allowed size");
    }

    const lfhOffset = entry.localHeaderOffset;
    if (lfhOffset + 30 > bytes.length || view.getUint32(lfhOffset, true) !== LFH_SIGNATURE) {
      throw createZipError("corrupt", "Invalid ZIP Local File Header");
    }
    const lfhNameLen = view.getUint16(lfhOffset + 26, true);
    const lfhExtraLen = view.getUint16(lfhOffset + 28, true);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart > dataEnd || dataEnd > bytes.length) {
      throw createZipError("corrupt", "ZIP entry data out of bounds");
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    let extractedBytes;
    if (entry.compressionMethod === 0) {
      if (compressed.byteLength > entryBudget) {
        throw createZipError("size-limit", "Stored ZIP entry exceeds maximum allowed size");
      }
      extractedBytes = compressed.slice();
    } else {
      extractedBytes = inflateRaw(compressed, entryBudget);
    }

    if (entry.uncompressedSize > 0 && extractedBytes.byteLength !== entry.uncompressedSize) {
      throw createZipError("corrupt", "ZIP entry uncompressed size mismatch");
    }
    if (computeCrc32(extractedBytes) !== entry.crc32) {
      throw createZipError("corrupt", "ZIP entry CRC-32 checksum mismatch");
    }

    const arrayBuffer = extractedBytes.byteOffset === 0 && extractedBytes.byteLength === extractedBytes.buffer.byteLength
      ? extractedBytes.buffer
      : extractedBytes.buffer.slice(extractedBytes.byteOffset, extractedBytes.byteOffset + extractedBytes.byteLength);

    const fileType = detectImageFileType(arrayBuffer);
    if (!fileType || !SUPPORTED_IMAGE_EXTENSIONS.has(fileType.extension)) {
      skippedInvalidCount += 1;
      continue;
    }
    const integrity = validateImageCompleteness(arrayBuffer, fileType);
    if (!integrity.valid) {
      skippedInvalidCount += 1;
      continue;
    }

    totalExtractedBytes += arrayBuffer.byteLength;
    images.push({
      filename: entry.filename,
      path: entry.path,
      buffer: arrayBuffer,
      extension: fileType.extension,
      mimeType: fileType.mimeType,
      byteLength: arrayBuffer.byteLength
    });
  }

  return {
    images,
    encryptedCount,
    unsupportedMethodCount,
    skippedInvalidCount,
    truncatedCount,
    totalExtractedBytes
  };
}
