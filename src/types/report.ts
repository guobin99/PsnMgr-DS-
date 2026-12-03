/** 结算与报表：与后端 ReportResult 三段结构一一对应 */

export interface ReportColumn {
  key: string;
  title: string;
  /** string | int | money | date | state */
  type?: string;
  width?: number;
  sum?: boolean;
}

export interface ReportPaging {
  page: number;
  pageSize: number;
  total: number;
}

export type ReportRow = Record<string, unknown>;

export interface ReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  summary: Record<string, unknown>;
  paging: ReportPaging;
}

/** 常用查询：时间区间 + 部门权限 + 关键字 */
export interface ReportRangeQuery {
  from?: string;
  to?: string;
  deptNos?: string;
  keyword?: string;
}

/* ---------------- 一、会计出纳报表 ---------------- */

export interface CashierTotals {
  opening: string;
  income: string;
  expense: string;
  closing: string;
  net: string;
}

export interface CashierReport {
  from: string;
  to: string;
  cards: CashierTotals;
  subsidyAsCash: boolean;
  table: ReportResult;
  foregift: ReportResult;
  scope?: { all: boolean; deptCount: number };
}

/* ---------------- 二、账户余额表 ---------------- */

export interface BalanceSummaryReport {
  asOf: string;
  /** realtime | snapshot | estimate */
  source: string;
  table: ReportResult;
  warning?: string | null;
}

export interface BalanceDetailReport {
  asOf: string;
  source: string;
  table: ReportResult;
}

export type BalanceViewColumn = 'small' | 'subsidy' | 'state' | 'ending';

/* ---------------- 三、卡状态统计表 ---------------- */

export interface CardStateReport {
  source: string;
  statDate?: string;
  table: ReportResult;
  matrix: ReportResult;
  total: number;
  compare?: { lastMonth: string; delta: string } | null;
  warning?: string | null;
}

export interface CardStateTrend {
  months: number;
  items: Array<{ period: string; total: number; loss: number }>;
}

/* ---------------- 四、资金明细报表 ---------------- */

export type FundDetailType = 'RECHARGE' | 'TAKE' | 'TRANSFER' | 'SUBSIDY' | 'CONSUME' | 'REFUND' | 'ALTER';

export interface FundSummaryResult {
  In: string;
  Out: string;
  Net: string;
  Count: number;
}

export interface FundDetailReport {
  from: string;
  to: string;
  directions: FundSummaryResult;
  table: ReportResult;
}

export interface FundDetailQuery extends ReportRangeQuery {
  types?: string;
  direction?: string;
  page?: number;
  pageSize?: number;
}

/* ---------------- 五、人员花名册 ---------------- */

export interface RosterGroup {
  deptNo?: string | null;
  deptName?: string | null;
  personCount: number;
  openCount: number;
}

export interface RosterReport {
  table: ReportResult;
  groups: RosterGroup[];
  canPrivacy: boolean;
}

export interface RosterQuery {
  deptNos?: string;
  includeDeleted?: boolean;
  keyword?: string;
  scopeMode?: 'dept' | 'all';
  page?: number;
  pageSize?: number;
  fullCert?: boolean;
}

/* ---------------- 六、导出任务 ---------------- */

export interface ReportJobInfo {
  jobId: number;
  reportCode?: string | null;
  status: number;
  progress: number;
  rowCount?: number | null;
  message?: string | null;
  createTime?: string;
  finishTime?: string;
  downloadable: boolean;
}

/* ---------------- 维护：备份 / 清理 / 结算 ---------------- */

export interface MaintJobRow {
  jobId: number;
  jobType?: string;
  jobName?: string;
  paramsJson?: string;
  status: number;
  progress: number;
  message?: string | null;
  backupJobId?: number | null;
  createUser?: string | null;
  createTime?: string | null;
  startTime?: string | null;
  finishTime?: string | null;
  traceId?: string | null;
}

export interface MaintJobDetail {
  job: MaintJobRow;
  steps: Array<{
    idKey: number;
    jobId: number;
    step: string;
    message: string;
    affected?: number | null;
    logTime?: string | null;
  }>;
}

export interface CleanStep {
  no: number;
  step: string;
  tableName: string;
  dateField: string;
  kind: string;
  condition: string;
  rows: number;
  historyTable?: string | null;
  historyExists?: boolean;
}

export interface CleanPreview {
  planId: number;
  cutoffDate: string;
  expireTime: string;
  planValidHours: number;
  totalRows: number;
  affectedPersons: number;
  steps: CleanStep[];
  activeSessions: number;
  runningJobs: number;
  maintenanceMode: boolean;
  confirmText: string;
  backupJobId?: number | null;
  backupTime?: string | null;
  backupValid: boolean;
  warning?: string;
}

export interface CleanResult {
  jobId: number;
  planId: number;
  cutoffDate: string;
  backupJobId: number;
  steps: Array<{
    no: number;
    step: string;
    tableName: string;
    condition: string;
    planned: number;
    affected: number;
    elapsedMs: number;
  }>;
}

export interface SettlementGateItem {
  key: string;
  name: string;
  passed: boolean;
  detail: string;
  action?: string | null;
}

export interface SettlementGates {
  minDaysBefore: number;
  earliestCutoff: string;
  lastDate?: string | null;
  nextFrom: string;
  confirmText: string;
  backupValidHours: number;
  items: SettlementGateItem[];
  pendingRuns: number;
}

export interface SettlementLastDate {
  lastDate?: string | null;
  hasLast: boolean;
  nextFrom: string;
  earliestCutoff: string;
  minDaysBefore: number;
  tableExists: boolean;
  message: string;
}

export interface SettlementRun {
  runId: number;
  settleDate?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  runMode?: string | null;
  status: number;
  statusText: string;
  personCount: number;
  supplyTotal: string;
  consumeTotal: string;
  jobId?: number | null;
  message?: string | null;
  createUser?: string | null;
  createTime?: string | null;
  finishTime?: string | null;
  canBackfill: boolean;
}

export interface SettlementSummary {
  personCount: number;
  supply: string;
  take: string;
  consume: string;
  subsidy: string;
  balance: string;
  minDaysBefore: number;
  lastDate?: string | null;
}
