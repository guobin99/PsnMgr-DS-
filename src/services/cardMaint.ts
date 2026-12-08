import { request } from '@/services/http';
import type {
  CleanupPreviewExt,
  LogArchivePolicy,
  LogArchiveResult,
  MaintEnvInfo,
  SettlePreviewResult,
  SettleRunResult,
} from '@/types/cardMaint';
import type { ExportResult, MaintJob, MaintStep } from '@/types/systemConfig';

/**
 * 卡务中心「日志与维护」服务层。
 *
 * 设计约定（文档 1.6 双入口单实现）：后端接口路径不搬家，仍走 api/system/*，
 * 卡务入口只是在请求上附 domain=card，服务端据此收敛返回范围与提示文案。
 * 因此本文件只做「薄封装 + 卡务默认参数」，不复制系统管理的业务逻辑。
 */
const DOMAIN = 'card';

/* ---------------- 环境与作业 ---------------- */

export function fetchMaintEnv(): Promise<MaintEnvInfo> {
  return request<MaintEnvInfo>({ url: '/system/maintenance/mode', method: 'get', params: { domain: DOMAIN } });
}

export function fetchJobs(params?: { jobType?: string; status?: number; page?: number; pageSize?: number }) {
  return request<{ total: number; items: MaintJob[] }>({
    url: '/system/maintenance/jobs',
    method: 'get',
    params: { ...params, domain: DOMAIN },
  });
}

export function fetchJob(jobId: number): Promise<{ job: MaintJob; steps: MaintStep[] }> {
  return request<{ job: MaintJob; steps: MaintStep[] }>({
    url: `/system/maintenance/jobs/${jobId}`,
    method: 'get',
    params: { domain: DOMAIN },
  });
}

/* ---------------- 备份 ---------------- */

export function fetchBackupList(page = 1, pageSize = 20) {
  return request<{ total: number; items: MaintJob[] }>({
    url: '/system/maintenance/backups',
    method: 'get',
    params: { page, pageSize, domain: DOMAIN },
  });
}

export function submitBackup(data: {
  BackupType: string;
  TargetPath?: string;
  Compression: boolean;
  Verify: boolean;
  Domain?: string;
}) {
  return request<{ jobId: number; path: string; sizeBytes: number; backupType: string }>({
    url: '/system/maintenance/backups',
    method: 'post',
    data: { ...data, Domain: DOMAIN },
  });
}

/* ---------------- 清理 ---------------- */

export function fetchCleanupPlan(cutoffDate: string): Promise<CleanupPreviewExt> {
  return request<CleanupPreviewExt>({
    url: '/system/maintenance/cleanup/preview',
    method: 'get',
    params: { cutoffDate, domain: DOMAIN },
  });
}

export function submitCleanup(data: {
  CutoffDate: string;
  Tables: string[];
  ConfirmText: string;
  PreviewToken: string;
  BackupDone: boolean;
  CsExited: boolean;
  Domain?: string;
}) {
  return request<{ jobId: number; tables: Array<{ tableName: string; copied: number; deleted: number }> }>({
    url: '/system/maintenance/cleanup',
    method: 'post',
    data: { ...data, Domain: DOMAIN },
  });
}

/* ---------------- 结算 ---------------- */

export function fetchSettlePreview(settleDate?: string, deptNos?: string): Promise<SettlePreviewResult> {
  return request<SettlePreviewResult>({
    url: '/system/maintenance/settle/preview',
    method: 'get',
    params: { settleDate, deptNos, domain: DOMAIN },
  });
}

export function submitSettle(data: {
  CutoffDate: string;
  ConfirmCode: string;
  BackupDone: boolean;
  DeptNos?: string;
  Domain?: string;
}) {
  return request<SettleRunResult>({
    url: '/system/maintenance/settle',
    method: 'post',
    data: { ...data, Domain: DOMAIN },
  });
}

/* ---------------- 日志归档 ---------------- */

export function fetchArchivePolicy(): Promise<LogArchivePolicy> {
  return request<LogArchivePolicy>({ url: '/system/logs/archive/policy', method: 'get', params: { domain: DOMAIN } });
}

export function runArchive(dryRun = false): Promise<LogArchiveResult> {
  return request<LogArchiveResult>({
    url: '/system/logs/archive',
    method: 'post',
    params: { domain: DOMAIN, dryRun },
  });
}

/* ---------------- 导出落地 ---------------- */

/** 把后端返回的文本内容触发为浏览器下载（日志导出、黑名单导出共用） */
export function saveExport(result: ExportResult, fallbackName: string) {
  const blob = new Blob([`\ufeff${result.content}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = result.fileName || fallbackName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return result.itemCount ?? result.rowCount ?? 0;
}
