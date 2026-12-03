/**
 * 读写卡业务服务（单例）。
 *
 * 面向页面暴露「读一张卡 / 写一张卡」这类业务动作，内部顺序与 CS 的
 * fnRCard / fnWCard / fnWCard_DC 保持一致，保证 BS 写出的卡能被 CS 终端正常识别：
 *
 *   发卡：12/0（卡信息）→ 13/0（备份）→ 12/1、13/1 清零 → 12/2 主金额 → 13/2 → 11/0 → 14/0 → 13/0 姓名
 *   充值：12/2 主金额 → 13/2（读回校验）
 *   订餐：12/1 订餐标记 → 13/1
 *
 * 关键安全点：
 *   - 写卡前必须读到卡，且卡号与业务卡号一致（expectCardNo），避免拿错卡写坏别人余额；
 *   - 每一步写后立即回读校验，校验不过即中止并回报步骤明细；
 *   - 全过程留原始帧日志，便于现场排障。
 */

import { MockDriver, WebHidDriver, type CardReaderDriver, type MockCardOptions } from './drivers';
import { Mfrc500Transport, sleep } from './mfrc500';
import {
  applyDcOrder,
  assertCardNo,
  BLOCK_SIZE,
  buildIcCardInfo,
  decodeAmountBlock,
  decodeCardInfoBlock,
  encodeCardInfoBlock,
  encodePersonName,
  encodeValueBlock,
  MAX_CENTS,
  yuanToCents,
} from './layout';
import { buildFrame, fromHex, SECTOR, SOH, toHex } from './protocol';
import {
  CardReaderError,
  DEFAULT_READER_CONFIG,
  type CardReaderConfig,
  type CardWriteRequest,
  type CardWriteResult,
  type CardWriteStep,
  type IcCardInfo,
  type ReaderDeviceInfo,
  type ReaderSnapshot,
  type ReaderStatus,
  type ReaderTrace,
} from './types';

/** 帐户密码只能是 0~65535 的数字（卡内 2 字节），否则拒绝写入，避免把 0 写进卡里 */
function normalizeCardPassword(input: string): string {
  const text = String(input).trim();
  if (!/^\d{1,5}$/.test(text)) {
    throw new CardReaderError('UNKNOWN', `帐户密码「${input}」不合法：卡内密码只能是 1~5 位数字（0~65535）`);
  }
  const value = Number(text);
  if (value > 65535) {
    throw new CardReaderError('UNKNOWN', `帐户密码 ${value} 超出卡内 2 字节范围（最大 65535）`);
  }
  return String(value).padStart(4, '0');
}

export interface ReadIcCardOptions {
  /** 期望卡号：与卡内不一致时抛 CARD_NO_MISMATCH（资金业务防错卡） */
  expectCardNo?: string;
  /** 期望公司代码 */
  expectCompCode?: number;
  /** 是否读余额，默认读 */
  withBalance?: boolean;
  /** 是否读姓名，默认读 */
  withName?: boolean;
  /**
   * 是否要求卡信息块校验反自洽，默认 true。
   * 非本系统格式的卡（或读错位置）会在这里被挡住，避免把垃圾卡号当真实卡号去查账户。
   */
  requireChecksum?: boolean;
}

type Listener = () => void;

const TRACE_LIMIT = 300;

class CardReaderService {
  private snapshot: ReaderSnapshot = {
    status: 'idle',
    supported: WebHidDriver.isSupported(),
    device: null,
    config: { ...DEFAULT_READER_CONFIG },
    error: null,
  };

  private listeners = new Set<Listener>();

  private driver: CardReaderDriver | null = null;

  private transport: Mfrc500Transport | null = null;

  private traces: ReaderTrace[] = [];

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ReaderSnapshot => this.snapshot;

  getTrace = (): ReaderTrace[] => this.traces.slice();

  clearTrace = (): void => {
    this.traces = [];
  };

  get isReady(): boolean {
    return Boolean(this.driver && this.transport);
  }

  get driverKind(): 'webhid' | 'mock' | null {
    return this.driver?.kind ?? null;
  }

  /** 下发服务端参数（BS_SysConfig），可重复调用 */
  applyConfig(patch: Partial<CardReaderConfig>): void {
    const config = { ...this.snapshot.config, ...patch };
    this.patch({ config });
    if (this.driver && this.transport) this.transport = new Mfrc500Transport(this.driver, config);
  }

  /** 用户手势下申请设备并连接 */
  async requestDevice(): Promise<ReaderDeviceInfo> {
    if (!this.snapshot.config.enabled) {
      throw new CardReaderError('CONFIG_DISABLED', '读卡器功能已被系统参数关闭，请在「系统配置」中开启 Card.Reader.Enabled');
    }
    this.patch({ status: 'connecting', error: null });
    try {
      const hidDevice = await WebHidDriver.request(this.snapshot.config.vendorId, this.snapshot.config.productId);
      if (!hidDevice) throw new CardReaderError('NO_PERMISSION', '未选择读卡器');
      await this.attach(new WebHidDriver(hidDevice));
      return this.driver!.device;
    } catch (error) {
      this.patch({ status: 'error', error: error instanceof Error ? error.message : '读卡器连接失败' });
      throw error;
    }
  }

  /** 静默重连：用浏览器已保存的授权直接连，失败不抛错（页面初始化时调用） */
  async reconnect(): Promise<boolean> {
    if (this.driver) return true;
    if (!this.snapshot.supported) return false;
    const { vendorId, productId } = this.snapshot.config;
    const devices = await WebHidDriver.granted();
    const matched = devices.find((device) => device.vendorId === vendorId && device.productId === productId) ?? null;
    if (!matched) return false;
    try {
      await this.attach(new WebHidDriver(matched));
      return true;
    } catch {
      return false;
    }
  }

  /** 演示模式：接入内存卡驱动（不接硬件也能演示完整读写流程） */
  async useMockCard(options?: MockCardOptions): Promise<ReaderDeviceInfo> {
    const driver = new MockDriver(options);
    await this.attach(driver);
    return driver.device;
  }

  async disconnect(): Promise<void> {
    const driver = this.driver;
    this.driver = null;
    this.transport = null;
    if (driver) await driver.close();
    this.patch({ status: 'idle', device: null });
  }

  private async attach(driver: CardReaderDriver): Promise<void> {
    driver.setTraceHandler((trace) => {
      this.traces.push(trace);
      if (this.traces.length > TRACE_LIMIT) this.traces.splice(0, this.traces.length - TRACE_LIMIT);
    });
    driver.setDisconnectHandler(() => {
      this.driver = null;
      this.transport = null;
      this.patch({ status: 'error', device: null, error: '读卡器已断开，请重新插入后点击「连接读卡器」' });
    });
    try {
      await driver.open();
    } catch (error) {
      await driver.close().catch(() => undefined);
      if (error instanceof CardReaderError) throw error;
      throw new CardReaderError(
        'NO_PERMISSION',
        '打开读卡器失败：设备可能被其他程序占用（如 CS 客户端、读卡器厂商工具）',
        String(error),
      );
    }
    this.driver = driver;
    this.transport = new Mfrc500Transport(driver, this.snapshot.config);
    this.patch({ status: 'connected', device: driver.device, error: null });
  }

  private requireTransport(): Mfrc500Transport {
    if (!this.transport) {
      throw new CardReaderError('NOT_CONNECTED', '尚未连接读卡器，请先点击「连接读卡器」并选择设备');
    }
    return this.transport;
  }

  private patch(next: Partial<ReaderSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((listener) => listener());
  }

  private setStatus(status: ReaderStatus): void {
    this.patch({ status });
  }

  /* ------------------------------------------------------------------ 读卡 */

  /** 只读 ID 卡 / IC 卡序列号，用于「刷一下即带入卡号」 */
  async readSerial(): Promise<{ serial: string; hex: string }> {
    const transport = this.requireTransport();
    this.setStatus('busy');
    try {
      const result = await transport.waitCard();
      await transport.beep(1, true);
      return { serial: String(result.value), hex: result.hex };
    } finally {
      this.setStatus(this.snapshot.device ? 'connected' : 'idle');
    }
  }

  /** 读整张 IC 卡 */
  async readIcCard(options: ReadIcCardOptions = {}): Promise<IcCardInfo> {
    const transport = this.requireTransport();
    const started = Date.now();
    this.setStatus('busy');
    try {
      const uid = await transport.waitCard();
      const infoBlock = await transport.readAt(SECTOR.MAIN, 0, 0, BLOCK_SIZE);
      const decoded = decodeCardInfoBlock(infoBlock);

      if (options.expectCardNo && decoded.cardNo && decoded.cardNo !== options.expectCardNo) {
        throw new CardReaderError(
          'CARD_NO_MISMATCH',
          `卡片不符：业务卡号为 ${options.expectCardNo}，当前卡片卡号为 ${decoded.cardNo}`,
        );
      }
      if (options.expectCompCode !== undefined && decoded.compCode !== options.expectCompCode) {
        throw new CardReaderError(
          'COMP_CODE_MISMATCH',
          `卡片不属于本单位：卡内公司代码 ${decoded.compCode}，系统公司代码 ${options.expectCompCode}`,
        );
      }

      // 一卡通卡信息块带 65535 反码校验，对不上说明卡不是舒特格式，或读卡位置/固件有差异，
      // 此时卡号、金额都不可信，必须挡住，不能拿去查账户
      const needChecksum = options.requireChecksum ?? this.snapshot.config.requireChecksum;
      if (needChecksum && !decoded.checksumOk) {
        throw new CardReaderError(
          'CHECKSUM_ERROR',
          `卡信息块校验不自洽（读到卡号 ${decoded.cardNo || '空'}、帐户类别 ${decoded.cardTypeNo}），` +
            '该卡可能不是本系统的一卡通卡，或读卡位置异常，请打开读卡器诊断核对 12 扇区 0 块原始数据',
          toHex(infoBlock),
        );
      }

      const nameBlock = options.withName === false ? undefined : await transport.readAt(SECTOR.MAIN_BAK, 0, 0, BLOCK_SIZE);
      const extraBlock = await transport.readAt(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
      let mainBlock: Uint8Array | undefined;
      let smallBlock: Uint8Array | undefined;
      if (options.withBalance !== false) {
        mainBlock = await transport.readAt(SECTOR.MAIN, 2, 0, BLOCK_SIZE);
        if (this.snapshot.config.useSmallAccount) {
          smallBlock = await transport.readAt(SECTOR.SMALL, 0, 0, BLOCK_SIZE);
        }
      }

      await transport.beep(1, true);
      return buildIcCardInfo({
        uid: uid.value,
        uidHex: uid.hex,
        infoBlock,
        nameBlock,
        extraBlock,
        mainBlock,
        smallBlock,
        elapsedMs: Date.now() - started,
      });
    } finally {
      this.setStatus(this.snapshot.device ? 'connected' : 'idle');
    }
  }

  /**
   * 原始帧收发（诊断面板用）。
   * 输入可写「命令+数据」的十六进制（如 02 = 读序列号），也可写整帧（以 01 开头）。
   * 用于现场判断「通路到底通不通」：能回帧说明发送参数正确，问题在业务层；回不了就是报表长度/ID 不对。
   */
  async rawExchange(hexText: string): Promise<{ sent: string; received: string; data: string }> {
    const driver = this.driver;
    if (!driver) throw new CardReaderError('NOT_CONNECTED', '尚未连接读卡器');
    const bytes = fromHex(hexText);
    if (bytes.length === 0) throw new CardReaderError('BAD_FRAME', '请输入十六进制，例如 02 表示读序列号');
    const frame = bytes[0] === SOH ? new Uint8Array(bytes) : buildFrame(bytes);
    const raw = await driver.transceive(frame, 1500);
    return {
      sent: toHex(frame),
      received: toHex(raw),
      data: toHex(raw.subarray(3, Math.max(raw.length - 1, 3))),
    };
  }

  /** 清空发送策略锁定，重新探测报表长度（换了读卡器/固件后使用） */
  resetStrategy(): void {
    this.driver?.resetStrategy();
  }

  /** 读任意块，诊断面板使用 */
  async readRaw(sector: number, block: number, addr = 0, len = BLOCK_SIZE): Promise<Uint8Array> {
    const transport = this.requireTransport();
    return transport.readAt(sector, block, addr, len);
  }

  /* ------------------------------------------------------------------ 写卡 */

  /**
   * 写卡。字段缺省即「不动」；写卡号时会清空 12/1、13/1（与 CS fnWCard 一致）。
   * 写后统一回读校验，返回逐步明细。
   */
  async writeCard(request: CardWriteRequest, options: { expectCardNo?: string } = {}): Promise<CardWriteResult> {
    const transport = this.requireTransport();
    const config = this.snapshot.config;
    const steps: CardWriteStep[] = [];
    const push = (step: string, ok: boolean, detail?: string) => {
      steps.push({ step, ok, detail });
      if (!ok) throw new CardReaderError('VERIFY_FAILED', `${step}失败${detail ? `：${detail}` : ''}`);
    };

    this.setStatus('busy');
    try {
      const uid = await transport.waitCard();
      await transport.ensureKey();

      // 先读卡信息块：无论这次写哪些字段，都先用卡号把「卡」认准，避免拿错卡写坏别人余额
      const baseInfoBlock = await transport.readAt(SECTOR.MAIN, 0, 0, BLOCK_SIZE);
      const baseInfo = decodeCardInfoBlock(baseInfoBlock);
      if (options.expectCardNo && baseInfo.cardNo && baseInfo.cardNo !== options.expectCardNo) {
        throw new CardReaderError(
          'CARD_NO_MISMATCH',
          `卡片不符：业务卡号为 ${options.expectCardNo}，当前卡片卡号为 ${baseInfo.cardNo}`,
        );
      }

      const touchesInfo =
        request.cardNo !== undefined ||
        request.cardTypeNo !== undefined ||
        request.password !== undefined ||
        request.compCode !== undefined;

      if (touchesInfo) {
        const base = baseInfoBlock;
        const before = baseInfo;
        if (before.cardNo && request.cardNo && before.cardNo !== request.cardNo) {
          throw new CardReaderError(
            'CARD_NOT_BLANK',
            `该卡已写入卡号 ${before.cardNo}，不能改写成 ${request.cardNo}；换卡请使用新卡`,
          );
        }

        const password = request.password === undefined ? undefined : normalizeCardPassword(request.password);
        const block = encodeCardInfoBlock(base, {
          cardNo: request.cardNo !== undefined ? assertCardNo(request.cardNo) : undefined,
          cardTypeNo: request.cardTypeNo,
          password,
          compCode: request.compCode,
        });
        await transport.setRead(SECTOR.MAIN, 0, 0, BLOCK_SIZE);
        await transport.writeBlock(block);
        push('写卡信息块（12 扇区 0 块）', true);

        // 与 CS 一致：不写姓名时同步 13/0 备份，写姓名时由姓名步骤单独写 13/0
        if (!config.writePersonName) {
          await transport.setRead(SECTOR.MAIN_BAK, 0, 0, BLOCK_SIZE);
          await transport.writeBlock(block);
          push('写卡信息备份块（13 扇区 0 块）', true);
        }

        if (request.cardNo !== undefined) {
          const cleared = new Uint8Array(BLOCK_SIZE).fill(0);
          cleared[BLOCK_SIZE - 1] = 0xff;
          await transport.setRead(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
          await transport.writeBlock(cleared);
          await transport.setRead(SECTOR.MAIN_BAK, 1, 0, BLOCK_SIZE);
          await transport.writeBlock(cleared);
          push('清空扩展块（12/1、13/1）', true);
        }
      }

      if (request.mainBalance !== undefined) {
        await this.writeAmount(transport, SECTOR.MAIN, 2, request.mainBalance, SECTOR.MAIN_BAK, 2);
        push('写主账户金额（12/2、13/2）', true);
      }

      if (request.smallBalance !== undefined) {
        if (!config.useSmallAccount) {
          push('写小账户金额', false, '系统参数已关闭小账户（Card.Reader.UseSmallAccount=0）');
        }
        await this.writeAmount(transport, SECTOR.SMALL, 0, request.smallBalance, SECTOR.SMALL_BAK, 0);
        push('写小账户金额（11/0、14/0）', true);
      }

      if (request.personName !== undefined) {
        if (!config.writePersonName) {
          push('写人员姓名', false, '系统参数未开启姓名写卡（Card.Reader.WritePersonName=0）');
        }
        const nameBytes = encodePersonName(request.personName);
        const base = await transport.readAt(SECTOR.MAIN_BAK, 0, 0, BLOCK_SIZE);
        base.set(nameBytes, 0);
        await transport.setRead(SECTOR.MAIN_BAK, 0, 0, BLOCK_SIZE);
        await transport.writeBlock(base);
        push('写人员姓名（13 扇区 0 块）', true);
      }

      const card = await this.verifyAfterWrite(transport, request, options);
      await transport.beep(2, true);
      return { ok: true, steps, card, uid: String(uid.value) };
    } catch (error) {
      if (error instanceof CardReaderError) throw error;
      throw new CardReaderError('UNKNOWN', error instanceof Error ? error.message : '写卡失败', String(error));
    } finally {
      this.setStatus(this.snapshot.device ? 'connected' : 'idle');
    }
  }

  /** 只改金额（充值 / 取款 / 转账）：等价 CS fnWCardMainFund */
  async writeBalance(amounts: { main?: number; small?: number }, options: { expectCardNo?: string } = {}): Promise<CardWriteResult> {
    return this.writeCard({ mainBalance: amounts.main, smallBalance: amounts.small }, options);
  }

  /** 只改姓名 */
  async writePersonName(name: string, options: { expectCardNo?: string } = {}): Promise<CardWriteResult> {
    return this.writeCard({ personName: name }, options);
  }

  /** 写订餐标记：等价 CS fnRWCard_DC（add / remove） */
  async writeDcOrder(
    date: number,
    meal: number,
    mode: 'add' | 'remove',
    options: { expectCardNo?: string } = {},
  ): Promise<CardWriteResult> {
    const transport = this.requireTransport();
    const steps: CardWriteStep[] = [];
    if (!Number.isInteger(date) || date < 1 || date > 31) {
      throw new CardReaderError('UNKNOWN', '订餐日期必须为 1~31');
    }
    if (!Number.isInteger(meal) || meal < 0 || meal > 7) {
      throw new CardReaderError('UNKNOWN', '订餐餐次必须为 0~7（0 表示第 1 餐）');
    }

    this.setStatus('busy');
    try {
      const uid = await transport.waitCard();
      await transport.ensureKey();
      if (options.expectCardNo) {
        const info = decodeCardInfoBlock(await transport.readAt(SECTOR.MAIN, 0, 0, BLOCK_SIZE));
        if (info.cardNo && info.cardNo !== options.expectCardNo) {
          throw new CardReaderError('CARD_NO_MISMATCH', `卡片不符：业务卡号 ${options.expectCardNo}，卡内卡号 ${info.cardNo}`);
        }
      }

      const block = await transport.readAt(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
      const next = applyDcOrder(block, date, meal, mode);
      await transport.setRead(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
      await transport.writeBlock(next);
      steps.push({ step: `${mode === 'add' ? '写入' : '删除'}订餐标记（12/1）`, ok: true });

      await transport.setRead(SECTOR.MAIN_BAK, 1, 0, BLOCK_SIZE);
      await transport.writeBlock(next);
      steps.push({ step: '写订餐备份块（13/1）', ok: true });

      const readBack = await transport.readAt(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
      const same = readBack.every((value, index) => value === next[index]);
      if (!same) throw new CardReaderError('VERIFY_FAILED', '订餐标记回读校验失败，请重新刷卡');
      await transport.beep(2, true);

      return { ok: true, steps, uid: String(uid.value) };
    } finally {
      this.setStatus(this.snapshot.device ? 'connected' : 'idle');
    }
  }

  /** 蜂鸣提示 */
  async beep(times = 1, led = true): Promise<void> {
    const transport = this.requireTransport();
    await transport.beep(times, led);
  }

  /**
   * 写金额到主/备份块，写后回读校验（CS fnWriteFund 会重试 3 次，这里每块试 2 轮、每轮两条路径）。
   *
   * 两条路径的原因：接口文档的「写金额」命令（0x05）在部分固件上只认当前位置的长度参数，
   * 早先这里照抄了读金额的 `len=4`，固件按 4 字节处理、命令照样回 ACK 但数据不落盘，
   * 回读仍是旧值（现场表现：应为 1982.00、读回 9996.00，原始字节与写卡前完全一致）。
   * 因此先用 0x05（位置长度必须是整块 16），不生效再用写块命令直接覆盖标准 MIFARE 值块 ——
   * 12/0 一直用的就是写块命令，真机上已验证可用。
   */
  private async writeAmount(
    transport: Mfrc500Transport,
    sector: number,
    block: number,
    yuan: number,
    bakSector: number,
    bakBlock: number,
  ): Promise<void> {
    const cents = yuanToCents(yuan);
    if (!Number.isFinite(cents)) throw new CardReaderError('UNKNOWN', '金额不是有效数字');
    if (cents < 0) throw new CardReaderError('UNKNOWN', '金额不能为负数');
    if (cents > MAX_CENTS) throw new CardReaderError('UNKNOWN', `金额超出卡内上限 ${(MAX_CENTS / 100).toFixed(2)} 元`);

    const targets: Array<[number, number]> = [
      [sector, block],
      [bakSector, bakBlock],
    ];

    for (const [targetSector, targetBlock] of targets) {
      const addr = targetSector * 4 + targetBlock;
      const trace: string[] = [];
      let verified = false;
      let lastRaw = '';
      let lastAmount = 0;

      for (let attempt = 0; attempt < 2 && !verified; attempt += 1) {
        // 路径 1：写金额命令（0x05），位置长度取整块，不能取 4
        await transport.setRead(targetSector, targetBlock, 0, BLOCK_SIZE);
        try {
          await transport.writeValue(cents);
        } catch (error) {
          trace.push(`写金额命令：${error instanceof Error ? error.message : String(error)}`);
        }
        await sleep(40);

        let decoded = decodeAmountBlock(await transport.readAt(targetSector, targetBlock, 0, BLOCK_SIZE));
        lastRaw = decoded.raw;
        lastAmount = decoded.amount;
        if (decoded.cents === cents) {
          verified = true;
          break;
        }
        trace.push(`第 ${attempt + 1} 轮写金额后读回 ${decoded.amount.toFixed(2)}`);

        // 路径 2：直接写标准 MIFARE 值块（与抓帧格式一致）
        await transport.setRead(targetSector, targetBlock, 0, BLOCK_SIZE);
        try {
          await transport.writeBlock(encodeValueBlock(cents, addr));
        } catch (error) {
          trace.push(`写值块：${error instanceof Error ? error.message : String(error)}`);
        }
        await sleep(40);

        decoded = decodeAmountBlock(await transport.readAt(targetSector, targetBlock, 0, BLOCK_SIZE));
        lastRaw = decoded.raw;
        lastAmount = decoded.amount;
        if (decoded.cents === cents) {
          verified = true;
          break;
        }
        trace.push(`第 ${attempt + 1} 轮写值块后读回 ${decoded.amount.toFixed(2)}`);
      }

      if (!verified) {
        throw new CardReaderError(
          'VERIFY_FAILED',
          `金额写入校验失败（扇区 ${targetSector} 块 ${targetBlock}）：应为 ${(cents / 100).toFixed(2)}，` +
            `读回 ${lastAmount.toFixed(2)}（原始 ${lastRaw}）。已尝试：${trace.join('；')}。` +
            '若该卡曾被别的系统写保护，请先用 CS 客户端确认这张卡能否改写金额',
        );
      }
    }
  }

  /** 写后整体回读，核对关键字段 */
  private async verifyAfterWrite(
    transport: Mfrc500Transport,
    request: CardWriteRequest,
    options: { expectCardNo?: string },
  ): Promise<IcCardInfo> {
    const uid = await transport.readSerial();
    const infoBlock = await transport.readAt(SECTOR.MAIN, 0, 0, BLOCK_SIZE);
    const info = decodeCardInfoBlock(infoBlock);
    const problems: string[] = [];

    if (!info.checksumOk) problems.push('卡信息块校验反不自洽');
    if (request.cardNo !== undefined && info.cardNo !== request.cardNo) {
      problems.push(`卡号应为 ${request.cardNo}，读回 ${info.cardNo || '(空)'}`);
    }
    const expectCardNo = request.cardNo ?? options.expectCardNo;
    if (expectCardNo && info.cardNo !== expectCardNo) {
      problems.push(`卡号应为 ${expectCardNo}，读回 ${info.cardNo || '(空)'}`);
    }
    if (request.cardTypeNo !== undefined && info.cardTypeNo !== request.cardTypeNo) {
      problems.push(`帐户类别应为 ${request.cardTypeNo}，读回 ${info.cardTypeNo}`);
    }
    if (request.compCode !== undefined && info.compCode !== request.compCode) {
      problems.push(`公司代码应为 ${request.compCode}，读回 ${info.compCode}`);
    }

    const nameBlock = await transport.readAt(SECTOR.MAIN_BAK, 0, 0, BLOCK_SIZE);
    const extraBlock = await transport.readAt(SECTOR.MAIN, 1, 0, BLOCK_SIZE);
    const mainBlock = await transport.readAt(SECTOR.MAIN, 2, 0, BLOCK_SIZE);
    const smallBlock = this.snapshot.config.useSmallAccount
      ? await transport.readAt(SECTOR.SMALL, 0, 0, BLOCK_SIZE)
      : undefined;

    if (request.mainBalance !== undefined) {
      const readBack = decodeAmountBlock(mainBlock);
      if (readBack.cents !== yuanToCents(request.mainBalance)) {
        problems.push(`主账户应为 ${request.mainBalance.toFixed(2)}，读回 ${readBack.amount.toFixed(2)}`);
      }
    }
    if (request.smallBalance !== undefined && smallBlock) {
      const readBack = decodeAmountBlock(smallBlock);
      if (readBack.cents !== yuanToCents(request.smallBalance)) {
        problems.push(`小账户应为 ${request.smallBalance.toFixed(2)}，读回 ${readBack.amount.toFixed(2)}`);
      }
    }

    const card = buildIcCardInfo({
      uid: uid.value,
      uidHex: uid.hex,
      infoBlock,
      nameBlock,
      extraBlock,
      mainBlock,
      smallBlock,
      elapsedMs: 0,
    });

    if (problems.length > 0) {
      throw new CardReaderError('VERIFY_FAILED', `写卡回读校验未通过：${problems.join('；')}`, JSON.stringify(card.raw));
    }
    return card;
  }
}

export const cardReader = new CardReaderService();

export type { CardReaderService };
