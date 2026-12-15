export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const SYMBOL_BYTES = 1024;
const MAX_NAME_BYTES = 255;
const MAGIC = 0x50545101; // PTQ, protocol version 1
const HEADER_BYTES = 44;
const PACKET_BYTES = SYMBOL_BYTES + 4; // RaptorQ payload ID and symbol
const FRAME_BYTES = HEADER_BYTES + PACKET_BYTES;
const CRC_OFFSET = HEADER_BYTES - 4;
const MAX_TRANSFER_BYTES = 2 + MAX_NAME_BYTES + MAX_FILE_BYTES;

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let i = 0; i < 8; i++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

function checksum(frame) {
  let crc = 0xffffffff;
  for (let i = 0; i < frame.length; i++) {
    if (i === CRC_OFFSET) i += 4;
    crc = (crc >>> 8) ^ crcTable[(crc ^ frame[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function packetCount(size) {
  return Math.ceil(size / SYMBOL_BYTES);
}

function repairCount(size) {
  return Math.max(2, Math.ceil(packetCount(size) / 2));
}

function safeName(name) {
  return name.replace(/[/\\<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim().replace(/\.+$/, '') || 'pastty-file';
}

function equal(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

async function digest(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function createTransfer(file, Encoder) {
  if (file.size > MAX_FILE_BYTES) throw new Error('size');

  const nameBytes = new Uint8Array(MAX_NAME_BYTES);
  const { written } = new TextEncoder().encodeInto(safeName(file.name), nameBytes);
  const payload = new Uint8Array(2 + written + file.size);
  new DataView(payload.buffer).setUint16(0, written);
  payload.set(nameBytes.subarray(0, written), 2);
  payload.set(new Uint8Array(await file.arrayBuffer()), 2 + written);

  const header = new Uint8Array(HEADER_BYTES);
  const view = new DataView(header.buffer);
  view.setUint32(0, MAGIC);
  view.setUint32(4, payload.length);
  header.set(await digest(payload), 8);

  const encoder = Encoder.with_defaults(payload, SYMBOL_BYTES);
  let packets;
  try {
    packets = encoder.encode(repairCount(payload.length));
  } finally {
    encoder.free();
  }
  return { header, packets, sources: packetCount(payload.length) };
}

export function makeFrame(header, packet) {
  const frame = new Uint8Array(FRAME_BYTES);
  frame.set(header);
  frame.set(packet, HEADER_BYTES);
  new DataView(frame.buffer).setUint32(CRC_OFFSET, checksum(frame));
  return frame;
}

export function readFrame(bytes) {
  if (bytes.length !== FRAME_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== MAGIC) return null;

  const size = view.getUint32(4);
  if (size < 3 || size > MAX_TRANSFER_BYTES) return null;

  // With this size/symbol limit RaptorQ uses one source block. Repair IDs
  // may begin after padding to the extended source block size (K').
  const id = view.getUint32(HEADER_BYTES);
  if (id > packetCount(size) + 128 + repairCount(size)) return null;
  if (view.getUint32(CRC_OFFSET) !== checksum(bytes)) return null;

  return {
    size,
    hash: bytes.slice(8, CRC_OFFSET),
    id,
    packet: bytes.subarray(HEADER_BYTES),
  };
}

export class Receiver {
  constructor(Decoder) {
    this.Decoder = Decoder;
    this.seen = new Set();
  }

  async accept(frame) {
    if (this.done) return;
    if (!this.decoder) {
      this.size = frame.size;
      this.hash = frame.hash;
      this.decoder = this.Decoder.with_defaults(BigInt(frame.size), SYMBOL_BYTES);
    }
    if (this.size !== frame.size || !equal(this.hash, frame.hash) || this.seen.has(frame.id)) return;
    this.seen.add(frame.id);

    const payload = this.decoder.decode(frame.packet);
    if (!payload) return { progress: Math.min(99, Math.floor(100 * this.seen.size / packetCount(this.size))) };

    this.done = true;
    this.decoder.free();
    if (!equal(await digest(payload), this.hash)) throw new Error('integrity');
    const nameLength = new DataView(payload.buffer, payload.byteOffset).getUint16(0);
    if (!nameLength || nameLength > MAX_NAME_BYTES || 2 + nameLength > payload.length
      || payload.length - 2 - nameLength > MAX_FILE_BYTES) throw new Error('integrity');

    const name = safeName(new TextDecoder().decode(payload.subarray(2, 2 + nameLength)));
    return { file: new Blob([payload.subarray(2 + nameLength)], { type: 'application/octet-stream' }), name };
  }
}
