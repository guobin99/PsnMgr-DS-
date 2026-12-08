import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Descriptions, Drawer, Empty, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleFilled, CloseCircleFilled, ReloadOutlined } from '@ant-design/icons';
import type { MaintJob, MaintStep } from '@/types/systemConfig';
import { fetchJob } from '@/services/cardMaint';

/** 作业状态：与 BS_MaintJob.Status 数字一一对应，文案改动不影响判定 */
export const jobStatusMeta: Record<number, { text: string; color: string }> = {
  0: { text: '待执行', color: 'default' },
  1: { text: '执行中', color: 'processing' },
  2: { text: '成功', color: 'success' },
  3: { text: '失败', color: 'red' },
  4: { text: '已取消', color: 'default' },
};

/** 作业类型中文名：Job_Type 是英文码，页面统一走这里翻译 */
export const jobTypeMeta: Record<string, { text: string; color: string }> = {
  backup: { text: '数据库备份', color: 'blue' },
  cleanup: { text: '数据清理', color: 'volcano' },
  settle: { text: '财务结算', color: 'gold' },
  archive: { text: '日志归档', color: 'purple' },
  rebuild: { text: '索引重建', color: 'cyan' },
  stats: { text: '统计更新', color: 'cyan' },
  transfer: { text: '上传下载', color: 'default' },
};

export function JobStatusTag({ status }: { status: number }) {
  const meta = jobStatusMeta[status];
  return <Tag color={meta?.color ?? 'default'}>{meta?.text ?? status}</Tag>;
}

export function JobTypeTag({ type }: { type?: string | null }) {
  const meta = type ? jobTypeMeta[type.toLowerCase()] : undefined;
  return <Tag color={meta?.color ?? 'default'}>{meta?.text ?? type ?? '-'}</Tag>;
}

export function formatTime(value?: string | null): string {
  if (!value) return '-';
  return value.replace('T', ' ').slice(0, 19);
}

export function money(value?: number | null): string {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function intText(value?: number | null): string {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('zh-CN');
}

/** 耗时：按开始/结束时间算，缺失时返回 '-' */
export function elapsedText(job: MaintJob): string {
  if (!job.startTime || !job.finishTime) return '-';
  const start = new Date(job.startTime.replace(' ', 'T')).getTime();
  const finish = new Date(job.finishTime.replace(' ', 'T')).getTime();
  if (Number.isNaN(start) || Number.isNaN(finish) || finish < start) return '-';
  const seconds = Math.round((finish - start) / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

/** 卡务入口的范围提示：让用户知道看到的不是全系统数据（文档 10.4 / Q10） */
export function DomainTip({ text }: { text: string }) {
  return (
    <Alert
      type="info"
      showIcon
      className="maint-domain-tip"
      message={text}
    />
  );
}

/** 门禁项：满足为绿勾，未满足为红叉，并给出「怎么才能满足」的提示 */
export interface GateEntry {
  key: string;
  label: string;
  ok: boolean;
  hint?: string;
}

export function GateList({ items }: { items: GateEntry[] }) {
  const failed = items.filter((item) => !item.ok);
  return (
    <div className="maint-gate">
      {items.map((item) => (
        <div key={item.key} className={`maint-gate-item${item.ok ? ' is-ok' : ' is-fail'}`}>
          {item.ok ? <CheckCircleFilled /> : <CloseCircleFilled />}
          <span className="maint-gate-label">{item.label}</span>
          {!item.ok && item.hint ? <span className="maint-gate-hint">{item.hint}</span> : null}
        </div>
      ))}
      {failed.length === 0 ? (
        <div className="maint-gate-summary is-ok">四项门禁全部满足，可执行</div>
      ) : (
        <div className="maint-gate-summary is-fail">尚有 {failed.length} 项未满足，执行按钮已禁用</div>
      )}
    </div>
  );
}

/** 作业步骤表：备份/清理/结算/归档共用，每段的影响行数与说明都在这里 */
export function JobStepTable({ steps, loading }: { steps: MaintStep[]; loading?: boolean }) {
  const columns: ColumnsType<MaintStep> = [
    { title: '时间', dataIndex: 'logTime', width: 150, render: (value: string) => formatTime(value) },
    { title: '步骤', dataIndex: 'step', width: 150 },
    { title: '说明', dataIndex: 'message', ellipsis: true },
    {
      title: '影响行数',
      dataIndex: 'affected',
      width: 100,
      align: 'right',
      render: (value?: number | null) => (value === null || value === undefined ? '-' : intText(value)),
    },
  ];
  return (
    <Table
      rowKey="idKey"
      size="small"
      loading={loading}
      dataSource={steps}
      columns={columns}
      pagination={false}
      locale={{ emptyText: <Empty description="暂无步骤日志" /> }}
    />
  );
}

/**
 * 作业详情抽屉：所有作业型页面共用。
 * 执行中每 2 秒轮询一次，完成后自动停止（文档 5.4 交互要点）。
 */
export function JobDrawer({
  jobId,
  open,
  onClose,
  onFinished,
}: {
  jobId?: number | null;
  open: boolean;
  onClose: () => void;
  onFinished?: () => void;
}) {
  const { message } = App.useApp();
  const [job, setJob] = useState<MaintJob | null>(null);
  const [steps, setSteps] = useState<MaintStep[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!jobId) return;
    setLoading(true);
    try {
      const result = await fetchJob(jobId);
      setJob(result.job);
      setSteps(result.steps);
      if (result.job.status !== 0 && result.job.status !== 1) onFinished?.();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载作业详情失败');
    } finally {
      setLoading(false);
    }
  }, [jobId, message, onFinished]);

  useEffect(() => {
    if (!open || !jobId) return;
    void load();
  }, [open, jobId, load]);

  useEffect(() => {
    if (!open || !job) return;
    if (job.status !== 0 && job.status !== 1) return;
    const timer = window.setInterval(() => { void load(); }, 2000);
    return () => window.clearInterval(timer);
  }, [open, job, load]);

  const running = job?.status === 0 || job?.status === 1;

  return (
    <Drawer
      width={680}
      open={open}
      onClose={onClose}
      title={job ? `作业 ${job.jobId}：${job.jobName}` : '作业详情'}
      extra={
        <Space>
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          {running ? <Tag color="processing">每 2 秒自动刷新</Tag> : null}
        </Space>
      }
    >
      {job ? (
        <>
          <Descriptions
            size="small"
            column={2}
            items={[
              { key: 'type', label: '类型', children: <JobTypeTag type={job.jobType} /> },
              { key: 'status', label: '状态', children: <JobStatusTag status={job.status} /> },
              { key: 'progress', label: '进度', children: `${job.progress}%` },
              { key: 'elapsed', label: '耗时', children: elapsedText(job) },
              { key: 'user', label: '操作人', children: job.createUser || '-' },
              { key: 'trace', label: 'Trace_ID', children: job.traceId || '-' },
              { key: 'create', label: '创建', children: formatTime(job.createTime) },
              { key: 'finish', label: '结束', children: formatTime(job.finishTime) },
              { key: 'msg', label: '结果', children: job.message || '-', span: 2 },
            ]}
          />
          <Typography.Title level={5} style={{ margin: '16px 0 8px' }}>
            执行步骤
          </Typography.Title>
          <JobStepTable steps={steps} loading={loading} />
        </>
      ) : (
        <Empty description="暂无作业信息" />
      )}
    </Drawer>
  );
}

/** 页面标题与说明，五个卡务页统一版式 */
export function MaintPageHeader({
  title,
  description,
  extra,
}: {
  title: string;
  description: string;
  extra?: React.ReactNode;
}) {
  const lines = useMemo(() => description.split('\n').filter(Boolean), [description]);
  return (
    <div className="maint-header">
      <div className="maint-header-main">
        <Typography.Title level={5} style={{ margin: 0 }}>
          {title}
        </Typography.Title>
        {lines.map((line) => (
          <Typography.Text key={line} type="secondary" className="maint-header-desc">
            {line}
          </Typography.Text>
        ))}
      </div>
      {extra ? <div className="maint-header-extra">{extra}</div> : null}
    </div>
  );
}
