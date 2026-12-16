import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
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
  exportQrcodeSummary,
  fetchMocSummaryOptions,
  fetchQrcodeReasons,
  fetchQrcodeReconcile,
  fetchQrcodeSummary,
} from '@/services/consume-report';
import type {
  ConsumeQrcodeReasonResult,
  ConsumeQrcodeReconcileResult,
  ConsumeQrcodeReconcileRow,
  ConsumeQrcodeSummaryResult,
  ConsumeQrcodeSummaryRow,
  ConsumeSummaryMocOption,
  ConsumeSummaryQuery,
} from '@/types/consume-report';
import { ConsumeHint, ConsumePageHeader, formatTime, intText, money } from '../shared';
import {
  ReportStatBar,
  dateRangePresets,
  emptyText,
  fundStyle,
  monthRange,
  printReport,
  rangeStrings,
  rateText,
  readUrlParams,
  urlRange,
  urlText,
  useReportExport,
} from './reportShared';

/**
 * 900246 二维码消费汇总（/consume/summary/qrcode）。
 *
 * 口径：XF_PayRecord 支付记录按日或按机台分组，统计成功、平台返回失败（2）、超时未返回（3）、
 * 其他未识别状态（未知状态码会触发 unknownWarning，V5502）；
 * 成功率有两种口径：成功/(成功+失败)，含超时成功率=成功/(成功+失败+超时)。
 * 下钻：点击日/机台的成功、失败、超时笔数跳转二维码支付日志（需 consume:summary:drill）。
 * 另附失败原因分布（Pay_state=2 按 recv_info 前 50 字分组）与“支付成功但无消费流水”待核对清单（V5503，只读）。
 */
type Dimension = 'day' | 'moc';

type Filters = {
  range: [Dayjs, Dayjs] | null;
  mocNos: string[];
};

function defaultFilters(): Filters {
  return { range: monthRange(), mocNos: [] };
}

function rateColor(rate?: number | null): string {
  const value = Number(rate ?? 0);
  if (value >= 0.98) return 'green';
  if (value >= 0.9) return 'gold';
  return 'red';
}

export default function QrcodeSummaryPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDrill = has('consume:summary:drill');
  const canExport = has('consume:summary:export');
  const printedBy = user?.displayName || user?.userName;

  const [dimension, setDimension] = useState<Dimension>(() =>
    urlText(readUrlParams(), 'dimension') === 'moc' ? 'moc' : 'day',
  );
  const [filters, setFilters] = useState<Filters>(() => {
    const url = readUrlParams();
    return {
      ...defaultFilters(),
      range: urlRange(url) ?? monthRange(),
      mocNos: (urlText(url, 'mocNos') || '').split(',').filter(Boolean),
    };
  });

  const [data, setData] = useState<ConsumeQrcodeSummaryResult | null>(null);
  const [reasons, setReasons] = useState<ConsumeQrcodeReasonResult | null>(null);
  const [reconcile, setReconcile] = useState<ConsumeQrcodeReconcileResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [mocs, setMocs] = useState<ConsumeSummaryMocOption[]>([]);
  const { exporting, runExport, jobModal } = useReportExport();

  useEffect(() => {
    fetchMocSummaryOptions()
      .then((res) => setMocs(res.mocs ?? []))
      .catch(() => setMocs([]));
  }, []);

  const rangeQuery = useMemo(() => rangeStrings(filters.range), [filters.range]);

  const query = useMemo<ConsumeSummaryQuery>(
    () => ({
      ...rangeQuery,
      dimension,
      mocNos: filters.mocNos.length ? filters.mocNos.join(',') : undefined,
    }),
    [dimension, filters.mocNos, rangeQuery],
  );

  const load = useCallback(async () => {
    if (!query.beginTime || !query.endTime) {
      message.warning('请选择有效的时间范围');
      return;
    }
    setLoading(true);
    try {
      const base = { ...rangeQuery };
      const [summaryResult, reasonResult, reconcileResult] = await Promise.all([
        fetchQrcodeSummary(query),
        fetchQrcodeReasons(base),
        fetchQrcodeReconcile(base),
      ]);
      setData(summaryResult);
      setReasons(reasonResult);
      setReconcile(reconcileResult);
    } catch (error) {
      message.error((error as Error).message);
      setData(null);
      setReasons(null);
      setReconcile(null);
    } finally {
      setLoading(false);
    }
  }, [message, query, rangeQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  const drillToLog = useCallback(
    (row: ConsumeQrcodeSummaryRow, payState?: number) => {
      if (!canDrill) {
        message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
        return;
      }
      const params = new URLSearchParams();
      if (dimension === 'day' && row.day) {
        params.set('beginTime', `${row.day} 00:00:00`);
        params.set('endTime', `${row.day} 23:59:59`);
      } else {
        if (rangeQuery.beginTime) params.set('beginTime', rangeQuery.beginTime);
        if (rangeQuery.endTime) params.set('endTime', rangeQuery.endTime);
        if (row.mocNo) params.set('mocNo', row.mocNo);
      }
      if (payState !== undefined) params.set('payState', String(payState));
      navigate(`/consume/report/qrcode-log?${params.toString()}`);
    },
    [canDrill, dimension, message, navigate, rangeQuery],
  );

  const drillOrder = useCallback(
    (orderId?: string | null) => {
      if (!canDrill) {
        message.warning('无明细权限（consume:summary:drill），请联系管理员授权');
        return;
      }
      const params = new URLSearchParams();
      if (rangeQuery.beginTime) params.set('beginTime', rangeQuery.beginTime);
      if (rangeQuery.endTime) params.set('endTime', rangeQuery.endTime);
      if (orderId) params.set('keyword', orderId);
      params.set('payState', '1');
      navigate(`/consume/report/qrcode-log?${params.toString()}`);
    },
    [canDrill, message, navigate, rangeQuery],
  );

  const drillLink = (row: ConsumeQrcodeSummaryRow, payState: number, content: string) => {
    if (!canDrill) return content;
    return (
      <Tooltip title={`查看支付日志（Pay_state=${payState}）`}>
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => drillToLog(row, payState)}>
          {content}
        </Button>
      </Tooltip>
    );
  };

  const allColumns = useMemo<Array<ColumnsType<ConsumeQrcodeSummaryRow>[number] & { colKey: string }>>(() => {
    const metricColumns: Array<ColumnsType<ConsumeQrcodeSummaryRow>[number] & { colKey: string }> = [
      {
        colKey: 'succCnt',
        key: 'succCnt',
        title: '成功笔数',
        dataIndex: 'succCnt',
        width: 100,
        align: 'right',
        render: (_, row) => drillLink(row, 1, intText(Number(row.succCnt ?? 0))),
      },
      {
        colKey: 'succFund',
        key: 'succFund',
        title: '成功金额',
        dataIndex: 'succFund',
        width: 120,
        align: 'right',
        render: (value) => (
          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(Number(value ?? 0))}</strong>
        ),
      },
      {
        colKey: 'failCnt',
        key: 'failCnt',
        title: '失败笔数',
        dataIndex: 'failCnt',
        width: 100,
        align: 'right',
        render: (_, row) => drillLink(row, 2, intText(Number(row.failCnt ?? 0))),
      },
      {
        colKey: 'timeoutCnt',
        key: 'timeoutCnt',
        title: '超时笔数',
        dataIndex: 'timeoutCnt',
        width: 100,
        align: 'right',
        render: (_, row) => drillLink(row, 3, intText(Number(row.timeoutCnt ?? 0))),
      },
      {
        colKey: 'otherCnt',
        key: 'otherCnt',
        title: '其他状态',
        dataIndex: 'otherCnt',
        width: 100,
        align: 'right',
        render: (value) => {
          const num = Number(value ?? 0);
          return num > 0 ? <Tag color="warning">{intText(num)}</Tag> : '0';
        },
      },
      {
        colKey: 'successRate',
        key: 'successRate',
        title: '成功率',
        dataIndex: 'successRate',
        width: 120,
        align: 'right',
        render: (value) => (
          <Tooltip title="成功笔数 ÷（成功笔数 + 失败笔数），超时笔数不计入分母">
            <Tag color={rateColor(Number(value ?? 0))} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {rateText(Number(value ?? 0))}
            </Tag>
          </Tooltip>
        ),
      },
      {
        colKey: 'successRateWithTimeout',
        key: 'successRateWithTimeout',
        title: '含超时成功率',
        dataIndex: 'successRateWithTimeout',
        width: 130,
        align: 'right',
        render: (value) => (
          <Tooltip title="成功笔数 ÷（成功笔数 + 失败笔数 + 超时笔数）">
            <Tag color={rateColor(Number(value ?? 0))} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {rateText(Number(value ?? 0))}
            </Tag>
          </Tooltip>
        ),
      },
      {
        colKey: 'totalCnt',
        key: 'totalCnt',
        title: '总笔数',
        dataIndex: 'totalCnt',
        width: 96,
        align: 'right',
        render: (value) => intText(Number(value ?? 0)),
      },
    ];

    if (dimension === 'moc') {
      return [
        { colKey: 'mocNo', key: 'mocNo', title: '机台号', dataIndex: 'mocNo', width: 130, fixed: 'left' as const, render: (value: string) => value || '-' },
        {
          colKey: 'mocName',
          key: 'mocName',
          title: '机台名称',
          dataIndex: 'mocName',
          width: 180,
          fixed: 'left' as const,
          ellipsis: true,
          render: (value: string) => value || '-',
        },
        ...metricColumns,
      ];
    }

    return [
      {
        colKey: 'day',
        key: 'day',
        title: '日期',
        dataIndex: 'day',
        width: 130,
        fixed: 'left' as const,
        render: (value: string, row) => (
          <Space size={4}>
            <span>{value || '-'}</span>
            {canDrill ? (
              <Tooltip title="查看该日全部支付日志">
                <Button type="link" size="small" style={{ padding: 0, fontSize: 12 }} onClick={() => drillToLog(row)}>
                  日志
                </Button>
              </Tooltip>
            ) : null}
          </Space>
        ),
      },
      ...metricColumns,
    ];
  }, [canDrill, dimension, drillToLog]);

  const columns = allColumns as ColumnsType<ConsumeQrcodeSummaryRow>;

  const summary = data?.summary;
  const totalCnt =
    Number(summary?.succCnt ?? 0) + Number(summary?.failCnt ?? 0) + Number(summary?.timeoutCnt ?? 0) + Number(summary?.otherCnt ?? 0);

  const summaryOf = (colKey: string): string => {
    if (colKey === 'day' || colKey === 'mocNo') return '合计';
    if (colKey === 'mocName') return '';
    if (!summary) return '';
    if (colKey === 'succCnt') return intText(summary.succCnt ?? 0);
    if (colKey === 'succFund') return money(summary.succFund ?? 0);
    if (colKey === 'failCnt') return intText(summary.failCnt ?? 0);
    if (colKey === 'timeoutCnt') return intText(summary.timeoutCnt ?? 0);
    if (colKey === 'otherCnt') return intText(summary.otherCnt ?? 0);
    if (colKey === 'successRate') return rateText(summary.successRate ?? 0);
    if (colKey === 'successRateWithTimeout') return rateText(summary.successRateWithTimeout ?? 0);
    if (colKey === 'totalCnt') return intText(totalCnt);
    return '';
  };

  const cellText = (colKey: string, row: ConsumeQrcodeSummaryRow): string => {
    if (colKey === 'day') return row.day || '';
    if (colKey === 'mocNo') return row.mocNo || '';
    if (colKey === 'mocName') return row.mocName || '';
    if (colKey === 'succCnt') return String(row.succCnt ?? 0);
    if (colKey === 'succFund') return money(row.succFund ?? 0);
    if (colKey === 'failCnt') return String(row.failCnt ?? 0);
    if (colKey === 'timeoutCnt') return String(row.timeoutCnt ?? 0);
    if (colKey === 'otherCnt') return String(row.otherCnt ?? 0);
    if (colKey === 'successRate') return rateText(row.successRate ?? 0);
    if (colKey === 'successRateWithTimeout') return rateText(row.successRateWithTimeout ?? 0);
    if (colKey === 'totalCnt') return String(row.totalCnt ?? 0);
    return '';
  };

  const onExport = () => {
    if (!canExport) {
      message.warning('无导出权限（consume:summary:export），请联系管理员授权');
      return;
    }
    void runExport(() => exportQrcodeSummary(query));
  };

  const handlePrint = () => {
    const rows = data?.list ?? [];
    if (rows.length === 0) {
      message.warning('当前没有可打印的数据');
      return;
    }
    const ok = printReport({
      title: '二维码消费汇总',
      subtitle: `统计区间 ${query.beginTime?.slice(0, 10) ?? '-'} 至 ${query.endTime?.slice(0, 10) ?? '-'}｜维度 ${dimension === 'moc' ? '按机台' : '按日'}${filters.mocNos.length ? `｜机台 ${filters.mocNos.join('、')}` : ''}`,
      printedBy,
      note: '成功率=成功/(成功+失败)；含超时成功率=成功/(成功+失败+超时)；其他状态为未识别的支付状态码',
      columns: allColumns.map((col) => ({
        title: String(col.title),
        align: (['day', 'mocNo', 'mocName'].includes(col.colKey) ? 'left' : 'right') as 'left' | 'right',
      })),
      rows: rows.map((row) => allColumns.map((col) => cellText(col.colKey, row))),
      summaryRow: allColumns.map((col) => summaryOf(col.colKey)),
      landscape: true,
    });
    if (!ok) message.warning('浏览器拦截了新窗口，请允许本站弹出窗口后再打印');
  };

  const reasonItems = reasons?.items ?? [];
  const reasonTotal = reasons?.total ?? 0;
  const reasonMax = reasonItems.reduce((max, item) => Math.max(max, Number(item.cnt ?? 0)), 0);

  const reconcileColumns: ColumnsType<ConsumeQrcodeReconcileRow> = [
    { title: '消费时间', dataIndex: 'consumeTime', width: 164, render: (value) => formatTime(value) },
    { title: '订单号', dataIndex: 'orderId', width: 190, ellipsis: true, render: (value) => value || '-' },
    {
      title: '人员',
      key: 'person',
      width: 150,
      ellipsis: true,
      render: (_, row) => {
        const text = [row.personNo, row.personName].filter(Boolean).join(' ');
        return text || '-';
      },
    },
    {
      title: '机台',
      key: 'moc',
      width: 170,
      ellipsis: true,
      render: (_, row) => [row.mocNo, row.mocName].filter(Boolean).join(' ') || '-',
    },
    {
      title: '金额',
      dataIndex: 'fund',
      width: 100,
      align: 'right',
      render: (value) => <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(Number(value ?? 0))}</strong>,
    },
    {
      title: '平台返回摘要（前 200 字）',
      dataIndex: 'recvInfo',
      ellipsis: true,
      render: (value) => {
        const text = String(value ?? '');
        if (!text) return '-';
        return <Tooltip title={text}>{text}</Tooltip>;
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 96,
      fixed: 'right',
      render: (_, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} disabled={!canDrill} onClick={() => drillOrder(row.orderId)}>
          查看日志
        </Button>
      ),
    },
  ];

  const hints: Array<string | null | undefined> = [
    summary?.unknownWarning || null,
    data && data.includeHistory === false
      ? '二维码消费汇总仅统计 XF_PayRecord 当前表数据（支付记录不归档历史表）。'
      : null,
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="二维码消费汇总"
        description={
          '按日或按机台统计二维码支付的成功、失败、超时与其他状态笔数及成功率\n' +
          '成功率=成功/(成功+失败)，含超时成功率=成功/(成功+失败+超时)；点击笔数可下钻支付日志'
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
              value={dimension}
              onChange={(value) => setDimension(value as Dimension)}
              options={[
                { value: 'day', label: '按日' },
                { value: 'moc', label: '按机台' },
              ]}
            />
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
              style={{ minWidth: 190, maxWidth: 320 }}
              placeholder="机台（多选，可选）"
              value={filters.mocNos}
              onChange={(value) => setFilters((prev) => ({ ...prev, mocNos: value }))}
              options={mocs.map((item) => ({ value: item.mocNo, label: `${item.mocNo} ${item.mocName || ''}` }))}
            />
            <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => void load()}>
              查询
            </Button>
            <Button onClick={() => setFilters(defaultFilters())}>重置</Button>
          </Space>
        </Space>
      </Card>

      {hints.some((item) => Boolean(item)) ? (
        <Card styles={{ body: { padding: '10px 16px' } }}>
          <ConsumeHint items={hints} type={summary?.unknownWarning ? 'warning' : 'info'} />
        </Card>
      ) : null}

      <Card styles={{ body: { padding: '12px 16px' } }}>
        <ReportStatBar
          items={[
            { label: '总笔数', value: intText(totalCnt), hint: '成功+失败+超时+其他状态' },
            { label: '成功笔数', value: intText(summary?.succCnt ?? 0) },
            { label: '成功金额', value: <span style={fundStyle(summary?.succFund ?? 0)}>{money(summary?.succFund ?? 0)}</span> },
            { label: '失败笔数', value: intText(summary?.failCnt ?? 0), hint: '支付平台返回失败（Pay_state=2）' },
            { label: '超时笔数', value: intText(summary?.timeoutCnt ?? 0), hint: '平台超时未返回（Pay_state=3）' },
            { label: '其他状态', value: intText(summary?.otherCnt ?? 0), hint: '未识别的支付状态码，需人工确认' },
            {
              label: '成功率',
              value: rateText(summary?.successRate ?? 0),
              hint: '成功笔数 ÷（成功笔数 + 失败笔数）',
            },
            {
              label: '含超时成功率',
              value: rateText(summary?.successRateWithTimeout ?? 0),
              hint: '成功笔数 ÷（成功笔数 + 失败笔数 + 超时笔数）',
            },
          ]}
        />
      </Card>

      <Card
        title={dimension === 'moc' ? '按机台汇总' : '按日汇总'}
        styles={{ body: { padding: 0 } }}
        extra={
          !canDrill ? (
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              无下钻权限（consume:summary:drill），笔数不可点击
            </Typography.Text>
          ) : null
        }
      >
        <Table<ConsumeQrcodeSummaryRow>
          rowKey={(row) => (dimension === 'moc' ? `moc-${row.mocNo ?? ''}` : `day-${row.day ?? ''}`)}
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={data?.list ?? []}
          scroll={{ x: dimension === 'moc' ? 1240 : 1060 }}
          pagination={false}
          locale={{ emptyText: emptyText('所选范围内没有二维码支付记录，请调整时间或机台筛选') }}
          summary={() => (
            <Table.Summary fixed>
              <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
                {allColumns.map((col, index) => (
                  <Table.Summary.Cell key={String(col.key)} index={index} align={col.align}>
                    {summaryOf(col.colKey)}
                  </Table.Summary.Cell>
                ))}
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Card>

      <Card
        title="支付失败原因分布"
        styles={{ body: { padding: '12px 16px' } }}
        extra={
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Pay_state=2，按平台返回信息前 50 字归并；共 {intText(reasonTotal)} 笔
          </Typography.Text>
        }
      >
        {reasonItems.length === 0 ? (
          <Typography.Text type="secondary">所选区间内没有支付平台返回失败的记录</Typography.Text>
        ) : (
          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            {reasonItems.map((item, index) => {
              const cnt = Number(item.cnt ?? 0);
              const width = reasonMax > 0 ? Math.max(4, (cnt / reasonMax) * 100) : 0;
              const percent = reasonTotal > 0 ? (cnt / reasonTotal) * 100 : 0;
              return (
                <div key={`${index}-${item.reason}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 22, textAlign: 'right', color: '#8c8c8c', fontWeight: 600 }}>{index + 1}</span>
                  <Tooltip title={item.reason}>
                    <span
                      style={{
                        width: 300,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontSize: 13,
                      }}
                    >
                      {item.reason || '未知'}
                    </span>
                  </Tooltip>
                  <div style={{ flex: 1, background: '#f5f5f5', borderRadius: 3, height: 14, overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${width}%`,
                        height: '100%',
                        borderRadius: 3,
                        background: 'linear-gradient(90deg,#ffbb96,#fa541c)',
                      }}
                    />
                  </div>
                  <span style={{ width: 84, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                    {intText(cnt)} 笔
                  </span>
                  <span style={{ width: 68, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#8c8c8c' }}>
                    {percent.toFixed(2)}%
                  </span>
                </div>
              );
            })}
          </Space>
        )}
      </Card>

      <Card
        title={
          <Space size={8}>
            <span>待核对清单：支付成功但无消费流水</span>
            <Tag color={(reconcile?.total ?? 0) > 0 ? 'warning' : 'default'}>{intText(reconcile?.total ?? 0)} 笔</Tag>
            <Typography.Text type="secondary" style={{ fontWeight: 400, fontSize: 12 }}>
              涉及金额 {money(reconcile?.fund ?? 0)}
            </Typography.Text>
          </Space>
        }
        styles={{ body: { padding: 0 } }}
        extra={
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Pay_state=1 且无对应 XF_Consume（订单号匹配失败）的记录，仅只读展示，需人工核实是否补录或冲正（V5503）
          </Typography.Text>
        }
      >
        <Table<ConsumeQrcodeReconcileRow>
          rowKey={(row) => String(row.idKey)}
          size="small"
          loading={loading}
          columns={reconcileColumns}
          dataSource={reconcile?.items ?? []}
          scroll={{ x: 1100 }}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
          locale={{ emptyText: emptyText('没有待核对的支付记录（支付成功均有对应消费流水）') }}
        />
      </Card>

      {jobModal}
    </div>
  );
}
