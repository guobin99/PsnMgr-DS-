import { useCallback, useEffect, useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Form, Input, Radio, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import { usePermission } from '@/hooks/usePermission';
import {
  ADJUST_STATUS_LABEL,
  applyAdjust,
  decideAdjust,
  executeAdjust,
  fetchAdjustOrders,
  fetchArrears,
  previewAdjust,
  previewAdjustByCard,
  type AdjustBasis,
  type BalanceAdjustOrder,
  type BalanceAdjustPreview,
  type BalanceArrearsRow,
} from '@/services/balanceAdjust';
import { fetchReaderOptions, type CardVerifyResponse, verifyCardForWrite } from '@/services/cardReaderApi';
import { newRequestNo } from './accountShared';
import { FundPersonAside } from './fundShared';

const { Text } = Typography;

const REASON_OPTIONS = [
  { label: '写卡成功但记账失败', value: '写卡成功但记账失败' },
  { label: '库内余额被扣穿', value: '库内余额被扣穿' },
  { label: '卡片为旧值', value: '卡片为旧值' },
  { label: '其它', value: '其它' },
];

function money(v?: number | null) {
  return Number(v ?? 0).toFixed(2);
}

/**
 * 余额校准：支持以库为准（Card_Balance）与以卡为准（读卡实读）两种基准，操作员现场选择。
 * 校准须双人复核，Admin（账号 Admin 或 Administrators 角色）可同时作为提交人和复核人；同一人员同时只允许一张待处理校准单。以库为准时库内为负则卡写 0、差额挂账，后续充值优先冲抵（BS_BalanceArrears）；
 * 以卡为准时把库内对齐到卡内实读并结清挂账，免写卡。
 */
export default function BalanceAdjustPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const [form] = Form.useForm<{ reason: string; remark: string }>();
  const [tab, setTab] = useState('apply');

  const [personId, setPersonId] = useState<number | undefined>();
  const [cardNo, setCardNo] = useState('');
  const [preview, setPreview] = useState<BalanceAdjustPreview | null>(null);
  const [cardWritten, setCardWritten] = useState(false);
  const [requireWritten, setRequireWritten] = useState(true);
  const [basis, setBasis] = useState<AdjustBasis>('CARD_BALANCE');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestNo, setRequestNo] = useState('');

  const [orders, setOrders] = useState<BalanceAdjustOrder[]>([]);
  const [arrears, setArrears] = useState<BalanceArrearsRow[]>([]);
  const [listLoading, setListLoading] = useState(false);

  const canCreate = has('card:adjust:create');
  const canApprove = has('card:adjust:approve');

  useEffect(() => {
    fetchReaderOptions().then((opt) => setRequireWritten(opt.requireCardWritten !== false)).catch(() => undefined);
  }, []);

  const loadLists = useCallback(() => {
    setListLoading(true);
    Promise.all([fetchAdjustOrders({ pageSize: 100 }), fetchArrears()])
      .then(([o, a]) => {
        setOrders(o.items ?? []);
        setArrears(a ?? []);
      })
      .catch(() => undefined)
      .finally(() => setListLoading(false));
  }, []);

  useEffect(() => { loadLists(); }, [loadLists]);

  const resetApply = () => {
    setCardNo('');
    setPreview(null);
    setCardWritten(false);
    setRequestNo('');
    form.resetFields();
  };

  const runPreview = useCallback(
    async (pid: number, no: string, read?: number, payload?: boolean, useBasis?: AdjustBasis) => {
      setLoading(true);
      try {
        const b = useBasis ?? basis;
        const data = payload
          ? await previewAdjustByCard({ personId: pid, cardNo: no, cardRead: read, basis: b })
          : await previewAdjust(pid, read, b);
        setPreview(data);
        if (data.requireWritten != null) setRequireWritten(data.requireWritten);
      } catch (e) {
        message.error(e instanceof Error ? e.message : '试算失败');
        setPreview(null);
      } finally {
        setLoading(false);
      }
    },
    [message, basis],
  );

  // 切换基准：重算试算结果，写卡状态作废
  const changeBasis = (b: AdjustBasis) => {
    setBasis(b);
    setCardWritten(false);
    if (personId) runPreview(personId, cardNo, preview?.cardRead, Boolean(cardNo), b);
  };

  const handlePerson = (pid?: number, no?: string) => {
    setPersonId(pid);
    setCardNo(no ?? '');
    setPreview(null);
    setCardWritten(false);
    setRequestNo(newRequestNo());
    if (pid) runPreview(pid, no ?? '', undefined);
  };

  const handleReadCard = async (readCardNo?: string, realRead?: number) => {
    const text = (readCardNo ?? '').trim();
    if (!text) {
      if (personId) await runPreview(personId, cardNo, undefined);
      else message.warning('请输入卡号或从左侧选择人员');
      return;
    }
    setLoading(true);
    try {
      const verify: CardVerifyResponse = await verifyCardForWrite({ cardNo: text, scene: 'READ' });
      if (verify.personId) {
        setPersonId(verify.personId);
        setCardNo(verify.cardNo);
        setRequestNo(newRequestNo());
        // 卡内实读值优先用读卡器读到的值，否则按 0 试算（写卡后以回读为准）
        await runPreview(verify.personId, verify.cardNo, realRead, true);
        if (Number(verify.arrearsFund ?? 0) > 0) message.info(`该卡存在未结清挂账 ¥${money(verify.arrearsFund)}`);
      } else {
        message.warning(verify.reason ?? '卡号未在系统中登记');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : '读卡失败');
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    if (!personId || !preview) return message.warning('请先读卡并试算');
    const needWrite = basis === 'CARD_BALANCE' && requireWritten;
    if (needWrite && !cardWritten) return message.warning('请先把余额写入卡内并回读校验');
    if (basis === 'CARD_READ' && Number(preview.cardRead ?? 0) <= 0)
      return message.warning('未读到有效的卡内余额，不能以卡为准');
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    setSubmitting(true);
    try {
      const res = await applyAdjust({
        personId,
        cardNo,
        cardRead: preview.cardRead,
        basis,
        reason: values.reason,
        requestNo,
      });
      if (!res.idempotent) message.success(res.message ?? '校准申请已提交');
      else message.info('该申请已提交，无需重复操作');
      resetApply();
      loadLists();
      setTab('orders');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const decide = async (order: BalanceAdjustOrder, approved: boolean) => {
    let approveRemark = '';
    if (!approved) {
      await new Promise<void>((resolve) => {
        modal.confirm({
          title: '驳回校准申请',
          content: (
            <Input.TextArea
              rows={3}
              placeholder="请填写驳回原因"
              onChange={(e) => { approveRemark = e.target.value; }}
            />
          ),
          okText: '确认驳回',
          cancelText: '取消',
          onOk: () => resolve(),
          onCancel: () => resolve(),
        });
      });
      if (!approveRemark.trim()) return message.warning('驳回必须填写原因');
    }
    try {
      const res = await decideAdjust(order.idKey, { approved, approveRemark });
      message.success(res.message ?? '已处理');
      loadLists();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '处理失败');
    }
  };

  const doExecute = async (order: BalanceAdjustOrder) => {
    try {
      const res = await executeAdjust(order.idKey, { cardWritten: true });
      if (res.idempotent) message.info('该校准已执行');
      else message.success(res.message ?? '校准执行完成');
      loadLists();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '执行失败');
    }
  };

  const applyTab = (
    <div className="fund-page" style={{ display: 'flex', gap: 16 }}>
      <aside style={{ width: 280, flexShrink: 0 }}>
        <FundPersonAside
          onReadCard={handleReadCard}
          loading={loading}
          activePersonId={personId}
          onSelectPerson={(pid) => handlePerson(pid)}
          onScanCard={(card) => {
            if (!card.cardNo) {
              message.warning('这是一张空白卡，卡内还没有卡号');
              return;
            }
            handleReadCard(card.cardNo, Number(card.mainBalance ?? 0));
          }}
          checkBalanceMismatch
          hint="读卡成功后人员选择被锁定，防止读卡与人员错配"
        />
      </aside>
      <div style={{ flex: 1, minWidth: 0 }}>
        {preview ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Card size="small" title="校准基准（现场选择）">
              <Radio.Group value={basis} onChange={(e) => changeBasis(e.target.value as AdjustBasis)}>
                <Radio value="CARD_BALANCE">以库为准 · 把卡对齐到库内余额</Radio>
                <Radio value="CARD_READ">以卡为准 · 把库内对齐到卡内实读</Radio>
              </Radio.Group>
            </Card>
            <Alert
              type={!preview.canWrite ? 'error' : basis === 'CARD_READ' ? 'warning' : preview.needsArrears ? 'warning' : 'info'}
              showIcon
              message={
                !preview.canWrite
                  ? preview.reason
                  : basis === 'CARD_READ'
                    ? '以卡为准：库内将对齐到卡内实读，已有挂账一并结清（免写卡）'
                    : preview.needsArrears
                      ? '库内余额为负，卡内将写 0，差额挂账'
                      : '以库为准：三方余额对照'
              }
              description={
                preview.canWrite
                  ? basis === 'CARD_READ'
                    ? `库内由 ¥${money(preview.cardBalance)} 调整为 ¥${money(preview.targetBalance)}，差额 ¥${money(preview.adjustAmount)}${preview.settleArrears > 0 ? `，结清挂账 ¥${money(preview.settleArrears)}` : ''}。请确认卡内余额真实无误后提交复核。`
                    : '理论余额以库内 Card_Balance 为准；确认无误后写卡并提交复核。'
                  : undefined
              }
            />
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="人员">{preview.personName ?? '-'}（{preview.personNo ?? '-'}）</Descriptions.Item>
              <Descriptions.Item label="卡号">{preview.cardNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="卡内实读">¥{money(preview.cardRead)}</Descriptions.Item>
              <Descriptions.Item label="系统卡上快照">¥{money(preview.icBalance)}</Descriptions.Item>
              <Descriptions.Item label="库内余额">¥{money(preview.cardBalance)}</Descriptions.Item>
              <Descriptions.Item label={basis === 'CARD_READ' ? '库内目标值' : '本次写卡值'}>
                ¥{money(basis === 'CARD_READ' ? preview.targetBalance : preview.writeBalance)}
              </Descriptions.Item>
              {basis === 'CARD_READ' && (
                <Descriptions.Item label="库内调整额" span={2}>¥{money(preview.adjustAmount)}</Descriptions.Item>
              )}
              {basis === 'CARD_BALANCE' && preview.existingArrears > 0 && (
                <Descriptions.Item label="已有未结清挂账" span={2}>¥{money(preview.existingArrears)}</Descriptions.Item>
              )}
              {basis === 'CARD_READ' && preview.settleArrears > 0 && (
                <Descriptions.Item label="本次结清挂账" span={2}>¥{money(preview.settleArrears)}</Descriptions.Item>
              )}
              {basis === 'CARD_BALANCE' && preview.needsArrears && (
                <Descriptions.Item label="本次挂账" span={2}>¥{money(preview.arrearsFund)}</Descriptions.Item>
              )}
            </Descriptions>
            {basis === 'CARD_BALANCE' && preview.isIcCard && preview.canWrite ? (
              <WriteCardButton
                block
                scene="BALANCE_ADJUST"
                personId={personId}
                requestNo={requestNo}
                expectCardNo={cardNo}
                payload={() => ({
                  cardNo,
                  mainBalance: preview.writeBalance,
                  smallBalance: preview.smallBalance,
                })}
                onWritten={(r) => setCardWritten(r.ok === true)}
              />
            ) : null}
            {basis === 'CARD_BALANCE' && cardWritten ? <Alert type="success" showIcon message="卡内余额已写入并回读校验" /> : null}
            <Form form={form} layout="vertical">
              <Form.Item name="reason" label="校准原因" rules={[{ required: true, message: '请选择校准原因' }]}>
                <Select options={REASON_OPTIONS} placeholder="请选择校准原因" />
              </Form.Item>
              <Form.Item name="remark" label="备注">
                <Input.TextArea rows={2} placeholder="补充说明（选填）" />
              </Form.Item>
            </Form>
            <Button type="primary" block loading={submitting} disabled={!canCreate} onClick={submit}>
              提交校准申请（待复核，Admin 可自审）
            </Button>
          </Space>
        ) : (
          <Card size="small"><Typography.Text type="secondary">左侧读卡或选择人员后显示三方余额对照</Typography.Text></Card>
        )}
      </div>
    </div>
  );

  const orderColumns = [
    { title: '流水号', dataIndex: 'idKey', width: 90 },
    { title: '人员', key: 'person', render: (_: unknown, r: BalanceAdjustOrder) => `#${r.personId}` },
    {
      title: '基准', dataIndex: 'basis', width: 96,
      render: (v: string) => <Tag color={v === 'CARD_READ' ? 'purple' : 'blue'}>{v === 'CARD_READ' ? '以卡为准' : '以库为准'}</Tag>,
    },
    { title: '卡内实读', dataIndex: 'cardRead', render: (v: number) => `¥${money(v)}` },
    { title: '库内基准', dataIndex: 'cardBalance', render: (v: number) => `¥${money(v)}` },
    { title: '写卡值', dataIndex: 'writeBalance', render: (v: number) => `¥${money(v)}` },
    { title: '挂账', dataIndex: 'arrearsFund', render: (v: number) => (v > 0 ? `¥${money(v)}` : '-') },
    { title: '原因', dataIndex: 'reason' },
    {
      title: '状态', dataIndex: 'status', width: 90,
      render: (v: number) => <Tag color={v === 2 ? 'green' : v === 3 ? 'red' : v === 1 ? 'blue' : 'gold'}>{ADJUST_STATUS_LABEL[v] ?? v}</Tag>,
    },
    { title: '提交人', dataIndex: 'applyUser' },
    { title: '复核人', dataIndex: 'approveUser' },
    {
      title: '操作', key: 'op', width: 160,
      render: (_: unknown, r: BalanceAdjustOrder) => (
        <Space size={4}>
          {r.status === 0 && canApprove ? (
            <>
              <Button size="small" type="link" onClick={() => decide(r, true)}>通过</Button>
              <Button size="small" type="link" danger onClick={() => decide(r, false)}>驳回</Button>
            </>
          ) : null}
          {r.status === 1 && canCreate ? (
            <Button size="small" type="link" onClick={() => doExecute(r)}>执行校准</Button>
          ) : null}
        </Space>
      ),
    },
  ];

  const arrearsColumns = [
    { title: '挂账号', dataIndex: 'idKey', width: 90 },
    { title: '人员', dataIndex: 'personId', width: 90 },
    { title: '卡号', dataIndex: 'cardNo' },
    { title: '挂账本金', dataIndex: 'arrearsFund', render: (v: number) => `¥${money(v)}` },
    { title: '已冲抵', dataIndex: 'settledFund', render: (v: number) => `¥${money(v)}` },
    {
      title: '未结清', dataIndex: 'balanceFund',
      render: (v: number) => <Text type={v > 0 ? 'danger' : undefined}>¥{money(v)}</Text>,
    },
    {
      title: '状态', dataIndex: 'status', width: 90,
      render: (v: number) => <Tag color={v === 0 ? 'gold' : 'green'}>{v === 0 ? '未结清' : '已结清'}</Tag>,
    },
    { title: '原因', dataIndex: 'reason' },
    { title: '提交人', dataIndex: 'opUser' },
    { title: '提交时间', dataIndex: 'opTime' },
    { title: '结清时间', dataIndex: 'settleTime' },
  ];

  const ordersTab = (
    <Card size="small" extra={<Button size="small" icon={<ReloadOutlined />} onClick={loadLists}>刷新</Button>}>
      <Table<BalanceAdjustOrder>
        rowKey="idKey" size="small" dataSource={orders} columns={orderColumns}
        loading={listLoading} pagination={false} scroll={{ x: 1100 }}
        locale={{ emptyText: '暂无校准单' }}
      />
    </Card>
  );

  const arrearsTab = (
    <Card size="small" extra={<Button size="small" icon={<ReloadOutlined />} onClick={loadLists}>刷新</Button>}>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="挂账在后续充值时优先冲抵；未结清挂账不再触发卡内/库内不一致告警。"
      />
      <Table<BalanceArrearsRow>
        rowKey="idKey" size="small" dataSource={arrears} columns={arrearsColumns}
        loading={listLoading} pagination={false} scroll={{ x: 1100 }}
        locale={{ emptyText: '暂无挂账记录' }}
      />
    </Card>
  );

  return (
    <div className="system-page system-page-single">
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'apply', label: '申请校准', children: applyTab },
          { key: 'orders', label: '校准单', children: ordersTab },
          { key: 'arrears', label: '挂账管理', children: arrearsTab },
        ]}
      />
    </div>
  );
}
