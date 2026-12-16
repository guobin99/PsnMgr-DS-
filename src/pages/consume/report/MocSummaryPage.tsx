import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import {
  exportMocSummary,
  fetchMocSummary,
  fetchMocSummaryOptions,
  fetchSectionSummary,
} from '@/services/consume-report';
import type {
  ConsumeMocSummaryResult,
  ConsumeMocSummaryRow,
  ConsumeSectionSummaryResult,
  ConsumeSectionSummaryRow,
  ConsumeSummaryOptions,
  ConsumeSummaryQuery,
  ConsumeSummaryRepastColumn,
} from '@/types/consume-report';
import { ConsumePageHeader, intText, money } from '../shared';
import {
  ColumnSetting,
  ReportStatBar,
  emptyText,
  dateRangePresets,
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
 * 900244 机台餐别汇总表（/consume/summary/moc）。
 *
 * 维度切换：按机台（ST_Moc.MOC_Type='MOC'，按机台 × 餐别）/ 按食堂（XF_Section 区域、XF_Area 食堂）。
 * 零消费机台按机台清单补齐占位并标注“可能离线补传”（仅页面提示，不改变数字）。
 * 点机台名钻取该机台正常消费明细（需 consume:summary:drill）。
 */
type Dimension = 'moc' | 'section';
type Cell = { cnt: number; copy: number; fund: number };

type MocPivot = {
  key: string;
  mocNo: string;
  mocName: string;
  sectionName: string;
  areaName: string;
  cells: Record<string, Cell>;
  cnt: number;
  copy: number;
  fund: number;
  offlineHint?: string | null;
};

type SectionPivot = {
  key: string;
  sectionNo: string;
  sectionName: string;
  areaNo: string;
  areaName: string;
  cells: Record<string, Cell>;
  cnt: number;
  copy: number;
  fund: number;
};

type Filters = {
  range: [Dayjs, Dayjs] | null;
  sectionNos: string[];
  areaNos: string[];
  mocNos: string[];
  repastNos: string[];
  includeHistory: boolean;
};

function defaultFilters(): Filters {
  return {
    range: monthRange(),
    sectionNos: [],
    areaNos: [],
    mocNos: [],
    repastNos: [],
    includeHistory: true,
  };
}

export default function MocSummaryPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDrill = has('consume:summary:drill');
  const canExport = has('consume:summary:export');
  const printedBy = user?.displayName || user?.userName;

  const [dimension, setDimension] = useState<Dimension>(() =>
    urlText(readUrlParams(), 'dimension') === 'section' ? 'section' : 'moc',
  );
  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const list = (key: string) => (urlText(url, key) || '').split(',').filter(Boolean);
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? monthRange(),
      sectionNos: list('sectionNos'),
      areaNos: list('areaNos'),
      mocNos: list('mocNos'),
      repastNos: list('repastNos'),
    };
  });
  const [mocData, setMocData] = useState<ConsumeMocSummaryResult | null>(null);
  const [sectionData, setSectionData] = useState<ConsumeSectionSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ConsumeSummaryOptions>({ sections: [], areas: [], mocs: [], repasts: [] });

  const columnsCfg = useColumnVisibility('consume:summary:moc:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeSummaryQuery>(
    () => ({
      ...rangeStrings(filters.range),
      dimension,
      sectionNos: filters.sectionNos.length ? filters.sectionNos.join(',') : undefined,
      areaNos: filters.areaNos.length ? filters.areaNos.join(',') : undefined,
      mocNos: filters.mocNos.length ? filters.mocNos.join(',') : undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      includeHistory: filters.includeHistory,
    }),
    [dimension, filters],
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
  }, []);

  const load = useCallback(async () => {
    if (!query.beginTime || !query.endTime) {
      message.warning('请选择有效的时间范围');
      return;
    }
    setLoading(true);
    try {
      if (dimension === 'section') {
        const result = await fetchSectionSummary(query);
        setSectionData(result);
        setMocData(null);
      } else {
        const result = await fetchMocSummary(query);
        setMocData(result);
        setSectionData(null);
      }
    } catch (error) {
      message.error((error as Error).message);
      setMocData(null);
      setSectionData(null);
    } finally {
      setLoading(false);
    }
  }, [dimension, message, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeColumns = useMemo<ConsumeSummaryRepastColumn[]>(() => {
    const result = dimension === 'section' ? sectionData : mocData;
    if (!result) return [];
    const map = new Map<string, string>();
    (result.columns ?? []).forEach((col) => map.set(String(col.repastNo), col.repastName || '未分类'));
    (result.list ?? []).forEach((row) => {
      const key = String(row.repastNo || '0');
      if (!map.has(key) && key !== '') map.set(key, row.repastName || (key === '0' ? '未分类' : key));
    });
    return Array.from(map.entries())
      .map(([repastNo, repastName]) => ({ repastNo, repastName }))
      .filter((item) => item.repastNo !== '')
      .sort((a, b) => (a.repastNo === '0' ? 1 : 0) - (b.repastNo === '0' ? 1 : 0) || a.repastNo.localeCompare(b.repastNo));
  }, [dimension, mocData, sectionData]);

  const mocPivots = useMemo<MocPivot[]>(() => {
    const map = new Map<string, MocPivot>();
    const order: string[] = [];
    (mocData?.list ?? []).forEach((row: ConsumeMocSummaryRow) => {
      const key = row.mocNo || '__unknown__';
      let item = map.get(key);
      if (!item) {
        item = {
          key,
          mocNo: row.mocNo || '',
          mocName: row.mocName || row.mocNo || '-',
          sectionName: row.sectionName || '未归属区域',
          areaName: row.areaName || '未归属食堂',
          cells: {},
          cnt: 0,
          copy: 0,
          fund: 0,
          offlineHint: row.offlineHint ?? null,
        };
        map.set(key, item);
        order.push(key);
      }
      if (row.offlineHint && !item.offlineHint) item.offlineHint = row.offlineHint;
      const rKey = String(row.repastNo || '');
      if (rKey === '') return; // 零消费占位行（仅用于提示离线补传）
      const cell = item.cells[rKey] ?? { cnt: 0, copy: 0, fund: 0 };
      cell.cnt += Number(row.cnt ?? 0);
      cell.copy += Number(row.copy ?? 0);
      cell.fund += Number(row.fund ?? 0);
      item.cells[rKey] = cell;
      item.cnt += Number(row.cnt ?? 0);
      item.copy += Number(row.copy ?? 0);
      item.fund += Number(row.fund ?? 0);
    });
    return order.map((key) => map.get(key)!);
  }, [mocData]);

  const sectionPivots = useMemo<SectionPivot[]>(() => {
    const map = new Map<string, SectionPivot>();
    (sectionData?.list ?? []).forEach((row: ConsumeSectionSummaryRow) => {
      const key = `${row.sectionNo || '0'}::${row.areaNo || '0'}`;
      let item = map.get(key);
      if (!item) {
        item = {
          key,
          sectionNo: row.sectionNo || '',
          sectionName: row.sectionName || '未归属区域',
          areaNo: row.areaNo || '',
          areaName: row.areaName || '未归属食堂',
          cells: {},
          cnt: 0,
          copy: 0,
          fund: 0,
        };
        map.set(key, item);
      }
      const rKey = String(row.repastNo || '0');
      const cell = item.cells[rKey] ?? { cnt: 0, copy: 0, fund: 0 };
      cell.cnt += Number(row.cnt ?? 0);
      cell.copy += Number(row.copy ?? 0);
      cell.fund += Number(row.fund ?? 0);
      item.cells[rKey] = cell;
      item.cnt += Number(row.cnt ?? 0);
      item.copy += Number(row.copy ?? 0);
      item.fund += Number(row.fund ?? 0);
    });
    return Array.from(map.values()).sort(
      (a, b) => a.sectionNo.localeCompare(b.sectionNo) || a.areaNo.localeCompare(b.areaNo),
    );
  }, [sectionData]);

  const drillToMoc = (row: MocPivot) => {
    if (!canDrill) {
      message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
      return;
    }
    const params = new URLSearchParams();
    if (row.mocNo) params.set('mocNo', row.mocNo);
    if (query.beginTime) params.set('beginTime', query.beginTime);
    if (query.endTime) params.set('endTime', query.endTime);
    navigate(`/consume/report/normal?${params.toString()}`);
  };

  const repastCellColumns = <T extends { cells: Record<string, Cell>; cnt: number; copy: number; fund: number }>(
    base: Array<ColumnsType<T>[number] & { colKey: string }>,
  ): Array<ColumnsType<T>[number] & { colKey: string }> => {
    activeColumns.forEach((repast) => {
      base.push({
        colKey: `r:${repast.repastNo}:cnt`,
        key: `r:${repast.repastNo}:cnt`,
        title: `${repast.repastName}笔数`,
        width: 96,
        align: 'right',
        render: (_, row) => intText(row.cells[repast.repastNo]?.cnt ?? 0),
      });
      base.push({
        colKey: `r:${repast.repastNo}:fund`,
        key: `r:${repast.repastNo}:fund`,
        title: `${repast.repastName}金额`,
        width: 112,
        align: 'right',
        render: (_, row) => money(row.cells[repast.repastNo]?.fund ?? 0),
      });
    });
    base.push(
      { colKey: 'cnt', key: 'cnt', title: '笔数合计', width: 96, align: 'right', render: (_, row) => intText(row.cnt) },
      {
        colKey: 'fund',
        key: 'fund',
        title: '金额合计',
        width: 116,
        align: 'right',
        render: (_, row) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(row.fund) }}>{money(row.fund)}</strong>
        ),
      },
      { colKey: 'copy', key: 'copy', title: '份数合计', width: 96, align: 'right', render: (_, row) => intText(row.copy) },
    );
    return base;
  };

  const mocAllColumns = useMemo(() => {
    const base: Array<ColumnsType<MocPivot>[number] & { colKey: string }> = [
      { colKey: 'mocNo', key: 'mocNo', title: '机台号', dataIndex: 'mocNo', width: 104, fixed: 'left' },
      {
        colKey: 'mocName',
        key: 'mocName',
        title: '机台名称',
        dataIndex: 'mocName',
        width: 160,
        fixed: 'left',
        render: (value: string, row) => (
          <Tooltip title={canDrill ? '钻取：该机台正常消费明细' : '无钻取权限（consume:summary:drill）'}>
            <Button type="link" size="small" style={{ padding: 0 }} disabled={!canDrill} onClick={() => drillToMoc(row)}>
              {value}
            </Button>
          </Tooltip>
        ),
      },
      { colKey: 'sectionName', key: 'sectionName', title: '区域', dataIndex: 'sectionName', width: 120 },
      { colKey: 'areaName', key: 'areaName', title: '食堂', dataIndex: 'areaName', width: 140 },
    ];
    const withCells = repastCellColumns<MocPivot>(base);
    withCells.push({
      colKey: 'offlineHint',
      key: 'offlineHint',
      title: '提示',
      width: 132,
      fixed: 'right',
      render: (_, row) =>
        row.offlineHint ? (
          <Tooltip title="该机台在所选区间内无消费记录，可能存在终端脱机后补传。若近期有数据上传，请稍后重新查询；提示仅为页面标注，不改变统计数字。">
            <Tag color="gold">{row.offlineHint}</Tag>
          </Tooltip>
        ) : (
          <span style={{ color: '#bfbfbf' }}>—</span>
        ),
    });
    return withCells;
  }, [activeColumns, canDrill]);

  const sectionAllColumns = useMemo(() => {
    const base: Array<ColumnsType<SectionPivot>[number] & { colKey: string }> = [
      { colKey: 'sectionNo', key: 'sectionNo', title: '区域编号', dataIndex: 'sectionNo', width: 104, fixed: 'left' },
      { colKey: 'sectionName', key: 'sectionName', title: '区域名称', dataIndex: 'sectionName', width: 140, fixed: 'left' },
      { colKey: 'areaNo', key: 'areaNo', title: '食堂编号', dataIndex: 'areaNo', width: 104 },
      { colKey: 'areaName', key: 'areaName', title: '食堂名称', dataIndex: 'areaName', width: 150 },
    ];
    return repastCellColumns<SectionPivot>(base);
  }, [activeColumns]);

  const isSection = dimension === 'section';
  const allColumns = isSection ? sectionAllColumns : mocAllColumns;
  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    [allColumns, columnsCfg.hidden],
  );
  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: String(col.title) })),
    [allColumns],
  );

  const summary = isSection ? sectionData?.summary : mocData?.summary;
  const pivotSource: Array<{ cells: Record<string, Cell> }> = isSection ? sectionPivots : mocPivots;

  const summaryOf = (colKey: string): string => {
    if (colKey === 'mocNo' || colKey === 'sectionNo') return '合计';
    if (colKey === 'mocName' || colKey === 'sectionName' || colKey === 'areaNo' || colKey === 'areaName') {
      if (colKey === 'areaName') return '';
      return '';
    }
    if (colKey === 'cnt') return intText(summary?.cnt ?? 0);
    if (colKey === 'fund') return money(summary?.fund ?? 0);
    if (colKey === 'copy') return intText(summary?.copy ?? 0);
    const match = /^r:(.+):(cnt|copy|fund)$/.exec(colKey);
    if (!match) return '';
    const total = pivotSource.reduce<Cell>(
      (acc, row) => {
        const cell = row.cells[match[1]];
        if (!cell) return acc;
        return { cnt: acc.cnt + cell.cnt, copy: acc.copy + cell.copy, fund: acc.fund + cell.fund };
      },
      { cnt: 0, copy: 0, fund: 0 },
    );
    if (match[2] === 'cnt') return intText(total.cnt);
    if (match[2] === 'copy') return intText(total.copy);
    return money(total.fund);
  };

  const cellText = (colKey: string, row: MocPivot | SectionPivot): string => {
    if (colKey === 'mocNo') return (row as MocPivot).mocNo;
    if (colKey === 'mocName') return (row as MocPivot).mocName;
    if (colKey === 'sectionNo') return (row as SectionPivot).sectionNo;
    if (colKey === 'sectionName') return row.sectionName;
    if (colKey === 'areaNo') return (row as SectionPivot).areaNo;
    if (colKey === 'areaName') return (row as SectionPivot).areaName;
    if (colKey === 'cnt') return String(row.cnt);
    if (colKey === 'copy') return String(row.copy);
    if (colKey === 'fund') return money(row.fund);
    if (colKey === 'offlineHint') return (row as MocPivot).offlineHint || '';
    const match = /^r:(.+):(cnt|fund)$/.exec(colKey);
    if (!match) return '';
    const cell = row.cells[match[1]];
    if (!cell) return '0';
    return match[2] === 'cnt' ? String(cell.cnt) : money(cell.fund);
  };

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportMocSummary({ ...query, dimension }));
  };

  const handlePrint = () => {
    const rows = isSection ? sectionPivots : mocPivots;
    if (rows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const visible = columns;
    const ok = printReport({
      title: isSection ? '食堂餐别汇总表' : '机台餐别汇总表',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜维度 ${isSection ? '按食堂' : '按机台'}${filters.mocNos.length ? `｜机台 ${filters.mocNos.join('、')}` : ''}`,
      printedBy,
      columns: visible.map((col) => ({
        title: String(col.title),
        align: (['mocNo', 'mocName', 'sectionNo', 'sectionName', 'areaNo', 'areaName', 'offlineHint'].includes(col.colKey)
          ? 'left'
          : 'right') as 'left' | 'right',
      })),
      rows: rows.map((row) => visible.map((col) => cellText(col.colKey, row))),
      summaryRow: visible.map((col) => summaryOf(col.colKey)),
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  const selectMoc = filters.mocNos.length > 0;

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="机台餐别汇总表"
        description={
          '维度切换：按机台（仅统计 MOC_Type=MOC 的消费机台）或按食堂（XF_Section 区域 → XF_Area 食堂）\n' +
          '零消费机台补齐显示并标注“可能离线补传”（仅页面提示，不改数字）；点机台名可钻取该机台正常消费明细'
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
          <Segmented
            value={dimension}
            onChange={(value) => setDimension(value as Dimension)}
            options={[
              { value: 'moc', label: '按机台' },
              { value: 'section', label: '按食堂' },
            ]}
          />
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
              style={{ minWidth: 150, maxWidth: 230 }}
              placeholder="区域（多选）"
              value={filters.sectionNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, sectionNos: value }))}
              options={options.sections.map((item) => ({ value: item.sectionNo, label: item.sectionName }))}
            />
            <Select
              mode="multiple"
              allowClear
              disabled={selectMoc && dimension === 'moc'}
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 150, maxWidth: 240 }}
              placeholder={selectMoc && dimension === 'moc' ? '已选机台，忽略食堂' : '食堂（多选）'}
              value={selectMoc && dimension === 'moc' ? [] : filters.areaNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, areaNos: value }))}
              options={options.areas.map((item) => ({
                value: item.areaNo,
                label: `${item.areaName}${item.sectionName ? `（${item.sectionName}）` : ''}`,
              }))}
            />
            {!isSection ? (
              <Select
                mode="multiple"
                allowClear
                maxTagCount="responsive"
                optionFilterProp="label"
                style={{ minWidth: 170, maxWidth: 300 }}
                placeholder="机台（多选，选了则忽略食堂）"
                value={filters.mocNos}
                onChange={(value) => setFilters((prev) => ({ ...prev, mocNos: value }))}
                options={options.mocs.map((item) => ({ value: item.mocNo, label: `${item.mocNo} ${item.mocName || ''}` }))}
              />
            ) : null}
            <Select
              mode="multiple"
              allowClear
              maxTagCount="responsive"
              optionFilterProp="label"
              style={{ minWidth: 150, maxWidth: 240 }}
              placeholder="餐别（多选）"
              value={filters.repastNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
              options={options.repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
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

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '总笔数', value: intText(summary?.cnt ?? 0) },
            { label: '总金额', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund ?? 0)}</span> },
            { label: '总份数', value: intText(summary?.copy ?? 0) },
            { label: '正负合计', value: `正 ${money(summary?.posFund ?? 0)} / 负 ${money(summary?.negFund ?? 0)}` },
            {
              label: isSection ? '食堂数' : '机台数',
              value: String(isSection ? sectionPivots.length : mocPivots.length),
            },
          ]}
        />
        {isSection ? (
          <Table<SectionPivot>
            rowKey="key"
            size="middle"
            loading={loading}
            columns={columns as ColumnsType<SectionPivot>}
            dataSource={sectionPivots}
            scroll={{ x: Math.max(1000, 640 + activeColumns.length * 208) }}
            locale={{ emptyText: emptyText('所选范围内没有食堂消费记录，请调整时间或筛选条件') }}
            pagination={false}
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
        ) : (
          <Table<MocPivot>
            rowKey="key"
            size="middle"
            loading={loading}
            columns={columns as ColumnsType<MocPivot>}
            dataSource={mocPivots}
            scroll={{ x: Math.max(1000, 680 + activeColumns.length * 208) }}
            locale={{ emptyText: emptyText('所选范围内没有机台消费记录（仅统计 MOC_Type=MOC 的消费机台）') }}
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
        )}
        {!isSection && mocPivots.some((row) => row.offlineHint) ? (
          <div style={{ padding: '8px 16px' }}>
            <Typography.Text type="warning">
              存在标注“可能离线补传”的机台：终端脱机时流水暂存本地，恢复后批量上传；该类机台区间内无记录不代表未营业，请稍后重新查询。
            </Typography.Text>
          </div>
        ) : null}
      </Card>

      {jobModal}
    </div>
  );
}
