import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Card, Col, DatePicker, Input, Radio, Row, Space, Statistic, Switch, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { exportCardStateReport, fetchCardStateReport, fetchCardStateTrend } from '@/services/report';
import type { CardStateReport, CardStateTrend } from '@/types/report';
import { DeptScopeSelect, ReportTable, joinDeptNos } from './reportShared';

/** 卡状态统计表：实时口径按 ST_Card 聚合，日报口径读 CS 的 ST_EveryDayCard */
export default function CardStateReportPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['card:report:cardState:export']);

  const [statDate, setStatDate] = useState<Dayjs>(dayjs());
  const [source, setSource] = useState<'realtime' | 'daily'>('realtime');
  const [deptNos, setDeptNos] = useState<string[]>([]);
  const [typeNos, setTypeNos] = useState('');
  const [compare, setCompare] = useState(true);

  const [data, setData] = useState<CardStateReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [trend, setTrend] = useState<CardStateTrend | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await fetchCardStateReport({
          statDate: statDate.format('YYYY-MM-DD'),
          deptNos: joinDeptNos(deptNos),
          typeNos: typeNos.trim() || undefined,
          source,
          compare: compare && source === 'realtime',
        }),
      );
    } catch (error) {
      setData(null);
      message.error(error instanceof Error ? error.message : '读取卡状态统计表失败');
    } finally {
      setLoading(false);
    }
  }, [statDate, deptNos, typeNos, source, compare, message]);

  const loadTrend = useCallback(async () => {
    setTrendLoading(true);
    try {
      setTrend(await fetchCardStateTrend({ months: 12, deptNos: joinDeptNos(deptNos) }));
    } catch {
      setTrend(null);
    } finally {
      setTrendLoading(false);
    }
  }, [deptNos]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadTrend();
  }, [loadTrend]);

  const doExport = async () => {
    setExporting(true);
    try {
      await exportCardStateReport({
        statDate: statDate.format('YYYY-MM-DD'),
        deptNos: joinDeptNos(deptNos),
        typeNos: typeNos.trim() || undefined,
      });
      message.success('导出已开始');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const totals = useMemo(() => {
    const summary = data?.table.summary ?? {};
    return {
      normal: Number(summary.normal ?? NaN),
      loss: Number(summary.loss ?? NaN),
      frozen: Number(summary.frozen ?? NaN),
    };
  }, [data]);

  const trendMax = useMemo(
    () => Math.max(1, ...(trend?.items ?? []).map((item) => item.total)),
    [trend],
  );

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" className="filter-card">
        <Space wrap size={10}>
          <Radio.Group
            value={source}
            optionType="button"
            buttonStyle="solid"
            onChange={(event) => setSource(event.target.value as 'realtime' | 'daily')}
            options={[
              { value: 'realtime', label: '实时统计' },
              { value: 'daily', label: '日报口径' },
            ]}
          />
          <DatePicker
            value={statDate}
            allowClear={false}
            disabled={source === 'realtime'}
            onChange={(value) => {
              if (value) setStatDate(value);
            }}
          />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} />
          <Input
            allowClear
            style={{ width: 150 }}
            placeholder="帐户类别编号（逗号分隔）"
            value={typeNos}
            onChange={(event) => setTypeNos(event.target.value)}
          />
          <Space size={6}>
            <Typography.Text type="secondary">对比上月</Typography.Text>
            <Switch checked={compare} onChange={setCompare} size="small" disabled={source === 'daily'} />
          </Space>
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
            <Statistic title="卡片总数" value={data?.total ?? 0} suffix="张" />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="正常" value={Number.isFinite(totals.normal) ? totals.normal : 0} valueStyle={{ color: '#389e0d' }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic title="挂失" value={Number.isFinite(totals.loss) ? totals.loss : 0} valueStyle={{ color: '#d48806' }} />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title="上月对比"
              value={data?.compare ? Number(data.compare.delta) : 0}
              suffix={data?.compare ? `（上月 ${data.compare.lastMonth} 张）` : '（未取上月）'}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="按部门统计" extra={<Tag>{data?.source === 'daily' ? '日报口径' : '实时口径'}</Tag>} style={{ marginBottom: 12 }}>
        {data?.warning ? <Alert type="info" showIcon style={{ marginBottom: 12 }} message={data.warning} /> : null}
        <ReportTable result={data?.table ?? null} loading={loading} pageSize={0} emptyText="没有可以统计的卡片" />
      </Card>

      <Card size="small" title="部门 × 帐户类别矩阵" style={{ marginBottom: 12 }}>
        <ReportTable
          result={data?.matrix ?? null}
          loading={loading}
          pageSize={0}
          emptyText={source === 'daily' ? '日报口径不提供矩阵，请切换到实时统计' : '没有可以统计的卡片'}
        />
      </Card>

      <Card size="small" title="近 12 个月趋势" loading={trendLoading}>
        {(trend?.items ?? []).length === 0 ? (
          <Typography.Text type="secondary">暂无趋势数据</Typography.Text>
        ) : (
          <div className="report-trend">
            {(trend?.items ?? []).map((item) => (
              <div key={item.period} className="report-trend-row">
                <span className="report-trend-label">{item.period}</span>
                <div className="report-trend-bar">
                  <div className="report-trend-bar-fill" style={{ width: `${(item.total / trendMax) * 100}%` }} />
                </div>
                <span className="report-trend-value">
                  {item.total} 张{item.loss > 0 ? ` · 挂失 ${item.loss}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
