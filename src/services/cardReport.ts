import { ApiError, blobClient as client, request } from '@/services/http';
import type {
  BalanceDetailResult,
  BalanceQuery,
  BalanceSummaryResult,
  CardStateQuery,
  CardStateReportResult,
  CardStateTrendResult,
  CashierReportQuery,
  CashierReportResult,
  CashierVoucherResult,
  FundDetailQuery,
  FundDetailSummary,
  ReportJob,
  ReportQuery,
  ReportResult,
  RosterQuery,
} from '@/types/cardReport';

/**
 * 结算与报表接口封装（15 个接口，见详细设计文档第 10 章）。
 * 导出采用「小同步、大异步」：结果行数不超过 Report.Export.SyncLimit 时直接返回文件流，
 * 超过时返回 jobNo，由前端轮询 /jobs/{jobNo} 后下载。
 */

const BASE = '/card/reports';

/* ---------------- 文件下载 ---------------- */

function fileNameOf(disposition: string, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded?.[1]) return decodeURIComponent(encoded[1].replace(/"/g, ''));
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  if (plain?.[1]) return decodeURIComponent(plain[1]);
  return fallback;
}

function saveBlob(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

/** 读取 blob 中的错误信封（后端在流式接口上出错时返回 JSON） */
async function blobError(blob: Blob): Promise<string | null> {
  const type = blob.type ?? '';
  if (!type.includes('json')) return null;
  const text = await blob.text();
  try {
    const body = JSON.parse(text) as { message?: string; Message?: string; MessageDetail?: string };
    return body?.message || body?.Message || '导出失败，请稍后重试';
  } catch {
    return '导出失败，请稍后重试';
  }
}

/**
 * 导出入口：同步时直接落地文件并返回 null；异步时返回 jobNo。
 * 前端据此决定是否进入轮询状态。
 */
async function exportStream(url: string, params: object, fallbackName: string): Promise<string | null> {
  const response = await client.get(url, { params, responseType: 'blob', timeout: 120000 });
  const blob = response.data as Blob;
  const error = await blobError(blob);
  if (error) throw new ApiError(error, { kind: 'server' });
  const disposition = String(response.headers['content-disposition'] ?? '');
  saveBlob(blob, fileNameOf(disposition, fallbackName));
  return null;
}

/** 导出并解析异步任务；返回 jobNo 表示需要轮询 */
async function exportReport(
  url: string,
  params: object,
  fallbackName: string,
): Promise<string | null> {
  const response = await client.get(url, { params, responseType: 'blob', timeout: 120000 });
  const blob = response.data as Blob;
  const type = blob.type ?? '';
  if (type.includes('json')) {
    const text = await blob.text();
    let body: { code?: string | number; message?: string; data?: { jobNo?: string } } = {};
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new ApiError('导出失败，请稍后重试', { kind: 'server' });
    }
    if (body.code !== undefined && String(body.code) !== '0' && String(body.code) !== '200') {
      throw new ApiError(body.message ?? '导出失败，请稍后重试', { kind: 'server' });
    }
    if (body.data?.jobNo) return body.data.jobNo;
    throw new ApiError(body.message ?? '导出失败，请稍后重试', { kind: 'server' });
  }
  const disposition = String(response.headers['content-disposition'] ?? '');
  saveBlob(blob, fileNameOf(disposition, fallbackName));
  return null;
}

/* ---------------- 会计出纳报表 ---------------- */

export function fetchCashierReport(query: CashierReportQuery): Promise<CashierReportResult> {
  return request<CashierReportResult>({ url: `${BASE}/cashier`, method: 'get', params: query });
}

export function fetchCashierVoucherText(query: CashierReportQuery): Promise<CashierVoucherResult> {
  return request<CashierVoucherResult>({ url: `${BASE}/cashier/voucher-text`, method: 'get', params: query });
}

export function exportCashierReport(query: CashierReportQuery): Promise<string | null> {
  return exportReport(`${BASE}/cashier/export`, query, '会计出纳报表.xlsx');
}

/* ---------------- 账户余额表 ---------------- */

export function fetchBalanceSummary(query: BalanceQuery): Promise<BalanceSummaryResult> {
  return request<BalanceSummaryResult>({ url: `${BASE}/balance/summary`, method: 'get', params: query });
}

export function fetchBalanceDetail(query: BalanceQuery): Promise<BalanceDetailResult> {
  return request<ReportResult>({ url: `${BASE}/balance/detail`, method: 'get', params: query });
}

export function exportBalanceReport(query: BalanceQuery): Promise<string | null> {
  return exportReport(`${BASE}/balance/export`, query, '账户余额表.xlsx');
}

/* ---------------- 卡状态统计表 ---------------- */

export function fetchCardStateReport(query: CardStateQuery): Promise<CardStateReportResult> {
  return request<CardStateReportResult>({ url: `${BASE}/card-state`, method: 'get', params: query });
}

export function fetchCardStateTrend(query: CardStateQuery): Promise<CardStateTrendResult> {
  return request<CardStateTrendResult>({ url: `${BASE}/card-state/trend`, method: 'get', params: query });
}

export function exportCardStateReport(query: CardStateQuery): Promise<string | null> {
  return exportReport(`${BASE}/card-state/export`, query, '卡状态统计表.xlsx');
}

/* ---------------- 资金明细报表 ---------------- */

export function fetchFundDetail(query: FundDetailQuery): Promise<ReportResult> {
  return request<ReportResult>({ url: `${BASE}/fund-detail`, method: 'get', params: query });
}

export function fetchFundDetailSummary(query: FundDetailQuery): Promise<FundDetailSummary> {
  return request<FundDetailSummary>({ url: `${BASE}/fund-detail/summary`, method: 'get', params: query });
}

export function exportFundDetail(query: FundDetailQuery): Promise<string | null> {
  return exportReport(`${BASE}/fund-detail/export`, query, '资金明细报表.xlsx');
}

/* ---------------- 人员花名册 ---------------- */

export function fetchRoster(query: RosterQuery): Promise<ReportResult> {
  return request<ReportResult>({ url: `${BASE}/roster`, method: 'get', params: query });
}

export function exportRoster(query: RosterQuery): Promise<string | null> {
  return exportReport(`${BASE}/roster/export`, query, '人员花名册.xlsx');
}

/** 阅读器扫码带入卡号时用同一关键字口径 */
export function rosterQrUrl(personId: number): string {
  return `${BASE}/roster/${personId}/qrcode`;
}

/** 花名册二维码图片：接口需鉴权，用 blob 拉取后转对象地址 */
export async function fetchRosterQrImage(personId: number): Promise<string> {
  const response = await client.get(rosterQrUrl(personId), { responseType: 'blob' });
  const blob = response.data as Blob;
  if (!blob || blob.size === 0) throw new ApiError('该人员未生成二维码', { kind: 'server' });
  return URL.createObjectURL(blob);
}

/** 通用导出（供各页面复用，内部已处理同步 / 异步） */
export function exportReportStream(
  reportKey: string,
  params: object,
  fallbackName: string,
): Promise<string | null> {
  return exportStream(`${BASE}/${reportKey}/export`, params, fallbackName);
}

/* ---------------- 导出任务 ---------------- */

export function fetchReportJob(jobNo: string): Promise<ReportJob> {
  return request<ReportJob>({ url: `${BASE}/jobs/${jobNo}`, method: 'get' });
}

export function downloadReportJob(jobNo: string): Promise<void> {
  return exportStream(`${BASE}/jobs/${jobNo}/download`, {}, '报表.xlsx').then(() => undefined);
}

/** 轮询导出任务：每 2 秒一次，最多 5 分钟（文档 11.3） */
export function waitReportJob(
  jobNo: string,
  onProgress?: (job: ReportJob) => void,
  options: { interval?: number; timeout?: number } = {},
): Promise<ReportJob> {
  const interval = options.interval ?? 2000;
  const timeout = options.timeout ?? 5 * 60 * 1000;
  const startedAt = Date.now();

  return new Promise<ReportJob>((resolve, reject) => {
    const tick = async () => {
      try {
        const job = await fetchReportJob(jobNo);
        onProgress?.(job);
        if (job.status === 2) {
          resolve(job);
          return;
        }
        if (job.status === 3) {
          reject(new ApiError(job.errorMsg || '导出失败', { kind: 'server' }));
          return;
        }
        if (job.status === 4) {
          reject(new ApiError('导出任务已取消', { kind: 'server' }));
          return;
        }
        if (Date.now() - startedAt > timeout) {
          reject(new ApiError('导出超时，请稍后在任务列表重试', { kind: 'server' }));
          return;
        }
        window.setTimeout(tick, interval);
      } catch (error) {
        reject(error);
      }
    };
    window.setTimeout(tick, interval);
  });
}

/** 统一导出动作：同步直接下载，异步轮询并提示进度 */
export async function runExport(
  fn: () => Promise<string | null>,
  handlers: {
    onStart?: () => void;
    onJob?: (jobNo: string) => void;
    onProgress?: (job: ReportJob) => void;
  } = {},
): Promise<'sync' | 'async'> {
  handlers.onStart?.();
  const jobNo = await fn();
  if (!jobNo) return 'sync';
  handlers.onJob?.(jobNo);
  const job = await waitReportJob(jobNo, handlers.onProgress);
  await downloadReportJob(job.jobNo);
  return 'async';
}

/** 报表公共查询参数：去掉空值，避免后端收到空串 */
export function compactParams<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  Object.entries(input).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    if (typeof value === 'string' && value.trim() === '') return;
    output[key] = value;
  });
  return output;
}

/** 报表默认区间：本月 1 日至昨天（文档 4.3） */
export function defaultMonthRange(): [string, string] {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const end = yesterday < first ? now : yesterday;
  const pad = (value: number) => String(value).padStart(2, '0');
  const fmt = (date: Date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return [fmt(first), fmt(end)];
}

export type { ReportQuery, ReportResult };
