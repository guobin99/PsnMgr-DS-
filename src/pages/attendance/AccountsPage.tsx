import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  DatePicker,
  Empty,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Result,
  Space,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SearchOutlined,
  SwapRightOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  attendanceApi,
  getKqAccount,
  KQ_ACCOUNT_EVENT,
  setKqAccount,
} from '@/services/attendance';
import {
  AttendancePageHeader,
  errText,
  flagColor,
  formatDateTime,
  KqAccountBar,
  useKqAccounts,
  type KqAccountInfo,
} from './shared';

const OPS_PAGE_SIZE = 10;

/** 账套管理：新建、选择、结转（向导）、转入、删除（输入代号确认）与操作记录 */
export default function AccountsPage() {
  const { message } = App.useApp();
  const { accounts, loading, error, reload } = useKqAccounts();
  const [selected, setSelected] = useState(getKqAccount());
  const [detailCode, setDetailCode] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();

  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardStep, setForwardStep] = useState(0);
  const [forwardAccount, setForwardAccount] = useState<KqAccountInfo | null>(null);
  const [forwardPreview, setForwardPreview] = useState<any>(null);
  const [forwardForm] = Form.useForm();
  const [forwardBusy, setForwardBusy] = useState(false);
  const [forwardResult, setForwardResult] = useState<any>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [resumeStep, setResumeStep] = useState<number | null>(null);

  const [carryInOpen, setCarryInOpen] = useState(false);
  const [carryInAccount, setCarryInAccount] = useState<KqAccountInfo | null>(null);
  const [carryInPreview, setCarryInPreview] = useState<any>(null);
  const [carryInBusy, setCarryInBusy] = useState(false);
  const [carryInConfirm, setCarryInConfirm] = useState(false);
  const [carryInError, setCarryInError] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteAccount, setDeleteAccount] = useState<KqAccountInfo | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [opsOpen, setOpsOpen] = useState(false);
  const [opsAccount, setOpsAccount] = useState<KqAccountInfo | null>(null);
  const [opsRows, setOpsRows] = useState<any[]>([]);
  const [opsTotal, setOpsTotal] = useState(0);
  const [opsPage, setOpsPage] = useState(1);
  const [opsLoading, setOpsLoading] = useState(false);

  useEffect(() => {
    const handler = (event: Event) => setSelected((event as CustomEvent<string>).detail || '');
    window.addEventListener(KQ_ACCOUNT_EVENT, handler);
    return () => window.removeEventListener(KQ_ACCOUNT_EVENT, handler);
  }, []);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.accountCode === getKqAccount()) || null,
    [accounts, selected],
  );

  const loadDetail = useCallback(async (code: string) => {
    setDetailLoading(true);
    try {
      const res = await attendanceApi.accounts.detail(code);
      if (detailCode === code || !detailCode) setDetail(res);
    } catch (e) {
      message.error(errText(e, '加载账套详情失败'));
    } finally {
      setDetailLoading(false);
    }
  }, [detailCode, message]);

  useEffect(() => {
    if (detailCode) void loadDetail(detailCode);
  }, [detailCode, loadDetail]);

  const openDetail = (row: KqAccountInfo) => {
    setDetailCode(row.accountCode);
    setDetail(null);
    void loadDetail(row.accountCode);
  };

  const selectAccount = (code: string) => {
    setKqAccount(code);
    setSelected(code);
    message.success(`已选择账套 ${code}，进入考勤业务页面将按此账套读写`);
  };

  /* ---------------- 新建 ---------------- */
  const openCreate = () => {
    const now = dayjs();
    const code = now.format('YYYYMM');
    createForm.setFieldsValue({
      AccountCode: code,
      AccountName: `${now.year()}年${now.month() + 1}月账套`,
      DateBgn: now.startOf('month'),
      Remark: '',
    });
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      const created = await attendanceApi.accounts.create({
        AccountCode: values.AccountCode.trim(),
        AccountName: values.AccountName.trim(),
        DateBgn: (values.DateBgn as Dayjs).format('YYYY-MM-DD'),
        Remark: values.Remark || '',
      });
      message.success(`账套 ${created.accountCode} 已创建`);
      setCreateOpen(false);
      await reload();
      selectAccount(created.accountCode);
      setDetailCode(created.accountCode);
    } catch (e) {
      message.error(errText(e, '新建账套失败'));
    } finally {
      setCreating(false);
    }
  };

  /* ---------------- 结转向导 ---------------- */
  const openForward = async (row: KqAccountInfo) => {
    setForwardAccount(row);
    setForwardStep(0);
    setForwardPreview(null);
    setForwardResult(null);
    setForwardError(null);
    setResumeStep(null);
    setForwardOpen(true);
    setForwardBusy(true);
    try {
      const preview = await attendanceApi.accounts.carryForwardPreview(row.accountCode, {});
      setForwardPreview(preview);
      // CS 口径：终止日期取最后月报处理日（后端预演下发），新账套起始日固定为终止日期 + 1
      const dateEnd = preview.dateEnd ? dayjs(preview.dateEnd) : null;
      forwardForm.setFieldsValue({
        NewAccountCode: preview.suggestedNewAccountCode,
        NewAccountName: preview.suggestedNewAccountName,
        DateEnd: dateEnd,
        NewDateBgn: dateEnd ? dateEnd.add(1, 'day') : null,
        Remark: preview.suggestedRemark || '',
      });
    } catch (e) {
      setForwardError(errText(e, '结转预演失败'));
    } finally {
      setForwardBusy(false);
    }
  };

  const refreshForwardPreview = async () => {
    if (!forwardAccount) return null;
    const values = await forwardForm.validateFields();
    setForwardBusy(true);
    try {
      const preview = await attendanceApi.accounts.carryForwardPreview(forwardAccount.accountCode, {
        NewAccountCode: values.NewAccountCode?.trim(),
        NewAccountName: values.NewAccountName?.trim(),
        DateEnd: (values.DateEnd as Dayjs).format('YYYY-MM-DD'),
        NewDateBgn: (values.NewDateBgn as Dayjs).format('YYYY-MM-DD'),
        Remark: values.Remark || '',
      });
      setForwardPreview(preview);
      return preview;
    } catch (e) {
      message.error(errText(e, '结转校验未通过'));
      return null;
    } finally {
      setForwardBusy(false);
    }
  };

  const executeForward = async (resumeFromStep: number | null) => {
    if (!forwardAccount) return;
    // 步骤 2 时表单已卸载，getFieldsValue() 只返回已注册字段（空对象）；
    // 必须传 true 直接取 store，否则 .trim() 会因 undefined 抛错。
    const values = forwardForm.getFieldsValue(true);
    setForwardBusy(true);
    setForwardError(null);
    try {
      const res = await attendanceApi.accounts.carryForward(forwardAccount.accountCode, {
        NewAccountCode: values.NewAccountCode?.trim() || '',
        NewAccountName: values.NewAccountName?.trim() || '',
        DateEnd: forwardPreview?.dateEnd || (values.DateEnd as Dayjs)?.format('YYYY-MM-DD'),
        NewDateBgn: forwardPreview?.newDateBgn || (values.NewDateBgn as Dayjs)?.format('YYYY-MM-DD'),
        Remark: values.Remark || '',
        ConfirmCsExited: true,
        ResumeFromStep: resumeFromStep ?? undefined,
      });
      setForwardResult(res);
      setForwardStep(3);
      setResumeStep(null);
      message.success('账套结转完成');
      await reload();
      if (res.newAccountCode) selectAccount(res.newAccountCode);
    } catch (e) {
      const msg = errText(e, '账套结转失败');
      setForwardError(msg);
      setForwardStep(3);
      setForwardResult(null);
      // 失败后读取操作记录，定位失败步骤，支持“从失败表续做”
      try {
        const d = await attendanceApi.accounts.detail(forwardAccount.accountCode);
        const failed = (d.account?.ops || []).find((o: any) => o.result === 1 && (o.opType === 2 || o.opType === 5));
        setResumeStep(failed ? Math.max(0, Number(failed.step || 0) - 1) : null);
      } catch {
        setResumeStep(null);
      }
      await reload();
    } finally {
      setForwardBusy(false);
    }
  };

  const forwardNext = async () => {
    if (forwardStep === 0) {
      if (!forwardPreview?.gatePassed) return;
      setForwardStep(1);
    } else if (forwardStep === 1) {
      const preview = await refreshForwardPreview();
      if (preview?.gatePassed) setForwardStep(2);
    }
  };

  /* ---------------- 转入 ---------------- */
  const openCarryIn = async (row: KqAccountInfo) => {
    setCarryInAccount(row);
    setCarryInPreview(null);
    setCarryInConfirm(false);
    setCarryInError(null);
    setCarryInOpen(true);
    setCarryInBusy(true);
    try {
      setCarryInPreview(await attendanceApi.accounts.carryInPreview(row.accountCode));
    } catch (e) {
      setCarryInError(errText(e, '转入预演失败'));
    } finally {
      setCarryInBusy(false);
    }
  };

  const executeCarryIn = async () => {
    if (!carryInAccount) return;
    setCarryInBusy(true);
    setCarryInError(null);
    try {
      const res = await attendanceApi.accounts.carryIn(carryInAccount.accountCode, { ConfirmCsExited: true });
      message.success(res.message || '账套转入完成');
      setCarryInOpen(false);
      await reload();
      if (detailCode) void loadDetail(detailCode);
    } catch (e) {
      setCarryInError(errText(e, '账套转入失败'));
      await reload();
    } finally {
      setCarryInBusy(false);
    }
  };

  /* ---------------- 删除 ---------------- */
  const openDelete = (row: KqAccountInfo) => {
    setDeleteAccount(row);
    setDeleteConfirmText('');
    setDeleteOpen(true);
  };

  const executeDelete = async () => {
    if (!deleteAccount) return;
    if (deleteConfirmText.trim().toUpperCase() !== deleteAccount.accountCode.toUpperCase()) {
      message.warning('请输入要删除的账套代号（区分大小写不敏感）确认');
      return;
    }
    setDeleting(true);
    try {
      const res = await attendanceApi.accounts.remove(deleteAccount.accountCode, deleteConfirmText.trim());
      message.success(`账套 ${deleteAccount.accountCode} 及历史数据已删除（共 ${res.totalRows ?? 0} 行）`);
      setDeleteOpen(false);
      if (getKqAccount() === deleteAccount.accountCode) setKqAccount('');
      if (detailCode === deleteAccount.accountCode) {
        setDetailCode(null);
        setDetail(null);
      }
      await reload();
    } catch (e) {
      message.error(errText(e, '删除账套失败'));
    } finally {
      setDeleting(false);
    }
  };

  /* ---------------- 操作记录 ---------------- */
  const loadOps = useCallback(async (code: string, page: number) => {
    setOpsLoading(true);
    try {
      const res = await attendanceApi.accounts.ops(code, { page, pageSize: OPS_PAGE_SIZE });
      setOpsRows(res.items || []);
      setOpsTotal(res.total || 0);
    } catch (e) {
      message.error(errText(e, '加载操作记录失败'));
    } finally {
      setOpsLoading(false);
    }
  }, [message]);

  const openOps = (row: KqAccountInfo) => {
    setOpsAccount(row);
    setOpsPage(1);
    setOpsOpen(true);
    void loadOps(row.accountCode, 1);
  };

  const latestRow = useMemo(() => [...accounts].sort((a, b) => (a.idKey || 0) - (b.idKey || 0)).slice(-1)[0], [accounts]);
  const activeExists = accounts.some((a) => a.accountFlag === 0);

  const columns: ColumnsType<KqAccountInfo> = [
    {
      title: '代号',
      dataIndex: 'accountCode',
      width: 100,
      render: (v) => <span className="att-code">{v}</span>,
    },
    { title: '名称', dataIndex: 'accountName', width: 180, ellipsis: true },
    { title: '起始日期', dataIndex: 'dateBgn', width: 112, render: (v) => v || '-' },
    {
      title: '终止日期',
      dataIndex: 'dateEnd',
      width: 112,
      render: (v, row) => (row.accountFlag === 0 ? <span style={{ color: '#999' }}>未结转</span> : v || '-'),
    },
    {
      title: '状态',
      dataIndex: 'accountFlag',
      width: 96,
      render: (v, row) => (
        <Space size={4}>
          <Tag color={flagColor(v)}>{row.flagText}</Tag>
          {getKqAccount() === row.accountCode ? <Tag color="blue">已选</Tag> : null}
        </Space>
      ),
    },
    { title: '建账时间', dataIndex: 'accountDate', width: 160, render: (v) => formatDateTime(v) },
    { title: '最后操作人', dataIndex: 'userNo', width: 100, render: (v) => v || '-' },
    { title: '备注', dataIndex: 'remark', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 280,
      render: (_, row) => {
        const isLast = latestRow?.accountCode === row.accountCode;
        return (
          <Space size={0} wrap onClick={(e) => e.stopPropagation()}>
            <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => openDetail(row)}>
              详情
            </Button>
            <Tooltip title={getKqAccount() === row.accountCode ? '已选择该账套' : '设为当前账套（仅前端请求上下文，不写库）'}>
              <Button type="link" size="small" icon={<CheckCircleOutlined />} disabled={getKqAccount() === row.accountCode} onClick={() => selectAccount(row.accountCode)}>
                选择
              </Button>
            </Tooltip>
            {row.accountFlag === 0 ? (
              <Button type="link" size="small" icon={<SwapRightOutlined />} onClick={() => void openForward(row)}>
                结转
              </Button>
            ) : null}
            {row.accountFlag === 1 ? (
              <Tooltip title={!isLast ? '只能转入账套列表中最后一条' : activeExists ? '把历史数据回搬到活动表并置为已转入' : '当前没有活动账套，无法回写起始日期'}>
                <Button type="link" size="small" icon={<RollbackOutlined />} disabled={!isLast || !activeExists} onClick={() => void openCarryIn(row)}>
                  转入
                </Button>
              </Tooltip>
            ) : null}
            {row.accountFlag === 1 ? (
              <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => openDelete(row)}>
                删除
              </Button>
            ) : null}
          </Space>
        );
      },
    },
  ];

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="账套管理"
        description={'考勤数据的期间容器，决定进入考勤管理后的读写范围。\n结转/转入/删除为高风险操作，执行前请确认 CS 端考勤子系统已退出；历史账套仅可只读查看。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void reload()} loading={loading}>
              刷新
            </Button>
            <Button icon={<SearchOutlined />} disabled={!detailCode} onClick={() => detailCode && openOps(accounts.find((a) => a.accountCode === detailCode) || { accountCode: detailCode } as KqAccountInfo)}>
              操作记录
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新建账套
            </Button>
          </Space>
        }
      />

      {selectedAccount ? (
        <KqAccountBar
          accounts={accounts}
          value={selectedAccount.accountCode}
          onChange={(code) => {
            setKqAccount(code);
            setSelected(code);
          }}
        />
      ) : (
        <Alert
          type="info"
          showIcon
          message="尚未选择账套"
          description="可在表格中点击“选择”设定当前账套；未选择时无法进入考勤规则、人员、班次、排班等页面。"
        />
      )}
      {!activeExists && accounts.length > 0 ? (
        <Alert type="warning" showIcon message="当前无活动账套（Account_Flag=0）" description="请对最后一个已结转账套执行“转入”，或检查账套状态后再办理结转/新建。" />
      ) : null}
      {error ? <Alert type="error" showIcon message={error} /> : null}

      <div className="att-card">
        <Table<KqAccountInfo>
          rowKey="accountCode"
          size="middle"
          loading={loading}
          dataSource={accounts}
          columns={columns}
          pagination={false}
          scroll={{ x: 1240 }}
          rowClassName={(row) => (detailCode === row.accountCode ? 'ant-table-row-selected' : '')}
          onRow={(row) => ({ onClick: () => openDetail(row), style: { cursor: 'pointer' } })}
          locale={{ emptyText: <Empty description="尚未创建账套，请先新建" /> }}
        />
      </div>

      {/* 详情抽屉 */}
      <Drawer
        title={detailCode ? `账套详情 · ${detailCode}` : '账套详情'}
        width={640}
        open={Boolean(detailCode)}
        onClose={() => {
          setDetailCode(null);
          setDetail(null);
        }}
      >
        {detailLoading && !detail ? (
          <div style={{ padding: 40, textAlign: 'center' }}>加载中…</div>
        ) : detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="账套代号">{detail.account?.accountCode}</Descriptions.Item>
              <Descriptions.Item label="账套名称">{detail.account?.accountName}</Descriptions.Item>
              <Descriptions.Item label="起始日期">{detail.account?.dateBgn || '-'}</Descriptions.Item>
              <Descriptions.Item label="终止日期">{detail.account?.accountFlag === 0 ? '未结转' : detail.account?.dateEnd || '-'}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={flagColor(detail.account?.accountFlag)}>{detail.account?.flagText}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="建账时间">{formatDateTime(detail.account?.accountDate)}</Descriptions.Item>
              <Descriptions.Item label="最后操作人">{detail.account?.userNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="更新时间">{formatDateTime(detail.account?.updateDate)}</Descriptions.Item>
              <Descriptions.Item label="备注" span={2}>{detail.account?.remark || '-'}</Descriptions.Item>
            </Descriptions>
            <div>
              <div className="att-panel-title">
                <span>结转表清单（{detail.transferTables?.length || 0} 张）</span>
                <Button type="link" size="small" onClick={() => openOps(detail.account)}>查看全部操作记录</Button>
              </div>
              <Table<any>
                size="small"
                rowKey="tableName"
                pagination={false}
                dataSource={detail.transferTables || []}
                columns={[
                  { title: '顺序', dataIndex: 'transferIndex', width: 60 },
                  { title: '表名', dataIndex: 'tableName' },
                  { title: '日期字段', dataIndex: 'dateField' },
                  { title: '删除顺序', dataIndex: 'deleteIndex', width: 80 },
                ]}
              />
            </div>
            <div>
              <div className="att-panel-title">最近操作记录（最多 20 条）</div>
              <Table<any>
                size="small"
                rowKey="idKey"
                pagination={false}
                dataSource={detail.account?.ops || []}
                locale={{ emptyText: '暂无操作记录' }}
                columns={[
                  { title: '时间', dataIndex: 'opTime', width: 150 },
                  { title: '类型', dataIndex: 'opTypeText', width: 82 },
                  { title: '步骤', dataIndex: 'step', width: 54 },
                  { title: '表/行数', key: 'tbl', width: 150, render: (_, r) => `${r.tableName || '-'} / ${r.rowCount ?? 0}` },
                  { title: '结果', dataIndex: 'resultText', width: 72, render: (v, r) => <Tag color={r.result === 0 ? 'green' : r.result === 1 ? 'red' : 'processing'}>{v}</Tag> },
                  { title: '消息', dataIndex: 'message', ellipsis: true },
                ]}
              />
            </div>
          </Space>
        ) : (
          <Empty description="请选择账套查看详情" />
        )}
      </Drawer>

      {/* 新建弹窗 */}
      <Modal
        title="新建账套"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submitCreate()}
        confirmLoading={creating}
        okText="保存"
        destroyOnClose
      >
        {activeExists ? (
          <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="已存在未结转账套" description="同一时刻只允许一个活动账套；如确需新建，请先对当前账套办理结转（或使用结转向导自动生成新账套）。" />
        ) : null}
        <Form form={createForm} layout="vertical">
          <Form.Item name="AccountCode" label="账套代号" rules={[{ required: true, message: '请输入账套代号' }, { pattern: /^\d{1,10}$/, message: '仅允许数字，最长 10 位' }]}>
            <Input maxLength={10} placeholder="默认 yyyyMM，如 202612" />
          </Form.Item>
          <Form.Item name="AccountName" label="账套名称" rules={[{ required: true, message: '请输入账套名称' }]}>
            <Input maxLength={20} showCount placeholder="默认 yyyy年M月账套" />
          </Form.Item>
          <Form.Item name="DateBgn" label="启用日期" rules={[{ required: true, message: '请选择启用日期' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={(d) => d && d.isAfter(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="Remark" label="备注">
            <Input.TextArea rows={2} maxLength={50} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 结转向导 */}
      <Modal
        title={`账套结转向导${forwardAccount ? ` · ${forwardAccount.accountCode} ${forwardAccount.accountName}` : ''}`}
        open={forwardOpen}
        width={860}
        onCancel={() => !forwardBusy && setForwardOpen(false)}
        maskClosable={false}
        footer={
          forwardStep === 3 ? (
            <Space>
              {resumeStep !== null && !forwardResult ? (
                <Button type="primary" danger loading={forwardBusy} onClick={() => void executeForward(resumeStep)}>
                  从失败表续做
                </Button>
              ) : null}
              <Button onClick={() => setForwardOpen(false)}>{forwardResult ? '完成' : '关闭'}</Button>
            </Space>
          ) : (
            <Space>
              <Button onClick={() => setForwardOpen(false)} disabled={forwardBusy}>取消</Button>
              {forwardStep > 0 ? <Button onClick={() => setForwardStep(forwardStep - 1)} disabled={forwardBusy}>上一步</Button> : null}
              {forwardStep < 2 ? (
                <Button type="primary" loading={forwardBusy} disabled={forwardStep === 0 && !forwardPreview?.gatePassed} onClick={() => void forwardNext()}>
                  下一步
                </Button>
              ) : forwardStep === 2 ? (
                <Button
                  type="primary"
                  danger
                  loading={forwardBusy}
                  disabled={!forwardPreview?.__confirmed || String(forwardPreview?.__confirmCode || '').trim().toUpperCase() !== String(forwardAccount?.accountCode || '').toUpperCase()}
                  onClick={() => void executeForward(null)}
                >
                  执行结转
                </Button>
              ) : null}
            </Space>
          )
        }
      >
        <Steps current={forwardStep} size="small" style={{ marginBottom: 18 }} items={[{ title: '校验' }, { title: '新账套信息' }, { title: '确认执行' }, { title: '结果' }]} />

        {forwardStep === 0 ? (
          forwardBusy && !forwardPreview ? (
            <div style={{ padding: 32, textAlign: 'center' }}>正在预演结转范围与各表行数…</div>
          ) : forwardError ? (
            <Alert type="error" showIcon message="预演未通过" description={forwardError} />
          ) : forwardPreview ? (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {forwardPreview.gatePassed ? (
                <Alert type="success" showIcon message="结转门槛校验通过" description={`最后月报处理日 ${forwardPreview.lastMonthlyDate || '空'}，晚于账套起始日；原账套区间 ${forwardPreview.account?.dateBgn} ~ ${forwardPreview.dateEnd}。`} />
              ) : (
                <Alert type="error" showIcon message="尚未结算该账套的考勤月报表，不能结转" description={forwardPreview.gateMessage} />
              )}
              <Alert type="info" showIcon message="按表分段提交，可断点续做" description="每张表一个独立事务，全部表完成后再切换账套状态；任一表失败会保留已完成进度，向导最后一步可“从失败表续做”。" />
              <Table<any>
                size="small"
                rowKey="tableName"
                pagination={false}
                dataSource={(forwardPreview.tables || []) as any[]}
                columns={[
                  { title: '顺序', dataIndex: 'transferIndex', width: 60 },
                  { title: '业务表', dataIndex: 'tableName', width: 190 },
                  { title: '搬出区间', key: 'range', render: (_, r) => (r.dateField === 'Account_Code' ? `按账套代号 ${r.rangeBgn}` : `${r.rangeBgn} ~ ${r.rangeEnd}`) },
                  { title: '活动表行数', dataIndex: 'rowCount', width: 110, align: 'right', render: (v) => Number(v || 0).toLocaleString() },
                  { title: '历史表已有', dataIndex: 'historyRowCount', width: 100, align: 'right', render: (v) => Number(v || 0).toLocaleString() },
                ]}
                footer={() => <b>预计搬迁 {Number(forwardPreview.totalRows || 0).toLocaleString()} 行（共 {forwardPreview.tables?.length || 0} 张表）</b>}
              />
            </Space>
          ) : null
        ) : null}

        {forwardStep === 1 ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {forwardPreview?.hasCarriedInAccount ? (
              <Alert type="warning" showIcon message="存在已被转入的账套" description="按 CS 规则，结转时会把所有 Account_Flag=2 的账套置为已结转，并复用当前 Account_Flag=0 的账套行填写下方新账套信息；新代号不得与既有账套重复。" />
            ) : null}
            <Form form={forwardForm} layout="vertical">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Form.Item name="NewAccountCode" label="新账套代号" rules={[{ required: true, message: '请输入新账套代号' }, { pattern: /^\d{1,10}$/, message: '仅允许数字，最长 10 位' }]}>
                  <Input maxLength={10} />
                </Form.Item>
                <Form.Item name="NewAccountName" label="新账套名称" rules={[{ required: true, message: '请输入新账套名称' }]}>
                  <Input maxLength={20} />
                </Form.Item>
                <Form.Item name="DateEnd" label="原账套终止日期" extra={`按 CS 口径固定取最后月报处理日 ${forwardPreview?.lastMonthlyDate || '-'}，不可修改；原始刷卡与补卡数据少转出一天`}>
                  <DatePicker style={{ width: '100%' }} disabled />
                </Form.Item>
                <Form.Item name="NewDateBgn" label="新账套起始日期" extra="按 CS 口径自动等于终止日期 + 1，不可修改">
                  <DatePicker style={{ width: '100%' }} disabled />
                </Form.Item>
              </div>
              <Form.Item name="Remark" label="新账套备注">
                <Input.TextArea rows={2} maxLength={50} />
              </Form.Item>
            </Form>
          </Space>
        ) : null}

        {forwardStep === 2 && forwardPreview ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="高风险操作：结转将搬空当前活动表并新建账套"
              description={
                <div>
                  原账套 <b>{forwardAccount?.accountCode}</b>（{forwardAccount?.accountName}）区间 {forwardAccount?.dateBgn} ~ <b>{forwardPreview.dateEnd}</b> 的 {forwardPreview.tables?.length || 0} 张业务表数据将搬入 History，共约 <b>{Number(forwardPreview.totalRows || 0).toLocaleString()}</b> 行；完成后原账套置为“已结转”，新账套 <b>{forwardPreview.suggestedNewAccountCode}</b>（{forwardPreview.suggestedNewAccountName}）自 {forwardPreview.newDateBgn} 起生效。
                </div>
              }
            />
            <Alert type="error" showIcon message="执行前必须确认 CS 端考勤子系统已退出" description="BS 无法检测 CS 会话；如 CS 端同时操作，可能与结转互相覆盖。请关闭 CS 考勤子系统（Attendance.exe）并确保无人正在使用后再继续。" />
            <Checkbox checked={forwardPreview.__confirmed || false} onChange={(e) => setForwardPreview({ ...forwardPreview, __confirmed: e.target.checked })}>
              我已确认 CS 端考勤子系统已退出，且无其他管理员正在执行账套操作
            </Checkbox>
            <Input
              placeholder={`请输入原账套代号 ${forwardAccount?.accountCode || ''} 以确认执行`}
              value={forwardPreview.__confirmCode || ''}
              onChange={(e) => setForwardPreview({ ...forwardPreview, __confirmCode: e.target.value })}
              style={{ maxWidth: 360 }}
            />
          </Space>
        ) : null}

        {forwardStep === 3 ? (
          forwardResult ? (
            <Result
              status="success"
              title="账套结转完成"
              subTitle={`新账套 ${forwardResult.newAccountCode} ${forwardResult.newAccountName} 已生效，起始日期 ${forwardResult.newDateBgn}。`}
              extra={
                <Table<any>
                  size="small"
                  rowKey="tableName"
                  pagination={false}
                  style={{ textAlign: 'left' }}
                  dataSource={(forwardResult.tables || []) as any[]}
                  columns={[
                    { title: '顺序', dataIndex: 'transferIndex', width: 60 },
                    { title: '业务表', dataIndex: 'tableName' },
                    { title: '处理行数', dataIndex: 'rowCount', align: 'right', render: (v) => Number(v || 0).toLocaleString() },
                    { title: '状态', dataIndex: 'status', render: (v) => (v === 'skipped' ? <Tag>已完成·跳过</Tag> : <Tag color="green">已搬迁</Tag>) },
                  ]}
                />
              }
            />
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Alert type="error" showIcon message="账套结转未完成" description={forwardError || '未知错误'} />
              {resumeStep !== null ? (
                <Alert
                  type="info"
                  showIcon
                  message={`检测到失败记录，可从上一步（Step=${resumeStep}）续做`}
                  description="续做会跳过已完成的表，只处理失败表及之后的表；账套行切换未完成时不会产生重复账套。"
                />
              ) : (
                <Alert type="warning" showIcon message="未定位到可续做的失败步骤" description="请先关闭向导并查看“操作记录”，确认失败表后再重新发起结转。" />
              )}
            </Space>
          )
        ) : null}
      </Modal>

      {/* 转入弹窗 */}
      <Modal
        title={`账套转入预演${carryInAccount ? ` · ${carryInAccount.accountCode}` : ''}`}
        open={carryInOpen}
        width={820}
        onCancel={() => !carryInBusy && setCarryInOpen(false)}
        maskClosable={false}
        footer={
          <Space>
            <Button onClick={() => setCarryInOpen(false)} disabled={carryInBusy}>取消</Button>
            <Button type="primary" danger loading={carryInBusy} disabled={!carryInPreview?.canCarryIn || !carryInConfirm} onClick={() => void executeCarryIn()}>
              确认转入
            </Button>
          </Space>
        }
      >
        {carryInBusy && !carryInPreview ? (
          <div style={{ padding: 32, textAlign: 'center' }}>正在预演转入范围…</div>
        ) : carryInError && !carryInPreview ? (
          <Alert type="error" showIcon message="预演失败" description={carryInError} />
        ) : carryInPreview ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {carryInPreview.canCarryIn ? (
              <Alert type="success" showIcon message="满足转入前置条件" description={`目标账套是列表最后一条、状态为已结转；回搬后该账套置为“已转入”，当前活动账套 ${carryInPreview.activeAccountCode} 的起始日期将由 ${carryInPreview.activeDateBgnBefore} 回写为 ${carryInPreview.activeDateBgnAfter}。`} />
            ) : (
              <Alert type="error" showIcon message="不满足转入条件" description={<ul style={{ margin: 0, paddingLeft: 18 }}>{(carryInPreview.reasons || []).map((r: string) => <li key={r}>{r}</li>)}</ul>} />
            )}
            <Alert type="warning" showIcon message="CS 端考勤子系统必须已退出" description="转入会把 History 中该账套区间数据回搬到活动表，并删除 History 中对应数据。" />
            <Table<any>
              size="small"
              rowKey="tableName"
              pagination={false}
              dataSource={(carryInPreview.tables || []) as any[]}
              columns={[
                { title: '顺序', dataIndex: 'transferIndex', width: 60 },
                { title: '业务表', dataIndex: 'tableName', width: 190 },
                { title: '回搬区间', key: 'range', render: (_, r) => (r.dateField === 'Account_Code' ? `按账套代号 ${r.rangeBgn}` : `${r.rangeBgn} ~ ${r.rangeEnd}`) },
                { title: '历史表行数', dataIndex: 'rowCount', width: 120, align: 'right', render: (v) => Number(v || 0).toLocaleString() },
              ]}
              footer={() => <b>预计回搬 {Number(carryInPreview.totalRows || 0).toLocaleString()} 行</b>}
            />
            {carryInError ? <Alert type="error" showIcon message="转入执行失败" description={carryInError} /> : null}
            <Checkbox checked={carryInConfirm} onChange={(e) => setCarryInConfirm(e.target.checked)} disabled={!carryInPreview.canCarryIn}>
              我已确认 CS 端考勤子系统（Attendance.exe）已退出
            </Checkbox>
          </Space>
        ) : null}
      </Modal>

      {/* 删除弹窗 */}
      <Modal
        title={`删除已结转账套${deleteAccount ? ` · ${deleteAccount.accountCode}` : ''}`}
        open={deleteOpen}
        onCancel={() => !deleting && setDeleteOpen(false)}
        onOk={() => void executeDelete()}
        okText="确认删除"
        okButtonProps={{ danger: true, disabled: deleteConfirmText.trim().toUpperCase() !== (deleteAccount?.accountCode || '').toUpperCase() }}
        confirmLoading={deleting}
        width={620}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="error"
            showIcon
            message="不可逆操作：将删除该账套全部历史数据"
            description={
              <div>
                账套 <b>{deleteAccount?.accountCode} {deleteAccount?.accountName}</b>（区间 {deleteAccount?.dateBgn} ~ {deleteAccount?.dateEnd}）在 History 表中的所有业务数据（13 张表，按 Delete_Index 顺序）与账套记录会在同一事务中删除，且无法恢复。
                {getKqAccount() === deleteAccount?.accountCode ? ' 该账套正是当前请求账套，不能删除。' : ''}
              </div>
            }
          />
          <div>
            <div style={{ marginBottom: 6 }}>请输入账套代号 <b>{deleteAccount?.accountCode}</b> 以确认：</div>
            <Input value={deleteConfirmText} onChange={(e) => setDeleteConfirmText(e.target.value)} placeholder="输入账套代号" onPressEnter={() => void executeDelete()} />
          </div>
        </Space>
      </Modal>

      {/* 操作记录独立抽屉 */}
      <Drawer title={`操作记录 · ${opsAccount?.accountCode || ''}`} width={860} open={opsOpen} onClose={() => setOpsOpen(false)}>
        <Table
          size="small"
          rowKey="idKey"
          loading={opsLoading}
          dataSource={opsRows}
          pagination={{ current: opsPage, pageSize: OPS_PAGE_SIZE, total: opsTotal, onChange: (p) => { setOpsPage(p); if (opsAccount) void loadOps(opsAccount.accountCode, p); } }}
          columns={[
            { title: '时间', dataIndex: 'opTime', width: 150 },
            { title: '操作类型', dataIndex: 'opTypeText', width: 86 },
            { title: '执行人', dataIndex: 'operator', width: 80 },
            { title: '步骤', dataIndex: 'step', width: 54 },
            { title: '表名', dataIndex: 'tableName', width: 150, render: (v) => v || '-' },
            { title: '行数', dataIndex: 'rowCount', width: 80, align: 'right' },
            { title: '结果', dataIndex: 'result', width: 80, render: (v, r) => <Tag color={v === 0 ? 'green' : v === 1 ? 'red' : 'processing'}>{r.resultText}</Tag> },
            { title: '消息', dataIndex: 'message', ellipsis: true },
          ]}
          expandable={{
            expandedRowRender: (row) => <Typography.Text type="secondary">{row.message || '无更多信息'}</Typography.Text>,
          }}
        />
      </Drawer>
    </div>
  );
}
