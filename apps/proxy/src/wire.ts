/**
 * A minimal protobuf wire-format reader that needs no schema. `check-vehicles` uses it to look at TfNSW's extension fields (number 1007
 * and the carriage descriptor inside it) without trusting field numbers written from memory: it reports whatever numbers the real feed
 * carries, and a human matches them against the proto file from the open data portal.
 */

export interface WireField {
  num: number;
  /** 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32. Groups (3, 4) are rejected. */
  wire: 0 | 1 | 2 | 5;
  /** Varints (as a number; values above 2^53 lose precision, which does not matter for a survey). */
  varint?: number;
  /** Length-delimited payload (a string, bytes or a nested message). */
  bytes?: Uint8Array;
  /** Fixed-width payload. */
  fixed?: Uint8Array;
}

export class WireError extends Error {}

export function parseFields(buf: Uint8Array): WireField[] {
  const out: WireField[] = [];
  let i = 0;
  const readVarint = (): number => {
    let result = 0;
    let scale = 1;
    for (let n = 0; n < 10; n += 1) {
      if (i >= buf.length) throw new WireError('truncated varint');
      const byte = buf[i];
      i += 1;
      result += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return result;
      scale *= 128;
    }
    throw new WireError('varint too long');
  };
  while (i < buf.length) {
    const tag = readVarint();
    const num = Math.floor(tag / 8);
    const wire = tag % 8;
    if (num < 1) throw new WireError('field number 0');
    if (wire === 0) out.push({ num, wire, varint: readVarint() });
    else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (i + size > buf.length) throw new WireError('truncated fixed field');
      out.push({ num, wire, fixed: buf.subarray(i, i + size) });
      i += size;
    } else if (wire === 2) {
      const len = readVarint();
      if (i + len > buf.length) throw new WireError('truncated length-delimited field');
      out.push({ num, wire, bytes: buf.subarray(i, i + len) });
      i += len;
    } else throw new WireError(`unsupported wire type ${wire}`);
  }
  return out;
}

/** Parses as a message only if every byte is consumed cleanly; undefined otherwise. */
export function tryParseFields(buf: Uint8Array): WireField[] | undefined {
  try {
    return parseFields(buf);
  } catch {
    return undefined;
  }
}

export function fixed32AsFloat(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true);
}

export function fixed64AsDouble(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true);
}

/** The payload as text when it is clean printable UTF-8 and non-empty, else undefined. */
export function asPrintable(bytes: Uint8Array): string | undefined {
  if (bytes.length === 0) return undefined;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  // eslint-disable-next-line no-control-regex
  return /^[^\u0000-\u001f\u007f]+$/.test(text) ? text : undefined;
}

/**
 * Every field of a protobuf message as JSON, keyed by field number, with no schema: repeated fields become arrays, nested messages
 * become objects, text stays text, and anything else is hex. Used by the raw=wire view so nothing TfNSW sends can be hidden by a
 * decoder that does not know about it. Guessing "nested message or text?" is the same heuristic `protoc --decode_raw` uses.
 */
export function wireToJson(buf: Uint8Array, depth = 0): Record<string, unknown> {
  const lists = new Map<string, unknown[]>();
  for (const field of parseFields(buf)) {
    let value: unknown;
    if (field.wire === 0) value = field.varint;
    else if (field.wire === 5 && field.fixed) {
      const view = new DataView(field.fixed.buffer, field.fixed.byteOffset, 4);
      value = { u32: view.getUint32(0, true), f32: Number(view.getFloat32(0, true).toPrecision(9)) };
    } else if (field.wire === 1 && field.fixed) {
      const view = new DataView(field.fixed.buffer, field.fixed.byteOffset, 8);
      value = { u64: view.getBigUint64(0, true).toString(), f64: view.getFloat64(0, true) };
    } else if (field.bytes) {
      const text = asPrintable(field.bytes);
      const nested = depth < 8 && field.bytes.length > 0 ? tryParseFields(field.bytes) : undefined;
      if (text !== undefined) value = text;
      else if (nested) value = wireToJson(field.bytes, depth + 1);
      else value = field.bytes.length === 0 ? '' : { hex: Array.from(field.bytes, (b) => b.toString(16).padStart(2, '0')).join('') };
    }
    const key = String(field.num);
    const list = lists.get(key);
    if (list) list.push(value);
    else lists.set(key, [value]);
  }
  // A field that appears once is a plain value, one that repeats is an array (same as the decoded view).
  return Object.fromEntries([...lists].map(([key, values]) => [key, values.length === 1 ? values[0] : values]));
}
