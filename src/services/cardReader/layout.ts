/**
 * 一卡通卡内数据结构（与 CS `uReadWriteCard.pas` 完全一致）。
 *
 * ┌──────────────┬───────────────────────────────────────────────────────────┐
 * │ 12 扇区 0 块 │ 0 帐户类别 │ 1~2 密码 │ 3~4 校验反 │ 5~8 卡号 │ 9~12 公司代码 │ 13~15 保留 │
 * │ 12 扇区 1 块 │ 12、13 字节为订餐标记（5bit 日期 + 3bit 餐次），15 字节为校验反 │
 * │ 12 扇区 2 块 │ 主账户金额（金额块）                                      │
 * │ 13 扇区 *    │ 主账户的备份（0 块含姓名、1 块订餐备份、2 块金额备份）    │
 * │ 11 扇区 0 块 │ 小账户金额（金额块）                                      │
 * │ 14 扇区 0 块 │ 小账户金额备份                                            │
 * └──────────────┴───────────────────────────────────────────────────────────┘
 *
 * 金额块：读头按 MIFARE 值块格式写入整块（值 4 字节小端 + 取反 + 重复 + 地址），
 * 但不同批次固件存在「4 字节高位在前」的写法，解码时按优先级自动识别并回报格式。
 */

import { decodeGbk, encodeGbk, NAME_MAX_BYTES } from './gbk';
import { toHex } from './protocol';
import type { CardAmountValue, DcOrderMark, IcCardInfo } from './types';

/** CS 允许的最大金额：83886.07 元（8388607 分） */
export const MAX_CENTS = 8388607;

export const BLOCK_SIZE = 16;

function readU32LE(b: Uint8Array, offset = 0): number {
  return (b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16) | (b[offset + 3] << 24)) >>> 0;
}

function readU32BE(b: Uint8Array, offset = 0): number {
  return ((b[offset] << 24) | (b[offset + 1] << 16) | (b[offset + 2] << 8) | b[offset + 3]) >>> 0;
}

function readU16BE(b: Uint8Array, offset: number): number {
  return (b[offset] << 8) | b[offset + 1];
}

function writeU32BE(b: Uint8Array, offset: number, value: number): void {
  b[offset] = (value >>> 24) & 0xff;
  b[offset + 1] = (value >>> 16) & 0xff;
  b[offset + 2] = (value >>> 8) & 0xff;
  b[offset + 3] = value & 0xff;
}

/** 12/0 与 13/0 块的校验反：65535 - (第 0、1、2、5~15 字节之和) */
export function cardInfoChecksum(block: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    if (i === 3 || i === 4) continue;
    sum += block[i];
  }
  return (0xffff - sum) & 0xffff;
}

/** 解析 12 扇区 0 块（卡信息块） */
export function decodeCardInfoBlock(block: Uint8Array): {
  cardTypeNo: number;
  password: string;
  compCode: number;
  cardNo: string;
  checksumOk: boolean;
} {
  const cardTypeNo = block[0];
  const passwordValue = readU16BE(block, 1);
  const cardNoValue = readU32BE(block, 5);
  const compCode = readU32BE(block, 9);
  const stored = readU16BE(block, 3);
  return {
    cardTypeNo,
    password: String(passwordValue).padStart(4, '0'),
    compCode,
    cardNo: cardNoValue === 0 ? '' : String(cardNoValue),
    checksumOk: cardInfoChecksum(block) === stored,
  };
}

/**
 * 写入 12 扇区 0 块。字段 undefined 表示保持卡内原值，最后统一重算校验反。
 * 与 CS fnWCard 的差别：CS 用传入值构造整块（未指定字段为 0），
 * 这里改为在原块上增量修改，避免把未涉及的字节（13~15 保留位）清零。
 */
export function encodeCardInfoBlock(
  base: Uint8Array,
  fields: { cardTypeNo?: number; password?: string; compCode?: number; cardNo?: string },
): Uint8Array {
  const block = new Uint8Array(base);
  if (fields.cardTypeNo !== undefined) block[0] = fields.cardTypeNo & 0xff;
  if (fields.password !== undefined) {
    const value = Number(fields.password);
    block[1] = (value >> 8) & 0xff;
    block[2] = value & 0xff;
  }
  if (fields.cardNo !== undefined) writeU32BE(block, 5, Number(fields.cardNo));
  if (fields.compCode !== undefined) writeU32BE(block, 9, fields.compCode);
  const sum = cardInfoChecksum(block);
  block[3] = (sum >> 8) & 0xff;
  block[4] = sum & 0xff;
  return block;
}

/** 金额（元）转分，四舍五入到分 */
export function yuanToCents(yuan: number): number {
  return Math.round(yuan * 100);
}

/** 金额块的一种可能解释，诊断面板会全部列出来供现场比对 */
export interface AmountProbe {
  format: 'mf1' | 'be' | 'le';
  cents: number;
  amount: number;
  /** 是否有取反校验支持（true 说明该解释被卡内数据自身印证） */
  confident: boolean;
  note: string;
}

/**
 * 把同一个金额块按所有已知写法各算一遍。
 * 现场遇到「读出来的余额和 CS 终端不一致」时，用它对比三种解释，一眼能看出是哪套格式。
 */
export function probeAmountFormats(block: Uint8Array): AmountProbe[] {
  const le = readU32LE(block, 0);
  const be = readU32BE(block, 0);
  const mf1Complement =
    block[4] === (~block[0] & 0xff) &&
    block[5] === (~block[1] & 0xff) &&
    block[6] === (~block[2] & 0xff) &&
    block[7] === (~block[3] & 0xff);
  const mf1Repeat = block[8] === block[0] && block[9] === block[1] && block[10] === block[2] && block[11] === block[3];
  const beComplement =
    block[4] === (~block[3] & 0xff) &&
    block[5] === (~block[2] & 0xff) &&
    block[6] === (~block[1] & 0xff) &&
    block[7] === (~block[0] & 0xff);

  const probes: AmountProbe[] = [
    {
      format: 'mf1',
      cents: le,
      amount: le / 100,
      confident: mf1Complement,
      note: mf1Complement ? 'MIFARE 值块（取反校验通过）' : mf1Repeat ? 'MIFARE 值块（值重复，无取反）' : 'MIFARE 值块（无佐证）',
    },
    {
      format: 'be',
      cents: be,
      amount: be / 100,
      confident: beComplement,
      note: beComplement ? '4 字节高位在前（取反校验通过）' : '4 字节高位在前（无佐证）',
    },
    {
      format: 'le',
      cents: le,
      amount: le / 100,
      confident: false,
      note: '4 字节低位在前（无佐证）',
    },
  ];
  return probes;
}

/**
 * 解析金额块（16 字节）。
 *
 * 优先级：MIFARE 值块（有取反校验）→ 高位在前（有取反校验）→ 高位在前 → 低位在前。
 * 只采用「有佐证」的解释，避免把普通数据块的前 4 字节误当成金额（9996.00 这类离谱值多由此产生）。
 */
export function decodeAmountBlock(block: Uint8Array): CardAmountValue {
  const raw = toHex(block);
  // 空白卡（未写过金额）整块为 0xFF，按 0 处理，避免界面上出现 42949672.95
  if (block.every((value) => value === 0xff)) {
    return { amount: 0, cents: 0, format: 'le', raw };
  }

  const probes = probeAmountFormats(block);
  const inRange = (probe: AmountProbe) => probe.cents <= MAX_CENTS;
  const pick =
    probes.find((probe) => probe.confident && inRange(probe)) ??
    probes.find((probe) => probe.cents > 0 && inRange(probe) && probe.format !== 'le') ??
    probes.find(inRange);

  // 三种解释都超出 CS 允许的金额上限，说明这不是一个金额块，按 0 处理并保留原始值供诊断
  if (!pick) return { amount: 0, cents: 0, format: 'le', raw };
  return { amount: pick.amount, cents: pick.cents, format: pick.format, raw };
}

/** 写金额命令的 4 字节金额，高位在前（接口文档 7. 写金额） */
export function encodeValueCents(cents: number): number[] {
  const value = Math.max(0, Math.round(cents));
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

/**
 * 构造标准 MIFARE Classic 值块（16 字节），供「写金额命令不生效」时用写块命令兜底。
 *
 *   value(4, 小端) + ~value(4) + value(4) + addr + ~addr + addr + ~addr
 *
 * addr = 扇区号 × 4 + 块号（MIFARE 1K 的绝对块地址）。与现场抓帧完全一致：
 * 12/2 → `B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD`（9996.00 元，addr=0x32=50）
 */
export function encodeValueBlock(cents: number, addr: number): Uint8Array {
  const value = Math.max(0, Math.round(cents)) >>> 0;
  const out = new Uint8Array(16);
  out[0] = value & 0xff;
  out[1] = (value >>> 8) & 0xff;
  out[2] = (value >>> 16) & 0xff;
  out[3] = (value >>> 24) & 0xff;
  for (let i = 0; i < 4; i += 1) out[4 + i] = ~out[i] & 0xff;
  for (let i = 0; i < 4; i += 1) out[8 + i] = out[i];
  const blockAddr = addr & 0xff;
  const invAddr = ~blockAddr & 0xff;
  out[12] = blockAddr;
  out[13] = invAddr;
  out[14] = blockAddr;
  out[15] = invAddr;
  return out;
}

/** 解析 13 扇区 0 块里的姓名（0~7 字节，GBK，0xFF 填充） */
export function decodePersonName(block: Uint8Array): string {
  return decodeGbk(block.subarray(0, NAME_MAX_BYTES));
}

/** 姓名编码为 8 字节，不足补 0xFF */
export function encodePersonName(name: string): Uint8Array {
  const bytes = encodeGbk(name.trim());
  if (bytes.length > NAME_MAX_BYTES) {
    throw new Error(`姓名最多 ${NAME_MAX_BYTES / 2} 个汉字（8 字节）`);
  }
  const out = new Uint8Array(NAME_MAX_BYTES).fill(0xff);
  out.set(bytes, 0);
  return out;
}

/** 解析 12 扇区 1 块第 12、13 字节的两个订餐标记 */
export function decodeDcOrders(block: Uint8Array): DcOrderMark[] {
  const marks: DcOrderMark[] = [];
  for (const offset of [12, 13]) {
    const byte = block[offset];
    const date = (byte >> 3) & 0x1f;
    const meal = byte & 0x07;
    if (date === 0) continue;
    marks.push({ date, meal, text: `${String(date).padStart(2, '0')}${String(meal + 1).padStart(3, '0')}` });
  }
  return marks;
}

/**
 * 写入或删除订餐标记（CS fnWCard_DC）。
 * 新增时沿用 CS 策略：空闲槽优先，都占用时替换「离本次日期最远」的那个。
 */
export function applyDcOrder(
  block: Uint8Array,
  date: number,
  meal: number,
  mode: 'add' | 'remove',
): Uint8Array {
  const out = new Uint8Array(block);
  const slotA = { date: (out[12] >> 3) & 0x1f, meal: out[12] & 0x07 };
  const slotB = { date: (out[13] >> 3) & 0x1f, meal: out[13] & 0x07 };
  const marker = ((date << 3) & 0xf8) | (meal & 0x07);

  if (mode === 'add') {
    if (slotA.date === 0) out[12] = marker;
    else if (slotB.date === 0) out[13] = marker;
    else {
      const distance = (from: number) => (date < from ? date + 31 - from : date - from);
      const gapA = distance(slotA.date);
      const gapB = distance(slotB.date);
      if (gapA > gapB || (gapA === gapB && slotA.meal <= slotB.meal)) out[12] = marker;
      else out[13] = marker;
    }
  } else {
    if (slotA.date === date && slotA.meal === meal) out[12] = 0x01;
    if (slotB.date === date && slotB.meal === meal) out[13] = 0x01;
  }

  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE - 1; i += 1) sum += out[i];
  out[BLOCK_SIZE - 1] = (256 - (sum & 0xff)) & 0xff;
  return out;
}

/** 组装对外暴露的 IcCardInfo */
export function buildIcCardInfo(input: {
  uid: number;
  uidHex: string;
  infoBlock?: Uint8Array;
  nameBlock?: Uint8Array;
  extraBlock?: Uint8Array;
  mainBlock?: Uint8Array;
  smallBlock?: Uint8Array;
  elapsedMs: number;
}): IcCardInfo {
  const raw: Record<string, string> = {};
  const info = input.infoBlock ? decodeCardInfoBlock(input.infoBlock) : null;
  if (input.infoBlock) raw.s12b0 = toHex(input.infoBlock);
  if (input.nameBlock) raw.s13b0 = toHex(input.nameBlock);
  if (input.extraBlock) raw.s12b1 = toHex(input.extraBlock);
  if (input.mainBlock) raw.s12b2 = toHex(input.mainBlock);
  if (input.smallBlock) raw.s11b0 = toHex(input.smallBlock);

  return {
    uid: String(input.uid),
    uidHex: input.uidHex,
    cardNo: info?.cardNo || undefined,
    cardTypeNo: info?.cardTypeNo,
    password: info?.password,
    compCode: info?.compCode,
    mainBalance: input.mainBlock ? decodeAmountBlock(input.mainBlock).amount : undefined,
    smallBalance: input.smallBlock ? decodeAmountBlock(input.smallBlock).amount : undefined,
    personName: input.nameBlock ? decodePersonName(input.nameBlock) : undefined,
    checksumOk: info?.checksumOk ?? false,
    dcOrders: input.extraBlock ? decodeDcOrders(input.extraBlock) : [],
    raw,
    elapsedMs: input.elapsedMs,
    readAt: Date.now(),
  };
}

/** 帐户类别编号：0~255 的整数，非法值返回 undefined（不写入卡内） */
export function toCardTypeNo(value: number | string | null | undefined): number | undefined {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 255) return undefined;
  return parsed;
}

/** 卡号合法性：纯数字且不超过 4294967295（CS 上限） */
export function assertCardNo(cardNo: string): string {
  const text = cardNo.trim();
  if (!/^\d{1,10}$/.test(text)) throw new Error('卡号必须为 1~10 位数字');
  if (Number(text) > 4294967295) throw new Error('卡号不能超过 4294967295');
  return text;
}
