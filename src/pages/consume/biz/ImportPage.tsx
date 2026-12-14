import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CloudUploadOutlined,
  DownloadOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeImportBatchRow,
  ConsumeImportItemRow,
  ConsumeImportParseResult,
} from '@/types/consume-biz';
import {
  cancelConsumeBatch,
  confirmConsumeBatch,
  exportConsumeBatch,
  fetchConsumeBatchItems,
  fetchConsumeBatches,
  parseConsumeBatch,
  uploadConsumeFile,
} from '@/services/consume-biz';
import { ConsumeEmpty, ConsumeHint, ConsumePageHeader, formatTime, intText, money } from '../shared';

/**
 * 900224 U 盘导入消费。
 *
 * 流程：上传（算 SHA256，拦重复文件）→ 解析（逐行预校验，结果落 BS_ImportItem）→ 确认入库
 * （事务内写 XF_Consume / XF_ConsumeFake / ST_SupplyFund / ST_TakeFund / ST_NoPersonCard）。
 * 24 小时内可取消或回滚：已入库的批次会写反向流水并恢复余额。
 */
const STATUS_META: Record<number, { text: string; color: string }> = {
  0: { text: '待解析', color: 'default' },
  1: { text: '解析中', color: 'processing' },
  2: { text: '待确认', color: 'gold' },
  3: { text: '执行中', color: 'processing' },
  4: { text: '已完成', color: 'green' },
  5: { text: '失败', color: 'red' },
  6: { text: '已取消/已回滚', color: 'default' },
};

const RESULT_META: Record<number, { text: string; color: string }> = {
  0: { text: '待入库', color: 'default' },
  1: { text: '已入库', color: 'green' },
  2: { text: '跳过', color: 'gold' },
  3: { text: '错误', color: 'red' },
};

export default function ConsumeImportPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canImport = has('consume:import:create');
  const canExport = has('consume:import:export');

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().add(-30, 'day').startOf('day'), dayjs().endOf('day')]);
  const [status, setStatus] = useState<number | undefined>(undefined);
  const [keyword, setKeyword] = useState('');

  const [batches, setBatches] = useState<ConsumeImportBatchRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [current, setCurrent] = useState<ConsumeImportBatchRow | null>(null);
  const [items, setItems] = useState<ConsumeImportItemRow[]>([]);
  const [itemTotal, setItemTotal] = useState(0);
  const [itemPage, setItemPage] = useState(1);
  const [itemPageSize, setItemPageSize] = useState(100);
  const [itemResult, setItemResult] = useState<number | undefined>(undefined);
  const [itemLoading, setItemLoading] = useState(false);
  const [parseResult, setParseResult] = useState<ConsumeImportParseResult | null>(null);

  const query = useMemo(
    () => ({
      beginTime: range[0].format('YYYY-MM-DD HH:mm:ss'),
      endTime: range[1].format('YYYY-MM-DD HH:mm:ss'),
      status,
      keyword: keyword.trim() || undefined,
    }),
    [keyword, range, status],
  );

  const load = useCallback(
    async (nextPage = page, nextSize = pageSize) => {
      setLoading(true);
      try {
        const data = await fetchConsumeBatches({ ...query, page: nextPage, pageSize: nextSize });
        setBatches(data.items ?? []);
        setTotal(data.total ?? 0);
        setPage(data.page ?? nextPage);
        setPageSize(data.pageSize ?? nextSize);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [message, page, pageSize, query],
  );

  useEffect(() => {
    void load(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const loadItems = useCallback(
    async (batchNo: string, nextPage = itemPage, nextSize = itemPageSize, result = itemResult) => {
      setItemLoading(true);
      try {
        const data = await fetchConsumeBatchItems(batchNo, { result, page: nextPage, pageSize: nextSize });
        setItems(data.items ?? []);
        setItemTotal(data.total ?? 0);
        setItemPage(data.page ?? nextPage);
        setItemPageSize(data.pageSize ?? nextSize);
        if (data.batch) setCurrent(data.batch);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setItemLoading(false);
      }
    },
    [itemPage, itemPageSize, itemResult, message],
  );

  const openDetail = (row: ConsumeImportBatchRow) => {
    setCurrent(row);
    setDetailOpen(true);
    setParseResult(null);
    setItemResult(undefined);
    setHint([]);
    void loadItems(row.batchNo, 1, itemPageSize, undefined);
  };

  const doUpload = async (file: File) => {
    setBusy('upload');
    setHint([]);
    try {
      const data = await uploadConsumeFile(file);
      message.success(data.message ?? '上传成功');
      setHint([`${data.fileName}：${intText(data.lines)} 行，批次 ${data.batchNo}，请点击“解析”做预校验`]);
      await load(1, pageSize);
      return false;
    } catch (error) {
      message.error((error as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const doParse = async (row: ConsumeImportBatchRow) => {
    setBusy(row.batchNo);
    try {
      const data = await parseConsumeBatch(row.batchNo);
      setParseResult(data);
      setHint([data.message]);
      message.success(data.message ?? '解析完成');
      await load();
      if (detailOpen) await loadItems(row.batchNo, 1, itemPageSize, undefined);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const doConfirm = (row: ConsumeImportBatchRow) => {
    const token = parseResult?.batchNo === row.batchNo ? parseResult.confirmToken : undefined;
    modal.confirm({
      title: '确认入库',
      content: (
        <Space direction="vertical">
          <span>
            批次 {row.batchNo} 将按行写入流水（消费/假写卡/存取款/无人员卡），并同步调整卡余额；过程在一个事务内完成。
          </span>
          <span>确认金额与人员无误后再继续，入库后 24 小时内仍可回滚。</span>
        </Space>
      ),
      okText: '确认入库',
      onOk: async () => {
        setBusy(row.batchNo);
        try {
          const data = await confirmConsumeBatch(row.batchNo, { confirmToken: token, amountConfirmed: true });
          message.success(data.message ?? '入库完成');
          setHint([data.message]);
          await load();
          if (detailOpen) await loadItems(row.batchNo, 1, itemPageSize, undefined);
        } catch (error) {
          message.error((error as Error).message);
        } finally {
          setBusy(null);
        }
      },
    });
  };

  const doCancel = (row: ConsumeImportBatchRow) => {
    const finished = row.status === 4;
    modal.confirm({
      title: finished ? '回滚该批次' : '取消该批次',
      content: finished
        ? `批次 ${row.batchNo} 已入库，回滚会写入反向流水并把余额恢复，24 小时后不再允许。是否继续？`
        : `批次 ${row.batchNo} 尚未入库，取消后需重新上传。是否继续？`,
      okText: finished ? '回滚' : '取消批次',
      okButtonProps: { danger: true },
      onOk: async () => {
        setBusy(row.batchNo);
        try {
          const data = await cancelConsumeBatch(row.batchNo);
          message.success(data.message ?? '已处理');
          await load();
          if (detailOpen) await loadItems(row.batchNo, 1, itemPageSize, undefined);
        } catch (error) {
          message.error((error as Error).message);
        } finally {
          setBusy(null);
        }
      },
    });
  };

  const doExport = async (row: ConsumeImportBatchRow) => {
    setBusy(row.batchNo);
    try {
      await exportConsumeBatch(row.batchNo);
      message.success('导出完成');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const columns: ColumnsType<ConsumeImportBatchRow> = [
    { title: '批次号', dataIndex: 'batchNo', width: 170, fixed: 'left' },
    { title: '文件名', dataIndex: 'fileName', width: 220, ellipsis: true },
    {
      title: '状态',
      dataIndex: 'status',
      width: 120,
      render: (value: number) => {
        const meta = STATUS_META[value] ?? { text: `状态${value}`, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '总行数', dataIndex: 'rowTotal', width: 90, align: 'right', render: (v: number) => intText(v) },
    { title: '成功', dataIndex: 'rowSuccess', width: 80, align: 'right' },
    { title: '跳过', dataIndex: 'rowSkip', width: 80, align: 'right' },
    {
      title: '失败',
      dataIndex: 'rowFail',
      width: 80,
      align: 'right',
      render: (v: number) => (v > 0 ? <span style={{ color: '#cf1322' }}>{v}</span> : 0),
    },
    { title: '上传时间', dataIndex: 'startTime', width: 160, render: (v?: string | null) => formatTime(v) },
    { title: '操作员', dataIndex: 'operatorNo', width: 100, render: (v?: string | null) => v || '-' },
    {
      title: '提示',
      dataIndex: 'errorMsg',
      width: 200,
      ellipsis: true,
      render: (v?: string | null) => v || '-',
    },
    {
      title: '操作',
      width: 260,
      fixed: 'right',
      render: (_, row) => (
        <Space size={0} wrap>
          <Button type="link" size="small" onClick={() => openDetail(row)}>
            明细
          </Button>
          <Button
            type="link"
            size="small"
            icon={<PlayCircleOutlined />}
            disabled={!canImport || (row.status !== 0 && row.status !== 2 && row.status !== 5)}
            loading={busy === row.batchNo}
            onClick={() => void doParse(row)}
          >
            解析
          </Button>
          <Button
            type="link"
            size="small"
            disabled={!canImport || (row.status !== 2 && row.status !== 0)}
            onClick={() => doConfirm(row)}
          >
            入库
          </Button>
          <Button
            type="link"
            size="small"
            icon={<StopOutlined />}
            danger
            disabled={!canImport || (row.status !== 0 && row.status !== 2 && row.status !== 4 && row.status !== 5)}
            onClick={() => doCancel(row)}
          >
            {row.status === 4 ? '回滚' : '取消'}
          </Button>
          <Button
            type="link"
            size="small"
            icon={<DownloadOutlined />}
            disabled={!canExport}
            onClick={() => void doExport(row)}
          >
            导出
          </Button>
        </Space>
      ),
    },
  ];

  const itemColumns: ColumnsType<ConsumeImportItemRow> = [
    { title: '行号', dataIndex: 'lineNo', width: 70 },
    {
      title: '结果',
      dataIndex: 'result',
      width: 90,
      render: (value: number) => {
        const meta = RESULT_META[value] ?? { text: `结果${value}`, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '卡号', dataIndex: 'cardNo', width: 120 },
    { title: '人员ID', dataIndex: 'personId', width: 90 },
    { title: '消费时间', dataIndex: 'consumeTime', width: 160, render: (v?: string | null) => formatTime(v) },
    { title: '金额', dataIndex: 'fund', width: 100, align: 'right', render: (v?: number | null) => money(v ?? 0) },
    { title: '模式', dataIndex: 'mode', width: 70 },
    { title: '类型', dataIndex: 'dataType', width: 70 },
    { title: '原因/来源', dataIndex: 'reason', ellipsis: true, render: (v?: string | null) => v || '-' },
    { title: '原始行', dataIndex: 'rawText', width: 320, ellipsis: true },
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="U 盘导入消费"
        description={
          '导入消费机导出的 .DAT/.TXT：逐行解析并预校验（机号、结算日、餐别时段、批内与库内重复、商品档案）\n' +
          '确认入库时按模式分流到消费流水、假写卡、存款、取款与无人员卡；同一文件（SHA256 相同）默认不允许重复导入'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
          </Space>
        }
      />

      <ConsumeHint items={hint} type="info" />

      <Card styles={{ body: { padding: 14 } }}>
        <Upload.Dragger
          accept=".dat,.txt"
          maxCount={1}
          showUploadList={false}
          disabled={!canImport || busy === 'upload'}
          beforeUpload={(file) => {
            void doUpload(file as unknown as File);
            return false;
          }}
        >
          <p className="ant-upload-drag-icon">
            <CloudUploadOutlined />
          </p>
          <p className="ant-upload-text">点击或拖拽 .DAT / .TXT 文件到此处上传</p>
          <p className="ant-upload-hint">
            单文件不超过 20MB；上传只做落盘与去重，不会改动余额，解析预览后才会入库
          </p>
        </Upload.Dragger>
      </Card>

      <Card styles={{ body: { padding: 0 } }} title="导入批次">
        <div style={{ padding: 12 }}>
          <Space wrap size={10}>
            <DatePicker.RangePicker
              showTime
              allowClear={false}
              style={{ width: 360 }}
              value={range}
              onChange={(value) => setRange(value as [Dayjs, Dayjs])}
            />
            <Select
              allowClear
              style={{ width: 150 }}
              placeholder="批次状态"
              value={status}
              onChange={(value) => setStatus(value)}
              options={Object.entries(STATUS_META).map(([value, meta]) => ({
                value: Number(value),
                label: meta.text,
              }))}
            />
            <Input
              allowClear
              style={{ width: 220 }}
              placeholder="批次号 / 文件名"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onPressEnter={() => void load(1)}
            />
            <Button type="primary" onClick={() => void load(1)} loading={loading}>
              查询
            </Button>
          </Space>
        </div>
        <Table<ConsumeImportBatchRow>
          rowKey="batchNo"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={batches}
          scroll={{ x: 1600 }}
          locale={{ emptyText: <ConsumeEmpty text="还没有导入批次" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 个批次`,
            onChange: (nextPage, nextSize) => void load(nextPage, nextSize),
          }}
        />
      </Card>

      <Drawer
        open={detailOpen}
        width={1080}
        title={current ? `批次 ${current.batchNo} · ${current.fileName ?? ''}` : '批次明细'}
        onClose={() => setDetailOpen(false)}
        destroyOnHidden
      >
        {current ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Descriptions size="small" column={4} bordered>
              <Descriptions.Item label="状态">
                {(STATUS_META[current.status] ?? { text: current.status }).text}
              </Descriptions.Item>
              <Descriptions.Item label="总行数">{intText(current.rowTotal)}</Descriptions.Item>
              <Descriptions.Item label="成功/跳过/失败">
                {current.rowSuccess} / {current.rowSkip} / {current.rowFail}
              </Descriptions.Item>
              <Descriptions.Item label="操作员">{current.operatorNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="文件名" span={2}>
                {current.fileName ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="文件哈希" span={2}>
                {current.fileHash ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="提示" span={4}>
                {current.errorMsg ?? '-'}
              </Descriptions.Item>
            </Descriptions>
            {parseResult && parseResult.batchNo === current.batchNo ? (
              <Alert
                type="success"
                showIcon
                message={parseResult.message}
                description={`可入库 ${parseResult.canImport} 行、跳过 ${parseResult.skipped} 行、错误 ${parseResult.failed} 行；确认码 ${parseResult.expireMinutes} 分钟内有效`}
              />
            ) : null}
            <Space>
              <Select
                allowClear
                style={{ width: 150 }}
                placeholder="按结果过滤"
                value={itemResult}
                onChange={(value) => {
                  setItemResult(value);
                  void loadItems(current.batchNo, 1, itemPageSize, value);
                }}
                options={Object.entries(RESULT_META).map(([value, meta]) => ({ value: Number(value), label: meta.text }))}
              />
              <Button icon={<ReloadOutlined />} onClick={() => void loadItems(current.batchNo, 1, itemPageSize)}>
                刷新明细
              </Button>
            </Space>
            <Table<ConsumeImportItemRow>
              rowKey="itemId"
              size="small"
              loading={itemLoading}
              columns={itemColumns}
              dataSource={items}
              scroll={{ x: 1280 }}
              locale={{ emptyText: <ConsumeEmpty text="该批次没有明细，请先解析" /> }}
              pagination={{
                current: itemPage,
                pageSize: itemPageSize,
                total: itemTotal,
                showSizeChanger: true,
                pageSizeOptions: [100, 200],
                showTotal: (value) => `共 ${value} 行`,
                onChange: (nextPage, nextSize) => void loadItems(current.batchNo, nextPage, nextSize),
              }}
            />
          </Space>
        ) : (
          <ConsumeEmpty text="请选择批次" />
        )}
      </Drawer>
    </div>
  );
}
