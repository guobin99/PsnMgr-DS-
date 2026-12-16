import { blobClient as client, request } from '@/services/http';
import type {
  ConsumeAbnormalRawResult,
  ConsumeCorrectionDetailResult,
  ConsumeDeptSummaryResult,
  ConsumeExportResult,
  ConsumeMocSummaryResult,
  ConsumePersonSummaryResult,
  ConsumePersonTrendResult,
  ConsumeQrcodeReasonResult,
  ConsumeQrcodeReconcileResult,
  ConsumeQrcodeSummaryResult,
  ConsumeReportJobInfo,
  ConsumeReportPage,
  ConsumeReportRow,
  ConsumeReportQuery,
  ConsumeRepastDayResult,
  ConsumeRepastPersonResult,
  ConsumeSectionSummaryResult,
  ConsumeSummaryOptions,
  ConsumeSummaryQuery,
  ConsumeWareDetailResult,
  ConsumeWareSummaryResult,
  ConsumeWareTopResult,
} from '@/types/consume-report';
import type { ConsumeFlowDetailRow } from '@/types/consume-biz';

/**
 * 消费管理「明细报表 / 汇总报表」服务层（菜单 900231–900235、900241–900246，37 个接口）。
 *
 * 导出：≤5 万行（汇总 ≤5 千行）同步返回 CSV 文件流，直接触发下载；
 * 超出时后端转 BS_ReportJob 异步任务，返回 { jobNo }，页面轮询 jobs/{jobNo} 后下载（文件保留 2 小时）。
 * 全程只读，无写动作；导出留痕由后端写 BS_BizOpLog(Op_Type=9)。
 */
const REPORT_BASE = '/consume/report';
const SUMMARY_BASE = '/consume/summary';

/** 写动作/导出统一带 X-Trace-Id，后端留痕可按 trace 关联 */
function traceHeaders() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 10).toUpperCase();
  return { 'X-Trace-Id': `WEB${stamp}${random}`.slice(0, 40) };
}

/** 去掉空值，数组转 CSV（后端 DTO 里集合类参数均为字符串） */
function clean(source?: Record<string, unknown>) {
  if (!source) return undefined;
  const result: Record<string, unknown> = {};
  Object.keys(source).forEach((key) => {
    let value = source[key];
    if (Array.isArray(value)) value = value.join(',');
    if (value === undefined || value === null || value === '') return;
    result[key] = value;
  });
  return result;
}

/** POST body 里的 "YYYY-MM-DD HH:mm:ss" 需规范成 ISO 8601，否则 System.Text.Json 反序列化 DateTime 失败 */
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

function readMessage(text: string, fallback: string): string {
  try {
    const body = JSON.parse(text) as { message?: string; Message?: string; MessageDetail?: string; title?: string; errors?: Record<string, string[]> };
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
    /* 非 JSON 错误体 */
  }
  return fallback;
}

function fileNameFromHeader(header: unknown, fallback: string): string {
  const text = typeof header === 'string' ? header : '';
  if (!text) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(text);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* 解码失败退回普通 filename */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(text);
  if (plain?.[1]) {
    try {
      return decodeURIComponent(plain[1].trim());
    } catch {
      return plain[1].trim();
    }
  }
  return fallback;
}

function triggerDownload(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

const SUCCESS_CODES = new Set<string | number>([0, 200, '0', '200', 'SUCCESS', 'OK']);

/** 导出请求：同步时直接下载并返回 asyncJob=false；异步时返回 jobNo 供页面轮询 */
async function postExport(url: string, data: Record<string, unknown> | undefined, fallbackName: string): Promise<ConsumeExportResult> {
  const response = await client.post(url, normalizeDateStrings(clean(data) ?? {}), {
    responseType: 'blob',
    headers: traceHeaders(),
    // 错误体也是 Blob，交由下面自行解析
    validateStatus: () => true,
  });
  const blob = response.data as Blob;
  const contentType = String(response.headers?.['content-type'] ?? blob?.type ?? '');
  const isJson = contentType.includes('application/json');
  if (response.status >= 400 || isJson) {
    const text = await blob.text();
    if (isJson && response.status < 400) {
      // 200 + JSON：要么是异步任务成功返回，要么是业务错误信封
      try {
        const body = JSON.parse(text) as { code?: string | number; message?: string; data?: { jobNo?: string; estimatedRows?: number } };
        if (body?.code !== undefined && SUCCESS_CODES.has(body.code)) {
          const jobNo = body.data?.jobNo;
          if (jobNo) return { asyncJob: true, jobNo, estimatedRows: body.data?.estimatedRows };
        }
        if (body?.message) throw new Error(body.message);
      } catch (error) {
        if (error instanceof Error && !(error instanceof SyntaxError) && error.message) throw error;
      }
      throw new Error('导出响应解析失败，请稍后重试');
    }
    throw new Error(readMessage(text, `导出失败（HTTP ${response.status || 500}），请稍后重试`));
  }
  const fileName = fileNameFromHeader(response.headers?.['content-disposition'], fallbackName);
  triggerDownload(blob, fileName);
  return { asyncJob: false };
}

/* ---------------- 导出任务查询 / 下载 ---------------- */

export function fetchReportJob(jobNo: string) {
  return request<ConsumeReportJobInfo>({ url: `${REPORT_BASE}/jobs/${encodeURIComponent(jobNo)}`, method: 'get' });
}

export async function downloadReportJob(jobNo: string, fallbackName: string): Promise<void> {
  const response = await client.get(`${REPORT_BASE}/jobs/${encodeURIComponent(jobNo)}/download`, {
    responseType: 'blob',
    validateStatus: () => true,
  });
  const blob = response.data as Blob;
  const contentType = String(response.headers?.['content-type'] ?? blob?.type ?? '');
  if (response.status >= 400 || contentType.includes('application/json')) {
    const text = await blob.text();
    throw new Error(readMessage(text, `下载失败（HTTP ${response.status || 500}）`));
  }
  triggerDownload(blob, fileNameFromHeader(response.headers?.['content-disposition'], fallbackName || '报表导出.csv'));
}

/* =====================================================================
 * 明细报表（900231–900235）
 * ===================================================================== */

/** 900231 正常消费明细（正常口径：NOT BETWEEN 1 AND 4，含 7 未结算时长） */
export function fetchNormalReport(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/normal`, method: 'get', params: clean({ ...params }) });
}

export function fetchNormalDetails(idKey: number) {
  return request<{ idKey: number; items: ConsumeFlowDetailRow[] }>({
    url: `${REPORT_BASE}/normal/${idKey}/details`,
    method: 'get',
  });
}

export function exportNormalReport(params: ConsumeReportQuery) {
  return postExport(`${REPORT_BASE}/normal/export`, { ...params }, '正常消费明细表.csv');
}

/** 900232 纠错与补消费明细（segment=correction 纠错 2..4 / manual 补消费 =1） */
export function fetchCorrectionReport(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/correction`, method: 'get', params: clean({ ...params }) });
}

export function fetchCorrectionDetail(idKey: number) {
  return request<ConsumeCorrectionDetailResult>({ url: `${REPORT_BASE}/correction/${idKey}/detail`, method: 'get' });
}

export function exportCorrectionReport(params: ConsumeReportQuery) {
  return postExport(`${REPORT_BASE}/correction/export`, { ...params }, params.segment === 'manual' ? '补消费明细表.csv' : '纠错明细表.csv');
}

/** 900233 异常消费记录（cleanup 异常容器 / fake 假写卡） */
export function fetchAbnormalReport(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/abnormal`, method: 'get', params: clean({ ...params }) });
}

export function fetchFakeReport(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/abnormal/fake`, method: 'get', params: clean({ ...params }) });
}

export function fetchAbnormalRaw(idKey: number, source: 'cleanup' | 'fake') {
  return request<ConsumeAbnormalRawResult>({
    url: `${REPORT_BASE}/abnormal/${idKey}/raw`,
    method: 'get',
    params: { source },
  });
}

export function exportAbnormalReport(params: ConsumeReportQuery) {
  return postExport(`${REPORT_BASE}/abnormal/export`, { ...params }, params.source === 'fake' ? '假写卡消费明细表.csv' : '异常消费明细表.csv');
}

/** 900234 时长消费明细 */
export function fetchTimeReport(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/time`, method: 'get', params: clean({ ...params }) });
}

export function exportTimeReport(params: ConsumeReportQuery) {
  return postExport(`${REPORT_BASE}/time/export`, { ...params }, '时长消费明细表.csv');
}

/** 900235 二维码支付日志（交易明细与请求日志共用；fullRecv 需 consume:report:drive） */
export function fetchQrcodeLogs(params: ConsumeReportQuery) {
  return request<ConsumeReportPage>({ url: `${REPORT_BASE}/qrcode-log`, method: 'get', params: clean({ ...params }) });
}

export function fetchQrcodeLogDetail(idKey: number) {
  return request<ConsumeReportRow & { payStateName?: string | null }>({
    url: `${REPORT_BASE}/qrcode-log/${idKey}`,
    method: 'get',
  });
}

export function exportQrcodeLog(params: ConsumeReportQuery) {
  return postExport(`${REPORT_BASE}/qrcode-log/export`, { ...params }, params.fullRecv ? '二维码支付日志_含敏感信息.csv' : '二维码支付日志.csv');
}

/* =====================================================================
 * 汇总报表（900241–900246）
 * ===================================================================== */

/** 900241 部门餐别汇总 */
export function fetchDeptSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeDeptSummaryResult>({ url: `${SUMMARY_BASE}/dept`, method: 'get', params: clean({ ...params }) });
}

export function exportDeptSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/dept/export`, { ...params }, '部门餐别汇总表.csv');
}

/** 900242 人员餐别汇总 */
export function fetchPersonSummary(params: ConsumeSummaryQuery) {
  return request<ConsumePersonSummaryResult>({ url: `${SUMMARY_BASE}/person`, method: 'get', params: clean({ ...params }) });
}

export function fetchPersonTrend(personId: number, params: ConsumeSummaryQuery) {
  return request<ConsumePersonTrendResult>({
    url: `${SUMMARY_BASE}/person/${personId}`,
    method: 'get',
    params: clean({ ...params }),
  });
}

export function exportPersonSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/person/export`, { ...params }, '人员餐别汇总表.csv');
}

/** 900243 餐别日报表（按餐别 / 按人员两粒度） */
export function fetchRepastDaySummary(params: ConsumeSummaryQuery) {
  return request<ConsumeRepastDayResult>({ url: `${SUMMARY_BASE}/repast`, method: 'get', params: clean({ ...params }) });
}

export function fetchRepastPersonSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeRepastPersonResult>({ url: `${SUMMARY_BASE}/repast/person`, method: 'get', params: clean({ ...params }) });
}

export function fetchRepastSummaryOptions() {
  return request<ConsumeSummaryOptions>({ url: `${SUMMARY_BASE}/repast/sections`, method: 'get' });
}

export function exportRepastSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/repast/export`, { ...params }, params.grain === 'person' ? '人员餐别日报表.csv' : '餐别日报表.csv');
}

/** 900244 机台 / 食堂餐别汇总 */
export function fetchMocSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeMocSummaryResult>({ url: `${SUMMARY_BASE}/moc`, method: 'get', params: clean({ ...params }) });
}

export function fetchSectionSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeSectionSummaryResult>({ url: `${SUMMARY_BASE}/moc/section`, method: 'get', params: clean({ ...params }) });
}

export function fetchMocSummaryOptions() {
  return request<ConsumeSummaryOptions>({ url: `${SUMMARY_BASE}/moc/options`, method: 'get' });
}

export function exportMocSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/moc/export`, { ...params }, params.dimension === 'section' ? '食堂餐别汇总表.csv' : '机台餐别汇总表.csv');
}

/** 900245 品种消费汇总 */
export function fetchWareSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeWareSummaryResult>({ url: `${SUMMARY_BASE}/ware`, method: 'get', params: clean({ ...params }) });
}

export function fetchWareTop(params: ConsumeSummaryQuery) {
  return request<ConsumeWareTopResult>({ url: `${SUMMARY_BASE}/ware/top`, method: 'get', params: clean({ ...params }) });
}

export function fetchWareDetail(wareId: number, params: ConsumeSummaryQuery) {
  return request<ConsumeWareDetailResult>({
    url: `${SUMMARY_BASE}/ware/${wareId}/detail`,
    method: 'get',
    params: clean({ ...params }),
  });
}

export function exportWareSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/ware/export`, { ...params }, '品种消费汇总表.csv');
}

/** 900246 二维码消费汇总 */
export function fetchQrcodeSummary(params: ConsumeSummaryQuery) {
  return request<ConsumeQrcodeSummaryResult>({ url: `${SUMMARY_BASE}/qrcode`, method: 'get', params: clean({ ...params }) });
}

export function fetchQrcodeReasons(params: ConsumeSummaryQuery) {
  return request<ConsumeQrcodeReasonResult>({ url: `${SUMMARY_BASE}/qrcode/reasons`, method: 'get', params: clean({ ...params }) });
}

export function fetchQrcodeReconcile(params: ConsumeSummaryQuery) {
  return request<ConsumeQrcodeReconcileResult>({ url: `${SUMMARY_BASE}/qrcode/reconcile`, method: 'get', params: clean({ ...params }) });
}

export function exportQrcodeSummary(params: ConsumeSummaryQuery) {
  return postExport(`${SUMMARY_BASE}/qrcode/export`, { ...params }, '二维码消费汇总.csv');
}
