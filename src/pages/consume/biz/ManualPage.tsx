import { useCallback, useEffect, useRef, useState } from 'react';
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
  Modal,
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
import ReadCardButton, { type CardNoReadResult } from '@/components/CardReader/ReadCardButton';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import type {
  ConsumeManualOptions,
  ConsumeManualPersonRow,
  ConsumeManualPreview,
  ConsumeManualRecordRow,
  ConsumeManualRequest,
  ConsumeManualRevokePreview,
} from '@/types/consume-biz';
import {
  fetchManualOptions,
  fetchManualRecords,
  previewManual,
  previewRevokeManual,
  revokeManual,
  submitManual,
} from '@/services/consume-biz';
import { fetchConsumeModeOptions } from '@/services/consume';
import { ConsumeEmpty, ConsumeHint, ConsumePageHeader, formatTime, money, consumeModeText } from '../shared';

/**
 * 900223 手工补消费。
 *
 * 与 CS 的差别：CS 是“改原记录”，BS 是“新增一条手工补消费流水（Data_Type=1、BS_Biz_Type=2）
 * 并允许撤销”，因此历史可追溯。Data_Type 按 CS 权威语义取 1=手工补消费（uSession.pas）。
 * 金额模式也会写一条明细，保证“主记录金额 = 明细之和”。
 *
 * 资金安全：IC 卡补消费（以及撤销补录）强制先写物理卡，写卡成功且卡号匹配才允许提交/撤销。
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
  { value: 4, label: '菜谱' },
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

type CardReadSnapshot = {
  cardNo: string;
  mainBalance?: number;
  cardTypeNo?: string | number;
  isIcCard?: boolean;
};

const cardStateText = (state?: number | null) => {
  if (state === undefined || state === null || state === 0) return '正常';
  return state === 1 ? '挂失' : state === 2 ? '注销' : `异常(${state})`;
};

export default function ConsumeManualPage() {
  const { message } = App.useApp();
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
  const [personInfo, setPersonInfo] = useState<ConsumeManualPersonRow | null>(null);
  // 本次会话读到过的卡片（用于展示卡内余额/卡类型，读卡后会按卡号自动查询并选中人员）
  const [cardReadInfo, setCardReadInfo] = useState<CardReadSnapshot | null>(null);
  const searchTimer = useRef<number | undefined>(undefined);
  // 默认餐别只在首次加载选项时回填一次，之后用户清空则按后端默认口径
  const repastInitRef = useRef(false);
  // 读卡选人：区分“程序回写 personId”与“用户从下拉选人”，避免把刚读到的卡内余额清掉
  const cardReadPickRef = useRef(false);

  // IC 卡物理写卡：读卡取真实卡号（防拿错卡），写卡成功后才允许提交
  const [writeCardNo, setWriteCardNo] = useState<string>('');
  const [cardWritten, setCardWritten] = useState(false);

  const [records, setRecords] = useState<ConsumeManualRecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [recordLoading, setRecordLoading] = useState(false);
  const [settleDate, setSettleDate] = useState<string | null>(null);
  const [personFilter, setPersonFilter] = useState<number | undefined>(undefined);
  const [recordRange, setRecordRange] = useState<[Dayjs, Dayjs]>([dayjs().add(-30, 'day').startOf('day'), dayjs().endOf('day')]);
  // 手工补录只支持 0–4 的流水模式，选项文案仍跟随系统参数 MODE_SF
  const [modeOptions, setModeOptions] = useState<Array<{ value: number; label: string }>>([]);

  // 撤销补录：同样需要先预览并完成 IC 卡写卡
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokePreview, setRevokePreview] = useState<ConsumeManualRevokePreview | null>(null);
  const [revokeLoading, setRevokeLoading] = useState(false);
  const [revokeWriteCardNo, setRevokeWriteCardNo] = useState('');
  const [revokeCardWritten, setRevokeCardWritten] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const resetWriteState = () => {
    setWriteCardNo('');
    setCardWritten(false);
  };

  const loadOptions = useCallback(
    async (nextKeyword?: string) => {
      try {
        // 人员搜索词只过滤人员，商品始终按全量拉取（商品下拉支持本地搜索）
        const data = await fetchManualOptions({ keyword: nextKeyword ?? keyword, wareKeyword: '' });
        setOptions(data);
        setSettleDate(data.settleDate ?? null);
        if (!form.getFieldValue('personId') && data.person && !data.person.isIcCard) {
          form.setFieldValue('personId', data.person.personId);
          setPersonInfo(data.person);
        }
        if (!repastInitRef.current) {
          repastInitRef.current = true;
          if (data.defaultRepastNo && !form.getFieldValue('repastNo')) {
            form.setFieldValue('repastNo', data.defaultRepastNo);
          }
        }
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

  useEffect(() => {
    fetchConsumeModeOptions()
      .then((result) => setModeOptions(result.options ?? []))
      .catch(() => setModeOptions([]));
  }, []);

  useEffect(() => () => window.clearTimeout(searchTimer.current), []);

  const manualModeOptions = modeOptions.length > 0
    ? modeOptions.filter((item) => item.value >= 0 && item.value <= 4)
    : MODE_OPTIONS;
  const modeLabel = useCallback(
    (value?: number | null) => modeOptions.find((item) => item.value === Number(value))?.label ?? consumeModeText(value),
    [modeOptions],
  );

  const buildRequest = (values: FormValues, repastFallback?: string): ConsumeManualRequest => ({
    personId: values.personId,
    systemNo: 'SF',
    consumeMode: values.consumeMode,
    // 统一用 ISO 8601（带 T），后端 System.Text.Json 与 WebAPI 均可直接绑定
    consumeTime: values.consumeTime?.format('YYYY-MM-DDTHH:mm:ss'),
    fund: values.fund,
    consumeCopy: values.consumeCopy,
    consumeTimeLen: values.consumeTimeLen,
    // 餐别不选时：预览取后端算出的实际餐别，提交沿用同一次预览值，保证预览与提交是同一笔口径
    repastNo: values.repastNo || repastFallback || undefined,
    mocNo: values.mocNo,
    wareId: values.wareId,
    reasonType: values.reasonType,
    reason: values.reason,
  });

  /** 输入工号/姓名/卡号服务端搜索（300ms 防抖，避免每敲一个字打一次接口） */
  const handlePersonSearch = (value: string) => {
    setKeyword(value);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      void loadOptions(value);
    }, 300);
  };

  /** 读卡选人：按读到的卡号查询人员并自动选中；同时记录卡内余额用于展示 */
  const handleCardRead = async (result: CardNoReadResult) => {
    const cardNo = (result.cardNo ?? '').trim();
    if (!cardNo) {
      message.warning('未读到有效卡号，请重新放卡');
      return;
    }
    setCardReadInfo({
      cardNo,
      mainBalance: result.card?.mainBalance,
      cardTypeNo: result.card?.cardTypeNo,
      isIcCard: result.isIcCard,
    });
    try {
      // 这里只为按卡号查人，不能用返回的 persons/wares 覆盖页面选项（否则商品和其他人员会被过滤掉）
      const data = await fetchManualOptions({ keyword: cardNo, wareKeyword: '' });
      setSettleDate(data.settleDate ?? null);
      const persons = data.persons ?? [];
      const hit = persons.find((item) => (item.cardNo ?? '').trim() === cardNo);
      if (!hit) {
        setCardReadInfo(null);
        message.warning(`卡号 ${cardNo} 没有查询到对应人员，请确认卡片已发卡或改用工号/姓名搜索`);
        return;
      }
      // 当前人员下拉里可能没有该人（比如之前按关键字搜索过），补进选项保证选中项能显示姓名
      setOptions((prev) => {
        if (!prev) return prev;
        const list = prev.persons ?? [];
        if (list.some((item) => item.personId === hit.personId)) return prev;
        return { ...prev, persons: [hit, ...list].slice(0, 20) };
      });
      cardReadPickRef.current = true;
      form.setFieldsValue({ personId: hit.personId });
      // setFieldsValue 可能不触发 onValuesChange（重复读同一张卡），用微任务兜底复位
      queueMicrotask(() => { cardReadPickRef.current = false; });
      setPersonInfo(hit);
      setPreview(null);
      setHint([]);
      resetWriteState();
      if (hit.isIcCard && result.card?.mainBalance === undefined) {
        message.warning(`已按卡号 ${cardNo} 选中 ${hit.personNo ?? ''} ${hit.personName ?? ''}，但未读到卡内余额，请重新放卡读卡`);
        return;
      }
      if (hit.isIcCard && result.card?.mainBalance !== undefined) {
        message.success(`已读卡选中 ${hit.personNo ?? ''} ${hit.personName ?? ''}，卡内余额 ¥${money(result.card.mainBalance)}`);
        return;
      }
      message.success(`已按卡号 ${cardNo} 选中 ${hit.personNo ?? ''} ${hit.personName ?? ''}`);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const doPreview = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch (error) {
      const first = (error as { errorFields?: Array<{ errors?: string[] }> }).errorFields?.[0]?.errors?.[0];
      if (first) message.warning(first);
      return;
    }
    setPreviewing(true);
    setHint([]);
    setCardWritten(false);
    try {
      const data = await previewManual(buildRequest(values));
      setPreview(data);
      const lines: string[] = [];
      if (data.belowWarn) lines.push(`补记后卡余额 ${money(data.balanceAfter)} 元，低于预警线 ${money(data.warnBalance)} 元`);
      if (data.duplicateHint) lines.push(data.duplicateHint);
      if (data.mocLimit && data.fund > data.mocLimit) lines.push(`金额超过该机限额 ${money(data.mocLimit)} 元`);
      if (data.requireCardWrite) {
        lines.push(`该人员为 IC 卡：请先读取卡号并把补记后余额 ${money(data.writeBalance ?? data.balanceAfter)} 元写入卡内，写卡成功后才能提交`);
        // 选人时已读卡拿到真实卡号，直接带入写卡校验，避免重复读一次
        if (cardReadInfo?.cardNo) setWriteCardNo(cardReadInfo.cardNo);
      }
      setHint(lines);
    } catch (error) {
      setPreview(null);
      message.error((error as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const doSubmit = async () => {
    if (!preview) {
      message.warning('请先预览');
      return;
    }
    if (preview.requireCardWrite && !cardWritten) {
      message.warning('IC 卡需先写卡，请放卡写入补记后余额再提交');
      return;
    }
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch (error) {
      const first = (error as { errorFields?: Array<{ errors?: string[] }> }).errorFields?.[0]?.errors?.[0];
      if (first) message.warning(first);
      return;
    }
    setSaving(true);
    try {
      const data = await submitManual({
        ...buildRequest(values, preview.repastNo ?? undefined),
        duplicateConfirmed: preview.duplicate,
        // IC 卡物理写卡凭据（非 IC 卡时后端忽略）
        cardWritten,
        writeCardNo: cardWritten ? writeCardNo : undefined,
      });
      message.success(data.message ?? '补录完成');
      setPreview(null);
      setHint([]);
      resetWriteState();
      form.setFieldsValue({ fund: undefined, consumeCopy: undefined, consumeTimeLen: undefined, wareId: undefined, reason: undefined });
      void loadOptions(keyword);
      void loadRecords(1, pageSize);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openRevoke = async (row: ConsumeManualRecordRow) => {
    setRevokeOpen(true);
    setRevokePreview(null);
    setRevokeWriteCardNo('');
    setRevokeCardWritten(false);
    setRevokeLoading(true);
    try {
      setRevokePreview(await previewRevokeManual(row.row.idKey));
    } catch (error) {
      message.error((error as Error).message);
      setRevokeOpen(false);
    } finally {
      setRevokeLoading(false);
    }
  };

  const submitRevoke = async () => {
    if (!revokePreview) return;
    if (revokePreview.requireCardWrite && !revokeCardWritten) {
      message.warning('IC 卡需先写卡，请放卡写入撤销后余额再确认撤销');
      return;
    }
    setRevoking(true);
    try {
      const data = await revokeManual(revokePreview.idKey, {
        cardWritten: revokeCardWritten,
        writeCardNo: revokeCardWritten ? revokeWriteCardNo : undefined,
      });
      message.success(data.message ?? '已撤销');
      setRevokeOpen(false);
      void loadRecords();
      void loadOptions(keyword);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRevoking(false);
    }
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
    { title: '模式', width: 80, render: (_, item) => modeLabel(item.row.consumeMode) },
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
          onClick={() => void openRevoke(item)}
        >
          撤销
        </Button>
      ),
    },
  ];

  const selectedPersonId = Form.useWatch('personId', form);
  const revokeBusy = revokeLoading || revoking;

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="手工补消费"
        description={
          '终端故障或网络中断导致漏刷时，由管理员补记一笔消费：新增流水（类型 1 手工补消费、来源 补录）并允许撤销\n' +
          '必填：人员、消费时间、机号、消费模式、金额、补记原因与原因说明（记份/键值模式还必填商品）；餐别不选默认当前时段；IC 卡必须读卡选人、写卡后才能提交/撤销'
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
        message={`当前结算日：${settleDate ?? '未结算'}；补记金额会同时扣减卡余额与 IC 余额，IC 卡需把补记后余额写入卡内`}
      />

      <Card title="补记" styles={{ body: { paddingBottom: 8 } }}>
        <Form<FormValues>
          form={form}
          layout="vertical"
          initialValues={{ consumeTime: dayjs(), consumeMode: 3 }}
          onValuesChange={(changed) => {
            if (changed.consumeMode !== undefined) setMode(changed.consumeMode as number);
            if (changed.personId !== undefined) {
              if (cardReadPickRef.current) {
                // 读卡选人已经写入卡片快照并重置过写卡状态，这里不要再清空
                cardReadPickRef.current = false;
                return;
              }
              const matched = (options?.persons ?? []).find((item) => item.personId === changed.personId) ?? null;
              if (matched?.isIcCard) {
                // IC 卡人员必须读卡选人，不允许从下拉里直接选
                form.setFieldsValue({ personId: undefined });
                setPersonInfo(null);
                setCardReadInfo(null);
                message.warning('该人员是 IC 卡，请点击右侧“读卡选人”读卡后选择');
                setPreview(null);
                resetWriteState();
                return;
              }
              setPersonInfo(matched);
              setCardReadInfo(null);
            }
            // 任一字段变更都会影响预览与应写卡余额，需重新预览并重新写卡
            setPreview(null);
            resetWriteState();
          }}
        >
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item label="人员" required tooltip="支持输入工号 / 姓名 / 卡号搜索，也可直接点右侧“读卡选人”">
                <Space.Compact style={{ width: '100%' }}>
                  <Form.Item
                    name="personId"
                    noStyle
                    rules={[{ required: true, message: '请选择人员' }]}
                  >
                    <Select
                      showSearch
                      filterOption={false}
                      placeholder="输入工号/姓名/卡号搜索（IC 卡请点右侧读卡选人）"
                      style={{ width: 'calc(100% - 96px)' }}
                      onSearch={handlePersonSearch}
                      options={(options?.persons ?? []).map((item) => ({
                        value: item.personId,
                        // IC 卡人员只能读卡选人，下拉里禁用（也不在未读卡时暴露余额）
                        disabled: Boolean(item.isIcCard),
                        label: item.isIcCard
                          ? `${item.personNo ?? ''} ${item.personName ?? ''}（IC 卡，请读卡选人）`
                          : `${item.personNo ?? ''} ${item.personName ?? ''}（余额 ${money(item.cardBalance)}）` +
                            `${(item.cardState ?? 0) !== 0 ? ' [卡状态异常]' : ''}`,
                      }))}
                    />
                  </Form.Item>
                  <ReadCardButton
                    variant="button"
                    size="middle"
                    text="读卡选人"
                    title="用本机读卡器读取卡号，并按卡号自动查询、选中人员"
                    onCardNoRead={(result) => void handleCardRead(result)}
                  />
                </Space.Compact>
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
            <Col span={3}>
              <Form.Item name="repastNo" label="餐别">
                <Select
                  allowClear
                  placeholder="不选默认当前时段"
                  options={(options?.repasts ?? []).map((item) => ({
                    value: item.repastNo,
                    label: item.repastName ?? item.repastNo,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={3}>
              <Form.Item name="consumeMode" label="消费模式" rules={[{ required: true, message: '请选择消费模式' }]}>
                <Select options={manualModeOptions} onChange={(value) => setMode(value)} />
              </Form.Item>
            </Col>

            <Col span={4}>
              <Form.Item
                name="fund"
                label="金额（元）"
                rules={[
                  { required: true, message: '请填写金额' },
                  { type: 'number', min: 0.01, message: '金额必须大于 0' },
                ]}
              >
                <InputNumber min={0.01} precision={2} style={{ width: '100%' }} placeholder="0.00" />
              </Form.Item>
            </Col>
            {mode === 1 || mode === 2 ? (
              <Col span={4}>
                <Form.Item name="consumeCopy" label="份数">
                  <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="不填默认 1" />
                </Form.Item>
              </Col>
            ) : null}
            {mode === 4 ? (
              <Col span={4}>
                <Form.Item name="consumeTimeLen" label="时长（分钟）">
                  <InputNumber min={0} precision={0} style={{ width: '100%' }} placeholder="可选" />
                </Form.Item>
              </Col>
            ) : null}
            <Col span={6}>
              <Form.Item
                name="wareId"
                label="商品/菜品"
                rules={[{ required: mode === 1 || mode === 2, message: '记份/键值模式必须选择商品' }]}
              >
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder={mode === 1 || mode === 2 ? '记份/键值模式必填，选定后按档案价格' : '可选，选定后按档案价格'}
                  options={(options?.wares ?? []).map((item) => ({
                    value: item.wareId,
                    label: `${item.wareNo ?? ''} ${item.wareName ?? ''}（${money(item.warePrice)}）`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item name="reasonType" label="补记原因" rules={[{ required: true, message: '请选择补记原因' }]}>
                <Select options={REASON_TYPES} placeholder="请选择" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item
                name="reason"
                label="原因说明"
                rules={[
                  { required: true, whitespace: true, message: '请填写原因说明' },
                  { max: 200, message: '不超过 200 个字' },
                ]}
              >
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
              disabled={!canCreate || !preview || Boolean(preview.requireCardWrite && !cardWritten)}
              loading={saving}
              onClick={() => void doSubmit()}
            >
              {preview?.requireCardWrite && !cardWritten ? '请先写卡再提交' : '提交补录'}
            </Button>
            <Button
              onClick={() => {
                form.resetFields();
                // resetFields 会把消费时间恢复成页面首次打开时的时间，这里重新取当前时间并回填默认餐别
                form.setFieldsValue({
                  consumeTime: dayjs(),
                  consumeMode: 3,
                  repastNo: options?.defaultRepastNo ?? undefined,
                });
                setMode(3);
                setPreview(null);
                setHint([]);
                setPersonInfo(null);
                setCardReadInfo(null);
                resetWriteState();
              }}
            >
              清空
            </Button>
          </Space>
        </Form>

        {personInfo ? (() => {
          // IC 卡余额必须读卡后显示；ID 卡直接显示库内余额
          const icCard = Boolean(personInfo.isIcCard);
          const readMatched = Boolean(cardReadInfo && cardReadInfo.cardNo === (personInfo.cardNo ?? '').trim());
          return (
            <Descriptions size="small" column={4} bordered style={{ marginTop: 12 }} title="已选人员卡片信息">
              <Descriptions.Item label="人员">
                {personInfo.personName ?? '-'} / {personInfo.personNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="部门">{personInfo.deptName ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="卡号">{personInfo.cardNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="卡类型">
                {icCard ? <Tag color="blue">IC 卡（需读卡/写卡）</Tag> : <Tag>ID 卡</Tag>}
              </Descriptions.Item>
              {icCard ? (
                <Descriptions.Item label="卡内余额（读卡）" span={2}>
                  {!readMatched
                    ? '请先读卡'
                    : cardReadInfo?.mainBalance !== undefined
                      ? money(cardReadInfo.mainBalance)
                      : '未读到金额，请重新读卡'}
                </Descriptions.Item>
              ) : (
                <Descriptions.Item label="库内余额" span={2}>
                  {money(personInfo.cardBalance)}
                </Descriptions.Item>
              )}
              <Descriptions.Item label="卡状态">{cardStateText(personInfo.cardState)}</Descriptions.Item>
            </Descriptions>
          );
        })() : null}

        {preview ? (
          <>
            <Descriptions size="small" column={4} bordered style={{ marginTop: 12 }}>
              <Descriptions.Item label="人员">
                {preview.personName ?? '-'} / {preview.personNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="卡号">{preview.cardNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="卡类型">
                {preview.isIcCard ? <Tag color="blue">IC 卡</Tag> : <Tag>ID 卡</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="餐别">{preview.repastName ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="商品">{preview.wareName ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="本次金额">{money(preview.fund)}</Descriptions.Item>
              <Descriptions.Item label="当前余额">{money(preview.cardBalance)}</Descriptions.Item>
              <Descriptions.Item label="补记后余额">{money(preview.balanceAfter)}</Descriptions.Item>
              <Descriptions.Item label="卡内余额（IC）">
                {preview.isIcCard ? money(preview.icBalance ?? preview.cardBalance) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="应写卡余额">
                {preview.requireCardWrite ? money(preview.writeBalance ?? preview.balanceAfter) : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="该机限额" span={2}>
                {money(preview.mocLimit)}
              </Descriptions.Item>
            </Descriptions>

            {preview.requireCardWrite ? (
              <>
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 10 }}
                  message={
                    `IC 卡补消费必须写卡：请先把卡放到读卡器上读取卡号，再把补记后余额 ` +
                    `${money(preview.writeBalance ?? preview.balanceAfter)} 元写入卡内，写卡成功后才能提交`
                  }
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
                      scene="MANUAL_CONSUME"
                      personId={selectedPersonId}
                      expectCardNo={writeCardNo || preview.cardNoFull || undefined}
                      text={`写入卡内余额 ¥${money(preview.writeBalance ?? preview.balanceAfter)}`}
                      tooltip="把补记后的卡内余额写入卡片（写后回读校验），成功后才可提交补录"
                      disabled={!writeCardNo}
                      payload={() => ({ mainBalance: preview.writeBalance ?? preview.balanceAfter })}
                      onWritten={(result) => {
                        setWriteCardNo(result.card?.cardNo || writeCardNo);
                        setCardWritten(true);
                      }}
                    />
                  </div>
                  {cardWritten ? (
                    <div style={{ marginTop: 6, color: '#3f8600', fontSize: 12 }}>✓ 已写卡并通过回读校验，可以提交</div>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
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

      <Modal
        open={revokeOpen}
        title={revokePreview ? `撤销补录 · 流水 ${revokePreview.idKey}` : '撤销补录'}
        width={620}
        okText="确认撤销"
        cancelText="取消"
        okButtonProps={{
          danger: true,
          disabled: !revokePreview || Boolean(revokePreview.requireCardWrite && !revokeCardWritten),
        }}
        confirmLoading={revokeBusy}
        onOk={() => void submitRevoke()}
        onCancel={() => setRevokeOpen(false)}
        destroyOnHidden
      >
        {revokePreview ? (
          <>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="人员" span={2}>
                {revokePreview.personName ?? '-'} / {revokePreview.personNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="卡号">{revokePreview.cardNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="卡类型">
                {revokePreview.isIcCard ? <Tag color="blue">IC 卡</Tag> : <Tag>ID 卡</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="消费时间">{formatTime(revokePreview.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="原补录金额">{money(revokePreview.consumeFund)}</Descriptions.Item>
              <Descriptions.Item label="应退回金额">
                <strong>{money(revokePreview.refundFund)}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="当前余额">{money(revokePreview.cardBalance)}</Descriptions.Item>
              <Descriptions.Item label="撤销后余额" span={2}>
                {money(revokePreview.balanceAfter)}
              </Descriptions.Item>
            </Descriptions>
            {revokePreview.requireCardWrite ? (
              <>
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 10 }}
                  message={
                    `IC 卡撤销补录必须写卡：请先读取卡号，再把撤销后余额 ` +
                    `${money(revokePreview.writeBalance ?? revokePreview.balanceAfter)} 元写入卡内，写卡成功后才能确认撤销`
                  }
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
                        setRevokeWriteCardNo(result.cardNo);
                        setRevokeCardWritten(false);
                      }}
                    />
                    <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>
                      {revokeWriteCardNo ? `已读到卡号 ${revokeWriteCardNo}` : '尚未读卡'}
                    </span>
                  </Space>
                  <div style={{ marginTop: 8 }}>
                    <WriteCardButton
                      scene="MANUAL_CONSUME"
                      personId={revokePreview.personId}
                      expectCardNo={revokeWriteCardNo || revokePreview.cardNoFull || undefined}
                      text={`写入卡内余额 ¥${money(revokePreview.writeBalance ?? revokePreview.balanceAfter)}`}
                      tooltip="把撤销后的卡内余额写入卡片（写后回读校验），成功后才可撤销"
                      disabled={!revokeWriteCardNo}
                      payload={() => ({ mainBalance: revokePreview.writeBalance ?? revokePreview.balanceAfter })}
                      onWritten={(result) => {
                        setRevokeWriteCardNo(result.card?.cardNo || revokeWriteCardNo);
                        setRevokeCardWritten(true);
                      }}
                    />
                  </div>
                  {revokeCardWritten ? (
                    <div style={{ marginTop: 6, color: '#3f8600', fontSize: 12 }}>✓ 已写卡并通过回读校验，可以撤销</div>
                  ) : null}
                </div>
              </>
            ) : null}
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 10 }}
              message="撤销会新增一条负数流水并加回余额，操作留痕不可删除"
            />
          </>
        ) : (
          <div style={{ padding: 24 }}>
            <ConsumeEmpty text={revokeLoading ? '正在校验…' : '预览失败'} />
          </div>
        )}
      </Modal>
    </div>
  );
}
