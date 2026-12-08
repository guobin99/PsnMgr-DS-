import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, DatePicker, Segmented, Select, Switch, Tag, Tooltip } from 'antd';
import { ReloadOutlined, SwapOutlined, WarningOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { exportCardStateReport, fetchCardStateReport, fetchCardStateTrend } from '@/services/cardReport';
import type { CardStateReportResult, CardStateSummary, CardStateTrendResult } from '@/types/cardReport';
import {
  DeptScopeSelect,
  DonutChart,
  ExportButton,
  QueryButton,
  ReportLoading,
  ReportMetaBar,
  ReportNotes,
  ReportStat,
  TrendChart,
  useReportExport,
} from './reportShared';

const MAX_SPAN_DAYS = 366;

interface DeptAggregate {
  deptNo: string;
  deptName: string;
  cardCount: number;
  usingCount: number;
  lossCount: number;
  logoutCount: number;
}

interface CrossColumn {
  title: string;
  align: 'left' | 'right';
  width?: number;
}

interface CrossBodyRow {
  cells: (string | number | null)[];
  warn?: boolean;
  total?: boolean;
  /** 第一列是状态标签时，用状态色渲染 */
  stateCode?: number;
}

/**
 * 卡状态统计表（/card/report/card-state，菜单 910403）。
 * 两个口径并列：opendate 调用 st_pd_CardStatusRep（按开户日期统计，与 CS 完全一致）；
 * stock 直查 ST_Card.Card_State（按当前存量，BS 新增口径）。两者数字不等属正常，页面明确标注。
 * 注意：2 是注销（来自 ST_DeleteCard），冻结（ST_DisableCard）不在本报表口径内。
 */
export default function CardStateReportPage() {
  const { message } = App.useApp();
  const { has } = usePermission();

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [deptNos, setDeptNos] = useState<string | undefined>();
  const [typeNos, setTypeNos] = useState<string[]>([]);
  const [mode, setMode] = useState<'opendate' | 'stock'>('opendate');
  const [compare, setCompare] = useState(false);
  const [transposed, setTransposed] = useState(false);

  const [report, setReport] = useState<CardStateReportResult | null>(null);
  const [trend, setTrend] = useState<CardStateTrendResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

  const exportAction = useReportExport();

  const query = useMemo(
    () => ({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      deptNos,
      typeNos: typeNos.join(',') || undefined,
      mode,
      compare,
    }),
    [range, deptNos, typeNos, mode, compare],
  );

  const load = useCallback(() => {
    setLoading(true);
    setBlocked(null);
    fetchCardStateReport(query)
      .then(setReport)
      .catch((error: Error & { code?: string | number }) => {
        setReport(null);
        if (String(error.code) === '40902') {
          setBlocked('缺少报表存储过程 st_pd_CardStatusRep，请执行 CS 升级脚本后再查询');
          return;
        }
        message.error(error.message || '读取卡状态统计失败');
      })
      .finally(() => setLoading(false));
  }, [query, message]);

  const loadTrend = useCallback(() => {
    fetchCardStateTrend({ ...query, compare: undefined })
      .then(setTrend)
      .catch(() => setTrend(null));
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadTrend();
  }, [loadTrend]);

  const handleRangeChange = (values: [Dayjs | null, Dayjs | null] | null) => {
    if (!values?.[0] || !values[1]) return;
    const span = values[1].startOf('day').diff(values[0].startOf('day'), 'day') + 1;
    if (span > MAX_SPAN_DAYS) {
      message.warning(`查询时间跨度不能超过 ${MAX_SPAN_DAYS} 天，请分段查询`);
      return;
    }
    setRange([values[0], values[1]]);
  };

  const totals: CardStateSummary = report?.totals ?? {
    cardCount: 0,
    usingCount: 0,
    lossCount: 0,
    logoutCount: 0,
  };
  const lossWarnRate = report?.lossWarnRate ?? 0.05;
  const totalLossRate = totals.cardCount > 0 ? totals.lossCount / totals.cardCount : 0;

  /** 部门聚合：过程按部门 + 卡类多行输出，交叉表按部门合并 */
  const deptAggregates = useMemo<DeptAggregate[]>(() => {
    const rows = report?.rows ?? [];
    const byDept = new Map<string, DeptAggregate>();
    rows.forEach((row) => {
      const key = String(row.deptNo ?? '');
      const current = byDept.get(key) ?? {
        deptNo: key,
        deptName: String(row.deptName ?? ''),
        cardCount: 0,
        usingCount: 0,
        lossCount: 0,
        logoutCount: 0,
      };
      current.cardCount += Number(row.cardCount ?? 0);
      current.usingCount += Number(row.usingCount ?? 0);
      current.lossCount += Number(row.lossCount ?? 0);
      current.logoutCount += Number(row.logoutCount ?? 0);
      current.deptName = current.deptName || String(row.deptName ?? '');
      byDept.set(key, current);
    });
    return Array.from(byDept.values()).sort((a, b) => a.deptNo.localeCompare(b.deptNo));
  }, [report]);

  const isDeptWarn = useCallback(
    (row: DeptAggregate) => row.cardCount > 0 && row.lossCount / row.cardCount > lossWarnRate,
    [lossWarnRate],
  );

  const percent = (value: number, base: number) => (base > 0 ? `${((value / base) * 100).toFixed(2)}%` : '-');

  const crossColumns: CrossColumn[] = useMemo(() => {
    if (!transposed) {
      const columns: CrossColumn[] = [
        { title: '部门编号', align: 'left', width: 110 },
        { title: '部门名称', align: 'left' },
        { title: '卡数', align: 'right', width: 90 },
        { title: '正常', align: 'right', width: 90 },
        { title: '挂失', align: 'right', width: 90 },
        { title: '注销', align: 'right', width: 90 },
        { title: '挂失率', align: 'right', width: 140 },
      ];
      return columns;
    }
    return [
      { title: '状态', align: 'left', width: 100 },
      ...deptAggregates.map((dept) => ({ title: dept.deptName || dept.deptNo, align: 'right' as const, width: 110 })),
    ];
  }, [transposed, deptAggregates]);

  const crossRows: CrossBodyRow[] = useMemo(() => {
    if (!transposed) {
      const body = deptAggregates.map((dept) => {
        const cells: (string | number | null)[] = [
          dept.deptNo,
          dept.deptName,
          dept.cardCount,
          dept.usingCount,
          dept.lossCount,
          dept.logoutCount,
          percent(dept.lossCount, dept.cardCount),
        ];
        return { cells, warn: isDeptWarn(dept) };
      });
      const totalCells: (string | number | null)[] = [
        '合计',
        '',
        totals.cardCount,
        totals.usingCount,
        totals.lossCount,
        totals.logoutCount,
        percent(totals.lossCount, totals.cardCount),
      ];
      return [...body, { cells: totalCells, total: true }];
    }
    const build = (label: string, stateCode: number | undefined, field: keyof DeptAggregate) => ({
      cells: [label, ...deptAggregates.map((dept) => Number(dept[field]))] as (string | number)[],
      stateCode,
    });
    return [
      build('正常', 0, 'usingCount'),
      build('挂失', 1, 'lossCount'),
      build('注销', 2, 'logoutCount'),
      { cells: ['合计', ...deptAggregates.map((dept) => dept.cardCount)], total: true },
    ];
  }, [transposed, deptAggregates, totals, isDeptWarn]);

  const trendPoints = (trend?.points ?? []).map((point) => ({
    label: point.period,
    value: point.cardCount,
    secondary: point.lossCount,
  }));

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar report-toolbar">
          <span className="card-toolbar-label">卡状态统计表</span>
          <DatePicker.RangePicker value={range} allowClear={false} onChange={handleRangeChange} />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} width={220} />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            style={{ width: 200 }}
            placeholder="全部卡类"
            value={typeNos}
            options={(report?.typeOptions ?? []).map((item) => ({
              value: item.typeNo,
              label: `${item.typeName ?? item.typeNo}（${item.typeNo}）`,
            }))}
            onChange={setTypeNos}
          />
          <Segmented
            value={mode}
            onChange={(value) => setMode(value as 'opendate' | 'stock')}
            options={[
              { value: 'opendate', label: '按开户日期' },
              { value: 'stock', label: '按当前存量' },
            ]}
          />
          <Tooltip title="环比只在按当前存量、且为一个整月时提供：opendate 口径的区间语义不同，环比无意义">
            <span className="report-switch">
              <Switch size="small" checked={compare} onChange={setCompare} disabled={mode !== 'stock'} />
              环比
            </span>
          </Tooltip>
          <QueryButton loading={loading} disabled={Boolean(blocked)} onClick={load} />
          <Button icon={<ReloadOutlined />} onClick={load} disabled={Boolean(blocked)}>
            刷新
          </Button>
          <ExportButton
            allowed={has('card:report:cardState:export')}
            exporting={exportAction.state.exporting}
            progress={exportAction.state.progress}
            onClick={() => exportAction.run(() => exportCardStateReport(query), '卡状态统计表')}
          />
        </div>

        {blocked ? <Alert type="warning" showIcon message={blocked} style={{ marginBottom: 12 }} /> : null}

        <ReportNotes notes={report?.notes} />

        {loading && !report ? (
          <ReportLoading tip="统计中，请稍候…" />
        ) : report ? (
          <>
            <ReportMetaBar
              generatedAt={report.generatedAt}
              asOf={`${query.from} ~ ${query.to}`}
              extra={
                <span className="card-muted">
                  当前口径：{mode === 'opendate' ? '按开户日期（调用 CS 存储过程）' : '按当前存量（直查 ST_Card）'}
                </span>
              }
            />

            <div className="report-stat-row">
              <ReportStat label="卡片总量" value={totals.cardCount} hint="口径内的全部卡片" />
              <ReportStat
                label="正常"
                value={totals.usingCount}
                tone="income"
                hint={`占比 ${percent(totals.usingCount, totals.cardCount)}`}
              />
              <ReportStat
                label="挂失"
                value={totals.lossCount}
                tone={totalLossRate > lossWarnRate ? 'warn' : 'expense'}
                hint={`占比 ${percent(totals.lossCount, totals.cardCount)}${
                  totalLossRate > lossWarnRate ? ' · 超过阈值' : ''
                }`}
              />
              <ReportStat
                label="注销"
                value={totals.logoutCount}
                hint={`占比 ${percent(totals.logoutCount, totals.cardCount)}`}
              />
            </div>

            <div className="report-chart-row">
              <div className="report-chart-card">
                <h4>状态分布</h4>
                <DonutChart
                  total={totals.cardCount}
                  segments={[
                    { label: '正常', value: totals.usingCount, color: '#52c41a' },
                    { label: '挂失', value: totals.lossCount, color: '#fa8c16' },
                    { label: '注销', value: totals.logoutCount, color: '#bfbfbf' },
                  ]}
                />
              </div>
              <div className="report-chart-card is-wide">
                <h4>近 12 期趋势（本报表口径）</h4>
                <TrendChart points={trendPoints} />
              </div>
            </div>

            <div className="report-cross-head">
              <h4>部门 × 状态</h4>
              <Button size="small" icon={<SwapOutlined />} onClick={() => setTransposed((prev) => !prev)}>
                {transposed ? '按部门为行' : '行列互换'}
              </Button>
            </div>

            <div className="report-cross-wrap">
              <table className="report-cross-table">
                <thead>
                  <tr>
                    {crossColumns.map((column) => (
                      <th
                        key={column.title}
                        style={{ width: column.width, textAlign: column.align }}
                      >
                        {column.title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {crossRows.map((row, index) => (
                    <tr
                      key={index}
                      className={[row.warn ? 'is-warn' : '', row.total ? 'is-total' : ''].join(' ').trim()}
                    >
                      {row.cells.map((cell, cellIndex) => (
                        <td
                          key={cellIndex}
                          style={{ textAlign: crossColumns[cellIndex]?.align ?? 'left' }}
                        >
                          {cellIndex === 0 && row.stateCode !== undefined ? (
                            stateTag(row.stateCode)
                          ) : cellIndex === crossColumns.length - 1 && row.warn && !row.total ? (
                            <span>
                              {cell}
                              <Tooltip title="挂失率偏高，建议核查">
                                <WarningOutlined className="report-warn-icon" />
                              </Tooltip>
                            </span>
                          ) : (
                            cell
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report.compareAvailable && report.prevTotals ? (
              <div className="report-compare-line">
                环比：上期卡数 {report.prevTotals.cardCount}、挂失 {report.prevTotals.lossCount}（
                {percent(report.prevTotals.lossCount, report.prevTotals.cardCount)}）；本期卡数 {totals.cardCount}、挂失{' '}
                {totals.lossCount}（{percent(totals.lossCount, totals.cardCount)}）
              </div>
            ) : null}
          </>
        ) : (
          <Alert type="info" showIcon message="暂无数据，请调整条件后查询" />
        )}
      </section>
    </div>
  );
}

function stateTag(state: number) {
  if (state === 1) return <Tag color="orange">挂失</Tag>;
  if (state === 2) return <Tag>注销</Tag>;
  return <Tag color="green">正常</Tag>;
}
