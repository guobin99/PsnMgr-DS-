/**
 * MFRC500 读头命令封装（HID 口）。
 *
 * 与 CS Delphi 的对应关系：
 *   _SETKEY / _SETREAD / _READSN / _READCARD / _WRCARD / _WRVALUE / _SETSUCCESSBEEP
 *   本文件 setKey / setRead / readSerial / readBlock / writeBlock / writeValue / beep
 *
 * 读卡器为「舒特一卡通模式」出厂设置：一卡通扇区（11~14）的密钥由卡片授权后自动切换，
 * 写密钥只在首次需要，命令与 CS 一致（KEYMODE=0 + 6 个 0xFF）。
 */

import { buildFrame, CMD, KEY_MODE_A_CARD, RESP, toHex } from './protocol';
import type { CardReaderDriver } from './drivers';
import type { CardReaderConfig } from './types';
import { CardReaderError } from './types';

const ACK = 0x06;
const NAK = 0x15;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** 读卡器命令通道：一帧一问一答，失败给业务化错误 */
export class Mfrc500Transport {
  private keySetted = false;

  constructor(
    private readonly driver: CardReaderDriver,
    private readonly config: CardReaderConfig,
  ) {}

  private get ackTimeout(): number {
    return this.config.ackTimeoutMs;
  }

  private async send(payload: number[], timeoutMs: number): Promise<Uint8Array> {
    const frame = buildFrame(payload);
    const raw = await this.driver.transceive(frame, timeoutMs);
    // 剥掉 SOH + LEN + ~LEN 和末尾校验位
    return raw.subarray(3, raw.length - 1);
  }

  private ensureAck(data: Uint8Array, action: string): void {
    if (data.length === 1 && data[0] === ACK) return;
    if (data.length === 1 && data[0] === NAK) {
      throw new CardReaderError('NAK', `${action}失败：读卡器返回 NAK（卡片未放好、密钥不匹配或卡类型不符）`);
    }
    throw new CardReaderError('BAD_FRAME', `${action}失败：应答格式异常（${toHex(data)}）`);
  }

  /** 设置密钥：只需设置一次，一卡通扇区自动使用授权密钥 */
  async setKey(timeoutMs = this.ackTimeout): Promise<void> {
    const payload = [CMD.SET_KEY, KEY_MODE_A_CARD, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
    const data = await this.send(payload, timeoutMs);
    this.ensureAck(data, '设置扇区密钥');
    this.keySetted = true;
  }

  async ensureKey(): Promise<void> {
    if (!this.keySetted) await this.setKey();
  }

  /** 设置读写位置：扇区 / 块 / 起始地址 / 长度 */
  async setRead(sector: number, block: number, addr: number, len: number, timeoutMs = this.ackTimeout): Promise<void> {
    const data = await this.send([CMD.SET_READ, sector, block, addr, len], timeoutMs);
    this.ensureAck(data, '设置读写位置');
  }

  /** 读卡序列号（IC 卡为 UID，ID 卡为 125k 序列号），十进制与 CS fnReadSN 一致 */
  async readSerial(timeoutMs = this.ackTimeout): Promise<{ value: number; bytes: Uint8Array; hex: string }> {
    const data = await this.send([CMD.READ_SN], timeoutMs);
    if (data.length >= 5 && (data[0] === RESP.SERIAL || data[0] === 0x80)) {
      const bytes = data.subarray(1, 5);
      const value = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
      return { value, bytes, hex: toHex(bytes) };
    }
    if (data.length === 1 && data[0] === NAK) {
      throw new CardReaderError('NO_CARD', '未读到卡片，请把卡片放到读卡器上');
    }
    throw new CardReaderError('BAD_FRAME', `读序列号应答异常（${toHex(data)}）`);
  }

  /** 读当前设置位置的数据 */
  async readBlock(timeoutMs = this.ackTimeout): Promise<Uint8Array> {
    const data = await this.send([CMD.READ_CARD], timeoutMs);
    if (data.length >= 1 && data[0] === RESP.CARD_DATA) return data.subarray(1);
    if (data.length === 1 && data[0] === NAK) {
      throw new CardReaderError('NO_CARD', '未读到卡片数据，请确认卡片放置或更换卡片');
    }
    throw new CardReaderError('BAD_FRAME', `读卡应答异常（${toHex(data)}）`);
  }

  /** 写 16 字节块 */
  async writeBlock(data16: Uint8Array, timeoutMs = this.ackTimeout): Promise<void> {
    if (data16.length !== 16) throw new CardReaderError('BAD_FRAME', '写块数据必须为 16 字节');
    const payload = [CMD.WRITE_CARD, ...Array.from(data16)];
    const data = await this.send(payload, timeoutMs);
    this.ensureAck(data, '写卡');
  }

  /** 写金额：金额以「分」为单位，4 字节高位在前，读卡器按金额格式写整块 */
  async writeValue(cents: number, timeoutMs = this.ackTimeout): Promise<void> {
    const value = Math.round(cents);
    const payload = [CMD.WRITE_VALUE, (value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    const data = await this.send(payload, timeoutMs);
    this.ensureAck(data, '写金额');
  }

  /** 蜂鸣器 + LED；读卡器成功写卡后 CS 也会调用 _SETSUCCESSBEEP */
  async beep(times = 1, led = true, timeoutMs = 600): Promise<void> {
    try {
      const data = await this.send([CMD.BEEP, times & 0xff, led ? 1 : 0], timeoutMs);
      this.ensureAck(data, '蜂鸣器');
    } catch {
      /* 蜂鸣属于提示动作，失败不影响业务 */
    }
  }

  /** 寻卡：CS 用 20×200ms 轮询，这里按 cardTimeoutMs 做同样的事 */
  async waitCard(): Promise<{ value: number; hex: string }> {
    const deadline = Date.now() + this.config.cardTimeoutMs;
    let lastError: unknown = null;
    while (Date.now() < deadline) {
      try {
        await this.ensureKey();
        const serial = await this.readSerial();
        return { value: serial.value, hex: serial.hex };
      } catch (error) {
        lastError = error;
        // 无卡、卡片未放稳、读卡器刚被唤醒没应答，都继续轮询到总超时为止
        if (error instanceof CardReaderError && (error.code === 'NO_CARD' || error.code === 'NAK' || error.code === 'TIMEOUT')) {
          await sleep(200);
          continue;
        }
        throw error;
      }
    }
    if (lastError instanceof CardReaderError) {
      // 保留最后一次的真实原因（无卡 / 无应答 / 应答异常），别一律归成「没放卡」
      if (lastError.code === 'NO_CARD') {
        throw new CardReaderError('NO_CARD', `等待卡片超时（${Math.round(this.config.cardTimeoutMs / 1000)} 秒），请将卡片放到读卡器上`);
      }
      throw lastError;
    }
    throw new CardReaderError('NO_CARD', `等待卡片超时（${Math.round(this.config.cardTimeoutMs / 1000)} 秒），请将卡片放到读卡器上`);
  }

  /** 读指定位置的块数据 */
  async readAt(sector: number, block: number, addr = 0, len = 16): Promise<Uint8Array> {
    await this.setRead(sector, block, addr, len);
    const data = await this.readBlock();
    if (data.length < len) {
      throw new CardReaderError('BAD_FRAME', `读回数据长度不足（期望 ${len}，实际 ${data.length}）`);
    }
    return data.subarray(0, len);
  }
}
