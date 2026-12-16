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
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType, TableProps } from 'antd/es/table';
import {
  DownloadOutlined,
  ExportOutlined,
  EyeOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchTerminalOptions } from '@/services/consume';
import { exportAbnormalReport, fetchAbnormalRaw, fetchAbnormalReport, fetchFakeReport } from '@/services/consume-report';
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
 * 900233 异常消费记录明细表（/consume/report/abnormal）。
 *
 * 两个页签：异常消费（XF_ConsumeCleanup，默认排除 Data_Type=81 已清理）/ 假写卡（XF_ConsumeFake）。
 * 两张表本身已是“异常容器”，不加 System_No 与 Data_Type 过滤；保留部门过滤，卡号无主记录标灰提示。
 * 查看原文受 consume:report:drive 控制；转冲正/标记忽略跳转业务处理“异常与冲正”页。
 */
type Tab = 'cleanup' | 'fake';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  keyword: string;
  deptId: number | null;
  deptNo?: string;
  mocNo: string;
  fundMin?: number;
  fundMax?: number;
  includesCleaned: boolean;
};

function defaultFilters(): Filters {
  return {
    range: todayRange(),
    keyword: '',
    deptId: null,
    deptNo: undefined,
    mocNo: '',
    fundMin: undefined,
    fundMax: undefined,
    includesCleaned: false,
  };
}

export default function AbnormalDetailPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDrive = has('consume:report:drive');
  const canExport = has('consume:report:export');
  const printedBy = user?.displayName || user?.userName;

  const [tab, setTab] = useState<Tab>(() => (urlText(readUrlParams(), 'source') === 'fake' ? 'fake' : 'cleanup'));
  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? todayRange(),
      keyword: urlText(url, 'keyword') ?? '',
      deptNo: urlText(url, 'deptNo'),
      mocNo: urlText(url, 'mocNo') ?? '',
    };
  });
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumeReportPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [mocs, setMocs] = useState<Array<{ mocNo: string; mocName?: string | null }>>([]);

  const [rawOpen, setRawOpen] = useState(false);
  const [rawRow, setRawRow] = useState<ConsumeReportRow | null>(null);
  const [rawSource, setRawSource] = useState<Tab>('cleanup');
  const [rawFields, setRawFields] = useState<Array<{ key: string; value: string }>>([]);
  const [rawLoading, setRawLoading] = useState(false);

  const columnsCfg = useColumnVisibility('consume:report:abnormal:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeReportQuery>(
    () => ({
      ...rangeStrings(filters.range),
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      fundMin: filters.fundMin,
      fundMax: filters.fundMax,
      includesCleaned: tab === 'cleanup' ? filters.includesCleaned : undefined,
      source: tab,
    }),
    [filters, tab],
  );

  useEffect(() => {
    fetchTerminalOptions({})
      .then((res) => setMocs(res.items ?? []))
      .catch(() => setMocs([]));
  }, []);

  const load = useCallback(
    async (nextPage = 1, nextSize = pageSize, nextSort = sort, nextTab = tab) => {
      if (!query.beginTime || !query.endTime) {
        message.warning('请先选择时间范围');
        return;
      }
      setLoading(true);
      try {
        const payload: ConsumeReportQuery = {
          ...query,
          source: nextTab,
          sort: nextSort || undefined,
          page: nextPage,
          pageSize: nextSize,
        };
        const result = nextTab === 'fake' ? await fetchFakeReport(payload) : await fetchAbnormalReport(payload);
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
    [message, pageSize, query, sort, tab],
  );

  useEffect(() => {
    void load(1, pageSize, sort, tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, tab]);

  const openRaw = useCallback(
    async (row: ConsumeReportRow, source: Tab) => {
      if (!canDrive) {
        message.warning('无下钻权限（consume:report:drive），无法查看原始报文');
        return;
      }
      setRawRow(row);
      setRawSource(source);
      setRawOpen(true);
      setRawLoading(true);
      setRawFields([]);
      try {
        const res = await fetchAbnormalRaw(row.idKey, source);
        const fields = Object.entries(res.row ?? {}).map(([key, value]) => ({
          key,
          value: value === null || value === undefined ? '' : String(value),
        }));
        setRawFields(fields);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setRawLoading(false);
      }
    },
    [canDrive, message],
  );

  const onExport = useCallback(() => {
    if (!canExport) {
      message.warning('无导出权限（consume:report:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportAbnormalReport({ ...query, source: tab, sort: sort || undefined }));
  }, [canExport, message, query, runExport, sort, tab]);

  const isFake = tab === 'fake';

  const allColumns: Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }> = [
    { colKey: 'idKey', key: 'idKey', title: '记录号', dataIndex: 'idKey', width: 96, fixed: 'left' },
    {
      colKey: 'cardNo',
      key: 'cardNo',
      title: '卡号',
      dataIndex: 'cardNo',
      width: 124,
      render: (value?: string | null, row?: ConsumeReportRow) => (
        <Space size={4}>
          <span style={row?.ownerless ? { color: '#8c8c8c' } : undefined}>{value || '-'}</span>
          {row?.ownerless ? <Tag color="default">无主</Tag> : null}
        </Space>
      ),
    },
    {
      colKey: 'person',
      key: 'person',
      title: '人员',
      width: 140,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>
            {row.personNo || '-'} / {row.deptName || '未分配部门'}
          </span>
        </Space>
      ),
    },
    {
      colKey: 'consumeTime',
      key: 'consumeTime',
      title: '消费时间',
      dataIndex: 'consumeTime',
      width: 158,
      render: (value?: string | null) => formatTime(value),
    },
    {
      colKey: 'fund',
      key: 'fund',
      title: '金额',
      dataIndex: 'fund',
      width: 106,
      align: 'right',
      sorter: true,
      sortOrder: sort === 'fund_desc' ? 'descend' : sort === 'fund_asc' ? 'ascend' : null,
      render: (value: number) => (
        <span style={{ ...fundStyle(value), fontVariantNumeric: 'tabular-nums' }}>{money(value)}</span>
      ),
    },
    { colKey: 'copy', key: 'copy', title: '份数', dataIndex: 'copy', width: 70, align: 'right', render: (v: number) => intText(v) },
    { colKey: 'capacity', key: 'capacity', title: '用量', dataIndex: 'capacity', width: 76, align: 'right', render: (v: number) => (v ? intText(v) : '—') },
    { colKey: 'wareId', key: 'wareId', title: '商品号', dataIndex: 'wareId', width: 96, render: (v?: string | number | null) => v ?? '-' },
    {
      colKey: 'moc',
      key: 'moc',
      title: '机号 / 机名',
      width: 150,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.mocNo || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>{row.mocName || '-'}</span>
        </Space>
      ),
    },
    { colKey: 'cardBalance', key: 'cardBalance', title: '卡余额', dataIndex: 'cardBalance', width: 102, align: 'right', render: (v: number) => money(v) },
    ...(isFake
      ? ([
          {
            colKey: 'beforeFund',
            key: 'beforeFund',
            title: '写卡前余额',
            dataIndex: 'beforeFund',
            width: 108,
            align: 'right',
            render: (v: number) => money(v),
          },
          {
            colKey: 'matchingTime',
            key: 'matchingTime',
            title: '匹配时间',
            dataIndex: 'matchingTime',
            width: 156,
            render: (v?: string | null) => (v ? formatTime(v) : <Tag>未匹配</Tag>),
          },
        ] as Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }>)
      : ([
          {
            colKey: 'remark',
            key: 'remark',
            title: '备注',
            dataIndex: 'remark',
            width: 160,
            ellipsis: true,
            render: (v?: string | null) => (v ? <Tooltip title={v}>{v}</Tooltip> : '-'),
          },
        ] as Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }>)),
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
    {
      colKey: 'action',
      key: 'action',
      title: '操作',
      width: 106,
      fixed: 'right',
      render: (_, row) => (
        <Tooltip title={canDrive ? '查看原始记录（全字段原文）' : '无下钻权限（consume:report:drive）'}>
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            disabled={!canDrive}
            onClick={(event) => {
              event.stopPropagation();
              void openRaw(row, tab);
            }}
          >
            查看原文
          </Button>
        </Tooltip>
      ),
    },
  ];

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsCfg.hidden, sort, canDrive, tab],
  );

  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: typeof col.title === 'string' ? col.title : col.colKey })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab],
  );

  const summary = data?.summary;

  const handleTableChange: TableProps<ConsumeReportRow>['onChange'] = (pagination, _filters, sorter) => {
    const order = Array.isArray(sorter) ? undefined : sorter?.order;
    const nextSort = order === 'descend' ? 'fund_desc' : order === 'ascend' ? 'fund_asc' : '';
    const nextSize = pagination.pageSize ?? pageSize;
    const sortChanged = nextSort !== sort;
    const nextPage = sortChanged ? 1 : pagination.current ?? 1;
    if (sortChanged) setSort(nextSort);
    if (nextSize !== pageSize) setPageSize(nextSize);
    setPage(nextPage);
    void load(nextPage, nextSize, nextSort, tab);
  };

  const handlePrint = () => {
    if (!data || data.items.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const rows = data.items.map((row) => [
      String(row.idKey),
      row.cardNo || '',
      row.personNo || '',
      row.personName || '',
      row.deptName || '',
      formatTime(row.consumeTime),
      money(row.fund),
      row.copy === null || row.copy === undefined ? '' : String(row.copy),
      row.wareId === null || row.wareId === undefined ? '' : String(row.wareId),
      row.mocNo || '',
      row.dataTypeName || '',
      isFake ? formatTime(row.matchingTime) : row.remark || '',
    ]);
    const ok = printReport({
      title: isFake ? '假写卡消费明细表' : '异常消费明细表',
      subtitle: `数据源 ${isFake ? 'XF_ConsumeFake' : `XF_ConsumeCleanup（${filters.includesCleaned ? '含已清理' : '不含已清理'}）`}　统计区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}`,
      printedBy,
      columns: [
        { title: '记录号' },
        { title: '卡号' },
        { title: '人员编号' },
        { title: '姓名' },
        { title: '部门' },
        { title: '消费时间' },
        { title: '金额', align: 'right' },
        { title: '份数', align: 'right' },
        { title: '商品号' },
        { title: '机号' },
        { title: '类型' },
        isFake ? { title: '匹配时间' } : { title: '备注' },
      ],
      rows,
      summaryRow: ['合计', '', '', '', '', '', money(summary?.fund), intText(summary?.copy), '', '', `笔数 ${intText(summary?.cnt)}`, ''],
      landscape: true,
      note: '本报表为系统输出，不作为原始凭证；原文报文需在页面“查看原文”中查阅',
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="异常消费记录明细表"
        description={
          '两个页签：异常消费（XF_ConsumeCleanup，默认不含已清理 Data_Type=81）与假写卡（XF_ConsumeFake）\n' +
          '数据源本身即异常容器，不加子系统与类型过滤；卡号无主记录标“无主”，处置动作（转冲正/标记忽略）请到“异常与冲正”处理'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, pageSize, sort, tab)}>
              刷新
            </Button>
            <Button icon={<PrinterOutlined />} onClick={handlePrint}>
              打印
            </Button>
            <Button type="primary" icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={onExport}>
              导出当前页签
            </Button>
          </Space>
        }
      />

      <Tabs
        activeKey={tab}
        onChange={(key) => {
          const next = key as Tab;
          setTab(next);
          setSort('');
          setPage(1);
        }}
        items={[
          { key: 'cleanup', label: '异常消费' },
          { key: 'fake', label: '假写卡' },
        ]}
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
          <Input
            allowClear
            style={{ width: 210 }}
            prefix={<SearchOutlined />}
            placeholder="卡号 / 工号 / 姓名"
            value={filters.keyword}
            onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
            onPressEnter={() => void load(1, pageSize, sort, tab)}
          />
          <ConsumeDeptSelect
            value={filters.deptId}
            onChange={(deptId, deptNo) => setFilters((prev) => ({ ...prev, deptId, deptNo }))}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 165 }}
            placeholder="机号 / 机名"
            value={filters.mocNo || undefined}
            onChange={(value) => setFilters((prev) => ({ ...prev, mocNo: value ?? '' }))}
            options={mocs.map((item) => ({
              value: item.mocNo,
              label: `${item.mocNo}${item.mocName ? ` ${item.mocName}` : ''}`,
            }))}
          />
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
          {!isFake ? (
            <Checkbox
              checked={filters.includesCleaned}
              onChange={(event) => setFilters((prev) => ({ ...prev, includesCleaned: event.target.checked }))}
            >
              包含已清理（81）
            </Checkbox>
          ) : null}
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load(1, pageSize, sort, tab)}>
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
            { label: '记录数', value: intText(summary?.cnt) },
            { label: '金额合计', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund)}</span> },
            { label: '份数合计', value: intText(summary?.copy) },
            { label: '当前页签', value: isFake ? '假写卡（XF_ConsumeFake）' : '异常消费（XF_ConsumeCleanup）' },
          ]}
        />
        <Table<ConsumeReportRow>
          rowKey="idKey"
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<ConsumeReportRow>}
          dataSource={data?.items ?? []}
          scroll={{ x: 1700 }}
          locale={{ emptyText: emptyText(isFake ? '所选范围内没有假写卡记录' : '所选范围内没有异常消费记录') }}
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
        open={rawOpen}
        title={rawSource === 'fake' ? '假写卡原始记录' : '异常消费原始记录'}
        width={760}
        onClose={() => setRawOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button
              icon={<ExportOutlined />}
              onClick={() => {
                setRawOpen(false);
                navigate('/consume/reversal');
              }}
            >
              到异常与冲正处置
            </Button>
          </Space>
        }
      >
        {rawRow ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="记录号">{rawRow.idKey}</Descriptions.Item>
              <Descriptions.Item label="卡号">{rawRow.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {rawRow.personName || '-'}（{rawRow.personNo || '-'}）
              </Descriptions.Item>
              <Descriptions.Item label="消费时间">{formatTime(rawRow.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="金额">
                <span style={fundStyle(rawRow.fund)}>{money(rawRow.fund)}</span>
              </Descriptions.Item>
              <Descriptions.Item label="类型">
                <DataTypeTag value={rawRow.dataType} />
              </Descriptions.Item>
            </Descriptions>

            <Typography.Text strong>{rawSource === 'fake' ? 'XF_ConsumeFake 全字段原文' : 'XF_ConsumeCleanup 全字段原文'}</Typography.Text>
            <Table<{ key: string; value: string }>
              rowKey="key"
              size="small"
              loading={rawLoading}
              dataSource={rawFields}
              pagination={false}
              locale={{ emptyText: emptyText('暂无字段数据') }}
              columns={[
                { title: '字段', dataIndex: 'key', width: 190 },
                {
                  title: '原文值',
                  dataIndex: 'value',
                  render: (value: string) => (
                    <span style={{ fontFamily: 'Consolas, Monaco, monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                      {value || '—'}
                    </span>
                  ),
                },
              ]}
            />
            <Typography.Text type="secondary">
              原文按数据库原样展示，不做换行美化；本页只读，不提供清理或忽略动作（请到业务处理中操作并留痕）。
            </Typography.Text>
          </Space>
        ) : null}
      </Drawer>

      {jobModal}
    </div>
  );
}
