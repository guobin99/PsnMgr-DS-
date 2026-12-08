import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DatabaseOutlined, ReloadOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type { MaintJob } from '@/types/systemConfig';
import type { MaintEnvInfo } from '@/types/cardMaint';
import { fetchBackupList, fetchMaintEnv, submitBackup } from '@/services/cardMaint';
import {
  DomainTip,
  JobDrawer,
  JobStatusTag,
  MaintPageHeader,
  elapsedText,
  formatTime,
  intText,
} from './maintShared';

/** 字节数转可读容量：备份大小与剩余空间都用这一套口径 */
function sizeText(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '-';
  const mb = bytes / 1024 / 1024;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(0)} MB`;
}

export default function CardBackupPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canExec = has('card:backup:exec');

  const [env, setEnv] = useState<MaintEnvInfo | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [jobs, setJobs] = useState<MaintJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  const [form] = Form.useForm();

  const loadEnv = useCallback(async () => {
    setEnvLoading(true);
    try {
      setEnv(await fetchMaintEnv());
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载环境信息失败');
    } finally {
      setEnvLoading(false);
    }
  }, [message]);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBackupList(1, 50);
      setJobs(result.items);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载备份历史失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadEnv();
    void loadJobs();
  }, [loadEnv, loadJobs]);

  const whitelist = env?.backupWhitelist ?? [];
  const needMb = env?.needSpaceMb ?? 0;
  const freeBytes = env?.diskFreeBytes ?? 0;
  const spaceEnough = freeBytes === 0 ? true : freeBytes >= needMb * 1024 * 1024;

  /* 门禁：路径白名单、磁盘空间、作业互斥（服务端仍会复核） */
  const gates = useMemo(
    () => [
      {
        key: 'whitelist',
        label: '已配置备份路径白名单',
        ok: whitelist.length > 0,
        hint: '请在系统参数 Backup.Path.Whitelist 中配置允许的目录',
      },
      {
        key: 'space',
        label: '磁盘剩余空间充足',
        ok: spaceEnough,
        hint: freeBytes > 0 ? `剩余 ${sizeText(freeBytes)}，预计需要 ${needMb} MB` : '无法读取目标目录容量，请确认路径存在',
      },
      {
        key: 'job',
        label: '无运行中的维护作业',
        ok: (env?.runningJobs ?? 0) === 0,
        hint: `当前有 ${env?.runningJobs ?? 0} 个作业执行中，备份/清理/结算互斥`,
      },
    ],
    [whitelist.length, spaceEnough, freeBytes, needMb, env?.runningJobs],
  );

  const blocked = gates.some((item) => !item.ok);

  const doBackup = async () => {
    const values = await form.validateFields();
    const target = (values.TargetPath as string | undefined) ?? '';
    modal.confirm({
      title: '确认执行数据库备份',
      width: 560,
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <div>备份类型：{values.BackupType === 'diff' ? '差异备份' : '完整备份'}</div>
          <div>目标目录：{target || whitelist[0] || '（白名单首个目录）'}</div>
          <div>预计耗时：按上次同类备份估算，完整备份期间业务会变慢</div>
          <div style={{ color: '#cf1322' }}>备份通过 BACKUP DATABASE 执行，中途不可中断，请避开业务高峰。</div>
        </div>
      ),
      okText: '开始备份',
      onOk: async () => {
        setRunning(true);
        try {
          const result = await submitBackup({
            BackupType: values.BackupType,
            TargetPath: target || undefined,
            Compression: values.Compression,
            Verify: values.Verify,
          });
          message.success(`备份完成：${result.path}（${sizeText(result.sizeBytes)}）`);
          await Promise.all([loadJobs(), loadEnv()]);
          openJob(result.jobId);
        } catch (error) {
          message.error(error instanceof Error ? error.message : '备份失败');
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

  const columns: ColumnsType<MaintJob> = [
    { title: '作业号', dataIndex: 'jobId', width: 80 },
    { title: '名称', dataIndex: 'jobName', ellipsis: true },
    {
      title: '类型',
      dataIndex: 'paramsJson',
      width: 100,
      render: (_value, row) => {
        const text = row.paramsJson ?? '';
        if (text.includes('"diff"') || text.includes('DIFF')) return <Tag color="cyan">差异</Tag>;
        return <Tag color="blue">完整</Tag>;
      },
    },
    { title: '状态', dataIndex: 'status', width: 90, render: (value: number) => <JobStatusTag status={value} /> },
    { title: '开始时间', dataIndex: 'startTime', width: 160, render: (value?: string | null) => formatTime(value) },
    { title: '耗时', dataIndex: 'jobId', width: 110, render: (_v, row) => elapsedText(row) },
    { title: '结果', dataIndex: 'message', ellipsis: true },
    { title: '操作人', dataIndex: 'createUser', width: 100 },
    {
      title: '操作',
      width: 90,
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
        title="数据备份"
        description={
          '对业务库执行完整备份或差异备份，生成备份文件并记录作业，供故障恢复与迁移使用。\n备份是数据清理的前置条件之一（要求 24 小时内有一次成功备份），也可独立执行。'
        }
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={envLoading} onClick={() => { void loadEnv(); void loadJobs(); }}>
            刷新状态
          </Button>
        }
      />
      <DomainTip text="当前为卡务范围：备份目录受系统参数 Backup.Path.Whitelist 白名单约束，不允许手输路径；与 CS 端清理前的自动备份目录应分开，避免同名文件互相覆盖。" />

      <div className="maint-grid">
        <Card size="small" title="发起备份" className="maint-card-form">
          <Form
            form={form}
            layout="vertical"
            initialValues={{ BackupType: 'full', Compression: true, Verify: true }}
          >
            <Form.Item name="BackupType" label="备份类型">
              <Select
                options={[
                  { value: 'full', label: '完整备份（full）' },
                  { value: 'diff', label: '差异备份（diff）' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="TargetPath"
              label="目标目录"
              extra="只能选择白名单内的目录；留空则写入白名单首个目录，文件名由服务端按库名+时间生成"
            >
              <Select
                allowClear
                placeholder={whitelist.length > 0 ? '选择白名单目录' : '尚未配置白名单，无法备份'}
                options={whitelist.map((item) => ({ value: item, label: item }))}
                notFoundContent={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无白名单目录" />}
              />
            </Form.Item>
            <Space size={24}>
              <Form.Item name="Compression" label="压缩（COMPRESSION）" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch />
              </Form.Item>
              <Form.Item name="Verify" label="校验（CHECKSUM）" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch />
              </Form.Item>
            </Space>
          </Form>

          <div className="maint-space-hint">
            <Space size={16} split={<span className="maint-split" />}>
              <span>数据库大小 <b>{intText(env?.dbSizeMb)} MB</b></span>
              <span>预计需要 <b>{intText(needMb)} MB</b></span>
              <span>
                剩余空间{' '}
                <b style={{ color: spaceEnough ? undefined : '#cf1322' }}>{freeBytes > 0 ? sizeText(freeBytes) : '未知'}</b>
              </span>
            </Space>
          </div>

          {gates.some((item) => !item.ok) ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="以下门禁未满足，备份按钮已禁用"
              description={
                <ul className="maint-gate-plain">
                  {gates.filter((item) => !item.ok).map((item) => (
                    <li key={item.key}>
                      {item.label}——{item.hint}
                    </li>
                  ))}
                </ul>
              }
            />
          ) : null}

          <Button
            type="primary"
            block
            icon={<DatabaseOutlined />}
            loading={running}
            disabled={!canExec || blocked}
            onClick={doBackup}
          >
            开始备份
          </Button>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
            备份不可中断：SQL Server 的 BACKUP 不响应取消，点击取消仅对排队作业有效。
          </Typography.Paragraph>
        </Card>

        <Card size="small" title="环境状态" className="maint-card-env" loading={envLoading}>
          <Space size={28} wrap>
            <Statistic title="运行中作业" value={env?.runningJobs ?? 0} valueStyle={{ color: (env?.runningJobs ?? 0) > 0 ? '#cf1322' : undefined }} />
            <Statistic title="最近备份" value={env?.lastBackupTime ? '有效' : '无'} valueStyle={{ color: env?.backupFresh ? '#3f8600' : '#cf1322' }} />
            <Statistic title="CS 活跃会话" value={env?.activeSessions ?? 0} />
          </Space>
          <Descriptions
            size="small"
            column={1}
            style={{ marginTop: 12 }}
            items={[
              { key: 'last', label: '最近备份时间', children: formatTime(env?.lastBackupTime) },
              {
                key: 'fresh',
                label: '备份有效性',
                children: env?.backupFresh ? (
                  <Tag color="green">24 小时内，可用于清理</Tag>
                ) : (
                  <Tag color="red">超过 24 小时或无备份，清理会被拒绝（40916）</Tag>
                ),
              },
              { key: 'name', label: '最近备份文件', children: env?.lastBackupName || '-' },
              {
                key: 'whitelist',
                label: '白名单目录',
                children:
                  whitelist.length > 0 ? (
                    <Space direction="vertical" size={2}>
                      {whitelist.map((item) => (
                        <Typography.Text key={item} code>
                          {item}
                        </Typography.Text>
                      ))}
                    </Space>
                  ) : (
                    <Typography.Text type="danger">未配置（40911）</Typography.Text>
                  ),
              },
            ]}
          />
        </Card>
      </div>

      <Card
        size="small"
        title="备份历史"
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadJobs()}>
            刷新
          </Button>
        }
      >
        <Table
          rowKey="jobId"
          size="small"
          loading={loading}
          dataSource={jobs}
          columns={columns}
          scroll={{ x: 1000 }}
          pagination={{ pageSize: 10, showTotal: (value) => `共 ${value} 次备份` }}
          locale={{ emptyText: <Empty description="暂无备份记录，可先发起一次完整备份" /> }}
        />
      </Card>

      <JobDrawer jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => { void loadJobs(); void loadEnv(); }} />

    </div>
  );
}
