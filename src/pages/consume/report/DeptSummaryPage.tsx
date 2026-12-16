import { useCallback, useEffect, useMemo, useState } from 'react';
import { App, Button, Card, Checkbox, DatePicker, Select, Space, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchRepasts } from '@/services/consume';
import { exportDeptSummary, fetchDeptSummary } from '@/services/consume-report';
import type { ConsumeDeptSummaryResult, ConsumeSummaryQuery, ConsumeSummaryRepastColumn } from '@/types/consume-report';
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
 * 900241 部门餐别汇总表（/consume/summary/dept）。
 *
 * 数据源 XF_Consume ∪ XF_ConsumeHistory（历史表缺失自动退化）；后端返回「部门 × 餐别」长表，
 * 前端透视成动态列（餐别列随 SF_Repast 变化，未分类固定最后）。
 * 钻取：点部门名 → 人员餐别汇总（带部门）；点餐别金额 → 正常消费明细（带部门 + 餐别 + 时间）。
 */
type Cell = { cnt: number; copy: number; fund: number };

type PivotRow = {
  key: string;
  deptNo: string;
  deptName: string;
  cells: Record<string, Cell>;
  cnt: number;
  copy: number;
  fund: number;
};

type Filters = {
  range: [Dayjs, Dayjs] | null;
  deptId: number | null;
  deptNo?: string;
  repastNos: string[];
  includeHistory: boolean;
};

function defaultFilters(): Filters {
  return { range: monthRange(), deptId: null, deptNo: undefined, repastNos: [], includeHistory: true };
}

export default function DeptSummaryPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDrill = has('consume:summary:drill');
  const canExport = has('consume:summary:export');
  const printedBy = user?.displayName || user?.userName;

  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    const repast = urlText(url, 'repastNos') || urlText(url, 'repastNo');
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? monthRange(),
      deptNo: urlText(url, 'deptNo'),
      repastNos: repast ? repast.split(',').filter(Boolean) : [],
    };
  });
  const [data, setData] = useState<ConsumeDeptSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [repasts, setRepasts] = useState<Array<{ repastNo: string; repastName: string }>>([]);
  const columnsCfg = useColumnVisibility('consume:summary:dept:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeSummaryQuery>(
    () => ({
      ...rangeStrings(filters.range),
      deptNo: filters.deptNo,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      includeHistory: filters.includeHistory,
    }),
    [filters],
  );

  useEffect(() => {
    fetchRepasts({ page: 1, pageSize: 100 })
      .then((res) => setRepasts(res.items ?? []))
      .catch(() => setRepasts([]));
  }, []);

  const load = useCallback(async () => {
    if (!query.beginTime || !query.endTime) {
      message.warning('请选择有效的时间范围');
      return;
    }
    setLoading(true);
    try {
      const result = await fetchDeptSummary(query);
      setData(result);
    } catch (error) {
      message.error((error as Error).message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [message, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const repastColumns = useMemo<ConsumeSummaryRepastColumn[]>(() => {
    if (!data) return [];
    const map = new Map<string, string>();
    (data.columns ?? []).forEach((col) => map.set(String(col.repastNo), col.repastName || '未分类'));
    (data.list ?? []).forEach((row) => {
      const key = String(row.repastNo || '0');
      if (!map.has(key)) map.set(key, row.repastName || (key === '0' ? '未分类' : key));
    });
    return Array.from(map.entries())
      .map(([repastNo, repastName]) => ({ repastNo, repastName }))
      .sort((a, b) => (a.repastNo === '0' ? 1 : 0) - (b.repastNo === '0' ? 1 : 0) || a.repastNo.localeCompare(b.repastNo));
  }, [data]);

  const pivotRows = useMemo<PivotRow[]>(() => {
    const map = new Map<string, PivotRow>();
    (data?.list ?? []).forEach((row) => {
      const key = row.deptNo || '__none__';
      let item = map.get(key);
      if (!item) {
        item = { key, deptNo: row.deptNo || '', deptName: row.deptName || '未分配部门', cells: {}, cnt: 0, copy: 0, fund: 0 };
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
    return Array.from(map.values()).sort((a, b) => a.deptNo.localeCompare(b.deptNo));
  }, [data]);

  const drillToPerson = (row: PivotRow) => {
    if (!canDrill) {
      message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
      return;
    }
    const params = new URLSearchParams();
    if (row.deptNo) params.set('deptNo', row.deptNo);
    if (query.beginTime) params.set('beginTime', query.beginTime);
    if (query.endTime) params.set('endTime', query.endTime);
    navigate(`/consume/summary/person?${params.toString()}`);
  };

  const drillToNormal = (row: PivotRow, repastNo: string) => {
    if (!canDrill) {
      message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
      return;
    }
    if (!repastNo || repastNo === '0') {
      message.info('未分类记录无对应餐别，无法直接钻取到正常消费明细');
      return;
    }
    const params = new URLSearchParams();
    if (row.deptNo) params.set('deptNo', row.deptNo);
    params.set('repastNo', repastNo);
    if (query.beginTime) params.set('beginTime', query.beginTime);
    if (query.endTime) params.set('endTime', query.endTime);
    navigate(`/consume/report/normal?${params.toString()}`);
  };

  const allColumns: Array<ColumnsType<PivotRow>[number] & { colKey: string }> = useMemo(() => {
    const base: Array<ColumnsType<PivotRow>[number] & { colKey: string }> = [
      { colKey: 'deptNo', key: 'deptNo', title: '部门编号', dataIndex: 'deptNo', width: 110, fixed: 'left' },
      {
        colKey: 'deptName',
        key: 'deptName',
        title: '部门名称',
        dataIndex: 'deptName',
        width: 180,
        fixed: 'left',
        render: (value: string, row) => (
          <Tooltip title={canDrill ? '下钻：该部门人员餐别汇总' : '无钻取权限（consume:summary:drill）'}>
            <Button
              type="link"
              size="small"
              style={{ padding: 0 }}
              disabled={!canDrill}
              onClick={() => drillToPerson(row)}
            >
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
        width: 104,
        align: 'right',
        render: (_, row) => intText(row.cells[repast.repastNo]?.cnt ?? 0),
      });
      base.push({
        colKey: `r:${repast.repastNo}:fund`,
        key: `r:${repast.repastNo}:fund`,
        title: `${repast.repastName}金额`,
        width: 118,
        align: 'right',
        render: (_, row) => {
          const value = row.cells[repast.repastNo]?.fund ?? 0;
          const content = <span style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(value) }}>{money(value)}</span>;
          if (!canDrill || repast.repastNo === '0') return content;
          return (
            <Tooltip title="钻取：该部门该餐别的正常消费明细">
              <a
                onClick={(event) => {
                  event.preventDefault();
                  drillToNormal(row, repast.repastNo);
                }}
                href="#"
              >
                {content}
              </a>
            </Tooltip>
          );
        },
      });
    });
    base.push(
      { colKey: 'cnt', key: 'cnt', title: '笔数合计', width: 104, align: 'right', render: (_, row) => intText(row.cnt) },
      {
        colKey: 'fund',
        key: 'fund',
        title: '金额合计',
        width: 124,
        align: 'right',
        render: (_, row) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(row.fund) }}>{money(row.fund)}</strong>
        ),
      },
      { colKey: 'copy', key: 'copy', title: '份数合计', width: 104, align: 'right', render: (_, row) => intText(row.copy) },
    );
    return base;
  }, [repastColumns, canDrill]);

  const columns = useMemo(
    () => allColumns.filter((col) => !columnsCfg.isHidden(col.colKey)),
    [allColumns, columnsCfg.hidden],
  );
  const columnOptions = useMemo(
    () => allColumns.map((col) => ({ key: col.colKey, label: String(col.title) })),
    [allColumns],
  );

  const summary = data?.summary;
  const summaryOf = (key: string): string => {
    if (key === 'deptNo') return '合计';
    if (key === 'deptName') return '';
    if (key === 'cnt') return intText(summary?.cnt ?? 0);
    if (key === 'fund') return money(summary?.fund ?? 0);
    if (key === 'copy') return intText(summary?.copy ?? 0);
    const match = /^r:(.+):(cnt|copy|fund)$/.exec(key);
    if (!match) return '';
    const cell = pivotRows.reduce<Cell>(
      (acc, row) => {
        const current = row.cells[match[1]];
        if (!current) return acc;
        return { cnt: acc.cnt + current.cnt, copy: acc.copy + current.copy, fund: acc.fund + current.fund };
      },
      { cnt: 0, copy: 0, fund: 0 },
    );
    if (match[2] === 'cnt') return intText(cell.cnt);
    if (match[2] === 'copy') return intText(cell.copy);
    return money(cell.fund);
  };

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportDeptSummary(query));
  };

  const handlePrint = () => {
    if (pivotRows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const visible = columns;
    const printCols = visible.map((col) => ({
      title: String(col.title),
      align: (col.colKey === 'deptNo' || col.colKey === 'deptName' ? 'left' : 'right') as 'left' | 'right',
    }));
    const rows = pivotRows.map((row) => visible.map((col) => summaryCellText(col.colKey, row)));
    const ok = printReport({
      title: '部门餐别汇总表',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜部门 ${filters.deptNo || '全部（有权限范围）'}${filters.includeHistory ? '' : '｜不含历史表'}`,
      printedBy,
      columns: printCols,
      rows,
      summaryRow: visible.map((col) => summaryOf(col.colKey)),
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="部门餐别汇总表"
        description={
          '按部门 × 餐别统计笔数、份数、金额：数据源 XF_Consume ∪ XF_ConsumeHistory，人员须有售饭子系统授权且卡未删除\n' +
          '部门按人员当前所属部门归属；餐别为空的记录归入“未分类”列（固定最后），合计与明细页同条件一致'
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
        <Space wrap size={10}>
          <DatePicker.RangePicker
            allowClear={false}
            style={{ width: 280 }}
            presets={dateRangePresets()}
            value={filters.range}
            onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null }))}
          />
          <ConsumeDeptSelect
            value={filters.deptId}
            onChange={(deptId, deptNo) => setFilters((prev) => ({ ...prev, deptId, deptNo }))}
          />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            optionFilterProp="label"
            style={{ minWidth: 200, maxWidth: 320 }}
            placeholder="餐别（多选，默认全部）"
            value={filters.repastNos}
            onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
            options={repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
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
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <ReportStatBar
          items={[
            { label: '总笔数', value: intText(summary?.cnt ?? 0) },
            { label: '总金额', value: <span style={fundStyle(summary?.fund)}>{money(summary?.fund ?? 0)}</span> },
            { label: '正数合计', value: money(summary?.posFund ?? 0) },
            { label: '负数合计', value: <span style={fundStyle(summary?.negFund)}>{money(summary?.negFund ?? 0)}</span> },
            { label: '总份数', value: intText(summary?.copy ?? 0) },
            { label: '涉及人数', value: intText(summary?.personCount ?? 0) },
          ]}
        />
        <Table<PivotRow>
          rowKey="key"
          size="middle"
          loading={loading}
          columns={columns as ColumnsType<PivotRow>}
          dataSource={pivotRows}
          scroll={{ x: Math.max(900, 290 + repastColumns.length * 224) }}
          locale={{ emptyText: emptyText('所选范围内没有消费记录，请调整时间或部门') }}
          pagination={false}
          summary={() => (
            <Table.Summary fixed>
              <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
                {columns.map((col) => (
                  <Table.Summary.Cell key={String(col.key)} index={0} align={col.align}>
                    {summaryOf(String((col as { colKey?: string }).colKey ?? col.key))}
                  </Table.Summary.Cell>
                ))}
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Card>

      {jobModal}
    </div>
  );
}

/** 打印时单元格文本（列 key 与页面列定义对应） */
function summaryCellText(colKey: string, row: PivotRow): string {
  if (colKey === 'deptNo') return row.deptNo;
  if (colKey === 'deptName') return row.deptName;
  if (colKey === 'cnt') return String(row.cnt);
  if (colKey === 'copy') return String(row.copy);
  if (colKey === 'fund') return money(row.fund);
  const match = /^r:(.+):(cnt|copy|fund)$/.exec(colKey);
  if (!match) return '';
  const cell = row.cells[match[1]];
  if (!cell) return '0';
  if (match[2] === 'cnt') return String(cell.cnt);
  if (match[2] === 'copy') return String(cell.copy);
  return money(cell.fund);
}
