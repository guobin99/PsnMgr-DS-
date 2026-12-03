/**
 * GBK 编解码。
 *
 * 卡内人员姓名固定 8 字节、按 CS（Delphi AnsiString）的 GBK 字节写入，
 * 浏览器 TextDecoder 支持 gbk 解码但不支持编码，这里用一次全表反向映射解决：
 * 枚举全部合法双字节组合 -> 一次性解码 -> 建立「汉字 -> 两字节」表，首次使用时构建。
 */

let gbkTable: Map<string, [number, number]> | null = null;

function buildGbkTable(): Map<string, [number, number]> {
  const table = new Map<string, [number, number]>();
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder('gbk');
  } catch {
    // 极少数环境不支持 gbk，退化为仅支持 ASCII
    return table;
  }

  const pairs: Array<[number, number]> = [];
  const bytes: number[] = [];
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue;
      pairs.push([lead, trail]);
      bytes.push(lead, trail);
    }
  }

  const text = decoder.decode(new Uint8Array(bytes));
  if (text.length === pairs.length) {
    for (let i = 0; i < pairs.length; i += 1) {
      const ch = text[i];
      if (ch !== '\uFFFD' && ch !== '\u0000' && !table.has(ch)) table.set(ch, pairs[i]);
    }
    return table;
  }

  // 长度不一致说明存在非法组合，逐对解码保证不错位
  for (const pair of pairs) {
    const ch = decoder.decode(new Uint8Array(pair));
    if (ch.length === 1 && ch !== '\uFFFD' && ch !== '\u0000' && !table.has(ch)) table.set(ch, pair);
  }
  return table;
}

/** 把字符串编码为 GBK 字节；不可编码字符直接抛错，避免写出乱码姓名 */
export function encodeGbk(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x80) {
      out.push(code);
      continue;
    }
    if (!gbkTable) gbkTable = buildGbkTable();
    const pair = gbkTable.get(ch);
    if (!pair) throw new Error(`字符「${ch}」无法用 GBK 编码`);
    out.push(pair[0], pair[1]);
  }
  return out;
}

/** 解码 GBK 字节，自动截断到第一个 0xFF / 0x00（卡内未使用位以 0xFF 填充） */
export function decodeGbk(bytes: ArrayLike<number>): string {
  const usable: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const value = bytes[i];
    if (value === 0xff || value === 0x00) break;
    usable.push(value);
  }
  if (usable.length === 0) return '';
  try {
    return new TextDecoder('gbk').decode(new Uint8Array(usable)).trim();
  } catch {
    return String.fromCharCode(...usable).trim();
  }
}

/** 姓名可用字节数：4 个汉字 */
export const NAME_MAX_BYTES = 8;
