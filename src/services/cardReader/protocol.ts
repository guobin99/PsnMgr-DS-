/**
 * MIFARE 读头 v3（USB HID）通讯协议。
 *
 * 依据《MIFARE 读卡器v3接口文档》（E:\MFRC500\MIFARE 读卡器v3接口文档.doc），
 * 并以 2026-12-01 用 pywinusb 从真实设备（SUITYOU IC READER 2233S）抓帧为准：
 *
 *   下发帧：SOH + LEN + (255-LEN) + COMMAND + D0..DN + CHECKSUM
 *           LEN 含 COMMAND，整帧 = LEN + 4。例：读序列号 01 01 FE 02 02
 *   上送帧：同上，但 LEN **不含 COMMAND**（只数数据字节），整帧 = LEN + 5，
 *           数据段 = COMMAND 回显 + LEN 个数据字节，CHECKSUM 覆盖整个数据段。
 *           例：读序列号应答 01 04 FB 80 7C F3 34 54 77（LEN=4，数据段 80 7C F3 34 54）
 *           例：读 16 字节块应答 01 10 EF 81 <16 字节> CHK（LEN=16）
 *   确认帧：真实固件 ACK = 01 00 FF 06 06 / NAK = 01 00 FF 15 15（LEN=0）
 *           文档/COM 型写法 ACK = 01 01 FE 06 06（LEN=1，含 COMMAND），解析器两种都兼容
 *
 * 这一点与 Delphi 完全对应：Src/uPublic.pas 的 fnCheckBuf() 中
 *   HID 型：k := WRArray[1] + 5            （LEN 不含 COMMAND）
 *   COM 型：ACK/NAK 用 k := WRArray[1] + 4，其余用 +5
 * 之前 BS 报「读卡器无响应」的根因就是按 LEN+4 拆帧，把最后一个数据字节当成了校验位。
 *
 * 与 CS 的对应关系（Delphi）：
 *   uPublic.fnGetCheckCode 算校验、fnCheckBuf 判帧  <->  checksum / FrameParser
 *   uReadWriteCard._SETREAD/_SETKEY/_READCARD/_WRCARD/_WRVALUE/_READSN  <-> COMMAND 0~7
 */

export const SOH = 0x01;
export const ACK = 0x06;
export const NAK = 0x15;

/** 下发帧额外开销：帧头 3 字节 + 校验 1 字节，故下发整帧长度 = LEN + 4 */
export const FRAME_OVERHEAD = 4;

/** 单帧数据段上限，理论 250（LEN 一个字节），留出余量 */
export const MAX_FRAME_BYTES = 252;

/** HID 报表数据段长度，MFRC500 读头为 64（报表 ID 另计） */
export const DEFAULT_REPORT_SIZE = 64;

export const CMD = {
  /** 设置扇区密钥与工作模式：CMD + KEYMODE + K0..K5 */
  SET_KEY: 0x00,
  /** 设置读写位置：CMD + SECTOR + BLOCK + ADDR + LEN */
  SET_READ: 0x01,
  /** 读卡序列号：仅 CMD，实测回 01 04 FB 80 SN0 SN1 SN2 SN3 CHK（LEN=4 不含 COMMAND） */
  READ_SN: 0x02,
  /** 读卡：仅 CMD，实测回 01 10 EF 81 <16 字节数据> CHK（LEN=16 不含 COMMAND） */
  READ_CARD: 0x03,
  /** 写卡：CMD + 16 字节数据，回 ACK/NAK */
  WRITE_CARD: 0x04,
  /** 写金额：CMD + 4 字节金额（高位在前），整块按金额格式写入，回 ACK/NAK */
  WRITE_VALUE: 0x05,
  /** 修改扇区密钥与控制字：CMD + NEWKA0..5 + K0..K3 + NEWKB0..5 */
  CHANGE_KEY: 0x06,
  /** 蜂鸣器：CMD + 响几声 + LED(0/1) */
  BEEP: 0x07,
} as const;

/** 上送帧中的命令回显：0x80 序列号、0x81 卡数据 */
export const RESP = {
  SERIAL: 0x80,
  CARD_DATA: 0x81,
} as const;

/** 密钥模式：0/1 = KEYA/KEYB 且启用「舒特一卡通模式」（一卡通扇区自动用授权密钥） */
export const KEY_MODE_A_CARD = 0x00;

/** 一卡通扇区编号（与 CS uReadWriteCard 一致） */
export const SECTOR = {
  /** 主账户信息区：块 0 卡信息、块 1 订餐/扩展、块 2 主金额 */
  MAIN: 12,
  /** 主账户备份区 */
  MAIN_BAK: 13,
  /** 小账户金额区：块 0 金额 */
  SMALL: 11,
  /** 小账户备份区 */
  SMALL_BAK: 14,
} as const;

const KNOWN_CMD: Record<number, string> = {
  [CMD.SET_KEY]: '设置密钥',
  [CMD.SET_READ]: '设置读写位置',
  [CMD.READ_SN]: '读序列号',
  [CMD.READ_CARD]: '读卡',
  [CMD.WRITE_CARD]: '写卡',
  [CMD.WRITE_VALUE]: '写金额',
  [CMD.CHANGE_KEY]: '修改密钥/订餐',
  [CMD.BEEP]: '蜂鸣器',
  [RESP.SERIAL]: '序列号应答',
  [RESP.CARD_DATA]: '卡数据应答',
};

export function describeCommand(code: number): string {
  if (code === ACK) return 'ACK';
  if (code === NAK) return 'NAK';
  return KNOWN_CMD[code] ?? `未知命令 0x${code.toString(16).padStart(2, '0')}`;
}

export function toHex(bytes: ArrayLike<number>, separator = ' '): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(separator);
}

export function fromHex(text: string): number[] {
  const clean = text.replace(/[^0-9a-fA-F]/g, '');
  const out: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) out.push(parseInt(clean.slice(i, i + 2), 16));
  return out;
}

/** 校验和：COMMAND..DN 逐字节累加取低 8 位（等价 CS fnGetCheckCode） */
export function checksum(payload: ArrayLike<number>, start = 0, end = payload.length - 1): number {
  let sum = 0;
  for (let i = start; i <= end; i += 1) sum = (sum + payload[i]) & 0xff;
  return sum;
}

/** 组帧：payload = COMMAND + D0..DN */
export function buildFrame(payload: number[]): Uint8Array {
  if (payload.length === 0) throw new Error('帧数据不能为空');
  if (payload.length > MAX_FRAME_BYTES) throw new Error('帧数据过长');
  const frame = new Uint8Array(payload.length + FRAME_OVERHEAD);
  frame[0] = SOH;
  frame[1] = payload.length;
  frame[2] = 255 - payload.length;
  frame.set(payload, 3);
  frame[frame.length - 1] = checksum(payload);
  return frame;
}

/**
 * 生成上送帧（仅 MockDriver / 测试用）：与真实固件一致，LEN 不含 COMMAND。
 * 例：payload = [0x80, SN0..SN3] -> 01 04 FB 80 SN0 SN1 SN2 SN3 CHK（LEN=4）
 *     payload = [0x06]            -> 01 00 FF 06 06（LEN=0，ACK）
 */
export function buildResponseFrame(payload: number[]): Uint8Array {
  if (payload.length === 0) throw new Error('帧数据不能为空');
  const len = payload.length - 1;
  const frame = new Uint8Array(len + 5);
  frame[0] = SOH;
  frame[1] = len;
  frame[2] = 255 - len;
  frame.set(payload, 3);
  frame[frame.length - 1] = checksum(payload);
  return frame;
}

/** 解析结果：ok 表示校验通过，frame 含 SOH..CHK 全帧 */
export interface ParsedFrame {
  ok: boolean;
  frame: Uint8Array;
  /** 数据段（COMMAND..DN） */
  data: Uint8Array;
}

/**
 * 尝试从 aFrame 解析一帧。
 * 优先按实测固件（LEN 不含 COMMAND，整帧 LEN+5）解析，校验不过再按文档写法
 * （LEN 含 COMMAND，整帧 LEN+4）兼容一遍，两种固件/两种写法的帧都能读。
 */
export function parseFrame(aFrame: Uint8Array): ParsedFrame | null {
  if (aFrame.length < 5) return null;
  const len = aFrame[1];
  if (aFrame[2] !== 255 - len) return null;

  // ① 实测固件：LEN 不含 COMMAND，整帧长度 = LEN + 5，数据段含命令共 LEN+1 字节
  const total = len + 5;
  if (aFrame.length >= total) {
    const data = aFrame.subarray(3, 3 + len + 1);
    if (data.length === len + 1 && checksum(data) === aFrame[total - 1]) {
      return { ok: true, frame: aFrame.subarray(0, total), data };
    }
  }

  // ② 兼容文档写法：LEN 含 COMMAND，整帧长度 = LEN + 4
  const altTotal = len + 4;
  if (aFrame.length >= altTotal) {
    const data = aFrame.subarray(3, 3 + len);
    if (data.length === len && checksum(data) === aFrame[altTotal - 1]) {
      return { ok: true, frame: aFrame.subarray(0, altTotal), data };
    }
  }
  return null;
}

/**
 * 流式拆帧：HID 上送可能被拆包或粘包，逐字节找 SOH 后按 LEN 切分并校验。
 * 校验不通过的残帧会丢弃 1 字节继续找，避免一次错帧导致后续全部错位。
 */
export class FrameParser {
  private buffer = new Uint8Array(0);

  reset(): void {
    this.buffer = new Uint8Array(0);
  }

  push(chunk: Uint8Array): void {
    if (chunk.length === 0) return;
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
  }

  /** 取出一个完整帧；不足一帧时返回 null */
  take(): ParsedFrame | null {
    while (this.buffer.length >= FRAME_OVERHEAD + 1) {
      const start = this.buffer.indexOf(SOH);
      if (start < 0) {
        this.buffer = new Uint8Array(0);
        return null;
      }
      if (start > 0) this.buffer = this.buffer.subarray(start);
      if (this.buffer.length < FRAME_OVERHEAD + 1) return null;

      const len = this.buffer[1];
      // 注意：ACK/NAK 的 LEN = 0 是合法帧，不能因为 LEN=0 就丢弃
      if (this.buffer[2] !== 255 - len) {
        this.buffer = this.buffer.subarray(1);
        continue;
      }

      // 实测固件：LEN 不含 COMMAND，整帧 = LEN+5（Delphi fnCheckBuf 的 HID 分支 k:=WRArray[1]+5）。
      // 文档/COM 型 ACK、NAK：整帧 = LEN+4（Delphi 的 k:=WRArray[1]+4）。
      // 后者只差 1 字节，若恰好收满 LEN+4 且命令是 ACK/NAK 就立即解析，
      // 否则继续等第 LEN+5 个字节，避免把分包的真实长帧误切成短帧。
      const total = len + 5;
      const altTotal = len + 4;
      // 仅文档式 ACK/NAK（LEN=1，第 3 字节为 ACK/NAK）允许 LEN+4 提前收帧；
      // LEN=0 的真实 ACK 若只到了 4 字节属于拆包中途，必须继续等校验位。
      const shortAck =
        len === 1 && this.buffer.length === altTotal && (this.buffer[3] === ACK || this.buffer[3] === NAK);
      if (this.buffer.length < total && !shortAck) return null;

      // parseFrame 内部先试 LEN+5，失败再试 LEN+4，两种固件都能覆盖
      const parsed = parseFrame(this.buffer.subarray(0, Math.min(this.buffer.length, total)));
      if (parsed) {
        this.buffer = this.buffer.subarray(parsed.frame.length);
        return parsed;
      }
      this.buffer = this.buffer.subarray(1);
    }
    return null;
  }
}

/** 判断是否为 ACK/NAK 确认帧 */
export function isAck(data: Uint8Array): boolean {
  return data.length === 1 && data[0] === ACK;
}

export function isNak(data: Uint8Array): boolean {
  return data.length === 1 && data[0] === NAK;
}
