/** 消费管理 - 业务处理（900221–900225）接口类型。
 *  字段与后端 DTO 一一对应（两套后端都用 camelCase 属性名，序列化结果一致）。 */

/** 流水/纠错的统一查询条件（900221 / 900222 共用） */
export interface ConsumeRecordQuery {
  beginTime?: string;
  endTime?: string;
  /** consume 按消费时间、download 按上传时间（文档 4.3） */
  timeMode?: 'consume' | 'download';
  keyword?: string;
  personNo?: string;
  personId?: number;
  mocNo?: string;
  repastNo?: string;
  wareId?: number;
  fundFrom?: number;
  fundTo?: number;
  consumeMode?: number;
  dataType?: number;
  bizType?: number;
  opUser?: string;
  systemNo?: string;
  page?: number;
  pageSize?: number;
}

/** 流水行（V_BS_ConsumeFlow） */
export interface ConsumeFlowRow {
  idKey: number;
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptId?: number | null;
  deptName?: string | null;
  systemNo?: string | null;
  consumeMode: number;
  consumeTime: string;
  consumeFund: number;
  beforeFund?: number | null;
  consumeCopy?: number | null;
  consumeTimeLen?: number | null;
  consumeCapacity?: number | null;
  repastNo?: string | null;
  repastName?: string | null;
  wareId?: number | null;
  wareName?: string | null;
  mocNo?: string | null;
  mocName?: string | null;
  comNo?: string | null;
  cardBalance: number;
  dbBalance?: number | null;
  smallAccount?: number | null;
  dataType: number;
  remark?: string | null;
  downloadTime?: string | null;
  orderId?: string | null;
  barCode?: string | null;
  bizType?: number | null;
  batchNo?: string | null;
  opUser?: string | null;
}

export interface ConsumeFlowDetailRow {
  detailId: number;
  orderNo?: string | null;
  wareId?: number | null;
  wareNo?: string | null;
  wareName?: string | null;
  wareCopies?: number | null;
  wareBeforePrice?: number | null;
  warePrice?: number | null;
  wareFunds?: number | null;
  remark?: string | null;
  rowType?: number | null;
}

export interface ConsumeTraceRow {
  logId: number;
  traceId?: string | null;
  opType: number;
  targetTable?: string | null;
  targetId?: number | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  fundDelta?: number | null;
  balanceAfter?: number | null;
  result: number;
  errorCode?: string | null;
  errorMsg?: string | null;
  operatorNo?: string | null;
  opTime: string;
  remark?: string | null;
}

export interface ConsumeFlowSummary {
  total: number;
  positiveFund: number;
  negativeFund: number;
  netFund: number;
  personCount: number;
}

export interface ConsumeFlowPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeFlowRow[];
  summary: ConsumeFlowSummary;
}

export interface ConsumeFlowDetail {
  row: ConsumeFlowRow;
  canCorrect: boolean;
  blockReason?: string | null;
  settleDate?: string | null;
  details: ConsumeFlowDetailRow[];
  cardNo?: string | null;
}

/* ---------------- 消费纠错（900222） ---------------- */

export interface ConsumeCorrectionCandidate {
  row: ConsumeFlowRow;
  /** 不可纠错的第一个原因（V0501 已纠错 / V0502 已结算 / V0503 已冲正 / V0505 卡状态 / V0507 本人录入） */
  canCorrect: boolean;
  blockReason?: string | null;
}

export interface ConsumeCorrectionCandidatePage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeCorrectionCandidate[];
  settleDate?: string | null;
}

export interface ConsumeCorrectionPreview {
  idKey: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  consumeTime: string;
  consumeFund: number;
  refundFund: number;
  smallRefund: number;
  cardBalance: number;
  balanceAfter: number;
  dbBalance: number;
  icBalance?: number | null;
  /** IC 卡物理写卡：真实卡号仅用于 expectCardNo 校验，界面显示脱敏的 cardNo */
  cardNoFull?: string | null;
  /** 是否要求先写物理卡（IC 卡且参数开启） */
  requireCardWrite?: boolean;
  isIcCard?: boolean;
  /** 写卡应写入的卡内余额（退款后） */
  writeBalance?: number;
  reasonTypes: Array<{ value: number; label: string }>;
  confirmToken: string;
  expireMinutes: number;
}

export interface ConsumeCorrectionRequest {
  idKey: number;
  reasonType?: number;
  reason?: string;
  confirmToken?: string;
  /** IC 卡已写物理卡 */
  cardWritten?: boolean;
  /** 写卡时读到的真实卡号（防拿错卡） */
  writeCardNo?: string;
}

/** 纠错结果：冲销记录 + 被纠错的原流水 + 留痕（文档 5.6 的“结果可回溯”） */
export interface ConsumeCorrectionResult {
  source?: ConsumeFlowRow | null;
  reversal?: ConsumeFlowRow | null;
  logs?: ConsumeTraceRow[];
  reversalId?: number | null;
  refundFund?: number;
  smallRefund?: number;
  cardBalance?: number;
  dbBalance?: number;
  traceId?: string;
  reasonName?: string | null;
  idempotent?: boolean;
  message?: string;
}

/* ---------------- 手工补消费（900223） ---------------- */

export interface ConsumeManualPersonRow {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptId?: number | null;
  deptName?: string | null;
  cardNo?: string | null;
  typeNo?: string | null;
  cardBalance: number;
  smallBalance?: number | null;
  cardState?: number | null;
  /** 是否 IC 卡（IC 卡补消费/撤销强制写卡） */
  isIcCard?: boolean;
}

export interface ConsumeManualRepastRow {
  repastNo: string;
  repastName?: string | null;
  bgnTime?: string | null;
  endTime?: string | null;
  price: number;
}

export interface ConsumeManualMocRow {
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
  areaName?: string | null;
  limitFund: number;
  unusedMode?: number;
}

export interface ConsumeManualWareRow {
  wareId: number;
  wareNo?: string | null;
  wareName?: string | null;
  warePrice: number;
  wareUnit?: string | null;
  systemNo?: string | null;
}

export interface ConsumeManualOptions {
  persons: ConsumeManualPersonRow[];
  repasts: ConsumeManualRepastRow[];
  mocs: ConsumeManualMocRow[];
  wares: ConsumeManualWareRow[];
  person?: ConsumeManualPersonRow | null;
  defaultRepastNo?: string | null;
  settleDate?: string | null;
  warnBalance: number;
  separateRow: boolean;
}

export interface ConsumeManualRequest {
  personId?: number;
  systemNo?: string;
  consumeMode?: number;
  consumeTime?: string;
  fund?: number;
  consumeCopy?: number;
  consumeTimeLen?: number;
  consumeCapacity?: number;
  repastNo?: string;
  mocNo?: string;
  wareId?: number;
  warePrice?: number;
  reasonType?: number;
  reason?: string;
  duplicateConfirmed?: boolean;
  /** IC 卡已写物理卡（手工补消费 IC 卡强制写卡） */
  cardWritten?: boolean;
  /** 写卡时读到的真实卡号（防拿错卡） */
  writeCardNo?: string;
}

export interface ConsumeManualPreview {
  personId?: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  /** 真实卡号：仅用于写卡 expectCardNo 校验，界面显示脱敏的 cardNo */
  cardNoFull?: string | null;
  isIcCard?: boolean;
  /** 是否强制先写物理卡：手工补消费只要 IC 卡即为 true */
  requireCardWrite?: boolean;
  icBalance?: number | null;
  /** 写卡应写入的卡内余额（补记后） */
  writeBalance?: number;
  cardBalance: number;
  balanceAfter: number;
  fund: number;
  smallDeduct: number;
  mocLimit: number;
  /** 实际生效的餐别编号（未选餐别时为按当前时段取的默认餐别） */
  repastNo?: string | null;
  repastName?: string | null;
  wareName?: string | null;
  belowWarn: boolean;
  warnBalance: number;
  duplicate: boolean;
  duplicateHint?: string | null;
}

/** 撤销补录预览（IC 卡撤销同样强制写卡） */
export interface ConsumeManualRevokePreview {
  idKey: number;
  personId?: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  cardNoFull?: string | null;
  consumeTime?: string | null;
  consumeFund: number;
  refundFund: number;
  cardBalance: number;
  balanceAfter: number;
  isIcCard?: boolean;
  requireCardWrite?: boolean;
  icBalance?: number | null;
  writeBalance?: number;
}

export interface ConsumeManualRevokeRequest {
  cardWritten?: boolean;
  writeCardNo?: string;
}

export interface ConsumeManualRecordRow {
  row: ConsumeFlowRow;
  revoked: boolean;
  canRevoke: boolean;
}

export interface ConsumeManualRecordPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeManualRecordRow[];
  settleDate?: string | null;
}

export interface ConsumeManualReason {
  value: number;
  label: string;
}

/* ---------------- U 盘导入（900224） ---------------- */

export interface ConsumeImportBatchRow {
  batchNo: string;
  fileName?: string | null;
  fileHash?: string | null;
  mocNo?: string | null;
  rowTotal: number;
  rowSuccess: number;
  rowFail: number;
  rowSkip: number;
  status: number;
  statusText?: string | null;
  operatorNo?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  errorMsg?: string | null;
  filePath?: string | null;
}

export interface ConsumeImportItemRow {
  itemId: number;
  batchNo?: string | null;
  lineNo: number;
  rawText?: string | null;
  cardNo?: string | null;
  personId?: number | null;
  consumeTime?: string | null;
  fund?: number | null;
  mode?: number | null;
  dataType?: number | null;
  /** 0 待入库、1 已入库、2 跳过、3 错误 */
  result: number;
  reason?: string | null;
  targetId?: number | null;
}

export interface ConsumeImportBatchPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeImportBatchRow[];
}

export interface ConsumeImportItemPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeImportItemRow[];
  batch?: ConsumeImportBatchRow | null;
}

export interface ConsumeImportUploadResult {
  batchNo: string;
  fileName: string;
  size: number;
  lines: number;
  fileHash: string;
  status: number;
  message: string;
}

export interface ConsumeImportParseResult {
  batchNo: string;
  total: number;
  canImport: number;
  skipped: number;
  failed: number;
  status: number;
  confirmToken: string;
  expireMinutes: number;
  message: string;
}

export interface ConsumeImportConfirmRequest {
  confirmToken?: string;
  amountConfirmed?: boolean;
}

export interface ConsumeImportConfirmResult {
  batchNo: string;
  status: number;
  consumeCount?: number;
  fakeCount?: number;
  supplyCount?: number;
  takeCount?: number;
  transferCount?: number;
  personCount?: number;
  reversed?: number;
  traceId?: string;
  idempotent?: boolean;
  message: string;
}

/* ---------------- 异常与冲正（900225） ---------------- */

export interface ConsumeExceptRow {
  idKey: number;
  cardNo?: string | null;
  consumeMode?: number | null;
  consumeTimeRaw?: string | null;
  consumeFund?: number | null;
  consumeCopy?: number | null;
  consumeCapacity?: number | null;
  wareNo?: string | null;
  mocNo?: string | null;
  cardBalance?: number | null;
  downloadTime?: string | null;
  /** 1 已转冲正、2 已忽略、3 待复核，null 表示未处置 */
  action?: number | null;
  remark?: string | null;
  info1?: string | null;
  info2?: string | null;
  info3?: string | null;
}

export interface ConsumeExceptItem {
  row: ConsumeExceptRow;
  consumeTime?: string | null;
  timeText: string;
  timeValid: boolean;
  personId?: number | null;
  personName?: string | null;
  tags: Array<{ code: string; text: string; color: string }>;
  actionText: string;
}

export interface ConsumeExceptPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeExceptItem[];
  threshold: number;
  actions: Array<{ value: number; label: string }>;
}

export interface ConsumeExceptHandleRequest {
  action?: number;
  remark?: string;
}

export interface ConsumeReversalRow {
  reversalNo: string;
  sourceTable?: string | null;
  sourceId: number;
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  fund: number;
  reasonType: number;
  reasonText?: string | null;
  reason?: string | null;
  status: number;
  statusText?: string | null;
  applyUser?: string | null;
  applyTime?: string | null;
  approveUser?: string | null;
  approveTime?: string | null;
  approveRemark?: string | null;
  executeTime?: string | null;
  execId?: number | null;
  traceId?: string | null;
}

export interface ConsumeReversalPage {
  total: number;
  page: number;
  pageSize: number;
  items: ConsumeReversalRow[];
  threshold: number;
}

export interface ConsumeReversalRequest {
  sourceId?: number;
  fund?: number;
  reasonType?: number;
  reason?: string;
}

export interface ConsumeReversalDecisionRequest {
  approved?: boolean;
  approveRemark?: string;
}

export interface ConsumeReversalDetail {
  order: ConsumeReversalRow;
  source?: ConsumeFlowRow | null;
  logs: ConsumeTraceRow[];
  executable: boolean;
  canApprove: boolean;
  threshold: number;
  /** IC 卡物理写卡（真实卡号仅用于 expectCardNo 校验） */
  cardNoFull?: string | null;
  requireCardWrite?: boolean;
  isIcCard?: boolean;
  /** 写卡应写入的卡内余额（退款后） */
  writeBalance?: number;
  timeline: Array<{ key: string; text: string; user?: string | null; time?: string | null; done: boolean }>;
}

/** 执行冲正的写卡凭据（可选，兼容旧的空 body 调用） */
export interface ConsumeReversalExecuteRequest {
  cardWritten?: boolean;
  writeCardNo?: string;
}

export interface ConsumeReversalActionResult {
  reversalNo: string;
  status: number;
  traceId?: string;
  newId?: number | null;
  refundFund?: number;
  smallRefund?: number;
  cardBalance?: number;
  idempotent?: boolean;
  message: string;
}
