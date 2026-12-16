/**
 * 读写卡相关的后端交互。
 *
 * 后端只做三件事，硬件操作全部在前端完成：
 *   1. 下发读卡器参数（VID/PID、公司代码、是否写姓名等），避免前端硬编码；
 *   2. 写卡前校验卡号与账户是否匹配（防止拿错卡、写坏他人余额）；
 *   3. 写卡后留审计（谁、什么时候、给哪张卡、写了什么、原始帧快照）。
 */

import { request } from './http';
import { cardReader } from './cardReader';
import type { CardReaderConfig, CardWriteStep, IcCardInfo } from './cardReader';

/** 服务端下发的读卡器参数 */
export interface ReaderOptionsResponse {
  enabled?: boolean;
  vendorId?: number;
  productId?: number;
  compCode?: number;
  writePersonName?: boolean;
  useSmallAccount?: boolean;
  syncCardPassword?: boolean;
  requireCardWritten?: boolean;
  requireChecksum?: boolean;
  ackTimeoutMs?: number;
  cardTimeoutMs?: number;
  /** 账户信息设置登记的卡类型（ST_CardInfo.Card_Type） */
  cardType?: string | null;
  /** 是否 IC 卡；false 时读卡只读序列号，且不做写卡 */
  isIcCard?: boolean;
  /** ID 卡号长度（CS 的 IDCardLen：6/8/10），ID 卡序列号→卡号的换算依据 */
  idCardLen?: number;
}

/** 写卡前校验结果 */
export interface CardVerifyResponse {
  cardNo: string;
  personId?: number;
  personName?: string;
  personNo?: string;
  cardState?: number;
  cardStateText?: string;
  isIcCard: boolean;
  balance: number;
  smallBalance: number;
  icBalance: number;
  /** 未结清挂账合计：卡内 + 挂账 == 库内 时不视为不一致 */
  arrearsFund?: number;
  canWrite: boolean;
  reason?: string;
}

export type CardWriteScene = 'READ' | 'ISSUE' | 'CHANGE' | 'RECHARGE' | 'WITHDRAW' | 'TRANSFER' | 'PASSWORD' | 'DCORDER' | 'BIND' | 'CORRECTION' | 'REVERSAL' | 'BALANCE_ADJUST' | 'MANUAL_CONSUME';

/** 取读卡器参数 */
export function fetchReaderOptions(): Promise<ReaderOptionsResponse> {
  return request<ReaderOptionsResponse>({ url: '/card/reader/options', method: 'GET' });
}

/** 写卡前校验：卡号是否存在、状态是否可写、卡内与库内余额差异 */
export function verifyCardForWrite(payload: { cardNo: string; scene: CardWriteScene }): Promise<CardVerifyResponse> {
  return request<CardVerifyResponse>({ url: '/card/reader/verify', method: 'POST', data: payload });
}

/** 写卡审计上报（失败不影响业务，只记日志） */
export function reportCardWrite(payload: {
  cardNo?: string;
  personId?: number;
  uid?: string;
  scene: CardWriteScene;
  success: boolean;
  steps: CardWriteStep[];
  card?: IcCardInfo;
  requestNo?: string;
  remark?: string;
}): Promise<void> {
  return request<void>({ url: '/card/reader/audit', method: 'POST', data: payload });
}

let bootstrapped = false;

/**
 * 页面启动时调用一次：拉参数 + 静默重连已授权设备。
 * 演示模式（VITE_DEMO_MODE=true）直接接管内存卡，保证无硬件也能演示完整流程。
 */
export async function bootstrapCardReader(): Promise<void> {
  if (bootstrapped) return;
  bootstrapped = true;

  const demo = import.meta.env.VITE_DEMO_MODE === 'true';
  try {
    const options = await fetchReaderOptions();
    const config: Partial<CardReaderConfig> = {};
    if (options.enabled !== undefined) config.enabled = options.enabled;
    if (options.vendorId) config.vendorId = options.vendorId;
    if (options.productId) config.productId = options.productId;
    if (options.compCode !== undefined) config.compCode = options.compCode;
    if (options.writePersonName !== undefined) config.writePersonName = options.writePersonName;
    if (options.useSmallAccount !== undefined) config.useSmallAccount = options.useSmallAccount;
    if (options.syncCardPassword !== undefined) config.syncCardPassword = options.syncCardPassword;
    if (options.requireCardWritten !== undefined) config.requireCardWritten = options.requireCardWritten;
    if (options.requireChecksum !== undefined) config.requireChecksum = options.requireChecksum;
    if (options.ackTimeoutMs) config.ackTimeoutMs = options.ackTimeoutMs;
    if (options.cardTimeoutMs) config.cardTimeoutMs = options.cardTimeoutMs;
    // 卡类型决定读卡口径：IC 卡读 12 扇区取逻辑卡号，ID 卡只读序列号当卡号
    if (options.cardType !== undefined && options.cardType !== null) config.cardType = options.cardType;
    if (options.isIcCard !== undefined) config.isIcCard = options.isIcCard;
    if (options.idCardLen) config.idCardLen = options.idCardLen;
    cardReader.applyConfig(config);
  } catch {
    // 后端不可用（演示/离线）时保持默认参数，不阻塞页面
  }

  if (demo) {
    if (!cardReader.isReady) await cardReader.useMockCard();
    return;
  }
  await cardReader.reconnect();
}
