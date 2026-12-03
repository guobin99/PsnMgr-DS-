import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ClearOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { executeClean, fetchMaintJobDetail, previewClean } from '@/services/report';
import type { CleanPreview, CleanResult, CleanStep, MaintJobDetail } from '@/types/report';
import { formatDateTime } from './shared';

/**
 * 数据清理：先预检生成 BS_CleanPlan 快照，再按同一快照执行，
 * 十步顺序为「流水 History 结转 → 注销人员关联表 → 人员主表 → 部门」，
 * 全流程单事务，任一步失败整体回滚。
 */
export default function CardCleanPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExecute = hasAny(['card:clean:execute']);

  const [cutoff, setCutoff] = useState<Dayjs>(dayjs().subtract(1, 'year'));
  const [preview, setPreview] = useState<CleanPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  const [detail, setDetail] = useState<MaintJobDetail | null>(null);

  const loadPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const data = await previewClean(cutoff.format('YYYY-MM-DD'));
      setPreview(data);
      setConfirmText('');
      setResult(null);
    } catch (error) {
      setPreview(null);
      message.error(error instanceof Error ? error.message : '预检失败');
    } finally {
      setPreviewLoading(false);
    }
  }, [cutoff, message]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const openJob = async (jobId: number) => {
    try {
      setDetail(await fetchMaintJobDetail(jobId));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载作业日志失败');
    }
  };

  const submit = async () => {
    if (!preview) return;
    setRunning(true);
    try {
      const data = await executeClean({
        planId: preview.planId,
        cutoffDate: preview.cutoffDate,
        confirmText: confirmText.trim(),
      });
      setResult(data);
      message.success(`清理完成，共处理 ${data.steps.length} 步`);
      await loadPreview();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '清理失败');
    } finally {
      setRunning(false);
    }
  };

  const stepColumns: ColumnsType<CleanStep> = [
    { title: '序号', dataIndex: 'no', width: 70, align: 'right' },
    { title: '步骤', dataIndex: 'step', width: 220, render: (value: string) => value || '-' },
    { title: '表', dataIndex: 'tableName', width: 200, render: (value: string) => value || '-' },
    { title: '日期字段', dataIndex: 'dateField', width: 130, render: (value: string) => value || '-' },
    { title: '条件', dataIndex: 'condition', ellipsis: true, render: (value: string) => value || '-' },
    { title: '预计行数', dataIndex: 'rows', width: 110, align: 'right', render: (value: number) => (value ?? 0).toLocaleString('zh-CN') },
    {
      title: '历史表',
      dataIndex: 'historyTable',
      width: 200,
      render: (value: string | null, row) =>
        value ? (
          <Space size={4}>
            <span>{value}</span>
            {row.historyExists === false ? <Tag color="red">缺失</Tag> : <Tag color="green">存在</Tag>}
          </Space>
        ) : (
          '-'
        ),
    },
  ];

  const missingHistory = (preview?.steps ?? []).some((step) => step.historyTable && step.historyExists === false);
  const phraseOk = Boolean(preview) && confirmText.trim() === (preview?.confirmText ?? '__');
  const gatesPassed = Boolean(
    preview && preview.maintenanceMode && preview.runningJobs === 0 && preview.activeSessions === 0,
  );

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap size={10}>
          <span className="card-toolbar-label">清理截止日期</span>
          <DatePicker
            value={cutoff}
            allowClear={false}
            disabledDate={(current) => Boolean(current && current >= dayjs().startOf('day'))}
            onChange={(value) => {
              if (value) setCutoff(value);
            }}
          />
          <Button type="primary" icon={<ReloadOutlined />} loading={previewLoading} onClick={loadPreview}>
            重新预检
          </Button>
          <Typography.Text type="secondary">
            预检只统计不写业务表，会在 BS_CleanPlan 留一份快照，执行时必须引用同一份快照
          </Typography.Text>
        </Space>
      </Card>

      {!preview ? (
        <Card size="small">
          <Empty description="暂无预检结果" />
        </Card>
      ) : (
        <>
          <Row gutter={12} style={{ marginBottom: 12 }}>
            <Col span={5}>
              <Card size="small">
                <Statistic title="待清理行数" value={preview.totalRows} />
              </Card>
            </Col>
            <Col span={5}>
              <Card size="small">
                <Statistic title="影响人数" value={preview.affectedPersons} />
              </Card>
            </Col>
            <Col span={5}>
              <Card size="small">
                <Statistic
                  title="CS 活跃会话"
                  value={preview.activeSessions}
                  valueStyle={{ color: preview.activeSessions > 0 ? '#cf1322' : '#389e0d' }}
                />
              </Card>
            </Col>
            <Col span={5}>
              <Card size="small">
                <Statistic
                  title="维护模式"
                  value={preview.maintenanceMode ? '已开启' : '未开启'}
                  valueStyle={{ color: preview.maintenanceMode ? '#389e0d' : '#cf1322' }}
                />
              </Card>
            </Col>
            <Col span={4}>
              <Card size="small">
                <Statistic title="运行中作业" value={preview.runningJobs} />
              </Card>
            </Col>
          </Row>

          <Card
            size="small"
            title="清理步骤"
            extra={
              <Typography.Text type="secondary">
                快照编号 {preview.planId}，有效期至 {formatDateTime(preview.expireTime)}（{preview.planValidHours} 小时）
              </Typography.Text>
            }
            style={{ marginBottom: 12 }}
          >
            <Table
              rowKey="no"
              size="small"
              dataSource={preview.steps}
              columns={stepColumns}
              pagination={false}
              locale={{ emptyText: <Empty description="没有需要清理的数据" /> }}
            />
          </Card>

          <Card size="small" title="执行确认">
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={preview.warning ?? '清理不可撤销'}
              description="执行顺序：流水表写入 History → 删除流水 → 删除注销人员的关联记录 → 删除人员主表 → 删除停用部门。单事务执行，任一步失败整体回滚。"
            />

            <Descriptions size="small" column={2} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="截止日期">{preview.cutoffDate}</Descriptions.Item>
              <Descriptions.Item label="最近备份">
                {preview.backupJobId
                  ? `作业 ${preview.backupJobId}，${formatDateTime(preview.backupTime)}`
                  : '暂无成功备份'}
                {preview.backupJobId ? (
                  preview.backupValid ? <Tag color="green" style={{ marginLeft: 8 }}>有效</Tag> : <Tag color="orange" style={{ marginLeft: 8 }}>已过期</Tag>
                ) : null}
              </Descriptions.Item>
              <Descriptions.Item label="维护模式">
                {preview.maintenanceMode ? <Tag color="green">已开启</Tag> : <Tag color="red">未开启</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="活跃会话 / 运行作业">
                {preview.activeSessions} / {preview.runningJobs}
              </Descriptions.Item>
            </Descriptions>

            {!preview.maintenanceMode ? (
              <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="请先到「数据备份」页开启维护模式，否则执行会被拒绝（40904）" />
            ) : null}
            {!preview.backupValid ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="缺少有效期内的成功备份，执行会被拒绝（40906）"
                description="请先到「数据备份」页执行一次完整备份，再回到本页重新预检。"
              />
            ) : null}
            {missingHistory ? (
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 12 }}
                message="存在缺失的 History 表，执行会整体回滚"
                description="请先补齐对应 History 表结构后再执行清理。"
              />
            ) : null}

            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <Input
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                placeholder={`请输入确认短语：${preview.confirmText}`}
                style={{ maxWidth: 460 }}
              />
              <Space>
                <Button
                  danger
                  type="primary"
                  icon={<ClearOutlined />}
                  loading={running}
                  disabled={!canExecute || !phraseOk || !gatesPassed || missingHistory}
                  onClick={submit}
                >
                  执行清理
                </Button>
                {!canExecute ? <Typography.Text type="secondary">无执行权限（card:clean:execute）</Typography.Text> : null}
                {canExecute && !phraseOk ? <Typography.Text type="secondary">确认短语不一致</Typography.Text> : null}
                {canExecute && phraseOk && !gatesPassed ? (
                  <Typography.Text type="secondary">门禁未全部通过（维护模式 / 活跃会话 / 运行作业）</Typography.Text>
                ) : null}
              </Space>
            </Space>
          </Card>

          {result ? (
            <Card
              size="small"
              title="本次执行结果"
              style={{ marginTop: 12 }}
              extra={
                <Button type="link" size="small" onClick={() => openJob(result.jobId)}>
                  查看作业日志
                </Button>
              }
            >
              <Table
                rowKey="no"
                size="small"
                dataSource={result.steps}
                pagination={false}
                columns={[
                  { title: '序号', dataIndex: 'no', width: 70, align: 'right' },
                  { title: '步骤', dataIndex: 'step', width: 220 },
                  { title: '表', dataIndex: 'tableName', width: 200 },
                  { title: '预计', dataIndex: 'planned', width: 100, align: 'right' },
                  { title: '实际', dataIndex: 'affected', width: 100, align: 'right' },
                  { title: '耗时(ms)', dataIndex: 'elapsedMs', width: 110, align: 'right' },
                ]}
              />
            </Card>
          ) : null}
        </>
      )}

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
                { key: 'status', label: '状态', children: detail.job.status },
                { key: 'progress', label: '进度', children: `${detail.job.progress ?? 0}%` },
                { key: 'backup', label: '关联备份', children: detail.job.backupJobId ?? '-' },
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
                { title: '步骤', dataIndex: 'step', width: 180 },
                { title: '说明', dataIndex: 'message', ellipsis: true },
                { title: '影响行数', dataIndex: 'affected', width: 100, align: 'right' },
              ]}
            />
          </>
        ) : null}
      </Drawer>
    </div>
  );
}
