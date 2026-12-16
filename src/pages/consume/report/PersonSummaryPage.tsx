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
  Select,
  Space,
  Statistic,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType, TableProps } from 'antd/es/table';
import {
  DownloadOutlined,
  LineChartOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import { fetchRepasts } from '@/services/consume';
import { exportPersonSummary, fetchPersonSummary, fetchPersonTrend } from '@/services/consume-report';
import type {
  ConsumePersonSummaryResult,
  ConsumePersonTrendResult,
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
 * 900242 人员餐别汇总表（/consume/summary/person）。
 *
 * 每人各餐别的笔数与金额；只列“有消费的人”，按金额合计降序。
 * 单次最多 5000 人（超限后端返回 40914，需加部门/关键字筛选）；分页 20/50/100/200 人每页。
 * 行点姓名下钻该人正常消费明细；抽屉看单人按日走势（日均金额 = 金额合计 ÷ 有消费天数）。
 */
type Cell = { cnt: number; fund: number };

type PersonPivot = {
  key: string;
  personId: number;
  personNo: string;
  personName: string;
  deptName: string;
  cells: Record<string, Cell>;
  cnt: number;
  fund: number;
  negFund: number;
};

type Filters = {
  range: [Dayjs, Dayjs] | null;
  deptId: number | null;
  deptNo?: string;
  keyword: string;
  repastNos: string[];
  onlyReversal: boolean;
  includeHistory: boolean;
};

function defaultFilters(): Filters {
  return {
    range: monthRange(),
    deptId: null,
    deptNo: undefined,
    keyword: '',
    repastNos: [],
    onlyReversal: false,
    includeHistory: true,
  };
}

export default function PersonSummaryPage() {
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
      keyword: urlText(url, 'keyword') ?? '',
      repastNos: repast ? repast.split(',').filter(Boolean) : [],
    };
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<ConsumePersonSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [repasts, setRepasts] = useState<Array<{ repastNo: string; repastName: string }>>([]);

  const [trendOpen, setTrendOpen] = useState(false);
  const [trendPerson, setTrendPerson] = useState<PersonPivot | null>(null);
  const [trend, setTrend] = useState<ConsumePersonTrendResult | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);

  const columnsCfg = useColumnVisibility('consume:summary:person:columns');
  const { exporting, runExport, jobModal } = useReportExport();

  const query = useMemo<ConsumeSummaryQuery>(
    () => ({
      ...rangeStrings(filters.range),
      deptNo: filters.deptNo,
      keyword: filters.keyword.trim() || undefined,
      repastNos: filters.repastNos.length ? filters.repastNos.join(',') : undefined,
      onlyReversal: filters.onlyReversal,
      includeHistory: filters.includeHistory,
    }),
    [filters],
  );

  useEffect(() => {
    fetchRepasts({ page: 1, pageSize: 100 })
      .then((res) => setRepasts(res.items ?? []))
      .catch(() => setRepasts([]));
  }, []);

  const load = useCallback(
    async (nextPage = 1, nextSize = pageSize) => {
      if (!query.beginTime || !query.endTime) {
        message.warning('请选择有效的时间范围');
        return;
      }
      if (filters.keyword.trim().length === 1) {
        message.warning('人员关键字至少输入 2 个字符');
        return;
      }
      setLoading(true);
      try {
        const result = await fetchPersonSummary({ ...query, page: nextPage, pageSize: nextSize });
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
    [filters.keyword, message, pageSize, query],
  );

  useEffect(() => {
    void load(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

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

  const pivotRows = useMemo<PersonPivot[]>(() => {
    const map = new Map<number, PersonPivot>();
    const order: number[] = [];
    (data?.list ?? []).forEach((row) => {
      let item = map.get(row.personId);
      if (!item) {
        item = {
          key: String(row.personId),
          personId: row.personId,
          personNo: row.personNo || '',
          personName: row.personName || '',
          deptName: row.deptName || '未分配部门',
          cells: {},
          cnt: 0,
          fund: 0,
          negFund: 0,
        };
        map.set(row.personId, item);
        order.push(row.personId);
      }
      const rKey = String(row.repastNo || '0');
      const cell = item.cells[rKey] ?? { cnt: 0, fund: 0 };
      cell.cnt += Number(row.cnt ?? 0);
      cell.fund += Number(row.fund ?? 0);
      item.cells[rKey] = cell;
      item.cnt += Number(row.cnt ?? 0);
      item.fund += Number(row.fund ?? 0);
      item.negFund += Number(row.negFund ?? 0);
    });
    return order.map((id) => map.get(id)!);
  }, [data]);

  const openTrend = useCallback(
    async (row: PersonPivot) => {
      setTrendPerson(row);
      setTrendOpen(true);
      setTrend(null);
      setTrendLoading(true);
      try {
        const result = await fetchPersonTrend(row.personId, {
          beginTime: query.beginTime,
          endTime: query.endTime,
          includeHistory: query.includeHistory,
        });
        setTrend(result);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setTrendLoading(false);
      }
    },
    [message, query.beginTime, query.endTime, query.includeHistory],
  );

  const drillToDetail = (row: PersonPivot) => {
    if (!canDrill) {
      message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
      return;
    }
    const params = new URLSearchParams();
    params.set('personId', String(row.personId));
    params.set('keyword', row.personNo || row.personName || '');
    if (query.beginTime) params.set('beginTime', query.beginTime);
    if (query.endTime) params.set('endTime', query.endTime);
    navigate(`/consume/report/normal?${params.toString()}`);
  };

  const allColumns: Array<ColumnsType<PersonPivot>[number] & { colKey: string }> = useMemo(() => {
    const base: Array<ColumnsType<PersonPivot>[number] & { colKey: string }> = [
      { colKey: 'personNo', key: 'personNo', title: '工号', dataIndex: 'personNo', width: 110, fixed: 'left' },
      {
        colKey: 'personName',
        key: 'personName',
        title: '姓名',
        dataIndex: 'personName',
        width: 130,
        fixed: 'left',
        render: (value: string, row) => (
          <Tooltip title={canDrill ? '下钻：该人正常消费明细' : '无钻取权限（consume:summary:drill）'}>
            <Button type="link" size="small" style={{ padding: 0 }} disabled={!canDrill} onClick={() => drillToDetail(row)}>
              {value || '-'}
            </Button>
          </Tooltip>
        ),
      },
      { colKey: 'deptName', key: 'deptName', title: '部门', dataIndex: 'deptName', width: 150 },
    ];
    repastColumns.forEach((repast) => {
      base.push({
        colKey: `r:${repast.repastNo}:cnt`,
        key: `r:${repast.repastNo}:cnt`,
        title: `${repast.repastName}笔数`,
        width: 100,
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
      { colKey: 'cnt', key: 'cnt', title: '笔数合计', width: 100, align: 'right', render: (_, row) => intText(row.cnt) },
      {
        colKey: 'fund',
        key: 'fund',
        title: '金额合计',
        width: 120,
        align: 'right',
        render: (_, row) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums', ...fundStyle(row.fund) }}>{money(row.fund)}</strong>
        ),
      },
      {
        colKey: 'negFund',
        key: 'negFund',
        title: '其中冲销',
        width: 104,
        align: 'right',
        render: (_, row) => (row.negFund < 0 ? <span style={{ color: '#cf1322' }}>{money(row.negFund)}</span> : '—'),
      },
      {
        colKey: 'action',
        key: 'action',
        title: '操作',
        width: 96,
        fixed: 'right',
        render: (_, row) => (
          <Button type="link" size="small" icon={<LineChartOutlined />} onClick={() => void openTrend(row)}>
            走势
          </Button>
        ),
      },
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

  const summaryText = (key: string, dict?: { cnt?: number; fund?: number; personCount?: number }, label?: string): string => {
    if (key === 'personNo') return label ?? '';
    if (key === 'cnt') return intText(dict?.cnt ?? 0);
    if (key === 'fund') return money(dict?.fund ?? 0);
    if (key === 'personName' && dict?.personCount !== undefined) return `${dict.personCount} 人`;
    return '';
  };

  const pageSummary = data?.pageSummary;
  const wholeSummary = data?.summary;
  const visibleColumns = columns;

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportPersonSummary(query));
  };

  const cellText = (colKey: string, row: PersonPivot): string => {
    if (colKey === 'personNo') return row.personNo;
    if (colKey === 'personName') return row.personName;
    if (colKey === 'deptName') return row.deptName;
    if (colKey === 'cnt') return String(row.cnt);
    if (colKey === 'fund') return money(row.fund);
    if (colKey === 'negFund') return row.negFund < 0 ? money(row.negFund) : '';
    if (colKey === 'action') return '';
    const match = /^r:(.+):(cnt|fund)$/.exec(colKey);
    if (!match) return '';
    const cell = row.cells[match[1]];
    if (!cell) return '0';
    return match[2] === 'cnt' ? String(cell.cnt) : money(cell.fund);
  };

  const handlePrint = () => {
    if (pivotRows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const printable = visibleColumns.filter((col) => col.colKey !== 'action');
    const ok = printReport({
      title: '人员餐别汇总表',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜部门 ${filters.deptNo || '全部（有权限范围）'}${filters.keyword ? `｜关键字 ${filters.keyword}` : ''}`,
      printedBy,
      columns: printable.map((col) => ({
        title: String(col.title),
        align: (col.colKey === 'personNo' || col.colKey === 'personName' || col.colKey === 'deptName' ? 'left' : 'right') as 'left' | 'right',
      })),
      rows: pivotRows.map((row) => printable.map((col) => cellText(col.colKey, row))),
      summaryRow: printable.map((col) => summaryText(col.colKey, wholeSummary, '全部合计')),
      landscape: true,
      note: '本报表为系统输出，不作为原始凭证；含人员敏感信息，请按内部资料管理',
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  const handleTableChange: TableProps<PersonPivot>['onChange'] = (pagination) => {
    const nextPage = pagination.current ?? 1;
    const nextSize = pagination.pageSize ?? pageSize;
    if (nextSize !== pageSize) setPageSize(nextSize);
    setPage(nextPage);
    void load(nextPage, nextSize);
  };

  const trendMax = useMemo(() => Math.max(1, ...(trend?.items ?? []).map((item) => Number(item.fund ?? 0))), [trend]);
  const avgPerDay = trend && trend.dayCount > 0 ? trend.totalFund / trend.dayCount : null;

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="人员餐别汇总表"
        description={
          '按人员 × 餐别统计笔数与金额，仅列有消费的人员（按金额合计降序），单次最多 5000 人\n' +
          '点姓名钻取该人正常消费明细；“走势”查看按日消费与日均金额；人员工号姓名属敏感信息，导出需导出权限'
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(page, pageSize)}>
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
          <Input
            allowClear
            style={{ width: 210 }}
            prefix={<SearchOutlined />}
            placeholder="工号 / 姓名 / 卡号（≥2 字符）"
            value={filters.keyword}
            onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
            onPressEnter={() => void load(1, pageSize)}
          />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            optionFilterProp="label"
            style={{ minWidth: 190, maxWidth: 300 }}
            placeholder="餐别（多选，默认全部）"
            value={filters.repastNos}
            onChange={(value) => setFilters((prev) => ({ ...prev, repastNos: value }))}
            options={repasts.map((item) => ({ value: item.repastNo, label: item.repastName }))}
          />
          <Checkbox
            checked={filters.onlyReversal}
            onChange={(event) => setFilters((prev) => ({ ...prev, onlyReversal: event.target.checked }))}
          >
            只看有冲销记录的人员
          </Checkbox>
          <Checkbox
            checked={filters.includeHistory}
            onChange={(event) => setFilters((prev) => ({ ...prev, includeHistory: event.target.checked }))}
          >
            含历史归档表
          </Checkbox>
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load(1, pageSize)}>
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
            { label: '符合条件人数', value: intText(data?.total ?? 0) },
            { label: '全部笔数', value: intText(wholeSummary?.cnt ?? 0) },
            { label: '全部金额', value: <span style={fundStyle(wholeSummary?.fund)}>{money(wholeSummary?.fund ?? 0)}</span> },
            { label: '正数合计', value: money(wholeSummary?.posFund ?? 0) },
            { label: '负数合计', value: <span style={fundStyle(wholeSummary?.negFund)}>{money(wholeSummary?.negFund ?? 0)}</span> },
            { label: '当前页人数', value: String(pageSummary?.personCount ?? pivotRows.length) },
          ]}
        />
        <Table<PersonPivot>
          rowKey="key"
          size="middle"
          loading={loading}
          columns={visibleColumns as ColumnsType<PersonPivot>}
          dataSource={pivotRows}
          scroll={{ x: Math.max(980, 510 + repastColumns.length * 212) }}
          locale={{ emptyText: emptyText('所选范围内没有人员消费记录（如需按“谁没吃饭”核查，请使用卡务/门禁相关报表）') }}
          onChange={handleTableChange}
          pagination={{
            current: page,
            pageSize,
            total: data?.total ?? 0,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100, 200],
            showTotal: (total) => `共 ${total} 人`,
          }}
          summary={() => (
            <Table.Summary fixed>
              <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 600 }}>
                {visibleColumns.map((col, index) => {
                  const colKey = String((col as { colKey?: string }).colKey ?? col.key);
                  if (index === 0) {
                    return (
                      <Table.Summary.Cell key={colKey} index={index} align="left">
                        当前页合计（{pageSummary?.personCount ?? pivotRows.length} 人）
                      </Table.Summary.Cell>
                    );
                  }
                  if (colKey === 'personName') {
                    return (
                      <Table.Summary.Cell key={colKey} index={index} align="left">
                        当前页合计
                      </Table.Summary.Cell>
                    );
                  }
                  return (
                    <Table.Summary.Cell key={colKey} index={index} align={col.align}>
                      {summaryText(colKey, pageSummary)}
                    </Table.Summary.Cell>
                  );
                })}
              </Table.Summary.Row>
              <Table.Summary.Row style={{ background: '#f0f0f0', fontWeight: 700 }}>
                {visibleColumns.map((col, index) => {
                  const colKey = String((col as { colKey?: string }).colKey ?? col.key);
                  if (index === 0) {
                    return (
                      <Table.Summary.Cell key={colKey} index={index} align="left">
                        全部合计（{wholeSummary?.personCount ?? data?.total ?? 0} 人）
                      </Table.Summary.Cell>
                    );
                  }
                  if (colKey === 'personName') {
                    return (
                      <Table.Summary.Cell key={colKey} index={index} align="left">
                        全部合计
                      </Table.Summary.Cell>
                    );
                  }
                  return (
                    <Table.Summary.Cell key={colKey} index={index} align={col.align}>
                      {summaryText(colKey, wholeSummary)}
                    </Table.Summary.Cell>
                  );
                })}
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Card>

      <Drawer
        open={trendOpen}
        title={trendPerson ? `${trendPerson.personName || '-'}（${trendPerson.personNo || '-'}）消费走势` : '消费走势'}
        width={640}
        onClose={() => setTrendOpen(false)}
        destroyOnClose
      >
        {trendPerson ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="部门">{trendPerson.deptName}</Descriptions.Item>
              <Descriptions.Item label="区间">{query.beginTime?.slice(0, 10)} 至 {query.endTime?.slice(0, 10)}</Descriptions.Item>
              <Descriptions.Item label="区间笔数">{intText(trendPerson.cnt)}</Descriptions.Item>
              <Descriptions.Item label="区间金额">
                <span style={fundStyle(trendPerson.fund)}>{money(trendPerson.fund)}</span>
              </Descriptions.Item>
            </Descriptions>

            <Space size={32} wrap>
              <Statistic title="区间总金额" value={trend?.totalFund ?? trendPerson.fund} precision={2} prefix="¥" loading={trendLoading} />
              <Statistic title="有消费天数" value={trend?.dayCount ?? 0} loading={trendLoading} />
              <Statistic
                title="日均金额（总额 ÷ 有消费天数）"
                value={avgPerDay ?? 0}
                precision={2}
                prefix="¥"
                loading={trendLoading}
              />
            </Space>

            <Table
              rowKey="day"
              size="small"
              loading={trendLoading}
              dataSource={trend?.items ?? []}
              pagination={false}
              locale={{ emptyText: emptyText('该区间内没有消费记录') }}
              columns={[
                { title: '日期', dataIndex: 'day', width: 110 },
                { title: '笔数', dataIndex: 'cnt', width: 76, align: 'right' },
                {
                  title: '金额',
                  dataIndex: 'fund',
                  width: 110,
                  align: 'right',
                  render: (value: number) => money(value),
                },
                {
                  title: '占比条',
                  render: (_, row: { fund: number }) => (
                    <div style={{ height: 8, background: '#f0f0f0', borderRadius: 4, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${Math.max(2, Math.round((Number(row.fund ?? 0) / trendMax) * 100))}%`,
                          height: '100%',
                          background: Number(row.fund) < 0 ? '#ff7875' : '#1677ff',
                        }}
                      />
                    </div>
                  ),
                },
              ]}
            />
            <Space>
              <Button
                type="primary"
                disabled={!canDrill}
                onClick={() => {
                  setTrendOpen(false);
                  drillToDetail(trendPerson);
                }}
              >
                钻取该人正常消费明细
              </Button>
              <Typography.Text type="secondary">钻取需权限 consume:summary:drill</Typography.Text>
            </Space>
          </Space>
        ) : null}
      </Drawer>

      {jobModal}
    </div>
  );
}
