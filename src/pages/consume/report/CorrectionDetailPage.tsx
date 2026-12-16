import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Drawer,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType, TableProps } from 'antd/es/table';
import { DownloadOutlined, PrinterOutlined, ProfileOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchRepasts, fetchTerminalOptions } from '@/services/consume';
import { exportCorrectionReport, fetchCorrectionDetail, fetchCorrectionReport } from '@/services/consume-report';
import type { ConsumeFlowDetailRow } from '@/types/consume-biz';
import type {
  ConsumeBizLogRow,
  ConsumeReportPage,
  ConsumeReportQuery,
  ConsumeReportRow,
} from '@/types/consume-report';
import { ConsumeDeptSelect, ConsumePageHeader, formatTime, intText, money } from '../shared';
import {
  BizTypeTag,
  ColumnSetting,
  DataTypeTag,
  ReportStatBar,
  dateRangePresets,
  emptyText,
  fundStyle,
  printReport,
  rangeStrings,
  readUrlParams,
  todayRange,
  urlNumber,
  urlRange,
  urlText,
  useColumnVisibility,
  useReportExport,
} from './reportShared';

/**
 * 900232 纠错与补消费明细表（/consume/report/correction）。
 *
 * 一页两分段：纠错 segment=correction → Data_Type BETWEEN 2 AND 4（硬件纠错/软件纠错/纠错后消费），
 * 补消费 segment=manual → Data_Type = 1；分段必选其一，不允许全选（混在一起合计没有业务意义）。
 * 冲销记录为负数，合计为正负相抵的净额；纠错分段可勾选“仅看冲正”（BS_Biz_Type=4）。
 */
type Segment = 'correction' | 'manual';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  timeMode: 'consume' | 'download';
  keyword: string;
  deptId: number | null;
  deptNo?: string;
  mocNo: string;
  repastNos: string[];
  fundMin?: number;
  fundMax?: number;
  dataType?: number;
  onlyReversal: boolean;
};

function defaultFilters(): Filters {
  return {
    range: todayRange(),
    timeMode: 'consume',
    keyword: '',
    deptId: null,
    deptNo: undefined,
    mocNo: '',
    repastNos: [],
    fundMin: undefined,
    fundMax: undefined,
    dataType: undefined,
    onlyReversal: false,
  };
}

function initialSegment(): Segment {
  const value = urlText(readUrlParams(), 'segment');
  return value === 'manual' ? 'manual' : 'correction';
}

export default function CorrectionDetailPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const canDrive = has('consume:report:drive');
  const canExport = has('consume:report:export');
  const printedBy = user?.displayName || user?.userName;

  const [segment, setSegment] = useState<Segment>(initialSegment);
  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const repast = urlText(url, 'repastNo') || urlText(url, 'repastNos');
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? todayRange(),
      keyword: urlText(url, 'keyword') ?? '',
      deptNo: urlText(url, 'deptNo'),
      mocNo: urlText(url, 'mocNo') ?? '',
      repastNos: repast ? repast.split(',').filter(Boolean) : [],
      dataType: urlNumber(url, 'dataType'),
    };
  });
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumeReportPage | null>(null);
  const [loading, setLoading] = useState(false);

  const [repasts, setRepasts] = useState<Array<{ repastNo: string; repastName: string }>>([]);
  const [mocs, setMocs] = useState<Array<{ mocNo: string; mocName?: string | null }>>([]);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<ConsumeReportRow | null>(null);
  const [detailItems, setDetailItems] = useState<ConsumeFlowDetailRow[]>([]);
  const [detailLogs, setDetailLogs] = useState<ConsumeBizLogRow[]>([]);
  const [detailHasTrace, setDetailHasTrace] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);

  const columnsCfg = useColumnVisibility('consume:report:correction:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeReportQuery>(
    () => ({
      ...rangeStrings(filters.range),
      segment,
      timeMode: filters.timeMode,
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      fundMin: filters.fundMin,
      fundMax: filters.fundMax,
      dataType: segment === 'correction' ? filters.dataType : undefined,
      onlyReversal: segment === 'correction' ? filters.onlyReversal : undefined,
    }),
    [filters, segment],
  );

  useEffect(() => {
    fetchRepasts({ page: 1, pageSize: 100 })
      .then((res) => setRepasts(res.items ?? []))
      .catch(() => setRepasts([]));
    fetchTerminalOptions({})
      .then((res) => setMocs(res.items ?? []))
      .catch(() => setMocs([]));
  }, []);

  const load = useCallback(
    async (nextPage = 1, nextSize = pageSize, nextSort = sort) => {
      if (!query.beginTime || !query.endTime) {
        message.warning('请先选择时间范围');
        return;
      }
      if (filters.keyword.trim().length === 1) {
        message.warning('人员关键字至少输入 2 个字符');
        return;
      }
      setLoading(true);
      try {
        const result = await fetchCorrectionReport({
          ...query,
          page: nextPage,
          pageSize: nextSize,
          sort: nextSort || undefined,
        });
        setData(result);
        setPage(result.page ?? nextPage);
        setPageSize(result.pageSize ?? nextSize);
      } catch (error) {
        message.error((error as Error).message);
        setData(null);
      } finally {
        setLoading(false);
      }
    },
    [filters.keyword, message, pageSize, query, sort],
  );

  useEffect(() => {
    void load(1, pageSize, sort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const switchSegment = (next: Segment) => {
    if (next === segment) return;
    setSegment(next);
    setSort('');
    // 切换时保留时间与部门条件，其余条件重置（文档 5.4）
    setFilters((prev) => ({
      ...defaultFilters(),
      range: prev.range,
      deptId: prev.deptId,
      deptNo: prev.deptNo,
    }));
  };

  const openDetail = useCallback(
    async (row: ConsumeReportRow) => {
      if (!canDrive) {
        message.warning('无下钻权限（consume:report:drive），请联系管理员授权');
        return;
      }
      setDetailRow(row);
      setDetailOpen(true);
      setDetailLoading(true);
      try {
        const res = await fetchCorrectionDetail(row.idKey);
        setDetailRow(res.row ?? row);
        setDetailItems(res.details ?? []);
        setDetailLogs(res.logs ?? []);
        setDetailHasTrace(Boolean(res.hasTrace));
      } catch (error) {
        message.error((error as Error).message);
        setDetailItems([]);
        setDetailLogs([]);
        setDetailHasTrace(false);
      } finally {
        setDetailLoading(false);
      }
    },
    [canDrive, message],
  );

  const onExport = useCallback(() => {
    if (!canExport) {
      message.warning('无导出权限（consume:report:export），请联系管理员授权');
      return;
    }
    void runExport(() =>
      exportCorrectionReport({ ...query, segment, sort: sort || undefined }),
    );
  }, [canExport, message, query, runExport, segment, sort]);

  const allColumns: Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }> = [
    { colKey: 'idKey', key: 'idKey', title: '流水号', dataIndex: 'idKey', width: 96, fixed: 'left' },
    {
      colKey: 'consumeTime',
      key: 'consumeTime',
      title: '消费时间',
      dataIndex: 'consumeTime',
      width: 158,
      render: (value: string) => formatTime(value),
    },
    {
      colKey: 'person',
      key: 'person',
      title: '人员',
      width: 150,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>
            {row.personNo || '-'} / {row.deptName || '未分配部门'}
          </span>
        </Space>
      ),
    },
    { colKey: 'cardNo', key: 'cardNo', title: '卡号', dataIndex: 'cardNo', width: 120 },
    {
      colKey: 'moc',
      key: 'moc',
      title: '机号 / 餐别',
      width: 140,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.mocNo || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>
            {row.repastName || row.repastNo || '-'}
          </span>
        </Space>
      ),
    },
    {
      colKey: 'modeName',
      key: 'modeName',
      title: '模式',
      width: 88,
      render: (_, row) => <Tag>{row.modeName || '-'}</Tag>,
    },
    {
      colKey: 'fund',
      key: 'fund',
      title: '金额',
      dataIndex: 'fund',
      width: 110,
      align: 'right',
      sorter: true,
      sortOrder: sort === 'fund_desc' ? 'descend' : sort === 'fund_asc' ? 'ascend' : null,
      render: (value: number) => (
        <span style={{ ...fundStyle(value), fontVariantNumeric: 'tabular-nums' }}>
          {Number(value) < 0 ? `(${money(Math.abs(Number(value)))})` : money(value)}
        </span>
      ),
    },
    { colKey: 'copy', key: 'copy', title: '份数', dataIndex: 'copy', width: 78, align: 'right', render: (v: number) => intText(v) },
    {
      colKey: 'dataType',
      key: 'dataType',
      title: '类型',
      width: 112,
      render: (_, row) => <DataTypeTag value={row.dataType} />,
    },
    {
      colKey: 'bizType',
      key: 'bizType',
      title: '来源',
      width: 106,
      render: (_, row) => <BizTypeTag value={row.bizType} />,
    },
    { colKey: 'opUser', key: 'opUser', title: '操作人', dataIndex: 'opUser', width: 96, render: (v?: string | null) => v || '-' },
    {
      colKey: 'remark',
      key: 'remark',
      title: segment === 'manual' ? '补录原因' : '备注',
      dataIndex: 'remark',
      width: 160,
      ellipsis: true,
      render: (v?: string | null) => (v ? <Tooltip title={v}>{v}</Tooltip> : '-'),
    },
    {
      colKey: 'action',
      key: 'action',
      title: '操作',
      width: 120,
      fixed: 'right',
      render: (_, row) => (
        <Tooltip title={canDrive ? '查看明细与操作留痕' : '无下钻权限（consume:report:drive）'}>
          <Button
            type="link"
            size="small"
            icon={<ProfileOutlined />}
            disabled={!canDrive}
            onClick={(event) => {
              event.stopPropagation();
              void openDetail(row);
            }}
          >
            明细/留痕
          </Button>
        </Tooltip>
      ),
    },
  ];

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsCfg.hidden, sort, canDrive, segment],
  );

  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: typeof col.title === 'string' ? col.title : col.colKey })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [segment],
  );

  const summary = data?.summary;
  const isCorrection = segment === 'correction';

  const handleTableChange: TableProps<ConsumeReportRow>['onChange'] = (pagination, _filters, sorter) => {
    const order = Array.isArray(sorter) ? undefined : sorter?.order;
    const nextSort = order === 'descend' ? 'fund_desc' : order === 'ascend' ? 'fund_asc' : '';
    const nextSize = pagination.pageSize ?? pageSize;
    const sortChanged = nextSort !== sort;
    const nextPage = sortChanged ? 1 : pagination.current ?? 1;
    if (sortChanged) setSort(nextSort);
    if (nextSize !== pageSize) setPageSize(nextSize);
    setPage(nextPage);
    void load(nextPage, nextSize, nextSort);
  };

  const handlePrint = () => {
    if (!data || data.items.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const title = isCorrection ? '纠错明细表' : '补消费明细表';
    const rows = data.items.map((row) => [
      String(row.idKey),
      formatTime(row.consumeTime),
      row.personNo || '',
      row.personName || '',
      row.deptName || '',
      row.cardNo || '',
      row.mocNo || '',
      row.repastName || row.repastNo || '',
      money(row.fund),
      row.dataTypeName || '',
      row.bizTypeName || '',
      row.opUser || '',
      row.remark || '',
    ]);
    const ok = printReport({
      title,
      subtitle: `统计区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}　口径：${
        isCorrection ? 'Data_Type BETWEEN 2 AND 4（硬件纠错/软件纠错/纠错后消费）' : 'Data_Type = 1（手工补消费）'
      }`,
      printedBy,
      columns: [
        { title: '流水号' },
        { title: '消费时间' },
        { title: '人员编号' },
        { title: '姓名' },
        { title: '部门' },
        { title: '卡号' },
        { title: '机号' },
        { title: '餐别' },
        { title: '金额', align: 'right' },
        { title: '类型' },
        { title: '来源' },
        { title: '操作人' },
        { title: '备注' },
      ],
      rows,
      summaryRow: ['合计', '', '', '', '', '', '', '', money(summary?.fund), `笔数 ${intText(summary?.cnt)}`, '', '', ''],
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="纠错与补消费明细表"
        description={
          '一页两分段：纠错（Data_Type 2..4：硬件纠错/软件纠错/纠错后消费）与补消费（Data_Type = 1）分段查看，不允许混合合计\n' +
          '冲销记录金额为负、合计为正负相抵净额；补消费“补录原因”取自流水备注，完整操作留痕在明细抽屉中查看'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, pageSize, sort)}>
              刷新
            </Button>
            <Button icon={<PrinterOutlined />} onClick={handlePrint}>
              打印
            </Button>
            <Button type="primary" icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={onExport}>
              导出当前分段
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Radio.Group
            optionType="button"
            buttonStyle="solid"
            value={segment}
            onChange={(event) => switchSegment(event.target.value as Segment)}
            options={[
              { value: 'correction', label: '纠错（2..4）' },
              { value: 'manual', label: '补消费（1）' },
            ]}
          />
          <Space wrap size={10}>
            <DatePicker.RangePicker
              showTime={{ defaultValue: [dayjs().startOf('day'), dayjs().endOf('day')] }}
              allowClear={false}
              style={{ width: 350 }}
              presets={dateRangePresets()}
              value={filters.range}
              onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null }))}
            />
            <Select
              style={{ width: 128 }}
              value={filters.timeMode}
              onChange={(value) => setFilters((prev) => ({ ...prev, timeMode: value }))}
              options={[
                { value: 'consume', label: '按消费时间' },
                { value: 'download', label: '按上传时间' },
              ]}
            />
            <Input
              allowClear
              style={{ width: 200 }}
              prefix={<SearchOutlined />}
              placeholder="工号 / 姓名 / 卡号（≥2 字符）"
              value={filters.keyword}
              onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
              onPressEnter={() => void load(1, pageSize, sort)}
            />
            <ConsumeDeptSelect
              value={filters.deptId}
              onChange={(deptId, deptNo) => setFilters((prev) => ({ ...prev, deptId, deptNo }))}
            />
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ width: 160 }}
              placeholder="机号 / 机名"
              value={filters.mocNo || undefined}
              onChange={(value) => setFilters((prev) => ({ ...prev, mocNo: value ?? '' }))}
              options={mocs.map((item) => ({
                value: item.mocNo,
                label: `${item.mocNo}${item.mocName ? ` ${item.mocName}` : ''}`,
              }))}
            />
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 160, maxWidth: 240 }}
              placeholder="餐别（多选）"
              value={filters.repastNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
              options={repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
            />
            {isCorrection ? (
              <Select
                allowClear
                style={{ width: 130 }}
                placeholder="类型（全部）"
                value={filters.dataType}
                onChange={(value) => setFilters((prev) => ({ ...prev, dataType: value ?? undefined }))}
                options={[
                  { value: 2, label: '2 硬件纠错' },
                  { value: 3, label: '3 软件纠错' },
                  { value: 4, label: '4 纠错后消费' },
                ]}
              />
            ) : null}
            <InputNumber
              style={{ width: 100 }}
              precision={2}
              placeholder="金额≥"
              value={filters.fundMin}
              onChange={(value) => setFilters((prev) => ({ ...prev, fundMin: value ?? undefined }))}
            />
            <InputNumber
              style={{ width: 100 }}
              precision={2}
              placeholder="金额≤"
              value={filters.fundMax}
              onChange={(value) => setFilters((prev) => ({ ...prev, fundMax: value ?? undefined }))}
            />
            {isCorrection ? (
              <Checkbox
                checked={filters.onlyReversal}
                onChange={(event) => setFilters((prev) => ({ ...prev, onlyReversal: event.target.checked }))}
              >
                仅看冲正
              </Checkbox>
            ) : null}
            <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load(1, pageSize, sort)}>
              查询
            </Button>
            <Button onClick={() => setFilters(defaultFilters())}>重置</Button>
            <ColumnSetting
              options={columnOptions}
              hidden={columnsCfg.hidden}
              onChange={columnsCfg.toggle}
              onReset={columnsCfg.reset}
            />
          </Space>
          <Typography.Text type="secondary">
            {isCorrection
              ? '含硬件纠错（2）、软件纠错（3）与纠错后消费（4），冲销记录为负数；默认不含补消费（1）。'
              : '手工补录的消费，Data_Type = 1；补录原因取自流水备注（最长 20 字），完整留痕见“明细/留痕”。'}
          </Typography.Text>
        </Space>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '笔数', value: intText(summary?.cnt) },
            {
              label: isCorrection ? '纠错净额' : '补消费金额',
              value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund)}</span>,
            },
            { label: '正数合计', value: money(summary?.posFund) },
            { label: '负数合计', value: <span style={fundStyle(summary?.negFund)}>{money(summary?.negFund)}</span> },
            { label: '份数合计', value: intText(summary?.copy) },
          ]}
        />
        <Table<ConsumeReportRow>
          rowKey="idKey"
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<ConsumeReportRow>}
          dataSource={data?.items ?? []}
          scroll={{ x: 1500 }}
          locale={{ emptyText: emptyText(isCorrection ? '所选范围内没有纠错记录' : '所选范围内没有补消费记录') }}
          onChange={handleTableChange}
          pagination={{
            current: page,
            pageSize,
            total: data?.total ?? 0,
            showSizeChanger: true,
            pageSizeOptions: [50, 100, 200],
            showTotal: (total) => `共 ${total} 条`,
          }}
        />
      </Card>

      <Drawer
        open={detailOpen}
        title={isCorrection ? '纠错明细与操作留痕' : '补消费明细与操作留痕'}
        width={820}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailRow ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="流水号">{detailRow.idKey}</Descriptions.Item>
              <Descriptions.Item label="消费时间">{formatTime(detailRow.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {detailRow.personName || '-'}（{detailRow.personNo || '-'}）
              </Descriptions.Item>
              <Descriptions.Item label="部门">{detailRow.deptName || '-'}</Descriptions.Item>
              <Descriptions.Item label="卡号">{detailRow.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="机号 / 餐别">
                {detailRow.mocNo || '-'} / {detailRow.repastName || detailRow.repastNo || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="金额">
                <span style={fundStyle(detailRow.fund)}>{money(detailRow.fund)}</span>
              </Descriptions.Item>
              <Descriptions.Item label="类型 / 来源">
                <Space>
                  <DataTypeTag value={detailRow.dataType} />
                  <BizTypeTag value={detailRow.bizType} />
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="操作人">{detailRow.opUser || '-'}</Descriptions.Item>
              <Descriptions.Item label="备注">{detailRow.remark || '-'}</Descriptions.Item>
            </Descriptions>

            <Typography.Text strong>菜品明细</Typography.Text>
            <Table<ConsumeFlowDetailRow>
              rowKey={(row) => `${row.detailId ?? row.wareId ?? Math.random()}`}
              size="small"
              loading={detailLoading}
              dataSource={detailItems}
              pagination={false}
              locale={{ emptyText: emptyText('该笔没有菜品消费（主表无菜品且无子表明细）') }}
              columns={[
                { title: '菜品编号', dataIndex: 'wareNo', width: 110, render: (v: string) => v || '-' },
                { title: '菜品名称', dataIndex: 'wareName', render: (v: string) => v || '-' },
                { title: '份数', dataIndex: 'wareCopies', width: 70, align: 'right' },
                { title: '单价', dataIndex: 'warePrice', width: 86, align: 'right', render: (v: number) => money(v) },
                { title: '金额', dataIndex: 'wareFunds', width: 96, align: 'right', render: (v: number) => money(v) },
              ]}
            />

            <Typography.Text strong>操作留痕</Typography.Text>
            {detailHasTrace ? (
              <Table<ConsumeBizLogRow>
                rowKey="logId"
                size="small"
                loading={detailLoading}
                dataSource={detailLogs}
                pagination={false}
                columns={[
                  { title: '时间', dataIndex: 'opTime', width: 150, render: (v: string) => formatTime(v) },
                  { title: '操作人', dataIndex: 'operatorNo', width: 90, render: (v?: string | null) => v || '-' },
                  {
                    title: '备注',
                    dataIndex: 'remark',
                    render: (v?: string | null, row?: ConsumeBizLogRow) => v || row?.errorMsg || row?.targetTable || '-',
                  },
                  {
                    title: '资金变动',
                    dataIndex: 'fundDelta',
                    width: 100,
                    align: 'right',
                    render: (v?: number | null) => (v === null || v === undefined ? '-' : money(v)),
                  },
                ]}
              />
            ) : (
              <Typography.Text type="secondary">
                {detailLoading ? '加载中…' : '该笔无人工操作留痕'}
              </Typography.Text>
            )}
          </Space>
        ) : null}
      </Drawer>

      {jobModal}
    </div>
  );
}
