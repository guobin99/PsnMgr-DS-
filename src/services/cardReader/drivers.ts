/**
 * 读卡器驱动层：屏蔽「真实 WebHID 设备」与「演示用内存卡」的差异。
 *
 * 上层（mfrc500.ts / cardService.ts）只看到 transceive(帧) -> 帧，
 * 因此真实设备、模拟卡、以及将来可能增加的「本地代理（WebSocket）」都走同一套协议代码。
 */

import {
  buildResponseFrame,
  CMD,
  DEFAULT_REPORT_SIZE,
  FrameParser,
  toHex,
} from './protocol';
import { encodeGbk } from './gbk';
import type { ReaderDeviceInfo, ReaderDriverKind, ReaderTrace } from './types';
import { CardReaderError } from './types';

export interface CardReaderDriver {
  readonly kind: ReaderDriverKind;
  readonly device: ReaderDeviceInfo;
  /** 打开设备（绑定事件、读取报表描述符） */
  open(): Promise<void>;
  /** 下发一帧并等待一帧应答（已校验的完整帧） */
  transceive(frame: Uint8Array, timeoutMs: number): Promise<Uint8Array>;
  close(): Promise<void>;
  setDisconnectHandler(handler: (() => void) | null): void;
  setTraceHandler(handler: ((trace: ReaderTrace) => void) | null): void;
  /** 清空发送策略锁定，下一条命令重新探测报表长度 */
  resetStrategy(): void;
}

interface ReportLayout {
  reportId: number;
  size: number;
}

function reportLength(items: HIDReportItem[] | undefined): number {
  return (items ?? []).reduce((sum, item) => sum + (item.reportSize * item.reportCount) / 8, 0);
}

/** HID 报表摘要（诊断面板展示） */
export interface HidReportSummary {
  reportId: number;
  size: number;
}

/** 设备描述符摘要：现场出问题时把这行文本发过来即可定位 */
export interface HidDescriptorSummary {
  usagePage?: number;
  usage?: number;
  outputs: HidReportSummary[];
  inputs: HidReportSummary[];
  features: HidReportSummary[];
  text: string;
}

function hex4(value: number): string {
  return `0x${value.toString(16).padStart(4, '0')}`;
}

/**
 * 解析 HID 描述符，生成报表清单与可读摘要。
 *
 * 两个容易出错的点（都真实导致过「指令发出去但读卡器没反应」）：
 * 1. WebHID 的 report.items 是**数据部分**，Report ID 是独立 1 字节前缀，不计入 items；
 *    不能像 Windows 的 Caps.OutputReportByteLength 那样再减 1。
 * 2. 同一设备可能有多个输出报表（例如 ID 0 的 8 字节小报表 + ID 1 的 64 字节大报表），
 *    必须优先用**最长**的那个，只按「ID 是否为 0」挑会选中短报表。
 */
export function describeDevice(device: HIDDevice): HidDescriptorSummary {
  const outputs: HidReportSummary[] = [];
  const inputs: HidReportSummary[] = [];
  const features: HidReportSummary[] = [];
  const usages: string[] = [];
  let usagePage: number | undefined;
  let usage: number | undefined;

  const walk = (collections: HIDCollectionInfo[] | undefined): void => {
    for (const collection of collections ?? []) {
      if (usagePage === undefined && collection.usagePage !== undefined) usagePage = collection.usagePage;
      if (usage === undefined && collection.usage !== undefined) usage = collection.usage;
      usages.push(`${hex4(collection.usagePage ?? 0)}:${hex4(collection.usage ?? 0)}`);
      for (const report of collection.outputReports ?? []) {
        outputs.push({ reportId: report.reportId, size: Math.max(Math.round(reportLength(report.items)), 1) });
      }
      for (const report of collection.inputReports ?? []) {
        inputs.push({ reportId: report.reportId, size: Math.max(Math.round(reportLength(report.items)), 1) });
      }
      for (const report of collection.featureReports ?? []) {
        features.push({ reportId: report.reportId, size: Math.max(Math.round(reportLength(report.items)), 1) });
      }
      walk(collection.children);
    }
  };

  walk(device.collections);

  const format = (list: HidReportSummary[]) =>
    list.length === 0 ? '无' : list.map((item) => `ID${item.reportId}/${item.size}B`).join(' ');
  const text = `usage ${usages.join(' ') || '-'}｜输出 ${format(outputs)}｜输入 ${format(inputs)}｜特性 ${format(features)}`;
  return { usagePage, usage, outputs, inputs, features, text };
}

/**
 * 生成发送策略：描述符声明的输出报表优先，再补上常见固件约定（无 ID 的 64 字节、含 ID 的 65 字节等）。
 * 顺序即探测顺序，命中后会被记住，后续命令只用这一种。
 */
export function buildStrategies(descriptor: HidDescriptorSummary): ReportLayout[] {
  const list: ReportLayout[] = [];
  const push = (item: ReportLayout) => {
    if (item.size < 5) return;
    if (list.some((other) => other.reportId === item.reportId && other.size === item.size)) return;
    list.push(item);
  };

  // 一档：描述符真正声明的输出报表（最长的优先）
  [...descriptor.outputs]
    .sort((a, b) => b.size - a.size || a.reportId - b.reportId)
    .forEach((item) => push(item));

  // 二档：描述符缺失或与固件不符时的常见约定。
  // 64 = 无报表 ID 的标准 HID 报文（CS 的 MFRC500.dll 就是这个长度）；65 = 含 1 字节报表 ID。
  for (const size of [DEFAULT_REPORT_SIZE, DEFAULT_REPORT_SIZE + 1]) {
    for (const reportId of [0, 1, 2, 3]) push({ reportId, size });
  }

  // 探测每多一种就多等一次超时，只保留最可能的 4 个
  return list.slice(0, 4);
}

/** 演示卡参数：可指定卡号、余额、姓名等，留空即一张「空白卡」 */
export interface MockCardOptions {
  cardNo?: string;
  cardTypeNo?: number;
  password?: string;
  compCode?: number;
  mainBalance?: number;
  smallBalance?: number;
  personName?: string;
  uid?: number;
  /** 故意写错 12/0 的校验反，用于测试「非本系统卡」的拦截逻辑 */
  corruptChecksum?: boolean;
}

/** 真实读卡器：USB HID，VID 0x0483 / PID 0x5790 */
export class WebHidDriver implements CardReaderDriver {
  readonly kind: ReaderDriverKind = 'webhid';

  device: ReaderDeviceInfo;

  private readonly parser = new FrameParser();

  private pending: { resolve: (frame: Uint8Array) => void; reject: (error: Error) => void; timer: number } | null = null;

  private disconnectHandler: (() => void) | null = null;

  private traceHandler: ((trace: ReaderTrace) => void) | null = null;

  private readonly hidDevice: HIDDevice;

  /** 候选发送策略（描述符声明 + 常见固件约定），首个命中应答的策略会被锁定 */
  private readonly strategies: ReportLayout[];

  /** 已锁定的策略；为 null 时下一条命令会重新探测 */
  private active: ReportLayout | null = null;

  /** 描述符摘要，诊断面板展示 */
  readonly descriptor: HidDescriptorSummary;

  /** 最近几条收发摘要，超时错误里带出来方便现场反馈 */
  private lastExchange: string[] = [];

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.device !== this.hidDevice) return;
    const chunk = new Uint8Array(event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength));
    this.emit({ at: Date.now(), dir: 'rx', bytes: toHex(chunk.subarray(0, Math.min(chunk.length, 24))), text: `输入报表 ${chunk.length} 字节` });
    this.parser.push(chunk);
    this.drain();
  };

  private readonly onDisconnect = (event: Event): void => {
    const target = (event as Event & { device?: HIDDevice }).device;
    if (target && target !== this.hidDevice) return;
    this.failPending(new CardReaderError('NOT_CONNECTED', '读卡器已断开，请重新插拔后重试'));
    this.disconnectHandler?.();
  };

  constructor(hidDevice: HIDDevice) {
    this.hidDevice = hidDevice;
    this.descriptor = describeDevice(hidDevice);
    this.strategies = buildStrategies(this.descriptor);
    const first = this.strategies[0] ?? { reportId: 0, size: DEFAULT_REPORT_SIZE };
    this.device = {
      kind: 'webhid',
      vendorId: hidDevice.vendorId,
      productId: hidDevice.productId,
      productName: hidDevice.productName || `HID 读卡器 ${hidDevice.vendorId.toString(16)}:${hidDevice.productId.toString(16)}`,
      reportId: first.reportId,
      reportSize: first.size,
      descriptor: this.descriptor.text,
    };
  }

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.hid);
  }

  /** 已授权过的设备（无需用户再次选择） */
  static async granted(): Promise<HIDDevice[]> {
    if (!WebHidDriver.isSupported()) return [];
    try {
      return await navigator.hid!.getDevices();
    } catch {
      return [];
    }
  }

  /** 弹出浏览器设备选择框（必须在用户手势中调用） */
  static async request(vendorId: number, productId: number): Promise<HIDDevice | null> {
    if (!WebHidDriver.isSupported()) {
      throw new CardReaderError('UNSUPPORTED', '当前浏览器不支持 WebHID，请改用 Chrome / Edge 88 及以上版本');
    }
    let devices: HIDDevice[] = [];
    try {
      devices = await navigator.hid!.requestDevice({ filters: [{ vendorId, productId }] });
    } catch (error) {
      throw new CardReaderError('NO_PERMISSION', '未选择读卡器或授权被取消', String(error));
    }
    return devices[0] ?? null;
  }

  async open(): Promise<void> {
    if (!this.hidDevice.opened) await this.hidDevice.open();
    this.hidDevice.addEventListener('inputreport', this.onInputReport);
    navigator.hid?.addEventListener('disconnect', this.onDisconnect);
    this.emit({
      at: Date.now(),
      dir: 'info',
      bytes: '',
      text: `已打开 ${this.device.productName}：${this.descriptor.text}`,
    });
  }

  async close(): Promise<void> {
    this.failPending(new CardReaderError('NOT_CONNECTED', '读卡器已关闭'));
    this.hidDevice.removeEventListener('inputreport', this.onInputReport);
    navigator.hid?.removeEventListener('disconnect', this.onDisconnect);
    try {
      if (this.hidDevice.opened) await this.hidDevice.close();
    } catch {
      /* 设备已拔出时 close 会抛错，忽略 */
    }
  }

  setDisconnectHandler(handler: (() => void) | null): void {
    this.disconnectHandler = handler;
  }

  setTraceHandler(handler: ((trace: ReaderTrace) => void) | null): void {
    this.traceHandler = handler;
  }

  /**
   * 发送一帧并等待应答。
   *
   * 关键设计：**以「有没有应答」来判断发送参数是否正确**，而不是以 sendReport 有没有抛错判断。
   * 很多固件对长度不对的报文不报错、直接丢弃（CS 能读写但浏览器没反应，多数就是这个原因），
   * 因此未锁定策略时会把所有候选长度依次试一遍，谁先回帧就锁定谁。
   */
  async transceive(frame: Uint8Array, timeoutMs: number): Promise<Uint8Array> {
    this.parser.reset();
    this.emit({ at: Date.now(), dir: 'tx', bytes: toHex(frame), text: `下发 ${frame.length} 字节` });

    if (this.active) {
      try {
        await this.sendWith(this.active, frame);
        return await this.waitFrame(timeoutMs);
      } catch (error) {
        if (!(error instanceof CardReaderError) || error.code !== 'TIMEOUT') throw error;
        // 已锁定的策略也超时：设备可能被重新插拔/换固件，清空锁定，下次重新探测
        this.emit({ at: Date.now(), dir: 'info', bytes: '', text: `策略 ID=${this.active.reportId}/${this.active.size}B 无应答，重新探测` });
        this.active = null;
        throw this.buildTimeoutError(frame.length);
      }
    }

    // 先静默 50ms 丢掉可能迟到的上一条应答，再开始探测
    await new Promise((resolve) => {
      window.setTimeout(resolve, 50);
    });
    this.parser.reset();

    const probeTimeout = 400;
    for (const strategy of this.strategies) {
      if (frame.length > strategy.size) continue;
      try {
        await this.sendWith(strategy, frame);
      } catch (error) {
        this.emit({ at: Date.now(), dir: 'info', bytes: '', text: `ID=${strategy.reportId}/${strategy.size}B 发送失败：${String(error)}` });
        continue;
      }
      try {
        const response = await this.waitFrame(probeTimeout);
        this.active = strategy;
        this.device = { ...this.device, reportId: strategy.reportId, reportSize: strategy.size };
        this.emit({
          at: Date.now(),
          dir: 'info',
          bytes: '',
          text: `已锁定报表 ID=${strategy.reportId} 长度=${strategy.size}（此长度有应答）`,
        });
        return response;
      } catch {
        this.emit({ at: Date.now(), dir: 'info', bytes: '', text: `ID=${strategy.reportId}/${strategy.size}B 发出后无应答，试下一种` });
      }
    }

    throw this.buildTimeoutError(frame.length);
  }

  /** 用指定报表参数发送一帧；失败（长度不符、无此报表 ID、设备被占用）会抛错 */
  private async sendWith(strategy: ReportLayout, frame: Uint8Array): Promise<void> {
    if (frame.length > strategy.size) {
      throw new CardReaderError('BAD_FRAME', `指令 ${frame.length} 字节超过报表长度 ${strategy.size}`);
    }
    const payload = new Uint8Array(strategy.size).fill(0);
    payload.set(frame, 0);
    await this.hidDevice.sendReport(strategy.reportId, payload);
  }

  /** 组装超时错误：带上最近收发记录与已试过的策略，现场截图即可定位 */
  private buildTimeoutError(frameLength: number): CardReaderError {
    const tried = this.strategies.filter((item) => frameLength <= item.size).map((item) => `ID${item.reportId}/${item.size}B`);
    const recent = this.lastExchange.slice(-6).join(' | ');
    return new CardReaderError(
      'TIMEOUT',
      '读卡器无应答：指令已发出，但没收到任何返回',
      `已尝试报表 ${tried.join(' ')}；最近收发：${recent || '无'}；描述符：${this.descriptor.text}`,
    );
  }

  private waitFrame(timeoutMs: number): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending = null;
        reject(new CardReaderError('TIMEOUT', '读卡器无响应，请确认卡片已放置或重新插拔读卡器'));
      }, Math.max(timeoutMs, 200));
      this.pending = { resolve, reject, timer };
      // 应答可能早于 pending 建立（同一宏任务内已塞进解析器），先尝试一次
      this.drain();
    });
  }

  private drain(): void {
    if (!this.pending) return;
    const parsed = this.parser.take();
    if (!parsed) return;
    const frame = new Uint8Array(parsed.frame);
    const pending = this.pending;
    this.pending = null;
    window.clearTimeout(pending.timer);
    pending.resolve(frame);
  }

  private failPending(error: Error): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    window.clearTimeout(pending.timer);
    pending.reject(error);
  }

  private emit(trace: ReaderTrace): void {
    if (trace.dir !== 'info') {
      this.lastExchange.push(`${trace.dir.toUpperCase()} ${trace.bytes || trace.text || ''}`.trim());
      if (this.lastExchange.length > 12) this.lastExchange.shift();
    }
    this.traceHandler?.(trace);
  }

  /** 清空策略锁定，下一条命令重新探测（诊断面板「重新探测」用） */
  resetStrategy(): void {
    this.active = null;
    this.lastExchange = [];
  }
}

/**
 * 演示/联调驱动：内存里维护一张卡，按同一套帧协议应答。
 * 用途：PsnMgrDemo 无读卡器时演示完整读写流程；也便于前端在不接硬件的情况下跑通业务。
 */
export class MockDriver implements CardReaderDriver {
  readonly kind: ReaderDriverKind = 'mock';

  device: ReaderDeviceInfo = {
    kind: 'mock',
    vendorId: 0x0483,
    productId: 0x5790,
    productName: '演示读卡器（内存卡）',
  };

  /** 16 扇区 × 4 块 × 16 字节 */
  private readonly sectors: Uint8Array[][];

  private uid: number;

  private cursor = { sector: 0, block: 0, addr: 0, len: 16 };

  private cardPresent = true;

  private traceHandler: ((trace: ReaderTrace) => void) | null = null;

  constructor(options?: MockCardOptions) {
    this.uid = options?.uid ?? 0x3f2a91c5;
    this.sectors = Array.from({ length: 16 }, () => Array.from({ length: 4 }, () => new Uint8Array(16)));
    this.initCard(options);
  }

  /**
   * 构造一张符合 CS 结构的一卡通卡。
   * 默认值刻意与 PsnMgrDemo 演示数据的第一条账号（卡号 100002000 / 陈晓）对齐，
   * 这样演示环境点「读卡器读卡」能直接载入账户，不用改数据。
   */
  private initCard(options?: MockCardOptions): void {
    const cardNo = Number(options?.cardNo ?? '100002000');
    const info = this.sectors[12][0];
    info[0] = options?.cardTypeNo ?? 1;
    const password = Number(options?.password ?? '1234');
    info[1] = (password >> 8) & 0xff;
    info[2] = password & 0xff;
    const compCode = options?.compCode ?? 1;
    info[9] = (compCode >>> 24) & 0xff;
    info[10] = (compCode >>> 16) & 0xff;
    info[11] = (compCode >>> 8) & 0xff;
    info[12] = compCode & 0xff;
    info[13] = 0xff;
    info[14] = 0xff;
    info[15] = 0xff;
    this.writeCardNoToBlock(info, cardNo);
    if (options?.corruptChecksum) {
      info[3] = 0x00;
      info[4] = 0x00;
    }
    this.sectors[13][0].set(info);
    this.writeValueBlock(this.sectors[12][2], Math.round((options?.mainBalance ?? 100) * 100), 2);
    this.writeValueBlock(this.sectors[13][2], Math.round((options?.mainBalance ?? 100) * 100), 2);
    this.writeValueBlock(this.sectors[11][0], Math.round((options?.smallBalance ?? 20) * 100), 0);
    this.writeValueBlock(this.sectors[14][0], Math.round((options?.smallBalance ?? 20) * 100), 0);
    const name = options?.personName ?? '陈晓';
    for (let i = 0; i < 8; i += 1) this.sectors[13][0][i] = 0xff;
    try {
      const bytes = encodeGbk(name).slice(0, 8);
      bytes.forEach((code, index) => {
        this.sectors[13][0][index] = code;
      });
    } catch {
      // 极端环境（无 gbk 解码器）下不写姓名，不影响读卡
    }
  }

  private writeCardNoToBlock(block: Uint8Array, cardNo: number): void {
    block[5] = (cardNo >>> 24) & 0xff;
    block[6] = (cardNo >>> 16) & 0xff;
    block[7] = (cardNo >>> 8) & 0xff;
    block[8] = cardNo & 0xff;
    let sum = 0;
    for (let i = 0; i < 16; i += 1) {
      if (i === 3 || i === 4) continue;
      sum += block[i];
    }
    const check = (0xffff - sum) & 0xffff;
    block[3] = (check >> 8) & 0xff;
    block[4] = check & 0xff;
  }

  private writeValueBlock(target: Uint8Array, cents: number, address: number): void {
    target[0] = cents & 0xff;
    target[1] = (cents >>> 8) & 0xff;
    target[2] = (cents >>> 16) & 0xff;
    target[3] = (cents >>> 24) & 0xff;
    for (let i = 0; i < 4; i += 1) target[4 + i] = ~target[i] & 0xff;
    for (let i = 0; i < 4; i += 1) target[8 + i] = target[i];
    target[12] = address;
    target[13] = ~address & 0xff;
    target[14] = address;
    target[15] = ~address & 0xff;
  }

  /** 演示：模拟放卡 / 拿开卡 */
  setCardPresent(present: boolean): void {
    this.cardPresent = present;
  }

  async open(): Promise<void> {
    /* 演示驱动无需打开 */
  }

  async close(): Promise<void> {
    /* 无资源可释放 */
  }

  setDisconnectHandler(): void {
    /* 演示驱动不会断开 */
  }

  setTraceHandler(handler: ((trace: ReaderTrace) => void) | null): void {
    this.traceHandler = handler;
  }

  resetStrategy(): void {
    /* 演示驱动无发送策略 */
  }

  async transceive(frame: Uint8Array, timeoutMs: number): Promise<Uint8Array> {
    this.emit({ at: Date.now(), dir: 'tx', bytes: toHex(frame), text: '下发' });
    // 模拟读卡器处理时延
    await new Promise((resolve) => window.setTimeout(resolve, Math.min(60, Math.max(12, timeoutMs / 10))));

    const response = this.handle(frame);
    this.emit({ at: Date.now(), dir: 'rx', bytes: toHex(response), text: '应答' });
    return response;
  }

  private handle(frame: Uint8Array): Uint8Array {
    const payload = frame.subarray(3, frame.length - 1);
    const command = payload[0];
    const needsCard = command === CMD.READ_SN || command === CMD.READ_CARD || command === CMD.WRITE_CARD || command === CMD.WRITE_VALUE;

    if (needsCard && !this.cardPresent) return buildResponseFrame([0x15]);

    switch (command) {
      case CMD.SET_KEY:
      case CMD.BEEP:
        return buildResponseFrame([0x06]);
      case CMD.SET_READ:
        this.cursor = { sector: payload[1], block: payload[2], addr: payload[3], len: payload[4] || 16 };
        return buildResponseFrame([0x06]);
      case CMD.READ_SN: {
        const sn = this.uid;
        return buildResponseFrame([0x80, sn & 0xff, (sn >>> 8) & 0xff, (sn >>> 16) & 0xff, (sn >>> 24) & 0xff]);
      }
      case CMD.READ_CARD: {
        const block = this.sectors[this.cursor.sector]?.[this.cursor.block];
        if (!block) return buildResponseFrame([0x15]);
        const slice = Array.from(block.subarray(this.cursor.addr, this.cursor.addr + this.cursor.len));
        return buildResponseFrame([0x81, ...slice]);
      }
      case CMD.WRITE_CARD: {
        const block = this.sectors[this.cursor.sector]?.[this.cursor.block];
        if (!block) return buildResponseFrame([0x15]);
        const data = payload.subarray(1);
        block.set(data.subarray(0, 16), this.cursor.addr);
        return buildResponseFrame([0x06]);
      }
      case CMD.WRITE_VALUE: {
        const block = this.sectors[this.cursor.sector]?.[this.cursor.block];
        if (!block) return buildResponseFrame([0x15]);
        const cents = ((payload[1] << 24) | (payload[2] << 16) | (payload[3] << 8) | payload[4]) >>> 0;
        this.writeValueBlock(block, cents, this.cursor.sector * 4 + this.cursor.block);
        return buildResponseFrame([0x06]);
      }
      default:
        return buildResponseFrame([0x15]);
    }
  }

  private emit(trace: ReaderTrace): void {
    this.traceHandler?.(trace);
  }
}
