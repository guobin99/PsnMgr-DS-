import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  DatePicker,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType, TableProps } from 'antd/es/table';
import { DownloadOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchRepasts, fetchTerminalOptions } from '@/services/consume';
import { exportTimeReport, fetchTimeReport } from '@/services/consume-report';
import type { ConsumeReportPage, ConsumeReportQuery, ConsumeReportRow } from '@/types/consume-report';
import { ConsumeDeptSelect, ConsumePageHeader, formatTime, intText, money } from '../shared';
import {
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
  urlRange,
  urlText,
  useColumnVisibility,
  useReportExport,
} from './reportShared';

/**
 * 900234 时长消费明细表（/consume/report/time）。
 *
 * 固定过滤 Consume_TimeLen > 0；结算状态：全部 / 已结算 / 未结算（Data_Type=7）。
 * 行内展开计价过程：单价 × 时长 = 金额，差额 > 0.01 标红“计价与金额不一致”（只提示不修正）。
 * 单位时长均价 = 金额合计 ÷ 时长合计（时长合计为 0 时显示“—”）。
 */
type SettleState = 'all' | 'settled' | 'unsettled';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  timeMode: 'consume' | 'download';
  keyword: string;
  deptId: number | null;
  deptNo?: string;
  mocNo: string;
  repastNos: string[];
  settleState: SettleState;
  fundMin?: number;
  fundMax?: number;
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
    settleState: 'all',
    fundMin: undefined,
    fundMax: undefined,
  };
}

export default function TimeDetailPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const canExport = has('consume:report:export');
  const printedBy = user?.displayName || user?.userName;

  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const repast = urlText(url, 'repastNo') || urlText(url, 'repastNos');
    const state = urlText(url, 'settleState');
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? todayRange(),
      keyword: urlText(url, 'keyword') ?? '',
      deptNo: urlText(url, 'deptNo'),
      mocNo: urlText(url, 'mocNo') ?? '',
      repastNos: repast ? repast.split(',').filter(Boolean) : [],
      settleState: state === 'settled' || state === 'unsettled' ? state : 'all',
    };
  });
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumeReportPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [repasts, setRepasts] = useState<Array<{ repastNo: string; repastName: string }>>([]);
  const [mocs, setMocs] = useState<Array<{ mocNo: string; mocName?: string | null }>>([]);

  const columnsCfg = useColumnVisibility('consume:report:time:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeReportQuery>(
    () => ({
      ...rangeStrings(filters.range),
      timeMode: filters.timeMode,
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      settleState: filters.settleState === 'all' ? undefined : filters.settleState,
      fundMin: filters.fundMin,
      fundMax: filters.fundMax,
    }),
    [filters],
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
        const result = await fetchTimeReport({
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

  const onExport = useCallback(() => {
    if (!canExport) {
      message.warning('无导出权限（consume:report:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportTimeReport({ ...query, sort: sort || undefined }));
  }, [canExport, message, query, runExport, sort]);

  const allColumns: Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }> = [
    { colKey: 'idKey', key: 'idKey', title: '流水号', dataIndex: 'idKey', width: 94, fixed: 'left' },
    {
      colKey: 'consumeTime',
      key: 'consumeTime',
      title: '消费时间',
      dataIndex: 'consumeTime',
      width: 156,
      render: (value: string) => formatTime(value),
    },
    {
      colKey: 'person',
      key: 'person',
      title: '人员',
      width: 146,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>
            {row.personNo || '-'} / {row.deptName || '未分配部门'}
          </span>
        </Space>
      ),
    },
    { colKey: 'cardNo', key: 'cardNo', title: '卡号', dataIndex: 'cardNo', width: 118 },
    {
      colKey: 'moc',
      key: 'moc',
      title: '机号 / 餐别',
      width: 136,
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
      colKey: 'timeLen',
      key: 'timeLen',
      title: '时长(分钟)',
      dataIndex: 'timeLen',
      width: 104,
      align: 'right',
      render: (v: number) => intText(v),
    },
    {
      colKey: 'unitPrice',
      key: 'unitPrice',
      title: '单价',
      dataIndex: 'unitPrice',
      width: 96,
      align: 'right',
      render: (v: number) => money(v),
    },
    {
      colKey: 'fund',
      key: 'fund',
      title: '金额',
      dataIndex: 'fund',
      width: 108,
      align: 'right',
      sorter: true,
      sortOrder: sort === 'fund_desc' ? 'descend' : sort === 'fund_asc' ? 'ascend' : null,
      render: (value: number) => (
        <span style={{ ...fundStyle(value), fontVariantNumeric: 'tabular-nums' }}>{money(value)}</span>
      ),
    },
    {
      colKey: 'settleStateName',
      key: 'settleStateName',
      title: '结算状态',
      dataIndex: 'settleStateName',
      width: 100,
      render: (value?: string | null, row?: ConsumeReportRow) => {
        const unsettled = value === '未结算' || Number(row?.dataType) === 7;
        return <Tag color={unsettled ? 'orange' : 'green'}>{unsettled ? '未结算' : '已结算'}</Tag>;
      },
    },
    {
      colKey: 'priceMismatch',
      key: 'priceMismatch',
      title: (
        <Tooltip title="按机台档案单价 × 时长与流水金额比对，差额超过 0.01 元提示；报表不自动修正">
          <span style={{ cursor: 'help' }}>计价一致</span>
        </Tooltip>
      ),
      width: 106,
      render: (_, row) =>
        Number(row.priceMismatch) === 1 ? (
          <Tooltip title={`档案单价 ${money(row.unitPrice)} × 时长 ${intText(row.timeLen)} ≠ 金额 ${money(row.fund)}`}>
            <Tag color="red">不一致</Tag>
          </Tooltip>
        ) : (
          <Tag color="green">一致</Tag>
        ),
    },
    {
      colKey: 'dataType',
      key: 'dataType',
      title: '类型',
      width: 108,
      render: (_, row) => <DataTypeTag value={row.dataType} />,
    },
    {
      colKey: 'downloadTime',
      key: 'downloadTime',
      title: '上传时间',
      dataIndex: 'downloadTime',
      width: 156,
      render: (value?: string | null) => formatTime(value),
    },
  ];

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsCfg.hidden, sort],
  );

  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: typeof col.title === 'string' ? col.title : col.colKey })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const summary = data?.summary;
  const avgPerUnit = summary?.avgFundPerUnit;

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
    const rows = data.items.map((row) => [
      String(row.idKey),
      formatTime(row.consumeTime),
      row.personNo || '',
      row.personName || '',
      row.deptName || '',
      row.cardNo || '',
      row.mocNo || '',
      row.repastName || row.repastNo || '',
      intText(row.timeLen),
      money(row.unitPrice),
      money(row.fund),
      row.settleStateName || '-',
      Number(row.priceMismatch) === 1 ? '不一致' : '一致',
    ]);
    const ok = printReport({
      title: '时长消费明细表',
      subtitle: `口径：Consume_TimeLen > 0（单位分钟）　结算状态：${filters.settleState === 'all' ? '全部' : filters.settleState === 'settled' ? '已结算' : '未结算'}　区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}`,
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
        { title: '时长(分钟)', align: 'right' },
        { title: '单价', align: 'right' },
        { title: '金额', align: 'right' },
        { title: '结算状态' },
        { title: '计价一致' },
      ],
      rows,
      summaryRow: [
        '合计',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        intText(summary?.timeLen),
        '',
        money(summary?.fund),
        `笔数 ${intText(summary?.cnt)}`,
        avgPerUnit === undefined ? '' : `均价 ${money(avgPerUnit)}/分`,
      ],
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="时长消费明细表"
        description={
          '按分钟计费的消费（洗浴、计时场地、计时设备）：固定过滤 Consume_TimeLen > 0，按消费时间过滤\n' +
          '结算状态按 Data_Type=7 识别未结算；展开行可看计价过程（单价 × 时长），与金额不符时标红提示但不修正'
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
              导出
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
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
          <Select
            style={{ width: 126 }}
            value={filters.settleState}
            onChange={(value) => setFilters((prev) => ({ ...prev, settleState: value }))}
            options={[
              { value: 'all', label: '全部结算状态' },
              { value: 'settled', label: '已结算' },
              { value: 'unsettled', label: '未结算' },
            ]}
          />
          <InputNumber
            style={{ width: 100 }}
            min={0}
            precision={2}
            placeholder="金额≥"
            value={filters.fundMin}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundMin: value ?? undefined }))}
          />
          <InputNumber
            style={{ width: 100 }}
            min={0}
            precision={2}
            placeholder="金额≤"
            value={filters.fundMax}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundMax: value ?? undefined }))}
          />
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
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '笔数', value: intText(summary?.cnt) },
            { label: '金额合计', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund)}</span> },
            { label: '时长合计(分钟)', value: intText(summary?.timeLen) },
            {
              label: '单位时长均价',
              hint: '金额合计 ÷ 时长合计（元/分钟），时长合计为 0 时显示“—”',
              value: Number(summary?.timeLen ?? 0) > 0 && avgPerUnit !== undefined ? `${money(avgPerUnit)} / 分` : '—',
            },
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
          locale={{ emptyText: emptyText('所选范围内没有时长消费记录（时长必须大于 0）') }}
          onChange={handleTableChange}
          expandable={{
            rowExpandable: () => true,
            expandedRowRender: (row) => {
              const expected = Number(row.unitPrice ?? 0) * Number(row.timeLen ?? 0);
              const mismatch = Number(row.priceMismatch) === 1 || Math.abs(Number(row.fund ?? 0) - expected) > 0.01;
              return (
                <Space size={16} wrap style={{ padding: '2px 4px' }}>
                  <Typography.Text>
                    计价过程：单价 <strong>{money(row.unitPrice)}</strong> × 时长 <strong>{intText(row.timeLen)}</strong> 分钟 ={' '}
                    <strong>{money(expected)}</strong>，流水金额 <strong>{money(row.fund)}</strong>
                  </Typography.Text>
                  {mismatch ? (
                    <Tag color="red">计价与金额不一致（差额 {money(Number(row.fund ?? 0) - expected)}），请核查终端计价规则与机台档案单价</Tag>
                  ) : (
                    <Tag color="green">计价一致</Tag>
                  )}
                </Space>
              );
            },
          }}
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

      {jobModal}
    </div>
  );
}
