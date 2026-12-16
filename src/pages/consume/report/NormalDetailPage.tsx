import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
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
import { DownloadOutlined, PrinterOutlined, ProfileOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchRepasts, fetchTerminalOptions, fetchWares } from '@/services/consume';
import { exportNormalReport, fetchNormalDetails, fetchNormalReport } from '@/services/consume-report';
import type { ConsumeFlowDetailRow } from '@/types/consume-biz';
import type { ConsumeReportPage, ConsumeReportQuery, ConsumeReportRow } from '@/types/consume-report';
import {
  ConsumeDeptSelect,
  ConsumePageHeader,
  formatTime,
  intText,
  money,
} from '../shared';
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
  urlNumber,
  urlRange,
  urlText,
  useColumnVisibility,
  useReportExport,
} from './reportShared';

/**
 * 900231 正常消费明细表（/consume/report/normal）。
 *
 * 口径：Data_Type NOT BETWEEN 1 AND 4（含 0 正常消费与 7 未结算时长），固定过滤 System_No='SF'。
 * 只读；行双击下钻菜品明细（需 consume:report:drive），导出需 consume:report:export。
 * 时间跨度上限 92 天、不早于结算日前 12 个月（后端校验并返回 40001）。
 */
type Filters = {
  range: [Dayjs, Dayjs] | null;
  timeMode: 'consume' | 'download';
  keyword: string;
  deptId: number | null;
  deptNo?: string;
  mocNo: string;
  repastNos: string[];
  wareId?: number;
  fundMin?: number;
  fundMax?: number;
  dataTypes: number[];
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
    wareId: undefined,
    fundMin: undefined,
    fundMax: undefined,
    dataTypes: [],
  };
}

function initialFilters(): Filters {
  const url = readUrlParams();
  const repast = urlText(url, 'repastNo') || urlText(url, 'repastNos');
  const types = (urlText(url, 'dataTypes') || urlText(url, 'dataType') || '')
    .split(',')
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item));
  return {
    range: urlRange(url) ?? todayRange(),
    timeMode: 'consume',
    keyword: urlText(url, 'keyword') ?? '',
    deptId: urlNumber(url, 'deptId') ?? null,
    deptNo: urlText(url, 'deptNo'),
    mocNo: urlText(url, 'mocNo') ?? '',
    repastNos: repast ? repast.split(',').filter(Boolean) : [],
    wareId: urlNumber(url, 'wareId'),
    dataTypes: types,
  };
}

/** 正常消费口径内可能的 Data_Type：0 正常消费、7 未结算时长（其余 1..4 已被固定过滤排除） */
const NORMAL_TYPE_OPTIONS = [
  { value: 0, label: '0 正常消费' },
  { value: 7, label: '7 未结算时长' },
];

export default function NormalDetailPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const canDrive = has('consume:report:drive');
  const canExport = has('consume:report:export');
  const printedBy = user?.displayName || user?.userName;

  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumeReportPage | null>(null);
  const [loading, setLoading] = useState(false);

  const [repasts, setRepasts] = useState<Array<{ repastNo: string; repastName: string }>>([]);
  const [mocs, setMocs] = useState<Array<{ mocNo: string; mocName?: string | null }>>([]);
  const [wares, setWares] = useState<Array<{ wareId: number; wareNo?: string | null; wareName?: string | null }>>([]);
  const [wareLoading, setWareLoading] = useState(false);

  const [drillOpen, setDrillOpen] = useState(false);
  const [drillRow, setDrillRow] = useState<ConsumeReportRow | null>(null);
  const [drillItems, setDrillItems] = useState<ConsumeFlowDetailRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);

  const columnsCfg = useColumnVisibility('consume:report:normal:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeReportQuery>(
    () => ({
      ...rangeStrings(filters.range),
      timeMode: filters.timeMode,
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      wareId: filters.wareId,
      fundMin: filters.fundMin,
      fundMax: filters.fundMax,
      dataTypes: filters.dataTypes.length ? filters.dataTypes.join(',') : undefined,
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

  const searchWares = useCallback((keyword: string) => {
    setWareLoading(true);
    fetchWares({ systemNo: 'SF', keyword: keyword || undefined, page: 1, pageSize: 50 })
      .then((res) => setWares(res.items ?? []))
      .catch(() => setWares([]))
      .finally(() => setWareLoading(false));
  }, []);

  useEffect(() => {
    if (filters.wareId) searchWares('');
  }, [filters.wareId, searchWares]);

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
        const result = await fetchNormalReport({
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
    // 条件变化回到第一页；分页/排序由表格回调主动触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const openDrill = useCallback(
    async (row: ConsumeReportRow) => {
      if (!canDrive) {
        message.warning('无下钻权限（consume:report:drive），请联系管理员授权');
        return;
      }
      setDrillRow(row);
      setDrillOpen(true);
      setDrillLoading(true);
      try {
        const res = await fetchNormalDetails(row.idKey);
        setDrillItems(res.items ?? []);
      } catch (error) {
        message.error((error as Error).message);
        setDrillItems([]);
      } finally {
        setDrillLoading(false);
      }
    },
    [canDrive, message],
  );

  const onExport = useCallback(() => {
    if (!canExport) {
      message.warning('无导出权限（consume:report:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportNormalReport({ ...query, sort: sort || undefined }));
  }, [canExport, message, query, runExport, sort]);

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
      title: '机号 / 机名',
      width: 150,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.mocNo || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>{row.mocName || '-'}</span>
        </Space>
      ),
    },
    {
      colKey: 'repast',
      key: 'repast',
      title: '餐别',
      width: 100,
      render: (_, row) => row.repastName || row.repastNo || '-',
    },
    {
      colKey: 'modeName',
      key: 'modeName',
      title: '模式',
      width: 90,
      render: (_, row) => <Tag>{row.modeName || row.consumeMode || '-'}</Tag>,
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
        <span style={{ ...fundStyle(value), fontVariantNumeric: 'tabular-nums' }}>{money(value)}</span>
      ),
    },
    { colKey: 'copy', key: 'copy', title: '份数', dataIndex: 'copy', width: 80, align: 'right', render: (v: number) => intText(v) },
    { colKey: 'timeLen', key: 'timeLen', title: '时长(分)', dataIndex: 'timeLen', width: 88, align: 'right', render: (v: number) => intText(v) },
    { colKey: 'capacity', key: 'capacity', title: '用量', dataIndex: 'capacity', width: 90, align: 'right', render: (v: number) => (v ? intText(v) : '—') },
    { colKey: 'cardBalance', key: 'cardBalance', title: '卡余额', dataIndex: 'cardBalance', width: 110, align: 'right', render: (v: number) => money(v) },
    {
      colKey: 'dataType',
      key: 'dataType',
      title: (
        <Tooltip title="正常消费口径：除手工补消费、各类纠错之外的全部消费（含 7 未结算时长）">
          <span style={{ cursor: 'help' }}>类型</span>
        </Tooltip>
      ),
      width: 110,
      render: (_, row) => <DataTypeTag value={row.dataType} />,
    },
    {
      colKey: 'downloadTime',
      key: 'downloadTime',
      title: '上传时间',
      dataIndex: 'downloadTime',
      width: 160,
      render: (value?: string | null) => formatTime(value),
    },
    {
      colKey: 'action',
      key: 'action',
      title: '操作',
      width: 96,
      fixed: 'right',
      render: (_, row) => (
        <Tooltip title={canDrive ? '查看菜品明细' : '无下钻权限（consume:report:drive）'}>
          <Button
            type="link"
            size="small"
            icon={<ProfileOutlined />}
            disabled={!canDrive}
            onClick={(event) => {
              event.stopPropagation();
              void openDrill(row);
            }}
          >
            明细
          </Button>
        </Tooltip>
      ),
    },
  ];

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsCfg.hidden, sort, canDrive],
  );

  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: typeof col.title === 'string' ? col.title : col.colKey })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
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
    void load(nextPage, nextSize, nextSort);
  };

  const handlePrint = () => {
    if (!data || data.items.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const printCols = [
      { title: '流水号', align: 'left' as const },
      { title: '消费时间', align: 'left' as const },
      { title: '人员编号', align: 'left' as const },
      { title: '姓名', align: 'left' as const },
      { title: '部门', align: 'left' as const },
      { title: '卡号', align: 'left' as const },
      { title: '机号', align: 'left' as const },
      { title: '餐别', align: 'left' as const },
      { title: '模式', align: 'left' as const },
      { title: '金额', align: 'right' as const },
      { title: '份数', align: 'right' as const },
      { title: '类型', align: 'left' as const },
    ];
    const rows = data.items.map((row) => [
      String(row.idKey),
      formatTime(row.consumeTime),
      row.personNo || '',
      row.personName || '',
      row.deptName || '',
      row.cardNo || '',
      row.mocNo || '',
      row.repastName || row.repastNo || '',
      row.modeName || '',
      money(row.fund),
      intText(row.copy),
      row.dataTypeName || '',
    ]);
    const ok = printReport({
      title: '正常消费明细表',
      subtitle: `统计区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}　${filters.timeMode === 'download' ? '按上传时间' : '按消费时间'}`,
      printedBy,
      columns: printCols,
      rows,
      summaryRow: ['合计', '', '', '', '', '', '', '', '', money(summary?.fund), intText(summary?.copy), `笔数 ${intText(summary?.cnt)}`],
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="正常消费明细表"
        description={
          '一行一笔正常消费流水：口径为除手工补消费、各类纠错外的全部消费（Data_Type NOT BETWEEN 1 AND 4，含 7 未结算时长）\n' +
          '固定过滤售饭子系统与未删除人员；支持菜品明细下钻、CSV 导出（≤5 万行同步，超出转后台任务）与浏览器打印'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, pageSize, sort)}>
              刷新
            </Button>
            <Button icon={<PrinterOutlined />} onClick={handlePrint}>
              打印
            </Button>
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              loading={exporting}
              disabled={!canExport}
              onClick={onExport}
            >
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
            onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null, deptNo: prev.deptNo }))}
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
            style={{ width: 210 }}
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
            style={{ width: 165 }}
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
            style={{ minWidth: 170, maxWidth: 260 }}
            placeholder="餐别（多选）"
            value={filters.repastNos}
            onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
            options={repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
          />
          <Select
            allowClear
            showSearch
            filterOption={false}
            loading={wareLoading}
            style={{ width: 185 }}
            placeholder="商品（名称/拼音）"
            value={filters.wareId}
            onSearch={searchWares}
            onChange={(value) => setFilters((prev) => ({ ...prev, wareId: value ?? undefined }))}
            options={wares.map((item) => ({
              value: item.wareId,
              label: `${item.wareNo ? `${item.wareNo} ` : ''}${item.wareName || ''}`,
            }))}
          />
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 160 }}
            placeholder="类型（默认全部正常口径）"
            value={filters.dataTypes}
            onChange={(value) => setFilters((prev) => ({ ...prev, dataTypes: value }))}
            options={NORMAL_TYPE_OPTIONS}
          />
          <InputNumber
            style={{ width: 104 }}
            min={0}
            precision={2}
            placeholder="金额≥"
            value={filters.fundMin}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundMin: value ?? undefined }))}
          />
          <InputNumber
            style={{ width: 104 }}
            min={0}
            precision={2}
            placeholder="金额≤"
            value={filters.fundMax}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundMax: value ?? undefined }))}
          />
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load(1, pageSize, sort)}>
            查询
          </Button>
          <Button
            onClick={() => {
              setSort('');
              setFilters(defaultFilters());
            }}
          >
            重置
          </Button>
          <ColumnSetting
            options={columnOptions}
            hidden={columnsCfg.hidden}
            onChange={columnsCfg.toggle}
            onReset={columnsCfg.reset}
          />
        </Space>
        {filters.timeMode === 'download' ? (
          <div style={{ marginTop: 10 }}>
            <Tag color="warning">当前按上传时间统计，与账务口径可能不一致</Tag>
          </div>
        ) : null}
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '笔数', value: intText(summary?.cnt) },
            { label: '金额净额', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund)}</span> },
            { label: '正数合计', value: money(summary?.posFund) },
            { label: '负数合计', value: <span style={fundStyle(summary?.negFund)}>{money(summary?.negFund)}</span> },
            { label: '份数合计', value: intText(summary?.copy) },
            { label: '时长合计(分)', value: intText(summary?.timeLen) },
          ]}
        />
        <Table<ConsumeReportRow>
          rowKey="idKey"
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<ConsumeReportRow>}
          dataSource={data?.items ?? []}
          scroll={{ x: 1560 }}
          locale={{ emptyText: emptyText('所选范围内没有正常消费记录，请调整时间或筛选条件') }}
          onChange={handleTableChange}
          onRow={(row) => ({
            onDoubleClick: () => void openDrill(row),
            style: { cursor: canDrive ? 'pointer' : 'default' },
          })}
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
        open={drillOpen}
        title="菜品明细"
        width={760}
        onClose={() => setDrillOpen(false)}
        destroyOnClose
      >
        {drillRow ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="流水号">{drillRow.idKey}</Descriptions.Item>
              <Descriptions.Item label="消费时间">{formatTime(drillRow.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {drillRow.personName || '-'}（{drillRow.personNo || '-'}）
              </Descriptions.Item>
              <Descriptions.Item label="部门">{drillRow.deptName || '-'}</Descriptions.Item>
              <Descriptions.Item label="卡号">{drillRow.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="机号 / 机名">
                {drillRow.mocNo || '-'} / {drillRow.mocName || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="餐别">{drillRow.repastName || drillRow.repastNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="金额">{money(drillRow.fund)}</Descriptions.Item>
            </Descriptions>
            <Table<ConsumeFlowDetailRow>
              rowKey={(row) => `${row.detailId ?? row.wareId ?? Math.random()}`}
              size="small"
              loading={drillLoading}
              dataSource={drillItems}
              pagination={false}
              locale={{ emptyText: emptyText('该笔没有菜品消费（主表无菜品且无子表明细）') }}
              columns={[
                { title: '菜品编号', dataIndex: 'wareNo', width: 110, render: (v: string) => v || '-' },
                { title: '菜品名称', dataIndex: 'wareName', render: (v: string) => v || '-' },
                { title: '份数', dataIndex: 'wareCopies', width: 78, align: 'right' },
                { title: '单价', dataIndex: 'warePrice', width: 90, align: 'right', render: (v: number) => money(v) },
                { title: '金额', dataIndex: 'wareFunds', width: 96, align: 'right', render: (v: number) => money(v) },
                { title: '备注', dataIndex: 'remark', render: (v: string) => v || '-' },
              ]}
            />
            <Typography.Text type="secondary">
              菜品明细来自 XF_ConsumeDetail（只读）；若子表无明细但主表有菜品（Ware_ID &gt; 0），按主表菜品显示为一条明细。主表金额与明细金额不一致时以主表为准，差额请在业务处理中核对。
            </Typography.Text>
          </Space>
        ) : null}
      </Drawer>

      {jobModal}
    </div>
  );
}
