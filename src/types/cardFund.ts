/** 卡务中心 — 资金业务：接口数据结构（行数据 camelCase，请求体 PascalCase，与后端 DTO 保持一致） */

/* ---------------- 公共 ---------------- */

/**
 * 资金业务上下文：一个账户的人员、卡、帐户类别限额与四类余额。
 * 后端 FundBiz.Context 一次读取，六个页面共用。
 */
export interface CardFundContext {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptId?: number | null;
  deptNo?: string | null;
  deptName?: string | null;
  personIsDel?: boolean | null;
  cardNo?: string | null;
  typeNo?: string | null;
  typeName?: string | null;
  /** 只使用补贴的帐户类别：1 时补贴余额被本次发放覆盖，不再累加 */
  isOnlySubsidy?: number | null;
  /** 帐户类别保底余额，取款按「主账户 - 保底」计算可取款额 */
  minBalance?: number | null;
  validity?: number | null;
  validDate?: string | null;
  cardState?: number | null;
  balance?: number | null;
  smallBalance?: number | null;
  subsidyFund?: number | null;
  icBalance?: number | null;
  /** 1 表示已设置帐户密码 */
  pwdConfigured: number;
  /** 小账户上限，来自账户信息设置（全局单记录） */
  smallAccountMax?: number | null;
  infoCardType?: string | null;
  lockReasonText?: string | null;
  lastOpTime?: string | null;
}

/** 三类资金流水共用的查询行（后端 FundRecordRow） */
export interface CardFundRecordRow {
  idKey: number;
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  /** 操作前余额，报表据此还原时点余额 */
  beforeBalance?: number | null;
  opTime?: string | null;
  userNo?: string | null;
  remark?: string | null;
  dataType?: string | null;
  voucherNo?: string | null;
}

/** 资金动作审计（BS_FundLog）在详情接口里只回传常用列 */
export interface CardFundLogRow {
  idKey: number;
  requestNo?: string | null;
  voucherNo?: string | null;
  source?: string | null;
  opUser?: string | null;
  opTime?: string | null;
  clientIp?: string | null;
  remark?: string | null;
  /** 取全部标识 TAKE_ALL 等扩展信息 */
  ext2?: string | null;
}

export interface CardFundRecordDetail {
  record: CardFundRecordRow;
  fundLog?: CardFundLogRow | null;
}

export interface CardFundRecordQuery {
  personId?: number;
  keyword?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

/* ---------------- 充值存款 ---------------- */

export interface CardRechargeLimits {
  /** 单笔上限，0 表示不限制 */
  maxAmount: number;
  smallAccountMax: number;
  /** IC 卡且参数要求写卡时必须勾选「已写卡」 */
  requireCardWritten: boolean;
  isIcCard: boolean;
  defaultRemark?: string | null;
}

export interface CardRechargeContext {
  context: CardFundContext;
  limits: CardRechargeLimits;
}

export interface CardRechargePayload {
  PersonId: number;
  CardNo?: string;
  /** 十进制字符串，最多两位小数 */
  Amount: string;
  SmallAmount?: string;
  /** 界面展示的主账户余额，服务端核对不一致返回 40923 */
  BeforeBalance?: string;
  /** 卡片实读主账户余额（IC 卡读卡成功才传）；流水 Card_Balance 与 ST_Card.IC_Balance 按此计算 */
  CardBalance?: string;
  ClearSubsidy?: boolean;
  VoucherNo?: string;
  Remark?: string;
  RequestNo?: string;
  CardWritten?: boolean;
}

export interface CardRechargeResult {
  logId: number;
  flowId?: number;
  voucherNo?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  smallTransfer?: number | null;
  beforeBalance?: number | null;
  afterBalance?: number | null;
  /** 卡片口径的操作前/后余额（IC 卡实读值；ID 卡/未读卡不返回） */
  cardBeforeBalance?: number | null;
  cardAfterBalance?: number | null;
  smallBalance?: number | null;
  subsidyCleared?: boolean;
  opUser?: string | null;
  opTime?: string | null;
  /** 同一请求号重复提交时返回首次结果 */
  duplicate?: boolean;
}

/* ---------------- 用户取款 ---------------- */

export interface CardWithdrawLimits {
  maxAmount: number;
  /** 主账户余额减帐户类别保底余额 */
  withdrawable: number;
  minBalance: number;
  /** 1 才允许「取全部」，来自 CS 参数 IsShowTakeAll 或 BS 配置 */
  showTakeAll: number;
  /** 取款是否按帐户类别规则清空补贴 */
  subsidyWillClear: boolean;
  pwdConfigured: boolean;
  lockUntil?: string | null;
  defaultRemark?: string | null;
}

export interface CardWithdrawContext {
  context: CardFundContext;
  limits: CardWithdrawLimits;
}

export interface CardWithdrawPayload {
  PersonId: number;
  CardNo?: string;
  Amount?: string;
  BeforeBalance?: string;
  /** 卡片实读主账户余额（IC 卡读卡成功才传）；流水 Card_Balance 与 ST_Card.IC_Balance 按此计算 */
  CardBalance?: string;
  Password?: string;
  TakeAll?: boolean;
  Remark?: string;
  RequestNo?: string;
  CardWritten?: boolean;
}

export interface CardWithdrawResult {
  logId: number;
  flowId?: number;
  voucherNo?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  beforeBalance?: number | null;
  afterBalance?: number | null;
  /** 卡片口径的操作前/后余额（IC 卡实读值；ID 卡/未读卡不返回） */
  cardBeforeBalance?: number | null;
  cardAfterBalance?: number | null;
  takeAll?: boolean;
  subsidyCleared?: boolean;
  opUser?: string | null;
  opTime?: string | null;
  duplicate?: boolean;
}

export interface CardFundPasswordPayload {
  PersonId: number;
  Password: string;
}

export interface CardFundPasswordResult {
  ok: boolean;
  /** 剩余可尝试次数 */
  remaining: number;
}

/* ---------------- 小金额转账 ---------------- */

export interface CardTransferLimits {
  maxAmount: number;
  /** 可转账额 = 主账户余额（不扣保底余额） */
  transferable: number;
  smallBalance: number;
  smallAccountMax: number;
  smallAvailable: number;
  isIcCard: boolean;
  checkSmallMax: boolean;
  requireCardWritten: boolean;
  pwdConfigured: boolean;
  lockUntil?: string | null;
  defaultRemark?: string | null;
}

export interface CardTransferContext {
  context: CardFundContext;
  limits: CardTransferLimits;
}

export interface CardTransferPayload {
  PersonId: number;
  CardNo?: string;
  Amount: string;
  BeforeBalance?: string;
  /** 卡片实读主账户余额（IC 卡读卡成功才传）；流水 Card_Balance 与 ST_Card.IC_Balance 按此计算 */
  CardBalance?: string;
  Password?: string;
  Remark?: string;
  RequestNo?: string;
  CardWritten?: boolean;
}

export interface CardTransferResult {
  logId: number;
  flowId?: number;
  voucherNo?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  beforeBalance?: number | null;
  afterBalance?: number | null;
  /** 卡片口径的操作前/后余额（IC 卡实读值；ID 卡/未读卡不返回） */
  cardBeforeBalance?: number | null;
  cardAfterBalance?: number | null;
  smallBalance?: number | null;
  smallBalanceAfter?: number | null;
  subsidyCleared?: boolean;
  opUser?: string | null;
  opTime?: string | null;
  duplicate?: boolean;
}

/* ---------------- 补贴发放 ---------------- */

/** 发放范围：至少选择部门、帐户类别、人员之一 */
export interface CardSubsidyScope {
  DeptIds?: number[];
  TypeNos?: string[];
  PersonIds?: number[];
}

export interface CardSubsidyPreviewPayload {
  SubsidyDate: string;
  Amount: string;
  DataType: number;
  Scope: CardSubsidyScope;
  Remark?: string;
  RequestNo?: string;
}

export interface CardSubsidyPersonRow {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptName?: string | null;
  cardNo?: string | null;
  typeNo?: string | null;
  typeName?: string | null;
  isOnlySubsidy: number;
  cardState?: number | null;
  balance?: number | null;
  subsidyFund?: number | null;
}

export interface CardSubsidyPreviewResult {
  subsidyDate: string;
  amount: number;
  dataType: number;
  scopeText: string;
  personCount: number;
  totalAmount: number;
  /** 单批人数上限 */
  maxPersons: number;
  /** 每批提交人数 */
  batchSize: number;
  /** 预览只回传前 50 人 */
  items: CardSubsidyPersonRow[];
}

export interface CardSubsidyBatchRow {
  batchNo: string;
  subsidyDate: string;
  amount: number;
  dataType: number;
  scopeDesc?: string | null;
  personCount: number;
  totalAmount: number;
  successCount: number;
  failCount: number;
  /** DRAFT / RUNNING / DONE / PARTIAL / FAILED / REVERSED */
  status?: string | null;
  remark?: string | null;
  createUser?: string | null;
  createTime?: string | null;
  finishTime?: string | null;
}

export interface CardSubsidyBatchItemRow {
  batchNo: string;
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  amount: number;
  /** PENDING / SUCCESS / FAILED / SKIPPED */
  status?: string | null;
  errorMessage?: string | null;
  opTime?: string | null;
}

export interface CardSubsidyBatchDetail {
  batch: CardSubsidyBatchRow;
  items: CardSubsidyBatchItemRow[];
}

export interface CardSubsidyCreateResult {
  batchNo: string;
  personCount: number;
  totalAmount: number;
  status: string;
  scopeText: string;
}

export interface CardSubsidyRunResult {
  batchNo: string;
  status: string;
  personCount: number;
  successCount: number;
  failCount: number;
  thisRunSuccess: number;
  thisRunFail: number;
  thisRunSkipped: number;
}

export interface CardSubsidyReverseResult {
  batchNo: string;
  status: string;
  reversed: number;
  failed: number;
}

export interface CardSubsidyCollectPayload {
  PersonId: number;
  /** 不传表示领取全部补贴余额 */
  Amount?: string;
  Remark?: string;
  RequestNo?: string;
}

export interface CardSubsidyCollectResult {
  idKey: number;
  logId?: number;
  voucherNo?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  subsidyBefore?: number | null;
  subsidyAfter?: number | null;
  opUser?: string | null;
  opTime?: string | null;
  duplicate?: boolean;
}

export interface CardSubsidyRevokeResult {
  idKey: number;
  logId: number;
  sourceId: number;
  amount: number;
  subsidyAfter: number;
}

export interface CardSubsidyClearPayload {
  SubsidyBegin: string;
  SubsidyEnd: string;
  ConsumeBegin: string;
  ConsumeEnd: string;
  /** 必须与参数 Card.Subsidy.ClearConfirm 完全一致 */
  ConfirmText: string;
  RequestNo?: string;
}

export interface CardSubsidyClearResult {
  executed: boolean;
  subsidyBegin: string;
  subsidyEnd: string;
  consumeBegin: string;
  consumeEnd: string;
  opUser?: string | null;
  opTime?: string | null;
}

/* ---------------- 支付订单与日志 ---------------- */

export interface CardPayOrderRow {
  idKey: number;
  /** TEMP 临时表、REC 正式表 */
  source?: string | null;
  personId?: number | null;
  personNo?: string | null;
  personName?: string | null;
  cardNo?: string | null;
  orderId?: string | null;
  barCode?: string | null;
  consumeFund?: number | null;
  subsidyFund?: number | null;
  consumeTime?: string | null;
  /** 0 待提交、1 成功、2 失败、3 待对账 */
  payState?: number | null;
  payType?: string | null;
  mocNo?: string | null;
  systemNo?: string | null;
  recvInfo?: string | null;
  repastNo?: string | null;
  wareId?: string | null;
  consumeMode?: number | null;
  beforeFund?: number | null;
  noteType?: string | null;
  noteText?: string | null;
  noteUser?: string | null;
  noteTime?: string | null;
}

export interface CardPayOrderQuery {
  dateFrom?: string;
  dateTo?: string;
  cardNo?: string;
  orderId?: string;
  keyword?: string;
  payState?: number;
  payType?: string;
  page?: number;
  pageSize?: number;
}

export interface CardPayOrderPage {
  total: number;
  items: CardPayOrderRow[];
  dateFrom: string;
  dateTo: string;
}

export interface CardPayOrderSummary {
  dateFrom: string;
  dateTo: string;
  orderCount: number;
  successAmount: number;
  failCount: number;
  timeoutCount: number;
  pendingCount: number;
}

export interface CardPayOrderNoteRow {
  idKey: number;
  orderId?: string | null;
  payStateSnapshot: number;
  noteType?: string | null;
  noteText?: string | null;
  opUser?: string | null;
  opTime?: string | null;
}

export interface CardPayOrderDetail {
  order: CardPayOrderRow;
  notes: CardPayOrderNoteRow[];
}

export interface CardPayOrderNotePayload {
  /** CHECKED 已核对、REPOSTED 已补记、SUSPECT 疑似丢单 */
  NoteType: string;
  NoteText?: string;
}

export interface CardPayOrderNoteResult {
  idKey: number;
  orderId?: string | null;
  noteType: string;
  noteTypeText?: string | null;
  payState: number;
  opUser?: string | null;
  opTime?: string | null;
}
