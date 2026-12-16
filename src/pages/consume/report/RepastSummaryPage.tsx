import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Input,
  Segmented,
  Select,
  Space,
  Table,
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
  exportRepastSummary,
  fetchRepastDaySummary,
  fetchRepastPersonSummary,
  fetchRepastSummaryOptions,
} from '@/services/consume-report';
import type {
  ConsumeRepastDayResult,
  ConsumeRepastPersonResult,
  ConsumeSummaryOptions,
  ConsumeSummaryQuery,
  ConsumeSummaryRepastColumn,
} from '@/types/consume-report';
import { ConsumeDeptSelect, ConsumePageHeader, intText, money } from '../shared';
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
 * 900243 餐别日报表（/consume/summary/repast）。
 *
 * 粒度切换：按餐别 → 日 × 餐别矩阵（行=日期，列=各餐别笔数/金额 + 日合计，末行区间合计，金额热度 5 档着色）；
 * 按人员 → 人员 × 日矩阵。支持区域/食堂/机台/餐别/人员关键字筛选（选机台时忽略食堂，V5202）。
 * 单元格点击钻取该日该餐别（或该人该日）正常消费明细，需 consume:summary:drill。
 */
type Grain = 'repast' | 'person';
type Cell = { cnt: number; copy: number; fund: number };

type DayPivotRow = {
  key: string;
  day: string;
  cells: Record<string, Cell>;
  cnt: number;
  copy: number;
  fund: number;
};

type PersonMatrixRow = {
  key: string;
  personId: number;
  personNo: string;
  personName: string;
  days: Record<string, { cnt: number; fund: number }>;
  cnt: number;
  fund: number;
};

type Filters = {
  range: [Dayjs, Dayjs] | null;
  deptId: number | null;
  deptNo?: string;
  keyword: string;
  repastNos: string[];
  sectionNos: string[];
  areaNos: string[];
  mocNos: string[];
  includeHistory: boolean;
};

function defaultFilters(): Filters {
  return {
    range: monthRange(),
    deptId: null,
    deptNo: undefined,
    keyword: '',
    repastNos: [],
    sectionNos: [],
    areaNos: [],
    mocNos: [],
    includeHistory: true,
  };
}

/** 5 档热度配色（金额越高越深），与图例一致 */
const HEAT_ALPHA = [0.06, 0.14, 0.24, 0.36, 0.5];

export default function RepastSummaryPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDrill = has('consume:summary:drill');
  const canExport = has('consume:summary:export');
  const printedBy = user?.displayName || user?.userName;

  const [grain, setGrain] = useState<Grain>(() => (urlText(readUrlParams(), 'grain') === 'person' ? 'person' : 'repast'));
  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const list = (key: string) => (urlText(url, key) || '').split(',').filter(Boolean);
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? monthRange(),
      deptNo: urlText(url, 'deptNo'),
      keyword: urlText(url, 'keyword') ?? '',
      repastNos: list('repastNos').length ? list('repastNos') : list('repastNo'),
      sectionNos: list('sectionNos'),
      areaNos: list('areaNos'),
      mocNos: list('mocNos'),
    };
  });
  const [dayData, setDayData] = useState<ConsumeRepastDayResult | null>(null);
  const [personData, setPersonData] = useState<ConsumeRepastPersonResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ConsumeSummaryOptions>({ sections: [], areas: [], mocs: [], repasts: [] });

  const columnsCfg = useColumnVisibility('consume:summary:repast:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeSummaryQuery>(() => {
    const selectMoc = filters.mocNos.length > 0;
    return {
      ...rangeStrings(filters.range),
      deptNo: filters.deptNo,
      keyword: grain === 'person' ? filters.keyword.trim() || undefined : undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      sectionNos: filters.sectionNos.length ? filters.sectionNos.join(',') : undefined,
      areaNos: selectMoc || filters.areaNos.length === 0 ? undefined : filters.areaNos.join(','),
      mocNos: selectMoc ? filters.mocNos.join(',') : undefined,
      includeHistory: filters.includeHistory,
      grain,
    };
  }, [filters, grain]);

  useEffect(() => {
    fetchRepastSummaryOptions()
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
    if (grain === 'person' && filters.keyword.trim().length === 1) {
      message.warning('人员关键字至少输入 2 个字符');
      return;
    }
    setLoading(true);
    try {
      if (grain === 'person') {
        const result = await fetchRepastPersonSummary(query);
        setPersonData(result);
        setDayData(null);
      } else {
        const result = await fetchRepastDaySummary(query);
        setDayData(result);
        setPersonData(null);
      }
    } catch (error) {
      message.error((error as Error).message);
      setDayData(null);
      setPersonData(null);
    } finally {
      setLoading(false);
    }
  }, [filters.keyword, grain, message, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const repastColumns = useMemo<ConsumeSummaryRepastColumn[]>(() => {
    if (!dayData) return [];
    const map = new Map<string, string>();
    (dayData.columns ?? []).forEach((col) => map.set(String(col.repastNo), col.repastName || '未分类'));
    (dayData.list ?? []).forEach((row) => {
      const key = String(row.repastNo || '0');
      if (!map.has(key)) map.set(key, row.repastName || (key === '0' ? '未分类' : key));
    });
    return Array.from(map.entries())
      .map(([repastNo, repastName]) => ({ repastNo, repastName }))
      .sort((a, b) => (a.repastNo === '0' ? 1 : 0) - (b.repastNo === '0' ? 1 : 0) || a.repastNo.localeCompare(b.repastNo));
  }, [dayData]);

  const dayPivots = useMemo<DayPivotRow[]>(() => {
    const map = new Map<string, DayPivotRow>();
    (dayData?.list ?? []).forEach((row) => {
      const day = String(row.day || '').slice(0, 10);
      let item = map.get(day);
      if (!item) {
        item = { key: day, day, cells: {}, cnt: 0, copy: 0, fund: 0 };
        map.set(day, item);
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
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day));
  }, [dayData]);

  const maxCellFund = useMemo(
    () => Math.max(0, ...dayPivots.flatMap((row) => Object.values(row.cells).map((cell) => Number(cell.fund ?? 0)))),
    [dayPivots],
  );

  const heatStyle = (fund: number): CSSProperties => {
    const value = Number(fund ?? 0);
    if (value <= 0 || maxCellFund <= 0) return {};
    const ratio = value / maxCellFund;
    const bucket = ratio <= 0.2 ? 0 : ratio <= 0.4 ? 1 : ratio <= 0.6 ? 2 : ratio <= 0.8 ? 3 : 4;
    return { background: `rgba(250, 140, 22, ${HEAT_ALPHA[bucket]})` };
  };

  const personMatrix = useMemo<{ days: string[]; rows: PersonMatrixRow[] }>(() => {
    const daysSet = new Set<string>();
    const map = new Map<number, PersonMatrixRow>();
    (personData?.list ?? []).forEach((row) => {
      const day = String(row.day || '').slice(0, 10);
      daysSet.add(day);
      let item = map.get(row.personId);
      if (!item) {
        item = {
          key: String(row.personId),
          personId: row.personId,
          personNo: row.personNo || '',
          personName: row.personName || '',
          days: {},
          cnt: 0,
          fund: 0,
        };
        map.set(row.personId, item);
      }
      const cell = item.days[day] ?? { cnt: 0, fund: 0 };
      cell.cnt += Number(row.cnt ?? 0);
      cell.fund += Number(row.fund ?? 0);
      item.days[day] = cell;
      item.cnt += Number(row.cnt ?? 0);
      item.fund += Number(row.fund ?? 0);
    });
    const rows = Array.from(map.values()).sort((a, b) => b.fund - a.fund || a.personNo.localeCompare(b.personNo));
    return { days: Array.from(daysSet).sort(), rows };
  }, [personData]);

  const drillToDetail = useCallback(
    (params: { day?: string; repastNo?: string; personId?: number; keyword?: string }) => {
      if (!canDrill) {
        message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
        return;
      }
      const search = new URLSearchParams();
      if (params.day) {
        search.set('beginTime', `${params.day} 00:00:00`);
        search.set('endTime', `${params.day} 23:59:59`);
      } else {
        if (query.beginTime) search.set('beginTime', query.beginTime);
        if (query.endTime) search.set('endTime', query.endTime);
      }
      if (filters.deptNo) search.set('deptNo', filters.deptNo);
      if (params.repastNo) search.set('repastNo', params.repastNo);
      if (params.personId) search.set('personId', String(params.personId));
      if (params.keyword) search.set('keyword', params.keyword);
      navigate(`/consume/report/normal?${search.toString()}`);
    },
    [canDrill, filters.deptNo, message, navigate, query.beginTime, query.endTime],
  );

  const repastColumnsDef: Array<ColumnsType<DayPivotRow>[number] & { colKey: string }> = useMemo(() => {
    const base: Array<ColumnsType<DayPivotRow>[number] & { colKey: string }> = [
      {
        colKey: 'day',
        key: 'day',
        title: '日期',
        dataIndex: 'day',
        width: 112,
        fixed: 'left',
        render: (value: string) => (
          <Tooltip title={canDrill ? '钻取：该日全部正常消费明细' : '无钻取权限（consume:summary:drill）'}>
            <Button type="link" size="small" style={{ padding: 0 }} disabled={!canDrill} onClick={() => drillToDetail({ day: value })}>
              {value}
            </Button>
          </Tooltip>
        ),
      },
    ];
    repastColumns.forEach((repast) => {
      base.push({
        colKey: `r:${repast.repastNo}:cnt`,
        key: `r:${repast.repastNo}:cnt`,
        title: `${repast.repastName}笔数`,
        width: 96,
        align: 'right',
        render: (_, row) => {
          const cell = row.cells[repast.repastNo];
          const cnt = cell?.cnt ?? 0;
          return (
            <a
              onClick={(event) => {
                event.preventDefault();
                drillToDetail({ day: row.day, repastNo: repast.repastNo });
              }}
              href="#"
              style={{ color: cnt > 0 ? undefined : '#bfbfbf' }}
            >
              {intText(cnt)}
            </a>
          );
        },
      });
      base.push({
        colKey: `r:${repast.repastNo}:fund`,
        key: `r:${repast.repastNo}:fund`,
        title: `${repast.repastName}金额`,
        width: 112,
        align: 'right',
        render: (_, row) => {
          const fund = row.cells[repast.repastNo]?.fund ?? 0;
          return (
            <span
              style={{ display: 'block', padding: '2px 4px', borderRadius: 4, ...heatStyle(fund), fontVariantNumeric: 'tabular-nums' }}
              title={`${repast.repastName} ${row.day} 金额 ${money(fund)}`}
            >
              {money(fund)}
            </span>
          );
        },
      });
    });
    base.push(
      {
        colKey: 'cnt',
        key: 'cnt',
        title: '日笔数合计',
        width: 104,
        align: 'right',
        render: (_, row) => <strong>{intText(row.cnt)}</strong>,
      },
      {
        colKey: 'fund',
        key: 'fund',
        title: '日金额合计',
        width: 120,
        align: 'right',
        render: (_, row) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(row.fund) }}>{money(row.fund)}</strong>
        ),
      },
      { colKey: 'copy', key: 'copy', title: '日份数合计', width: 106, align: 'right', render: (_, row) => intText(row.copy) },
    );
    return base;
  }, [canDrill, drillToDetail, repastColumns]);

  const dayColumns = useMemo(
    () => repastColumnsDef.filter((col) => !columnsCfg.isHidden(col.colKey)),
    [columnsCfg.hidden, repastColumnsDef],
  );
  const dayColumnOptions = useMemo(
    () => repastColumnsDef.map((col) => ({ key: col.colKey, label: String(col.title) })),
    [repastColumnsDef],
  );

  const personRowsDef: Array<ColumnsType<PersonMatrixRow>[number]> = useMemo(() => {
    const base: Array<ColumnsType<PersonMatrixRow>[number]> = [
      { title: '工号', dataIndex: 'personNo', width: 104, fixed: 'left' },
      {
        title: '姓名',
        dataIndex: 'personName',
        width: 110,
        fixed: 'left',
        render: (value: string, row) => (
          <Tooltip title={canDrill ? '钻取：该人区间内正常消费明细' : '无钻取权限（consume:summary:drill）'}>
            <Button
              type="link"
              size="small"
              style={{ padding: 0 }}
              disabled={!canDrill}
              onClick={() => drillToDetail({ personId: row.personId, keyword: row.personNo || row.personName })}
            >
              {value || '-'}
            </Button>
          </Tooltip>
        ),
      },
    ];
    personMatrix.days.forEach((day) => {
      base.push({
        title: day.slice(5),
        width: 108,
        align: 'right',
        render: (_, row) => {
          const cell = row.days[day];
          const fund = cell?.fund ?? 0;
          const cnt = cell?.cnt ?? 0;
          if (!cell) return <span style={{ color: '#bfbfbf' }}>—</span>;
          return (
            <Tooltip title={`${day}：${cnt} 笔，金额 ${money(fund)}（点击钻取该人当日明细）`}>
              <a
                onClick={(event) => {
                  event.preventDefault();
                  drillToDetail({ day, personId: row.personId, keyword: row.personNo || row.personName });
                }}
                href="#"
                style={{ display: 'block', padding: '2px 4px', borderRadius: 4, ...heatStyle(fund), ...fundStyle(fund) }}
              >
                {money(fund)}
                <span style={{ fontSize: 11, color: '#8c8c8c', marginLeft: 4 }}>{cnt}笔</span>
              </a>
            </Tooltip>
          );
        },
      });
    });
    base.push(
      { title: '笔数合计', width: 100, align: 'right', render: (_, row) => intText(row.cnt) },
      {
        title: '金额合计',
        width: 118,
        align: 'right',
        render: (_, row) => <strong style={fundStyle(row.fund)}>{money(row.fund)}</strong>,
      },
    );
    return base;
  }, [canDrill, drillToDetail, personMatrix.days]);

  const summary = grain === 'person' ? personData?.summary : dayData?.summary;
  const dayCount = grain === 'person' ? personData?.dayCount ?? 0 : dayData?.dayCount ?? 0;
  const summaryFund = Number(summary?.fund ?? 0);
  const avgPerDay = dayCount > 0 ? summaryFund / dayCount : null;

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportRepastSummary({ ...query, grain }));
  };

  const daySummaryText = (colKey: string): string => {
    if (colKey === 'day') return '区间合计';
    if (colKey === 'cnt') return intText(dayData?.summary?.cnt ?? 0);
    if (colKey === 'copy') return intText(dayData?.summary?.copy ?? 0);
    if (colKey === 'fund') return money(dayData?.summary?.fund ?? 0);
    const match = /^r:(.+):(cnt|copy|fund)$/.exec(colKey);
    if (!match) return '';
    const total = dayPivots.reduce<Cell>(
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

  const handlePrint = () => {
    if (grain === 'repast') {
      if (dayPivots.length === 0) {
        message.warning('当前没有可打印的数据');
        return;
      }
      const visible = dayColumns;
      const textOf = (colKey: string, row: DayPivotRow): string => {
        if (colKey === 'day') return row.day;
        if (colKey === 'cnt') return String(row.cnt);
        if (colKey === 'copy') return String(row.copy);
        if (colKey === 'fund') return money(row.fund);
        const match = /^r:(.+):(cnt|fund)$/.exec(colKey);
        if (!match) return '';
        const cell = row.cells[match[1]];
        if (!cell) return '0';
        return match[2] === 'cnt' ? String(cell.cnt) : money(cell.fund);
      };
      const ok = printReport({
        title: '餐别日报表',
        subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜按餐别｜部门 ${filters.deptNo || '全部（有权限范围）'}`,
        printedBy,
        columns: visible.map((col) => ({
          title: String(col.title),
          align: (col.colKey === 'day' ? 'left' : 'right') as 'left' | 'right',
        })),
        rows: dayPivots.map((row) => visible.map((col) => textOf(col.colKey, row))),
        summaryRow: visible.map((col) => daySummaryText(col.colKey)),
        landscape: true,
      });
      if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
      return;
    }
    if (personMatrix.rows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const cols = [
      { title: '工号', align: 'left' as const },
      { title: '姓名', align: 'left' as const },
      ...personMatrix.days.map((day) => ({ title: day.slice(5), align: 'right' as const })),
      { title: '笔数合计', align: 'right' as const },
      { title: '金额合计', align: 'right' as const },
    ];
    const rows = personMatrix.rows.map((row) => [
      row.personNo,
      row.personName,
      ...personMatrix.days.map((day) => (row.days[day] ? money(row.days[day].fund) : '')),
      String(row.cnt),
      money(row.fund),
    ]);
    const ok = printReport({
      title: '人员餐别日报表',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜按人员${filters.keyword ? `｜关键字 ${filters.keyword}` : ''}`,
      printedBy,
      columns: cols,
      rows,
      summaryRow: [
        '合计',
        `${personMatrix.rows.length} 人`,
        ...personMatrix.days.map((day) => money(personMatrix.rows.reduce((sum, row) => sum + Number(row.days[day]?.fund ?? 0), 0))),
        intText(personData?.summary?.cnt ?? 0),
        money(personData?.summary?.fund ?? 0),
      ],
      landscape: true,
      note: '本报表为系统输出，不作为原始凭证；含人员敏感信息，请按内部资料管理',
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  const selectMoc = filters.mocNos.length > 0;

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="餐别日报表"
        description={
          '粒度切换：按餐别展示日 × 餐别笔数/金额矩阵（金额 5 档热度着色、末行区间合计）；按人员展示人员 × 日矩阵\n' +
          '支持区域/食堂/机台筛选（选了机台则忽略食堂），单元格点击可钻取对应正常消费明细（需 consume:summary:drill）'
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
            <Segmented
              value={grain}
              onChange={(value) => setGrain(value as Grain)}
              options={[
                { value: 'repast', label: '按餐别' },
                { value: 'person', label: '按人员' },
              ]}
            />
            <DatePicker.RangePicker
              allowClear={false}
              style={{ width: 270 }}
              presets={dateRangePresets()}
              value={filters.range}
              onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null }))}
            />
            <ConsumeDeptSelect
              value={filters.deptId}
              onChange={(deptId, deptNo) => setFilters((prev) => ({ ...prev, deptId, deptNo }))}
            />
            {grain === 'person' ? (
              <Input
                allowClear
                style={{ width: 200 }}
                prefix={<SearchOutlined />}
                placeholder="工号 / 姓名（≥2 字符）"
                value={filters.keyword}
                onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
                onPressEnter={() => void load()}
              />
            ) : null}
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
              style={{ minWidth: 160, maxWidth: 280 }}
              placeholder="机台（多选，选了则忽略食堂）"
              value={filters.mocNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, mocNos: value }))}
              options={options.mocs.map((item) => ({ value: item.mocNo, label: `${item.mocNo} ${item.mocName || ''}` }))}
            />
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
            {grain === 'repast' ? (
              <ColumnSetting
                options={dayColumnOptions}
                hidden={columnsCfg.hidden}
                onChange={columnsCfg.toggle}
                onReset={columnsCfg.reset}
              />
            ) : null}
          </Space>
          {grain === 'repast' ? (
            <Space size={12} wrap>
              <Typography.Text type="secondary">金额热度：</Typography.Text>
              {HEAT_ALPHA.map((alpha, index) => (
                <span key={alpha} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 16, height: 12, borderRadius: 2, background: `rgba(250, 140, 22, ${alpha})`, border: '1px solid #f0d3a8' }} />
                  <Typography.Text type="secondary">档 {index + 1}</Typography.Text>
                </span>
              ))}
              <Typography.Text type="secondary">（颜色越深表示该餐别当日金额越高）</Typography.Text>
            </Space>
          ) : null}
        </Space>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '区间总笔数', value: intText(summary?.cnt ?? 0) },
            { label: '区间总金额', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund ?? 0)}</span> },
            { label: '区间总份数', value: intText(summary?.copy ?? 0) },
            { label: '天数', value: String(dayCount) },
            { label: '日均金额', value: avgPerDay === null ? '—' : money(avgPerDay) },
            { label: '正负合计', value: `正 ${money(summary?.posFund ?? 0)} / 负 ${money(summary?.negFund ?? 0)}` },
          ]}
        />
        {grain === 'repast' ? (
          <Table<DayPivotRow>
            rowKey="key"
            size="middle"
            loading={loading}
            columns={dayColumns as ColumnsType<DayPivotRow>}
            dataSource={dayPivots}
            scroll={{ x: Math.max(900, 440 + repastColumns.length * 208) }}
            locale={{ emptyText: emptyText('所选范围内没有消费记录；如为历史月份，请确认已启用历史表归档') }}
            pagination={false}
            summary={() => (
              <Table.Summary fixed>
                <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
                  {dayColumns.map((col, index) => (
                    <Table.Summary.Cell key={String(col.key)} index={index} align={col.align}>
                      {daySummaryText(String((col as { colKey?: string }).colKey ?? col.key))}
                    </Table.Summary.Cell>
                  ))}
                </Table.Summary.Row>
              </Table.Summary>
            )}
          />
        ) : (
          <Table<PersonMatrixRow>
            rowKey="key"
            size="middle"
            loading={loading}
            columns={personRowsDef}
            dataSource={personMatrix.rows}
            scroll={{ x: Math.max(900, 430 + personMatrix.days.length * 112) }}
            locale={{ emptyText: emptyText('所选范围内没有消费记录') }}
            pagination={{ pageSize: 50, showSizeChanger: true, pageSizeOptions: [20, 50, 100, 200], showTotal: (total) => `共 ${total} 人` }}
            summary={() => (
              <Table.Summary fixed>
                <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
                  <Table.Summary.Cell index={0} align="left">区间合计</Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="left">{personMatrix.rows.length} 人</Table.Summary.Cell>
                  {personMatrix.days.map((day) => (
                    <Table.Summary.Cell key={day} index={2} align="right">
                      {money(personMatrix.rows.reduce((sum, row) => sum + Number(row.days[day]?.fund ?? 0), 0))}
                    </Table.Summary.Cell>
                  ))}
                  <Table.Summary.Cell index={0} align="right">{intText(personData?.summary?.cnt ?? 0)}</Table.Summary.Cell>
                  <Table.Summary.Cell index={0} align="right">{money(personData?.summary?.fund ?? 0)}</Table.Summary.Cell>
                </Table.Summary.Row>
              </Table.Summary>
            )}
          />
        )}
      </Card>

      {jobModal}
    </div>
  );
}
