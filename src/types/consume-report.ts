/**
 * 消费管理 - 明细报表（900231–900235）与汇总报表（900241–900246）接口类型。
 * 字段名与后端两套实现（NetCore / Net）返回的 camelCase JSON 一一对应。
 */
import type { ConsumeFlowDetailRow } from '@/types/consume-biz';

/* ---------------- 通用查询 ---------------- */

export interface ConsumeReportQuery {
  beginTime?: string;
  endTime?: string;
  timeMode?: string;
  deptNo?: string;
  deptIds?: string;
  keyword?: string;
  personKeyword?: string;
  personId?: number;
  mocNo?: string;
  mocNos?: string;
  repastNo?: string;
  repastNos?: string;
  wareId?: number;
  fundFrom?: number;
  fundTo?: number;
  fundMin?: number;
  fundMax?: number;
  dataType?: number;
  dataTypes?: string;
  segment?: string;
  onlyReversal?: boolean;
  includesCleaned?: boolean;
  settleState?: string;
  payState?: string;
  onlyFailed?: boolean;
  onlyNotConnected?: boolean;
  fullRecv?: boolean;
  source?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
}

export interface ConsumeSummaryQuery {
  beginTime?: string;
  endTime?: string;
  deptNo?: string;
  deptIds?: string;
  repastNos?: string;
  keyword?: string;
  leafOnly?: boolean;
  includeHistory?: boolean;
  mocNos?: string;
  mocNo?: string;
  sectionNos?: string;
  areaNos?: string;
  wareTypes?: string;
  dimension?: string;
  grain?: string;
  sort?: string;
  onlyReversal?: boolean;
  page?: number;
  pageSize?: number;
  limit?: number;
}

/* ---------------- 导出任务 ---------------- */

export type ConsumeExportResult =
  | { asyncJob: false }
  | { asyncJob: true; jobNo: string; estimatedRows?: number };

export interface ConsumeReportJobInfo {
  jobNo: string;
  status: number;
  statusText?: string | null;
  rowCount?: number;
  fileName?: string | null;
  errorMsg?: string | null;
  expireTime?: string | null;
  downloadable?: boolean;
}

/* ---------------- 明细报表 ---------------- */

export interface ConsumeReportRow {
  idKey: number;
  personId?: number | null;
  personNo?: string | null;
  personName?: string | null;
  deptName?: string | null;
  cardNo?: string | null;
  consumeTime?: string | null;
  consumeMode?: number | null;
  modeName?: string | null;
  fund?: number | null;
  copy?: number | null;
  timeLen?: number | null;
  capacity?: number | null;
  cardBalance?: number | null;
  dataType?: number | null;
  dataTypeName?: string | null;
  downloadTime?: string | null;
  mocNo?: string | null;
  mocName?: string | null;
  repastNo?: string | null;
  repastName?: string | null;
  wareId?: number | string | null;
  wareName?: string | null;
  remark?: string | null;
  comNo?: string | null;
  bizType?: number | null;
  bizTypeName?: string | null;
  opUser?: string | null;
  batchNo?: string | null;
  systemNo?: string | null;
  unitPrice?: number | null;
  unitNo?: string | null;
  priceMismatch?: number | null;
  settleStateName?: string | null;
  beforeFund?: number | null;
  matchingTime?: string | null;
  ownerless?: number | null;
  /* 二维码支付日志 */
  orderId?: string | null;
  subsidyFund?: number | null;
  payState?: number | null;
  payStateName?: string | null;
  recvInfo?: string | null;
  recvLength?: number | null;
  payType?: string | null;
  barCode?: string | null;
}

export interface ConsumeReportSummary {
  cnt: number;
  fund: number;
  posFund: number;
  negFund: number;
  copy: number;
  timeLen: number;
  avgFundPerUnit?: number;
}

export interface ConsumeReportPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeReportRow[];
  summary: ConsumeReportSummary;
}

export interface ConsumeBizLogRow {
  logId: number;
  traceId?: string | null;
  opType?: number | null;
  targetTable?: string | null;
  targetId?: number | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  fundDelta?: number | null;
  balanceAfter?: number | null;
  result?: number | null;
  errorCode?: string | null;
  errorMsg?: string | null;
  operatorNo?: string | null;
  opTime?: string | null;
  remark?: string | null;
}

export interface ConsumeCorrectionDetailResult {
  row: ConsumeReportRow;
  details: ConsumeFlowDetailRow[];
  logs: ConsumeBizLogRow[];
  hasTrace: boolean;
}

export interface ConsumeAbnormalRawResult {
  source: string;
  row: Record<string, unknown>;
}

/* ---------------- 汇总报表 ---------------- */

export interface ConsumeSummaryRepastColumn {
  repastNo: string;
  repastName: string;
}

export interface ConsumeSummaryDict {
  cnt: number;
  copy?: number;
  fund: number;
  posFund?: number;
  negFund?: number;
  personCount?: number;
  [key: string]: number | undefined;
}

export interface ConsumeDeptSummaryRow {
  deptNo: string;
  deptName: string;
  repastNo: string;
  repastName: string;
  cnt: number;
  copy: number;
  fund: number;
}

export interface ConsumeDeptSummaryResult {
  columns: ConsumeSummaryRepastColumn[];
  list: ConsumeDeptSummaryRow[];
  summary: ConsumeSummaryDict;
  includeHistory?: boolean;
}

export interface ConsumePersonSummaryRow {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptName?: string | null;
  repastNo: string;
  repastName: string;
  cnt: number;
  fund: number;
  negFund?: number;
}

export interface ConsumePersonSummaryResult {
  total: number;
  page: number;
  pageSize: number;
  columns: ConsumeSummaryRepastColumn[];
  list: ConsumePersonSummaryRow[];
  pageSummary: ConsumeSummaryDict;
  summary: ConsumeSummaryDict;
  wholeSummary: ConsumeSummaryDict;
}

export interface ConsumePersonTrendRow {
  day: string;
  cnt: number;
  fund: number;
}

export interface ConsumePersonTrendResult {
  personId: number;
  items: ConsumePersonTrendRow[];
  dayCount: number;
  totalFund: number;
}

export interface ConsumeRepastDayRow {
  day: string;
  repastNo: string;
  repastName: string;
  cnt: number;
  copy: number;
  fund: number;
}

export interface ConsumeRepastDayResult {
  columns: ConsumeSummaryRepastColumn[];
  list: ConsumeRepastDayRow[];
  summary: ConsumeSummaryDict;
  dayCount: number;
  grain: string;
}

export interface ConsumeRepastPersonRow {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  day: string;
  cnt: number;
  fund: number;
}

export interface ConsumeRepastPersonResult {
  columns: Array<{ day: string }>;
  list: ConsumeRepastPersonRow[];
  summary: ConsumeSummaryDict;
  grain: string;
  dayCount: number;
}

export interface ConsumeSummarySectionOption {
  sectionNo: string;
  sectionName: string;
}

export interface ConsumeSummaryAreaOption {
  areaNo: string;
  areaName: string;
  sectionNo?: string | null;
  sectionName?: string | null;
}

export interface ConsumeSummaryMocOption {
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
}

export interface ConsumeSummaryOptions {
  sections: ConsumeSummarySectionOption[];
  areas: ConsumeSummaryAreaOption[];
  mocs: ConsumeSummaryMocOption[];
  repasts: ConsumeSummaryRepastColumn[];
}

export interface ConsumeMocSummaryRow {
  mocNo: string;
  mocName?: string | null;
  sectionName?: string | null;
  areaName?: string | null;
  repastNo: string;
  repastName: string;
  cnt: number;
  copy: number;
  fund: number;
  offlineHint?: string | null;
}

export interface ConsumeSectionSummaryRow {
  sectionNo: string;
  sectionName: string;
  areaNo: string;
  areaName: string;
  repastNo: string;
  repastName: string;
  cnt: number;
  copy: number;
  fund: number;
}

export interface ConsumeMocSummaryResult {
  columns: ConsumeSummaryRepastColumn[];
  list: ConsumeMocSummaryRow[];
  summary: ConsumeSummaryDict;
  dimension: string;
}

export interface ConsumeSectionSummaryResult {
  columns: ConsumeSummaryRepastColumn[];
  list: ConsumeSectionSummaryRow[];
  summary: ConsumeSummaryDict;
  dimension: string;
}

export interface ConsumeWareSummaryRow {
  wareId: number | string;
  wareNo?: string | null;
  wareName?: string | null;
  typeName?: string | null;
  unitName?: string | null;
  copy: number;
  cnt: number;
  fund: number;
  avgPrice: number;
  ratio: number;
}

export interface ConsumeWareSummaryResult {
  list: ConsumeWareSummaryRow[];
  summary: { copy: number; cnt: number; fund: number };
  withoutDetail: { cnt?: number; fund?: number };
  historyDetailAvailable: boolean;
}

export interface ConsumeWareTopResult {
  items: ConsumeWareSummaryRow[];
  totalFund: number;
  limit: number;
}

export interface ConsumeWareDetailRow {
  detailId: number;
  idKey: number;
  consumeTime: string;
  personNo?: string | null;
  personName?: string | null;
  deptName?: string | null;
  mocNo?: string | null;
  mocName?: string | null;
  copy: number;
  price: number;
  fund: number;
}

export interface ConsumeWareDetailResult {
  wareId: number;
  items: ConsumeWareDetailRow[];
  total: number;
}

export interface ConsumeQrcodeSummaryRow {
  day?: string | null;
  mocNo?: string | null;
  mocName?: string | null;
  succCnt: number;
  succFund: number;
  failCnt: number;
  timeoutCnt: number;
  otherCnt: number;
  successRate: number;
  successRateWithTimeout: number;
  totalCnt: number;
}

export interface ConsumeQrcodeSummaryDict {
  succCnt: number;
  succFund: number;
  failCnt: number;
  timeoutCnt: number;
  otherCnt: number;
  successRate: number;
  successRateWithTimeout: number;
  unknownWarning?: string | null;
}

export interface ConsumeQrcodeSummaryResult {
  dimension: string;
  list: ConsumeQrcodeSummaryRow[];
  summary: ConsumeQrcodeSummaryDict;
  includeHistory?: boolean;
}

export interface ConsumeQrcodeReasonRow {
  reason: string;
  cnt: number;
  fund: number;
}

export interface ConsumeQrcodeReasonResult {
  items: ConsumeQrcodeReasonRow[];
  total: number;
}

export interface ConsumeQrcodeReconcileRow {
  idKey: number;
  orderId?: string | null;
  consumeTime?: string | null;
  mocNo?: string | null;
  mocName?: string | null;
  personNo?: string | null;
  personName?: string | null;
  fund?: number | null;
  recvInfo?: string | null;
}

export interface ConsumeQrcodeReconcileResult {
  items: ConsumeQrcodeReconcileRow[];
  total: number;
  fund: number;
}
