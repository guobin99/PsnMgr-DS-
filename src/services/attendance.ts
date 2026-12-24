import { request } from './http';
import { STORAGE_KEYS } from '@/utils/storage';

/**
 * 考勤管理-基础设置接口封装（8 模块 / 52 接口）。
 * 与真实后端、Demo mock 共用同一份服务层：路径、入参、返回结构保持一致。
 * 账套上下文放在请求头 X-KQ-Account；选择结果按用户隔离存于 localStorage（kq.accountCode.{userKey}）。
 */
type Row = Record<string, any>;
type Method = 'get' | 'post' | 'put' | 'delete';

const BASE = '/attendance';

function currentUserKey(): string {
  let user: { userId?: string; userName?: string } | null = null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.user);
    user = raw ? (JSON.parse(raw) as { userId?: string; userName?: string }) : null;
  } catch {
    user = null;
  }
  return String(user?.userId || user?.userName || 'guest').replace(/[^\w.-]/g, '_');
}

export function accountStorageKey(): string {
  return `kq.accountCode.${currentUserKey()}`;
}

export function getKqAccount(): string {
  try {
    return window.localStorage.getItem(accountStorageKey()) || '';
  } catch {
    return '';
  }
}

export const KQ_ACCOUNT_EVENT = 'kq-account-changed';

export function setKqAccount(code: string): void {
  try {
    if (code) window.localStorage.setItem(accountStorageKey(), code);
    else window.localStorage.removeItem(accountStorageKey());
  } catch {
    /* 存储不可用时保持内存态由调用方处理 */
  }
  window.dispatchEvent(new CustomEvent(KQ_ACCOUNT_EVENT, { detail: code || '' }));
}

async function call<T = any>(method: Method, url: string, data?: unknown, params?: Row, account?: string | null): Promise<T> {
  const headers: Record<string, string> = {};
  const acct = account === undefined ? getKqAccount() : account;
  if (acct) headers['X-KQ-Account'] = acct;
  return request<T>({
    url: `${BASE}${url}`,
    method,
    data,
    params,
    headers,
  });
}

export interface Paged<T = Row> {
  items: T[];
  total: number;
  page?: number;
  pageSize?: number;
  [key: string]: any;
}

export const attendanceApi = {
  /* ---------------- 账套管理（9） ---------------- */
  accounts: {
    list: () => call<Paged>('get', '/accounts', undefined, undefined, null),
    detail: (code: string) => call<Row>('get', `/accounts/${encodeURIComponent(code)}`, undefined, undefined, null),
    create: (payload: Row) => call<Row>('post', '/accounts', payload, undefined, null),
    carryForwardPreview: (code: string, payload: Row = {}) => call<Row>('post', `/accounts/${encodeURIComponent(code)}/carry-forward/preview`, payload, undefined, null),
    carryForward: (code: string, payload: Row) => call<Row>('post', `/accounts/${encodeURIComponent(code)}/carry-forward`, payload, undefined, null),
    carryInPreview: (code: string) => call<Row>('post', `/accounts/${encodeURIComponent(code)}/carry-in/preview`, {}, undefined, null),
    carryIn: (code: string, payload: Row) => call<Row>('post', `/accounts/${encodeURIComponent(code)}/carry-in`, payload, undefined, null),
    remove: (code: string, confirmCode: string) => call<Row>('delete', `/accounts/${encodeURIComponent(code)}`, { ConfirmCode: confirmCode }, undefined, null),
    ops: (code: string, params: Row = {}) => call<Paged>('get', `/accounts/${encodeURIComponent(code)}/ops`, undefined, params, null),
  },

  /* ---------------- 考勤规则（3） ---------------- */
  rules: {
    get: () => call<Row>('get', '/rules'),
    meta: () => call<Row>('get', '/rules/meta'),
    save: (items: Array<{ paramCode: string; value: string }>, version: Array<{ paramCode: string; paramId: number }>) =>
      call<Row>('put', '/rules', { Items: items, Version: version }),
  },

  /* ---------------- 假种定义（5） ---------------- */
  leaveTypes: {
    list: (params: Row = {}) => call<Paged>('get', '/leave-types', undefined, params),
    create: (payload: Row) => call<Row>('post', '/leave-types', payload),
    update: (kindNo: string, payload: Row) => call<Row>('put', `/leave-types/${encodeURIComponent(kindNo)}`, payload),
    remove: (kindNo: string) => call<Row>('delete', `/leave-types/${encodeURIComponent(kindNo)}`),
    usage: (kindNo: string) => call<Row>('get', `/leave-types/${encodeURIComponent(kindNo)}/usage`),
  },

  /* ---------------- 法定假定义（6） ---------------- */
  holidays: {
    cyclic: () => call<Paged>('get', '/holidays'),
    create: (payload: Row) => call<Row>('post', '/holidays', payload),
    update: (date: string, payload: Row) => call<Row>('put', `/holidays/${encodeURIComponent(date)}`, payload),
    remove: (date: string, confirm = false) => call<Row>('delete', `/holidays/${encodeURIComponent(date)}`, { Confirm: confirm }),
    year: (year: number) => call<Row>('get', `/holidays/${year}`),
    importYear: (year: number, payload: Row) => call<Row>('post', `/holidays/${year}/import`, payload),
  },

  /* ---------------- 考勤机设置（6） ---------------- */
  terminals: {
    list: (params: Row = {}) => call<Paged>('get', '/terminals', undefined, params),
    create: (payload: Row) => call<Row>('post', '/terminals', payload),
    update: (mocNo: string, payload: Row) => call<Row>('put', `/terminals/${encodeURIComponent(mocNo)}`, payload),
    remove: (mocNo: string) => call<Row>('delete', `/terminals/${encodeURIComponent(mocNo)}`),
    test: (mocNo: string) => call<Row>('post', `/terminals/${encodeURIComponent(mocNo)}/test`),
    usage: (mocNo: string) => call<Row>('get', `/terminals/${encodeURIComponent(mocNo)}/usage`),
  },

  /* ---------------- 人员考勤信息（6） ---------------- */
  persons: {
    list: (params: Row = {}) => call<Paged>('get', '/persons', undefined, params),
    update: (personId: number, payload: Row) => call<Row>('put', `/persons/${personId}`, payload),
    batchUpdate: (payload: Row) => call<Row>('post', '/persons/batch-update', payload),
    sync: () => call<Row>('post', '/persons/sync', { Confirm: true }),
    syncStatus: () => call<Row>('get', '/persons/sync/status'),
    logs: (personId: number, params: Row = {}) => call<Paged>('get', `/persons/${personId}/logs`, undefined, params),
  },

  /* ---------------- 班次设置（9） ---------------- */
  shifts: {
    list: (params: Row = {}) => call<Paged>('get', '/shifts', undefined, params),
    detail: (classNo: string) => call<Row>('get', `/shifts/${encodeURIComponent(classNo)}`),
    create: (payload: Row) => call<Row>('post', '/shifts', payload),
    update: (classNo: string, payload: Row) => call<Row>('put', `/shifts/${encodeURIComponent(classNo)}`, payload),
    remove: (classNo: string, confirmCode: string) => call<Row>('delete', `/shifts/${encodeURIComponent(classNo)}`, { ConfirmCode: confirmCode }),
    addSub: (classNo: string, subs: Row[]) => call<Row>('post', `/shifts/${encodeURIComponent(classNo)}/sub`, { Subs: subs }),
    updateSub: (classNo: string, idKey: number, payload: Row) => call<Row>('put', `/shifts/${encodeURIComponent(classNo)}/sub/${idKey}`, payload),
    removeSub: (classNo: string, idKey: number) => call<Row>('delete', `/shifts/${encodeURIComponent(classNo)}/sub/${idKey}`),
    preview: (payload: Row) => call<Row>('post', '/shifts/preview', payload),
  },

  /* ---------------- 安排班次（8） ---------------- */
  schedules: {
    list: (params: Row = {}) => call<Paged>('get', '/schedules', undefined, params),
    assignPreview: (payload: Row) => call<Row>('post', '/schedules/assign/preview', payload),
    assign: (payload: Row) => call<Row>('post', '/schedules/assign', payload),
    calendar: (params: Row = {}) => call<Row>('get', '/schedules/calendar', undefined, params),
    calendarPreview: (payload: Row) => call<Row>('post', '/schedules/calendar/preview', payload),
    saveCalendar: (payload: Row) => call<Row>('post', '/schedules/calendar', payload),
    job: (jobId: number) => call<Row>('get', `/schedules/jobs/${jobId}`),
    cancelJob: (jobId: number) => call<Row>('post', `/schedules/jobs/${jobId}/cancel`, {}),
  },

  /* ---------------- 考勤管理-异常处理（6 模块 / 40 接口 + 辅助接口） ---------------- */
  exceptions: {
    meta: () => call<Row>('get', '/exceptions/meta'),
    context: (personId: number, date: string) => call<Row>('get', '/exceptions/context', undefined, { personId, date }),
    unlock: (table: string, id: number, reason: string) =>
      call<Row>('post', `/exceptions/${encodeURIComponent(table)}/${id}/unlock`, { Reason: reason }),

    leaves: {
      list: (params: Row = {}) => call<Paged>('get', '/leaves', undefined, params),
      detail: (id: number) => call<Row>('get', `/leaves/${id}`),
      create: (payload: Row) => call<Row>('post', '/leaves', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/leaves/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { confirm?: boolean; unlockToken?: string } = {}) =>
        call<Row>('delete', `/leaves/${id}`, undefined, { confirm: opts.confirm ? true : undefined, unlockToken: opts.unlockToken }),
      batchPreview: (payload: Row) => call<Row>('post', '/leaves/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/leaves/batch', payload),
    },

    classAdjustments: {
      list: (params: Row = {}) => call<Paged>('get', '/class-adjustments', undefined, params),
      create: (payload: Row) => call<Row>('post', '/class-adjustments', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/class-adjustments/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { unlockToken?: string } = {}) =>
        call<Row>('delete', `/class-adjustments/${id}`, undefined, { unlockToken: opts.unlockToken }),
      calendar: (params: Row = {}) => call<Row>('get', '/class-adjustments/calendar', undefined, params),
      batchPreview: (payload: Row) => call<Row>('post', '/class-adjustments/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/class-adjustments/batch', payload),
      batchDelete: (payload: Row) => call<Row>('post', '/class-adjustments/batch/delete', payload),
    },

    restAdjustments: {
      list: (params: Row = {}) => call<Paged>('get', '/rest-adjustments', undefined, params),
      create: (payload: Row) => call<Row>('post', '/rest-adjustments', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/rest-adjustments/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { unlockToken?: string } = {}) =>
        call<Row>('delete', `/rest-adjustments/${id}`, undefined, { unlockToken: opts.unlockToken }),
      batchPreview: (payload: Row) => call<Row>('post', '/rest-adjustments/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/rest-adjustments/batch', payload),
    },

    overtimes: {
      list: (params: Row = {}) => call<Paged>('get', '/overtimes', undefined, params),
      create: (payload: Row) => call<Row>('post', '/overtimes', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/overtimes/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { unlockToken?: string } = {}) =>
        call<Row>('delete', `/overtimes/${id}`, undefined, { unlockToken: opts.unlockToken }),
      batchPreview: (payload: Row) => call<Row>('post', '/overtimes/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/overtimes/batch', payload),
    },

    supplies: {
      list: (params: Row = {}) => call<Paged>('get', '/supplies', undefined, params),
      detail: (id: number) => call<Row>('get', `/supplies/${id}`),
      pendingApplies: () => call<Row>('get', '/supplies/pending-applies'),
      create: (payload: Row) => call<Row>('post', '/supplies', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/supplies/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { confirm?: boolean; unlockToken?: string } = {}) =>
        call<Row>('delete', `/supplies/${id}`, undefined, { confirm: opts.confirm ? true : undefined, unlockToken: opts.unlockToken }),
      batchPreview: (payload: Row) => call<Row>('post', '/supplies/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/supplies/batch', payload),
    },

    fills: {
      list: (params: Row = {}) => call<Paged>('get', '/fills', undefined, params),
      create: (payload: Row) => call<Row>('post', '/fills', payload),
      update: (id: number, payload: Row, unlockToken?: string) =>
        call<Row>('put', `/fills/${id}`, payload, unlockToken ? { unlockToken } : undefined),
      remove: (id: number, opts: { unlockToken?: string } = {}) =>
        call<Row>('delete', `/fills/${id}`, undefined, { unlockToken: opts.unlockToken }),
      batchPreview: (payload: Row) => call<Row>('post', '/fills/batch/preview', payload),
      batch: (payload: Row) => call<Row>('post', '/fills/batch', payload),
    },

    applies: {
      list: (params: Row = {}) => call<Paged>('get', '/applies', undefined, params),
      approve: (applyNo: string, remark = '') => call<Row>('post', `/applies/${encodeURIComponent(applyNo)}/approve`, { Remark: remark }),
      reject: (applyNo: string, remark = '') => call<Row>('post', `/applies/${encodeURIComponent(applyNo)}/reject`, { Remark: remark }),
    },

    jobs: {
      get: (jobId: number) => call<Row>('get', `/batch-jobs/${jobId}`),
      cancel: (jobId: number) => call<Row>('post', `/batch-jobs/${jobId}/cancel`, {}),
    },
  },

};

/** 错误对象是否属于“需要二次确认”的业务码（可继续提交） */
export function isBizError(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && String((error as { code?: unknown }).code) === code);
}
