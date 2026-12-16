import { blobClient, request } from '@/services/http';
import type {
  ConsumeCorrectionCandidatePage,
  ConsumeCorrectionPreview,
  ConsumeCorrectionRequest,
  ConsumeCorrectionResult,
  ConsumeExceptHandleRequest,
  ConsumeExceptPage,
  ConsumeFlowDetail,
  ConsumeFlowDetailRow,
  ConsumeFlowPage,
  ConsumeFlowSummary,
  ConsumeImportBatchPage,
  ConsumeImportConfirmRequest,
  ConsumeImportConfirmResult,
  ConsumeImportItemPage,
  ConsumeImportParseResult,
  ConsumeImportUploadResult,
  ConsumeManualOptions,
  ConsumeManualPreview,
  ConsumeManualRecordPage,
  ConsumeManualRequest,
  ConsumeManualRevokePreview,
  ConsumeManualRevokeRequest,
  ConsumeRecordQuery,
  ConsumeReversalActionResult,
  ConsumeReversalDecisionRequest,
  ConsumeReversalDetail,
  ConsumeReversalExecuteRequest,
  ConsumeReversalPage,
  ConsumeReversalRequest,
  ConsumeTraceRow,
} from '@/types/consume-biz';

/**
 * 消费管理「业务处理」服务层（菜单 900221–900225，30 个接口）。
 *
 * 只做路径与参数的薄封装：可纠错判定、余额校验、审批合规性全部在后端，
 * 页面拿到错误码直接展示 message（两套后端返回同一套 40001/40302/40901… 错误码）。
 */
const BASE = '/consume';

/** 写动作统一带 X-Trace-Id（文档 9.3）：后端据此做幂等回放，重复提交返回首次结果而不重复扣钱 */
function traceHeaders() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 10).toUpperCase();
  return { 'X-Trace-Id': `WEB${stamp}${random}`.slice(0, 40) };
}

/** 查询条件里的空值不发给后端，避免把 '' 当成过滤条件 */
function clean<T extends object>(params?: T) {
  if (!params) return undefined;
  const source = params as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  Object.keys(source).forEach((key) => {
    const value = source[key];
    if (value === undefined || value === null || value === '') return;
    result[key] = value;
  });
  return result;
}

/**
 * 后端 [FromBody] 用 System.Text.Json，只接受 ISO 8601 日期；
 * 列表走 GET query string（模型绑定可解析空格），导出走 POST body 必须先规范化，
 * 否则 "YYYY-MM-DD HH:mm:ss" 会反序列化失败并返回 400。
 */
function normalizeDateStrings(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const source = data as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  Object.keys(source).forEach((key) => {
    const value = source[key];
    result[key] = typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? value.replace(' ', 'T')
      : value;
  });
  return result;
}

/** 解析后端错误体：兼容 Api 信封(message) 与 ValidationProblemDetails(errors) */
function readExportError(text: string, fallback: string): string {
  try {
    const body = JSON.parse(text) as {
      message?: string;
      Message?: string;
      MessageDetail?: string;
      title?: string;
      errors?: Record<string, string[]>;
    };
    if (body?.message) return body.message;
    if (body?.Message) return body.Message;
    if (body?.MessageDetail) return body.MessageDetail;
    if (body?.errors) {
      for (const values of Object.values(body.errors)) {
        if (Array.isArray(values) && values.length) return values[0];
      }
    }
    if (body?.title) return body.title;
  } catch {
    /* 非 JSON 错误体，保留兜底提示 */
  }
  return fallback;
}

/** 导出统一走 POST + blob（条件多，避免超长 URL） */
async function download(url: string, data: unknown, fileName: string) {
  const response = await blobClient.post(url, normalizeDateStrings(data ?? {}), {
    responseType: 'blob',
    headers: traceHeaders(),
    // 错误体是 Blob，交由下面自行解析，避免拦截器读不到 message 而显示成“服务返回异常”
    validateStatus: () => true,
  });
  const blob = response.data as Blob;
  const contentType = String(response.headers?.['content-type'] ?? '');
  if (response.status >= 400 || contentType.includes('application/json')) {
    throw new Error(readExportError(
      await blob.text(),
      `导出失败（HTTP ${response.status || 500}），请稍后重试`,
    ));
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

function stamp() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/* ---------------- 900221 消费流水 ---------------- */

export function fetchConsumeRecords(params: ConsumeRecordQuery) {
  return request<ConsumeFlowPage>({ url: `${BASE}/records`, method: 'get', params: clean(params) });
}

export function fetchConsumeSummary(params: ConsumeRecordQuery) {
  return request<ConsumeFlowSummary>({ url: `${BASE}/records/summary`, method: 'get', params: clean(params) });
}

export function fetchConsumeDetail(idKey: number) {
  return request<ConsumeFlowDetail>({ url: `${BASE}/records/${idKey}`, method: 'get' });
}

export function fetchConsumeDetails(idKey: number) {
  return request<{ items: ConsumeFlowDetailRow[] }>({ url: `${BASE}/records/${idKey}/details`, method: 'get' });
}

export function fetchConsumeTraces(idKey: number) {
  return request<{ items: ConsumeTraceRow[]; empty: boolean }>({
    url: `${BASE}/records/${idKey}/traces`,
    method: 'get',
  });
}

export function exportConsumeRecords(params: ConsumeRecordQuery) {
  return download(`${BASE}/records/export`, params, `消费流水_${stamp()}.csv`);
}

/* ---------------- 900222 消费纠错 ---------------- */

export function fetchCorrectionCandidates(params: ConsumeRecordQuery) {
  return request<ConsumeCorrectionCandidatePage>({
    url: `${BASE}/correction/candidates`,
    method: 'get',
    params: clean(params),
  });
}

export function previewCorrection(idKey: number) {
  return request<ConsumeCorrectionPreview>({ url: `${BASE}/correction/${idKey}/preview`, method: 'get' });
}

export function submitCorrection(data: ConsumeCorrectionRequest) {
  return request<ConsumeCorrectionResult>({
    url: `${BASE}/correction`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

export function fetchCorrectionResult(idKey: number) {
  return request<ConsumeCorrectionResult>({ url: `${BASE}/correction/${idKey}`, method: 'get' });
}

export function exportCorrections(params: ConsumeRecordQuery) {
  return download(`${BASE}/correction/export`, params, `消费纠错_${stamp()}.csv`);
}

/* ---------------- 900223 手工补消费 ---------------- */

export function fetchManualOptions(params?: { keyword?: string; wareKeyword?: string; personId?: number; areaNo?: string }) {
  return request<ConsumeManualOptions>({
    url: `${BASE}/manual/options`,
    method: 'get',
    params: clean(params),
  });
}

export function previewManual(data: ConsumeManualRequest) {
  return request<ConsumeManualPreview>({ url: `${BASE}/manual/preview`, method: 'get', params: clean(data) });
}

export function submitManual(data: ConsumeManualRequest) {
  return request<{ idKey: number; fund: number; cardBalance: number; traceId: string; message: string }>({
    url: `${BASE}/manual`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

export function fetchManualRecords(params: {
  personId?: number;
  beginTime?: string;
  endTime?: string;
  opUser?: string;
  page?: number;
  pageSize?: number;
}) {
  return request<ConsumeManualRecordPage>({ url: `${BASE}/manual/records`, method: 'get', params: clean(params) });
}

export function revokeManual(idKey: number, data?: ConsumeManualRevokeRequest) {
  return request<{ idKey: number; revokeId: number; refundFund: number; cardBalance: number; message: string }>({
    url: `${BASE}/manual/${idKey}/revoke`,
    method: 'post',
    data: data ?? {},
    headers: traceHeaders(),
  });
}

/** 撤销补录预览：返回是否 IC 卡、应写卡余额，供撤销前完成物理写卡 */
export function previewRevokeManual(idKey: number) {
  return request<ConsumeManualRevokePreview>({
    url: `${BASE}/manual/${idKey}/revoke-preview`,
    method: 'get',
  });
}

/* ---------------- 900224 U 盘导入消费 ---------------- */

export function uploadConsumeFile(file: File) {
  const form = new FormData();
  form.append('file', file);
  return request<ConsumeImportUploadResult>({
    url: `${BASE}/import/upload`,
    method: 'post',
    data: form,
    headers: { 'Content-Type': 'multipart/form-data', ...traceHeaders() },
  });
}

export function parseConsumeBatch(batchNo: string) {
  return request<ConsumeImportParseResult>({
    url: `${BASE}/import/${batchNo}/parse`,
    method: 'post',
    headers: traceHeaders(),
  });
}

export function fetchConsumeBatchItems(
  batchNo: string,
  params?: { result?: number; page?: number; pageSize?: number },
) {
  return request<ConsumeImportItemPage>({
    url: `${BASE}/import/${batchNo}/items`,
    method: 'get',
    params: clean(params),
  });
}

export function confirmConsumeBatch(batchNo: string, data: ConsumeImportConfirmRequest) {
  return request<ConsumeImportConfirmResult>({
    url: `${BASE}/import/${batchNo}/confirm`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

/** 取消未入库的批次；已入库的批次由后端转成回滚（写反向流水并恢复余额） */
export function cancelConsumeBatch(batchNo: string) {
  return request<ConsumeImportConfirmResult>({
    url: `${BASE}/import/${batchNo}/cancel`,
    method: 'post',
    headers: traceHeaders(),
  });
}

export function fetchConsumeBatches(params?: {
  beginTime?: string;
  endTime?: string;
  status?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
}) {
  return request<ConsumeImportBatchPage>({ url: `${BASE}/import/batches`, method: 'get', params: clean(params) });
}

export function exportConsumeBatch(batchNo: string) {
  return download(`${BASE}/import/${batchNo}/export`, {}, `导入明细_${batchNo}.csv`);
}

/* ---------------- 900225 异常与冲正 ---------------- */

export function fetchConsumeExceptions(params: {
  type?: string;
  beginTime?: string;
  endTime?: string;
  mocNo?: string;
  cardNo?: string;
  handleStatus?: number;
  page?: number;
  pageSize?: number;
}) {
  return request<ConsumeExceptPage>({ url: `${BASE}/reversal/exceptions`, method: 'get', params: clean(params) });
}

export function handleConsumeException(idKey: number, data: ConsumeExceptHandleRequest) {
  return request<{ idKey: number; action: number; actionText: string; message: string }>({
    url: `${BASE}/reversal/exceptions/${idKey}/handle`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

export function fetchReversalOrders(params: {
  status?: number;
  keyword?: string;
  beginTime?: string;
  endTime?: string;
  page?: number;
  pageSize?: number;
}) {
  return request<ConsumeReversalPage>({ url: `${BASE}/reversal/orders`, method: 'get', params: clean(params) });
}

export function fetchReversalOrder(reversalNo: string) {
  return request<ConsumeReversalDetail>({ url: `${BASE}/reversal/orders/${reversalNo}`, method: 'get' });
}

export function createReversalOrder(data: ConsumeReversalRequest) {
  return request<{ reversalNo: string; traceId: string; status: number; message: string }>({
    url: `${BASE}/reversal/orders`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

export function decideReversalOrder(reversalNo: string, data: ConsumeReversalDecisionRequest) {
  return request<{ reversalNo: string; status: number; message: string }>({
    url: `${BASE}/reversal/orders/${reversalNo}/decision`,
    method: 'post',
    data,
    headers: traceHeaders(),
  });
}

export function executeReversalOrder(reversalNo: string, data?: ConsumeReversalExecuteRequest) {
  return request<ConsumeReversalActionResult>({
    url: `${BASE}/reversal/orders/${reversalNo}/execute`,
    method: 'post',
    data: data ?? {},
    headers: traceHeaders(),
  });
}
