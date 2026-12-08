import type { CleanupPreview, MaintModeInfo } from '@/types/systemConfig';

/** 维护环境信息：卡务入口用来判断「能不能备份、能清到哪天」（GET maintenance/mode 扩展） */
export interface MaintEnvInfo extends MaintModeInfo {
  domain?: string;
  backupWhitelist?: string[];
  dbSizeMb?: number;
  needSpaceMb?: number;
  diskFreeBytes?: number;
  latestSettleDate?: string | null;
  lastBackupTime?: string | null;
  lastBackupName?: string | null;
  backupFresh?: boolean;
  cleanupMaxRows?: number;
  settleMinDays?: number;
}

/** 清理预演扩展：previewToken 必须随执行请求带回（10 分钟有效） */
export interface CleanupPreviewExt extends CleanupPreview {
  confirmText?: string;
  previewToken?: string;
  previewExpireTime?: string;
  previewLifetimeMinutes?: number;
  ceilingDate?: string | null;
  latestSettleDate?: string | null;
  maxRows?: number;
  overLimit?: boolean;
  estimateSeconds?: number;
  lastBackupTime?: string | null;
  lastBackupName?: string | null;
  backupFresh?: boolean;
  backupValidHours?: number;
}

/** 结算九段中的一段 */
export interface SettleSegment {
  code: string;
  name: string;
  sourceTable: string;
  targetColumn: string;
  persons: number;
  amount: number;
  note?: string | null;
}

/** 结算预演结果 */
export interface SettlePreviewResult {
  settleDate: string;
  deptNos?: string | null;
  segments: SettleSegment[];
  totalAmount: number;
  totalPersons: number;
  balanceGap: number;
  missingAccounts: number;
  lastSettleDate?: string | null;
  earliestDate: string;
  settleable: boolean;
  alreadyDone: boolean;
  confirmCode: string;
  minDays: number;
  runningJobs: number;
  note?: string;
}

/** 结算执行结果 */
export interface SettleRunResult {
  jobId: number;
  settleDate: string;
  status: number;
  segments: SettleSegment[];
  totalAmount: number;
  balanceGap: number;
  missingAccounts: number;
  createdAccounts: number;
}

/** 日志归档策略与体量 */
export interface LogArchivePolicyItem {
  logType: string;
  logName: string;
  retainDays: number;
  retainMonths: number;
  archiveEnabled: boolean;
  lastArchiveTime?: string | null;
  onlineRows: number;
  archiveRows: number;
  archiveTable: string;
}

export interface LogArchivePolicy {
  items: LogArchivePolicyItem[];
  batchSize: number;
  scheduleHint?: string;
}

export interface LogArchiveResult {
  jobId: number;
  moved: number;
  detail: { oper: number; login: number; sync: number };
  dryRun: boolean;
}
