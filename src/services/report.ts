import { ApiError, blobClient as client, request } from '@/services/http';
import type {
  BalanceDetailReport,
  BalanceSummaryReport,
  BalanceViewColumn,
  CardStateReport,
  CardStateTrend,
  CashierReport,
  CleanPreview,
  CleanResult,
  FundDetailQuery,
  FundDetailReport,
  FundSummaryResult,
  MaintJobDetail,
  ReportJobInfo,
  ReportRangeQuery,
  RosterQuery,
  RosterReport,
  SettlementGates,
  SettlementLastDate,
  SettlementRun,
  SettlementSummary,
} from '@/types/report';

/* ---------------- 通用下载 ---------------- */

async function download(url: string, params: Record<string, unknown> | undefined, fallbackName: string) {
  const response = await client.get(url, { params, responseType: 'blob' });
  const blob = response.data as Blob;
  if (blob.type && blob.type.includes('application/json')) {
    const text = await blob.text();
    let message = '导出失败，请稍后重试';
    try {
      const body = JSON.parse(text) as { message?: string };
      if (body?.message) message = body.message;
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

/* ---------------- 一、会计出纳报表 ---------------- */

export function fetchCashierReport(params: ReportRangeQuery & { includeDeleted?: boolean; subsidyAsCash?: boolean }): Promise<CashierReport> {
  return request<CashierReport>({ url: '/card/reports/cashier', method: 'get', params });
}

/** 凭证摘要文本，直接可复制到财务系统 */
export function fetchCashierVoucherText(params: { from?: string; to?: string; subsidyAsCash?: boolean }): Promise<{ text: string }> {
  return request<{ text: string }>({ url: '/card/reports/cashier/voucher-text', method: 'get', params });
}

export function exportCashierReport(
  params: ReportRangeQuery & { includeDeleted?: boolean; subsidyAsCash?: boolean },
): Promise<void> {
  return download('/card/reports/cashier/export', { ...params }, '会计出纳报表.xlsx');
}

/* ---------------- 二、账户余额表 ---------------- */

export function fetchBalanceSummary(params: {
  asOf?: string;
  deptNos?: string;
  includeDeleted?: boolean;
  viewColumns?: string;
}): Promise<BalanceSummaryReport> {
  return request<BalanceSummaryReport>({ url: '/card/reports/balance/summary', method: 'get', params });
}

export function fetchBalanceDetail(
  params: {
    asOf?: string;
    deptNos?: string;
    includeDeleted?: boolean;
    viewColumns?: string;
    page?: number;
    pageSize?: number;
  },
): Promise<BalanceDetailReport> {
  return request<BalanceDetailReport>({ url: '/card/reports/balance/detail', method: 'get', params });
}

export function exportBalanceReport(params: {
  asOf?: string;
  deptNos?: string;
  includeDeleted?: boolean;
  viewColumns?: string;
}): Promise<void> {
  return download('/card/reports/balance/export', { ...params }, '账户余额表.xlsx');
}

/** 把勾选的扩展列拼成后端 viewColumns 参数 */
export function joinViewColumns(columns: BalanceViewColumn[]): string {
  return columns.join(',');
}

/* ---------------- 三、卡状态统计表 ---------------- */

export function fetchCardStateReport(params: {
  statDate?: string;
  deptNos?: string;
  typeNos?: string;
  source?: 'realtime' | 'daily';
  compare?: boolean;
}): Promise<CardStateReport> {
  return request<CardStateReport>({ url: '/card/reports/card-state', method: 'get', params });
}

export function fetchCardStateTrend(params: { months?: number; deptNos?: string }): Promise<CardStateTrend> {
  return request<CardStateTrend>({ url: '/card/reports/card-state/trend', method: 'get', params });
}

export function exportCardStateReport(params: { statDate?: string; deptNos?: string; typeNos?: string }): Promise<void> {
  return download('/card/reports/card-state/export', params, '卡状态统计表.xlsx');
}

/* ---------------- 四、资金明细报表 ---------------- */

export function fetchFundDetail(query: FundDetailQuery): Promise<FundDetailReport> {
  return request<FundDetailReport>({ url: '/card/reports/fund-detail', method: 'get', params: query });
}

export function fetchFundDetailSummary(query: FundDetailQuery): Promise<FundSummaryResult> {
  return request<FundSummaryResult>({ url: '/card/reports/fund-detail/summary', method: 'get', params: query });
}

export function exportFundDetail(query: FundDetailQuery): Promise<void> {
  return download('/card/reports/fund-detail/export', query as Record<string, unknown>, '资金明细报表.xlsx');
}

/* ---------------- 五、人员花名册 ---------------- */

export function fetchRoster(query: RosterQuery): Promise<RosterReport> {
  return request<RosterReport>({ url: '/card/reports/roster', method: 'get', params: query });
}

export function fetchRosterPrint(query: RosterQuery): Promise<RosterReport> {
  return request<RosterReport>({ url: '/card/reports/roster/print', method: 'get', params: query });
}

export function exportRoster(query: RosterQuery): Promise<void> {
  return download('/card/reports/roster/export', query as Record<string, unknown>, '人员花名册.xlsx');
}

/* ---------------- 六、导出任务 ---------------- */

export function fetchReportJob(jobId: number): Promise<ReportJobInfo> {
  return request<ReportJobInfo>({ url: `/card/reports/jobs/${jobId}`, method: 'get' });
}

export function downloadReportJob(jobId: number): Promise<void> {
  return download(`/card/reports/jobs/${jobId}/download`, undefined, `报表_${jobId}.xlsx`);
}

/* ---------------- 财务结算（只读） ---------------- */

export function fetchSettlementLastDate(): Promise<SettlementLastDate> {
  return request<SettlementLastDate>({ url: '/card/settlement/last-date', method: 'get' });
}

export function fetchSettlementGates(): Promise<SettlementGates> {
  return request<SettlementGates>({ url: '/card/settlement/gates', method: 'get' });
}

export function fetchSettlementRuns(params: { page?: number; pageSize?: number }): Promise<{
  total: number;
  page: number;
  pageSize: number;
  items: SettlementRun[];
}> {
  return request({ url: '/card/settlement/runs', method: 'get', params });
}

export function fetchSettlementSummary(params?: { deptNos?: string }): Promise<SettlementSummary> {
  return request<SettlementSummary>({ url: '/card/settlement/summary', method: 'get', params });
}

/** 创建结算任务：截止日期须早于今天 Settle.MinDaysBefore 天，且晚于上次结算日 */
export function createSettlementRun(payload: {
  CutoffDate: string;
  ConfirmText: string;
  BackupJobId?: number;
  Note?: string;
}): Promise<{
  jobId: number;
  runId: number;
  status: number;
  settleDate: string;
  from: string;
  to: string;
  lastDate?: string | null;
}> {
  return request({ url: '/system/maintenance/settle', method: 'post', data: payload });
}

/** 回填结算结果：仅管理员可用，与 ST_PersonAccount 对账后返回差异 */
export function backfillSettlementRun(
  runId: number,
  payload: { SettleDate?: string; PersonCount: number; SupplyTotal: number; ConsumeTotal: number; Note?: string },
): Promise<{
  runId: number;
  status: number;
  personCount: number;
  supplyTotal: string;
  consumeTotal: string;
  supplyDiff: string;
  consumeDiff: string;
  needReview: boolean;
  message: string;
}> {
  return request({ url: `/system/maintenance/settle/${runId}/backfill`, method: 'post', data: payload });
}

/* ---------------- 维护：清理预检与执行（卡务域） ---------------- */

export function previewClean(cutoffDate?: string): Promise<CleanPreview> {
  return request<CleanPreview>({
    url: '/system/maintenance/cleanup/preview',
    method: 'post',
    data: { cutoffDate },
  });
}

export function executeClean(payload: {
  planId?: number;
  cutoffDate?: string;
  confirmText?: string;
  backupJobId?: number;
  note?: string;
}): Promise<CleanResult> {
  return request<CleanResult>({ url: '/system/maintenance/cleanup', method: 'post', data: payload });
}

export function fetchMaintJobDetail(jobId: number): Promise<MaintJobDetail> {
  return request<MaintJobDetail>({ url: `/system/maintenance/jobs/${jobId}`, method: 'get' });
}
