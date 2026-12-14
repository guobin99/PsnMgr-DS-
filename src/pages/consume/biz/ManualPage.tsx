import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeManualOptions,
  ConsumeManualPreview,
  ConsumeManualRecordRow,
  ConsumeManualRequest,
} from '@/types/consume-biz';
import {
  fetchManualOptions,
  fetchManualRecords,
  previewManual,
  revokeManual,
  submitManual,
} from '@/services/consume-biz';
import { ConsumeEmpty, ConsumeHint, ConsumePageHeader, formatTime, money, consumeModeText } from '../shared';

/**
 * 900223 手工补消费。
 *
 * 与 CS 的差别：CS 是“改原记录”，BS 是“新增一条补消费流水（Data_Type=4、BS_Biz_Type=2）
 * 并允许撤销”，因此历史可追溯。金额模式也会写一条明细，保证“主记录金额 = 明细之和”。
 */
const REASON_TYPES = [
  { value: 1, label: '终端故障' },
  { value: 2, label: '网络中断' },
  { value: 3, label: '未刷卡' },
  { value: 4, label: '招待餐' },
  { value: 9, label: '其他' },
];

const MODE_OPTIONS = [
  { value: 0, label: '记次' },
  { value: 1, label: '记份' },
  { value: 2, label: '键值' },
  { value: 3, label: '金额' },
  { value: 4, label: '计时' },
];

type FormValues = {
  personId: number;
  consumeTime: Dayjs;
  mocNo: string;
  repastNo?: string;
  consumeMode: number;
  fund?: number;
  consumeCopy?: number;
  consumeTimeLen?: number;
  wareId?: number;
  reasonType?: number;
  reason?: string;
};

export default function ConsumeManualPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:manual:create');

  const [options, setOptions] = useState<ConsumeManualOptions | null>(null);
  const [keyword, setKeyword] = useState('');
  const [form] = Form.useForm<FormValues>();
  const [mode, setMode] = useState<number>(3);
  const [preview, setPreview] = useState<ConsumeManualPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState<string[]>([]);

  const [records, setRecords] = useState<ConsumeManualRecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [recordLoading, setRecordLoading] = useState(false);
  const [settleDate, setSettleDate] = useState<string | null>(null);
  const [personFilter, setPersonFilter] = useState<number | undefined>(undefined);
  const [recordRange, setRecordRange] = useState<[Dayjs, Dayjs]>([dayjs().add(-30, 'day').startOf('day'), dayjs().endOf('day')]);

  const loadOptions = useCallback(
    async (nextKeyword?: string) => {
      try {
        const data = await fetchManualOptions({ keyword: nextKeyword ?? keyword });
        setOptions(data);
        setSettleDate(data.settleDate ?? null);
        if (!form.getFieldValue('personId') && data.person) form.setFieldValue('personId', data.person.personId);
      } catch (error) {
        message.error((error as Error).message);
      }
    },
    [form, keyword, message],
  );

  const loadRecords = useCallback(
    async (nextPage = page, nextSize = pageSize) => {
      setRecordLoading(true);
      try {
        const data = await fetchManualRecords({
          personId: personFilter,
          beginTime: recordRange[0].format('YYYY-MM-DD HH:mm:ss'),
          endTime: recordRange[1].format('YYYY-MM-DD HH:mm:ss'),
          page: nextPage,
          pageSize: nextSize,
        });
        setRecords(data.items ?? []);
        setTotal(data.total ?? 0);
        setPage(data.page ?? nextPage);
        setPageSize(data.pageSize ?? nextSize);
        setSettleDate(data.settleDate ?? null);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setRecordLoading(false);
      }
    },
    [message, page, pageSize, personFilter, recordRange],
  );

  useEffect(() => {
    void loadOptions('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadRecords(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personFilter, recordRange]);

  const buildRequest = (values: FormValues): ConsumeManualRequest => ({
    personId: values.personId,
    systemNo: 'SF',
    consumeMode: values.consumeMode,
    consumeTime: values.consumeTime?.format('YYYY-MM-DD HH:mm:ss'),
    fund: values.fund,
    consumeCopy: values.consumeCopy,
    consumeTimeLen: values.consumeTimeLen,
    repastNo: values.repastNo,
    mocNo: values.mocNo,
    wareId: values.wareId,
    reasonType: values.reasonType,
    reason: values.reason,
  });

  const doPreview = async () => {
    const values = await form.validateFields();
    setPreviewing(true);
    setHint([]);
    try {
      const data = await previewManual(buildRequest(values));
      setPreview(data);
      const lines: string[] = [];
      if (data.belowWarn) lines.push(`补记后卡余额 ${money(data.balanceAfter)} 元，低于预警线 ${money(data.warnBalance)} 元`);
      if (data.duplicateHint) lines.push(data.duplicateHint);
      if (data.mocLimit && data.fund > data.mocLimit) lines.push(`金额超过该机限额 ${money(data.mocLimit)} 元`);
      setHint(lines);
    } catch (error) {
      setPreview(null);
      message.error((error as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const doSubmit = async () => {
    const values = await form.validateFields();
    if (!preview) {
      message.warning('请先预览');
      return;
    }
    setSaving(true);
    try {
      const data = await submitManual({ ...buildRequest(values), duplicateConfirmed: preview.duplicate });
      message.success(data.message ?? '补录完成');
      setPreview(null);
      form.setFieldsValue({ fund: undefined, consumeCopy: undefined, consumeTimeLen: undefined, wareId: undefined, reason: undefined });
      void loadRecords(1, pageSize);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const doRevoke = (row: ConsumeManualRecordRow) => {
    modal.confirm({
      title: '撤销补录',
      content: `将为流水 ${row.row.idKey} 写入一条负数记录并加回 ${money(row.row.consumeFund)} 元余额，是否继续？`,
      okText: '确认撤销',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const data = await revokeManual(row.row.idKey);
          message.success(data.message ?? '已撤销');
          void loadRecords();
        } catch (error) {
          message.error((error as Error).message);
        }
      },
    });
  };

  const columns: ColumnsType<ConsumeManualRecordRow> = [
    { title: '流水号', width: 100, render: (_, item) => item.row.idKey },
    { title: '消费时间', width: 160, render: (_, item) => formatTime(item.row.consumeTime) },
    {
      title: '人员',
      width: 170,
      render: (_, item) => (
        <Space direction="vertical" size={0}>
          <span>{item.row.personName ?? '-'}</span>
          <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>{item.row.personNo ?? '-'}</span>
        </Space>
      ),
    },
    { title: '机号', width: 100, render: (_, item) => item.row.mocNo ?? '-' },
    { title: '模式', width: 80, render: (_, item) => consumeModeText(item.row.consumeMode) },
    {
      title: '金额',
      width: 110,
      align: 'right',
      render: (_, item) => <span style={{ color: '#cf1322' }}>{money(item.row.consumeFund)}</span>,
    },
    { title: '操作员', width: 100, render: (_, item) => item.row.opUser ?? '-' },
    {
      title: '状态',
      width: 100,
      render: (_, item) =>
        item.revoked ? <Tag color="default">已撤销</Tag> : <Tag color="green">有效</Tag>,
    },
    {
      title: '操作',
      width: 100,
      render: (_, item) => (
        <Button
          type="link"
          size="small"
          danger
          disabled={!canCreate || !item.canRevoke}
          onClick={() => doRevoke(item)}
        >
          撤销
        </Button>
      ),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="手工补消费"
        description={
          '终端故障或网络中断导致漏刷时，由管理员补记一笔消费：新增流水（类型 4、来源 补录）并允许撤销\n' +
          '补记时间不得早于结算日、不得晚于当前时间 5 分钟以上；1 分钟内同金额会提示疑似重复'
        }
        extra={
          <Button icon={<ReloadOutlined />} onClick={() => void loadOptions()} loading={previewing}>
            刷新人员与选项
          </Button>
        }
      />

      <ConsumeHint items={hint} />
      <Alert
        type="info"
        showIcon
        className="consume-hint"
        message={`当前结算日：${settleDate ?? '未结算'}；补记金额会同时扣减卡余额与 IC 余额`}
      />

      <Card title="补记" styles={{ body: { paddingBottom: 8 } }}>
        <Form<FormValues>
          form={form}
          layout="vertical"
          initialValues={{ consumeTime: dayjs(), consumeMode: 3 }}
          onValuesChange={(changed) => {
            if (changed.consumeMode !== undefined) setMode(changed.consumeMode as number);
            if (changed.personId !== undefined) setPreview(null);
          }}
        >
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="personId" label="人员" rules={[{ required: true, message: '请选择人员' }]}>
                <Select
                  showSearch
                  filterOption={false}
                  placeholder="输入工号/姓名/卡号搜索"
                  onSearch={(value) => {
                    setKeyword(value);
                    void loadOptions(value);
                  }}
                  options={(options?.persons ?? []).map((item) => ({
                    value: item.personId,
                    label: `${item.personNo ?? ''} ${item.personName ?? ''}（余额 ${money(item.cardBalance)}）`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="consumeTime" label="消费时间" rules={[{ required: true, message: '请选择时间' }]}>
                <DatePicker showTime style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="mocNo" label="机号" rules={[{ required: true, message: '请选择机号' }]}>
                <Select
                  placeholder="选择终端"
                  options={(options?.mocs ?? []).map((item) => ({
                    value: item.mocNo,
                    label: `${item.mocNo} ${item.mocName ?? ''}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="repastNo" label="餐别">
                <Select
                  allowClear
                  placeholder="默认按当前时段"
                  options={(options?.repasts ?? []).map((item) => ({
                    value: item.repastNo,
                    label: item.repastName ?? item.repastNo,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="consumeMode" label="消费模式" rules={[{ required: true }]}>
                <Select options={MODE_OPTIONS} onChange={(value) => setMode(value)} />
              </Form.Item>
            </Col>

            <Col span={4}>
              <Form.Item
                name="fund"
                label="金额（元）"
                rules={[{ required: mode !== 2 && mode !== 1, message: '请填写金额' }]}
              >
                <InputNumber min={0} precision={2} style={{ width: '100%' }} placeholder="0.00" />
              </Form.Item>
            </Col>
            {mode === 1 || mode === 2 ? (
              <Col span={4}>
                <Form.Item name="consumeCopy" label="份数">
                  <InputNumber min={1} precision={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            ) : null}
            {mode === 4 ? (
              <Col span={4}>
                <Form.Item name="consumeTimeLen" label="时长（分钟）">
                  <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            ) : null}
            <Col span={6}>
              <Form.Item name="wareId" label="商品/菜品">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="可选，选定后按档案价格"
                  options={(options?.wares ?? []).map((item) => ({
                    value: item.wareId,
                    label: `${item.wareNo ?? ''} ${item.wareName ?? ''}（${money(item.warePrice)}）`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="reasonType" label="补记原因">
                <Select allowClear options={REASON_TYPES} placeholder="可选" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="reason" label="原因说明" rules={[{ max: 200, message: '不超过 200 个字' }]}>
                <Input maxLength={200} placeholder="例如：终端断网，现场登记后补记" />
              </Form.Item>
            </Col>
          </Row>
          <Space>
            <Button icon={<CheckCircleOutlined />} onClick={() => void doPreview()} loading={previewing}>
              预览
            </Button>
            <Button
              type="primary"
              disabled={!canCreate || !preview}
              loading={saving}
              onClick={() => void doSubmit()}
            >
              提交补录
            </Button>
            <Button
              onClick={() => {
                form.resetFields();
                setPreview(null);
                setHint([]);
              }}
            >
              清空
            </Button>
          </Space>
        </Form>

        {preview ? (
          <Descriptions size="small" column={4} bordered style={{ marginTop: 12 }}>
            <Descriptions.Item label="人员">
              {preview.personName ?? '-'} / {preview.personNo ?? '-'}
            </Descriptions.Item>
            <Descriptions.Item label="卡号">{preview.cardNo ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="餐别">{preview.repastName ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="商品">{preview.wareName ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="本次金额">{money(preview.fund)}</Descriptions.Item>
            <Descriptions.Item label="当前余额">{money(preview.cardBalance)}</Descriptions.Item>
            <Descriptions.Item label="补记后余额">{money(preview.balanceAfter)}</Descriptions.Item>
            <Descriptions.Item label="该机限额">{money(preview.mocLimit)}</Descriptions.Item>
          </Descriptions>
        ) : null}
      </Card>

      <Card
        title="最近补录记录"
        styles={{ body: { padding: 0 } }}
        extra={
          <Space>
            <Select
              allowClear
              style={{ width: 200 }}
              placeholder="按人员过滤"
              value={personFilter}
              onChange={(value) => setPersonFilter(value)}
              options={(options?.persons ?? []).map((item) => ({
                value: item.personId,
                label: `${item.personNo ?? ''} ${item.personName ?? ''}`,
              }))}
            />
            <DatePicker.RangePicker
              showTime
              allowClear={false}
              value={recordRange}
              onChange={(value) => setRecordRange(value as [Dayjs, Dayjs])}
            />
            <Button icon={<SearchOutlined />} onClick={() => void loadRecords(1, pageSize)}>
              查询
            </Button>
          </Space>
        }
      >
        <Table<ConsumeManualRecordRow>
          rowKey={(item) => item.row.idKey}
          size="small"
          loading={recordLoading}
          columns={columns}
          dataSource={records}
          scroll={{ x: 1100 }}
          locale={{ emptyText: <ConsumeEmpty text="近期没有补录记录" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 笔`,
            onChange: (nextPage, nextSize) => void loadRecords(nextPage, nextSize),
          }}
        />
      </Card>
    </div>
  );
}
