import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Steps,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckOutlined, CloseOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import type {
  ConsumeExceptItem,
  ConsumeReversalDetail,
  ConsumeReversalRow,
} from '@/types/consume-biz';
import {
  createReversalOrder,
  decideReversalOrder,
  executeReversalOrder,
  fetchConsumeExceptions,
  fetchReversalOrder,
  fetchReversalOrders,
  handleConsumeException,
} from '@/services/consume-biz';
import { ConsumeEmpty, ConsumePageHeader, formatTime, money } from '../shared';

/**
 * 900225 异常与冲正。
 *
 * 两个页签：
 *  1) 异常清单（XF_ConsumeExcept）：只改 Action 与 Remark，转冲正/忽略/待复核，不改金额不动余额；
 *  2) 冲正单（BS_ReversalOrder）：申请 → 他人审批 → 执行，执行时才写反向流水并回退余额。
 * 两条底线由后端强制：任何金额都必须他人审批（申请人 ≠ 审批人）、只有“已通过”才能执行。
 */
const EXCEPT_TYPE_OPTIONS = [
  { value: 'over', label: '超额' },
  { value: 'repeat', label: '重复' },
  { value: 'badtime', label: '异常时间' },
  { value: 'noperson', label: '无人员' },
  { value: 'balance', label: '余额不平' },
];

const ACTION_OPTIONS = [
  { value: 1, label: '转冲正' },
  { value: 2, label: '忽略' },
  { value: 3, label: '待复核' },
];

const ORDER_STATUS_META: Record<number, { text: string; color: string }> = {
  0: { text: '待审', color: 'gold' },
  1: { text: '已通过', color: 'blue' },
  2: { text: '已执行', color: 'green' },
  3: { text: '已驳回', color: 'red' },
  4: { text: '已撤销', color: 'default' },
};

const REASON_TYPES = [
  { value: 1, label: '金额错误' },
  { value: 2, label: '重复扣款' },
  { value: 3, label: '终端错刷' },
  { value: 4, label: '跨期更正' },
  { value: 9, label: '其他' },
];

export default function ConsumeReversalPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const canApply = has('consume:reversal:create');
  const canApprove = has('consume:reversal:approve');

  const [tab, setTab] = useState('exceptions');

  /* ---------------- 异常清单 ---------------- */
  const [exceptRange, setExceptRange] = useState<[Dayjs, Dayjs]>([dayjs().add(-7, 'day').startOf('day'), dayjs().endOf('day')]);
  const [exceptType, setExceptType] = useState<string | undefined>(undefined);
  const [handleStatus, setHandleStatus] = useState<number | undefined>(undefined);
  const [exceptMoc, setExceptMoc] = useState('');
  const [exceptCard, setExceptCard] = useState('');
  const [excepts, setExcepts] = useState<ConsumeExceptItem[]>([]);
  const [exceptTotal, setExceptTotal] = useState(0);
  const [exceptPage, setExceptPage] = useState(1);
  const [exceptPageSize, setExceptPageSize] = useState(50);
  const [exceptLoading, setExceptLoading] = useState(false);
  const [exceptThreshold, setExceptThreshold] = useState(100);

  const [handleTarget, setHandleTarget] = useState<ConsumeExceptItem | null>(null);
  const [handleForm] = Form.useForm<{ action: number; remark?: string }>();
  const [handleSaving, setHandleSaving] = useState(false);

  const [applyOpen, setApplyOpen] = useState(false);
  const [applySource, setApplySource] = useState<ConsumeExceptItem | null>(null);
  const [applyForm] = Form.useForm<{ fund: number; reasonType: number; reason?: string }>();
  const [applySaving, setApplySaving] = useState(false);

  /* ---------------- 冲正单 ---------------- */
  const [orderRange, setOrderRange] = useState<[Dayjs, Dayjs]>([dayjs().add(-90, 'day').startOf('day'), dayjs().endOf('day')]);
  const [orderStatus, setOrderStatus] = useState<number | undefined>(undefined);
  const [orderKeyword, setOrderKeyword] = useState('');
  const [orders, setOrders] = useState<ConsumeReversalRow[]>([]);
  const [orderTotal, setOrderTotal] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(50);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderThreshold, setOrderThreshold] = useState(500);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<ConsumeReversalDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [decideTarget, setDecideTarget] = useState<ConsumeReversalRow | null>(null);
  const [decideForm] = Form.useForm<{ approved: boolean; approveRemark?: string }>();
  const [decideSaving, setDecideSaving] = useState(false);

  // 执行冲正 + IC 卡物理写卡
  const [executeTarget, setExecuteTarget] = useState<ConsumeReversalRow | null>(null);
  const [executeDetail, setExecuteDetail] = useState<ConsumeReversalDetail | null>(null);
  const [executeLoading, setExecuteLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [writeCardNo, setWriteCardNo] = useState<string>('');
  const [cardWritten, setCardWritten] = useState(false);

  const exceptQuery = useMemo(
    () => ({
      type: exceptType,
      beginTime: exceptRange[0].format('YYYY-MM-DD HH:mm:ss'),
      endTime: exceptRange[1].format('YYYY-MM-DD HH:mm:ss'),
      mocNo: exceptMoc.trim() || undefined,
      cardNo: exceptCard.trim() || undefined,
      handleStatus,
    }),
    [exceptCard, exceptMoc, exceptRange, exceptType, handleStatus],
  );

  const loadExcepts = useCallback(
    async (nextPage = exceptPage, nextSize = exceptPageSize) => {
      setExceptLoading(true);
      try {
        const data = await fetchConsumeExceptions({ ...exceptQuery, page: nextPage, pageSize: nextSize });
        setExcepts(data.items ?? []);
        setExceptTotal(data.total ?? 0);
        setExceptPage(data.page ?? nextPage);
        setExceptPageSize(data.pageSize ?? nextSize);
        setExceptThreshold(data.threshold ?? 100);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setExceptLoading(false);
      }
    },
    [exceptPage, exceptPageSize, exceptQuery, message],
  );

  const orderQuery = useMemo(
    () => ({
      status: orderStatus,
      keyword: orderKeyword.trim() || undefined,
      beginTime: orderRange[0].format('YYYY-MM-DD HH:mm:ss'),
      endTime: orderRange[1].format('YYYY-MM-DD HH:mm:ss'),
    }),
    [orderKeyword, orderRange, orderStatus],
  );

  const loadOrders = useCallback(
    async (nextPage = orderPage, nextSize = orderPageSize) => {
      setOrderLoading(true);
      try {
        const data = await fetchReversalOrders({ ...orderQuery, page: nextPage, pageSize: nextSize });
        setOrders(data.items ?? []);
        setOrderTotal(data.total ?? 0);
        setOrderPage(data.page ?? nextPage);
        setOrderPageSize(data.pageSize ?? nextSize);
        setOrderThreshold(data.threshold ?? 500);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setOrderLoading(false);
      }
    },
    [message, orderPage, orderPageSize, orderQuery],
  );

  useEffect(() => {
    void loadExcepts(1, exceptPageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exceptQuery]);

  useEffect(() => {
    if (tab === 'orders') void loadOrders(1, orderPageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, orderQuery]);

  const submitHandle = async () => {
    if (!handleTarget) return;
    const values = await handleForm.validateFields();
    setHandleSaving(true);
    try {
      const data = await handleConsumeException(handleTarget.row.idKey, values);
      message.success(data.message ?? '处置已记录');
      setHandleTarget(null);
      void loadExcepts();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setHandleSaving(false);
    }
  };

  const submitApply = async () => {
    if (!applySource) return;
    const values = await applyForm.validateFields();
    setApplySaving(true);
    try {
      const data = await createReversalOrder({
        sourceId: applySource.row.idKey,
        fund: values.fund,
        reasonType: values.reasonType,
        reason: values.reason,
      });
      message.success(data.message ?? '冲正申请已提交');
      setApplyOpen(false);
      setApplySource(null);
      void loadExcepts();
      void loadOrders(1, orderPageSize);
      setTab('orders');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setApplySaving(false);
    }
  };

  const openDetail = async (row: ConsumeReversalRow) => {
    setDetailOpen(true);
    setDetail(null);
    setDetailLoading(true);
    try {
      setDetail(await fetchReversalOrder(row.reversalNo));
    } catch (error) {
      message.error((error as Error).message);
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const submitDecide = async () => {
    if (!decideTarget) return;
    const values = await decideForm.validateFields();
    setDecideSaving(true);
    try {
      const data = await decideReversalOrder(decideTarget.reversalNo, values);
      message.success(data.message ?? '已提交');
      setDecideTarget(null);
      void loadOrders();
      if (detailOpen && detail?.order.reversalNo === decideTarget.reversalNo) {
        void openDetail(decideTarget);
      }
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setDecideSaving(false);
    }
  };

  const doExecute = async (row: ConsumeReversalRow) => {
    // 先拉详情取写卡信息（退款后余额、真实卡号、是否要求写卡）
    setExecuteTarget(row);
    setExecuteDetail(null);
    setWriteCardNo('');
    setCardWritten(false);
    setExecuteLoading(true);
    try {
      setExecuteDetail(await fetchReversalOrder(row.reversalNo));
    } catch (error) {
      message.error((error as Error).message);
      setExecuteTarget(null);
    } finally {
      setExecuteLoading(false);
    }
  };

  const confirmExecute = async () => {
    if (!executeTarget) return;
    if (executeDetail?.requireCardWrite && !cardWritten) {
      message.warning('IC 卡需先写卡，请放卡写入退款后余额再执行');
      return;
    }
    setExecuting(true);
    try {
      const data = await executeReversalOrder(executeTarget.reversalNo, {
        cardWritten,
        writeCardNo: cardWritten ? writeCardNo : undefined,
      });
      message.success(data.message ?? '冲正完成');
      setExecuteTarget(null);
      setExecuteDetail(null);
      void loadOrders();
      if (detailOpen) void openDetail(executeTarget);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExecuting(false);
    }
  };

  const exceptColumns: ColumnsType<ConsumeExceptItem> = [
    {
      title: '异常',
      width: 150,
      fixed: 'left',
      render: (_, item) => (
        <Space size={4} wrap>
          {item.tags.length === 0 ? <Tag>未分类</Tag> : null}
          {item.tags.map((tag) => (
            <Tag key={tag.code} color={tag.color}>
              {tag.text}
            </Tag>
          ))}
        </Space>
      ),
    },
    { title: '记录号', width: 100, render: (_, item) => item.row.idKey },
    {
      title: '消费时间',
      width: 170,
      render: (_, item) =>
        item.timeValid ? (
          formatTime(item.consumeTime)
        ) : (
          <Tooltip title={`原始值：${item.row.consumeTimeRaw ?? ''}`}>
            <span style={{ color: '#cf1322' }}>{item.row.consumeTimeRaw ?? '无法解析'}</span>
          </Tooltip>
        ),
    },
    { title: '卡号', width: 130, render: (_, item) => item.row.cardNo ?? '-' },
    {
      title: '人员',
      width: 140,
      render: (_, item) => item.personName ?? (item.personId ? `ID ${item.personId}` : '无人员'),
    },
    { title: '机号', width: 100, render: (_, item) => item.row.mocNo ?? '-' },
    { title: '金额', width: 110, align: 'right', render: (_, item) => money(item.row.consumeFund ?? 0) },
    { title: '卡余额', width: 110, align: 'right', render: (_, item) => money(item.row.cardBalance ?? 0) },
    { title: '处置', width: 110, render: (_, item) => <Tag>{item.actionText}</Tag> },
    { title: '备注', ellipsis: true, render: (_, item) => item.row.remark ?? '-' },
    {
      title: '操作',
      width: 180,
      fixed: 'right',
      render: (_, item) => (
        <Space size={0}>
          <Button
            type="link"
            size="small"
            disabled={!canApply}
            onClick={() => {
              setHandleTarget(item);
              handleForm.setFieldsValue({ action: 1, remark: undefined });
            }}
          >
            处置
          </Button>
          <Button
            type="link"
            size="small"
            icon={<ThunderboltOutlined />}
            disabled={!canApply || item.row.action === 1}
            onClick={() => {
              setApplySource(item);
              setApplyOpen(true);
              applyForm.setFieldsValue({
                fund: item.row.consumeFund ?? 0,
                reasonType: 1,
                reason: undefined,
              });
            }}
          >
            转冲正
          </Button>
        </Space>
      ),
    },
  ];

  const orderColumns: ColumnsType<ConsumeReversalRow> = [
    { title: '冲正单号', dataIndex: 'reversalNo', width: 170, fixed: 'left' },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: number) => {
        const meta = ORDER_STATUS_META[value] ?? { text: `状态${value}`, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '人员',
      width: 160,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName ?? '-'}</span>
          <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>{row.personNo ?? '-'}</span>
        </Space>
      ),
    },
    { title: '来源流水', dataIndex: 'sourceId', width: 110 },
    { title: '冲正金额', dataIndex: 'fund', width: 110, align: 'right', render: (v: number) => money(v) },
    { title: '原因', width: 110, render: (_, row) => row.reasonText ?? '-' },
    { title: '说明', dataIndex: 'reason', ellipsis: true, render: (v?: string | null) => v || '-' },
    { title: '申请人', dataIndex: 'applyUser', width: 100, render: (v?: string | null) => v || '-' },
    { title: '申请时间', dataIndex: 'applyTime', width: 160, render: (v?: string | null) => formatTime(v) },
    { title: '审批人', dataIndex: 'approveUser', width: 100, render: (v?: string | null) => v || '-' },
    { title: '审批意见', dataIndex: 'approveRemark', ellipsis: true, render: (v?: string | null) => v || '-' },
    {
      title: '操作',
      width: 200,
      fixed: 'right',
      render: (_, row) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => void openDetail(row)}>
            详情
          </Button>
          <Button
            type="link"
            size="small"
            icon={<CheckOutlined />}
            disabled={!canApprove || row.status !== 0}
            onClick={() => {
              setDecideTarget(row);
              decideForm.setFieldsValue({ approved: true, approveRemark: undefined });
            }}
          >
            审批
          </Button>
          <Button
            type="link"
            size="small"
            icon={<ThunderboltOutlined />}
            disabled={!canApply || row.status !== 1}
            onClick={() => doExecute(row)}
          >
            执行
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="异常与冲正"
        description={
          '异常清单承接消费机上传的异常记录：超额、重复、异常时间、无人员、余额不平，处置只改标记不动金额\n' +
          '需要退钱时转成冲正单：申请 → 他人审批 → 执行；任何金额都必须他人审批，超阈值（默认 500 元）审批意见必填'
        }
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => (tab === 'exceptions' ? void loadExcepts() : void loadOrders())}
              loading={tab === 'exceptions' ? exceptLoading : orderLoading}
            >
              刷新
            </Button>
          </Space>
        }
      />

      <Alert
        type="info"
        showIcon
        className="consume-hint"
        message={`异常判定阈值：金额超过 ${money(exceptThreshold)} 元或超过该机限额；冲正审批阈值：${money(orderThreshold)} 元（含）以上审批意见必填`}
      />

      <Card styles={{ body: { paddingTop: 0 } }}>
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'exceptions',
              label: '异常清单',
              children: (
                <>
                  <Space wrap size={10} style={{ marginBottom: 12 }}>
                    <DatePicker.RangePicker
                      showTime
                      allowClear={false}
                      style={{ width: 360 }}
                      value={exceptRange}
                      onChange={(value) => setExceptRange(value as [Dayjs, Dayjs])}
                    />
                    <Select
                      allowClear
                      style={{ width: 130 }}
                      placeholder="异常类型"
                      value={exceptType}
                      onChange={(value) => setExceptType(value)}
                      options={EXCEPT_TYPE_OPTIONS}
                    />
                    <Select
                      allowClear
                      style={{ width: 130 }}
                      placeholder="处置状态"
                      value={handleStatus}
                      onChange={(value) => setHandleStatus(value)}
                      options={[
                        { value: 0, label: '未处置' },
                        { value: 1, label: '已转冲正' },
                        { value: 2, label: '已忽略' },
                        { value: 3, label: '待复核' },
                      ]}
                    />
                    <Input
                      allowClear
                      style={{ width: 120 }}
                      placeholder="机号"
                      value={exceptMoc}
                      onChange={(event) => setExceptMoc(event.target.value)}
                    />
                    <Input
                      allowClear
                      style={{ width: 140 }}
                      placeholder="卡号"
                      value={exceptCard}
                      onChange={(event) => setExceptCard(event.target.value)}
                    />
                    <Button type="primary" onClick={() => void loadExcepts(1)} loading={exceptLoading}>
                      查询
                    </Button>
                  </Space>
                  <Table<ConsumeExceptItem>
                    rowKey={(item) => item.row.idKey}
                    size="small"
                    loading={exceptLoading}
                    columns={exceptColumns}
                    dataSource={excepts}
                    scroll={{ x: 1500 }}
                    locale={{ emptyText: <ConsumeEmpty text="没有待处理的异常记录" /> }}
                    pagination={{
                      current: exceptPage,
                      pageSize: exceptPageSize,
                      total: exceptTotal,
                      showSizeChanger: true,
                      showTotal: (value) => `共 ${value} 条`,
                      onChange: (nextPage, nextSize) => void loadExcepts(nextPage, nextSize),
                    }}
                  />
                </>
              ),
            },
            {
              key: 'orders',
              label: '冲正单',
              children: (
                <>
                  <Space wrap size={10} style={{ marginBottom: 12 }}>
                    <DatePicker.RangePicker
                      showTime
                      allowClear={false}
                      style={{ width: 360 }}
                      value={orderRange}
                      onChange={(value) => setOrderRange(value as [Dayjs, Dayjs])}
                    />
                    <Select
                      allowClear
                      style={{ width: 130 }}
                      placeholder="单据状态"
                      value={orderStatus}
                      onChange={(value) => setOrderStatus(value)}
                      options={Object.entries(ORDER_STATUS_META).map(([value, meta]) => ({
                        value: Number(value),
                        label: meta.text,
                      }))}
                    />
                    <Input
                      allowClear
                      style={{ width: 200 }}
                      placeholder="单号 / 工号 / 姓名"
                      value={orderKeyword}
                      onChange={(event) => setOrderKeyword(event.target.value)}
                      onPressEnter={() => void loadOrders(1)}
                    />
                    <Button type="primary" onClick={() => void loadOrders(1)} loading={orderLoading}>
                      查询
                    </Button>
                  </Space>
                  <Table<ConsumeReversalRow>
                    rowKey="reversalNo"
                    size="small"
                    loading={orderLoading}
                    columns={orderColumns}
                    dataSource={orders}
                    scroll={{ x: 1600 }}
                    locale={{ emptyText: <ConsumeEmpty text="没有冲正单" /> }}
                    pagination={{
                      current: orderPage,
                      pageSize: orderPageSize,
                      total: orderTotal,
                      showSizeChanger: true,
                      showTotal: (value) => `共 ${value} 张`,
                      onChange: (nextPage, nextSize) => void loadOrders(nextPage, nextSize),
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(handleTarget)}
        title={handleTarget ? `处置异常记录 ${handleTarget.row.idKey}` : '处置异常'}
        okText="提交"
        confirmLoading={handleSaving}
        onOk={() => void submitHandle()}
        onCancel={() => setHandleTarget(null)}
        destroyOnHidden
      >
        <Form form={handleForm} layout="vertical">
          <Form.Item name="action" label="处置方式" rules={[{ required: true, message: '请选择处置方式' }]}>
            <Radio.Group optionType="button" buttonStyle="solid" options={ACTION_OPTIONS} />
          </Form.Item>
          <Form.Item name="remark" label="处置说明" rules={[{ max: 200, message: '不超过 200 个字' }]}>
            <Input.TextArea rows={3} maxLength={200} showCount placeholder="例如：已核实为重复上传，忽略" />
          </Form.Item>
        </Form>
        <Alert type="info" showIcon message="处置只修改异常记录的标记与备注，不动金额与余额；退钱请转冲正" />
      </Modal>

      <Modal
        open={applyOpen}
        title={applySource ? `发起冲正 · 流水 ${applySource.row.idKey}` : '发起冲正'}
        okText="提交申请"
        confirmLoading={applySaving}
        onOk={() => void submitApply()}
        onCancel={() => {
          setApplyOpen(false);
          setApplySource(null);
        }}
        destroyOnHidden
      >
        <Form form={applyForm} layout="vertical">
          <Form.Item
            name="fund"
            label="冲正金额（元）"
            rules={[{ required: true, message: '请填写冲正金额' }]}
          >
            <InputNumber min={0.01} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="reasonType" label="冲正原因" rules={[{ required: true, message: '请选择原因' }]}>
            <Select options={REASON_TYPES} />
          </Form.Item>
          <Form.Item name="reason" label="原因说明" rules={[{ max: 200, message: '不超过 200 个字' }]}>
            <Input.TextArea rows={3} maxLength={200} showCount />
          </Form.Item>
        </Form>
        <Alert type="warning" showIcon message="金额不得超过原消费金额；提交后需由他人审批，审批通过后才能执行" />
      </Modal>

      <Modal
        open={Boolean(decideTarget)}
        title={decideTarget ? `审批冲正单 ${decideTarget.reversalNo}` : '审批'}
        okText="提交审批"
        confirmLoading={decideSaving}
        onOk={() => void submitDecide()}
        onCancel={() => setDecideTarget(null)}
        destroyOnHidden
      >
        <Form form={decideForm} layout="vertical">
          <Form.Item name="approved" label="审批结论" rules={[{ required: true }]}>
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              options={[
                { value: true, label: '通过' },
                { value: false, label: '驳回' },
              ]}
            />
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, next) => prev.approved !== next.approved}
          >
            {({ getFieldValue }) => {
              const approved = getFieldValue('approved') as boolean;
              const mustRemark = !approved || (decideTarget?.fund ?? 0) >= orderThreshold;
              return (
                <Form.Item
                  name="approveRemark"
                  label={mustRemark ? '审批意见（必填）' : '审批意见'}
                  rules={
                    mustRemark
                      ? [{ required: true, message: approved ? '金额达到审批阈值，请填写意见' : '驳回必须说明原因' }]
                      : [{ max: 200, message: '不超过 200 个字' }]
                  }
                >
                  <Input.TextArea rows={3} maxLength={200} showCount />
                </Form.Item>
              );
            }}
          </Form.Item>
        </Form>
        <Alert type="info" showIcon message="申请人不能审批自己提交的冲正单（后端强制）" />
      </Modal>

      <Drawer
        open={detailOpen}
        width={760}
        title={detail ? `冲正单 ${detail.order.reversalNo}` : '冲正单详情'}
        onClose={() => setDetailOpen(false)}
        destroyOnHidden
      >
        {detail ? (
          <Space direction="vertical" style={{ width: '100%' }} size={14}>
            <Steps
              size="small"
              items={detail.timeline.map((step) => ({
                title: step.text,
                description: (
                  <span style={{ fontSize: 12 }}>
                    {step.user ?? '-'}
                    <br />
                    {step.time ? formatTime(step.time) : ''}
                  </span>
                ),
                status: step.done ? 'finish' : 'wait',
              }))}
            />
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="状态">
                <Tag color={(ORDER_STATUS_META[detail.order.status] ?? {}).color}>
                  {(ORDER_STATUS_META[detail.order.status] ?? { text: detail.order.status }).text}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="金额">{money(detail.order.fund)}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {detail.order.personName ?? '-'} / {detail.order.personNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="来源流水">{detail.order.sourceId}</Descriptions.Item>
              <Descriptions.Item label="原因">{detail.order.reasonText ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="说明">{detail.order.reason ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="审批意见" span={2}>
                {detail.order.approveRemark ?? '-'}
              </Descriptions.Item>
            </Descriptions>
            {detail.source ? (
              <Descriptions size="small" column={2} bordered title="原流水">
                <Descriptions.Item label="消费时间">{formatTime(detail.source.consumeTime)}</Descriptions.Item>
                <Descriptions.Item label="金额">{money(detail.source.consumeFund)}</Descriptions.Item>
                <Descriptions.Item label="机号">{detail.source.mocNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="类型">类型 {detail.source.dataType}</Descriptions.Item>
              </Descriptions>
            ) : null}
            <Table
              rowKey="logId"
              size="small"
              title={() => '处理留痕'}
              dataSource={detail.logs ?? []}
              pagination={false}
              locale={{ emptyText: <ConsumeEmpty text="暂无留痕" /> }}
              columns={[
                { title: '时间', dataIndex: 'opTime', width: 160, render: (v: string) => formatTime(v) },
                { title: '动作', dataIndex: 'remark' },
                { title: '操作员', dataIndex: 'operatorNo', width: 100 },
                {
                  title: '余额变动',
                  dataIndex: 'fundDelta',
                  width: 110,
                  align: 'right',
                  render: (v?: number | null) => (v === null || v === undefined ? '-' : money(v)),
                },
              ]}
            />
            <Space>
              <Button
                icon={<CloseOutlined />}
                disabled={!canApprove || !detail.canApprove}
                onClick={() => {
                  setDecideTarget(detail.order);
                  decideForm.setFieldsValue({ approved: false, approveRemark: undefined });
                }}
              >
                驳回
              </Button>
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                disabled={!canApply || !detail.executable}
                onClick={() => doExecute(detail.order)}
              >
                执行冲正
              </Button>
            </Space>
          </Space>
        ) : (
          <ConsumeEmpty text={detailLoading ? '加载中…' : '暂无数据'} />
        )}
      </Drawer>

      <Modal
        open={Boolean(executeTarget)}
        title={executeTarget ? `执行冲正 · 冲正单 ${executeTarget.reversalNo}` : '执行冲正'}
        okText="确认执行"
        cancelText="取消"
        confirmLoading={executeLoading || executing}
        okButtonProps={{
          danger: true,
          disabled: !executeDetail || executeLoading || Boolean(executeDetail?.requireCardWrite && !cardWritten),
        }}
        onOk={() => void confirmExecute()}
        onCancel={() => {
          setExecuteTarget(null);
          setExecuteDetail(null);
        }}
        destroyOnHidden
      >
        {executeTarget ? (
          <>
            <Alert
              type="warning"
              showIcon
              message={`将为流水 ${executeTarget.sourceId} 写一条负数冲销流水并回退 ${money(executeTarget.fund)} 元余额。执行后不可撤销。`}
            />
            {executeDetail?.requireCardWrite ? (
              <>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginTop: 10 }}
                  message="IC 卡冲正：请先把卡放到读卡器上读卡，再将退款后的余额写入卡内，写卡成功后才能执行"
                />
                <div style={{ marginTop: 10, padding: 10, border: '1px dashed var(--ant-color-border)', borderRadius: 6 }}>
                  <Space wrap size={8} align="center">
                    <ReadCardButton
                      variant="button"
                      size="small"
                      text="读取卡号"
                      title="用本机读卡器读取该人员卡片的真实卡号（写卡防错校验用）"
                      onCardNoRead={(result) => {
                        if (!result.cardNo) return;
                        setWriteCardNo(result.cardNo);
                        setCardWritten(false);
                      }}
                    />
                    <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>
                      {writeCardNo ? `已读到卡号 ${writeCardNo}` : '尚未读卡'}
                    </span>
                  </Space>
                  <div style={{ marginTop: 8 }}>
                    <WriteCardButton
                      scene="REVERSAL"
                      personId={executeTarget.personId}
                      requestNo={executeTarget.reversalNo}
                      expectCardNo={writeCardNo || executeDetail.cardNoFull || undefined}
                      text={`写入卡内余额 ¥${money(executeDetail.writeBalance ?? 0)}`}
                      tooltip="把退款后的主账户余额写入卡片（与充值同口径，写后回读校验），成功后才可执行冲正"
                      disabled={!writeCardNo}
                      payload={() => ({ mainBalance: executeDetail.writeBalance ?? 0 })}
                      onWritten={(result) => {
                        setWriteCardNo(result.card?.cardNo || writeCardNo);
                        setCardWritten(true);
                      }}
                    />
                  </div>
                  {cardWritten ? (
                    <div style={{ marginTop: 6, color: '#3f8600', fontSize: 12 }}>✓ 已写卡并通过回读校验</div>
                  ) : null}
                </div>
              </>
            ) : null}
            {executeLoading ? <div style={{ marginTop: 12 }}>正在加载冲正单信息…</div> : null}
          </>
        ) : null}
      </Modal>
    </div>
  );
}
