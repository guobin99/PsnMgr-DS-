import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Drawer,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { BlacklistItem, BlacklistLogRow, ExportResult } from '@/types/systemConfig';
import {
  addBlacklist,
  downloadText,
  exportBlacklist,
  fetchBlacklist,
  fetchBlacklistHistory,
  fetchBlacklistLogs,
  importBlacklist,
  releaseBlacklist,
} from '@/services/systemConfig';
import { formatDateTime } from './shared';

const ACTION_META: Record<string, { text: string; color: string }> = {
  CREATE: { text: '加入黑名单', color: 'red' },
  IMPORT: { text: '批量导入', color: 'blue' },
  RELEASE: { text: '释放', color: 'green' },
};

const SOURCE_OPTIONS = [
  { value: 'manual', label: 'BS 手工加入' },
  { value: 'cs', label: 'CS 系统标记' },
  { value: 'system', label: '系统自动（销户）' },
];

/* ---------------- 黑名单列表 ---------------- */

function ListTab({ onOpenLogs }: { onOpenLogs: () => void }) {
  const { message, modal } = App.useApp();
  const { hasAny } = usePermission();
  const canCreate = hasAny(['card:blacklist:create']);
  const canDelete = hasAny(['card:blacklist:delete']);
  const canExport = hasAny(['card:blacklist:export']);

  const [cardNo, setCardNo] = useState('');
  const [personName, setPersonName] = useState('');
  const [source, setSource] = useState<string | undefined>();
  const [releaseable, setReleaseable] = useState<boolean | undefined>();

  const [rows, setRows] = useState<BlacklistItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ cardNo: '', reason: '' });
  const [addRunning, setAddRunning] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importRunning, setImportRunning] = useState(false);
  const [importResult, setImportResult] = useState<{
    batchNo: string;
    added: number;
    duplicate: number;
    failed: number;
    errors: Array<{ line: number; cardNo: string; message: string }>;
  } | null>(null);

  const [history, setHistory] = useState<{ item: BlacklistItem; items: BlacklistLogRow[] } | null>(null);

  const params = useMemo(
    () => ({
      cardNo: cardNo.trim() || undefined,
      personName: personName.trim() || undefined,
      source,
      releaseable,
    }),
    [cardNo, personName, source, releaseable],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBlacklist({ ...params, page, pageSize });
      setRows(result.items);
      setTotal(result.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载黑名单失败');
    } finally {
      setLoading(false);
    }
  }, [params, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const openHistory = async (item: BlacklistItem) => {
    try {
      const result = await fetchBlacklistHistory(item.id);
      setHistory({ item, items: result.items });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载操作记录失败');
    }
  };

  const submitAdd = async () => {
    const value = addForm.cardNo.trim();
    if (!value) {
      message.warning('请填写卡号');
      return;
    }
    if (!addForm.reason.trim()) {
      message.warning('请填写加入黑名单的原因');
      return;
    }
    setAddRunning(true);
    try {
      const result = await addBlacklist({ Card_No: value, Reason: addForm.reason.trim() });
      message.success(result.syncTaskCreated ? '已加入黑名单，并生成下发任务' : '已加入黑名单');
      setAddOpen(false);
      setAddForm({ cardNo: '', reason: '' });
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加入黑名单失败');
    } finally {
      setAddRunning(false);
    }
  };

  const submitRelease = (item: BlacklistItem) => {
    let reason = '';
    modal.confirm({
      title: `释放卡号 ${item.cardNo ?? ''}`,
      width: 480,
      content: (
        <div>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
            释放会物理删除黑名单记录并按规则恢复卡状态，操作留痕不可删除。
          </Typography.Paragraph>
          <Input.TextArea rows={3} maxLength={200} placeholder="请填写释放原因（必填）" onChange={(event) => {
            reason = event.target.value;
          }} />
        </div>
      ),
      okText: '确认释放',
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!reason.trim()) {
          message.warning('释放原因必填');
          throw new Error('缺少原因');
        }
        await releaseBlacklist(item.id, reason.trim());
        message.success('已释放');
        await load();
      },
    });
  };

  const parseImport = () => {
    const lines = importText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return lines.map((line) => {
      const [cardNoText, ...rest] = line.split(/[,，\t]/);
      return { cardNo: cardNoText.trim(), reason: rest.join(' ').trim() || undefined };
    });
  };

  const submitImport = async () => {
    const items = parseImport();
    if (items.length === 0) {
      message.warning('请粘贴要导入的卡号');
      return;
    }
    if (items.length > 1000) {
      message.warning('单次导入不能超过 1000 条');
      return;
    }
    setImportRunning(true);
    try {
      const result = await importBlacklist(items);
      setImportResult(result);
      message.success(`新增 ${result.added} 条，重复 ${result.duplicate} 条，失败 ${result.failed} 条`);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入失败');
    } finally {
      setImportRunning(false);
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const result: ExportResult = await exportBlacklist({
        cardNo: cardNo.trim() || undefined,
        personName: personName.trim() || undefined,
      });
      downloadText(result.fileName, result.content);
      message.success(`已导出 ${result.rowCount ?? 0} 行`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const columns: ColumnsType<BlacklistItem> = [
    { title: '卡号', dataIndex: 'cardNo', width: 140, render: (value: string | null) => value || '-' },
    { title: '人员编号', dataIndex: 'personNo', width: 120, render: (value: string | null) => value || '-' },
    { title: '姓名', dataIndex: 'personName', width: 110, render: (value: string | null) => value || '-' },
    { title: '部门', dataIndex: 'deptName', width: 160, ellipsis: true, render: (value: string | null) => value || '-' },
    { title: '卡状态', dataIndex: 'cardState', width: 100, render: (value: string | null) => value || '-' },
    { title: '加入时间', dataIndex: 'delDate', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '来源',
      dataIndex: 'source',
      width: 130,
      render: (value: string) => {
        const label = SOURCE_OPTIONS.find((item) => item.value === value)?.label ?? value;
        return <Tag>{label}</Tag>;
      },
    },
    { title: '原因', dataIndex: 'remark', ellipsis: true, render: (value: string | null) => value || '-' },
    { title: '保留天数', dataIndex: 'retainDays', width: 100, align: 'right' },
    {
      title: '可释放时间',
      dataIndex: 'releaseableTime',
      width: 150,
      render: (value: string | null, row) =>
        row.releaseable ? <Tag color="green">已可释放</Tag> : formatDateTime(value),
    },
    { title: '操作人', dataIndex: 'addUser', width: 110, render: (value: string | null) => value || '-' },
    {
      title: '操作',
      width: 150,
      fixed: 'right',
      render: (_value, row) => (
        <Space size={4}>
          <Button type="link" size="small" onClick={() => openHistory(row)}>
            记录
          </Button>
          <Button
            type="link"
            size="small"
            danger
            disabled={!canDelete || !row.releaseable}
            onClick={() => submitRelease(row)}
          >
            释放
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <Input
          allowClear
          style={{ width: 150 }}
          placeholder="卡号"
          value={cardNo}
          onChange={(event) => {
            setPage(1);
            setCardNo(event.target.value);
          }}
        />
        <Input
          allowClear
          style={{ width: 140 }}
          placeholder="姓名"
          value={personName}
          onChange={(event) => {
            setPage(1);
            setPersonName(event.target.value);
          }}
        />
        <Select
          allowClear
          style={{ width: 160 }}
          placeholder="全部来源"
          value={source}
          options={SOURCE_OPTIONS}
          onChange={(value) => {
            setPage(1);
            setSource(value);
          }}
        />
        <Select
          allowClear
          style={{ width: 140 }}
          placeholder="释放状态"
          value={releaseable}
          options={[
            { value: true, label: '已可释放' },
            { value: false, label: '保留期内' },
          ]}
          onChange={(value) => {
            setPage(1);
            setReleaseable(value);
          }}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={load}>
          查询
        </Button>
        <Button icon={<PlusOutlined />} disabled={!canCreate} onClick={() => setAddOpen(true)}>
          加入黑名单
        </Button>
        <Button icon={<UploadOutlined />} disabled={!canCreate} onClick={() => setImportOpen(true)}>
          批量导入
        </Button>
        <Button icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={doExport}>
          导出
        </Button>
        <Button icon={<ReloadOutlined />} onClick={onOpenLogs}>
          查看留痕
        </Button>
      </Space>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="黑名单只做记录与下发，不直接改卡状态"
        description="加入时校验卡号不应仍被在用人员持有；释放需在保留期结束后才能操作，所有动作写入 BS_BlacklistLog。"
      />

      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1700 }}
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
        locale={{ emptyText: <Empty description="暂无黑名单记录" /> }}
      />

      <Modal
        title="加入黑名单"
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={submitAdd}
        confirmLoading={addRunning}
        okText="确认加入"
        destroyOnClose
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input
            placeholder="卡号（最长 12 位）"
            maxLength={12}
            value={addForm.cardNo}
            onChange={(event) => setAddForm((prev) => ({ ...prev, cardNo: event.target.value }))}
          />
          <Input.TextArea
            rows={3}
            maxLength={200}
            placeholder="加入原因（必填），例如：卡片遗失后被人冒用"
            value={addForm.reason}
            onChange={(event) => setAddForm((prev) => ({ ...prev, reason: event.target.value }))}
          />
          <Typography.Text type="secondary">
            卡号仍被在用人员持有时会被拒绝（40933），请先办理销户或换卡。
          </Typography.Text>
        </Space>
      </Modal>

      <Modal
        title="批量导入黑名单"
        width={720}
        open={importOpen}
        onCancel={() => {
          setImportOpen(false);
          setImportResult(null);
        }}
        onOk={submitImport}
        confirmLoading={importRunning}
        okText="开始导入"
        destroyOnClose
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            每行一条，格式「卡号,原因」，原因可省略；单次最多 1000 条，逐条留痕并生成批次号。
          </Typography.Text>
          <Input.TextArea
            rows={8}
            placeholder={'10000001,卡片遗失\n10000002'}
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
          />
          {importResult ? (
            <>
              <Space wrap size={12}>
                <Tag color="blue">批次 {importResult.batchNo}</Tag>
                <Tag color="green">新增 {importResult.added}</Tag>
                <Tag color="orange">重复 {importResult.duplicate}</Tag>
                <Tag color="red">失败 {importResult.failed}</Tag>
              </Space>
              {importResult.errors.length > 0 ? (
                <Table
                  rowKey={(row) => `${row.line}-${row.cardNo}`}
                  size="small"
                  dataSource={importResult.errors}
                  pagination={false}
                  columns={[
                    { title: '行号', dataIndex: 'line', width: 80 },
                    { title: '卡号', dataIndex: 'cardNo', width: 140 },
                    { title: '原因', dataIndex: 'message' },
                  ]}
                />
              ) : null}
            </>
          ) : null}
        </Space>
      </Modal>

      <Drawer title={`操作记录：${history?.item.cardNo ?? ''}`} width={720} open={Boolean(history)} onClose={() => setHistory(null)}>
        {history ? (
          <Table
            rowKey="id"
            size="small"
            dataSource={history.items}
            pagination={false}
            columns={[
              { title: '时间', dataIndex: 'opTime', width: 150, render: (value: string | null) => formatDateTime(value) },
              {
                title: '动作',
                dataIndex: 'action',
                width: 110,
                render: (value: string, row) => (
                  <Tag color={ACTION_META[value]?.color}>{row.actionText ?? ACTION_META[value]?.text ?? value}</Tag>
                ),
              },
              { title: '原因', dataIndex: 'reason', ellipsis: true, render: (value: string | null) => value || '-' },
              { title: '批次', dataIndex: 'batchNo', width: 150, render: (value: string | null) => value || '-' },
              { title: '操作员', dataIndex: 'opUser', width: 110, render: (value: string | null) => value || '-' },
            ]}
            locale={{ emptyText: <Empty description="暂无操作记录" /> }}
          />
        ) : null}
      </Drawer>
    </>
  );
}

/* ---------------- 操作留痕 ---------------- */

function LogsTab() {
  const { message } = App.useApp();
  const [cardNo, setCardNo] = useState('');
  const [action, setAction] = useState<string | undefined>();
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs] | null>(null);
  const [rows, setRows] = useState<BlacklistLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBlacklistLogs({
        cardNo: cardNo.trim() || undefined,
        action,
        begin: range?.[0]?.format('YYYY-MM-DD'),
        end: range?.[1]?.format('YYYY-MM-DD'),
        page,
        pageSize,
      });
      setRows(result.items);
      setTotal(result.total);
    } catch (error) {
      setRows([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载黑名单留痕失败');
    } finally {
      setLoading(false);
    }
  }, [cardNo, action, range, page, pageSize, message]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <Space wrap size={10} style={{ marginBottom: 12 }}>
        <Input
          allowClear
          style={{ width: 160 }}
          placeholder="卡号"
          value={cardNo}
          onChange={(event) => {
            setPage(1);
            setCardNo(event.target.value);
          }}
        />
        <Select
          allowClear
          style={{ width: 150 }}
          placeholder="全部动作"
          value={action}
          options={Object.entries(ACTION_META).map(([value, meta]) => ({ value, label: meta.text }))}
          onChange={(value) => {
            setPage(1);
            setAction(value);
          }}
        />
        <DatePicker.RangePicker
          value={range as never}
          onChange={(values) => {
            setPage(1);
            setRange(values as [dayjs.Dayjs, dayjs.Dayjs] | null);
          }}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={load}>
          查询
        </Button>
      </Space>

      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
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
        columns={[
          { title: '时间', dataIndex: 'opTime', width: 150, render: (value: string | null) => formatDateTime(value) },
          { title: '卡号', dataIndex: 'cardNo', width: 140, render: (value: string | null) => value || '-' },
          {
            title: '动作',
            dataIndex: 'action',
            width: 120,
            render: (value: string, row) => (
              <Tag color={ACTION_META[value]?.color}>{row.actionText ?? ACTION_META[value]?.text ?? value}</Tag>
            ),
          },
          { title: '原因', dataIndex: 'reason', ellipsis: true, render: (value: string | null) => value || '-' },
          { title: '批次', dataIndex: 'batchNo', width: 160, render: (value: string | null) => value || '-' },
          { title: '操作员', dataIndex: 'opUser', width: 120, render: (value: string | null) => value || '-' },
        ]}
        locale={{ emptyText: <Empty description="暂无操作留痕" /> }}
      />
    </>
  );
}

/** 卡务中心 - 黑名单管理：列表、新增、批量导入、释放与操作留痕 */
export default function CardBlacklistPage() {
  const [tab, setTab] = useState('list');

  return (
    <div className="system-workspace system-page-single">
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'list', label: '黑名单列表', children: <ListTab onOpenLogs={() => setTab('logs')} /> },
            { key: 'logs', label: '操作留痕', children: <LogsTab /> },
          ]}
        />
      </Card>
    </div>
  );
}
