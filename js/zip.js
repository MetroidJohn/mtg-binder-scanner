// Zip files without compression: enough for a spreadsheet, and right for photos, which are compressed already.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
const utf8 = new TextEncoder(), numbers = (...list) => Uint8Array.from(list.flatMap(([v, size]) => Array.from({ length: size }, (_, i) => (v / 2 ** (8 * i)) & 255)));

// One file in the archive. The content is text, bytes, or a Blob with its checksum, so that photos need not all be in memory.
export function part(name, content, sum) {
  const data = typeof content === 'string' ? utf8.encode(content) : content;
  return { name: utf8.encode(name), data, size: data.size ?? data.length, sum: sum ?? crc(data) };
}

// `lead` is text to put before the archive. Zip tools skip it, so one file can be a web page and an archive.
export function zip(parts, type, lead = '') {
  const first = utf8.encode(lead), out = [first], list = [];
  let at = first.length, dir = 0;
  for (const { name, data, size, sum } of parts) {
    const same = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5a21, 2], [sum, 4], [size, 4], [size, 4], [name.length, 2], [0, 2]];
    out.push(numbers([0x04034b50, 4], ...same), name, data);
    list.push(numbers([0x02014b50, 4], [20, 2], ...same, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), name);
    at += 30 + name.length + size; dir += 46 + name.length;
  }
  if (at > 0xffffffff || parts.length > 0xffff) throw new Error('Too much for one file.');
  return new Blob([...out, ...list, numbers([0x06054b50, 4], [0, 2], [0, 2], [parts.length, 2], [parts.length, 2], [dir, 4], [at, 4], [0, 2])], { type });
}

// The files in an archive made here: name -> { size, sum, data }, where `data` is still to be read. Null if this is not one, or
// if its end is missing, as after a copy that was cut short.
export async function unzip(file) {
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer()), from = Math.max(0, file.size - 65557), tail = await view(from, file.size), found = new Map();
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) return null;
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true), list = await view(start, start + size);
  if (start + size !== from + e || list.byteLength !== size) return null;
  for (let n = 0, p = 0; n < count; n++) {
    if (p + 46 > size || list.getUint32(p, true) !== 0x02014b50 || list.getUint16(p + 10, true)) return null;
    const [sum, , length] = [16, 20, 24].map(o => list.getUint32(p + o, true)), [name, extra, note] = [28, 30, 32].map(o => list.getUint16(p + o, true)), at = list.getUint32(p + 42, true) + 30 + name;
    if (at + length > start) return null;
    found.set(new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, name)), { size: length, sum, data: file.slice(at, at + length) });
    p += 46 + name + extra + note;
  }
  return found;
}
