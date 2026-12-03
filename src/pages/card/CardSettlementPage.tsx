import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Input,
  Modal,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleTwoTone, CloseCircleTwoTone, ReloadOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import {
  backfillSettlementRun,
  createSettlementRun,
  fetchSettlementGates,
  fetchSettlementLastDate,
  fetchSettlementRuns,
  fetchSettlementSummary,
} from '@/services/report';
import type {
  SettlementGates,
  SettlementLastDate,
  SettlementRun,
  SettlementSummary,
} from '@/types/report';
import { formatDateTime } from './shared';

/**
 * 财务结算：口径完全复用 CS 的 uFinancialSettle，BS 只负责建单、门禁与结果登记。
 * 结算截止日期必须早于今天 Settle.MinDaysBefore 天，且晚于上次结算日。
 */
export default function CardSettlementPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExecute = hasAny(['card:settlement:execute']);

  const [lastDate, setLastDate] = useState<SettlementLastDate | null>(null);
  const [gates, setGates] = useState<SettlementGates | null>(null);
  const [summary, setSummary] = useState<SettlementSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const [runs, setRuns] = useState<SettlementRun[]>([]);
  const [runsTotal, setRunsTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [runsLoading, setRunsLoading] = useState(false);

  const [cutoff, setCutoff] = useState<Dayjs | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [backfillTarget, setBackfillTarget] = useState<SettlementRun | null>(null);
  const [backfillForm, setBackfillForm] = useState({ personCount: '', supplyTotal: '', consumeTotal: '', note: '' });
  const [backfillRunning, setBackfillRunning] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [last, gate, sum] = await Promise.all([
        fetchSettlementLastDate(),
        fetchSettlementGates(),
        fetchSettlementSummary().catch(() => null),
      ]);
      setLastDate(last);
      setGates(gate);
      setSummary(sum);
      setCutoff((prev) => prev ?? dayjs(gate.earliestCutoff));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载结算信息失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    try {
      const result = await fetchSettlementRuns({ page, pageSize });
      setRuns(result.items);
      setRunsTotal(result.total);
    } catch (error) {
      setRuns([]);
      setRunsTotal(0);
      message.error(error instanceof Error ? error.message : '加载结算记录失败');
    } finally {
      setRunsLoading(false);
    }
  }, [message, page, pageSize]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const allPassed = useMemo(() => (gates?.items ?? []).every((item) => item.passed), [gates]);
  const phraseOk = Boolean(gates) && confirmText.trim() === (gates?.confirmText ?? '__');

  const submit = async () => {
    if (!cutoff || !gates) return;
    setSubmitting(true);
    try {
      const result = await createSettlementRun({
        CutoffDate: cutoff.format('YYYY-MM-DD'),
        ConfirmText: confirmText.trim(),
      });
      message.success(`结算任务已创建：Run ${result.runId}，区间 ${result.from} 至 ${result.settleDate}`);
      setConfirmText('');
      await loadOverview();
      await loadRuns();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '创建结算任务失败');
    } finally {
      setSubmitting(false);
    }
  };

  const openBackfill = (run: SettlementRun) => {
    setBackfillTarget(run);
    setBackfillForm({ personCount: '', supplyTotal: '', consumeTotal: '', note: '' });
  };

  const submitBackfill = async () => {
    if (!backfillTarget) return;
    setBackfillRunning(true);
    try {
      const result = await backfillSettlementRun(backfillTarget.runId, {
        SettleDate: backfillTarget.settleDate ?? undefined,
        PersonCount: Number(backfillForm.personCount || 0),
        SupplyTotal: Number(backfillForm.supplyTotal || 0),
        ConsumeTotal: Number(backfillForm.consumeTotal || 0),
        Note: backfillForm.note.trim() || undefined,
      });
      if (result.needReview) {
        message.warning(result.message);
      } else {
        message.success(result.message);
      }
      setBackfillTarget(null);
      await loadRuns();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '回填失败');
    } finally {
      setBackfillRunning(false);
    }
  };

  const columns: ColumnsType<SettlementRun> = [
    { title: 'Run', dataIndex: 'runId', width: 80 },
    { title: '结算日期', dataIndex: 'settleDate', width: 120, render: (value: string | null) => value || '-' },
    {
      title: '区间',
      key: 'range',
      width: 220,
      render: (_value, row) => `${row.fromDate ?? '-'} ~ ${row.toDate ?? '-'}`,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (value: number, row) => (
        <Tag color={value === 2 ? 'green' : value === 1 ? 'processing' : 'red'}>{row.statusText}</Tag>
      ),
    },
    { title: '人数', dataIndex: 'personCount', width: 90, align: 'right' },
    { title: '充值合计', dataIndex: 'supplyTotal', width: 120, align: 'right', render: (value: string) => `¥${value}` },
    { title: '消费合计', dataIndex: 'consumeTotal', width: 120, align: 'right', render: (value: string) => `¥${value}` },
    { title: '说明', dataIndex: 'message', ellipsis: true, render: (value: string | null) => value || '-' },
    { title: '创建人', dataIndex: 'createUser', width: 100, render: (value: string | null) => value || '-' },
    { title: '创建时间', dataIndex: 'createTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '操作',
      width: 100,
      fixed: 'right',
      render: (_value, row) =>
        row.canBackfill ? (
          <Button type="link" size="small" onClick={() => openBackfill(row)}>
            回填结果
          </Button>
        ) : (
          <span className="card-muted">-</span>
        ),
    },
  ];

  return (
    <div className="system-workspace system-page-single">
      <Row gutter={12} style={{ marginBottom: 12 }}>
        <Col span={6}>
          <Card size="small" loading={loading}>
            <Statistic title="上次结算日期" value={lastDate?.lastDate ?? '无记录'} />
            <Typography.Text type="secondary">{lastDate?.message ?? ''}</Typography.Text>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" loading={loading}>
            <Statistic title="本次应从" value={lastDate?.nextFrom ?? '-'} suffix="起算" />
            <Typography.Text type="secondary">最晚可结算至 {lastDate?.earliestCutoff ?? '-'}</Typography.Text>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" loading={loading}>
            <Statistic title="待执行结算单" value={gates?.pendingRuns ?? 0} suffix="条" />
            <Typography.Text type="secondary">由 CS 结算程序执行后回填</Typography.Text>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" loading={loading}>
            <Statistic title="账户累计余额" value={summary?.balance ?? '0.00'} prefix="¥" />
            <Typography.Text type="secondary">
              在用 {summary?.personCount ?? 0} 人 · 充值 {summary?.supply ?? '0.00'}
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="执行门禁"
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={loadOverview}>
            刷新
          </Button>
        }
        style={{ marginBottom: 12 }}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={6}>
          {(gates?.items ?? []).map((item) => (
            <Space key={item.key} size={8} wrap>
              {item.passed ? (
                <CheckCircleTwoTone twoToneColor="#52c41a" />
              ) : (
                <CloseCircleTwoTone twoToneColor="#ff4d4f" />
              )}
              <Typography.Text strong>{item.name}</Typography.Text>
              <Typography.Text type="secondary">{item.detail}</Typography.Text>
              {!item.passed && item.action ? (
                <Link to={item.action} className="card-link">
                  前往处理
                </Link>
              ) : null}
            </Space>
          ))}
          {!gates ? <Typography.Text type="secondary">门禁状态加载中…</Typography.Text> : null}
        </Space>
      </Card>

      <Card size="small" title="创建结算任务" style={{ marginBottom: 12 }}>
        <Descriptions size="small" column={2} style={{ marginBottom: 12 }}>
          <Descriptions.Item label="日期下限">
            必须早于今天 {gates?.minDaysBefore ?? lastDate?.minDaysBefore ?? 5} 天（最晚{' '}
            {gates?.earliestCutoff ?? lastDate?.earliestCutoff ?? '-'}）
          </Descriptions.Item>
          <Descriptions.Item label="顺序要求">
            必须晚于上次结算日 {gates?.lastDate ?? '（无历史结算）'}
          </Descriptions.Item>
          <Descriptions.Item label="备份有效期">{gates?.backupValidHours ?? 24} 小时</Descriptions.Item>
          <Descriptions.Item label="执行口径">复用 CS uFinancialSettle，BS 不改写余额</Descriptions.Item>
        </Descriptions>

        {!allPassed && gates ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="门禁未全部通过，提交会被后端拒绝"
            description="请先开启维护模式并完成一次有效备份，同时确保 CS 端已退出且没有运行中的维护作业。"
          />
        ) : null}

        <Space wrap size={10}>
          <DatePicker
            value={cutoff}
            allowClear={false}
            disabledDate={(current) =>
              Boolean(
                current &&
                  (current >= dayjs().startOf('day') ||
                    (gates?.earliestCutoff ? current > dayjs(gates.earliestCutoff) : false)),
              )
            }
            onChange={(value) => setCutoff(value)}
          />
          <Input
            style={{ width: 240 }}
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder={`确认短语：${gates?.confirmText ?? '确认结算'}`}
          />
          <Button
            type="primary"
            loading={submitting}
            disabled={!canExecute || !allPassed || !phraseOk || !cutoff}
            onClick={submit}
          >
            创建结算任务
          </Button>
          {!canExecute ? <Typography.Text type="secondary">无执行权限（card:settlement:execute）</Typography.Text> : null}
          {canExecute && !phraseOk ? <Typography.Text type="secondary">确认短语不一致</Typography.Text> : null}
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          创建后作业状态为「待 CS 执行」，需在 CS 结算程序中按同一截止日期执行，完成后由管理员回填结果。
        </Typography.Text>
      </Card>

      <Card size="small" title="结算记录">
        <Table
          rowKey="runId"
          size="small"
          loading={runsLoading}
          dataSource={runs}
          columns={columns}
          scroll={{ x: 1400 }}
          pagination={{
            current: page,
            pageSize,
            total: runsTotal,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      <Modal
        title={backfillTarget ? `回填结算结果（Run ${backfillTarget.runId}）` : '回填结算结果'}
        open={Boolean(backfillTarget)}
        onCancel={() => setBackfillTarget(null)}
        onOk={submitBackfill}
        okText="提交回填"
        confirmLoading={backfillRunning}
        width={520}
      >
        <Typography.Paragraph type="secondary">
          结算日期 {backfillTarget?.settleDate ?? '-'}，区间 {backfillTarget?.fromDate ?? '-'} ~ {backfillTarget?.toDate ?? '-'}。
          回填仅登记结果，不改写账户余额；后端会与 ST_PersonAccount 累计对账，差异超过 0.01 会标记需复核。
        </Typography.Paragraph>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input
            addonBefore="结算人数"
            value={backfillForm.personCount}
            onChange={(event) => setBackfillForm((prev) => ({ ...prev, personCount: event.target.value }))}
          />
          <Input
            addonBefore="充值合计"
            value={backfillForm.supplyTotal}
            onChange={(event) => setBackfillForm((prev) => ({ ...prev, supplyTotal: event.target.value }))}
          />
          <Input
            addonBefore="消费合计"
            value={backfillForm.consumeTotal}
            onChange={(event) => setBackfillForm((prev) => ({ ...prev, consumeTotal: event.target.value }))}
          />
          <Input
            addonBefore="备注"
            value={backfillForm.note}
            onChange={(event) => setBackfillForm((prev) => ({ ...prev, note: event.target.value }))}
          />
        </Space>
      </Modal>
    </div>
  );
}
