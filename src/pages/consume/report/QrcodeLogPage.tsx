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
import { DownloadOutlined, EyeOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchTerminalOptions } from '@/services/consume';
import { exportQrcodeLog, fetchQrcodeLogDetail, fetchQrcodeLogs } from '@/services/consume-report';
import type { ConsumeReportPage, ConsumeReportQuery, ConsumeReportRow } from '@/types/consume-report';
import { ConsumeDeptSelect, ConsumePageHeader, formatTime, money } from '../shared';
import {
  ColumnSetting,
  PAY_STATE_META,
  PayStateTag,
  ReportStatBar,
  dateRangePresets,
  emptyText,
  fundStyle,
  lastDaysRange,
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
 * 900235 二维码支付日志（/consume/report/qrcode-log）。
 *
 * 两个页签共用 XF_PayRecord：
 *   交易明细 —— 谁、何时、多少钱、支付状态（成功/失败/超时/未连接徽标）；
 *   请求日志 —— 技术视角，查看发给支付平台的请求与返回报文（默认近 7 天，支持仅看失败/未连接）。
 * recv_info 列表默认截断 200 字；完整报文与导出全文需 consume:report:drive。
 * 不查 XF_PayRecordTemp（处理中记录状态未定，纳入会重复统计金额）。
 */
type Tab = 'trade' | 'log';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  keyword: string;
  deptId: number | null;
  deptNo?: string;
  mocNo: string;
  payStates: number[];
  onlyFailed: boolean;
  onlyNotConnected: boolean;
  fundMin?: number;
  fundMax?: number;
};

function baseFilters(range: [Dayjs, Dayjs]): Filters {
  return {
    range,
    keyword: '',
    deptId: null,
    deptNo: undefined,
    mocNo: '',
    payStates: [],
    onlyFailed: false,
    onlyNotConnected: false,
    fundMin: undefined,
    fundMax: undefined,
  };
}

function initialTradeFilters(): Filters {
  const url = readUrlParams();
  const state = urlText(url, 'payState');
  return {
    ...baseFilters(urlRange(url) ?? todayRange()),
    keyword: urlText(url, 'keyword') ?? '',
    deptNo: urlText(url, 'deptNo'),
    mocNo: urlText(url, 'mocNo') ?? '',
    payStates: state ? state.split(',').map((item) => Number(item)).filter((item) => Number.isFinite(item)) : [],
  };
}

function initialLogFilters(): Filters {
  const url = readUrlParams();
  const range = urlRange(url);
  return {
    ...baseFilters(range ?? lastDaysRange(7)),
    mocNo: urlText(url, 'mocNo') ?? '',
  };
}

export default function QrcodeLogPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const canDrive = has('consume:report:drive');
  const canExport = has('consume:report:export');
  const printedBy = user?.displayName || user?.userName;

  const [tab, setTab] = useState<Tab>('trade');
  const [filtersByTab, setFiltersByTab] = useState<Record<Tab, Filters>>(() => ({
    trade: initialTradeFilters(),
    log: initialLogFilters(),
  }));
  const [fullRecv, setFullRecv] = useState(false);
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumeReportPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [mocs, setMocs] = useState<Array<{ mocNo: string; mocName?: string | null }>>([]);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<ConsumeReportRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const columnsCfg = useColumnVisibility(`consume:report:qrcodeLog:${tab}:columns`);
  const { exporting, runExport, jobModal } = useReportExport();

  const filters = filtersByTab[tab];
  const patch = useCallback(
    (partial: Partial<Filters>) => {
      setFiltersByTab((prev) => ({ ...prev, [tab]: { ...prev[tab], ...partial } }));
    },
    [tab],
  );

  const query = useMemo<ConsumeReportQuery>(
    () => ({
      ...rangeStrings(filters.range),
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      payState: filters.payStates.length ? filters.payStates.join(',') : undefined,
      onlyFailed: tab === 'log' ? filters.onlyFailed : undefined,
      onlyNotConnected: tab === 'log' ? filters.onlyNotConnected : undefined,
      fundMin: filters.fundMin,
      fundMax: filters.fundMax,
    }),
    [filters, tab],
  );

  useEffect(() => {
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
        const result = await fetchQrcodeLogs({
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
  }, [query, tab]);

  const openDetail = useCallback(
    async (row: ConsumeReportRow) => {
      if (!canDrive) {
        message.warning('无下钻权限（consume:report:drive），无法查看完整返回信息');
        return;
      }
      setDetailRow(row);
      setDetailOpen(true);
      setDetailLoading(true);
      try {
        const result = await fetchQrcodeLogDetail(row.idKey);
        setDetailRow(result);
      } catch (error) {
        message.error((error as Error).message);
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
    const full = canDrive && fullRecv;
    if (full) {
      message.info('导出将包含完整返回信息，文件名会标注“含敏感信息”，并写入导出留痕');
    }
    void runExport(() => exportQrcodeLog({ ...query, fullRecv: full, sort: sort || undefined }));
  }, [canDrive, canExport, fullRecv, message, query, runExport, sort]);

  const isTrade = tab === 'trade';

  const tradeColumns: Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }> = [
    {
      colKey: 'consumeTime',
      key: 'consumeTime',
      title: '交易时间',
      dataIndex: 'consumeTime',
      width: 156,
      fixed: 'left',
      render: (value: string) => formatTime(value),
    },
    {
      colKey: 'person',
      key: 'person',
      title: '人员',
      width: 138,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>{row.personNo || '-'}</span>
        </Space>
      ),
    },
    { colKey: 'cardNo', key: 'cardNo', title: '卡号（脱敏）', dataIndex: 'cardNo', width: 124 },
    {
      colKey: 'orderId',
      key: 'orderId',
      title: '订单号',
      dataIndex: 'orderId',
      width: 190,
      render: (value?: string | null) => value || '-',
    },
    {
      colKey: 'fund',
      key: 'fund',
      title: '金额',
      dataIndex: 'fund',
      width: 104,
      align: 'right',
      sorter: true,
      sortOrder: sort === 'fund_desc' ? 'descend' : sort === 'fund_asc' ? 'ascend' : null,
      render: (value: number) => <span style={{ ...fundStyle(value), fontVariantNumeric: 'tabular-nums' }}>{money(value)}</span>,
    },
    {
      colKey: 'subsidyFund',
      key: 'subsidyFund',
      title: '补贴',
      dataIndex: 'subsidyFund',
      width: 96,
      align: 'right',
      render: (value: number) => money(value),
    },
    {
      colKey: 'payState',
      key: 'payState',
      title: '支付状态',
      width: 138,
      render: (_, row) => <PayStateTag value={row.payState} label={row.payStateName} />,
    },
    {
      colKey: 'moc',
      key: 'moc',
      title: '机号 / 机名',
      width: 148,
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
      width: 96,
      render: (_, row) => row.repastName || row.repastNo || '-',
    },
    {
      colKey: 'wareId',
      key: 'wareId',
      title: '商品',
      dataIndex: 'wareId',
      width: 92,
      render: (value?: string | number | null) => value || '-',
    },
    {
      colKey: 'payType',
      key: 'payType',
      title: '支付类型',
      dataIndex: 'payType',
      width: 104,
      render: (value?: string | null) => value || '-',
    },
    {
      colKey: 'action',
      key: 'action',
      title: '操作',
      width: 90,
      fixed: 'right',
      render: (_, row) => (
        <Tooltip title={canDrive ? '订单全字段与返回信息全文' : '无下钻权限（consume:report:drive）'}>
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            disabled={!canDrive}
            onClick={(event) => {
              event.stopPropagation();
              void openDetail(row);
            }}
          >
            详情
          </Button>
        </Tooltip>
      ),
    },
  ];

  const logColumns: Array<ColumnsType<ConsumeReportRow>[number] & { colKey: string }> = [
    {
      colKey: 'consumeTime',
      key: 'consumeTime',
      title: '时间',
      dataIndex: 'consumeTime',
      width: 156,
      fixed: 'left',
      render: (value: string) => formatTime(value),
    },
    {
      colKey: 'orderId',
      key: 'orderId',
      title: '订单号',
      dataIndex: 'orderId',
      width: 190,
      render: (value?: string | null) => value || '-',
    },
    {
      colKey: 'payState',
      key: 'payState',
      title: '支付状态',
      width: 138,
      render: (_, row) => <PayStateTag value={row.payState} label={row.payStateName} />,
    },
    {
      colKey: 'recvInfo',
      key: 'recvInfo',
      title: '返回信息（截断显示，点击看全文）',
      dataIndex: 'recvInfo',
      width: 460,
      render: (value?: string | null, row?: ConsumeReportRow) => {
        if (!value) return <span style={{ color: '#8c8c8c' }}>（无返回信息）</span>;
        return (
          <Tooltip title={value.length > 200 ? `${value.slice(0, 200)}…` : value}>
            <span
              style={{
                display: 'inline-block',
                maxWidth: 430,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                verticalAlign: 'bottom',
                fontFamily: 'Consolas, Monaco, monospace',
                cursor: canDrive ? 'pointer' : 'default',
              }}
              onClick={(event) => {
                if (!canDrive) return;
                event.stopPropagation();
                if (row) void openDetail(row);
              }}
            >
              {value.slice(0, 200)}
            </span>
          </Tooltip>
        );
      },
    },
    {
      colKey: 'recvLength',
      key: 'recvLength',
      title: '返回长度',
      dataIndex: 'recvLength',
      width: 90,
      align: 'right',
      render: (value?: number | null) => (value === null || value === undefined ? '-' : `${value} 字`),
    },
    {
      colKey: 'moc',
      key: 'moc',
      title: '机号 / 机名',
      width: 148,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.mocNo || '-'}</span>
          <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)' }}>{row.mocName || '-'}</span>
        </Space>
      ),
    },
    {
      colKey: 'action',
      key: 'action',
      title: '操作',
      width: 104,
      fixed: 'right',
      render: (_, row) => (
        <Tooltip title={canDrive ? '查看返回信息全文' : '无下钻权限（consume:report:drive）'}>
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            disabled={!canDrive}
            onClick={(event) => {
              event.stopPropagation();
              void openDetail(row);
            }}
          >
            查看全文
          </Button>
        </Tooltip>
      ),
    },
  ];

  const allColumns = isTrade ? tradeColumns : logColumns;
  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsCfg.hidden, isTrade, sort, canDrive],
  );
  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: typeof col.title === 'string' ? col.title : col.colKey })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTrade],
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
    if (isTrade) {
      const rows = data.items.map((row) => [
        formatTime(row.consumeTime),
        row.personNo || '',
        row.personName || '',
        row.cardNo || '',
        row.orderId || '',
        money(row.fund),
        money(row.subsidyFund),
        row.payStateName || '-',
        row.mocNo || '',
        row.repastName || '',
        row.payType || '',
      ]);
      const ok = printReport({
        title: '二维码支付交易明细',
        subtitle: `统计区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}　数据源 XF_PayRecord`,
        printedBy,
        columns: [
          { title: '交易时间' },
          { title: '人员编号' },
          { title: '姓名' },
          { title: '卡号' },
          { title: '订单号' },
          { title: '金额', align: 'right' },
          { title: '补贴', align: 'right' },
          { title: '支付状态' },
          { title: '机号' },
          { title: '餐别' },
          { title: '支付类型' },
        ],
        rows,
        summaryRow: ['合计', '', '', '', '', money(summary?.fund), '', `笔数 ${summary?.cnt ?? 0}`, '', '', ''],
        landscape: true,
        note: '打印件不含返回信息全文，敏感报文请勿随表外传',
      });
      if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
      return;
    }
    const rows = data.items.map((row) => [
      formatTime(row.consumeTime),
      row.orderId || '',
      row.payStateName || '-',
      (row.recvInfo || '').slice(0, 200),
      row.recvLength === null || row.recvLength === undefined ? '' : `${row.recvLength} 字`,
      row.mocNo || '',
    ]);
    const ok = printReport({
      title: '二维码支付请求日志',
      subtitle: `统计区间 ${filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'} 至 ${filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss') ?? '-'}　返回信息截断 200 字`,
      printedBy,
      columns: [
        { title: '时间' },
        { title: '订单号' },
        { title: '支付状态' },
        { title: '返回信息（截断 200 字）' },
        { title: '返回长度', align: 'right' },
        { title: '机号' },
      ],
      rows,
      landscape: true,
      note: '打印件含支付平台返回信息（截断），请按内部资料管理',
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="二维码支付日志"
        description={
          '交易明细与请求日志两个页签均取自 XF_PayRecord（不含临时表 XF_PayRecordTemp，避免处理中记录重复计入金额）\n' +
          '返回信息列表截断 200 字；完整报文查看与导出全文需下钻权限 consume:report:drive，导出全文会标注“含敏感信息”并留痕'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, pageSize, sort)}>
              刷新
            </Button>
            <Button icon={<PrinterOutlined />} onClick={handlePrint}>
              打印
            </Button>
            <Tooltip title={!canDrive && fullRecv ? '无下钻权限不能导出全文' : undefined}>
              <Button type="primary" icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={onExport}>
                导出当前页签
              </Button>
            </Tooltip>
          </Space>
        }
      />

      <Tabs
        activeKey={tab}
        onChange={(key) => {
          setTab(key as Tab);
          setSort('');
          setPage(1);
        }}
        items={[
          { key: 'trade', label: '交易明细' },
          { key: 'log', label: '请求日志' },
        ]}
        tabBarExtraContent={
          <Space>
            <Checkbox
              checked={canDrive && fullRecv}
              disabled={!canDrive}
              onChange={(event) => setFullRecv(event.target.checked)}
            >
              导出包含完整返回信息（需下钻权限）
            </Checkbox>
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
            onChange={(value) => patch({ range: value as [Dayjs, Dayjs] | null })}
          />
          <Input
            allowClear
            style={{ width: 210 }}
            prefix={<SearchOutlined />}
            placeholder="卡号 / 工号 / 姓名 / 订单号"
            value={filters.keyword}
            onChange={(event) => patch({ keyword: event.target.value })}
            onPressEnter={() => void load(1, pageSize, sort)}
          />
          <ConsumeDeptSelect
            value={filters.deptId}
            onChange={(deptId, deptNo) => patch({ deptId, deptNo })}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 160 }}
            placeholder="机号 / 机名"
            value={filters.mocNo || undefined}
            onChange={(value) => patch({ mocNo: value ?? '' })}
            options={mocs.map((item) => ({
              value: item.mocNo,
              label: `${item.mocNo}${item.mocName ? ` ${item.mocName}` : ''}`,
            }))}
          />
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 190, maxWidth: 300 }}
            placeholder="支付状态（多选）"
            value={filters.payStates}
            onChange={(value) => patch({ payStates: value })}
            options={Object.entries(PAY_STATE_META).map(([value, meta]) => ({
              value: Number(value),
              label: `${value} ${meta.text}`,
            }))}
          />
          <InputNumber
            style={{ width: 100 }}
            min={0}
            precision={2}
            placeholder="金额≥"
            value={filters.fundMin}
            onChange={(value) => patch({ fundMin: value ?? undefined })}
          />
          <InputNumber
            style={{ width: 100 }}
            min={0}
            precision={2}
            placeholder="金额≤"
            value={filters.fundMax}
            onChange={(value) => patch({ fundMax: value ?? undefined })}
          />
          {!isTrade ? (
            <>
              <Checkbox checked={filters.onlyFailed} onChange={(event) => patch({ onlyFailed: event.target.checked })}>
                仅看失败
              </Checkbox>
              <Checkbox
                checked={filters.onlyNotConnected}
                onChange={(event) => patch({ onlyNotConnected: event.target.checked })}
              >
                仅看未连接
              </Checkbox>
            </>
          ) : null}
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load(1, pageSize, sort)}>
            查询
          </Button>
          <Button onClick={() => setFiltersByTab((prev) => ({ ...prev, [tab]: baseFilters(isTrade ? todayRange() : lastDaysRange(7)) }))}>
            重置
          </Button>
          <ColumnSetting
            options={columnOptions}
            hidden={columnsCfg.hidden}
            onChange={columnsCfg.toggle}
            onReset={columnsCfg.reset}
          />
        </Space>
        {!isTrade ? (
          <div style={{ marginTop: 8 }}>
            <Typography.Text type="secondary">
              请求日志默认显示近 7 天，避免全量扫描；需要排查更早记录时请调整时间范围（最长 92 天）。
            </Typography.Text>
          </div>
        ) : null}
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '笔数', value: String(summary?.cnt ?? 0) },
            { label: '金额合计', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund)}</span> },
            { label: '正数合计', value: money(summary?.posFund) },
            {
              label: '当前页签',
              value: isTrade ? '交易明细' : '请求日志',
            },
          ]}
        />
        <Table<ConsumeReportRow>
          rowKey="idKey"
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<ConsumeReportRow>}
          dataSource={data?.items ?? []}
          scroll={{ x: isTrade ? 1560 : 1250 }}
          locale={{ emptyText: emptyText(isTrade ? '所选范围内没有二维码支付交易' : '所选范围内没有请求日志') }}
          onChange={handleTableChange}
          onRow={(row) => ({
            onDoubleClick: () => void openDetail(row),
            style: { cursor: 'default' },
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
        open={detailOpen}
        title={isTrade ? '支付交易详情' : '请求日志全文'}
        width={760}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailRow ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="记录号">{detailRow.idKey}</Descriptions.Item>
              <Descriptions.Item label="交易时间">{formatTime(detailRow.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {detailRow.personName || '-'}（{detailRow.personNo || '-'}）
              </Descriptions.Item>
              <Descriptions.Item label="卡号（脱敏）">{detailRow.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="订单号" span={2}>
                {detailRow.orderId || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="金额">
                <span style={fundStyle(detailRow.fund)}>{money(detailRow.fund)}</span>
              </Descriptions.Item>
              <Descriptions.Item label="补贴金额">{money(detailRow.subsidyFund)}</Descriptions.Item>
              <Descriptions.Item label="支付状态">
                <PayStateTag value={detailRow.payState} label={detailRow.payStateName} />
              </Descriptions.Item>
              <Descriptions.Item label="支付类型">{detailRow.payType || '-'}</Descriptions.Item>
              <Descriptions.Item label="机号 / 机名">
                {detailRow.mocNo || '-'} / {detailRow.mocName || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="餐别 / 商品">
                {detailRow.repastName || detailRow.repastNo || '-'} / {detailRow.wareId || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="付款码" span={2}>
                <span style={{ fontFamily: 'Consolas, Monaco, monospace', wordBreak: 'break-all' }}>{detailRow.barCode || '-'}</span>
              </Descriptions.Item>
            </Descriptions>

            <Space>
              <Typography.Text strong>支付平台返回信息（recv_info 全文）</Typography.Text>
              <Tag color="orange">含敏感信息，请勿外传</Tag>
            </Space>
            <div
              style={{
                padding: 12,
                borderRadius: 6,
                background: '#0b1220',
                color: '#c9d6e8',
                fontFamily: 'Consolas, Monaco, monospace',
                fontSize: 12,
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                minHeight: 120,
                opacity: detailLoading ? 0.5 : 1,
              }}
            >
              {detailRow.recvInfo || '（该笔没有返回信息）'}
            </div>
            <Typography.Text type="secondary">
              返回信息按数据库原样展示，不做换行美化；导出全文（勾选“包含完整返回信息”）将写入操作留痕。
            </Typography.Text>
          </Space>
        ) : null}
      </Drawer>

      {jobModal}
    </div>
  );
}
