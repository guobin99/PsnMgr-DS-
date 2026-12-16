import { blobClient as client, request } from '@/services/http';
import type {
  ConsumeAreaReferences,
  ConsumeAreaRequest,
  ConsumeAreaRow,
  ConsumeAreaTree,
  ConsumeBatchPriceRequest,
  ConsumeBioBatchItemResult,
  ConsumeBioDeptRow,
  ConsumeBioDeviceRow,
  ConsumeBioLogRow,
  ConsumeBioNameLogRow,
  ConsumeBioPersonRow,
  ConsumeBioScope,
  ConsumeDishCellRequest,
  ConsumeDishCopyRequest,
  ConsumeDishMatrix,
  ConsumeDiscountRangeType,
  ConsumeDiscountReferences,
  ConsumeDiscountRequest,
  ConsumeDiscountRow,
  ConsumeKeyGroupDetail,
  ConsumeKeyGroupRequest,
  ConsumeKeyGroupRow,
  ConsumeKeyItemRow,
  ConsumeMocModeCopyRequest,
  ConsumeMocModeRequest,
  ConsumeMocJobDetail,
  ConsumeMocJobRow,
  ConsumeMocLogRow,
  ConsumeMocModeRow,
  ConsumeMocStateRow,
  ConsumeMocSummary,
  ConsumeOption,
  ConsumePage,
  ConsumeRangeRow,
  ConsumeRepastLane,
  ConsumeRepastRequest,
  ConsumeRepastRow,
  ConsumeSectionRequest,
  ConsumeSectionRow,
  ConsumeStatusRequest,
  ConsumeSyncRequest,
  ConsumeSyncTaskRow,
  ConsumeTerminalBatchRequest,
  ConsumeTerminalDetail,
  ConsumeTerminalOption,
  ConsumeTerminalRequest,
  ConsumeTerminalRow,
  ConsumeWareImportPlan,
  ConsumeWareRequest,
  ConsumeWareRow,
  ConsumeWareTypeRequest,
  ConsumeWareTypeRow,
  ConsumeWareUsage,
} from '@/types/consume';

/**
 * 消费管理「基础资料」服务层。
 *
 * 十张页面共用 9 组接口：区域/食堂、餐别、类别、菜谱/商品、每日菜品、
 * 打折类型、餐别消费模式、终端机、键值、生物识别。
 * 这里只做路径与参数的薄封装，业务判定全部在后端，页面不重复计算。
 */

/* ---------------- 区域与食堂 ---------------- */

export function fetchSections(params?: { keyword?: string; enabled?: boolean; page?: number; pageSize?: number }) {
  return request<ConsumePage<ConsumeSectionRow>>({ url: '/consume/sections', method: 'get', params });
}

export function createSection(data: ConsumeSectionRequest) {
  return request<{ sectNo: string; sectName: string }>({ url: '/consume/sections', method: 'post', data });
}

export function updateSection(sectNo: string, data: ConsumeSectionRequest) {
  return request<{ sectNo: string; sectName: string }>({ url: `/consume/sections/${sectNo}`, method: 'put', data });
}

export function setSectionStatus(sectNo: string, data: ConsumeStatusRequest) {
  return request<{ sectNo: string; enabled: boolean }>({
    url: `/consume/sections/${sectNo}/status`,
    method: 'patch',
    data,
  });
}

export function deleteSection(sectNo: string) {
  return request<{ sectNo: string }>({ url: `/consume/sections/${sectNo}`, method: 'delete' });
}

export function fetchAreas(params?: {
  sectNo?: string;
  keyword?: string;
  enabled?: boolean;
  page?: number;
  pageSize?: number;
}) {
  return request<ConsumePage<ConsumeAreaRow>>({ url: '/consume/areas', method: 'get', params });
}

export function fetchAreaTree(params?: { onlyEnabled?: boolean; systemNo?: string }) {
  return request<ConsumeAreaTree>({ url: '/consume/areas/tree', method: 'get', params });
}

/** 食堂下拉：终端、每日菜品、消费模式页共用 */
export function fetchAreaOptions(params?: { systemNo?: string; onlyEnabled?: boolean }) {
  return request<{ items: ConsumeAreaRow[]; areaLabel?: string }>({
    url: '/consume/areas/options',
    method: 'get',
    params,
  });
}

export function fetchAreaReferences(areaNo: string) {
  return request<ConsumeAreaReferences>({ url: `/consume/areas/${areaNo}/references`, method: 'get' });
}

export function createArea(data: ConsumeAreaRequest) {
  return request<{ areaNo: string; areaName: string; sectNo: string }>({ url: '/consume/areas', method: 'post', data });
}

export function updateArea(areaNo: string, data: ConsumeAreaRequest) {
  return request<{ areaNo: string; areaName: string; sectNo: string }>({
    url: `/consume/areas/${areaNo}`,
    method: 'put',
    data,
  });
}

export function setAreaStatus(areaNo: string, data: ConsumeStatusRequest) {
  return request<{ areaNo: string; enabled: boolean }>({
    url: `/consume/areas/${areaNo}/status`,
    method: 'patch',
    data,
  });
}

export function deleteArea(areaNo: string) {
  return request<{ areaNo: string }>({ url: `/consume/areas/${areaNo}`, method: 'delete' });
}

/* ---------------- 餐别 ---------------- */

export function fetchRepasts(params?: { keyword?: string; enabled?: boolean; page?: number; pageSize?: number }) {
  return request<ConsumePage<ConsumeRepastRow>>({ url: '/consume/repasts', method: 'get', params });
}

export function fetchRepastTimeline() {
  return request<{ items: ConsumeRepastLane[]; overlaps: string[]; overlapsCount: number }>({
    url: '/consume/repasts/timeline',
    method: 'get',
  });
}

export function createRepast(data: ConsumeRepastRequest) {
  return request<{ repastNo: string; repastName: string; overlaps: string[] }>({
    url: '/consume/repasts',
    method: 'post',
    data,
  });
}

export function updateRepast(repastNo: string, data: ConsumeRepastRequest) {
  return request<{ repastNo: string; repastName: string; overlaps: string[]; syncTaskNo?: string | null }>({
    url: `/consume/repasts/${repastNo}`,
    method: 'put',
    data,
  });
}

export function setRepastStatus(repastNo: string, data: ConsumeStatusRequest) {
  return request<{ repastNo: string; enabled: boolean }>({
    url: `/consume/repasts/${repastNo}/status`,
    method: 'patch',
    data,
  });
}

export function deleteRepast(repastNo: string) {
  return request<{ repastNo: string }>({ url: `/consume/repasts/${repastNo}`, method: 'delete' });
}

/* ---------------- 菜谱类别 / 商品类别 ---------------- */

export function fetchWareTypes(params: { usage: ConsumeWareUsage; keyword?: string; enabled?: boolean }) {
  return request<ConsumePage<ConsumeWareTypeRow> & { usage?: string; useTypeMode?: boolean }>({
    url: '/consume/ware-types',
    method: 'get',
    params,
  });
}

/** 类别下拉：一次取回菜谱类别与商品类别两组 */
export function fetchWareTypeOptions(params?: { onlyEnabled?: boolean }) {
  return request<{
    menu: Array<{ typeNo: string; typeName: string; enabled: boolean }>;
    goods: Array<{ typeNo: string; typeName: string; enabled: boolean }>;
  }>({ url: '/consume/ware-types/options', method: 'get', params });
}

export function createWareType(usage: ConsumeWareUsage, data: ConsumeWareTypeRequest) {
  return request<{ typeNo: string; typeName: string; usage: string }>({
    url: '/consume/ware-types',
    method: 'post',
    data: { ...data, Usage: usage },
  });
}

export function updateWareType(usage: ConsumeWareUsage, typeNo: string, data: ConsumeWareTypeRequest) {
  return request<{ typeNo: string; typeName: string; usage: string }>({
    url: `/consume/ware-types/${typeNo}`,
    method: 'put',
    data: { ...data, Usage: usage },
  });
}

export function setWareTypeStatus(usage: ConsumeWareUsage, typeNo: string, data: ConsumeStatusRequest) {
  return request<{ typeNo: string; enabled: boolean }>({
    url: `/consume/ware-types/${typeNo}/status`,
    method: 'patch',
    data: { ...data, Usage: usage } as ConsumeStatusRequest,
  });
}

export function deleteWareType(usage: ConsumeWareUsage, typeNo: string) {
  return request<{ typeNo: string; usage: string }>({
    url: `/consume/ware-types/${typeNo}`,
    method: 'delete',
    params: { usage },
  });
}

/* ---------------- 菜谱信息 / 商品档案 ---------------- */

export interface ConsumeWareQuery {
  systemNo: string;
  typeNo?: string;
  keyword?: string;
  enabled?: boolean;
  barcode?: string;
  unclassified?: boolean;
  page?: number;
  pageSize?: number;
}

export function fetchWares(params: ConsumeWareQuery) {
  return request<ConsumePage<ConsumeWareRow> & { systemNo?: string; permissionPrefix?: string }>({
    url: '/consume/wares',
    method: 'get',
    params,
  });
}

export function fetchWare(wareId: number) {
  return request<ConsumeWareRow>({ url: `/consume/wares/${wareId}`, method: 'get' });
}

export function createWare(data: ConsumeWareRequest) {
  return request<{ wareId: number; wareNo: string; systemNo: string; syncTaskNo?: string | null }>({
    url: '/consume/wares',
    method: 'post',
    data,
  });
}

export function updateWare(wareId: number, data: ConsumeWareRequest) {
  return request<{ wareId: number; systemNo: string; syncTaskNo?: string | null }>({
    url: `/consume/wares/${wareId}`,
    method: 'put',
    data,
  });
}

export function setWareStatus(wareId: number, data: ConsumeStatusRequest) {
  return request<{ wareId: number; enabled: boolean }>({
    url: `/consume/wares/${wareId}/status`,
    method: 'patch',
    data,
  });
}

export function deleteWare(wareId: number) {
  return request<{ wareId: number; removedDishRows: number }>({
    url: `/consume/wares/${wareId}`,
    method: 'delete',
  });
}

/** 条码唯一性预检：录入时防重，不阻断人工确认 */
export function checkWareBarCode(barCode: string, systemNo: string) {
  return request<{
    barCode: string;
    duplicated: boolean;
    items: Array<{ wareId: number; wareNo: string; wareName: string }>;
    message?: string | null;
  }>({ url: '/consume/wares/bar-code/check', method: 'get', params: { barCode, systemNo } });
}

export async function uploadWarePhoto(wareId: number, file: File, systemNo: string) {
  const form = new FormData();
  form.append('file', file);
  return request<{ wareId: number; bytes: number; contentType: string }>({
    url: `/consume/wares/${wareId}/photo`,
    method: 'post',
    data: form,
    params: { systemNo },
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}

/** 删除菜品/商品图片，仅清图片，不删除档案 */
export function deleteWarePhoto(wareId: number, systemNo: string) {
  return request<{ wareId: number; hasPhoto: number }>({
    url: `/consume/wares/${wareId}/photo`,
    method: 'delete',
    params: { systemNo },
  });
}

/** 菜品/商品图片：走 Blob 拉取，接口需要鉴权，不能直接给 img src */
export async function fetchWarePhotoUrl(wareId: number): Promise<string> {
  const response = await client.get(`/consume/wares/${wareId}/photo`, { responseType: 'blob' });
  const blob = response.data as Blob;
  if (blob.type && blob.type.includes('application/json')) throw new Error('图片读取失败');
  return URL.createObjectURL(blob);
}

export function submitBatchPrice(data: ConsumeBatchPriceRequest) {
  return request<{
    affected: number;
    skipped: number;
    preview?: boolean;
    syncTaskNo?: string | null;
    changes: Array<{ wareId: number; wareNo: string; wareName: string; before: number; after: number }>;
    rejected: Array<{ wareNo: string; wareName: string; before: number; after: number; reason: string }>;
  }>({ url: '/consume/wares/batch-price', method: 'post', data });
}

export async function previewWareImport(file: File, systemNo: string) {
  const form = new FormData();
  form.append('file', file);
  form.append('systemNo', systemNo);
  return request<ConsumeWareImportPlan>({
    url: '/consume/wares/import/preview',
    method: 'post',
    data: form,
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}

export async function commitWareImport(file: File, systemNo: string, overwrite: boolean) {
  const form = new FormData();
  form.append('file', file);
  form.append('systemNo', systemNo);
  form.append('overwrite', String(overwrite));
  return request<{ created: number; updated: number; fail: number; syncTaskNo?: string | null }>({
    url: '/consume/wares/import/commit',
    method: 'post',
    data: form,
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}

/** 导入模板与导出都是二进制流，统一用浏览器下载 */
async function downloadFile(url: string, params: Record<string, unknown>, fileName: string) {
  const response = await client.get(url, { params, responseType: 'blob' });
  const blob = response.data as Blob;
  if (blob.type && blob.type.includes('application/json')) {
    const text = await blob.text();
    let message = '文件生成失败';
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? message;
    } catch {
      /* 非 JSON 错误体，保留默认提示 */
    }
    throw new Error(message);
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

export function downloadWareTemplate(systemNo: string) {
  return downloadFile(
    '/consume/wares/import/template',
    { systemNo },
    `${systemNo === 'XF' ? '商品档案' : '菜谱信息'}导入模板.xlsx`,
  );
}

export function exportWares(params: Omit<ConsumeWareQuery, 'page' | 'pageSize'>) {
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:T]/g, '');
  return downloadFile('/consume/wares/export', { ...params }, `${params.systemNo === 'XF' ? '商品档案' : '菜谱信息'}_${stamp}.xlsx`);
}

/* ---------------- 每日菜品 ---------------- */

export function fetchDishMatrix(params: { areaNo?: string; weekNo: number; date?: string }) {
  return request<ConsumeDishMatrix>({ url: '/consume/dish-plans', method: 'get', params });
}

export function saveDishCell(data: ConsumeDishCellRequest) {
  return request<{ added: number; removed: number; kept: number; count: number; syncTaskNo?: string | null }>({
    url: '/consume/dish-plans/cell',
    method: 'put',
    data,
  });
}

export function clearDishCell(params: { areaNo?: string; weekNo: number; repastNo?: string; date?: string }) {
  return request<{ affected: number }>({ url: '/consume/dish-plans/cell', method: 'delete', params });
}

export function copyDishPlan(data: ConsumeDishCopyRequest) {
  return request<{ copiedCells: number; copiedRows: number; skipped: number; hint?: string | null }>({
    url: '/consume/dish-plans/copy',
    method: 'post',
    data,
  });
}

export function dedupeDishPlan(data: { AreaNo?: string; Confirm: boolean }) {
  return request<{ removed: number; groups: number; message?: string }>({
    url: '/consume/dish-plans/dedupe',
    method: 'post',
    data,
  });
}

/* ---------------- 打折类型 ---------------- */

export interface ConsumeDiscountDetail extends ConsumeDiscountRow {
  timePart: ConsumeRangeRow[];
  minute: ConsumeRangeRow[];
  timeLen: ConsumeRangeRow[];
  feast: ConsumeRangeRow[];
  week: ConsumeRangeRow[];
  optionBits: Array<{ bit: number; label: string; hint?: string }>;
}

export function fetchDiscounts(params?: { keyword?: string; enabled?: boolean; page?: number; pageSize?: number }) {
  return request<ConsumePage<ConsumeDiscountRow> & { optionBits: Array<{ bit: number; label: string; hint?: string }> }>({
    url: '/consume/discounts',
    method: 'get',
    params,
  });
}

export function fetchDiscount(kind: number) {
  return request<ConsumeDiscountDetail>({ url: `/consume/discounts/${kind}`, method: 'get' });
}

export function createDiscount(data: ConsumeDiscountRequest) {
  return request<{ kind: number; option: number; optionText: string }>({
    url: '/consume/discounts',
    method: 'post',
    data,
  });
}

export function updateDiscount(kind: number, data: ConsumeDiscountRequest) {
  return request<{ kind: number; option: number; optionText: string; removedRanges?: number }>({
    url: `/consume/discounts/${kind}`,
    method: 'put',
    data,
  });
}

export function replaceDiscountRanges(kind: number, type: ConsumeDiscountRangeType, items: ConsumeRangeRow[]) {
  return request<{ kind: number; type: string; count: number }>({
    url: `/consume/discounts/${kind}/ranges/${type}`,
    method: 'put',
    data: { Items: items },
  });
}

export function setDiscountStatus(kind: number, data: ConsumeStatusRequest) {
  return request<{ kind: number; enabled: boolean }>({
    url: `/consume/discounts/${kind}/status`,
    method: 'patch',
    data,
  });
}

export function fetchDiscountReferences(kind: number) {
  return request<ConsumeDiscountReferences>({ url: `/consume/discounts/${kind}/references`, method: 'get' });
}

export function deleteDiscount(kind: number) {
  return request<{ kind: number }>({ url: `/consume/discounts/${kind}`, method: 'delete' });
}

/* ---------------- 餐别消费模式 ---------------- */

export interface ConsumeMocModeSummary {
  total: number;
  sameAsDefault: number;
  message: string;
}

export interface ConsumeMocModeOption {
  value: number;
  label: string;
  hint: string;
}

export function fetchMocModes(params: { mocNo?: string; repastNo?: string; areaNo?: string }) {
  return request<{
    total: number;
    items: ConsumeMocModeRow[];
    summary: ConsumeMocModeSummary;
    modeOptions: ConsumeMocModeOption[];
  }>({ url: '/consume/moc-modes', method: 'get', params });
}

export function fetchMocModesByMoc(mocNo: string) {
  return request<{
    terminal: {
      mocNo: string;
      mocName: string;
      areaNo?: string | null;
      areaName?: string | null;
      consumeMode: number;
      keyType: number;
      discountKind: number;
      ipAddr?: string | null;
      addr485?: string | null;
    };
    items: ConsumeMocModeRow[];
    summary: ConsumeMocModeSummary;
    modeOptions: ConsumeMocModeOption[];
    keyValueHint?: string | null;
    csHint?: string | null;
  }>({ url: `/consume/moc-modes/by-moc/${mocNo}`, method: 'get' });
}

export function createMocMode(data: ConsumeMocModeRequest) {
  return request<{ idKey: number; mocNo: string; repastNo: string; syncTaskNo?: string | null; warning?: string | null }>({
    url: '/consume/moc-modes',
    method: 'post',
    data,
  });
}

export function updateMocMode(idKey: number, data: ConsumeMocModeRequest) {
  return request<{ idKey: number; syncTaskNo?: string | null }>({
    url: `/consume/moc-modes/${idKey}`,
    method: 'put',
    data,
  });
}

export function deleteMocMode(idKey: number) {
  return request<{ idKey: number }>({ url: `/consume/moc-modes/${idKey}`, method: 'delete' });
}

export function copyMocModes(data: ConsumeMocModeCopyRequest) {
  return request<{ copied: number; overwritten: number; failed: number; targetCount: number }>({
    url: '/consume/moc-modes/copy',
    method: 'post',
    data,
  });
}

export function cleanupMocModes(data: { MocNo?: string; Confirm: boolean }) {
  return request<{ removed: number; repasts?: string[]; message?: string }>({
    url: '/consume/moc-modes/cleanup',
    method: 'post',
    data,
  });
}

/* ---------------- MODE_SF 消费模式目录 ---------------- */

/** 消费模式目录与机型能力：取自系统参数 MODE_SF，供各页面共用下拉与文案。 */
export function fetchConsumeModeOptions() {
  return request<{
    options: Array<{ value: number; label: string; hint?: string }>;
    capabilities: Array<{ value: number; label: string; group?: string; modes: number[] }>;
  }>({ url: '/consume/mode-options', method: 'get' });
}

/* ---------------- 终端机 ---------------- */

export function fetchTerminals(params?: {
  areaNo?: string;
  useType?: number;
  kqMocType?: number;
  mocType?: string;
  keyword?: string;
  enabled?: boolean;
  downloadStatus?: number;
  page?: number;
  pageSize?: number;
}) {
  return request<
    ConsumePage<ConsumeTerminalRow> & {
      useTypes: Array<{ value: number; label: string }>;
      modeOptions: Array<{ value: number; label: string }>;
      modeCapabilities: Array<{ value: number; label: string; modes: number[] }>;
    }
  >({ url: '/consume/terminals', method: 'get', params });
}

export function fetchTerminalOptions(params?: { areaNo?: string; onlyEnabled?: boolean; bioOnly?: boolean }) {
  return request<{ items: ConsumeTerminalOption[] }>({ url: '/consume/terminals/options', method: 'get', params });
}

export function fetchTerminal(mocNo: string) {
  return request<ConsumeTerminalDetail>({ url: `/consume/terminals/${mocNo}`, method: 'get' });
}

export function createTerminal(data: ConsumeTerminalRequest) {
  return request<{ mocNo: string; mocName: string; syncTaskNo?: string | null }>({
    url: '/consume/terminals',
    method: 'post',
    data,
  });
}

export function updateTerminal(mocNo: string, data: ConsumeTerminalRequest) {
  return request<{ mocNo: string; syncTaskNo?: string | null }>({
    url: `/consume/terminals/${mocNo}`,
    method: 'put',
    data,
  });
}

export function batchUpdateTerminals(data: ConsumeTerminalBatchRequest) {
  return request<{ affected: number; syncTaskNo?: string | null }>({
    url: '/consume/terminals/batch-update',
    method: 'post',
    data,
  });
}

export function setTerminalStatus(mocNo: string, data: ConsumeStatusRequest) {
  return request<{ mocNo: string; enabled: boolean }>({
    url: `/consume/terminals/${mocNo}/status`,
    method: 'patch',
    data,
  });
}

export function deleteTerminal(mocNo: string) {
  return request<{ mocNo: string }>({ url: `/consume/terminals/${mocNo}`, method: 'delete' });
}

export function syncTerminals(data: ConsumeSyncRequest) {
  return request<{ taskNo: string; mocTotal: number; status: number; message: string }>({
    url: '/consume/terminals/sync',
    method: 'post',
    data,
  });
}

export function fetchSyncTask(taskNo: string) {
  return request<{ task: ConsumeSyncTaskRow; items: ConsumeSyncTaskRow['items']; statusText: string; canRetry: boolean }>({
    url: `/consume/sync-tasks/${taskNo}`,
    method: 'get',
  });
}

export function retrySyncTask(taskNo: string) {
  return request<{ taskNo: string; affected?: number; retried?: number; message?: string }>({
    url: `/consume/sync-tasks/${taskNo}/retry`,
    method: 'post',
  });
}

/* ---------------- 键值 ---------------- */

export function fetchKeyGroups(params?: { keyword?: string }) {
  return request<{ total: number; items: ConsumeKeyGroupRow[] }>({
    url: '/consume/key-values',
    method: 'get',
    params,
  });
}

export function fetchKeyGroup(keyType: number) {
  return request<ConsumeKeyGroupDetail & { mocs: string[]; deletable: boolean }>({
    url: `/consume/key-values/${keyType}`,
    method: 'get',
  });
}

export function createKeyGroup(data: ConsumeKeyGroupRequest) {
  return request<{ keyType: number; keyTypeName: string; keyCount: number }>({
    url: '/consume/key-values',
    method: 'post',
    data,
  });
}

export function renameKeyGroup(keyType: number, data: ConsumeKeyGroupRequest) {
  return request<{ keyType: number; keyTypeName: string }>({
    url: `/consume/key-values/${keyType}`,
    method: 'put',
    data,
  });
}

export function saveKeyItems(keyType: number, items: ConsumeKeyItemRow[]) {
  return request<{ keyType: number; count: number }>({
    url: `/consume/key-values/${keyType}/items`,
    method: 'put',
    data: { Items: items },
  });
}

export function fillKeyItems(
  keyType: number,
  data: { StartFund: number; Step: number; Count: number; Preview: boolean },
) {
  return request<{ keyType: number; count: number; preview: boolean; executed: boolean }>({
    url: `/consume/key-values/${keyType}/fill`,
    method: 'post',
    data,
  });
}

export function deleteKeyGroup(keyType: number) {
  return request<{ keyType: number }>({ url: `/consume/key-values/${keyType}`, method: 'delete' });
}

/* ---------------- 生物识别 ---------------- */

export function fetchBioDevices(params?: { areaNo?: string; keyword?: string; online?: boolean }) {
  return request<{
    total: number;
    items: ConsumeBioDeviceRow[];
    onlineCount: number;
    useTypes: Array<{ value: number; label: string }>;
    scopeHint?: string;
  }>({
    url: '/consume/biometric/terminals',
    method: 'get',
    params,
  });
}

export function fetchBioDevice(mocNo: string) {
  return request<{
    device: ConsumeBioDeviceRow;
    logs: ConsumeBioLogRow[];
    opTypes: Array<{ value: number; label: string }>;
    supportsPersonOps: boolean;
    useServerChannel: boolean;
    serviceAddress: string;
  }>({ url: `/consume/biometric/terminals/${mocNo}`, method: 'get' });
}

/** 人员列表：按部门（含下级）或关键字，附带注册数与特征标记 */
export function fetchBioPersons(params?: {
  deptNo?: string;
  keyword?: string;
  onlyRegistered?: boolean;
  page?: number;
  pageSize?: number;
}) {
  return request<{
    total: number;
    items: ConsumeBioPersonRow[];
    departments: ConsumeBioDeptRow[];
    userTypes: Array<{ value: number; label: string }>;
    hint?: string;
  }>({ url: '/consume/biometric/persons', method: 'get', params });
}

export function previewBioScope(
  mocNo: string,
  data: { DeptNo?: string; PersonNos?: string[]; CheckUpload?: boolean },
) {
  return request<
    ConsumeBioScope & {
      mocNo: string;
      mocName?: string | null;
      capacity: number;
      overCapacity: boolean;
      message: string;
    }
  >({
    url: `/consume/biometric/terminals/${mocNo}/preview`,
    method: 'post',
    data,
  });
}

export function syncBioScope(
  mocNo: string,
  data: { DeptNo?: string; PersonNos?: string[]; Increment?: boolean },
) {
  return request<{ batchNo: string; mocNo: string; personTotal: number; running: boolean; message?: string }>({
    url: `/consume/biometric/terminals/${mocNo}/sync`,
    method: 'post',
    data,
  });
}

/** 批量上传员工信息：一台一个批次 */
export function batchSyncBio(data: {
  MocNos: string[];
  DeptNo?: string;
  PersonNos?: string[];
  Increment?: boolean;
}) {
  return request<{
    total: number;
    accepted: number;
    skipped: number;
    results: ConsumeBioBatchItemResult[];
    message: string;
  }>({ url: '/consume/biometric/terminals/batch-sync', method: 'post', data });
}

/** 从终端下载员工信息（Op_Type 2） */
export function downloadBioPersons(data: { MocNos: string[]; PersonNos?: string[] }) {
  return request<{ total: number; results: ConsumeBioBatchItemResult[] }>({
    url: '/consume/biometric/terminals/download',
    method: 'post',
    data,
  });
}

/** 删除终端上的人员特征，需输入“删除”确认 */
export function deleteBioPersons(data: { MocNos: string[]; PersonNos: string[]; ConfirmText?: string }) {
  return request<{ total: number; personTotal: number; results: ConsumeBioBatchItemResult[] }>({
    url: '/consume/biometric/terminals/delete-person',
    method: 'post',
    data,
  });
}

/** 清空终端人员：单台时 ConfirmText 为设备编号 */
export function clearBioDevices(data: {
  MocNos: string[];
  ConfirmText?: string;
  ConfirmTextMap?: Record<string, string>;
}) {
  return request<{ total: number; results: ConsumeBioBatchItemResult[] }>({
    url: '/consume/biometric/terminals/clear',
    method: 'post',
    data,
  });
}

/** 注销人员生物特征：库内 IS_Del=1，并可选同步删除终端 */
export function unenrollBioPersons(data: { PersonNos: string[]; MocNos?: string[]; ConfirmText?: string }) {
  return request<{
    affected: number;
    personTotal: number;
    terminalTasks: ConsumeBioBatchItemResult[];
    message: string;
  }>({ url: '/consume/biometric/persons/unenroll', method: 'post', data });
}

/** 批量修改员工终端机权限：0 用户 / 1 管理员 / 2 登记员 */
export function setBioUserType(data: { PersonNos: string[]; UserType: number }) {
  return request<{ affected: number; personTotal: number; message: string }>({
    url: '/consume/biometric/persons/user-type',
    method: 'post',
    data,
  });
}

/** 名单下传日志：直接读 CS 的 st_moc_upload_name_log */
export function fetchBioNameLogs(params?: {
  mocNo?: string;
  from?: string;
  state?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
}) {
  return request<{
    total: number;
    items: ConsumeBioNameLogRow[];
    states: Array<{ value: number; label: string }>;
    hint?: string;
  }>({ url: '/consume/biometric/name-logs', method: 'get', params });
}

export function retryBioNameLogs(data: { LogIds: number[] }) {
  return request<{
    total: number;
    results: ConsumeBioBatchItemResult[];
    message: string;
  }>({ url: '/consume/biometric/name-logs/retry', method: 'post', data });
}

export function fetchBioLogs(params?: {
  mocNo?: string;
  opType?: number;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}) {
  return request<{
    total: number;
    items: ConsumeBioLogRow[];
    opTypes: Array<{ value: number; label: string }>;
  }>({ url: '/consume/biometric/logs', method: 'get', params });
}

export function fetchBioLog(logId: number) {
  return request<{ row: ConsumeBioLogRow; running: boolean; retryable: boolean }>({
    url: `/consume/biometric/logs/${logId}`,
    method: 'get',
  });
}

export function retryBioLog(logId: number) {
  return request<{ batchNo: string; mocNo: string; personTotal: number; running: boolean; message?: string }>({
    url: `/consume/biometric/logs/${logId}/retry`,
    method: 'post',
  });
}

/* ---------------- 端机状态 ---------------- */

export function fetchMocStates(params?: {
  areaNo?: string;
  useType?: number;
  status?: number;
  keyword?: string;
}) {
  return request<{
    total: number;
    items: ConsumeMocStateRow[];
    summary: ConsumeMocSummary;
    useTypes: Array<{ value: number; label: string }>;
    logSwitch: boolean;
    logKeepMinutes: number;
    pollSeconds: number;
    hint?: string;
  }>({ url: '/consume/terminal-state', method: 'get', params });
}

export function fetchMocStateSummary() {
  return request<ConsumeMocSummary>({ url: '/consume/terminal-state/summary', method: 'get' });
}

export function fetchMocState(mocNo: string) {
  return request<{
    item: ConsumeMocStateRow;
    recentLogs: ConsumeMocLogRow[];
    jobs: ConsumeMocJobRow[];
    incrementPrompt: boolean;
    serviceAddress: string;
  }>({ url: `/consume/terminal-state/${mocNo}`, method: 'get' });
}

export function pushMocParam(data: { MocNos: string[] }) {
  return request<{ jobId: number; mocTotal: number; increment: boolean; message: string; jobUrl: string }>({
    url: '/consume/terminal-state/push-param',
    method: 'post',
    data,
  });
}

export function pushMocList(data: { MocNos: string[]; Increment?: boolean; ConfirmIncrement?: boolean }) {
  return request<{ jobId: number; mocTotal: number; increment: boolean; message: string; jobUrl: string }>({
    url: '/consume/terminal-state/push-list',
    method: 'post',
    data,
  });
}

export function collectMocOffline(data: { MocNos: string[] }) {
  return request<{ jobId: number; mocTotal: number; increment: boolean; message: string; jobUrl: string }>({
    url: '/consume/terminal-state/collect-offline',
    method: 'post',
    data,
  });
}

export function uploadConsumeCache() {
  return request<{ jobId: number; message: string }>({
    url: '/consume/terminal-state/upload-cache',
    method: 'post',
  });
}

export function fetchMocJob(jobId: number) {
  return request<ConsumeMocJobDetail>({ url: `/consume/terminal-state/jobs/${jobId}`, method: 'get' });
}

export function retryMocJob(jobId: number) {
  return request<{ jobId: number; affected: number; message: string }>({
    url: `/consume/terminal-state/jobs/${jobId}/retry`,
    method: 'post',
  });
}

/** 实时消费日志：游标增量，afterId=0 返回最近 50 行 */
export function fetchMocLogs(params: { afterId?: number; limit?: number }) {
  return request<{
    items: ConsumeMocLogRow[];
    nextId: number;
    serverTime: string;
    keepMinutes: number;
    pollSeconds: number;
  }>({ url: '/consume/terminal-state/logs', method: 'get', params });
}

export function switchMocLog(enabled: boolean) {
  return request<{ enabled: boolean; cleaned: number; commandMessage?: string | null; message: string }>({
    url: '/consume/terminal-state/logs/switch',
    method: 'put',
    data: { Enabled: enabled },
  });
}

/* ---------------- 公共字典 ---------------- */

/** 消费模式码兜底表：与系统参数 MODE_SF 一致
 *  0 记次 / 1 记份 / 2 键值 / 3 金额 / 4 菜谱 / 5 时长 / 6 自定义单价 / 255 餐别模式。
 *  运行时下拉优先用后端 /consume/terminals 返回的 modeOptions（取自 MODE_SF）。 */
export const CONSUME_MODES: ConsumeOption[] = [
  { value: 0, label: '记次' },
  { value: 1, label: '记份' },
  { value: 2, label: '键值' },
  { value: 3, label: '金额' },
  { value: 4, label: '菜谱' },
  { value: 5, label: '时长' },
  { value: 6, label: '自定义单价' },
  { value: 255, label: '餐别模式' },
];
