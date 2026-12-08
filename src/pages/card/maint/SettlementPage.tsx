import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { AuditOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { MaintJob } from '@/types/systemConfig';
import type { MaintEnvInfo, SettlePreviewResult, SettleSegment } from '@/types/cardMaint';
import { fetchJobs, fetchMaintEnv, fetchSettlePreview, submitSettle } from '@/services/cardMaint';
import { fetchCardDeptTree } from '@/services/card';
import type { CardDeptNode } from '@/types/card';
import {
  DomainTip,
  JobDrawer,
  JobStatusTag,
  MaintPageHeader,
  formatTime,
  intText,
  money,
} from './maintShared';
import type { GateEntry } from './maintShared';

/** 部门扁平列表 → 带层级缩进的下拉项（结算范围可按部门缩小，文档 8.1） */
function deptOptions(nodes: CardDeptNode[]): Array<{ value: string; label: string }> {
  return nodes
    .filter((node) => Boolean(node.deptNo))
    .map((node) => ({
      value: String(node.deptNo),
      label: `${'　'.repeat(Math.max(0, (node.level ?? 1) - 1))}${node.deptName ?? node.deptNo}`,
    }));
}

export default function CardSettlementPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canExec = has('card:settlement:exec');

  const [env, setEnv] = useState<MaintEnvInfo | null>(null);
  const [settleDate, setSettleDate] = useState<Dayjs | null>(null);
  const [deptNos, setDeptNos] = useState<string[]>([]);
  const [depts, setDepts] = useState<CardDeptNode[]>([]);
  const [preview, setPreview] = useState<SettlePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmCode, setConfirmCode] = useState('');
  const [running, setRunning] = useState(false);
  const [jobs, setJobs] = useState<MaintJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  const loadEnv = useCallback(async () => {
    try {
      const info = await fetchMaintEnv();
      setEnv(info);
      setSettleDate((prev) => prev ?? dayjs().subtract(info.settleMinDays ?? 5, 'day'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载结算环境失败');
    }
  }, [message]);

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const result = await fetchJobs({ jobType: 'settle', page: 1, pageSize: 20 });
      setJobs(result.items);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载结算历史失败');
    } finally {
      setJobsLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadEnv();
    void loadJobs();
    fetchCardDeptTree()
      .then(setDepts)
      .catch(() => setDepts([]));
  }, [loadEnv, loadJobs]);

  const doPreview = async () => {
    if (!settleDate) {
      message.warning('请选择结算日');
      return;
    }
    setPreviewLoading(true);
    try {
      const result = await fetchSettlePreview(settleDate.format('YYYY-MM-DD'), deptNos.join(','));
      setPreview(result);
      setConfirmCode('');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '结算预演失败');
    } finally {
      setPreviewLoading(false);
    }
  };

  /* 门禁：5 天规则、未重复结算、作业互斥、确认码（服务端强制校验） */
  const gates: GateEntry[] = useMemo(() => {
    const earliest = preview?.earliestDate ?? dayjs().subtract(env?.settleMinDays ?? 5, 'day').format('YYYY-MM-DD');
    const dateOk = Boolean(settleDate) && settleDate!.format('YYYY-MM-DD') <= earliest;
    return [
      {
        key: 'date',
        label: `结算日早于或等于 ${earliest}（今天往前 ${env?.settleMinDays ?? 5} 天）`,
        ok: dateOk,
        hint: '给财务留出核对窗口，避免当日流水未齐就结算（40918）',
      },
      {
        key: 'repeat',
        label: '该结算日尚未结算过',
        ok: preview ? !preview.alreadyDone : false,
        hint: preview?.alreadyDone ? `结算日 ${preview.settleDate} 已结算，重跑会二次累加（40919）` : '请先预演确认',
      },
      {
        key: 'idle',
        label: '无运行中的维护作业',
        ok: (preview?.runningJobs ?? env?.runningJobs ?? 0) === 0,
        hint: '备份/清理/结算/归档互斥，同一时刻只允许一个作业（40913）',
      },
      {
        key: 'code',
        label: '确认码与结算日一致（yyyyMMdd）',
        ok: Boolean(preview) && confirmCode.trim() === (preview?.confirmCode ?? '__'),
        hint: preview ? `请输入 ${preview.confirmCode}` : '请先预演',
      },
    ];
  }, [preview, settleDate, env?.settleMinDays, env?.runningJobs, confirmCode]);

  const ready = canExec && preview?.settleable && gates.every((item) => item.ok);

  const submit = () => {
    if (!preview || !settleDate) return;
    modal.confirm({
      title: '执行财务结算（不可回滚）',
      width: 620,
      okText: '确认结算',
      okButtonProps: { danger: true },
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <div>结算日：<b>{preview.settleDate}</b>{deptNos.length > 0 ? `，部门范围：${deptNos.join('、')}` : '，全部人员'}</div>
          <div>九段合计金额：<b>{money(preview.totalAmount)}</b>，涉及人数：<b>{intText(preview.totalPersons)}</b></div>
          <div>账户余额对齐差额：<b>{money(preview.balanceGap)}</b>（非 0 说明期间存在未纳入的流水类型）</div>
          <div style={{ color: '#cf1322' }}>结算后不可回滚；已结算日不可重算（会二次累加）；结算日将成为数据清理的边界。</div>
          <div style={{ color: '#cf1322' }}>执行期间请确认 CS 客户端已退出，避免双端同时结算。</div>
        </div>
      ),
      onOk: async () => {
        setRunning(true);
        try {
          const result = await submitSettle({
            CutoffDate: settleDate.format('YYYY-MM-DD'),
            ConfirmCode: confirmCode.trim(),
            BackupDone: true,
            DeptNos: deptNos.join(',') || undefined,
          });
          message.success(`结算完成：${result.segments.length} 段，余额对齐差额 ${money(result.balanceGap)}`);
          setPreview(null);
          setConfirmCode('');
          await Promise.all([loadJobs(), loadEnv()]);
          openJob(result.jobId);
        } catch (error) {
          message.error(error instanceof Error ? error.message : '结算失败');
        } finally {
          setRunning(false);
        }
      },
    });
  };

  const openJob = (id: number) => {
    setJobId(id);
    setJobOpen(true);
  };

  const segmentColumns: ColumnsType<SettleSegment> = [
    { title: '段', dataIndex: 'code', width: 70 },
    { title: '段名', dataIndex: 'name', width: 150 },
    { title: '来源表', dataIndex: 'sourceTable', width: 190 },
    { title: '目标列', dataIndex: 'targetColumn', width: 170 },
    { title: '影响人数', dataIndex: 'persons', width: 110, align: 'right', render: (value: number) => intText(value) },
    {
      title: '金额合计',
      dataIndex: 'amount',
      width: 150,
      align: 'right',
      render: (value: number) => <span className="report-money">{money(value)}</span>,
    },
    {
      title: '备注',
      dataIndex: 'note',
      ellipsis: true,
      render: (value?: string | null) => value || '-',
    },
  ];

  const jobColumns: ColumnsType<MaintJob> = [
    { title: '作业号', dataIndex: 'jobId', width: 80 },
    { title: '名称', dataIndex: 'jobName', ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 90, render: (value: number) => <JobStatusTag status={value} /> },
    { title: '结果', dataIndex: 'message', ellipsis: true },
    { title: '操作人', dataIndex: 'createUser', width: 100 },
    { title: '开始', dataIndex: 'startTime', width: 160, render: (value?: string | null) => formatTime(value) },
    { title: '结束', dataIndex: 'finishTime', width: 160, render: (value?: string | null) => formatTime(value) },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button size="small" type="link" onClick={() => openJob(row.jobId)}>
          日志
        </Button>
      ),
    },
  ];

  const earliest = preview?.earliestDate ?? dayjs().subtract(env?.settleMinDays ?? 5, 'day').format('YYYY-MM-DD');

  return (
    <div className="maint-page">
      <MaintPageHeader
        title="财务结算"
        description={
          '把一个结算日之前的流水按人员汇总写入 ST_PersonAccount，形成个人结算台账，并把结算日固化（写 ST_SysParam.SettleDate）。\n结算日同时是数据清理的边界；口径按 CS uFinancialSettle 的九段实现，不调用现场不存在的 st_pd_settle。'
        }
        extra={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => { void loadEnv(); void loadJobs(); }}>
            刷新状态
          </Button>
        }
      />
      <DomainTip text="当前为卡务范围：九段口径来自 CS uFinancialSettle（含 System_No='SF' 的售饭段），第 9 段为覆盖写并回传对齐差额。结算日必须早于今天 5 天，且同一日不可重复结算。" />

      <Card size="small" title="结算状态" className="maint-card">
        <Space size={32} wrap>
          <Statistic title="上次结算日" value={env?.latestSettleDate ?? '无记录'} />
          <Statistic title="最早可结算日" value={earliest} />
          <Statistic
            title="运行中作业"
            value={env?.runningJobs ?? 0}
            valueStyle={{ color: (env?.runningJobs ?? 0) > 0 ? '#cf1322' : undefined }}
          />
          <Statistic
            title="CS 活跃会话"
            value={env?.activeSessions ?? 0}
            valueStyle={{ color: (env?.activeSessions ?? 0) > 0 ? '#cf1322' : undefined }}
          />
        </Space>
        <Descriptions
          size="small"
          column={2}
          style={{ marginTop: 12 }}
          items={[
            { key: 'scope', label: '可结算范围', children: `${env?.latestSettleDate ?? '开户日'} ~ ${earliest}` },
            { key: 'rule', label: '结算规则', children: `结算日 ≤ 今天 − ${env?.settleMinDays ?? 5} 天，且不得与已结算日重复` },
            {
              key: 'last',
              label: '最近一次结算结果',
              children: jobs[0] ? `${jobs[0].jobName} · ${jobs[0].message ?? '-'}` : '暂无结算记录',
            },
            {
              key: 'backup',
              label: '备份状态',
              children: env?.backupFresh ? (
                <Tag color="green">24 小时内有成功备份</Tag>
              ) : (
                <Tag color="orange">建议先备份（非强制）</Tag>
              ),
            },
          ]}
        />
      </Card>

      <Card size="small" title="预演与执行" className="maint-card">
        <Space wrap size={12} style={{ marginBottom: 12 }}>
          <DatePicker
            value={settleDate}
            onChange={(value) => { setSettleDate(value); setPreview(null); }}
            placeholder="结算日"
            disabledDate={(date) => date.isAfter(dayjs().subtract(env?.settleMinDays ?? 5, 'day'))}
          />
          <Select
            mode="multiple"
            allowClear
            showSearch
            maxTagCount="responsive"
            style={{ minWidth: 280, maxWidth: 420 }}
            placeholder="部门范围（留空为全部人员）"
            value={deptNos}
            onChange={(value: string[]) => setDeptNos(value)}
            options={deptOptions(depts)}
            optionFilterProp="label"
          />
          <Button type="primary" icon={<ThunderboltOutlined />} loading={previewLoading} onClick={doPreview}>
            预演九段
          </Button>
          <Typography.Text type="secondary">预演只统计不写库</Typography.Text>
        </Space>

        {!preview ? (
          <Empty description="请选择结算日后点击「预演九段」" />
        ) : (
          <>
            <Alert
              type={preview.settleable ? 'info' : 'warning'}
              showIcon
              style={{ marginBottom: 12 }}
              message={
                preview.alreadyDone
                  ? `结算日 ${preview.settleDate} 已结算过，不能重复结算`
                  : preview.settleable
                    ? '结算日合规，填写确认码后可执行'
                    : `结算日必须早于或等于 ${preview.earliestDate}`
              }
              description={
                <>
                  待建档人数 {intText(preview.missingAccounts)} 人（执行前会先补齐 ST_PersonAccount，否则后续累加会漏人）
                  {preview.balanceGap !== 0 ? `；当前余额对齐差额 ${money(preview.balanceGap)}` : null}
                </>
              }
            />

            <Table
              rowKey="code"
              size="small"
              dataSource={preview.segments}
              columns={segmentColumns}
              pagination={false}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={4}>
                    <b>合计</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4} align="right">
                    <b>{intText(preview.totalPersons)}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={5} align="right">
                    <b>{money(preview.totalAmount)}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={6}>
                    <Tooltip title="卡片余额合计与已记账余额合计的差额；非 0 说明期间存在未纳入的流水类型">
                      <Typography.Text type={preview.balanceGap === 0 ? 'secondary' : 'danger'}>
                        对齐差额 {money(preview.balanceGap)}
                      </Typography.Text>
                    </Tooltip>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              )}
            />

            <Card size="small" title="执行确认" className="maint-confirm-card">
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                {gates.map((item) => (
                  <Space key={item.key} size={8}>
                    <Tag color={item.ok ? 'green' : 'red'}>{item.ok ? '满足' : '未满足'}</Tag>
                    <Typography.Text>{item.label}</Typography.Text>
                    {!item.ok ? <Typography.Text type="secondary">— {item.hint}</Typography.Text> : null}
                  </Space>
                ))}
              </Space>
              <Space style={{ marginTop: 12 }} wrap>
                <Input
                  value={confirmCode}
                  onChange={(event) => setConfirmCode(event.target.value)}
                  placeholder={`输入结算日确认码 ${preview.confirmCode}`}
                  style={{ width: 240 }}
                />
                <Button
                  danger
                  type="primary"
                  icon={<AuditOutlined />}
                  disabled={!ready}
                  loading={running}
                  onClick={submit}
                >
                  执行结算
                </Button>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  单一事务执行，任一段失败整体回滚（与 CS 的 BeginTrans/CommitTrans 一致）
                </Typography.Text>
              </Space>
            </Card>
          </>
        )}
      </Card>

      <Card
        size="small"
        title="结算历史"
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={jobsLoading} onClick={() => void loadJobs()}>
            刷新
          </Button>
        }
      >
        <Table
          rowKey="jobId"
          size="small"
          loading={jobsLoading}
          dataSource={jobs}
          columns={jobColumns}
          scroll={{ x: 1000 }}
          pagination={{ pageSize: 10, showTotal: (value) => `共 ${value} 次结算` }}
          locale={{ emptyText: <Empty description="暂无结算记录" /> }}
        />
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
          逐段结果（影响人数、金额合计）在作业详情的步骤日志中可查；结算日写入 ST_SysParam.SettleDate 后，清理页的可清理上限会自动跟随。
        </Typography.Paragraph>
      </Card>

      <JobDrawer jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => { void loadJobs(); void loadEnv(); }} />
    </div>
  );
}
