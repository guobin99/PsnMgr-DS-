/**
 * 消费管理 - 基础资料 类型定义。
 *
 * 命名约定：接口返回一律 camelCase（后端 DTO 已是 camelCase），
 * 提交体沿用后端 `[FromBody]` 的 PascalCase 字段名，二者不混用，
 * 避免「读回来是小写、提交要大写」时在页面里反复转换。
 */

/** 分页返回：所有列表接口统一这一层 */
export interface ConsumePage<T> {
  total: number;
  items: T[];
  /** 现场口径：食堂 / 场所，由参数 Consume.Area.Label 决定 */
  areaLabel?: string;
}

/** 启停请求：Force 用于「有引用仍要停用」的确认 */
export interface ConsumeStatusRequest {
  Enabled: boolean;
  Force?: boolean;
  Reason?: string;
}

/* ---------------- 区域与食堂（900201） ---------------- */

export interface ConsumeSectionRow {
  sectNo: string;
  sectName: string;
  remark?: string | null;
  enabled: boolean;
  sortNo: number;
  areaCount: number;
  enabledAreaCount: number;
}

export interface ConsumeAreaRow {
  areaNo: string;
  areaName: string;
  sectNo?: string | null;
  sectName?: string | null;
  remark?: string | null;
  manager?: string | null;
  tel?: string | null;
  enabled: boolean;
  sortNo: number;
  costCenter?: string | null;
  updateTime?: string | null;
  mocCount: number;
}

export interface ConsumeSectionRequest {
  SectName?: string;
  Remark?: string;
  SortNo?: number;
  Enabled?: boolean;
}

export interface ConsumeAreaRequest {
  AreaName?: string;
  SectNo?: string;
  ParentAreaNo?: string;
  Remark?: string;
  Manager?: string;
  Tel?: string;
  CostCenter?: string;
  SortNo?: number;
  Enabled?: boolean;
}

export interface ConsumeAreaTreeNode {
  value: string;
  title: string;
  selectable: boolean;
  children?: ConsumeAreaTreeNode[];
}

export interface ConsumeAreaTree {
  nodes: ConsumeAreaTreeNode[];
  areas: ConsumeAreaRow[];
  areaLabel?: string;
}

export interface ConsumeAreaReferences {
  areaNo: string;
  deletable: boolean;
  mocCount: number;
  mocs: string[];
  message?: string | null;
}

/* ---------------- 餐别（900202） ---------------- */

export interface ConsumeRepastRow {
  repastNo: string;
  repastName: string;
  bgnTime?: string | null;
  endTime?: string | null;
  price: number;
  limitTimes: number;
  limitFunds: number;
  secondPrice: number;
  remark?: string | null;
  enabled: boolean;
  sortNo: number;
  crossDay: boolean;
}

/** 时间轴泳道：bgnMinute/endMinute 已换算成 0–1440 的分钟数，跨天时段尾端超过 1440 */
export interface ConsumeRepastLane {
  repastNo: string;
  repastName: string;
  bgnTime: string;
  endTime: string;
  bgnMinute: number;
  endMinute: number;
  price: number;
}

export interface ConsumeRepastRequest {
  RepastName?: string;
  BgnTime?: string;
  EndTime?: string;
  CrossDay?: boolean;
  Price?: number;
  SecondPrice?: number;
  LimitTimes?: number;
  LimitFunds?: number;
  Remark?: string;
  SortNo?: number;
  Enabled?: boolean;
}

/* ---------------- 菜谱类别 / 商品类别（共用 ware-types） ---------------- */

/** usage：menu=菜谱类别（System_No=SF），goods=商品类别（System_No=XF） */
export type ConsumeWareUsage = 'menu' | 'goods';

export interface ConsumeWareTypeRow {
  typeNo: string;
  typeName: string;
  remark?: string | null;
  typeMode: number;
  enabled: boolean;
  sortNo: number;
  sfCount: number;
  xfCount: number;
  refCount: number;
  usage?: string | null;
  modeMismatch: boolean;
}

export interface ConsumeWareTypeRequest {
  Usage?: string;
  TypeName?: string;
  Remark?: string;
  SortNo?: number;
  Enabled?: boolean;
}

/* ---------------- 菜谱信息 / 商品档案（共用 wares） ---------------- */

export interface ConsumeWareRow {
  wareId: number;
  systemNo?: string | null;
  wareNo?: string | null;
  wareName?: string | null;
  warePrice: number;
  wareDiscount: number;
  wareUnit?: string | null;
  wareType?: string | null;
  typeName?: string | null;
  warePy?: string | null;
  barCode?: string | null;
  remark?: string | null;
  enabled: boolean;
  sortNo: number;
  updateTime?: string | null;
  photoTime?: string | null;
  hasPhoto: number;
  pyLocked: boolean;
  aliasName?: string | null;
  packSize?: number | null;
  dishRefCount: number;
  consumeRefs?: string[] | null;
}

export interface ConsumeWareRequest {
  SystemNo?: string;
  WareNo?: string;
  WareName?: string;
  WareType?: string;
  WarePrice?: number;
  WareDiscount?: number;
  WareUnit?: string;
  BarCode?: string;
  Remark?: string;
  SortNo?: number;
  Enabled?: boolean;
  PyLocked?: boolean;
  AliasName?: string;
  PackSize?: number;
  /** 修改时回传，后端按 BS_Update_Time 做乐观锁 */
  UpdateTime?: string;
}

export interface ConsumeWareImportRow {
  wareId: number;
  exists: boolean;
  wareNo: string;
  wareName: string;
  wareType: string;
  warePrice: number;
  wareDiscount: number;
  wareUnit: string;
  barCode: string;
  remark: string;
  enabled: boolean;
}

export interface ConsumeWareImportPlan {
  total: number;
  valid: number;
  invalid: number;
  createCount: number;
  updateCount: number;
  errorsTruncated: boolean;
  errors: Array<{ row?: number; wareNo?: string; message?: string }>;
  rows: ConsumeWareImportRow[];
}

export interface ConsumeBatchPriceRequest {
  SystemNo?: string;
  WareIds?: number[];
  /** percent = 按比例（5 表示 +5%），amount = 统一金额 */
  Mode?: 'percent' | 'amount';
  Value?: number;
  Preview?: boolean;
}

export interface ConsumeBatchPriceResult {
  mode: string;
  value: number;
  total: number;
  changed: number;
  items: Array<{ wareId: number; wareNo: string; wareName: string; before: number; after: number }>;
  truncated?: boolean;
}

/* ---------------- 每日菜品（900204） ---------------- */

export interface ConsumeDishRow {
  idKey: number;
  areaNo?: string | null;
  weekNo: number;
  repastNo?: string | null;
  wareId: number;
  wareNo?: string | null;
  wareName?: string | null;
  price: number;
  enabled: boolean;
  duplicated: boolean;
  dupCount: number;
  remark?: string | null;
}

export interface ConsumeDishDup {
  areaNo?: string | null;
  weekNo: number;
  repastNo?: string | null;
  wareId: number;
  cnt: number;
  keepKey: number;
}

/** 一格 = 一个餐别在某天的完整菜品集合 */
export interface ConsumeDishCell {
  areaNo?: string | null;
  weekNo: number;
  repastNo: string;
  repastName?: string | null;
  count: number;
  empty: boolean;
  items: ConsumeDishRow[];
}

export interface ConsumeDishMatrix {
  areaNo?: string | null;
  weekNo: number;
  weekName: string;
  weekStart: string;
  repasts: Array<{ repastNo: string; repastName: string; bgnTime?: string; endTime?: string; enabled: boolean }>;
  cells: ConsumeDishCell[];
  disabledCount: number;
  disabledHint?: string | null;
  duplicateHint?: string | null;
}

export interface ConsumeDishCellRequest {
  AreaNo?: string;
  WeekNo: number;
  RepastNo?: string;
  Date?: string;
  WareIds?: number[];
}

export interface ConsumeDishCopyRequest {
  FromAreaNo?: string;
  FromWeekNo: number;
  FromRepastNo?: string;
  ToAreaNo?: string;
  ToWeekNo: number;
  ToRepastNo?: string;
  Date?: string;
  Overwrite: boolean;
}

/* ---------------- 打折类型（900206） ---------------- */

export type ConsumeDiscountRangeType = 'timepart' | 'timelen' | 'minute' | 'feast' | 'week';

export interface ConsumeDiscountRow {
  kind: number;
  name: string;
  defaultFund: number;
  alarmOverTime: number;
  option: number;
  isLeastConsume: boolean;
  leastFund: number;
  remark?: string | null;
  enabled: boolean;
  mocCount: number;
  timePartCount: number;
  minuteCount: number;
  timeLenCount: number;
  feastCount: number;
  weekCount: number;
  ruleCount: number;
  optionText?: string | null;
}

export interface ConsumeRangeRow {
  idKey?: number;
  repastNo?: string | null;
  bgn?: string | null;
  end?: string | null;
  discountNum?: number | null;
  bgnValue?: number | null;
  endValue?: number | null;
  extra?: number | null;
  bgnFloat?: number | null;
  endFloat?: number | null;
  date?: string | null;
  weekNo?: number | null;
  remark?: string | null;
}

export interface ConsumeDiscountRequest {
  Name?: string;
  DefaultFund?: number;
  AlarmOverTime?: number;
  Option?: number;
  IsLeastConsume?: boolean;
  LeastFund?: number;
  Remark?: string;
  Enabled?: boolean;
  ConfirmRemoveRanges?: boolean;
}

export interface ConsumeDiscountReferences {
  kind: number;
  deletable: boolean;
  mocCount: number;
  mocs: string[];
  ruleCount: number;
  message?: string | null;
}

/* ---------------- 餐别消费模式（900207） ---------------- */

export interface ConsumeMocModeRow {
  idKey: number;
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
  repastNo: string;
  repastName?: string | null;
  bgnTime?: string | null;
  endTime?: string | null;
  repastPrice: number;
  repastLimitTimes: number;
  repastLimitFunds: number;
  defaultMode: number;
  consumeMode: number;
  remark?: string | null;
  discountRate?: number | null;
  limitTimes?: number | null;
  limitFund?: number | null;
  updateTime?: string | null;
  limitTimesInherit: boolean;
  limitFundInherit: boolean;
  sameAsDefault: boolean;
}

export interface ConsumeMocModeRequest {
  MocNo?: string;
  RepastNo?: string;
  ConsumeMode: number;
  Remark?: string;
  DiscountRate?: number;
  LimitTimes?: number;
  LimitFund?: number;
}

export interface ConsumeMocModeCopyRequest {
  FromMocNo?: string;
  ToMocNos: string[];
  Overwrite: boolean;
}

/* ---------------- 终端机（900208） ---------------- */

export interface ConsumeTerminalRow {
  mocNo: string;
  mocName?: string | null;
  systemNo?: string | null;
  areaNo?: string | null;
  areaName?: string | null;
  mocType?: string | null;
  ipAddr?: string | null;
  addr485?: string | null;
  comNo?: string | null;
  consumeMode: number;
  keyType: number;
  discountKind: number;
  limitFund: number;
  limitDeal: number;
  unitNumber: number;
  unit: number;
  unitPrice: number;
  isFirstInput: boolean;
  isDiscount: boolean;
  isCorrect: boolean;
  isUseSubsidy: boolean;
  isOrderCtrl: boolean;
  kqMocType: number;
  kqUseType: number;
  telphone?: string | null;
  remark?: string | null;
  downloadStatus: number;
  downloadTime?: string | null;
  nameDownTime?: string | null;
  /** 本页最近一次 TERMINAL 下发任务的真实结果 */
  lastSyncStatus?: number | null;
  lastSyncTime?: string | null;
  lastSyncTaskNo?: string | null;
  lastSyncErrorMsg?: string | null;
  lastSyncText?: string | null;
  useKqServer: boolean;
  mocModel?: string | null;
  mocSn?: string | null;
  enabled: boolean;
  onlineStatus: number;
  /** 通讯状态读 ST_MOC.Comm_Status（1 联机 / 0 脱机），由消费服务维护 */
  commStatus?: number | null;
  commStatusText?: string | null;
  commContent?: string | null;
  busyText?: string | null;
  lastHeartbeat?: string | null;
  fwVersion?: string | null;
  faceCapacity?: number | null;
  faceCount?: number | null;
  syncPolicy: number;
  syncInterval?: number | null;
  bsRemark?: string | null;
  modeCount: number;
  useTypeLabel?: string | null;
  accessText?: string | null;
  /** 机型允许的消费模式码，逗号分隔 */
  allowedModes?: string | null;
}

/** GET /consume/terminals/{mocNo} 返回体：详情行包在 row 中，另有引用/模式等附加信息 */
export interface ConsumeTerminalDetail {
  row: ConsumeTerminalRow;
  references?: string[];
  modeCount?: number;
  allowedModes?: number[] | string | null;
  lastSync?: ConsumeSyncItemRow | null;
}

export interface ConsumeTerminalRequest {
  MocName?: string;
  AreaNo?: string;
  MocType?: string;
  IpAddr?: string;
  Addr485?: string;
  ComNo?: string;
  ConsumeMode?: number;
  KeyType?: number;
  DiscountKind?: number;
  LimitFund?: number;
  LimitDeal?: number;
  UnitNumber?: number;
  Unit?: number;
  UnitPrice?: number;
  IsFirstInput?: boolean;
  IsDiscount?: boolean;
  IsCorrect?: boolean;
  IsUseSubsidy?: boolean;
  IsOrderCtrl?: boolean;
  KqMocType?: number;
  KqUseType?: number;
  Telphone?: string;
  Remark?: string;
  MocModel?: string;
  MocSn?: string;
  Enabled?: boolean;
  SyncPolicy?: number;
  SyncInterval?: number;
  FwVersion?: string;
  FaceCapacity?: number;
  BsRemark?: string;
}

export interface ConsumeTerminalBatchRequest {
  AreaNo?: string;
  UseType?: number;
  ConsumeMode?: number;
  KeyType?: number;
  DiscountKind?: number;
  LimitFund?: number;
  LimitDeal?: number;
  IsFirstInput?: boolean;
  IsDiscount?: boolean;
  IsCorrect?: boolean;
  IsUseSubsidy?: boolean;
  IsOrderCtrl?: boolean;
}

export interface ConsumeSyncItemRow {
  itemId: number;
  taskNo: string;
  mocNo?: string | null;
  mocName?: string | null;
  status: number;
  retryCount: number;
  startTime?: string | null;
  finishTime?: string | null;
  costMs?: number | null;
  errorCode?: string | null;
  errorMsg?: string | null;
}

export interface ConsumeSyncTaskRow {
  taskNo: string;
  syncType?: string | null;
  sourceTable?: string | null;
  sourceKey?: string | null;
  mocTotal: number;
  successCount: number;
  failCount: number;
  status: number;
  createUser?: string | null;
  createTime?: string | null;
  finishTime?: string | null;
  remark?: string | null;
  items?: ConsumeSyncItemRow[];
}

export interface ConsumeSyncRequest {
  MocNos?: string[];
  AreaNo?: string;
  SyncType?: string;
  Remark?: string;
}

/* ---------------- 键值（900209） ---------------- */

export interface ConsumeKeyGroupRow {
  keyType: number;
  keyTypeName?: string | null;
  keyCount: number;
  maxFund: number;
  totalFund: number;
  mocCount: number;
}

export interface ConsumeKeyItemRow {
  keyType?: number;
  keyValue: number;
  keyTypeName?: string | null;
  keyFund?: number | null;
  remark?: string | null;
}

export interface ConsumeKeyGroupDetail {
  keyType: number;
  keyTypeName?: string | null;
  items: ConsumeKeyItemRow[];
  /** 缺号键位：中间被删掉的位置提示补齐 */
  gaps: number[];
  gapHint?: string | null;
  mocCount: number;
}

/* ---------------- 生物识别（900210） ---------------- */

export interface ConsumeBioDeviceRow {
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
  areaName?: string | null;
  kqUseType: number;
  useTypeLabel?: string | null;
  mocSn?: string | null;
  mocModel?: string | null;
  ipAddr?: string | null;
  addr485?: string | null;
  mocType?: string | null;
  telphone?: string | null;
  /** 通讯状态读 ST_MOC.Comm_Status（1 联机 / 0 脱机），与端机状态页同源 */
  commStatus: number;
  commStatusText?: string | null;
  commContent?: string | null;
  busyText?: string | null;
  downloadStatus: number;
  downloadTime?: string | null;
  enabled: boolean;
  onlineStatus: number;
  lastHeartbeat?: string | null;
  fwVersion?: string | null;
  faceCapacity?: number | null;
  faceCount?: number | null;
  syncLock: number;
  lastSyncTime?: string | null;
  batchCount: number;
  runningBatches: number;
  capacityText?: string | null;
  onlineText?: string | null;
  readyToSync: boolean;
  /** 机型 4 不支持按人操作（V1303） */
  supportsPersonOps: boolean;
  /** 6–11 走服务端通道（V1304） */
  useServerChannel: boolean;
}

export interface ConsumeBioScope {
  total: number;
  withFeature: number;
  nonNumeric: number;
  noDept: number;
  truncated: boolean;
  skipped: Array<{ personNo?: string | null; personName?: string | null; reason?: string | null }>;
}

export interface ConsumeBioPersonRow {
  personId: number;
  personNo?: string | null;
  personName?: string | null;
  deptId?: number | null;
  deptNo?: string | null;
  deptName?: string | null;
  /** FP_Type<=200 且 <>11 且特征非空的行数 */
  regCount: number;
  hasFace: number;
  hasVein: number;
  hasPhoto: number;
  userType: number;
  userTypeText?: string | null;
  featureText?: string | null;
  canSync: boolean;
}

export interface ConsumeBioDeptRow {
  deptId: number;
  deptNo: string;
  deptName?: string | null;
  parentId?: number | null;
  parentNo?: string | null;
  personCount: number;
}

export interface ConsumeBioNameLogRow {
  logId: number;
  mocNo?: string | null;
  mocName?: string | null;
  personId?: number | null;
  personNo?: string | null;
  personName?: string | null;
  deptNo?: string | null;
  deptName?: string | null;
  uploadTime?: string | null;
  /** -1 失败 / 0 未执行 / 1 成功 */
  state: number;
  stateText?: string | null;
  errorMsg?: string | null;
}

export interface ConsumeBioLogRow {
  logId: number;
  mocNo?: string | null;
  mocName?: string | null;
  batchNo?: string | null;
  opType: number;
  opText?: string | null;
  personTotal: number;
  successCount: number;
  failCount: number;
  startTime?: string | null;
  endTime?: string | null;
  running?: boolean;
  detail?: string | null;
  opUser?: string | null;
}

export interface ConsumeBioBatchItemResult {
  mocNo: string;
  ok: boolean;
  batchNo?: string;
  personTotal?: number;
  running?: boolean;
  message?: string;
}

/* ---------------- 端机状态（900211） ---------------- */

export interface ConsumeMocStateRow {
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
  areaName?: string | null;
  mocType?: string | null;
  useType: number;
  useTypeLabel?: string | null;
  consumeMode: number;
  consumeModeText?: string | null;
  ipAddr?: string | null;
  addr485?: string | null;
  comNo?: string | null;
  commStatus: number;
  commStatusText?: string | null;
  commContent?: string | null;
  downloadStatus?: number | null;
  downloadText?: string | null;
  downloadTime?: string | null;
  /** 最近一次真实下发（合并 TERMINAL 任务与 mocstate 作业）的结果 */
  lastJobStatus?: number | null;
  lastJobName?: string | null;
  lastJobMessage?: string | null;
  lastJobTime?: string | null;
  lastJobTaskNo?: string | null;
  lastJobText?: string | null;
  isSel: number;
  lastStateTime?: string | null;
  staleState: boolean;
  enabled: boolean;
  runningJobs: number;
  runningJobId?: number | null;
  busy: boolean;
  busyText?: string | null;
}

export interface ConsumeMocSummary {
  online: number;
  offline: number;
  total: number;
  runningMocs: number;
  text: string;
}

export interface ConsumeMocJobRow {
  jobId: number;
  jobName?: string | null;
  status: number;
  statusText?: string | null;
  progress: number;
  message?: string | null;
  createUser?: string | null;
  createTime?: string | null;
  startTime?: string | null;
  finishTime?: string | null;
}

export interface ConsumeMocJobItem {
  itemId: number;
  mocNo?: string | null;
  mocName?: string | null;
  status: number;
  statusText?: string | null;
  message?: string | null;
  retryCount: number;
  startTime?: string | null;
  finishTime?: string | null;
}

export interface ConsumeMocJobDetail {
  job: ConsumeMocJobRow;
  items: ConsumeMocJobItem[];
  successCount: number;
  failCount: number;
  runningCount: number;
  canRetry: boolean;
  summary: string;
}

export interface ConsumeMocLogRow {
  idKey: number;
  logTime?: string | null;
  message?: string | null;
}

/* ---------------- 下拉选项（多页共用） ---------------- */

/** 键值组新增/改名请求 */
export interface ConsumeKeyGroupRequest {
  KeyTypeName?: string;
  KeyCount?: number;
}

export interface ConsumeKeyFillRequest {
  StartFund?: number;
  Step?: number;
  Count?: number;
  Preview?: boolean;
}

/** 消费模式候选：取自系统参数 MODE_SF（0记次/1记份/2键值/3金额/4菜谱/5时长/6自定义单价/255餐别模式） */
export interface ConsumeMocModeOption {
  value: number;
  label: string;
  hint: string;
}

export interface ConsumeOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface ConsumeRepastOption {
  repastNo: string;
  repastName: string;
  bgnTime?: string | null;
  endTime?: string | null;
  price?: number;
}

export interface ConsumeTerminalOption {
  mocNo: string;
  mocName?: string | null;
  areaNo?: string | null;
  areaName?: string | null;
  systemNo?: string | null;
  consumeMode?: number;
  keyType?: number;
  discountKind?: number;
  enabled?: boolean;
}
