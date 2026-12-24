import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Progress,
  Radio,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DownOutlined,
  LockOutlined,
  ReloadOutlined,
  SearchOutlined,
  UnlockOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import type { CardDeptNode } from '@/types/card';
import { CardDeptTreePanel } from '../card/shared';
import { errText } from './shared';
import './exception.css';

export type Row = Record<string, any>;

export const SOURCE_OPTIONS = [
  { value: '', label: '全部来源' },
  { value: 'CS', label: 'CS 桌面端' },
  { value: 'BS', label: 'BS 管理端' },
  { value: 'WECHAT', label: '微信申请' },
];

export const AUDIT_OPTIONS = [
  { value: '', label: '全部审核状态' },
  { value: '0', label: '未审核' },
  { value: '1', label: '已审核' },
];

export const SUPPLY_CLASS_OPTIONS = [
  { value: 0, label: '进/出' },
  { value: 1, label: '只用进' },
  { value: 2, label: '只用出' },
];

export const SUPPLY_REASON_OPTIONS = ['忘带卡', '设备故障', '公务外出', '考勤机断电', '其他'];

export const FILL_CLASS_OPTIONS = [
  { value: 0, label: '补出勤' },
  { value: 1, label: '补加班' },
];

export const REST_CLASS_OPTIONS = [
  { value: 0, label: '调为休息' },
  { value: 1, label: '调为上班' },
];

export const SECT_OPTIONS = [0, 1, 2, 3, 4, 5].map((v) => ({ value: v, label: v === 0 ? '不分段' : `第 ${v} 段` }));

export const EXC_TABLE = {
  leave: 'KQ_Leave',
  adjust: 'KQ_AdjustClass',
  rest: 'KQ_AdjustRest',
  overtime: 'KQ_Overtime',
  supply: 'KQ_SupplyTime',
  fill: 'KQ_FillAttend',
};

export function todayText(): string {
  return dayjs().format('YYYY-MM-DD');
}

export function dayText(v: Dayjs | null | undefined): string {
  return v ? v.format('YYYY-MM-DD') : '';
}

export function dateTimeText(v?: Dayjs | null): string {
  return v ? v.format('YYYY-MM-DD HH:mm:ss') : '';
}

export function nowText(): string {
  return dayjs().format('YYYY-MM-DD HH:mm:ss');
}

/** 异常处理的 departments 映射为卡务中心同款 CardDeptNode；旧版接口缺人数时用 meta.persons 兜底 */
export function toExcCardDeptNodes(departments: Row[], persons: Row[]): CardDeptNode[] {
  const hasServerCounts = departments.some((d) => d.activeDirect != null || d.activeCount != null);
  let fallback: Map<number, { direct: number; total: number }> | null = null;
  if (!hasServerCounts) {
    const direct = new Map<number, number>();
    persons.forEach((p) => {
      const id = Number(p.deptId);
      if (Number.isFinite(id) && id > 0) direct.set(id, (direct.get(id) || 0) + 1);
    });
    const childrenOf = new Map<number, number[]>();
    departments.forEach((d) => {
      const pid = d.parentId != null ? Number(d.parentId) : -1;
      const list = childrenOf.get(pid) || [];
      list.push(Number(d.deptId));
      childrenOf.set(pid, list);
    });
    fallback = new Map();
    departments.forEach((d) => {
      const id = Number(d.deptId);
      const subtree = new Set<number>();
      const queue = [id];
      while (queue.length) {
        const cur = queue.shift() as number;
        if (subtree.has(cur)) continue;
        subtree.add(cur);
        (childrenOf.get(cur) || []).forEach((c) => queue.push(c));
      }
      let total = 0;
      subtree.forEach((x) => {
        total += direct.get(x) || 0;
      });
      fallback?.set(id, { direct: direct.get(id) || 0, total });
    });
  }
  return departments.map((d) => {
    const id = Number(d.deptId);
    const cnt = fallback?.get(id);
    return {
      deptId: id,
      deptNo: d.deptNo ?? '',
      deptName: d.deptName ?? '',
      parentId: d.parentId ?? null,
      level: Number(d.level ?? 1),
      sortNo: d.sortNo ?? null,
      deptType: d.deptType ?? '',
      personCount: d.personCount ?? cnt?.total ?? 0,
      activeDirect: d.activeDirect ?? cnt?.direct ?? 0,
      activeCount: d.activeCount ?? cnt?.total ?? 0,
      isDel: Boolean(d.isDel),
    };
  });
}

export function defaultRange(account: Row | null | undefined): [Dayjs, Dayjs] {
  const today = dayjs();
  const bgn = account?.dateBgn ? dayjs(String(account.dateBgn)) : null;
  const end = account?.dateEnd ? dayjs(String(account.dateEnd)) : null;
  let start = today.startOf('month');
  let finish = today.endOf('month');
  if (bgn && bgn.isAfter(start, 'day')) {
    start = bgn;
    finish = start.endOf('month');
  }
  if (end && end.isBefore(finish, 'day')) finish = end;
  if (finish.isBefore(start, 'day')) finish = start;
  return [start, finish];
}

export function disabledByAccount(account: Row | null | undefined, allowPrevDay = false) {
  return (current: Dayjs | null): boolean => {
    if (!current) return false;
    const bgn = account?.dateBgn ? dayjs(String(account.dateBgn)) : null;
    const end = account?.dateEnd ? dayjs(String(account.dateEnd)) : null;
    if (bgn) {
      const min = allowPrevDay ? bgn.subtract(1, 'day') : bgn;
      if (current.isBefore(min, 'day')) return true;
    }
    if (end && current.isAfter(end, 'day')) return true;
    return false;
  };
}

export function useExceptionMeta() {
  const [meta, setMeta] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await attendanceApi.exceptions.meta();
      setMeta(res || null);
    } catch (e) {
      setError(errText(e, '加载考勤异常处理元数据失败'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const account = (meta?.account || null) as Row | null;
  return {
    meta,
    loading,
    error,
    reload,
    account,
    canWrite: Number(account?.accountFlag ?? 1) === 0,
    departments: (meta?.departments || []) as Row[],
    persons: (meta?.persons || []) as Row[],
    classes: (meta?.classes || []) as Row[],
    leaveTypes: (meta?.leaveTypes || []) as Row[],
    auditEnabled: Boolean(meta?.auditEnabled),
    auditWarning: (meta?.auditWarning || '') as string,
  };
}

export function DeptSider({
  departments,
  persons = [],
  deptId,
  onChange,
  title = '部门',
  compact = false,
}: {
  departments: Row[];
  persons?: Row[];
  deptId?: number;
  onChange: (id?: number) => void;
  title?: string;
  compact?: boolean;
}) {
  const [keyword, setKeyword] = useState('');
  const deptNodes = useMemo(() => toExcCardDeptNodes(departments, persons), [departments, persons]);
  return (
    <div className={`att-panel att-tree-panel exc-sider${compact ? ' is-compact' : ''}`}>
      <div className="att-panel-title">
        <span>{title}</span>
        <Button type="link" size="small" disabled={deptId == null} onClick={() => onChange(undefined)}>全部</Button>
      </div>
      <div style={{ padding: '0 8px 8px' }}>
        <Input
          allowClear
          size="small"
          prefix={<SearchOutlined />}
          placeholder="搜索部门名称 / 编号"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>
      <CardDeptTreePanel
        nodes={deptNodes}
        keyword={keyword}
        selectedKey={deptId ?? null}
        emptyText="暂无部门"
        onSelect={(id) => onChange(id)}
      />
      <div className="att-hint" style={{ marginTop: 10 }}>
        点击部门可按部门（含下级）筛选；部门树来自 ST_Department。
      </div>
    </div>
  );
}

/**
 * 异常处理专用人员选择器：支持单选/多选，左侧部门树 + 右侧可搜索分页人员表。
 * 直接作为 Form.Item 的子组件使用，value/onChange 与 Select 完全兼容。
 */
export function PersonSelect({
  departments,
  persons,
  value,
  onChange,
  multiple = false,
  deptId,
  placeholder,
  disabled = false,
}: {
  departments: Row[];
  persons: Row[];
  value?: number | number[] | null;
  onChange?: (v: any) => void;
  multiple?: boolean;
  deptId?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pickerDept, setPickerDept] = useState<number | undefined>(undefined);
  const [keyword, setKeyword] = useState('');
  const [draft, setDraft] = useState<number[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const selectedIds = useMemo(() => {
    if (multiple) return Array.isArray(value) ? value.map(Number).filter((x) => Number.isFinite(x)) : [];
    return typeof value === 'number' && Number.isFinite(value) ? [value] : [];
  }, [multiple, value]);
  const personMap = useMemo(() => new Map(persons.map((p) => [Number(p.personId), p])), [persons]);

  const deptSubtree = useMemo(() => {
    if (pickerDept == null) return null;
    const childrenOf = new Map<number, number[]>();
    departments.forEach((d) => {
      const pid = d.parentId != null ? Number(d.parentId) : -1;
      const list = childrenOf.get(pid) || [];
      list.push(Number(d.deptId));
      childrenOf.set(pid, list);
    });
    const set = new Set<number>();
    const queue = [pickerDept];
    const guard = new Set<number>();
    while (queue.length) {
      const id = queue.shift() as number;
      if (guard.has(id)) continue;
      guard.add(id);
      set.add(id);
      (childrenOf.get(id) || []).forEach((c) => queue.push(c));
    }
    return set;
  }, [departments, pickerDept]);

  const candidates = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    return persons.filter((p) => {
      if (deptSubtree && !deptSubtree.has(Number(p.deptId))) return false;
      if (!key) return true;
      return [p.personNo, p.personName, p.deptName, p.cardNo].some((v) =>
        String(v || '').toLowerCase().includes(key),
      );
    });
  }, [persons, deptSubtree, keyword]);

  useEffect(() => {
    if (!open) return;
    setPickerDept(deptId);
    setKeyword('');
    setDraft(selectedIds);
    setPage(1);
    setPageSize(10);
    // 仅在打开选择器时重置草稿，避免表单值变化覆盖正在勾选的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, deptId]);

  const triggerText = useMemo(() => {
    if (!selectedIds.length) return placeholder || (multiple ? '请选择人员（可多选）' : '请选择人员');
    if (!multiple) {
      const p = personMap.get(selectedIds[0]);
      return p ? `${p.personNo} ${p.personName}（${p.deptName || '未分配部门'}）` : `人员 #${selectedIds[0]}`;
    }
    return selectedIds
      .map((id) => {
        const p = personMap.get(id);
        return p ? `${p.personNo} ${p.personName}` : `#${id}`;
      })
      .join('、');
  }, [selectedIds, personMap, multiple, placeholder]);

  const selectAllVisible = () => {
    const ids = candidates.map((p) => Number(p.personId));
    if (!ids.length) return;
    setDraft((prev) => Array.from(new Set(multiple ? [...prev, ...ids] : [ids[0]])));
  };

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', width: 100 },
    { title: '部门', dataIndex: 'deptName', ellipsis: true, render: (v: string) => v || '未分配部门' },
    { title: '卡号', dataIndex: 'cardNo', width: 130, ellipsis: true, render: (v: string) => v || '-' },
  ];

  return (
    <>
      <div
        className={`exc-person-trigger${disabled ? ' is-disabled' : ''}${!selectedIds.length ? ' is-placeholder' : ''}`}
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="exc-person-trigger-text" title={triggerText}>{triggerText}</span>
        <Space size={4}>
          {multiple && selectedIds.length ? <Tag color="blue">{selectedIds.length} 人</Tag> : null}
          <DownOutlined style={{ color: 'var(--ant-color-text-secondary, #8c8c8c)', fontSize: 12 }} />
        </Space>
      </div>
      <Modal
        open={open}
        title={multiple ? '选择人员（可多选）' : '选择人员'}
        width={920}
        onCancel={() => setOpen(false)}
        onOk={() => {
          onChange?.(multiple ? draft : draft[0]);
          setOpen(false);
        }}
        okText="确定"
        cancelText="取消"
        destroyOnClose
        styles={{ body: { paddingTop: 12 } }}
      >
        <div className="exc-person-modal-body">
          <div className="exc-person-modal-left">
            <DeptSider
              departments={departments}
              persons={persons}
              deptId={pickerDept}
              onChange={(v) => {
                setPickerDept(v);
                setPage(1);
              }}
              title="部门"
              compact
            />
          </div>
          <div className="exc-person-modal-right">
            <div className="exc-person-modal-tools">
              <Input.Search
                allowClear
                size="small"
                prefix={<SearchOutlined />}
                placeholder="编号 / 姓名 / 卡号 / 部门"
                style={{ width: 240 }}
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setPage(1);
                }}
              />
              <Button size="small" disabled={!candidates.length} onClick={selectAllVisible}>
                {multiple ? '全选当前范围' : '选中第一条'}
              </Button>
              <Button size="small" disabled={!draft.length} onClick={() => setDraft([])}>清空已选</Button>
              <Tag color="blue">已选 {draft.length} 人</Tag>
            </div>
            <Table<Row>
              rowKey="personId"
              size="small"
              columns={columns}
              dataSource={candidates}
              rowSelection={{
                type: multiple ? 'checkbox' : 'radio',
                selectedRowKeys: draft,
                onChange: (keys) => setDraft(keys.map(Number)),
              }}
              pagination={{
                current: page,
                pageSize,
                total: candidates.length,
                showSizeChanger: true,
                showTotal: (t) => `共 ${t} 人`,
                onChange: (p, ps) => {
                  setPage(p);
                  setPageSize(ps);
                },
              }}
              scroll={{ y: 330 }}
              locale={{ emptyText: '当前部门/关键字下没有可选人员' }}
            />
          </div>
        </div>
      </Modal>
    </>
  );
}

export function SourceTag({ row, onClick }: { row: Row; onClick?: () => void }) {
  const source = String(row.source || 'CS');
  const applyNo = row.sourceApply?.applyNo;
  const color = source === 'WECHAT' ? 'purple' : source === 'BS' ? 'blue' : 'default';
  const tag = (
    <Tag color={color} style={onClick ? { cursor: 'pointer', marginInlineEnd: 0 } : { marginInlineEnd: 0 }} onClick={onClick}>
      {row.sourceText || source}
      {applyNo ? ` · ${applyNo}` : ''}
    </Tag>
  );
  if (!onClick) return tag;
  return <Tooltip title="点击查看来源申请详情">{tag}</Tooltip>;
}

export function AuditTag({ row, auditEnabled }: { row: Row; auditEnabled: boolean }) {
  if (!auditEnabled) return null;
  if (row.audited) {
    return (
      <Tooltip title="单据已审核，修改/删除需先由有权限的管理员解锁">
        <Tag color="gold" icon={<LockOutlined />} style={{ marginInlineEnd: 0 }}>已审核</Tag>
      </Tooltip>
    );
  }
  return (
    <Tooltip title="未审核单据不参与考勤计算">
      <Tag color="default" style={{ marginInlineEnd: 0 }}>未审核（未生效）</Tag>
    </Tooltip>
  );
}

export function FilterSelect({
  value,
  onChange,
  options,
  width = 150,
  placeholder,
}: {
  value?: string | number;
  onChange: (v: any) => void;
  options: Array<{ value: string | number; label: string }>;
  width?: number;
  placeholder?: string;
}) {
  return <Select value={value === '' ? undefined : value} onChange={onChange} options={options} style={{ width }} placeholder={placeholder} allowClear={false} />;
}

export function PersonOptionLabel({ p }: { p: Row }) {
  return (
    <span>
      {p.personNo} {p.personName}
      <span style={{ color: '#8c8c8c' }}>（{p.deptName || '未分配部门'}）</span>
    </span>
  );
}

/* ==================== 来源申请详情 ==================== */

export function ApplyDetailModal({ apply, onClose }: { apply: Row | null; onClose: () => void }) {
  if (!apply) return null;
  const type = String(apply.applyType || '');
  return (
    <Modal open title="来源申请详情" footer={<Button onClick={onClose}>关闭</Button>} onCancel={onClose} width={640}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="该申请已通过，单据由系统审批回写"
        description="在此删除或修改单据不会回收/改变申请状态（仍为已通过）；如需同步申请状态，请在审批流程中处理。"
      />
      <Descriptions bordered size="small" column={1} className="exc-apply-desc">
        <Descriptions.Item label="申请号">{apply.applyNo || '-'}</Descriptions.Item>
        <Descriptions.Item label="申请类型">
          <Tag color="purple">{apply.applyTypeText || type || '-'}</Tag>
          {type === 'appeal' && apply.appealType ? <Tag>{apply.appealType}</Tag> : null}
        </Descriptions.Item>
        <Descriptions.Item label="状态">{apply.statusText || '-'}</Descriptions.Item>
        <Descriptions.Item label="事由">{apply.reason || '-'}</Descriptions.Item>
        <Descriptions.Item label="审批人">{apply.auditUser || '-'}</Descriptions.Item>
        <Descriptions.Item label="审批时间">{apply.auditTime || '-'}</Descriptions.Item>
        <Descriptions.Item label="回写表">{apply.targetTable || '-'}</Descriptions.Item>
        <Descriptions.Item label="回写主键">{apply.targetIds || '-'}</Descriptions.Item>
        <Descriptions.Item label="审批意见">{apply.auditRemark || '-'}</Descriptions.Item>
        <Descriptions.Item label="申请来源">{apply.source || '-'}</Descriptions.Item>
      </Descriptions>
    </Modal>
  );
}

/* ==================== 已审核单据解锁 ==================== */

export interface UnlockTarget {
  table: string;
  id: number;
  onDone: (token: string) => void | Promise<void>;
}

export function UnlockDialog({ target, onClose }: { target: UnlockTarget | null; onClose: () => void }) {
  const { message } = App.useApp();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setReason('');
  }, [target]);
  if (!target) return null;
  const submit = async () => {
    const text = reason.trim();
    if (!text) {
      message.warning('请填写解锁原因（将写入审计日志）');
      return;
    }
    setBusy(true);
    try {
      const res = await attendanceApi.exceptions.unlock(target.table, target.id, text);
      message.success(`已授权解锁本单据一次，有效期至 ${res.expiresAt || '10 分钟内'}`);
      onClose();
      await target.onDone(String(res.unlockToken || ''));
    } catch (e) {
      message.error(errText(e, '解锁失败'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={<Space><UnlockOutlined />解锁已审核单据</Space>}
      onCancel={onClose}
      onOk={() => void submit()}
      okText="确认解锁"
      confirmLoading={busy}
      destroyOnClose
    >
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        message="解锁只授予本单据一次修改或删除权限（10 分钟内有效）"
        description="BS 不修改 AD 审核子系统记录；被解锁修改的单据，审核记录仍可能显示为通过，修改后需重新审核。解锁人与原因会写入审计日志。"
      />
      <Input.TextArea
        rows={3}
        maxLength={80}
        showCount
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="请填写解锁原因（必填，例如：考勤员录入错误更正）"
      />
    </Modal>
  );
}

/* ==================== 微信申请审批抽屉 ==================== */

export function ApplyAuditDrawer({
  open,
  onClose,
  onChanged,
  initialType = '',
}: {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
  initialType?: string;
}) {
  const { message } = App.useApp();
  const { has } = usePermission();
  const canAudit = has('attendance:apply:audit');
  const [scope, setScope] = useState<'pending' | 'all'>('pending');
  const [typeFilter, setTypeFilter] = useState(initialType);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState<{ row: Row; action: 'approve' | 'reject' } | null>(null);
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setScope('pending');
      setTypeFilter(initialType);
      setPage(1);
      setKeyword('');
      setKeywordApplied('');
    }
  }, [open, initialType]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.applies.list({
        status: scope === 'pending' ? 0 : undefined,
        type: typeFilter || undefined,
        keyword: keywordApplied || undefined,
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
      setPendingTotal(Number(res.pendingTotal || 0));
    } catch (e) {
      message.error(errText(e, '加载微信申请失败'));
    } finally {
      setLoading(false);
    }
  }, [scope, typeFilter, keywordApplied, page, pageSize, message]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const submitAudit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const res = target.action === 'approve'
        ? await attendanceApi.exceptions.applies.approve(target.row.applyNo, remark.trim())
        : await attendanceApi.exceptions.applies.reject(target.row.applyNo, remark.trim());
      message.success(`${res.message || '操作成功'}${res.warning ? `；${res.warning}` : ''}`);
      setTarget(null);
      setRemark('');
      await load();
      onChanged?.();
    } catch (e) {
      message.error(errText(e, '审批操作失败'));
    } finally {
      setBusy(false);
    }
  };

  const columns: ColumnsType<Row> = [
    { title: '申请号', dataIndex: 'applyNo', width: 175, render: (v: string) => <span className="att-code">{v}</span> },
    {
      title: '类型', dataIndex: 'applyTypeText', width: 86,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <Tag color={r.applyType === 'leave' ? 'blue' : r.applyType === 'appeal' ? 'orange' : 'cyan'}>{r.applyTypeText}</Tag>
          {r.appealType ? <Tag>{r.appealType}</Tag> : null}
        </Space>
      ),
    },
    { title: '人员', key: 'person', width: 140, render: (_: any, r: Row) => `${r.personNo || ''} ${r.personName || ''}`.trim() || '-' },
    { title: '申请内容', key: 'range', width: 210, render: (_: any, r: Row) => <div><div>{r.title || '-'}</div><div className="exc-legend">{r.dateRange || '-'}</div></div> },
    { title: '事由', dataIndex: 'reason', ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '状态', dataIndex: 'statusText', width: 84,
      render: (_: any, r: Row) => (
        <Tag color={r.status === 0 ? 'processing' : r.status === 1 ? 'success' : r.status === 2 ? 'error' : 'default'}>{r.statusText}</Tag>
      ),
    },
    {
      title: '审批/回写', key: 'audit', width: 170,
      render: (_: any, r: Row) => {
        if (r.status === 0) return <span className="exc-legend">待审批</span>;
        return (
          <div className="exc-legend">
            <div>{r.auditUser || '-'} {r.auditTime || ''}</div>
            {r.targetTable ? <div>回写 {r.targetTable}：{r.targetIds || '-'}</div> : <div>{r.auditRemark || '未回写'}</div>}
          </div>
        );
      },
    },
    {
      title: '操作', key: 'op', width: 118, fixed: 'right',
      render: (_: any, r: Row) => r.status === 0 ? (
        <Space size={4}>
          <Button size="small" type="primary" disabled={!canAudit} onClick={() => { setTarget({ row: r, action: 'approve' }); setRemark(''); }}>通过</Button>
          <Button size="small" danger disabled={!canAudit} onClick={() => { setTarget({ row: r, action: 'reject' }); setRemark(''); }}>拒绝</Button>
        </Space>
      ) : <span className="exc-legend">已处理</span>,
    },
  ];

  return (
    <>
      <DrawerShell open={open} onClose={onClose} title="微信考勤申请审批" width={980}>
        {!canAudit ? (
          <Alert type="info" showIcon style={{ marginBottom: 10 }} message="当前账号没有“申请审批”权限（attendance:apply:audit），仅可查看申请与回写结果。" />
        ) : null}
        <Alert
          type={pendingTotal > 0 ? 'warning' : 'success'}
          showIcon
          style={{ marginBottom: 12 }}
          message={pendingTotal > 0 ? `当前共有 ${pendingTotal} 条待审批申请` : '当前没有待审批申请'}
          description="审批通过将按既有回写规则写入 KQ_SupplyTime（微信补签/申诉）或 KQ_Leave（请假按天拆行）；BS 不自动重算每日考勤，回写后需重算才生效。"
        />
        <div className="exc-filters">
          <Radio.Group
            value={scope}
            onChange={(e) => { setScope(e.target.value); setPage(1); }}
            optionType="button"
            buttonStyle="solid"
            options={[{ label: '待审批', value: 'pending' }, { label: '全部申请', value: 'all' }]}
          />
          <Select
            value={typeFilter}
            onChange={(v) => { setTypeFilter(v); setPage(1); }}
            style={{ width: 160 }}
            options={[{ value: '', label: '全部类型' }, { value: 'leave', label: '请假' }, { value: 'resign,appeal', label: '补签 / 申诉' }, { value: 'resign', label: '仅补签' }, { value: 'appeal', label: '仅申诉' }]}
          />
          <Input.Search
            allowClear
            placeholder="申请号 / 人员 / 事由"
            style={{ width: 230 }}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onSearch={(v) => { setKeywordApplied(v.trim()); setPage(1); }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
        </div>
        <Table<Row>
          rowKey="applyNo"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 1000 }}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
        />
      </DrawerShell>
      <Modal
        open={!!target}
        title={target?.action === 'approve' ? '审批通过' : '审批拒绝'}
        onCancel={() => setTarget(null)}
        onOk={() => void submitAudit()}
        okText={target?.action === 'approve' ? '确认通过并回写' : '确认拒绝'}
        okButtonProps={{ danger: target?.action === 'reject' }}
        confirmLoading={busy}
        destroyOnClose
      >
        {target ? (
          <Space direction="vertical" style={{ width: '100%' }} size={10}>
            <div>
              申请：<b>{target.row.applyNo}</b>（{target.row.personName} · {target.row.title} · {target.row.dateRange}）
            </div>
            {target.action === 'approve' ? (
              <Alert type="warning" showIcon message="审批通过将在同一事务内回写考勤单据并通知申请人" description="请假申请会按天拆分写入 KQ_Leave；补签/申诉写入 KQ_SupplyTime（User_No=WECHAT）。若同日同类别已有补签记录，回写将被拒绝并保留申请待审批。" />
            ) : null}
            <Input.TextArea rows={3} maxLength={200} showCount value={remark} onChange={(e) => setRemark(e.target.value)} placeholder={target.action === 'approve' ? '审批意见（可选）' : '驳回原因（可选，将通知申请人）'} />
          </Space>
        ) : null}
      </Modal>
    </>
  );
}

/** 右侧抽屉外壳（沿用 antd Drawer，单独包一层便于三前端统一宽度与滚动） */
function DrawerShell({ open, onClose, title, width, children }: { open: boolean; onClose: () => void; title: ReactNode; width: number; children: ReactNode }) {
  return (
    <Drawer open={open} onClose={onClose} title={title} width={width} destroyOnClose styles={{ body: { paddingTop: 12 } }}>
      {children}
    </Drawer>
  );
}

/* ==================== 批量作业进度 ==================== */

export function BatchJobModal({
  jobId,
  open,
  onClose,
  onFinished,
}: {
  jobId: number | null;
  open: boolean;
  onClose: () => void;
  onFinished?: () => void;
}) {
  const { message } = App.useApp();
  const [job, setJob] = useState<Row | null>(null);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const finishedRef = useRef(false);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  useEffect(() => {
    if (!open || !jobId) return undefined;
    let alive = true;
    finishedRef.current = false;
    setJob(null);
    const load = async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await attendanceApi.exceptions.jobs.get(jobId);
        if (!alive) return;
        setJob(res);
        if ([2, 3, 4].includes(Number(res.status)) && !finishedRef.current) {
          finishedRef.current = true;
          onFinishedRef.current?.();
        }
      } catch (e) {
        if (alive && !silent) message.error(errText(e, '加载批量作业进度失败'));
      } finally {
        if (alive && !silent) setLoading(false);
      }
    };
    void load(false);
    const timer = window.setInterval(() => {
      if (alive && !finishedRef.current) void load(true);
    }, 700);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, jobId, message]);

  const active = job && (Number(job.status) === 0 || Number(job.status) === 1);
  const cancel = async () => {
    if (!jobId) return;
    setCancelling(true);
    try {
      const res = await attendanceApi.exceptions.jobs.cancel(jobId);
      setJob(res);
      message.success('作业已取消：已提交分片保留，未执行分片丢弃');
      finishedRef.current = true;
      onFinishedRef.current?.();
    } catch (e) {
      message.error(errText(e, '取消作业失败'));
    } finally {
      setCancelling(false);
    }
  };
  const statusColor = (s: number) => (s === 2 ? '#52c41a' : s === 3 ? '#fa8c16' : s === 4 ? '#8c8c8c' : '#1677ff');
  const itemColumns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', width: 100 },
    { title: '日期', dataIndex: 'workDate', width: 110 },
    { title: '结果', dataIndex: 'resultText', width: 82, render: (v: string, r: Row) => <Tag color={r.result === 0 ? 'success' : r.result === 2 ? 'error' : 'default'}>{v}</Tag> },
    { title: '说明', dataIndex: 'message', ellipsis: true },
  ];
  return (
    <Modal
      open={open && !!jobId}
      onCancel={onClose}
      width={880}
      title={`批量登记作业${jobId ? ` #${jobId}` : ''}${job ? ` · ${job.jobTypeText || ''}` : ''}`}
      footer={
        <Space>
          {active ? <Button danger loading={cancelling} onClick={() => void cancel()}>取消作业</Button> : null}
          <Button type="primary" onClick={onClose}>关闭</Button>
        </Space>
      }
    >
      {loading && !job ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : job ? (
        <>
          <Space wrap size={8} style={{ marginBottom: 8 }}>
            <Tag color={statusColor(Number(job.status))}>{job.statusText}</Tag>
            {job.startDate ? <Tag>{job.startDate}{job.endDate && job.endDate !== job.startDate ? ` ~ ${job.endDate}` : ''}</Tag> : null}
            {job.classNo ? <Tag>班次 {job.classNo}</Tag> : null}
            {job.kindNo ? <Tag>假种 {job.kindNo}</Tag> : null}
            <span className="exc-legend">操作人：{job.operator || '-'}　创建：{job.createTime || '-'}{job.finishTime ? `　完成：${job.finishTime}` : ''}</span>
          </Space>
          <Progress percent={Number(job.progress || 0)} status={job.status === 3 ? 'exception' : active ? 'active' : job.status === 4 ? 'normal' : 'success'} strokeColor={statusColor(Number(job.status))} />
          <div className="exc-job-stats">
            <div className="exc-job-stat"><span>总条数</span><b>{job.total ?? 0}</b></div>
            <div className="exc-job-stat"><span>已处理</span><b>{job.done ?? 0}</b></div>
            <div className="exc-job-stat"><span>成功</span><b style={{ color: '#389e0d' }}>{job.success ?? 0}</b></div>
            <div className="exc-job-stat"><span>跳过</span><b style={{ color: '#8c8c8c' }}>{job.skipped ?? 0}</b></div>
            <div className="exc-job-stat"><span>失败</span><b style={{ color: '#cf1322' }}>{job.failed ?? 0}</b></div>
            <div className="exc-job-stat"><span>待处理</span><b style={{ color: '#1677ff' }}>{job.pending ?? 0}</b></div>
          </div>
          {job.message ? <Alert type={job.status === 3 ? 'warning' : job.status === 4 ? 'info' : 'info'} showIcon message={job.message} style={{ marginBottom: 10 }} /> : null}
          {!active && job.total === 0 ? <Empty description="作业未产生明细" /> : (
            <Table<Row> rowKey="idKey" size="small" columns={itemColumns} dataSource={job.items || []} pagination={false} scroll={{ y: 280, x: 620 }} locale={{ emptyText: '正在等待后台处理第一条明细…' }} />
          )}
          {job.itemsTruncated ? <div className="exc-legend" style={{ marginTop: 6 }}>明细超过 500 条，仅展示前 500 条；完整结果可按失败/跳过筛选或从数据库导出。</div> : null}
        </>
      ) : null}
    </Modal>
  );
}

export function PreviewLine({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <div className="exc-preview-box">
      <Space wrap size={[18, 6]}>
        {items.map(([label, value]) => (
          <span key={label}>{label}：<b>{value}</b></span>
        ))}
      </Space>
    </div>
  );
}

export function StatusHint({ text, type = 'info' }: { text?: string | null; type?: 'info' | 'warning' | 'success' | 'error' }) {
  if (!text) return null;
  return <Alert className="exc-hint-row" type={type} showIcon message={text} />;
}

export const EXC_ICONS = { CheckCircleOutlined, CloseCircleOutlined, WarningOutlined, ReloadOutlined };
