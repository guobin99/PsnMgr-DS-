import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Drawer,
  Input,
  Progress,
  Select,
  Space,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchWareTypeOptions } from '@/services/consume';
import {
  exportWareSummary,
  fetchMocSummaryOptions,
  fetchWareDetail,
  fetchWareSummary,
  fetchWareTop,
} from '@/services/consume-report';
import type {
  ConsumeSummaryOptions,
  ConsumeSummaryQuery,
  ConsumeWareDetailResult,
  ConsumeWareDetailRow,
  ConsumeWareSummaryResult,
  ConsumeWareSummaryRow,
  ConsumeWareTopResult,
} from '@/types/consume-report';
import { ConsumeHint, ConsumePageHeader, formatTime, intText, money } from '../shared';
import {
  ColumnSetting,
  ReportStatBar,
  dateRangePresets,
  emptyText,
  fundStyle,
  monthRange,
  printReport,
  rangeStrings,
  readUrlParams,
  urlRange,
  urlText,
  useColumnVisibility,
  useReportExport,
} from './reportShared';

/**
 * 900245 品种消费汇总表（/consume/summary/ware）。
 *
 * 口径：按 XF_ConsumeDetail 的商品明细（ware_id / ware_copies / ware_funds）汇总，
 * 支持含历史归档（XF_ConsumeDetailHistory，存在才联合，V5402）；
 * 子表无明细但主表 Ware_ID > 0 的消费视为只有一个菜品，按主表物料补一行计入；
 * 主表无菜品（按金额扣款/记次模式）的消费不计入，以 withoutDetail 提示笔数与金额（V5404，不改变表内数字）。
 * 点品种名称钻取该品种消费明细（需 consume:summary:drill，最多 500 条）。
 */
type SortKey = 'fund_desc' | 'copy_desc' | 'avgprice_desc' | 'avgprice_asc';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  wareTypes: string[];
  keyword: string;
  repastNos: string[];
  sectionNos: string[];
  areaNos: string[];
  mocNos: string[];
  includeHistory: boolean;
  sort: SortKey;
};

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'fund_desc', label: '金额降序（默认）' },
  { value: 'copy_desc', label: '销量降序' },
  { value: 'avgprice_desc', label: '均价降序' },
  { value: 'avgprice_asc', label: '均价升序' },
];

const SORT_KEYS: SortKey[] = ['fund_desc', 'copy_desc', 'avgprice_desc', 'avgprice_asc'];

function normalizeSort(value?: string): SortKey {
  return SORT_KEYS.includes(value as SortKey) ? (value as SortKey) : 'fund_desc';
}

function defaultFilters(): Filters {
  return {
    range: monthRange(),
    wareTypes: [],
    keyword: '',
    repastNos: [],
    sectionNos: [],
    areaNos: [],
    mocNos: [],
    includeHistory: true,
    sort: 'fund_desc',
  };
}

type WareTypeOption = { typeNo: string; typeName: string };

export default function WareSummaryPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const canDrill = has('consume:summary:drill');
  const canExport = has('consume:summary:export');
  const printedBy = user?.displayName || user?.userName;

  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const list = (key: string) => (urlText(url, key) || '').split(',').filter(Boolean);
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? monthRange(),
      wareTypes: list('wareTypes'),
      keyword: urlText(url, 'keyword') ?? '',
      repastNos: list('repastNos'),
      sectionNos: list('sectionNos'),
      areaNos: list('areaNos'),
      mocNos: list('mocNos'),
      sort: normalizeSort(urlText(url, 'sort')),
    };
  });

  const [data, setData] = useState<ConsumeWareSummaryResult | null>(null);
  const [topData, setTopData] = useState<ConsumeWareTopResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ConsumeSummaryOptions>({ sections: [], areas: [], mocs: [], repasts: [] });
  const [typeOptions, setTypeOptions] = useState<WareTypeOption[]>([]);

  const [drawer, setDrawer] = useState<{
    open: boolean;
    ware: ConsumeWareSummaryRow | null;
    loading: boolean;
    data: ConsumeWareDetailResult | null;
  }>({ open: false, ware: null, loading: false, data: null });

  const columnsCfg = useColumnVisibility('consume:summary:ware:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeSummaryQuery>(
    () => ({
      ...rangeStrings(filters.range),
      wareTypes: filters.wareTypes.length ? filters.wareTypes.join(',') : undefined,
      keyword: filters.keyword.trim() || undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      sectionNos: filters.sectionNos.length ? filters.sectionNos.join(',') : undefined,
      // 选了机台时忽略食堂（V5202）
      areaNos: filters.mocNos.length === 0 && filters.areaNos.length ? filters.areaNos.join(',') : undefined,
      mocNos: filters.mocNos.length ? filters.mocNos.join(',') : undefined,
      includeHistory: filters.includeHistory,
      sort: filters.sort,
    }),
    [filters],
  );

  useEffect(() => {
    fetchMocSummaryOptions()
      .then((res) =>
        setOptions({
          sections: res.sections ?? [],
          areas: res.areas ?? [],
          mocs: res.mocs ?? [],
          repasts: res.repasts ?? [],
        }),
      )
      .catch(() => setOptions({ sections: [], areas: [], mocs: [], repasts: [] }));
    fetchWareTypeOptions()
      .then((res) => {
        const map = new Map<string, WareTypeOption>();
        [...(res.goods ?? []), ...(res.menu ?? [])].forEach((item) => {
          if (item.typeNo && !map.has(item.typeNo)) map.set(item.typeNo, { typeNo: item.typeNo, typeName: item.typeName || item.typeNo });
        });
        setTypeOptions(Array.from(map.values()));
      })
      .catch(() => setTypeOptions([]));
  }, []);

  const load = useCallback(async () => {
    if (!query.beginTime || !query.endTime) {
      message.warning('请选择有效的时间范围');
      return;
    }
    setLoading(true);
    try {
      const [result, top] = await Promise.all([
        fetchWareSummary(query),
        fetchWareTop({ ...query, limit: 10, sort: 'fund_desc' }),
      ]);
      setData(result);
      setTopData(top);
    } catch (error) {
      message.error((error as Error).message);
      setData(null);
      setTopData(null);
    } finally {
      setLoading(false);
    }
  }, [filters.keyword, message, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(
    async (row: ConsumeWareSummaryRow) => {
      if (!canDrill) {
        message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
        return;
      }
      setDrawer({ open: true, ware: row, loading: true, data: null });
      try {
        const result = await fetchWareDetail(Number(row.wareId), {
          ...rangeStrings(filters.range),
          includeHistory: filters.includeHistory,
        });
        setDrawer((prev) => (prev.ware === row ? { ...prev, loading: false, data: result } : prev));
      } catch (error) {
        message.error((error as Error).message);
        setDrawer((prev) => ({ ...prev, loading: false, data: null }));
      }
    },
    [canDrill, filters.range, filters.includeHistory, message],
  );

  const allColumns = useMemo(() => {
    const base: Array<ColumnsType<ConsumeWareSummaryRow>[number] & { colKey: string }> = [
      { colKey: 'wareNo', key: 'wareNo', title: '品种编号', dataIndex: 'wareNo', width: 136, fixed: 'left', render: (value) => value || '-' },
      {
        colKey: 'wareName',
        key: 'wareName',
        title: '品种名称',
        dataIndex: 'wareName',
        width: 200,
        fixed: 'left',
        ellipsis: true,
        render: (value: string, row) => (
          <Tooltip title={canDrill ? '钻取：该品种消费明细' : '无钻取权限（consume:summary:drill）'}>
            <Button
              type="link"
              size="small"
              style={{ padding: 0, maxWidth: 188, overflow: 'hidden', textOverflow: 'ellipsis' }}
              disabled={!canDrill || row.wareId === null || row.wareId === undefined || String(row.wareId) === ''}
              onClick={() => void openDetail(row)}
            >
              {value || '-'}
            </Button>
          </Tooltip>
        ),
      },
      { colKey: 'typeName', key: 'typeName', title: '类别', dataIndex: 'typeName', width: 120, render: (value) => value || '未分类' },
      { colKey: 'unitName', key: 'unitName', title: '单位', dataIndex: 'unitName', width: 80, render: (value) => value || '-' },
      {
        colKey: 'copy',
        key: 'copy',
        title: '销量',
        dataIndex: 'copy',
        width: 104,
        align: 'right',
        render: (value) => intText(Number(value ?? 0)),
      },
      {
        colKey: 'cnt',
        key: 'cnt',
        title: '消费次数',
        dataIndex: 'cnt',
        width: 104,
        align: 'right',
        render: (value) => intText(Number(value ?? 0)),
      },
      {
        colKey: 'fund',
        key: 'fund',
        title: '金额',
        dataIndex: 'fund',
        width: 124,
        align: 'right',
        render: (value) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(Number(value ?? 0)) }}>{money(Number(value ?? 0))}</strong>
        ),
      },
      {
        colKey: 'avgPrice',
        key: 'avgPrice',
        title: '均价',
        dataIndex: 'avgPrice',
        width: 108,
        align: 'right',
        render: (value) => money(Number(value ?? 0)),
      },
      {
        colKey: 'ratio',
        key: 'ratio',
        title: '金额占比',
        dataIndex: 'ratio',
        width: 180,
        render: (value) => {
          const percent = Number(value ?? 0) * 100;
          return (
            <Space size={6} style={{ width: '100%' }}>
              <Progress
                percent={Number(percent.toFixed(2))}
                size="small"
                showInfo={false}
                strokeColor={percent >= 50 ? '#1677ff' : percent >= 20 ? '#13c2c2' : '#91caff'}
                style={{ width: 86, margin: 0 }}
              />
              <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 56, textAlign: 'right', display: 'inline-block' }}>
                {percent.toFixed(2)}%
              </span>
            </Space>
          );
        },
      },
      {
        colKey: 'action',
        key: 'action',
        title: '操作',
        width: 84,
        fixed: 'right',
        render: (_, row) => (
          <Button
            type="link"
            size="small"
            style={{ padding: 0 }}
            disabled={!canDrill}
            onClick={() => void openDetail(row)}
          >
            明细
          </Button>
        ),
      },
    ];
    return base;
  }, [canDrill, openDetail]);

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    [allColumns, columnsCfg.hidden],
  );
  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: String(col.title) })),
    [allColumns],
  );

  const summaryOf = (colKey: string): string => {
    const summary = data?.summary;
    if (colKey === 'wareNo') return '合计';
    if (colKey === 'wareName' || colKey === 'typeName' || colKey === 'unitName') return '';
    if (colKey === 'copy') return intText(summary?.copy ?? 0);
    if (colKey === 'cnt') return intText(summary?.cnt ?? 0);
    if (colKey === 'fund') return money(summary?.fund ?? 0);
    if (colKey === 'avgPrice') return '—';
    if (colKey === 'ratio') return (summary?.fund ?? 0) > 0 ? '100.00%' : '—';
    if (colKey === 'action') return '';
    return '';
  };

  const cellText = (colKey: string, row: ConsumeWareSummaryRow): string => {
    if (colKey === 'wareNo') return row.wareNo || '';
    if (colKey === 'wareName') return row.wareName || '';
    if (colKey === 'typeName') return row.typeName || '';
    if (colKey === 'unitName') return row.unitName || '';
    if (colKey === 'copy') return String(row.copy ?? 0);
    if (colKey === 'cnt') return String(row.cnt ?? 0);
    if (colKey === 'fund') return money(row.fund ?? 0);
    if (colKey === 'avgPrice') return money(row.avgPrice ?? 0);
    if (colKey === 'ratio') return `${(Number(row.ratio ?? 0) * 100).toFixed(2)}%`;
    return '';
  };

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportWareSummary(query));
  };

  const handlePrint = () => {
    const rows = data?.list ?? [];
    if (rows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const visible = columns.filter((col) => col.colKey !== 'action');
    const ok = printReport({
      title: '品种消费汇总表',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜排序 ${SORT_OPTIONS.find((item) => item.value === filters.sort)?.label ?? ''}${filters.keyword.trim() ? `｜关键字 ${filters.keyword.trim()}` : ''}`,
      printedBy,
      note: '品种汇总按商品明细（XF_ConsumeDetail/HISTORY）统计；无子表明细但主表有菜品（Ware_ID>0）按单菜品计入；主表无菜品（按金额扣款/记次）不计入本表',
      columns: visible.map((col) => ({
        title: String(col.title),
        align: (['wareNo', 'wareName', 'typeName', 'unitName'].includes(col.colKey) ? 'left' : 'right') as 'left' | 'right',
      })),
      rows: rows.map((row) => visible.map((col) => cellText(col.colKey, row))),
      summaryRow: visible.map((col) => summaryOf(col.colKey)),
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  const without = data?.withoutDetail;
  const withoutCnt = Number(without?.cnt ?? 0);
  const withoutFund = Number(without?.fund ?? 0);
  const hints: Array<string | null | undefined> = [
    withoutCnt > 0
      ? `另含无菜品明细的消费 ${intText(withoutCnt)} 笔、金额 ${money(withoutFund)}（主表无菜品且子表无明细，按金额扣款/记次模式，未计入上表，V5404）。`
      : null,
    data && data.historyDetailAvailable === false
      ? '历史品种明细未归档（XF_ConsumeDetailHistory 不存在或不可用），当前结果仅含当期 XF_ConsumeDetail 数据（V5402）。'
      : null,
    filters.mocNos.length > 0 && filters.areaNos.length > 0
      ? '已选机台，食堂筛选条件自动忽略（V5202）。'
      : null,
  ];

  const topItems = topData?.items ?? [];
  const topTotal = topData?.totalFund ?? 0;
  const topMax = topItems.reduce((max, item) => Math.max(max, Number(item.fund ?? 0)), 0);

  const detailColumns: ColumnsType<ConsumeWareDetailRow> = [
    {
      title: '消费时间',
      dataIndex: 'consumeTime',
      width: 164,
      render: (value) => formatTime(value),
    },
    { title: '工号', dataIndex: 'personNo', width: 110, render: (value) => value || '-' },
    { title: '姓名', dataIndex: 'personName', width: 100, render: (value) => value || '-' },
    { title: '部门', dataIndex: 'deptName', width: 130, ellipsis: true, render: (value) => value || '-' },
    {
      title: '机台',
      dataIndex: 'mocName',
      width: 150,
      ellipsis: true,
      render: (value, row) => value || row.mocNo || '-',
    },
    { title: '份数', dataIndex: 'copy', width: 70, align: 'right', render: (value) => intText(Number(value ?? 0)) },
    { title: '单价', dataIndex: 'price', width: 84, align: 'right', render: (value) => money(Number(value ?? 0)) },
    {
      title: '金额',
      dataIndex: 'fund',
      width: 96,
      align: 'right',
      render: (value) => <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(Number(value ?? 0))}</strong>,
    },
  ];

  const selectMoc = filters.mocNos.length > 0;

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="品种消费汇总表"
        description={
          '按商品明细汇总各品种的销量、消费次数、金额、均价与金额占比（支持含历史归档表）\n' +
          '子表无明细但主表有菜品（Ware_ID>0）的按单个菜品计入；主表无菜品（按金额扣款/记次）不计入并单独提示；点品种名称可钻取该品种消费明细'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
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
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Space wrap size={10}>
            <DatePicker.RangePicker
              allowClear={false}
              style={{ width: 270 }}
              presets={dateRangePresets()}
              value={filters.range}
              onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null }))}
            />
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 160, maxWidth: 260 }}
              placeholder="品种类别（多选）"
              value={filters.wareTypes}
              onChange={(value) => setFilters((prev) => ({ ...prev, wareTypes: value }))}
              options={typeOptions.map((item) => ({ value: item.typeNo, label: item.typeName }))}
            />
            <Input
              allowClear
              style={{ width: 190 }}
              placeholder="品种编号/名称关键字"
              value={filters.keyword}
              onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
              onPressEnter={() => void load()}
            />
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 140, maxWidth: 220 }}
              placeholder="餐别（多选）"
              value={filters.repastNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
              options={options.repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
            />
            <Select
              allowClear
              style={{ width: 178 }}
              placeholder="排序方式"
              value={filters.sort}
              onChange={(value) => setFilters((prev) => ({ ...prev, sort: normalizeSort(value) }))}
              options={SORT_OPTIONS}
            />
          </Space>
          <Space wrap size={10}>
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 150, maxWidth: 240 }}
              placeholder="区域（多选）"
              value={filters.sectionNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, sectionNos: value }))}
              options={options.sections.map((item) => ({ value: item.sectionNo, label: item.sectionName }))}
            />
            <Select
              mode="multiple"
              allowClear
              disabled={selectMoc}
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 150, maxWidth: 240 }}
              placeholder={selectMoc ? '已选机台，忽略食堂' : '食堂（多选）'}
              value={selectMoc ? [] : filters.areaNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, areaNos: value }))}
              options={options.areas.map((item) => ({
                value: item.areaNo,
                label: `${item.areaName}${item.sectionName ? `（${item.sectionName}）` : ''}`,
              }))}
            />
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 180, maxWidth: 300 }}
              placeholder="机台（多选，选了则忽略食堂）"
              value={filters.mocNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, mocNos: value }))}
              options={options.mocs.map((item) => ({ value: item.mocNo, label: `${item.mocNo} ${item.mocName || ''}` }))}
            />
            <Checkbox
              checked={filters.includeHistory}
              onChange={(event) => setFilters((prev) => ({ ...prev, includeHistory: event.target.checked }))}
            >
              含历史归档表
            </Checkbox>
            <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load()}>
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
        </Space>
      </Card>

      <Card styles={{ body: { padding: '12px 16px' } }}>
        <ConsumeHint items={hints} type={withoutCnt > 0 || data?.historyDetailAvailable === false ? 'warning' : 'info'} />
        <ReportStatBar
          items={[
            { label: '品种数', value: intText(data?.list?.length ?? 0) },
            { label: '总销量（份）', value: intText(data?.summary?.copy ?? 0), hint: '所有品种明细份数合计' },
            { label: '消费次数', value: intText(data?.summary?.cnt ?? 0), hint: '品种明细行数（一笔消费可含多个品种）' },
            { label: '总金额', value: <span style={fundStyle(data?.summary?.fund ?? 0)}>{money(data?.summary?.fund ?? 0)}</span> },
            {
              label: '无菜品明细笔数',
              value: intText(withoutCnt),
              hint: '主表无菜品（Ware_ID 为空/0）且子表无明细的消费，按金额扣款/记次模式（V5404）',
            },
          ]}
        />
      </Card>

      <Card
        title="Top 10 品种金额排行"
        size="small"
        styles={{ body: { padding: '10px 16px' } }}
        extra={
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            按金额降序，占比相对所选区间全部品种金额
          </Typography.Text>
        }
      >
        {topItems.length === 0 ? (
          <Typography.Text type="secondary">暂无品种消费数据</Typography.Text>
        ) : (
          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            {topItems.map((item, index) => {
              const fund = Number(item.fund ?? 0);
              const ratio = topTotal > 0 ? fund / topTotal : 0;
              const width = topMax > 0 ? Math.max(4, (fund / topMax) * 100) : 0;
              return (
                <div key={`${item.wareId}-${item.wareNo}-${index}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 22, textAlign: 'right', color: index < 3 ? '#fa541c' : '#8c8c8c', fontWeight: 600 }}>
                    {index + 1}
                  </span>
                  <Tooltip title={canDrill ? '点击查看品种消费明细' : item.wareName}>
                    <Button
                      type="link"
                      size="small"
                      style={{ width: 160, padding: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      disabled={!canDrill}
                      onClick={() => void openDetail(item)}
                    >
                      {item.wareName || item.wareNo}
                    </Button>
                  </Tooltip>
                  <div style={{ flex: 1, background: '#f5f5f5', borderRadius: 3, height: 14, overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${width}%`,
                        height: '100%',
                        borderRadius: 3,
                        background: index < 3 ? 'linear-gradient(90deg,#91caff,#1677ff)' : 'linear-gradient(90deg,#d9d9d9,#8c8c8c)',
                      }}
                    />
                  </div>
                  <span style={{ width: 96, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                    {money(fund)}
                  </span>
                  <span style={{ width: 64, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#8c8c8c' }}>
                    {(ratio * 100).toFixed(2)}%
                  </span>
                </div>
              );
            })}
          </Space>
        )}
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <Table<ConsumeWareSummaryRow>
          rowKey={(row) => `${row.wareId}-${row.wareNo ?? ''}`}
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<ConsumeWareSummaryRow>}
          dataSource={data?.list ?? []}
          scroll={{ x: 1220 }}
          locale={{ emptyText: emptyText('所选范围内没有品种消费明细，请调整时间或筛选条件') }}
          pagination={{ pageSize: 100, hideOnSinglePage: true, showSizeChanger: true, pageSizeOptions: [50, 100, 200] }}
          summary={() => (
            <Table.Summary fixed>
              <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
                {columns.map((col, index) => (
                  <Table.Summary.Cell key={String(col.key)} index={index} align={col.align}>
                    {summaryOf(String((col as { colKey?: string }).colKey ?? col.key))}
                  </Table.Summary.Cell>
                ))}
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Card>

      <Drawer
        open={drawer.open}
        width={1020}
        title={`品种消费明细${drawer.ware ? ` - ${drawer.ware.wareName || drawer.ware.wareNo || ''}` : ''}`}
        onClose={() => setDrawer({ open: false, ware: null, loading: false, data: null })}
        destroyOnClose
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            统计区间 {rangeStrings(filters.range).beginTime?.slice(0, 10) ?? '-'} 至 {rangeStrings(filters.range).endTime?.slice(0, 10) ?? '-'}
            {filters.includeHistory ? '（含历史归档表）' : '（仅当期）'}；按消费时间倒序最多展示最近 500 条
            {drawer.data ? `，共 ${intText(drawer.data.total)} 条` : ''}。
          </Typography.Text>
          <Table<ConsumeWareDetailRow>
            rowKey={(row) => `${row.detailId}-${row.idKey}`}
            size="small"
            loading={drawer.loading}
            columns={detailColumns}
            dataSource={drawer.data?.items ?? []}
            scroll={{ x: 900, y: 560 }}
            pagination={false}
            locale={{ emptyText: emptyText('该品种在所选区间内没有消费明细') }}
          />
        </Space>
      </Drawer>

      {jobModal}
    </div>
  );
}
