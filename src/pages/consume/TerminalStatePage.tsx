import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  Badge,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Progress,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DatabaseOutlined,
  ExpandOutlined,
  FileTextOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeMocJobDetail,
  ConsumeMocJobItem,
  ConsumeMocLogRow,
  ConsumeMocStateRow,
  ConsumeMocSummary,
} from '@/types/consume';
import {
  collectMocOffline,
  fetchMocJob,
  fetchMocLogs,
  fetchMocStates,
  pushMocList,
  pushMocParam,
  retryMocJob,
  switchMocLog,
  uploadConsumeCache,
} from '@/services/consume';
import {
  ConsumeEmpty,
  ConsumeHint,
  ConsumePageHeader,
  consumeModeText,
  formatTime,
  intText,
  useTypeLabel,
} from './shared';

/** 作业状态：0 待执行 / 1 执行中 / 2 成功 / 3 失败 / 4 取消，与维护模块口径一致 */
const JOB_STATUS_META: Record<number, { text: string; color: string }> = {
  0: { text: '待执行', color: 'default' },
  1: { text: '执行中', color: 'processing' },
  2: { text: '成功', color: 'green' },
  3: { text: '失败', color: 'red' },
  4: { text: '已取消', color: 'default' },
};

function jobStatusTag(status: number, text?: string | null) {
  const meta = JOB_STATUS_META[status] ?? { text: `状态 ${status}`, color: 'default' };
  return <Tag color={meta.color}>{text || meta.text}</Tag>;
}

/** 名单下发是否需要询问增量：机型 4–11（人脸/手持/掌静脉）才问，机型 1 直接全量 */
function askIncrement(useType: number) {
  return useType >= 4 && useType <= 11;
}

/**
 * 900211 端机状态（文档第十四章，CS 的 TfrmMocState / SF_0501）。
 *
 * 页面为「工具栏 + 终端表格 + 实时日志面板」。在线判定只用 ST_MOC.Comm_Status，
 * 「正在下载」改为读 BS_MaintJobItem 的作业态，不再依赖 Comm_Content 的文案匹配。
 * 四个写动作都生成作业（Job_Type=mocstate）并逐台落明细，页面以作业状态渲染进度。
 *
 * 与 CS 的一处刻意差异：CS 要求先暂停刷新才能下发；BS 端在提交动作时自动暂停刷新并提示，
 * 效果一致但少一次点击，动作结束后由用户手动恢复。
 */
export default function ConsumeMocStatePage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canExec = has('consume:mocstate:exec');
  const navigate = useNavigate();

  const [rows, setRows] = useState<ConsumeMocStateRow[]>([]);
  const [summary, setSummary] = useState<ConsumeMocSummary | null>(null);
  const [useTypes, setUseTypes] = useState<Array<{ value: number; label: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState('');
  const [pollSeconds, setPollSeconds] = useState(3);

  const [keyword, setKeyword] = useState('');
  const [useType, setUseType] = useState<number | undefined>(undefined);
  const [status, setStatus] = useState<number | undefined>(undefined);

  const [paused, setPaused] = useState(false);
  const [multi, setMulti] = useState(true);
  const [checked, setChecked] = useState<string[]>([]);
  const [activeMoc, setActiveMoc] = useState('');

  const [logSwitch, setLogSwitch] = useState(false);
  const [keepMinutes, setKeepMinutes] = useState(15);
  const [logOpen, setLogOpen] = useState(false);
  const [logLines, setLogLines] = useState<ConsumeMocLogRow[]>([]);
  const cursorRef = useRef(0);

  const [collectedPending, setCollectedPending] = useState(0);
  const [listModalOpen, setListModalOpen] = useState(false);
  const [listIncrement, setListIncrement] = useState(false);
  const [listTargets, setListTargets] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState('');

  const [jobOpen, setJobOpen] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobDetail, setJobDetail] = useState<ConsumeMocJobDetail | null>(null);

  /* ---------------- 列表 ---------------- */

  const loadStates = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const result = await fetchMocStates({
          keyword: keyword.trim() || undefined,
          useType,
          status,
        });
        const items = result.items ?? [];
        setRows(items);
        setSummary(result.summary ?? null);
        setUseTypes(result.useTypes ?? []);
        setLogSwitch(Boolean(result.logSwitch));
        setKeepMinutes(result.logKeepMinutes ?? 15);
        setPollSeconds(result.pollSeconds ?? 3);
        setRefreshedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
        setChecked((prev) => prev.filter((no) => items.some((item) => item.mocNo === no)));
        setActiveMoc((prev) => (prev && items.some((item) => item.mocNo === prev) ? prev : items[0]?.mocNo ?? ''));
      } catch (error) {
        if (!silent) message.error(error instanceof Error ? error.message : '加载终端状态失败');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [keyword, useType, status, message],
  );

  useEffect(() => {
    void loadStates();
  }, [loadStates]);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => void loadStates(true), Math.max(1, pollSeconds) * 1000);
    return () => window.clearInterval(timer);
  }, [paused, pollSeconds, loadStates]);

  /* ---------------- 实时日志 ---------------- */

  // 首次加载后按系统参数 ISSHOWXFLOG 恢复上次的日志面板状态（CS 即如此）
  const logInitRef = useRef(false);
  useEffect(() => {
    if (logInitRef.current || rows.length === 0) return;
    logInitRef.current = true;
    if (logSwitch) setLogOpen(true);
  }, [logSwitch, rows.length]);

  useEffect(() => {
    if (!logOpen) return;
    cursorRef.current = 0;
    setLogLines([]);
    let stopped = false;
    const tick = async () => {
      try {
        const result = await fetchMocLogs({ afterId: cursorRef.current, limit: 50 });
        if (stopped) return;
        if ((result.items ?? []).length > 0) {
          cursorRef.current = result.nextId;
          setLogLines((prev) => [...prev, ...(result.items ?? [])].slice(-50));
        }
      } catch {
        /* 日志轮询失败不提示，避免刷屏 */
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      if (stopped) {
        window.clearInterval(timer);
        return;
      }
      void tick();
    }, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [logOpen]);

  /* ---------------- 作业轮询 ---------------- */

  useEffect(() => {
    if (!jobOpen || !jobId) return;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const detail = await fetchMocJob(jobId);
        setJobDetail(detail);
        if (detail.runningCount === 0) {
          stopped = true;
          void loadStates(true);
        }
      } catch {
        /* 作业详情失败保留上一次结果 */
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      if (stopped) {
        window.clearInterval(timer);
        return;
      }
      void tick();
    }, 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [jobOpen, jobId, loadStates]);

  /* ---------------- 派生 ---------------- */

  const targets = useMemo(() => (checked.length > 0 ? checked : activeMoc ? [activeMoc] : []), [checked, activeMoc]);
  const busyCount = useMemo(() => rows.filter((item) => item.busy).length, [rows]);

  /* ---------------- 动作 ---------------- */

  /** 受理后统一：暂停刷新、打开作业抽屉 */
  const afterAccept = (result: { jobId: number; mocTotal?: number; message?: string }, label: string) => {
    // 后端必须返回有效作业号；为 0 说明建单失败（历史上 SCOPE_IDENTITY 跨命令取回会恒为 0），
    // 此时不能打开轮询抽屉，否则会一直请求 /jobs/0 得到 404，用户看不到任何进度。
    if (!result || !result.jobId || result.jobId <= 0) {
      message.error(`${label}：作业创建失败（未取得有效作业号），请重试或联系管理员`);
      return;
    }
    setPaused(true);
    setJobId(result.jobId);
    setJobDetail(null);
    setJobOpen(true);
    message.success(result.message || `${label}：${intText(result.mocTotal ?? targets.length)} 台已受理`);
    void loadStates(true);
  };

  const runPushParam = async (mocNos: string[]) => {
    if (!canExec) return;
    if (mocNos.length === 0) {
      message.warning('请先勾选终端');
      return;
    }
    setBusyAction('param');
    try {
      const result = await pushMocParam({ MocNos: mocNos });
      afterAccept(result, '下传参数');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '下传参数失败');
    } finally {
      setBusyAction('');
    }
  };

  const openPushList = (mocNos: string[]) => {
    if (!canExec) return;
    if (mocNos.length === 0) {
      message.warning('请先勾选终端');
      return;
    }
    setListTargets(mocNos);
    setListIncrement(true);
    if (rows.some((item) => mocNos.includes(item.mocNo) && askIncrement(item.useType))) {
      setListModalOpen(true);
      return;
    }
    void runPushList(false, mocNos);
  };

  const runPushList = async (increment: boolean, mocNos: string[]) => {
    setListModalOpen(false);
    setBusyAction('list');
    try {
      const result = await pushMocList({ MocNos: mocNos, Increment: increment, ConfirmIncrement: true });
      afterAccept(result, increment ? '增量下传名单' : '全量下传名单');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '下传名单失败');
    } finally {
      setBusyAction('');
    }
  };

  const runCollect = (mocNos: string[]) => {
    if (!canExec) return;
    if (mocNos.length === 0) {
      message.warning('请先勾选终端');
      return;
    }
    modal.confirm({
      title: '收集脱机记录',
      content: `将从 ${mocNos.length} 台终端取回缓存的消费记录，收集后需再「提交消费记录」才会入账。是否继续？`,
      okText: '开始收集',
      onOk: async () => {
        setBusyAction('collect');
        try {
          const result = await collectMocOffline({ MocNos: mocNos });
          setCollectedPending((prev) => prev + mocNos.length);
          afterAccept(result, '收集脱机记录');
        } catch (error) {
          message.error(error instanceof Error ? error.message : '收集脱机记录失败');
        } finally {
          setBusyAction('');
        }
      },
    });
  };

  const runUploadCache = () => {
    if (!canExec) return;
    modal.confirm({
      title: '提交消费记录',
      content:
        '将在同一事务内执行 XF_pd_UploadConsumeCache、XF_pd_CleanupRepeatConsume、XF_pd_CleanupFakeConsume、XF_pd_ConsumeMatchingAll 四个过程，任一步失败整体回滚。是否继续？',
      okText: '提交',
      onOk: async () => {
        setBusyAction('upload');
        try {
          const result = await uploadConsumeCache();
          message.success(result.message || '消费缓存已提交');
          setCollectedPending(0);
          setPaused(true);
          setJobId(result.jobId);
          setJobDetail(null);
          setJobOpen(true);
        } catch (error) {
          message.error(error instanceof Error ? error.message : '提交消费缓存失败');
        } finally {
          setBusyAction('');
        }
      },
    });
  };

  const toggleLog = async (next: boolean) => {
    try {
      const result = await switchMocLog(next);
      setLogOpen(next);
      setLogSwitch(next);
      if (next) message.success(result.message || '已开始显示实时消费日志');
      else message.success(result.message || '已停止显示实时消费日志');
      if (result.cleaned > 0) message.info(`已清理 ${intText(result.cleaned)} 条过期日志`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '切换实时日志失败');
    }
  };

  const retryJob = async () => {
    if (!jobId) return;
    try {
      const result = await retryMocJob(jobId);
      message.success(result.message);
      setJobDetail(null);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '重试失败');
    }
  };

  const goBiometric = () => {
    const query = targets.length > 0 ? `?mocs=${encodeURIComponent(targets.join(','))}` : '';
    navigate(`/consume/biometric${query}`);
  };

  /* ---------------- 列 ---------------- */

  const columns: ColumnsType<ConsumeMocStateRow> = [
    {
      title: '状态',
      dataIndex: 'commStatus',
      width: 110,
      fixed: 'left',
      render: (value: number, row) => (
        <Space size={6} wrap>
          <Badge status={value === 1 ? 'success' : 'default'} text={row.commStatusText || (value === 1 ? '联机' : '脱机')} />
          {row.staleState ? (
            <Tooltip title={`最近状态采样：${formatTime(row.lastStateTime)}，该终端可能已长时间断电`}>
              <Tag color="gold">状态陈旧</Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    { title: '终端编号', dataIndex: 'mocNo', width: 100 },
    { title: '终端名称', dataIndex: 'mocName', width: 140, render: (value?: string) => value || '-' },
    { title: 'IP 地址', dataIndex: 'ipAddr', width: 130, render: (value?: string) => value || '-' },
    { title: '机号', dataIndex: 'addr485', width: 80, render: (value?: string) => value || '-' },
    { title: '机型大类', dataIndex: 'mocType', width: 100, render: (value?: string) => value || '-' },
    {
      title: '终端类别',
      dataIndex: 'useType',
      width: 150,
      render: (value: number, row) => row.useTypeLabel || useTypeLabel(value),
    },
    {
      title: '消费模式',
      dataIndex: 'consumeMode',
      width: 100,
      render: (value: number, row) => row.consumeModeText || consumeModeText(value),
    },
    {
      title: '通讯内容',
      dataIndex: 'commContent',
      width: 220,
      ellipsis: true,
      render: (value?: string) => (value ? <Tooltip title={value}>{value}</Tooltip> : '-'),
    },
    {
      title: '下发结果',
      key: 'lastJob',
      width: 190,
      render: (_, row) => {
        const color =
          row.lastJobStatus === 2 ? 'green'
          : row.lastJobStatus === 3 ? 'red'
          : row.lastJobStatus === 1 ? 'blue'
          : 'default';
        return (
          <Space direction="vertical" size={0}>
            <span>
              <Tooltip title={row.lastJobMessage || row.lastJobTaskNo || row.lastJobName || undefined}>
                <Tag color={color}>{row.lastJobText || '未下发'}</Tag>
              </Tooltip>
              <span className="consume-muted">{row.lastJobName || ''}</span>
            </span>
            <span className="consume-muted">{formatTime(row.lastJobTime)}</span>
          </Space>
        );
      },
    },
    {
      title: '动作',
      key: 'busy',
      width: 160,
      render: (_, row) =>
        row.busy ? (
          <Space direction="vertical" size={0}>
            <Tag color="processing">执行中</Tag>
            <span className="consume-muted">{row.busyText || `作业 ${row.runningJobId ?? ''}`}</span>
          </Space>
        ) : row.runningJobId ? (
          <Button
            type="link"
            size="small"
            onClick={() => {
              setJobId(row.runningJobId ?? null);
              setJobDetail(null);
              setJobOpen(true);
            }}
          >
            查看作业
          </Button>
        ) : (
          <Tag>空闲</Tag>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 200,
      render: (_, row) => (
        <Space size={2}>
          <Button type="link" size="small" disabled={!canExec || row.busy} onClick={() => void runPushParam([row.mocNo])}>
            参数
          </Button>
          <Button type="link" size="small" disabled={!canExec || row.busy} onClick={() => openPushList([row.mocNo])}>
            名单
          </Button>
          <Button type="link" size="small" disabled={!canExec || row.busy} onClick={() => runCollect([row.mocNo])}>
            收集
          </Button>
        </Space>
      ),
    },
  ];

  const jobItems: ColumnsType<ConsumeMocJobItem> = [
    { title: '终端', key: 'moc', width: 160, ellipsis: true, render: (_, row) => `${row.mocNo ?? '-'} ${row.mocName ?? ''}` },
    { title: '状态', dataIndex: 'status', width: 96, render: (value: number, row) => jobStatusTag(value, row.statusText) },
    { title: '重试', dataIndex: 'retryCount', width: 64, align: 'right', render: (value: number) => intText(value) },
    { title: '开始', dataIndex: 'startTime', width: 152, render: (value?: string) => formatTime(value) },
    { title: '结束', dataIndex: 'finishTime', width: 152, render: (value?: string) => formatTime(value) },
    // 结果说明必须给足宽度：早先未设 width，在 760px 抽屉里被挤到约 40px，
    // 中文逐字竖排把行高撑到 200+px。这里定宽 + ellipsis 截断，全文用 Tooltip 悬停查看。
    {
      title: '结果说明',
      dataIndex: 'message',
      width: 220,
      ellipsis: true,
      render: (value?: string) => (value ? <Tooltip title={value}>{value}</Tooltip> : '-'),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <div className="system-workspace" style={{ flex: 1, minWidth: 0 }}>
        <ConsumePageHeader
          title="端机状态"
          description={
            '实时监视终端在线状态，把参数或名单推到终端，把终端缓存的消费记录收上来，在食堂现场盯实时消费流水\n' +
            '在线判定只读 ST_MOC.Comm_Status；动作以作业推进，逐台记录结果，失败终端可单独重试'
          }
          extra={
            <Space>
              <Button
                icon={paused ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
                onClick={() => setPaused((prev) => !prev)}
              >
                {paused ? '恢复刷新' : '暂停刷新'}
              </Button>
              <Tooltip title="刷新终端状态">
                <Button icon={<ReloadOutlined />} onClick={() => void loadStates()} loading={loading} />
              </Tooltip>
            </Space>
          }
        />

        <ConsumeHint
          items={[
            paused ? '刷新已暂停：恢复后列表才会更新' : `每 ${pollSeconds} 秒刷新一次，最近刷新 ${refreshedAt || '-'}`,
            collectedPending > 0 ? `已收集 ${collectedPending} 台脱机记录但尚未提交，请点「提交消费记录」入账` : null,
            busyCount > 0 ? `${busyCount} 台终端有进行中的动作，同一终端同一时刻只允许一个作业` : null,
            keepMinutes > 0 ? `实时日志只保留最近 ${keepMinutes} 分钟的记录（MocState.LogKeepMinutes）` : null,
          ]}
        />

        {/* 工具栏 */}
        <Card className="table-card" styles={{ body: { padding: 12 } }}>
          <Space wrap size={12}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ width: 200 }}
              placeholder="全部终端类别"
              value={useType}
              onChange={setUseType}
              options={useTypes}
            />
            <Select
              allowClear
              style={{ width: 130 }}
              placeholder="全部状态"
              value={status}
              onChange={setStatus}
              options={[
                { value: 1, label: '联机' },
                { value: 0, label: '脱机' },
              ]}
            />
            <Input
              allowClear
              style={{ width: 200 }}
              prefix={<SearchOutlined />}
              placeholder="编号 / 名称 / IP / 机号"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onPressEnter={() => void loadStates()}
            />
            <Button type="primary" onClick={() => void loadStates()}>
              查询
            </Button>
          </Space>

          <div className="consume-moc-toolbar">
            <Space wrap size={8}>
              <Button size="small" onClick={() => setChecked(rows.map((item) => item.mocNo))}>
                全选
              </Button>
              <Button size="small" onClick={() => setChecked([])}>
                全清
              </Button>
              <Space size={6}>
                <Switch size="small" checked={multi} onChange={setMulti} />
                <span className="consume-muted">允许多选</span>
              </Space>
              <Button
                size="small"
                type="primary"
                icon={<SyncOutlined />}
                loading={busyAction === 'param'}
                disabled={!canExec || targets.length === 0}
                onClick={() => void runPushParam(targets)}
              >
                下传参数
              </Button>
              <Button
                size="small"
                icon={<CloudUploadOutlined />}
                loading={busyAction === 'list'}
                disabled={!canExec || targets.length === 0}
                onClick={() => openPushList(targets)}
              >
                下传名单
              </Button>
              <Button
                size="small"
                icon={<CloudDownloadOutlined />}
                loading={busyAction === 'collect'}
                disabled={!canExec || targets.length === 0}
                onClick={() => runCollect(targets)}
              >
                收集脱机记录
              </Button>
              <Button
                size="small"
                icon={<DatabaseOutlined />}
                loading={busyAction === 'upload'}
                disabled={!canExec}
                onClick={runUploadCache}
              >
                提交消费记录
              </Button>
              <Button
                size="small"
                icon={<FileTextOutlined />}
                type={logOpen ? 'default' : 'dashed'}
                disabled={!canExec}
                onClick={() => void toggleLog(!logOpen)}
              >
                {logOpen ? '隐藏实时日志' : '显示实时消费日志'}
              </Button>
              <Button size="small" icon={<ExpandOutlined />} onClick={goBiometric}>
                生物识别消费机管理
              </Button>
            </Space>
            <span className="consume-muted">
              已选 {targets.length} 台
              {summary ? ` · ${summary.text}` : ''}
            </span>
          </div>
        </Card>

        <div className="consume-moc-body">
          <Card className="table-card" styles={{ body: { padding: 0 } }} style={{ flex: 1, minWidth: 0 }}>
            <Table
              rowKey="mocNo"
              size="small"
              loading={loading}
              dataSource={rows}
              columns={columns}
              scroll={{ x: 1680, y: 'calc(100vh - 430px)' }}
              pagination={false}
              rowSelection={{
                type: multi ? 'checkbox' : 'radio',
                selectedRowKeys: targets,
                onChange: (keys) => setChecked(keys.map((key) => String(key))),
              }}
              onRow={(row) => ({
                onClick: () => {
                  setActiveMoc(row.mocNo);
                  if (!multi) setChecked([row.mocNo]);
                },
              })}
              locale={{ emptyText: <ConsumeEmpty text="没有符合条件的终端" /> }}
            />
          </Card>

          {logOpen ? (
            <Card
              className="table-card consume-moc-log"
              styles={{ body: { padding: 0 } }}
              title={`实时消费日志（保留 ${keepMinutes} 分钟）`}
              extra={<Tag color="processing">2 秒增量</Tag>}
            >
              <div className="consume-moc-log-body">
                {logLines.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="等待终端日志…" />
                ) : (
                  logLines.map((line) => (
                    <div key={line.idKey} className="consume-moc-log-line">
                      <span className="consume-muted">{(line.logTime ?? '').replace('T', ' ').slice(11, 19)}</span>
                      <span>{line.message || ''}</span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          ) : null}
        </div>

        <div className="consume-moc-foot">
          <span>联机 {intText(summary?.online ?? 0)} 台</span>
          <span>脱机 {intText(summary?.offline ?? 0)} 台</span>
          <span>共 {intText(summary?.total ?? rows.length)} 台</span>
          <span>执行中 {intText(summary?.runningMocs ?? 0)} 台</span>
          <span className="consume-muted">最近刷新 {refreshedAt || '-'}</span>
        </div>
      </div>

      {/* 下传名单：增量询问 */}
      <Modal
        title="是否增量下发名单？"
        open={listModalOpen}
        onCancel={() => setListModalOpen(false)}
        onOk={() => void runPushList(listIncrement, listTargets)}
        okText="开始下发"
        width={520}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Paragraph style={{ margin: 0 }}>
            勾选的终端中包含人脸、手持机或掌静脉机型（机型 4–11）。增量只下传变化人员，速度快；
            全量会重发全部人员，适合终端数据可疑时使用。
          </Typography.Paragraph>
          <Radio.Group
            value={listIncrement ? 'inc' : 'all'}
            onChange={(event) => setListIncrement(event.target.value === 'inc')}
            optionType="button"
            options={[
              { value: 'inc', label: '增量下发（只发变化人员）' },
              { value: 'all', label: '全量下发（重发全部人员）' },
            ]}
          />
          <Typography.Text type="secondary">
            机型 1（IC/ID）不询问，直接全量；本次作用于 {listTargets.length} 台终端。
          </Typography.Text>
        </Space>
      </Modal>

      {/* 作业进度 */}
      <Drawer
        title={jobDetail?.job.jobName ? `作业：${jobDetail.job.jobName}` : '动作作业'}
        open={jobOpen}
        onClose={() => setJobOpen(false)}
        width={900}
        extra={
          <Space>
            {jobDetail ? jobStatusTag(jobDetail.job.status, jobDetail.job.statusText) : null}
            <Button
              size="small"
              icon={<UndoOutlined />}
              disabled={!canExec || !jobDetail?.canRetry}
              onClick={() => void retryJob()}
            >
              失败重试
            </Button>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => jobId && void fetchMocJob(jobId).then(setJobDetail)}>
              刷新
            </Button>
          </Space>
        }
      >
        {jobDetail ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'job', label: '作业号', children: String(jobDetail.job.jobId) },
                { key: 'user', label: '操作人', children: jobDetail.job.createUser || '-' },
                { key: 'create', label: '创建', children: formatTime(jobDetail.job.createTime) },
                { key: 'finish', label: '结束', children: formatTime(jobDetail.job.finishTime) },
              ]}
            />
            <Progress
              percent={jobDetail.job.progress ?? 0}
              status={jobDetail.job.status === 3 ? 'exception' : jobDetail.job.status === 2 ? 'success' : 'active'}
            />
            <Space size={16} wrap>
              <span>成功 {intText(jobDetail.successCount)} 台</span>
              <span className={jobDetail.failCount > 0 ? 'consume-danger' : undefined}>
                失败 {intText(jobDetail.failCount)} 台
              </span>
              <span>执行中 {intText(jobDetail.runningCount)} 台</span>
              <span className="consume-muted">{jobDetail.summary}</span>
            </Space>
            {jobDetail.job.message ? (
              <Typography.Paragraph style={{ margin: 0 }} type="secondary">
                {jobDetail.job.message}
              </Typography.Paragraph>
            ) : null}
            <Table
              rowKey="itemId"
              size="small"
              dataSource={jobDetail.items}
              columns={jobItems}
              pagination={false}
              scroll={{ x: 844 }}
            />
          </Space>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="作业已受理，正在读取进度…" />
        )}
      </Drawer>
    </div>
  );
}
