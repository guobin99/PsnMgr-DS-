/**
 * 结算与报表 - 类型定义
 * 依据《人脸通BS系统-卡务中心-结算与报表详细设计文档》第 3.4 节：
 * 所有报表接口返回「列定义 + 数据行 + 合计 + 分页」四段结构，前端按列定义渲染，
 * 不在前端硬编码列宽与合计规则。
 */

/** 列类型：state 由前端映射为状态标签 */
export type ReportColumnType = 'string' | 'money' | 'int' | 'date' | 'state';

/** 服务端下发的列定义 */
export interface ReportColumn {
  key: string;
  title: string;
  type: ReportColumnType;
  width?: number;
  /** 为真时前端显示合计行 */
  sum?: boolean;
}

export interface ReportPaging {
  page: number;
  pageSize: number;
  total: number;
}

/** 数据行：按列定义取值 */
export type ReportRow = Record<string, string | number | null | undefined>;

/** 报表接口的公共四段结构 */
export interface ReportResult {
  reportKey: string;
  reportName?: string;
  generatedAt: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  summary?: ReportRow | null;
  paging?: ReportPaging | null;
  notes?: string[];
  /** 口径标注：实时 / 推算 / 快照，页面以角标展示 */
  basis?: string | null;
  /** 数据截止日 */
  asOf?: string | null;
}

/* ---------------- 通用查询参数 ---------------- */

export interface ReportQuery {
  /** 起始日（含），yyyy-MM-dd */
  from?: string;
  /** 截止日（含），yyyy-MM-dd */
  to?: string;
  /** 部门编号，逗号分隔；空表示按权限范围 */
  deptNos?: string;
  includeDeleted?: boolean;
  page?: number;
  pageSize?: number;
}

/* ---------------- 会计出纳报表 ---------------- */

export interface CashierReportQuery extends ReportQuery {
  /** 出纳员编号；空表示全部（仅管理员可切换） */
  cashierNo?: string;
  /** 补贴是否计入现金 */
  subsidyAsCash?: boolean;
}

export interface CashierCardSummary {
  beginBalance: number;
  income: number;
  expense: number;
  endBalance: number;
  /** 现金净额（不含补贴，或按开关计入） */
  netCash: number;
  /** 应缴金额（过程输出 Mny_Sum） */
  payable?: number | null;
  consumeCount?: number | null;
  consumeFund?: number | null;
}

export interface CashierReportResult extends ReportResult {
  /** 收支汇总区间 */
  from: string;
  to: string;
  cashierNo?: string | null;
  cashierName?: string | null;
  subsidyAsCash: boolean;
  cards: CashierCardSummary;
  /** 押金卡费子表 */
  foregift?: ReportResult | null;
}

export interface CashierVoucherResult {
  text: string;
  from: string;
  to: string;
  netCash: number;
}

/* ---------------- 账户余额表 ---------------- */

export type BalanceViewMode = 'summary' | 'detail';

export interface BalanceQuery extends ReportQuery {
  /** 截止日，默认今天 */
  asOf?: string;
  /** 明细视图的附加列白名单：small, subsidy, state, endFund */
  viewColumns?: string;
  keyword?: string;
}

export interface BalanceSummaryResult extends ReportResult {
  /** 汇总总额，便于数字卡直接使用 */
  totalPersons: number;
  totalBalance: number;
}

/** 人员明细：summary 为当前页合计，totals 为全部合计（文档 5.4） */
export interface BalanceDetailResult extends ReportResult {
  totals?: ReportRow | null;
}

/* ---------------- 卡状态统计表 ---------------- */

export type CardStateMode = 'opendate' | 'stock';

export interface CardStateQuery extends ReportQuery {
  /** 卡类编号，逗号分隔 */
  typeNos?: string;
  /** opendate 按开户日期（调用 CS 过程）、stock 按当前存量（直查表） */
  mode?: CardStateMode;
  compare?: boolean;
}

export interface CardStateSummary {
  cardCount: number;
  usingCount: number;
  lossCount: number;
  logoutCount: number;
}

export interface CardStateReportResult extends ReportResult {
  mode: CardStateMode;
  compare: boolean;
  totals: CardStateSummary;
  /** 挂失率预警阈值（参数 Report.LossRate.Warn） */
  lossWarnRate: number;
  /** 环比只在按月或按周且同口径时提供 */
  compareAvailable: boolean;
  prevTotals?: CardStateSummary | null;
  /** 卡类字典（来自 ST_CardType），供页面卡类多选直接使用 */
  typeOptions?: { typeNo: string; typeName?: string | null }[];
}

export interface CardStateTrendPoint {
  period: string;
  cardCount: number;
  lossCount: number;
}

export interface CardStateTrendResult {
  mode: CardStateMode;
  points: CardStateTrendPoint[];
}

/* ---------------- 资金明细报表 ---------------- */

export interface FundDetailQuery extends ReportQuery {
  /** 七类流水，逗号分隔：RECHARGE,TAKE,TRANSFER,SUBSIDY,CONSUME,REFUND,ALTER */
  types?: string;
  /** 方向：IN 入、OUT 出、INNER 内部、CONSUME 消费 */
  direction?: string;
  keyword?: string;
}

export interface FundDetailSummary {
  income: number;
  expense: number;
  net: number;
  consume: number;
  count: number;
}

/* ---------------- 人员花名册 ---------------- */

export interface RosterQuery extends ReportQuery {
  /** 仅有卡人员 */
  onlyWithCard?: boolean;
  keyword?: string;
  /** 附加列白名单：cert,mobile,state,openDate,validDate */
  viewColumns?: string;
}

/* ---------------- 导出任务 ---------------- */

export type ReportJobStatus = 0 | 1 | 2 | 3 | 4;

export interface ReportJob {
  jobNo: string;
  reportKey: string;
  reportName: string;
  status: ReportJobStatus;
  statusText: string;
  rowCount?: number | null;
  fileName?: string | null;
  fileSize?: number | null;
  errorMsg?: string | null;
  createUser?: string | null;
  createTime?: string | null;
  startTime?: string | null;
  finishTime?: string | null;
  expireTime?: string | null;
  /** 可下载时给出下载地址（同源接口） */
  downloadUrl?: string | null;
}

/** 同步导出返回文件；异步导出返回任务信息 */
export interface ReportExportAsyncResult {
  jobNo: string;
  rowCount: number;
  message?: string;
}
