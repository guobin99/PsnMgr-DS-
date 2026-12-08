import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, InboxOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type {
  LoginLog,
  LoginStatistics,
  OperLog,
  SyncLog,
  SystemLog,
} from '@/types/systemConfig';
import type { LogArchivePolicy } from '@/types/cardMaint';
import {
  fetchLoginLogs,
  fetchLoginStatistics,
  fetchOperLogDiff,
  fetchOperLogs,
  fetchSystemLogs,
  fetchSyncLogs,
  exportLoginLogs,
  exportOperLogs,
  exportSystemLogs,
  exportSyncLogs,
} from '@/services/systemConfig';
import { fetchArchivePolicy, runArchive, saveExport } from '@/services/cardMaint';
import { DomainTip, MaintPageHeader, formatTime, intText } from './maintShared';

const { RangePicker } = DatePicker;

type TabKey = 'system' | 'login' | 'oper' | 'sync';

/** 每个页签独立的筛选条件：切换页签时互不影响（文档 4.4） */
interface FilterState {
  range: [Dayjs, Dayjs];
  user: string;
  keyword: string;
  source?: string;
  module?: string;
  action?: string;
  result?: number;
  systemNo?: string;
  loginType?: string;
  syncType?: string;
  direction?: string;
  highRiskOnly?: boolean;
}

const defaultRange = (): [Dayjs, Dayjs] => [dayjs().subtract(6, 'day').startOf('day'), dayjs().endOf('day')];

const initialFilter = (): FilterState => ({
  range: defaultRange(),
  user: '',
  keyword: '',
  highRiskOnly: false,
});

/** 结果标签：0 成功、1 失败（BS_LoginLog / BS_OperLog 的 Result 语义） */
function resultTag(value?: number | null) {
  if (value === 0) return <Tag color="success">成功</Tag>;
  if (value === 1) return <Tag color="red">失败</Tag>;
  return <Tag>未知</Tag>;
}

/** 同步日志状态：0 待、1 进行、2 成功、3 失败，与 BS_SyncLog.Status 一致 */
function syncStatusTag(value?: string | null) {
  const meta: Record<string, { text: string; color: string }> = {
    '0': { text: '待执行', color: 'default' },
    '1': { text: '进行中', color: 'processing' },
    '2': { text: '成功', color: 'success' },
    '3': { text: '失败', color: 'red' },
    pending: { text: '待执行', color: 'default' },
    running: { text: '进行中', color: 'processing' },
    success: { text: '成功', color: 'success' },
    failed: { text: '失败', color: 'red' },
  };
  const key = String(value ?? '');
  const item = meta[key];
  return <Tag color={item?.color ?? 'default'}>{item?.text ?? (key || '-')}</Tag>;
}

/** 前后值对比：新增绿底、删除红底、修改黄底（文档 4.4） */
function DiffPanel({ jobId }: { jobId: number }) {
  const [diff, setDiff] = useState<{ before: unknown; after: unknown; traceId?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [asJson, setAsJson] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchOperLogDiff(jobId)
      .then((result) => { if (alive) setDiff(result); })
      .catch(() => { if (alive) setDiff(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [jobId]);

  const before = useMemo(() => (diff?.before ?? {}) as Record<string, unknown>, [diff]);
  const after = useMemo(() => (diff?.after ?? {}) as Record<string, unknown>, [diff]);
  const keys = useMemo(
    () => Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).sort(),
    [before, after],
  );

  if (loading) return <Typography.Text type="secondary">正在加载变更详情…</Typography.Text>;
  if (!diff) return <Typography.Text type="secondary">无前后值记录（旧系统记录可能已截断）</Typography.Text>;

  if (asJson) {
    return (
      <div>
        <Checkbox checked onChange={() => setAsJson(false)} style={{ marginBottom: 8 }}>
          查看 JSON
        </Checkbox>
        <pre className="maint-diff-json">
          {JSON.stringify({ before: diff.before, after: diff.after }, null, 2)}
        </pre>
      </div>
    );
  }

  return (
    <div>
      <Space style={{ marginBottom: 8 }} size={12}>
        <Checkbox checked={false} onChange={() => setAsJson(true)}>
          查看 JSON
        </Checkbox>
        {diff.traceId ? <Typography.Text type="secondary">Trace：{diff.traceId}</Typography.Text> : null}
      </Space>
      <table className="maint-diff">
        <thead>
          <tr>
            <th style={{ width: 180 }}>字段</th>
            <th>变更前</th>
            <th>变更后</th>
          </tr>
        </thead>
        <tbody>
          {keys.length === 0 ? (
            <tr>
              <td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-3)' }}>
                无字段级差异
              </td>
            </tr>
          ) : (
            keys.map((key) => {
              const oldValue = before[key];
              const newValue = after[key];
              const oldText = oldValue === undefined || oldValue === null ? '' : String(oldValue);
              const newText = newValue === undefined || newValue === null ? '' : String(newValue);
              const added = oldText === '' && newText !== '';
              const removed = oldText !== '' && newText === '';
              const changed = !added && !removed && oldText !== newText;
              return (
                <tr key={key}>
                  <td className="maint-diff-key">{key}</td>
                  <td className={added ? 'maint-diff-add' : changed ? 'maint-diff-mod' : removed ? 'maint-diff-del' : ''}>
                    {oldText || <span className="maint-diff-empty">空</span>}
                  </td>
                  <td className={removed ? 'maint-diff-del' : changed ? 'maint-diff-mod' : added ? 'maint-diff-add' : ''}>
                    {newText || <span className="maint-diff-empty">空</span>}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export default function CardSystemLogPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canExport = has('card:log:export');

  const [tab, setTab] = useState<TabKey>('system');
  const [filters, setFilters] = useState<Record<TabKey, FilterState>>({
    system: initialFilter(),
    login: initialFilter(),
    oper: initialFilter(),
    sync: initialFilter(),
  });

  const current = filters[tab];
  const patch = (next: Partial<FilterState>) =>
    setFilters((prev) => ({ ...prev, [tab]: { ...prev[tab], ...next } }));

  const [rows, setRows] = useState<Array<SystemLog | LoginLog | OperLog | SyncLog>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [statistics, setStatistics] = useState<LoginStatistics | null>(null);
  const [archive, setArchive] = useState<LogArchivePolicy | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveRunning, setArchiveRunning] = useState(false);

  const queryParams = useCallback(
    (target: TabKey, state: FilterState, withPaging = true) => {
      const [begin, end] = state.range;
      const params: Record<string, unknown> = {
        begin: begin.format('YYYY-MM-DD HH:mm:ss'),
        end: end.format('YYYY-MM-DD HH:mm:ss'),
        keyword: state.keyword || undefined,
        source: state.source || undefined,
      };
      if (withPaging) {
        params.page = page;
        params.pageSize = pageSize;
      }
      if (target === 'system') {
        params.user = state.user || undefined;
        params.systemNo = state.systemNo || undefined;
      }
      if (target === 'login') {
        params.userNo = state.user || undefined;
        params.loginType = state.loginType || undefined;
        params.result = state.result;
      }
      if (target === 'oper') {
        params.userName = state.user || undefined;
        params.module = state.module || undefined;
        params.action = state.action || undefined;
        params.result = state.result;
        params.highRiskOnly = state.highRiskOnly || undefined;
      }
      if (target === 'sync') {
        params.syncType = state.syncType || undefined;
        params.direction = state.direction || undefined;
      }
      return params;
    },
    [page, pageSize],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = queryParams(tab, current);
      if (tab === 'system') {
        const result = await fetchSystemLogs(params);
        setRows(result.items);
        setTotal(result.total);
      } else if (tab === 'login') {
        const result = await fetchLoginLogs(params);
        setRows(result.items);
        setTotal(result.total);
      } else if (tab === 'oper') {
        const result = await fetchOperLogs(params);
        setRows(result.items);
        setTotal(result.total);
      } else {
        const result = await fetchSyncLogs(params);
        setRows(result.items);
        setTotal(result.total);
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载日志失败');
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [tab, current, queryParams, message]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (tab !== 'login') return;
    fetchLoginStatistics()
      .then(setStatistics)
      .catch(() => setStatistics(null));
  }, [tab]);

  const openArchive = async () => {
    setArchiveOpen(true);
    if (archive) return;
    try {
      setArchive(await fetchArchivePolicy());
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载归档策略失败');
    }
  };

  const doArchive = () => {
    const online = archive?.items.reduce((sum, item) => sum + item.onlineRows, 0) ?? 0;
    modal.confirm({
      title: '执行日志归档',
      width: 540,
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <div>在线日志合计 {intText(online)} 行，将按保留期把超期记录迁入归档表。</div>
          <div>归档为先插后删，单批 10000 行；归档表长期保留，不参与在线查询。</div>
          <div style={{ color: '#cf1322' }}>迁移不可手工指定行数或表，且不与备份/清理/结算并行。</div>
        </div>
      ),
      okText: '开始归档',
      onOk: async () => {
        setArchiveRunning(true);
        try {
          const result = await runArchive();
          message.success(`归档完成：迁移 ${intText(result.moved)} 行（操作 ${result.detail.oper}、登录 ${result.detail.login}、同步 ${result.detail.sync}）`);
          setArchive(await fetchArchivePolicy());
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '归档失败');
        } finally {
          setArchiveRunning(false);
        }
      },
    });
  };

  const doExport = async () => {
    try {
      const params = queryParams(tab, current, false);
      const result =
        tab === 'system'
          ? await exportSystemLogs(params)
          : tab === 'login'
            ? await exportLoginLogs(params)
            : tab === 'oper'
              ? await exportOperLogs(params)
              : await exportSyncLogs(params);
      const count = saveExport(result, `card-log-${tab}-${dayjs().format('YYYYMMDDHHmmss')}.csv`);
      message.success(`已导出 ${intText(count)} 行（不含报文列，需要完整内容请查看单条详情）`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    }
  };

  /* ---------------- 列定义 ---------------- */

  const systemColumns: ColumnsType<SystemLog> = [
    { title: '时间', dataIndex: 'time', width: 160, fixed: 'left', render: (value: string) => formatTime(value) },
    { title: '操作人', dataIndex: 'userName', width: 120 },
    { title: '子系统', dataIndex: 'systemNo', width: 100 },
    { title: '计算机', dataIndex: 'computer', width: 140 },
    { title: '事件', dataIndex: 'eventDesc', ellipsis: true },
    {
      title: '来源',
      dataIndex: 'source',
      width: 90,
      render: (value: string) => (
        <Tooltip title={value === 'CS' ? 'CS 旧系统写入 ST_SysLog，只读' : 'BS 写入 BS_OperLog'}>
          <Tag color={value === 'CS' ? 'default' : 'blue'}>{value}</Tag>
        </Tooltip>
      ),
    },
  ];

  const loginColumns: ColumnsType<LoginLog> = [
    { title: '时间', dataIndex: 'time', width: 160, fixed: 'left', render: (value: string) => formatTime(value) },
    { title: '账号', dataIndex: 'userNo', width: 130 },
    { title: '姓名', dataIndex: 'userName', width: 110 },
    { title: '方式', dataIndex: 'loginType', width: 100 },
    { title: '结果', dataIndex: 'result', width: 90, render: (value: number) => resultTag(value) },
    { title: '失败原因', dataIndex: 'failReason', ellipsis: true },
    { title: 'IP', dataIndex: 'ip', width: 140 },
    { title: '登出时间', dataIndex: 'logoutTime', width: 160, render: (value?: string | null) => formatTime(value) },
  ];

  const operColumns: ColumnsType<OperLog> = [
    { title: '时间', dataIndex: 'time', width: 160, fixed: 'left', render: (value: string) => formatTime(value) },
    { title: '操作人', dataIndex: 'userName', width: 120 },
    { title: '模块', dataIndex: 'module', width: 130 },
    { title: '动作', dataIndex: 'action', width: 130 },
    {
      title: '对象',
      dataIndex: 'targetKey',
      width: 180,
      render: (_value, row) => (row.target || row.targetKey ? `${row.target ?? ''} ${row.targetKey ?? ''}`.trim() : '-'),
    },
    { title: '结果', dataIndex: 'result', width: 90, render: (value: number) => resultTag(value) },
    { title: '说明', dataIndex: 'message', ellipsis: true },
    {
      title: '风险',
      dataIndex: 'highRisk',
      width: 90,
      render: (value?: boolean) => (value ? <Tag color="volcano">高风险</Tag> : <Tag>常规</Tag>),
    },
    { title: 'Trace', dataIndex: 'traceId', width: 150, ellipsis: true },
  ];

  const syncColumns: ColumnsType<SyncLog> = [
    { title: '时间', dataIndex: 'time', width: 160, fixed: 'left', render: (value: string) => formatTime(value) },
    { title: '来源', dataIndex: 'sourceLabel', width: 130, render: (_v, row) => row.sourceLabel || row.source },
    { title: '任务', dataIndex: 'taskCode', width: 160 },
    { title: '类型', dataIndex: 'syncType', width: 110 },
    { title: '方向', dataIndex: 'direction', width: 90 },
    { title: '对象', dataIndex: 'target', width: 140, ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 100, render: (value?: string | null) => syncStatusTag(value) },
    { title: '耗时(ms)', dataIndex: 'elapsed', width: 100, align: 'right' },
    { title: '说明', dataIndex: 'message', ellipsis: true },
  ];

  const columns = (
    tab === 'system' ? systemColumns : tab === 'login' ? loginColumns : tab === 'oper' ? operColumns : syncColumns
  ) as ColumnsType<SystemLog | LoginLog | OperLog | SyncLog>;

  const filterBar = (
    <div className="maint-toolbar">
      <Space wrap size={12}>
        <RangePicker
          showTime={{ format: 'HH:mm' }}
          value={current.range}
          allowClear={false}
          onChange={(value) => {
            if (!value || !value[0] || !value[1]) return;
            patch({ range: [value[0], value[1]] });
            setPage(1);
          }}
        />
        <Input
          allowClear
          style={{ width: 160 }}
          placeholder={tab === 'system' ? '操作人' : '账号/操作人'}
          value={current.user}
          onChange={(event) => patch({ user: event.target.value })}
          onPressEnter={() => { setPage(1); void load(); }}
        />
        {tab === 'system' ? (
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="子系统"
            value={current.systemNo}
            onChange={(value) => patch({ systemNo: value })}
            options={[
              { value: 'ST', label: 'ST 卡务' },
              { value: 'XF', label: 'XF 消费' },
              { value: 'MJ', label: 'MJ 门禁' },
              { value: 'KQ', label: 'KQ 考勤' },
              { value: 'BS', label: 'BS 后台' },
            ]}
          />
        ) : null}
        {tab === 'login' ? (
          <>
            <Select
              allowClear
              style={{ width: 130 }}
              placeholder="登录方式"
              value={current.loginType}
              onChange={(value) => patch({ loginType: value })}
              options={[
                { value: 'password', label: '密码' },
                { value: 'card', label: '刷卡' },
                { value: 'face', label: '人脸' },
              ]}
            />
            <Select
              allowClear
              style={{ width: 110 }}
              placeholder="结果"
              value={current.result}
              onChange={(value) => patch({ result: value })}
              options={[
                { value: 0, label: '成功' },
                { value: 1, label: '失败' },
              ]}
            />
          </>
        ) : null}
        {tab === 'oper' ? (
          <>
            <Select
              allowClear
              style={{ width: 160 }}
              placeholder="模块（卡务范围）"
              value={current.module}
              onChange={(value) => patch({ module: value })}
              options={[
                { value: 'card-account', label: 'card-account 账户与卡' },
                { value: 'card-person', label: 'card-person 人员' },
                { value: 'card-fund', label: 'card-fund 资金业务' },
                { value: 'card.deposit', label: 'card.deposit 充值' },
                { value: 'blacklist', label: 'blacklist 黑名单' },
                { value: 'card.log', label: 'card.log 日志' },
                { value: 'maintain', label: 'maintain 维护作业' },
              ]}
            />
            <Select
              allowClear
              style={{ width: 120 }}
              placeholder="结果"
              value={current.result}
              onChange={(value) => patch({ result: value })}
              options={[
                { value: 0, label: '成功' },
                { value: 1, label: '失败' },
              ]}
            />
            <Checkbox
              checked={current.highRiskOnly}
              onChange={(event) => patch({ highRiskOnly: event.target.checked })}
            >
              只看高风险动作
            </Checkbox>
          </>
        ) : null}
        {tab === 'sync' ? (
          <>
            <Select
              allowClear
              style={{ width: 140 }}
              placeholder="同步类型"
              value={current.syncType}
              onChange={(value) => patch({ syncType: value })}
              options={[
                { value: 'person', label: 'person 人员' },
                { value: 'card', label: 'card 卡' },
                { value: 'order', label: 'order 订单' },
                { value: 'fund', label: 'fund 资金' },
              ]}
            />
            <Select
              allowClear
              style={{ width: 110 }}
              placeholder="方向"
              value={current.direction}
              onChange={(value) => patch({ direction: value })}
              options={[
                { value: 'in', label: 'in 接收' },
                { value: 'out', label: 'out 发送' },
              ]}
            />
          </>
        ) : null}
        <Input
          allowClear
          style={{ width: 200 }}
          placeholder="关键字（用户/对象/内容）"
          value={current.keyword}
          onChange={(event) => patch({ keyword: event.target.value })}
          onPressEnter={() => { setPage(1); void load(); }}
        />
        <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => { setPage(1); void load(); }}>
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => { setFilters((prev) => ({ ...prev, [tab]: initialFilter() })); setPage(1); }}>
          重置
        </Button>
      </Space>
      <Space>
        <Button icon={<DownloadOutlined />} disabled={!canExport} onClick={doExport}>
          导出当前条件
        </Button>
        <Button icon={<InboxOutlined />} disabled={!canExport} onClick={openArchive}>
          日志归档
        </Button>
      </Space>
    </div>
  );

  return (
    <div className="maint-page">
      <MaintPageHeader
        title="系统日志管理"
        description={'四类日志统一查询：系统日志（CS ST_SysLog + BS）、登录日志、操作日志、同步日志。\n只读页面，不提供修改与删除；超出在线保留期的记录已迁入归档表，需由管理员导出。'}
      />
      <DomainTip text="当前为卡务范围：操作日志默认按卡务相关模块（账户与卡、人员、资金、黑名单、维护）收敛；系统日志与登录日志为全系统记录，仅用于排障。" />

      {tab === 'login' && statistics ? (
        <Card size="small" className="maint-stat-card">
          <Space size={32} wrap>
            <Statistic title="今日登录成功" value={statistics.todaySuccess} />
            <Statistic title="今日登录失败" value={statistics.todayFail} valueStyle={{ color: statistics.todayFail > 0 ? '#cf1322' : undefined }} />
            <Statistic title="锁定账号" value={statistics.lockedAccounts} />
            <Statistic title="异常 IP" value={statistics.abnormalIps} />
            {statistics.abnormalIpList.length > 0 ? (
              <Typography.Text type="secondary">
                异常来源：{statistics.abnormalIpList.slice(0, 3).map((item) => `${item.ip}(${item.count})`).join('、')}
              </Typography.Text>
            ) : null}
          </Space>
        </Card>
      ) : null}

      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={(key) => { setTab(key as TabKey); setPage(1); }}
          items={[
            { key: 'system', label: '系统日志', children: null },
            { key: 'login', label: '登录日志', children: null },
            { key: 'oper', label: '操作日志', children: null },
            { key: 'sync', label: '同步日志', children: null },
          ]}
        />
        {filterBar}
        {tab === 'oper' ? (
          <Typography.Text type="secondary" className="maint-table-tip">
            行可展开查看变更前后对比；CS 旧记录无前后值，列宽受限可能截断。
          </Typography.Text>
        ) : null}
        <Table
          rowKey={(row) => `${(row as { source?: string }).source ?? ''}-${(row as { id: number }).id}`}
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1100 }}
          expandable={
            tab === 'oper'
              ? {
                  rowExpandable: (row) => Boolean((row as OperLog).hasDiff),
                  expandedRowRender: (row) => <DiffPanel jobId={(row as OperLog).id} />,
                }
              : undefined
          }
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100, 200],
            showTotal: (value) => `共 ${intText(value)} 行`,
            onChange: (nextPage, nextSize) => { setPage(nextPage); setPageSize(nextSize); },
          }}
          locale={{ emptyText: <Empty description="当前条件下没有日志" /> }}
        />
      </Card>

      <Modal
        open={archiveOpen}
        onCancel={() => setArchiveOpen(false)}
        title="日志归档"
        width={760}
        footer={[
          <Button key="close" onClick={() => setArchiveOpen(false)}>
            关闭
          </Button>,
          <Button key="run" type="primary" loading={archiveRunning} disabled={!canExport} onClick={doArchive}>
            立即归档
          </Button>,
        ]}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          归档按保留期把超期记录迁入 <code>BS_*Archive</code> 表（先插后删，单批 10000 行，单批一个事务）。
          归档后的记录不再参与在线查询，需要时由管理员导出归档表。
        </Typography.Paragraph>
        <Table
          rowKey="logType"
          size="small"
          pagination={false}
          dataSource={archive?.items ?? []}
          columns={[
            { title: '类别', dataIndex: 'logName', width: 110 },
            { title: '在线表', dataIndex: 'logType', width: 100, render: (value: string) => `BS_${value === 'OPER' ? 'OperLog' : value === 'LOGIN' ? 'LoginLog' : 'SyncLog'}` },
            { title: '归档表', dataIndex: 'archiveTable', width: 170 },
            { title: '保留期', dataIndex: 'retainDays', width: 110, render: (value: number) => `${value} 天（约 ${Math.round(value / 30)} 个月）` },
            { title: '在线行数', dataIndex: 'onlineRows', width: 100, align: 'right', render: (value: number) => intText(value) },
            { title: '已归档', dataIndex: 'archiveRows', width: 100, align: 'right', render: (value: number) => intText(value) },
            { title: '上次归档', dataIndex: 'lastArchiveTime', width: 160, render: (value?: string | null) => formatTime(value) },
          ]}
        />
        {archive?.scheduleHint ? (
          <Descriptions size="small" column={1} style={{ marginTop: 12 }} items={[
            { key: 'hint', label: '调度', children: archive.scheduleHint },
            { key: 'batch', label: '单批行数', children: intText(archive.batchSize) },
          ]} />
        ) : null}
      </Modal>
    </div>
  );
}
