import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Progress,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ClearOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { CleanupTableStat, MaintJob } from '@/types/systemConfig';
import type { CleanupPreviewExt, MaintEnvInfo } from '@/types/cardMaint';
import { fetchCleanupPlan, fetchJobs, fetchMaintEnv, submitCleanup } from '@/services/cardMaint';
import {
  DomainTip,
  GateList,
  JobDrawer,
  JobStatusTag,
  MaintPageHeader,
  formatTime,
  intText,
} from './maintShared';
import type { GateEntry } from './maintShared';

/** 执行顺序：ST_ClearTable 的 Delete_Index，BS 不写死表名，以服务端下发为准 */
const ORDER_HINT = '执行顺序固定为 ST_ClearTable 的 Delete_Index：先清业务量小的换卡/销户，最后清消费流水，便于失败时定位。';

export default function CardCleanPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canExec = has('card:clean:exec');

  const [env, setEnv] = useState<MaintEnvInfo | null>(null);
  const [cutoff, setCutoff] = useState<Dayjs | null>(null);
  const [preview, setPreview] = useState<CleanupPreviewExt | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [backupDone, setBackupDone] = useState(false);
  const [csExited, setCsExited] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [running, setRunning] = useState(false);
  const [jobs, setJobs] = useState<MaintJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  const loadEnv = useCallback(async () => {
    try {
      const info = await fetchMaintEnv();
      setEnv(info);
      // 默认截止日取最近结算日（文档 6.2：默认取最近结算日）
      if (info.latestSettleDate) {
        setCutoff((prev) => prev ?? dayjs(info.latestSettleDate));
      } else {
        setCutoff((prev) => prev ?? dayjs().subtract(1, 'year'));
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载环境信息失败');
    }
  }, [message]);

  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const result = await fetchJobs({ jobType: 'cleanup', page: 1, pageSize: 20 });
      setJobs(result.items);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载清理历史失败');
    } finally {
      setJobsLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadEnv();
    void loadJobs();
  }, [loadEnv, loadJobs]);

  const doPreview = async () => {
    if (!cutoff) {
      message.warning('请选择截止日期');
      return;
    }
    setPreviewLoading(true);
    try {
      const result = await fetchCleanupPlan(cutoff.format('YYYY-MM-DD'));
      setPreview(result);
      setSelected(result.tables.filter((item) => item.rows > 0).map((item) => item.tableName));
      setConfirmText('');
      setBackupDone(false);
      setCsExited(false);
      await loadEnv();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '预演失败');
    } finally {
      setPreviewLoading(false);
    }
  };

  const selectedRows = useMemo(() => {
    if (!preview) return 0;
    return preview.tables
      .filter((item) => selected.includes(item.tableName))
      .reduce((sum, item) => sum + item.rows, 0);
  }, [preview, selected]);

  const overCeiling = useMemo(() => {
    if (!cutoff || !preview?.ceilingDate) return false;
    return cutoff.format('YYYY-MM-DD') > preview.ceilingDate;
  }, [cutoff, preview]);

  /* 门禁：预演 → 上限 → 备份 → CS 退出（四项缺一不可，服务端会复核） */
  const gates: GateEntry[] = useMemo(() => {
    const maxRows = preview?.maxRows ?? env?.cleanupMaxRows ?? 2000000;
    const totalRows = selectedRows;
    return [
      {
        key: 'preview',
        label: '已完成预演（10 分钟内有效）',
        ok: Boolean(preview?.previewToken),
        hint: '请选择截止日期后点击「预演统计」',
      },
      {
        key: 'limit',
        label: `影响行数未超过上限（${intText(maxRows)} 行）`,
        ok: totalRows <= maxRows,
        hint: `当前 ${intText(totalRows)} 行，请缩小截止日期或分批执行（40915）`,
      },
      {
        key: 'backup',
        label: '24 小时内有成功的数据库备份',
        ok: Boolean(preview?.backupFresh),
        hint: preview?.lastBackupTime
          ? `最近备份 ${formatTime(preview.lastBackupTime)}，已超过 ${preview.backupValidHours ?? 24} 小时`
          : '尚未执行过备份，请先到「数据备份」页备份（40916）',
      },
      {
        key: 'cs',
        label: 'CS 客户端已全部退出',
        ok: csExited,
        hint: 'CS 在线时会锁表或读到不一致结果，需由操作人确认（40917）',
      },
    ];
  }, [preview, env?.cleanupMaxRows, csExited, selected, selectedRows]);

  const ready =
    canExec &&
    Boolean(preview?.previewToken) &&
    gates.every((item) => item.ok) &&
    confirmText.trim() === 'DELETE' &&
    selected.length > 0 &&
    !overCeiling;

  const submit = () => {
    if (!preview || !cutoff) return;
    modal.confirm({
      title: '执行数据清理（不可回滚）',
      width: 600,
      okText: '确认执行',
      okButtonProps: { danger: true },
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <div>截止日期：<b>{preview.cutoffDate}</b></div>
          <div>涉及表数：<b>{selected.length}</b> 张，合计 <b>{intText(selectedRows)}</b> 行</div>
          <div>预计耗时：约 {Math.max(1, Math.ceil(selectedRows / 10000))} 秒（按每秒 1 万行估算）</div>
          <div style={{ color: '#cf1322' }}>
            已删除的数据不可恢复，只能从最近备份恢复；执行前请确认 CS 客户端已退出。
          </div>
          <div style={{ color: '#cf1322' }}>中途失败不回滚已删数据，需人工评估后决定是否继续清理剩余表。</div>
        </div>
      ),
      onOk: async () => {
        setRunning(true);
        try {
          const result = await submitCleanup({
            CutoffDate: preview.cutoffDate,
            Tables: selected,
            ConfirmText: confirmText.trim(),
            PreviewToken: preview.previewToken ?? '',
            BackupDone: backupDone,
            CsExited: csExited,
          });
          message.success('清理作业已提交，可在作业详情查看逐表行数');
          setPreview(null);
          setConfirmText('');
          await loadJobs();
          openJob(result.jobId);
        } catch (error) {
          message.error(error instanceof Error ? error.message : '清理失败');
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

  const planColumns: ColumnsType<CleanupTableStat> = [
    { title: '表名', dataIndex: 'tableName', width: 200 },
    { title: '日期字段', dataIndex: 'dateField', width: 150 },
    { title: '历史表', dataIndex: 'historyTable', width: 220 },
    {
      title: '历史表状态',
      dataIndex: 'historyExists',
      width: 110,
      render: (value: boolean) => (value ? <Tag color="green">存在</Tag> : <Tag color="red">缺失</Tag>),
    },
    {
      title: '影响行数',
      dataIndex: 'rows',
      width: 130,
      align: 'right',
      render: (value: number, row) => (
        <span className={selected.includes(row.tableName) ? 'report-money' : 'maint-muted'}>{intText(value)}</span>
      ),
    },
    {
      title: '占比',
      dataIndex: 'rows',
      width: 90,
      render: (value: number) => {
        const total = preview?.totalRows ?? 0;
        if (!total) return '-';
        return `${((value / total) * 100).toFixed(1)}%`;
      },
    },
  ];

  const jobColumns: ColumnsType<MaintJob> = [
    { title: '作业号', dataIndex: 'jobId', width: 80 },
    { title: '名称', dataIndex: 'jobName', ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 90, render: (value: number) => <JobStatusTag status={value} /> },
    { title: '进度', dataIndex: 'progress', width: 120, render: (value: number) => <Progress percent={value} size="small" /> },
    { title: '结果', dataIndex: 'message', ellipsis: true },
    { title: '操作人', dataIndex: 'createUser', width: 100 },
    { title: '创建时间', dataIndex: 'createTime', width: 160, render: (value: string) => formatTime(value) },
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

  return (
    <div className="maint-page">
      <MaintPageHeader
        title="数据清理"
        description={
          '按 ST_ClearTable 配置把已结算区间的记录结转进 History 表后从在线表删除，控制库体积并保持查询性能。\n清理对象与顺序由配置表决定，BS 不写死表名；截止日期不得晚于最近结算日。'
        }
        extra={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => { void loadEnv(); void loadJobs(); }}>
            刷新状态
          </Button>
        }
      />
      <DomainTip text="当前为卡务范围：清理是五个模块中风险最高的动作，四道门禁（预演、上限、备份、CS 退出）全部由服务端强制校验，前端提示不作为执行依据。" />

      <Card size="small" title="清理计划与预演" className="maint-card">
        <Space wrap style={{ marginBottom: 12 }} size={12}>
          <DatePicker
            value={cutoff}
            onChange={(value) => { setCutoff(value); setPreview(null); }}
            placeholder="清理截止日期"
            disabledDate={(date) => date.isAfter(dayjs())}
          />
          <Button type="primary" icon={<ThunderboltOutlined />} loading={previewLoading} onClick={doPreview}>
            预演统计
          </Button>
          <Typography.Text type="secondary">
            可清理上限：{preview?.ceilingDate ?? env?.latestSettleDate ?? '无结算记录'}
            （最近结算日：{preview?.latestSettleDate ?? env?.latestSettleDate ?? '无'}）
          </Typography.Text>
        </Space>

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={ORDER_HINT}
          description="预演只统计不写库；执行时会再次按同样的顺序逐表执行，每批 5000 行，逐表记录影响行数。"
        />

        {overCeiling ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message={`截止日期 ${cutoff?.format('YYYY-MM-DD')} 晚于最近结算日 ${preview?.ceilingDate ?? env?.latestSettleDate}，会删到未结算数据`}
            description="请先完成该期间的财务结算，或把截止日期调整到最近结算日之前。"
          />
        ) : null}

        {!preview ? (
          <Empty description="请选择截止日期后点击「预演统计」" />
        ) : (
          <>
            <Space size={32} wrap style={{ marginBottom: 12 }}>
              <Statistic title="合计影响行数" value={selectedRows} />
              <Statistic title="全部表行数" value={preview.totalRows} />
              <Statistic title="受影响人数" value={preview.affectedPersons} />
              <Statistic
                title="CS 活跃会话"
                value={preview.activeSessions}
                valueStyle={{ color: preview.activeSessions > 0 ? '#cf1322' : undefined }}
              />
              <Statistic title="预计耗时" value={preview.estimateSeconds ?? Math.ceil(preview.totalRows / 10000)} suffix="秒" />
            </Space>

            <Table
              rowKey="tableName"
              size="small"
              dataSource={preview.tables}
              columns={planColumns}
              pagination={false}
              rowSelection={{
                selectedRowKeys: selected,
                onChange: (keys) => setSelected(keys as string[]),
                getCheckboxProps: (row) => ({ disabled: row.rows === 0 }),
              }}
              locale={{ emptyText: <Empty description="没有可清理的表" /> }}
            />

            <Space size={16} style={{ margin: '8px 0 16px' }}>
              <Typography.Text type="secondary">
                合计 {intText(preview.totalRows)} 行，已选 {selected.length}/{preview.tables.length} 张表
              </Typography.Text>
              <Button size="small" onClick={() => setSelected(preview.tables.filter((item) => item.rows > 0).map((item) => item.tableName))}>
                全选有数据的表
              </Button>
              <Button size="small" onClick={() => setSelected([])}>
                清空选择
              </Button>
            </Space>

            <Card size="small" title="执行确认" className="maint-confirm-card">
              <GateList items={gates} />
              <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 12 }}>
                <Checkbox checked={backupDone} onChange={(event) => setBackupDone(event.target.checked)}>
                  我已知晓：本次清理前已完成数据库备份（服务端会核对 24 小时内的成功备份）
                </Checkbox>
                <Checkbox checked={csExited} onChange={(event) => setCsExited(event.target.checked)}>
                  已通知 CS 客户端全部退出（CS 在线时会锁表或读到不一致结果）
                </Checkbox>
                <Input
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                  placeholder="请输入 DELETE 以确认执行（区分大小写）"
                  style={{ maxWidth: 360 }}
                />
              </Space>
              <Space style={{ marginTop: 12 }}>
                <Button
                  danger
                  type="primary"
                  icon={<ClearOutlined />}
                  disabled={!ready}
                  loading={running}
                  onClick={submit}
                >
                  执行清理
                </Button>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  预演凭据 {preview.previewExpireTime ? `有效期至 ${formatTime(preview.previewExpireTime)}` : '10 分钟内有效'}，
                  过期后需重新预演
                </Typography.Text>
              </Space>
            </Card>
          </>
        )}
      </Card>

      <Card
        size="small"
        title="清理历史"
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
          pagination={{ pageSize: 10, showTotal: (value) => `共 ${value} 次清理` }}
          locale={{ emptyText: <Empty description="暂无清理记录" /> }}
        />
        <Descriptions
          size="small"
          column={1}
          style={{ marginTop: 8 }}
          items={[{ key: 'tip', label: '失败处理', children: '失败后不自动重试：已删除数据不可恢复，需人工确认影响范围后再决定是否继续清理剩余表。' }]}
        />
      </Card>

      <JobDrawer jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => { void loadJobs(); void loadEnv(); }} />
    </div>
  );
}
