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
  Modal,
  Radio,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ReloadOutlined, SearchOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import type {
  ConsumeCorrectionCandidate,
  ConsumeCorrectionPreview,
  ConsumeCorrectionResult,
  ConsumeTraceRow,
} from '@/types/consume-biz';
import {
  exportCorrections,
  fetchCorrectionCandidates,
  fetchCorrectionResult,
  previewCorrection,
  submitCorrection,
} from '@/services/consume-biz';
import { fetchConsumeModeOptions } from '@/services/consume';
import { ConsumeDeptSelect, ConsumeEmpty, ConsumePageHeader, formatTime, money, consumeModeText } from '../shared';

/**
 * 900222 消费纠错。
 *
 * 三步同事务（文档 5.4）：原流水改 Data_Type=3 → 插一条负数冲销记录 → 卡上三余额回退。
 * 页面只负责“选流水 → 预览 → 提交”，四条不可纠错的判定（已纠错/已结算/已冲正/卡状态）
 * 由后端在候选列表与预览两处各判一次，前端不做二次计算。
 */
const REASON_TYPES = [
  { value: 1, label: '金额错误' },
  { value: 2, label: '重复扣款' },
  { value: 3, label: '终端错刷' },
  { value: 4, label: '人员错认' },
  { value: 9, label: '其他' },
];

export default function ConsumeCorrectionPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:correction:create');
  const canExport = has('consume:correction:export');

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('day'), dayjs().endOf('day')]);
  const [keyword, setKeyword] = useState('');
  const [deptId, setDeptId] = useState<number | null>(null);
  const [deptNo, setDeptNo] = useState<string | undefined>(undefined);
  const [mocNo, setMocNo] = useState('');
  const [onlyCorrectable, setOnlyCorrectable] = useState(false);

  const [rows, setRows] = useState<ConsumeCorrectionCandidate[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  const [settleDate, setSettleDate] = useState<string | null>(null);
  // 消费模式文案取自系统参数 MODE_SF
  const [modeOptions, setModeOptions] = useState<Array<{ value: number; label: string }>>([]);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<ConsumeCorrectionPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<{ reasonType: number; reason?: string }>();
  // IC 卡物理写卡：读卡取真实卡号（防拿错卡），写卡成功后才允许提交
  const [writeCardNo, setWriteCardNo] = useState<string>('');
  const [cardWritten, setCardWritten] = useState(false);

  const [resultOpen, setResultOpen] = useState(false);
  const [result, setResult] = useState<ConsumeCorrectionResult | null>(null);

  const [exporting, setExporting] = useState(false);

  const query = useMemo(
    () => ({
      beginTime: range[0].format('YYYY-MM-DD HH:mm:ss'),
      endTime: range[1].format('YYYY-MM-DD HH:mm:ss'),
      keyword: keyword.trim() || undefined,
      deptNo,
      mocNo: mocNo.trim() || undefined,
    }),
    [keyword, deptNo, mocNo, range],
  );

  const load = useCallback(
    async (nextPage = page, nextSize = pageSize) => {
      setLoading(true);
      try {
        const data = await fetchCorrectionCandidates({ ...query, page: nextPage, pageSize: nextSize });
        setRows(data.items ?? []);
        setTotal(data.total ?? 0);
        setPage(data.page ?? nextPage);
        setPageSize(data.pageSize ?? nextSize);
        setSettleDate(data.settleDate ?? null);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [message, page, pageSize, query],
  );

  useEffect(() => {
    void load(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    fetchConsumeModeOptions()
      .then((result) => setModeOptions(result.options ?? []))
      .catch(() => setModeOptions([]));
  }, []);

  const modeLabel = useCallback(
    (value?: number | null) => modeOptions.find((item) => item.value === Number(value))?.label ?? consumeModeText(value),
    [modeOptions],
  );

  const visibleRows = useMemo(
    () => (onlyCorrectable ? rows.filter((item) => item.canCorrect) : rows),
    [onlyCorrectable, rows],
  );

  const openPreview = async (item: ConsumeCorrectionCandidate) => {
    setPreviewOpen(true);
    setPreview(null);
    setPreviewLoading(true);
    form.resetFields();
    setWriteCardNo('');
    setCardWritten(false);
    try {
      const data = await previewCorrection(item.row.idKey);
      setPreview(data);
    } catch (error) {
      message.error((error as Error).message);
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const submit = async () => {
    if (!preview) return;
    if (preview.requireCardWrite && !cardWritten) {
      message.warning('IC 卡需先写卡，请放卡写入退款后余额再提交');
      return;
    }
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      const data = await submitCorrection({
        idKey: preview.idKey,
        reasonType: values.reasonType,
        reason: values.reason,
        // 预览下发的确认码：后端据此判断“确实预览过”，5 分钟有效
        confirmToken: preview.confirmToken,
        // IC 卡物理写卡凭据（非 IC 卡时后端忽略）
        cardWritten,
        writeCardNo: cardWritten ? writeCardNo : undefined,
      });
      message.success(data.message ?? '纠错完成');
      setPreviewOpen(false);
      if (!data.idempotent) {
        setResult(data);
        setResultOpen(true);
      }
      void load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const openResult = async (idKey: number) => {
    setResultOpen(true);
    setResult(null);
    try {
      setResult(await fetchCorrectionResult(idKey));
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const onExport = async () => {
    setExporting(true);
    try {
      await exportCorrections(query);
      message.success('导出完成，已开始下载');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const columns: ColumnsType<ConsumeCorrectionCandidate> = [
    {
      title: '状态',
      width: 96,
      fixed: 'left',
      render: (_, item) =>
        item.canCorrect ? <Tag color="green">可纠错</Tag> : <Tag color="red">不可纠错</Tag>,
    },
    { title: '流水号', width: 100, render: (_, item) => item.row.idKey },
    {
      title: '消费时间',
      width: 160,
      render: (_, item) => formatTime(item.row.consumeTime),
    },
    {
      title: '人员',
      width: 170,
      render: (_, item) => (
        <Space direction="vertical" size={0}>
          <span>{item.row.personName ?? '-'}</span>
          <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>
            {item.row.personNo ?? '-'} / {item.row.deptName ?? '-'}
          </span>
        </Space>
      ),
    },
    { title: '机号', width: 100, render: (_, item) => item.row.mocNo ?? '-' },
    { title: '餐别', width: 110, render: (_, item) => item.row.repastName ?? item.row.repastNo ?? '-' },
    { title: '模式', width: 80, render: (_, item) => modeLabel(item.row.consumeMode) },
    {
      title: '金额',
      width: 110,
      align: 'right',
      render: (_, item) => <span style={{ color: '#cf1322' }}>{money(item.row.consumeFund)}</span>,
    },
    { title: '卡余额', width: 110, align: 'right', render: (_, item) => money(item.row.cardBalance) },
    {
      title: '不可纠错原因',
      render: (_, item) =>
        item.canCorrect ? (
          <span style={{ color: 'var(--ant-color-text-secondary)' }}>-</span>
        ) : (
          <Tooltip title={item.blockReason ?? ''}>
            <span style={{ color: '#cf1322' }}>{item.blockReason ?? '不满足纠错条件'}</span>
          </Tooltip>
        ),
    },
    {
      title: '操作',
      width: 130,
      fixed: 'right',
      render: (_, item) => (
        <Space size={0}>
          <Button
            type="link"
            size="small"
            icon={<UndoOutlined />}
            disabled={!canCreate || !item.canCorrect}
            onClick={() => void openPreview(item)}
          >
            纠错
          </Button>
          <Button type="link" size="small" onClick={() => void openResult(item.row.idKey)}>
            结果
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="消费纠错"
        description={
          '对错误消费做冲销：原流水标记为“已纠错”、写入一条负数冲销流水、卡上余额同步回退\n' +
          '已纠错、已结算（结算日之前）、已冲正、卡状态异常的流水不可纠错；提交前必须预览，确认码 5 分钟内有效'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              disabled={!canExport}
              loading={exporting}
              onClick={() => void onExport()}
            >
              导出
            </Button>
          </Space>
        }
      />

      <Alert
        type="info"
        showIcon
        className="consume-hint"
        message={`当前结算日：${settleDate ?? '未结算'}；结算日（含）之前的流水不可纠错，跨期更正请走“异常与冲正”`}
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <DatePicker.RangePicker
            showTime
            allowClear={false}
            style={{ width: 360 }}
            value={range}
            onChange={(value) => setRange(value as [Dayjs, Dayjs])}
          />
          <Input
            allowClear
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder="工号 / 姓名 / 卡号"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={() => void load(1)}
            suffix={
              <ReadCardButton
                variant="icon"
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡"
                title="用本机读卡器读取卡号后自动填入查询条件"
                onCardNoRead={(result) => {
                  if (!result.cardNo) return;
                  // 只改关键词：useEffect([query]) 会自动按新卡号重新查询
                  setKeyword(result.cardNo);
                }}
              />
            }
          />
          <ConsumeDeptSelect
            value={deptId}
            onChange={(nextId, nextNo) => {
              setDeptId(nextId);
              setDeptNo(nextNo);
            }}
          />
          <Input
            allowClear
            style={{ width: 120 }}
            placeholder="机号"
            value={mocNo}
            onChange={(event) => setMocNo(event.target.value)}
          />
          <Button
            type={onlyCorrectable ? 'primary' : 'default'}
            onClick={() => setOnlyCorrectable((prev) => !prev)}
          >
            只看可纠错
          </Button>
          <Button type="primary" icon={<SearchOutlined />} onClick={() => void load(1)} loading={loading}>
            查询
          </Button>
        </Space>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <Table<ConsumeCorrectionCandidate>
          rowKey={(item) => item.row.idKey}
          size="small"
          loading={loading}
          columns={columns}
          dataSource={visibleRows}
          scroll={{ x: 1400 }}
          locale={{ emptyText: <ConsumeEmpty text="该时间段没有可纠错的流水" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [50, 100, 200],
            showTotal: (value) => `共 ${value} 笔`,
            onChange: (nextPage, nextSize) => void load(nextPage, nextSize),
          }}
        />
      </Card>

      <Modal
        open={previewOpen}
        title={preview ? `纠错预览 · 流水 ${preview.idKey}` : '纠错预览'}
        width={640}
        okText="确认纠错"
        cancelText="取消"
        confirmLoading={previewLoading || submitting}
        okButtonProps={{ disabled: !preview || Boolean(preview?.requireCardWrite && !cardWritten), danger: true }}
        onOk={() => void submit()}
        onCancel={() => setPreviewOpen(false)}
        destroyOnHidden
      >
        {preview ? (
          <>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="人员" span={2}>
                {preview.personName ?? '-'} / {preview.personNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="卡号" span={2}>
                {preview.cardNo ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="原消费时间">{formatTime(preview.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="原消费金额">{money(preview.consumeFund)}</Descriptions.Item>
              <Descriptions.Item label="退回金额">
                <strong>{money(preview.refundFund)}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="小账户退回">{money(preview.smallRefund)}</Descriptions.Item>
              <Descriptions.Item label="当前卡余额">{money(preview.cardBalance)}</Descriptions.Item>
              <Descriptions.Item label="纠错后余额">{money(preview.balanceAfter)}</Descriptions.Item>
            </Descriptions>
            <Form form={form} layout="vertical" style={{ marginTop: 12 }} initialValues={{ reasonType: 1 }}>
              <Form.Item
                name="reasonType"
                label="纠错原因"
                rules={[{ required: true, message: '请选择纠错原因' }]}
              >
                <Radio.Group optionType="button" buttonStyle="solid" options={REASON_TYPES} />
              </Form.Item>
              <Form.Item name="reason" label="原因说明" rules={[{ max: 200, message: '不超过 200 个字' }]}>
                <Input.TextArea rows={3} maxLength={200} showCount placeholder="例如：终端重复刷了一次，已与现场确认" />
              </Form.Item>
            </Form>
            {preview.requireCardWrite ? (
              <Alert
                type="info"
                showIcon
                style={{ marginTop: 4 }}
                message="IC 卡纠错：请先把卡放到读卡器上读卡，再将退款后的余额写入卡内，写卡成功后才能确认纠错"
              />
            ) : null}
            {preview.requireCardWrite ? (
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
                    scene="CORRECTION"
                    personId={preview.idKey}
                    requestNo={preview.confirmToken}
                    expectCardNo={writeCardNo || preview.cardNoFull || undefined}
                    text={`写入卡内余额 ¥${money(preview.writeBalance ?? preview.balanceAfter)}`}
                    tooltip="把退款后的主账户余额写入卡片（与充值同口径，写后回读校验），成功后才可确认纠错"
                    disabled={!writeCardNo}
                    payload={() => ({ mainBalance: preview.writeBalance ?? preview.balanceAfter })}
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
            ) : null}
            <Alert
              type="warning"
              showIcon
              message="提交后原流水被标记为已纠错，并新增一条负数冲销流水；操作留痕不可删除"
            />
          </>
        ) : (
          <div style={{ padding: 24 }}>
            <ConsumeEmpty text={previewLoading ? '正在校验…' : '预览失败'} />
          </div>
        )}
      </Modal>

      <Drawer
        open={resultOpen}
        width={760}
        title="纠错结果与留痕"
        onClose={() => setResultOpen(false)}
        destroyOnHidden
      >
        {result ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            {result.source ? (
              <Descriptions size="small" column={2} bordered title="被纠错的原流水">
                <Descriptions.Item label="流水号">{result.source.idKey}</Descriptions.Item>
                <Descriptions.Item label="消费时间">{formatTime(result.source.consumeTime)}</Descriptions.Item>
                <Descriptions.Item label="金额">{money(result.source.consumeFund)}</Descriptions.Item>
                <Descriptions.Item label="当前类型">类型 {result.source.dataType}</Descriptions.Item>
              </Descriptions>
            ) : null}
            {result.reversal ? (
              <Descriptions size="small" column={2} bordered title="冲销流水">
                <Descriptions.Item label="流水号">{result.reversal.idKey}</Descriptions.Item>
                <Descriptions.Item label="消费时间">{formatTime(result.reversal.consumeTime)}</Descriptions.Item>
                <Descriptions.Item label="金额">{money(result.reversal.consumeFund)}</Descriptions.Item>
                <Descriptions.Item label="卡余额">{money(result.reversal.cardBalance)}</Descriptions.Item>
              </Descriptions>
            ) : null}
            <Table<ConsumeTraceRow>
              rowKey="logId"
              size="small"
              title={() => '处理留痕'}
              dataSource={result.logs ?? []}
              pagination={false}
              locale={{ emptyText: <ConsumeEmpty text="无留痕记录" /> }}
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
          </Space>
        ) : (
          <ConsumeEmpty text="加载中…" />
        )}
      </Drawer>
    </div>
  );
}
