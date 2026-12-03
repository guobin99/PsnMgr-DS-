import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, DatePicker, Space, Tabs, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import {
  exportBalanceReport,
  fetchBalanceDetail,
  fetchBalanceSummary,
  joinViewColumns,
} from '@/services/report';
import type { BalanceDetailReport, BalanceSummaryReport, BalanceViewColumn } from '@/types/report';
import { DeptScopeSelect, ReportTable, joinDeptNos } from './reportShared';

const VIEW_COLUMNS: Array<{ value: BalanceViewColumn; label: string }> = [
  { value: 'small', label: '小账户余额' },
  { value: 'subsidy', label: '补贴余额' },
  { value: 'state', label: '卡状态' },
  { value: 'ending', label: '期末余额' },
];

const SOURCE_META: Record<string, { text: string; color: string; hint: string }> = {
  realtime: { text: '实时余额', color: 'green', hint: '直接读取 ST_Card 当前余额' },
  snapshot: { text: '期末快照', color: 'blue', hint: '取自 BS_ReportSnapshot 的历史快照' },
  estimate: { text: '实时推算', color: 'orange', hint: '缺少快照，按当前余额推算，仅作参考' },
};

/**
 * 账户余额表：截止日期为今天时读实时余额，早于今天优先读快照。
 * 快照缺失会返回 estimate 并给出警告，页面必须显式提示，避免把推算值当账实数据。
 */
export default function BalanceReportPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['card:report:balance:export']);

  const [asOf, setAsOf] = useState<Dayjs>(dayjs());
  const [deptNos, setDeptNos] = useState<string[]>([]);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [viewColumns, setViewColumns] = useState<BalanceViewColumn[]>(['small', 'subsidy']);

  const [summary, setSummary] = useState<BalanceSummaryReport | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [detail, setDetail] = useState<BalanceDetailReport | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [tab, setTab] = useState<'summary' | 'detail'>('summary');
  const [exporting, setExporting] = useState(false);

  const baseParams = useMemo(
    () => ({
      asOf: asOf.format('YYYY-MM-DD'),
      deptNos: joinDeptNos(deptNos),
      includeDeleted,
      viewColumns: joinViewColumns(viewColumns),
    }),
    [asOf, deptNos, includeDeleted, viewColumns],
  );

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      setSummary(await fetchBalanceSummary(baseParams));
    } catch (error) {
      setSummary(null);
      message.error(error instanceof Error ? error.message : '读取账户余额表失败');
    } finally {
      setSummaryLoading(false);
    }
  }, [baseParams, message]);

  const loadDetail = useCallback(async () => {
    setDetailLoading(true);
    try {
      setDetail(await fetchBalanceDetail({ ...baseParams, page, pageSize }));
    } catch (error) {
      setDetail(null);
      message.error(error instanceof Error ? error.message : '读取余额明细失败');
    } finally {
      setDetailLoading(false);
    }
  }, [baseParams, message, page, pageSize]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  // 筛选条件变化后回到第一页，避免停在越界页码上
  useEffect(() => {
    setPage(1);
  }, [baseParams]);

  useEffect(() => {
    if (tab === 'detail') void loadDetail();
  }, [tab, loadDetail]);

  const doExport = async () => {
    setExporting(true);
    try {
      await exportBalanceReport(baseParams);
      message.success('导出已开始');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const source = tab === 'summary' ? summary?.source : detail?.source;
  const meta = SOURCE_META[source ?? 'realtime'];
  const warning = tab === 'summary' ? summary?.warning : undefined;

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" className="filter-card">
        <Space wrap size={10}>
          <span className="card-toolbar-label">截止日期</span>
          <DatePicker
            value={asOf}
            allowClear={false}
            disabledDate={(current) => Boolean(current && current > dayjs().endOf('day'))}
            onChange={(value) => {
              if (value) {
                setPage(1);
                setAsOf(value);
              }
            }}
          />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} />
          <Checkbox checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)}>
            含已注销人员
          </Checkbox>
          <Checkbox.Group
            value={viewColumns}
            options={VIEW_COLUMNS}
            onChange={(values) => setViewColumns(values as BalanceViewColumn[])}
          />
          <Button
            type="primary"
            icon={<ReloadOutlined />}
            loading={summaryLoading || detailLoading}
            onClick={() => {
              void loadSummary();
              if (tab === 'detail') void loadDetail();
            }}
          >
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={doExport}>
            导出
          </Button>
        </Space>
      </Card>

      <Card size="small">
        <Space style={{ marginBottom: 12 }} wrap>
          <Tag color={meta?.color}>{meta?.text ?? source ?? '-'}</Tag>
          <Typography.Text type="secondary">{meta?.hint}</Typography.Text>
          <Typography.Text type="secondary">
            汇总合计余额 ¥{String(summary?.table.summary?.cardBalance ?? '0.00')}；人数{' '}
            {String(summary?.table.summary?.personCount ?? 0)}
          </Typography.Text>
        </Space>

        {warning ? <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={warning} /> : null}

        <Tabs
          activeKey={tab}
          onChange={(key) => setTab(key as 'summary' | 'detail')}
          items={[
            {
              key: 'summary',
              label: '部门汇总',
              children: (
                <ReportTable
                  result={summary?.table ?? null}
                  loading={summaryLoading}
                  pageSize={0}
                  emptyText="所选截止日期没有余额数据"
                />
              ),
            },
            {
              key: 'detail',
              label: '人员明细',
              children: (
                <>
                  <div className="system-toolbar">
                    <Typography.Text type="secondary">
                      本页余额合计 ¥{String(detail?.table.summary?.cardBalance ?? '0.00')}；全部余额合计 ¥
                      {String(detail?.table.summary?.allBalance ?? '0.00')}
                    </Typography.Text>
                    <Typography.Text type="secondary">按部门编号、人员编号排序</Typography.Text>
                  </div>
                  <ReportTable
                    result={detail?.table ?? null}
                    loading={detailLoading}
                    emptyText="没有符合条件的人员"
                    pagination={{
                      current: page,
                      pageSize,
                      total: detail?.table.paging.total ?? 0,
                      onChange: (nextPage, nextSize) => {
                        setPage(nextPage);
                        setPageSize(nextSize);
                      },
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
