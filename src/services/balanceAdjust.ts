/**
 * 余额校准交互：库内 Card_Balance 为唯一理论基准，
 * 校准单须双人复核（Admin 可自审），库内为负时卡写 0、差额挂账，后续充值优先冲抵。
 */
import { request } from './http';

const BASE = '/card/balance-adjust';

export interface BalanceAdjustPreview {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  isIcCard: boolean;
  canWrite: boolean;
  reason?: string | null;
  cardRead: number;
  cardBalance: number;
  icBalance: number;
  smallBalance: number;
  writeBalance: number;
  arrearsFund: number;
  existingArrears: number;
  needsArrears: boolean;
  requireWritten: boolean;
  /** 校准基准：CARD_BALANCE=以库为准 / CARD_READ=以卡为准 */
  basis: 'CARD_BALANCE' | 'CARD_READ';
  /** 以卡为准时库内将对齐到的目标值 */
  targetBalance: number;
  /** 以卡为准时库内调整额 = targetBalance - cardBalance */
  adjustAmount: number;
  /** 以卡为准时需一并结清的挂账合计 */
  settleArrears: number;
}

export interface BalanceArrearsRow {
  idKey: number;
  personId: number;
  cardNo?: string | null;
  arrearsFund: number;
  settledFund: number;
  balanceFund: number;
  status: number;
  sourceBalance: number;
  writtenBalance: number;
  adjustLogId: number;
  reason?: string | null;
  remark?: string | null;
  opUser?: string | null;
  opTime?: string | null;
  settleTime?: string | null;
}

export interface BalanceAdjustOrder {
  idKey: number;
  personId: number;
  cardNo?: string | null;
  basis?: string | null;
  cardRead: number;
  cardBalance: number;
  writeBalance?: number | null;
  arrearsFund: number;
  reason?: string | null;
  status: number;
  applyUser?: string | null;
  applyTime?: string | null;
  approveUser?: string | null;
  approveTime?: string | null;
  approveRemark?: string | null;
  executeTime?: string | null;
  arrearsId: number;
  requestNo?: string | null;
}

export const ADJUST_STATUS_LABEL: Record<number, string> = {
  0: '待复核',
  1: '已通过',
  2: '已执行',
  3: '已驳回',
};

export type AdjustBasis = 'CARD_BALANCE' | 'CARD_READ';

/** 按人员取三方值试算 */
export function previewAdjust(personId: number, cardRead?: number, basis?: AdjustBasis): Promise<BalanceAdjustPreview> {
  return request<BalanceAdjustPreview>({
    url: `${BASE}/preview`,
    method: 'GET',
    params: { personId, cardRead, basis },
  });
}

/** 带读卡快照试算（服务端重算库内值） */
export function previewAdjustByCard(payload: {
  personId: number;
  cardNo?: string;
  cardRead?: number;
  basis?: AdjustBasis;
}): Promise<BalanceAdjustPreview> {
  return request<BalanceAdjustPreview>({ url: `${BASE}/preview`, method: 'POST', data: payload });
}

/** 挂账列表 */
export function fetchArrears(params?: {
  personId?: number;
  status?: number;
}): Promise<BalanceArrearsRow[]> {
  return request<BalanceArrearsRow[]>({ url: `${BASE}/arrears`, method: 'GET', params });
}

/** 校准单列表 */
export function fetchAdjustOrders(params?: {
  status?: number;
  page?: number;
  pageSize?: number;
}): Promise<{ total: number; page: number; pageSize: number; items: BalanceAdjustOrder[] }> {
  return request({ url: `${BASE}/orders`, method: 'GET', params });
}

/** 提交校准申请 */
export function applyAdjust(payload: {
  personId: number;
  cardNo?: string;
  cardRead?: number;
  basis?: AdjustBasis;
  reason: string;
  requestNo?: string;
}): Promise<{ idKey: number; status: number; message?: string; idempotent?: boolean }> {
  return request({ url: `${BASE}/orders`, method: 'POST', data: payload });
}

/** 复核（通过/驳回）；Admin 可复核本人提交的单 */
export function decideAdjust(
  idKey: number,
  payload: { approved: boolean; approveRemark?: string },
): Promise<{ idKey: number; status: number; message?: string }> {
  return request({ url: `${BASE}/orders/${idKey}/decision`, method: 'POST', data: payload });
}

/** 执行校准 */
export function executeAdjust(
  idKey: number,
  payload: { cardWritten: boolean; writeCardNo?: string },
): Promise<{
  idKey: number;
  logId: number;
  arrearsId: number;
  writeBalance?: number | null;
  cardBalance: number;
  arrearsFund: number;
  message?: string;
  idempotent?: boolean;
}> {
  return request({ url: `${BASE}/orders/${idKey}/execute`, method: 'POST', data: payload });
}
