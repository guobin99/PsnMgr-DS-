import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Card, Col, DatePicker, Input, Row, Select, Space, Statistic, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { exportFundDetail, fetchFundDetail } from '@/services/report';
import type { FundDetailReport } from '@/types/report';
import { DeptScopeSelect, ReportTable, checkRangeDays, joinDeptNos } from './reportShared';

const TYPE_OPTIONS = [
  { value: 'RECHARGE', label: '充值存款' },
  { value: 'TAKE', label: '用户取款' },
  { value: 'TRANSFER', label: '小金额转账' },
  { value: 'SUBSIDY', label: '补贴发放' },
  { value: 'CONSUME', label: '消费扣款' },
  { value: 'REFUND', label: '销户退款' },
  { value: 'ALTER', label: '换卡工本费' },
];

const DIRECTION_OPTIONS = [
  { value: 'IN', label: '仅入账' },
  { value: 'OUT', label: '仅出账' },
  { value: 'INTERNAL', label: '仅内部划转' },
];

/**
 * 资金明细报表：把 7 张流水表投影成统一结构后合并排序（后端逐源取最近 N 行再归并）。
 * 单区间扫描量有上限，页码越界会返回 40930，页面直接提示收窄时间范围。
 */
export default function FundDetailReportPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['card:report:fundDetail:export']);

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [types, setTypes] = useState<string[]>([]);
  const [direction, setDirection] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');
  const [deptNos, setDeptNos] = useState<string[]>([]);

  const [data, setData] = useState<FundDetailReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const buildQuery = useCallback(
    () => ({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      types: types.length > 0 ? types.join(',') : undefined,
      direction,
      keyword: keyword.trim() || undefined,
      deptNos: joinDeptNos(deptNos),
      page,
      pageSize,
    }),
    [range, types, direction, keyword, deptNos, page, pageSize],
  );

  const load = useCallback(async () => {
    const invalid = checkRangeDays(range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD'));
    if (invalid) {
      message.warning(invalid);
      return;
    }
    setLoading(true);
    try {
      setData(await fetchFundDetail(buildQuery()));
    } catch (error) {
      setData(null);
      message.error(error instanceof Error ? error.message : '读取资金明细失败');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, message, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const doExport = async () => {
    setExporting(true);
    try {
      await exportFundDetail(buildQuery());
      message.success('导出已开始');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const totals = useMemo(
    () => ({
      in: data?.directions?.In ?? '0.00',
      out: data?.directions?.Out ?? '0.00',
      net: data?.directions?.Net ?? '0.00',
      count: data?.directions?.Count ?? 0,
    }),
    [data],
  );

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" className="filter-card">
        <Space wrap size={10}>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            onChange={(values) => {
              if (!values?.[0] || !values[1]) return;
              setPage(1);
              setRange([values[0], values[1]]);
            }}
          />
          <Select
            mode="multiple"
            allowClear
            style={{ width: 260 }}
            maxTagCount="responsive"
            placeholder="全部业务类型"
            value={types}
            options={TYPE_OPTIONS}
            onChange={(values) => {
              setPage(1);
              setTypes(values as string[]);
            }}
          />
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部方向"
            value={direction}
            options={DIRECTION_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setDirection(value);
            }}
          />
          <DeptScopeSelect
            value={deptNos}
            onChange={(next) => {
              setPage(1);
              setDeptNos(next);
            }}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 200 }}
            placeholder="人员编号/姓名/卡号"
            value={keyword}
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
            onPressEnter={() => {
              setPage(1);
              void load();
            }}
          />
          <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={load}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={doExport}>
            导出
          </Button>
        </Space>
      </Card>

      <Row gutter={12} style={{ marginBottom: 12 }}>
        <Col span={6}>
          <Card size="small">
            <Statistic title="入账合计" value={totals.in} prefix="¥" valueStyle={{ color: '#cf1322' }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="出账合计" value={totals.out} prefix="¥" valueStyle={{ color: '#389e0d' }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="净额" value={totals.net} prefix="¥" />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="流水笔数" value={totals.count} suffix="笔" />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="流水明细"
        extra={
          <Space>
            <Typography.Text type="secondary">
              期间 {data?.from ?? '-'} 至 {data?.to ?? '-'}
            </Typography.Text>
            {direction ? <Tag color="blue">{DIRECTION_OPTIONS.find((item) => item.value === direction)?.label}</Tag> : null}
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="七类流水（充值、取款、转账、补贴、消费、销户退款、换卡工本费）合并展示，按操作时间倒序"
          description="单次查询会逐表扫描最近 2 万行，跨度过大时请收窄时间范围或指定业务类型；导出行数上限由系统参数 Report.ExportMaxRows 控制。"
        />
        <ReportTable
          result={data?.table ?? null}
          loading={loading}
          emptyText="所选条件没有资金流水"
          pagination={{
            current: page,
            pageSize,
            total: data?.table.paging.total ?? 0,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>
    </div>
  );
}
