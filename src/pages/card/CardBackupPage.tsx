import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DatabaseOutlined, ReloadOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type { MaintJob, MaintModeInfo, MaintStep } from '@/types/systemConfig';
import { createBackup, fetchBackups, fetchMaintJob, fetchMaintMode, setMaintMode } from '@/services/systemConfig';
import { formatDateTime } from './shared';

const jobStatusMeta: Record<number, { text: string; color: string }> = {
  0: { text: '待执行', color: 'default' },
  1: { text: '执行中', color: 'processing' },
  2: { text: '成功', color: 'success' },
  3: { text: '失败', color: 'red' },
  4: { text: '已取消', color: 'default' },
};

/**
 * 数据备份：维护模式开关 + 备份任务 + 备份历史。
 * 备份路径必须落在系统参数 Backup.Path.Whitelist 白名单内，恢复动作不开放给 BS。
 */
export default function CardBackupPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canView = hasAny(['card:backup:view']);
  const canBackup = hasAny(['card:backup:create']);
  const canToggleMode = hasAny(['card:backup:create', 'card:clean:execute']);

  const [mode, setMode] = useState<MaintModeInfo | null>(null);
  const [modeLoading, setModeLoading] = useState(false);

  const [form] = Form.useForm();
  const [backups, setBackups] = useState<MaintJob[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);

  const [detail, setDetail] = useState<{ job: MaintJob; steps: MaintStep[] } | null>(null);

  const loadMode = useCallback(async () => {
    try {
      setMode(await fetchMaintMode());
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载维护模式失败');
    }
  }, [message]);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBackups(page, pageSize);
      setBackups(result.items);
      setTotal(result.total);
    } catch (error) {
      setBackups([]);
      setTotal(0);
      message.error(error instanceof Error ? error.message : '加载备份历史失败');
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize]);

  useEffect(() => {
    void loadMode();
  }, [loadMode]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  const toggleMode = async (enabled: boolean) => {
    setModeLoading(true);
    try {
      const result = await setMaintMode(enabled, 2);
      message.success(enabled ? `维护模式已开启，将于 ${result.until ?? '两小时后'} 自动关闭` : '维护模式已关闭');
      await loadMode();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setModeLoading(false);
    }
  };

  const doBackup = async () => {
    const values = await form.validateFields();
    setRunning(true);
    try {
      const result = await createBackup(values);
      message.success(`备份完成：${result.path}`);
      await loadBackups();
      await loadMode();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '备份失败');
    } finally {
      setRunning(false);
    }
  };

  const openJob = async (jobId: number) => {
    try {
      setDetail(await fetchMaintJob(jobId));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载作业日志失败');
    }
  };

  const columns: ColumnsType<MaintJob> = [
    { title: '编号', dataIndex: 'jobId', width: 80 },
    { title: '名称', dataIndex: 'jobName', ellipsis: true, render: (value: string) => value || '-' },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: number) => <Tag color={jobStatusMeta[value]?.color}>{jobStatusMeta[value]?.text ?? value}</Tag>,
    },
    { title: '进度', dataIndex: 'progress', width: 90, align: 'right', render: (value: number) => `${value ?? 0}%` },
    { title: '结果', dataIndex: 'message', ellipsis: true, render: (value: string | null) => value || '-' },
    { title: '操作人', dataIndex: 'createUser', width: 110, render: (value: string | null) => value || '-' },
    { title: '开始', dataIndex: 'startTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    { title: '结束', dataIndex: 'finishTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '操作',
      width: 80,
      fixed: 'right',
      render: (_value, row) => (
        <Button type="link" size="small" onClick={() => openJob(row.jobId)}>
          日志
        </Button>
      ),
    },
  ];

  if (!canView) {
    return (
      <div className="system-workspace system-page-single">
        <Alert type="warning" showIcon message="无备份查看权限" description="需要 card:backup:view 权限才能查看备份记录。" />
      </div>
    );
  }

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" style={{ marginBottom: 12 }}>
        <Space size={16} wrap>
          <Space>
            <Typography.Text strong>维护模式</Typography.Text>
            <Switch checked={Boolean(mode?.enabled)} loading={modeLoading} disabled={!canToggleMode} onChange={toggleMode} />
            {mode?.enabled ? <Tag color="orange">已开启至 {mode.until ?? '-'}</Tag> : <Tag>未开启</Tag>}
          </Space>
          {mode?.sessionBlocked ? (
            <Typography.Text type="danger">检测到 {mode.activeSessions} 个 CS 活跃会话，请先让其退出</Typography.Text>
          ) : null}
          {mode && mode.runningJobs > 0 ? <Tag color="processing">运行中作业 {mode.runningJobs} 个</Tag> : null}
          <Button size="small" icon={<ReloadOutlined />} onClick={loadMode}>
            刷新状态
          </Button>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          清理与结算都会校验维护模式、活跃会话、运行中作业与有效备份四项门禁，任一项不满足会被拒绝。
        </Typography.Text>
      </Card>

      <Card size="small" title="执行备份" style={{ marginBottom: 12 }}>
        <Form
          form={form}
          layout="inline"
          initialValues={{ BackupType: 'full', Compression: true, Verify: true }}
          onFinish={doBackup}
        >
          <Form.Item name="BackupType" label="类型">
            <Select
              style={{ width: 120 }}
              options={[
                { value: 'full', label: '完整备份' },
                { value: 'diff', label: '差异备份' },
              ]}
            />
          </Form.Item>
          <Form.Item name="TargetPath" label="目标路径">
            <Input style={{ width: 340 }} placeholder="留空则写入白名单首个目录" />
          </Form.Item>
          <Form.Item name="Compression" label="压缩" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="Verify" label="校验" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" icon={<DatabaseOutlined />} loading={running} disabled={!canBackup}>
              执行备份
            </Button>
          </Form.Item>
        </Form>
        <Alert
          type="info"
          showIcon
          style={{ marginTop: 12 }}
          message="备份通过 BACKUP DATABASE 执行，目标路径必须位于 Backup.Path.Whitelist 白名单内"
          description="备份记录会写入 BS_MaintJob，清理与结算只认「状态成功且在 Backup.ValidHours 小时内」的备份。"
        />
      </Card>

      <Card
        size="small"
        title="备份历史"
        extra={
          <Space>
            <Typography.Text type="secondary">共 {total} 条</Typography.Text>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={loadBackups}>
              刷新
            </Button>
          </Space>
        }
      >
        <Table
          rowKey="jobId"
          size="small"
          loading={loading}
          dataSource={backups}
          columns={columns}
          scroll={{ x: 1200 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
          locale={{ emptyText: <Empty description="暂无备份记录" /> }}
        />
      </Card>

      <Drawer
        title={detail ? `作业 ${detail.job.jobId}：${detail.job.jobName ?? ''}` : '作业日志'}
        width={720}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
      >
        {detail ? (
          <>
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'type', label: '类型', children: detail.job.jobType || '-' },
                {
                  key: 'status',
                  label: '状态',
                  children: (
                    <Tag color={jobStatusMeta[detail.job.status]?.color}>
                      {jobStatusMeta[detail.job.status]?.text ?? detail.job.status}
                    </Tag>
                  ),
                },
                { key: 'progress', label: '进度', children: `${detail.job.progress ?? 0}%` },
                { key: 'user', label: '操作人', children: detail.job.createUser || '-' },
                { key: 'start', label: '开始', children: formatDateTime(detail.job.startTime) },
                { key: 'finish', label: '结束', children: formatDateTime(detail.job.finishTime) },
                { key: 'msg', label: '结果', children: detail.job.message || '-', span: 2 },
              ]}
            />
            <Table
              rowKey="idKey"
              size="small"
              style={{ marginTop: 12 }}
              dataSource={detail.steps}
              pagination={false}
              columns={[
                { title: '时间', dataIndex: 'logTime', width: 150, render: (value: string) => formatDateTime(value) },
                { title: '步骤', dataIndex: 'step', width: 160 },
                { title: '说明', dataIndex: 'message', ellipsis: true },
                { title: '影响行数', dataIndex: 'affected', width: 100, align: 'right' },
              ]}
              locale={{ emptyText: <Empty description="暂无步骤日志" /> }}
            />
          </>
        ) : null}
      </Drawer>
    </div>
  );
}
