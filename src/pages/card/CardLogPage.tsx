import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { ExportResult, LoginLog, OperLog, SyncLog, SystemLog } from '@/types/systemConfig';
import {
  downloadText,
  exportLoginLogs,
  exportOperLogs,
  exportSyncLogs,
  exportSystemLogs,
  fetchLoginLogDetail,
  fetchLoginLogs,
  fetchOperLogDetail,
  fetchOperLogs,
  fetchSyncLogDetail,
  fetchSyncLogs,
  fetchSystemLogDetail,
  fetchSystemLogs,
} from '@/services/systemConfig';
import { formatDateTime } from './shared';

const sourceTag: Record<string, { text: string; color: string }> = {
  CS: { text: 'CS 子系统', color: 'blue' },
  BS: { text: 'BS 后台', color: 'purple' },
};

const SYNC_STATUS_META: Record<string, { text: string; color: string }> = {
  success: { text: '成功', color: 'green' },
  fail: { text: '失败', color: 'red' },
  running: { text: '执行中', color: 'processing' },
  pending: { text: '待执行', color: 'default' },
};

/** 统一的日志导出提示：后端返回文本内容，由前端落地成文件 */
function useLogExport() {
  const { message } = App.useApp();
  const [exporting, setExporting] = useState(false);

  const run = useCallback(
    async (task: () => Promise<ExportResult>) => {
      setExporting(true);
      try {
        const result = await task();
        downloadText(result.fileName, result.content);
        message.success(
          `已导出 ${result.rowCount ?? 0} 行${result.truncated ? '（已达上限，请缩小时间范围）' : ''}`,
        );
      } catch (error) {
        message.error(error instanceof Error ? error.message : '导出失败');
      } finally {
        setExporting(false);
      }
    },
    [message],
  );

  return { exporting, run };
}

/* ---------------- 一、系统日志 ---------------- */

function SystemLogTab() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['system:log:system:export', 'card:log:view']);

  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(7, 'day'), dayjs()]);
  const [user, setUser] = useState('');
  const [computer, setComputer] = useState('');
  const [source, setSource] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');
  const [rows, setRows] = useState<SystemLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<{ row: SystemLog; origin: string; note: string } | null>(null);
  const { exporting, run } = useLogExport();

  const buildParams = useCallback(
    () => ({
      begin: range[0].format('YYYY-MM-DD'),
      end: range[1].format('YYYY-MM-DD'),
      user: user.trim() || undefined,
      computer: computer.trim() || undefined,
      source,
      keyword: keyword.trim() || undefined,
    }),
    [range, user, computer, source, keyword],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchSystemLogs({ ...buildParams(), page, pageSize });
      setRows(result.items);
      setTotal(result.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载系统日志失败');
    } finally {
      setLoading(false);
    }
  }, [buildParams, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: ColumnsType<SystemLog> = [
    { title: '时间', dataIndex: 'time', width: 150, render: (value: string) => formatDateTime(value) },
    {
      title: '来源',
      dataIndex: 'source',
      width: 110,
      render: (value: string) => <Tag color={sourceTag[value]?.color}>{sourceTag[value]?.text ?? value}</Tag>,
    },
    { title: '用户', dataIndex: 'userName', width: 120, render: (value: string | null) => value || '-' },
    { title: '机器名', dataIndex: 'computer', width: 150, ellipsis: true, render: (value: string | null) => value || '-' },
    { title: '模块', dataIndex: 'module', width: 110, render: (value: string | null) => value || '-' },
    { title: '事件描述', dataIndex: 'eventDesc', ellipsis: true },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button
          type="link"
          size="small"
          onClick={async () => {
            try {
              setDetail(await fetchSystemLogDetail(row.id, row.source));
            } catch (error) {
              message.error(error instanceof Error ? error.message : '加载详情失败');
            }
          }}
        >
          详情
        </Button>
      ),
    },
  ];

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          onChange={(values) => {
            if (!values?.[0] || !values[1]) return;
            setPage(1);
            setRange([values[0], values[1]]);
          }}
        />
        <Input allowClear style={{ width: 130 }} placeholder="用户" value={user} onChange={(event) => setUser(event.target.value)} />
        <Input
          allowClear
          style={{ width: 140 }}
          placeholder="机器名"
          value={computer}
          onChange={(event) => setComputer(event.target.value)}
        />
        <Select
          allowClear
          style={{ width: 130 }}
          placeholder="来源"
          value={source}
          onChange={setSource}
          options={[
            { value: 'CS', label: 'CS 子系统' },
            { value: 'BS', label: 'BS 后台' },
          ]}
        />
        <Input
          allowClear
          style={{ width: 180 }}
          placeholder="事件描述关键词"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            void load();
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => {
          setRange([dayjs().subtract(7, 'day'), dayjs()]);
          setUser('');
          setComputer('');
          setSource(undefined);
          setKeyword('');
          setPage(1);
        }}>
          重置
        </Button>
        <Button
          icon={<DownloadOutlined />}
          loading={exporting}
          disabled={!canExport}
          onClick={() => run(() => exportSystemLogs(buildParams()))}
        >
          导出
        </Button>
      </Space>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="系统日志只读，BS 不提供删除能力；单次查询跨度上限 31 天"
      />
      <Table
        rowKey={(row) => `${row.source}-${row.id}`}
        size="small"
        loading={loading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1100 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
        locale={{ emptyText: <Empty description="所选条件下没有系统日志" /> }}
      />

      <Drawer title="系统日志详情" width={560} open={Boolean(detail)} onClose={() => setDetail(null)}>
        {detail ? (
          <>
            <Alert type="info" showIcon style={{ marginBottom: 12 }} message={detail.note} />
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                {
                  key: 'source',
                  label: '来源',
                  children: (
                    <Tag color={sourceTag[detail.origin]?.color}>{sourceTag[detail.origin]?.text ?? detail.origin}</Tag>
                  ),
                },
                { key: 'id', label: '记录号', children: detail.row.id },
                { key: 'time', label: '时间', children: formatDateTime(detail.row.time) },
                { key: 'user', label: '用户', children: detail.row.userName || '-' },
                { key: 'computer', label: '机器名', children: detail.row.computer || '-' },
                { key: 'systemNo', label: '子系统', children: detail.row.systemNo || '-' },
                { key: 'module', label: '模块', children: detail.row.module || '-' },
                { key: 'event', label: '事件描述', children: detail.row.eventDesc || '-' },
                { key: 'trace', label: '链路追踪', children: detail.row.traceId || '-' },
              ]}
            />
          </>
        ) : null}
      </Drawer>
    </>
  );
}

/* ---------------- 二、登录日志 ---------------- */

function LoginLogTab() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['system:log:login:export', 'card:log:view']);

  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(7, 'day'), dayjs()]);
  const [userNo, setUserNo] = useState('');
  const [result, setResult] = useState<number | undefined>();
  const [rows, setRows] = useState<LoginLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const { exporting, run } = useLogExport();

  const buildParams = useCallback(
    () => ({
      begin: range[0].format('YYYY-MM-DD'),
      end: range[1].format('YYYY-MM-DD'),
      userNo: userNo.trim() || undefined,
      result,
    }),
    [range, userNo, result],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchLoginLogs({ ...buildParams(), page, pageSize });
      setRows(data.items);
      setTotal(data.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载登录日志失败');
    } finally {
      setLoading(false);
    }
  }, [buildParams, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: ColumnsType<LoginLog> = [
    { title: '时间', dataIndex: 'time', width: 150, render: (value: string) => formatDateTime(value) },
    {
      title: '来源',
      dataIndex: 'source',
      width: 110,
      render: (value: string) => <Tag color={sourceTag[value]?.color}>{sourceTag[value]?.text ?? value}</Tag>,
    },
    { title: '工号', dataIndex: 'userNo', width: 110, render: (value: string | null) => value || '-' },
    { title: '姓名', dataIndex: 'userName', width: 110, render: (value: string | null) => value || '-' },
    { title: '登录方式', dataIndex: 'loginType', width: 110, render: (value: string | null) => value || '-' },
    {
      title: '结果',
      dataIndex: 'result',
      width: 90,
      render: (value: number) => (value === 1 ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>),
    },
    { title: '失败原因', dataIndex: 'failReason', ellipsis: true, render: (value: string | null) => value || '-' },
    { title: 'IP', dataIndex: 'ip', width: 130, render: (value: string | null) => value || '-' },
    {
      title: '重复次数',
      dataIndex: 'repeatCount',
      width: 100,
      align: 'right',
      render: (value: number) => (value > 1 ? <Tag color="orange">{value}</Tag> : value),
    },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button
          type="link"
          size="small"
          onClick={async () => {
            try {
              setDetail(await fetchLoginLogDetail(row.id, row.source));
            } catch (error) {
              message.error(error instanceof Error ? error.message : '加载详情失败');
            }
          }}
        >
          详情
        </Button>
      ),
    },
  ];

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          onChange={(values) => {
            if (!values?.[0] || !values[1]) return;
            setPage(1);
            setRange([values[0], values[1]]);
          }}
        />
        <Input
          allowClear
          style={{ width: 150 }}
          placeholder="工号 / 姓名"
          value={userNo}
          onChange={(event) => setUserNo(event.target.value)}
        />
        <Select
          allowClear
          style={{ width: 120 }}
          placeholder="全部结果"
          value={result}
          onChange={setResult}
          options={[
            { value: 1, label: '成功' },
            { value: 0, label: '失败' },
          ]}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            void load();
          }}
        >
          查询
        </Button>
        <Button
          icon={<DownloadOutlined />}
          loading={exporting}
          disabled={!canExport}
          onClick={() => run(() => exportLoginLogs(buildParams()))}
        >
          导出
        </Button>
      </Space>

      <Table
        rowKey={(row) => `${row.source}-${row.id}`}
        size="small"
        loading={loading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1300 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
        locale={{ emptyText: <Empty description="所选条件下没有登录日志" /> }}
      />

      <Drawer title="登录日志详情" width={560} open={Boolean(detail)} onClose={() => setDetail(null)}>
        {detail ? (
          <Descriptions
            size="small"
            column={1}
            bordered
            items={Object.entries(detail).map(([key, value]) => ({
              key,
              label: key,
              children: typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '-'),
            }))}
          />
        ) : null}
      </Drawer>
    </>
  );
}

/* ---------------- 三、操作日志 ---------------- */

function OperLogTab() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['system:log:oper:export', 'card:log:view']);

  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(7, 'day'), dayjs()]);
  const [userNo, setUserNo] = useState('');
  const [module, setModule] = useState('');
  const [keyword, setKeyword] = useState('');
  const [rows, setRows] = useState<OperLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<{ row: OperLog; note: string } | null>(null);
  const { exporting, run } = useLogExport();

  const buildParams = useCallback(
    () => ({
      begin: range[0].format('YYYY-MM-DD'),
      end: range[1].format('YYYY-MM-DD'),
      userNo: userNo.trim() || undefined,
      module: module.trim() || undefined,
      keyword: keyword.trim() || undefined,
    }),
    [range, userNo, module, keyword],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchOperLogs({ ...buildParams(), page, pageSize });
      setRows(data.items);
      setTotal(data.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载操作日志失败');
    } finally {
      setLoading(false);
    }
  }, [buildParams, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: ColumnsType<OperLog> = [
    { title: '时间', dataIndex: 'time', width: 150, render: (value: string) => formatDateTime(value) },
    {
      title: '来源',
      dataIndex: 'source',
      width: 110,
      render: (value: string) => <Tag color={sourceTag[value]?.color}>{sourceTag[value]?.text ?? value}</Tag>,
    },
    { title: '工号', dataIndex: 'userNo', width: 110, render: (value: string | null) => value || '-' },
    { title: '模块', dataIndex: 'module', width: 110, render: (value: string | null) => value || '-' },
    { title: '动作', dataIndex: 'action', width: 120, render: (value: string | null) => value || '-' },
    {
      title: '对象',
      key: 'target',
      width: 180,
      render: (_value, row) => (row.target ? `${row.target}${row.targetKey ? `（${row.targetKey}）` : ''}` : '-'),
    },
    {
      title: '结果',
      dataIndex: 'result',
      width: 90,
      render: (value: number) => (value === 1 ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>),
    },
    {
      title: '风险',
      dataIndex: 'highRisk',
      width: 90,
      render: (value: boolean) => (value ? <Tag color="red">高风险</Tag> : <Tag>常规</Tag>),
    },
    { title: '说明', dataIndex: 'message', ellipsis: true, render: (value: string | null) => value || '-' },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button
          type="link"
          size="small"
          onClick={async () => {
            try {
              setDetail(await fetchOperLogDetail(row.id, row.source));
            } catch (error) {
              message.error(error instanceof Error ? error.message : '加载详情失败');
            }
          }}
        >
          详情
        </Button>
      ),
    },
  ];

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          onChange={(values) => {
            if (!values?.[0] || !values[1]) return;
            setPage(1);
            setRange([values[0], values[1]]);
          }}
        />
        <Input allowClear style={{ width: 140 }} placeholder="工号" value={userNo} onChange={(event) => setUserNo(event.target.value)} />
        <Input allowClear style={{ width: 140 }} placeholder="模块" value={module} onChange={(event) => setModule(event.target.value)} />
        <Input
          allowClear
          style={{ width: 200 }}
          placeholder="对象 / 说明关键词"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            void load();
          }}
        >
          查询
        </Button>
        <Button
          icon={<DownloadOutlined />}
          loading={exporting}
          disabled={!canExport}
          onClick={() => run(() => exportOperLogs(buildParams()))}
        >
          导出
        </Button>
      </Space>

      <Table
        rowKey={(row) => `${row.source}-${row.id}`}
        size="small"
        loading={loading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1400 }}
        rowClassName={(row) => (row.highRisk ? 'report-row-risk' : '')}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
        locale={{ emptyText: <Empty description="所选条件下没有操作日志" /> }}
      />

      <Drawer title="操作日志详情" width={620} open={Boolean(detail)} onClose={() => setDetail(null)}>
        {detail ? (
          <>
            {detail.note ? <Alert type="info" showIcon style={{ marginBottom: 12 }} message={detail.note} /> : null}
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                { key: 'time', label: '时间', children: formatDateTime(detail.row.time) },
                { key: 'user', label: '操作员', children: `${detail.row.userNo ?? '-'} / ${detail.row.userName ?? '-'}` },
                { key: 'module', label: '模块', children: detail.row.module || '-' },
                { key: 'action', label: '动作', children: detail.row.action || '-' },
                { key: 'target', label: '对象', children: detail.row.target || '-' },
                { key: 'targetKey', label: '对象主键', children: detail.row.targetKey || '-' },
                {
                  key: 'result',
                  label: '结果',
                  children: detail.row.result === 1 ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>,
                },
                { key: 'message', label: '说明', children: detail.row.message || '-' },
                { key: 'ip', label: 'IP', children: detail.row.ip || '-' },
                { key: 'trace', label: '链路追踪', children: detail.row.traceId || '-' },
              ]}
            />
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
              变更前后的差异快照请在「系统配置 - 操作日志」中查看（需要 system:log:oper 权限）。
            </Typography.Text>
          </>
        ) : null}
      </Drawer>
    </>
  );
}

/* ---------------- 四、同步日志 ---------------- */

function SyncLogTab() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['system:log:sync:export', 'card:log:view']);

  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(7, 'day'), dayjs()]);
  const [taskCode, setTaskCode] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [rows, setRows] = useState<SyncLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<{ row: SyncLog; note: string } | null>(null);
  const { exporting, run } = useLogExport();

  const buildParams = useCallback(
    () => ({
      begin: range[0].format('YYYY-MM-DD'),
      end: range[1].format('YYYY-MM-DD'),
      taskCode: taskCode.trim() || undefined,
      status,
    }),
    [range, taskCode, status],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchSyncLogs({ ...buildParams(), page, pageSize });
      setRows(data.items);
      setTotal(data.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载同步日志失败');
    } finally {
      setLoading(false);
    }
  }, [buildParams, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: ColumnsType<SyncLog> = [
    { title: '时间', dataIndex: 'time', width: 150, render: (value: string) => formatDateTime(value) },
    { title: '来源', dataIndex: 'sourceLabel', width: 160, render: (value: string | null) => value || '-' },
    { title: '任务', dataIndex: 'taskCode', width: 160, render: (value: string | null) => value || '-' },
    { title: '类型', dataIndex: 'syncType', width: 110, render: (value: string | null) => value || '-' },
    { title: '方向', dataIndex: 'direction', width: 90, render: (value: string | null) => value || '-' },
    {
      title: '目标',
      key: 'target',
      width: 200,
      ellipsis: true,
      render: (_value, row) => (row.target ? `${row.target}${row.targetKey ? `（${row.targetKey}）` : ''}` : '-'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: string) => (
        <Tag color={SYNC_STATUS_META[value]?.color}>{SYNC_STATUS_META[value]?.text ?? value ?? '-'}</Tag>
      ),
    },
    { title: '耗时(ms)', dataIndex: 'elapsed', width: 110, align: 'right', render: (value: number | null) => value ?? '-' },
    { title: '说明', dataIndex: 'message', ellipsis: true, render: (value: string | null) => value || '-' },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button
          type="link"
          size="small"
          onClick={async () => {
            try {
              setDetail(await fetchSyncLogDetail(row.source, row.id));
            } catch (error) {
              message.error(error instanceof Error ? error.message : '加载详情失败');
            }
          }}
        >
          详情
        </Button>
      ),
    },
  ];

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          onChange={(values) => {
            if (!values?.[0] || !values[1]) return;
            setPage(1);
            setRange([values[0], values[1]]);
          }}
        />
        <Input
          allowClear
          style={{ width: 180 }}
          placeholder="任务编码"
          value={taskCode}
          onChange={(event) => setTaskCode(event.target.value)}
        />
        <Select
          allowClear
          style={{ width: 120 }}
          placeholder="全部状态"
          value={status}
          onChange={setStatus}
          options={Object.entries(SYNC_STATUS_META).map(([value, meta]) => ({ value, label: meta.text }))}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            void load();
          }}
        >
          查询
        </Button>
        <Button
          icon={<DownloadOutlined />}
          loading={exporting}
          disabled={!canExport}
          onClick={() => run(() => exportSyncLogs(buildParams()))}
        >
          导出
        </Button>
      </Space>

      <Table
        rowKey={(row) => `${row.source}-${row.id}`}
        size="small"
        loading={loading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1500 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
        locale={{ emptyText: <Empty description="所选条件下没有同步日志" /> }}
      />

      <Drawer title="同步日志详情" width={720} open={Boolean(detail)} onClose={() => setDetail(null)}>
        {detail ? (
          <>
            {detail.note ? <Alert type="info" showIcon style={{ marginBottom: 12 }} message={detail.note} /> : null}
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                { key: 'time', label: '时间', children: formatDateTime(detail.row.time) },
                { key: 'source', label: '来源', children: detail.row.sourceLabel || detail.row.source },
                { key: 'task', label: '任务', children: detail.row.taskCode || '-' },
                { key: 'status', label: '状态', children: detail.row.status },
                { key: 'retry', label: '重试次数', children: detail.row.retryCount },
                { key: 'message', label: '说明', children: detail.row.message || '-' },
                {
                  key: 'request',
                  label: '请求体',
                  children: <pre className="report-pre">{detail.row.requestBody || '-'}</pre>,
                },
                {
                  key: 'response',
                  label: '响应体',
                  children: <pre className="report-pre">{detail.row.responseBody || '-'}</pre>,
                },
              ]}
            />
          </>
        ) : null}
      </Drawer>
    </>
  );
}

/** 卡务中心 - 系统日志管理：四类日志只读视图，权限码 card:log:view */
export default function CardLogPage() {
  const [tab, setTab] = useState('system');

  return (
    <div className="system-workspace system-page-single">
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'system', label: '系统日志', children: <SystemLogTab /> },
            { key: 'login', label: '登录日志', children: <LoginLogTab /> },
            { key: 'oper', label: '操作日志', children: <OperLogTab /> },
            { key: 'sync', label: '同步日志', children: <SyncLogTab /> },
          ]}
        />
      </Card>
    </div>
  );
}
