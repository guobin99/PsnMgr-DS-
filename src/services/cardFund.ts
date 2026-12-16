import { ApiError, blobClient as client, request } from '@/services/http';
import type { PagedResult } from '@/types/system';
import type {
  CardFundPasswordPayload,
  CardFundPasswordResult,
  CardFundRecordDetail,
  CardFundRecordQuery,
  CardFundRecordRow,
  CardPayOrderDetail,
  CardPayOrderNotePayload,
  CardPayOrderNoteResult,
  CardPayOrderNoteRow,
  CardPayOrderPage,
  CardPayOrderQuery,
  CardPayOrderSummary,
  CardRechargeContext,
  CardRechargePayload,
  CardRechargeResult,
  CardSubsidyBatchDetail,
  CardSubsidyBatchRow,
  CardSubsidyClearPayload,
  CardSubsidyClearResult,
  CardSubsidyCollectPayload,
  CardSubsidyCollectResult,
  CardSubsidyCreateResult,
  CardSubsidyPreviewPayload,
  CardSubsidyPreviewResult,
  CardSubsidyReverseResult,
  CardSubsidyRevokeResult,
  CardSubsidyRunResult,
  CardTransferContext,
  CardTransferPayload,
  CardTransferResult,
  CardWithdrawContext,
  CardWithdrawPayload,
  CardWithdrawResult,
} from '@/types/cardFund';

/* ---------------- 通用下载 ---------------- */

async function download(url: string, params: Record<string, unknown> | undefined, fallbackName: string) {
  const response = await client.get(url, { params, responseType: 'blob' });
  const blob = response.data as Blob;
  if (blob.type && blob.type.includes('application/json')) {
    const text = await blob.text();
    let message = '导出失败，请稍后重试';
    try {
      const body = JSON.parse(text) as { message?: string; Message?: string; MessageDetail?: string };
      if (body?.message || body?.Message) message = body.message || body.Message || message;
    } catch {
      /* 使用兜底提示 */
    }
    throw new ApiError(message, { kind: 'server' });
  }
  const disposition = String(response.headers['content-disposition'] ?? '');
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  let fileName = fallbackName;
  if (encoded?.[1]) fileName = decodeURIComponent(encoded[1].replace(/"/g, ''));
  else if (plain?.[1]) fileName = decodeURIComponent(plain[1]);

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

/* ---------------- 充值存款 ---------------- */

/** 读卡或选人后的充值上下文；personId 与 cardNo 二者其一即可 */
export function fetchRechargeContext(params: { personId?: number; cardNo?: string }): Promise<CardRechargeContext> {
  return request<CardRechargeContext>({ url: '/card/recharges/context', method: 'get', params });
}

export function submitRecharge(payload: CardRechargePayload): Promise<CardRechargeResult> {
  return request<CardRechargeResult>({ url: '/card/recharges', method: 'post', data: payload });
}

export function fetchRechargeRecords(query: CardFundRecordQuery): Promise<PagedResult<CardFundRecordRow>> {
  return request<PagedResult<CardFundRecordRow>>({ url: '/card/recharges/records', method: 'get', params: query });
}

export function fetchRechargeRecord(id: number): Promise<CardFundRecordDetail> {
  return request<CardFundRecordDetail>({ url: `/card/recharges/records/${id}`, method: 'get' });
}

/* ---------------- 用户取款 ---------------- */

export function fetchWithdrawContext(params: { personId?: number; cardNo?: string }): Promise<CardWithdrawContext> {
  return request<CardWithdrawContext>({ url: '/card/withdraws/context', method: 'get', params });
}

/** 帐户密码单独校验，失败提示剩余次数；密码只用于比较，不落库、不写日志 */
export function verifyWithdrawPassword(payload: CardFundPasswordPayload): Promise<CardFundPasswordResult> {
  return request<CardFundPasswordResult>({ url: '/card/withdraws/verify-password', method: 'post', data: payload });
}

export function submitWithdraw(payload: CardWithdrawPayload): Promise<CardWithdrawResult> {
  return request<CardWithdrawResult>({ url: '/card/withdraws', method: 'post', data: payload });
}

export function fetchWithdrawRecords(query: CardFundRecordQuery): Promise<PagedResult<CardFundRecordRow>> {
  return request<PagedResult<CardFundRecordRow>>({ url: '/card/withdraws/records', method: 'get', params: query });
}

export function fetchWithdrawRecord(id: number): Promise<CardFundRecordDetail> {
  return request<CardFundRecordDetail>({ url: `/card/withdraws/records/${id}`, method: 'get' });
}

/* ---------------- 小金额转账 ---------------- */

export function fetchTransferContext(params: { personId?: number; cardNo?: string }): Promise<CardTransferContext> {
  return request<CardTransferContext>({ url: '/card/transfers/context', method: 'get', params });
}

export function submitTransfer(payload: CardTransferPayload): Promise<CardTransferResult> {
  return request<CardTransferResult>({ url: '/card/transfers', method: 'post', data: payload });
}

export function fetchTransferRecords(query: CardFundRecordQuery): Promise<PagedResult<CardFundRecordRow>> {
  return request<PagedResult<CardFundRecordRow>>({ url: '/card/transfers/records', method: 'get', params: query });
}

export function fetchTransferRecord(id: number): Promise<CardFundRecordDetail> {
  return request<CardFundRecordDetail>({ url: `/card/transfers/records/${id}`, method: 'get' });
}

/* ---------------- 补贴发放 ---------------- */

/** 预览发放范围与金额，只读不落库，只回传前 50 人 */
export function previewSubsidy(payload: CardSubsidyPreviewPayload): Promise<CardSubsidyPreviewResult> {
  return request<CardSubsidyPreviewResult>({ url: '/card/subsidies/preview', method: 'post', data: payload });
}

/** 生成批次与名单，只写 BS_SubsidyBatch / BS_SubsidyBatchItem，不写资金表 */
export function createSubsidyBatch(payload: CardSubsidyPreviewPayload): Promise<CardSubsidyCreateResult> {
  return request<CardSubsidyCreateResult>({ url: '/card/subsidies/batches', method: 'post', data: payload });
}

export function runSubsidyBatch(batchNo: string): Promise<CardSubsidyRunResult> {
  return request<CardSubsidyRunResult>({
    url: `/card/subsidies/batches/${encodeURIComponent(batchNo)}/run`,
    method: 'post',
  });
}

/** 冲正：按成功明细写反向流水，不删原记录 */
export function reverseSubsidyBatch(batchNo: string, reason?: string): Promise<CardSubsidyReverseResult> {
  return request<CardSubsidyReverseResult>({
    url: `/card/subsidies/batches/${encodeURIComponent(batchNo)}/reverse`,
    method: 'post',
    data: { Reason: reason },
  });
}

export function fetchSubsidyBatches(query: {
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}): Promise<PagedResult<CardSubsidyBatchRow>> {
  return request<PagedResult<CardSubsidyBatchRow>>({ url: '/card/subsidies/batches', method: 'get', params: query });
}

export function fetchSubsidyBatch(batchNo: string): Promise<CardSubsidyBatchDetail> {
  return request<CardSubsidyBatchDetail>({
    url: `/card/subsidies/batches/${encodeURIComponent(batchNo)}`,
    method: 'get',
  });
}

/** 领取登记：Amount 不传时领取全部补贴余额 */
export function collectSubsidy(payload: CardSubsidyCollectPayload): Promise<CardSubsidyCollectResult> {
  return request<CardSubsidyCollectResult>({ url: '/card/subsidies/collect', method: 'post', data: payload });
}

export function revokeSubsidyCollect(id: number, reason?: string): Promise<CardSubsidyRevokeResult> {
  return request<CardSubsidyRevokeResult>({
    url: `/card/subsidies/collect/${id}/revoke`,
    method: 'post',
    data: { Reason: reason },
  });
}

/** 补贴清理：调用 CS 存储过程 SF_PD_ClearSubsidy，不可逆 */
export function clearSubsidy(payload: CardSubsidyClearPayload): Promise<CardSubsidyClearResult> {
  return request<CardSubsidyClearResult>({ url: '/card/subsidies/clear', method: 'post', data: payload });
}

/* ---------------- 支付订单与日志 ---------------- */

export function fetchPayOrders(query: CardPayOrderQuery): Promise<CardPayOrderPage> {
  return request<CardPayOrderPage>({ url: '/card/pay-orders', method: 'get', params: query });
}

export function fetchPayOrderSummary(params: { dateFrom?: string; dateTo?: string }): Promise<CardPayOrderSummary> {
  return request<CardPayOrderSummary>({ url: '/card/pay-orders/summary', method: 'get', params });
}

export function exportPayOrders(query: CardPayOrderQuery): Promise<void> {
  const fileName = `支付订单_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.csv`;
  return download('/card/pay-orders/export', query as Record<string, unknown>, fileName);
}

export function fetchPayOrder(idKey: number, source?: string | null): Promise<CardPayOrderDetail> {
  return request<CardPayOrderDetail>({
    url: `/card/pay-orders/${idKey}`,
    method: 'get',
    params: source ? { source } : undefined,
  });
}

export function fetchPayOrderNotes(idKey: number, source?: string | null): Promise<CardPayOrderNoteRow[]> {
  return request<CardPayOrderNoteRow[]>({
    url: `/card/pay-orders/${idKey}/notes`,
    method: 'get',
    params: source ? { source } : undefined,
  });
}

/** 人工对账标记：只追加，不改写 XF_PayRecord.Pay_state */
export function addPayOrderNote(
  idKey: number,
  payload: CardPayOrderNotePayload,
  source?: string | null,
): Promise<CardPayOrderNoteResult> {
  return request<CardPayOrderNoteResult>({
    url: `/card/pay-orders/${idKey}/notes`,
    method: 'post',
    data: payload,
    params: source ? { source } : undefined,
  });
}
