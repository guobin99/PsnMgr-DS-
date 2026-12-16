import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ClearOutlined, CopyOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeMocModeOption,
  ConsumeMocModeRow,
  ConsumeRepastRow,
  ConsumeTerminalOption,
} from '@/types/consume';
import {
  cleanupMocModes,
  copyMocModes,
  createMocMode,
  deleteMocMode,
  fetchMocModesByMoc,
  fetchRepasts,
  fetchTerminalOptions,
  updateMocMode,
} from '@/services/consume';
import { ConsumeHint, ConsumePageHeader, consumeModeTag, consumeModeText, formatTime, intText, money } from './shared';

/**
 * 900207 餐别消费模式。
 *
 * 终端在 ST_MOC 上有一个默认消费模式，本页为「终端 × 餐别」配置覆盖，
 * 用来实现「早餐记次、午餐按金额」这类场景。扩展字段（折扣率、限次、限额）
 * 落在 BS_MocModeExt：CS 界面不显示折扣率，但它会随终端下发。
 */
export default function ConsumeMocModePage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:mode:create');
  const canUpdate = has('consume:mode:update');
  const canDelete = has('consume:mode:delete');

  const [terminals, setTerminals] = useState<ConsumeTerminalOption[]>([]);
  const [mocNo, setMocNo] = useState<string | undefined>(undefined);
  const [repasts, setRepasts] = useState<ConsumeRepastRow[]>([]);

  const [rows, setRows] = useState<ConsumeMocModeRow[]>([]);
  const [modeOptions, setModeOptions] = useState<ConsumeMocModeOption[]>([]);
  const [summary, setSummary] = useState<{ total: number; sameAsDefault: number; message: string } | null>(null);
  const [terminal, setTerminal] = useState<Awaited<ReturnType<typeof fetchMocModesByMoc>>['terminal'] | null>(null);
  const [hint, setHint] = useState<Array<string | null>>([]);
  const [loading, setLoading] = useState(false);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeMocModeRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [copyOverwrite, setCopyOverwrite] = useState(true);
  const [copySaving, setCopySaving] = useState(false);

  const loadTerminals = useCallback(async () => {
    try {
      const result = await fetchTerminalOptions({ onlyEnabled: true });
      setTerminals(result.items ?? []);
      setMocNo((prev) => prev ?? result.items?.[0]?.mocNo ?? undefined);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载终端失败');
    }
  }, [message]);

  useEffect(() => {
    void loadTerminals();
    fetchRepasts({ pageSize: 100 })
      .then((result) => setRepasts(result.items ?? []))
      .catch(() => setRepasts([]));
  }, [loadTerminals]);

  const load = useCallback(async () => {
    if (!mocNo) return;
    setLoading(true);
    try {
      const result = await fetchMocModesByMoc(mocNo);
      setRows(result.items ?? []);
      setSummary(result.summary ?? null);
      setModeOptions(result.modeOptions ?? []);
      setTerminal(result.terminal ?? null);
      setHint([result.keyValueHint ?? null, result.csHint ?? null]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载餐别消费模式失败');
    } finally {
      setLoading(false);
    }
  }, [message, mocNo]);

  useEffect(() => {
    void load();
  }, [load]);

  const openModal = (row?: ConsumeMocModeRow) => {
    if (!mocNo) {
      message.warning('请先选择终端');
      return;
    }
    setEditing(row ?? null);
    form.setFieldsValue({
      RepastNo: row?.repastNo ?? undefined,
      ConsumeMode: row?.consumeMode ?? 1,
      DiscountRate: row?.discountRate ?? 100,
      LimitTimes: row?.limitTimes ?? undefined,
      LimitFund: row?.limitFund ?? undefined,
      Remark: row?.remark ?? '',
    });
    setOpen(true);
  };

  const submit = async () => {
    if (!mocNo) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await updateMocMode(editing.idKey, { ...values, MocNo: mocNo });
        message.success('餐别模式已更新');
      } else {
        const result = await createMocMode({ ...values, MocNo: mocNo });
        message.success(`餐别模式已新增${result.syncTaskNo ? `，下发任务 ${result.syncTaskNo}` : ''}`);
        if (result.warning) message.warning(result.warning);
      }
      setOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = (row: ConsumeMocModeRow) => {
    modal.confirm({
      title: `删除「${row.repastName ?? row.repastNo}」的模式覆盖？`,
      content: '删除后该餐别回到终端默认模式；终端参数需要重新下发才会生效。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteMocMode(row.idKey);
          message.success('已删除');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const submitCopy = async () => {
    if (!mocNo) return;
    if (copyTargets.length === 0) {
      message.warning('请选择目标终端');
      return;
    }
    setCopySaving(true);
    try {
      const result = await copyMocModes({ FromMocNo: mocNo, ToMocNos: copyTargets, Overwrite: copyOverwrite });
      message.success(`复制完成：新增 ${result.copied} 条、覆盖 ${result.overwritten} 条、失败 ${result.failed} 条`);
      setCopyOpen(false);
      setCopyTargets([]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '复制失败');
    } finally {
      setCopySaving(false);
    }
  };

  const runCleanup = () => {
    if (!mocNo) return;
    modal.confirm({
      title: '清理与默认模式一致的冗余配置？',
      content: '只删除「覆盖模式 == 终端默认模式」的行，删除后终端行为不变，配置更干净。',
      okText: '清理',
      onOk: async () => {
        try {
          const result = await cleanupMocModes({ MocNo: mocNo, Confirm: true });
          message.success(result.message ?? `已清理 ${result.removed} 条冗余配置`);
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '清理失败');
        }
      },
    });
  };

  const columns: ColumnsType<ConsumeMocModeRow> = [
    {
      title: '餐别',
      dataIndex: 'repastName',
      width: 150,
      render: (value: string | undefined, row) => (
        <div className="consume-dish-repast">
          <strong>{value ?? row.repastNo}</strong>
          <span>
            {row.bgnTime ?? '-'} ~ {row.endTime ?? '-'} · ￥{money(row.repastPrice)}
          </span>
        </div>
      ),
    },
    {
      title: '默认模式',
      dataIndex: 'defaultMode',
      width: 110,
      render: (value: number) => consumeModeTag(value),
    },
    {
      title: '覆盖模式',
      dataIndex: 'consumeMode',
      width: 130,
      render: (value: number) => (
        <Space size={4}>
          {consumeModeTag(value)}
          {value === 2 ? <Tag color="gold">需键值组</Tag> : null}
        </Space>
      ),
    },
    {
      title: '折扣率',
      dataIndex: 'discountRate',
      width: 100,
      align: 'right',
      render: (value: number | null | undefined) => (value === null || value === undefined ? '-' : `${value}%`),
    },
    {
      title: '限次',
      dataIndex: 'limitTimes',
      width: 110,
      align: 'right',
      render: (value: number | null | undefined, row) =>
        row.limitTimesInherit ? (
          <span className="consume-muted">{intText(row.repastLimitTimes)}（继承）</span>
        ) : (
          intText(value)
        ),
    },
    {
      title: '限额',
      dataIndex: 'limitFund',
      width: 130,
      align: 'right',
      render: (value: number | null | undefined, row) =>
        row.limitFundInherit ? (
          <span className="consume-muted">{money(row.repastLimitFunds)}（继承）</span>
        ) : (
          money(value)
        ),
    },
    {
      title: '与默认一致',
      dataIndex: 'sameAsDefault',
      width: 120,
      render: (value: boolean) => (value ? <Tag color="gold">冗余</Tag> : <Tag color="green">有差异</Tag>),
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (value?: string) => value || '-' },
    { title: '最后修改', dataIndex: 'updateTime', width: 160, render: (value?: string) => formatTime(value) },
    {
      title: '操作',
      key: 'action',
      width: 130,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => openModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => remove(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const terminalOptions = useMemo(
    () =>
      terminals.map((item) => ({
        value: item.mocNo,
        label: `${item.mocName ?? item.mocNo}（${item.mocNo}）${item.areaName ? ` · ${item.areaName}` : ''}`,
      })),
    [terminals],
  );

  const repastOptions = useMemo(
    () =>
      repasts.map((item) => ({
        value: item.repastNo,
        label: `${item.repastName}（${item.bgnTime ?? '-'}~${item.endTime ?? '-'}）`,
        disabled: !item.enabled,
      })),
    [repasts],
  );

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="餐别消费模式"
        description={
          '按「终端 × 餐别」配置消费模式覆盖：同一台终端可以早餐记次、午餐按金额\n' +
          '覆盖模式与终端默认模式一致时属于冗余配置，可一键清理'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading} disabled={!mocNo}>
              刷新
            </Button>
            <Button icon={<CopyOutlined />} disabled={!canUpdate || !mocNo} onClick={() => setCopyOpen(true)}>
              复制到其它终端
            </Button>
            <Button icon={<ClearOutlined />} disabled={!canUpdate || !mocNo} onClick={runCleanup}>
              清理冗余
            </Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !mocNo} onClick={() => openModal()}>
              新增餐别模式
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">终端机</span>
          <Select
            style={{ width: 340 }}
            showSearch
            optionFilterProp="label"
            placeholder="选择终端机"
            value={mocNo}
            onChange={(value) => setMocNo(value)}
            options={terminalOptions}
          />
          {terminal ? (
            <Space size={8} wrap>
              <Tag>食堂：{terminal.areaName || '-'}</Tag>
              <Tag>默认模式：{consumeModeText(terminal.consumeMode)}</Tag>
              <Tag>键值组：{terminal.keyType || '-'}</Tag>
              <Tag>折扣方案：{terminal.discountKind || '-'}</Tag>
            </Space>
          ) : null}
        </Space>
      </Card>

      <ConsumeHint items={hint} type="info" />

      {summary ? (
        <Card className="table-card consume-summary-card" styles={{ body: { padding: 14 } }}>
          <Space size={40} wrap>
            <Statistic title="餐别覆盖数" value={summary.total} />
            <Statistic title="与默认模式一致" value={summary.sameAsDefault} />
            <Typography.Text type="secondary">{summary.message}</Typography.Text>
          </Space>
        </Card>
      ) : null}

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="idKey"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1360 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该终端暂无餐别覆盖，全部按默认模式消费" /> }}
          pagination={false}
        />
      </Card>

      <Modal
        title={editing ? '修改餐别模式' : '新增餐别模式'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        okText="保存"
        destroyOnClose
        width={620}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="RepastNo" label="餐别" rules={[{ required: true, message: '请选择餐别' }]}>
            <Select showSearch optionFilterProp="label" options={repastOptions} disabled={Boolean(editing)} />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="ConsumeMode" label="覆盖模式" style={{ flex: 1 }} rules={[{ required: true, message: '请选择消费模式' }]}>
              <Select
                options={(modeOptions.length > 0
                  ? modeOptions
                  : [
                      { value: 0, label: '记次', hint: '' },
                      { value: 1, label: '记份', hint: '' },
                      { value: 2, label: '键值', hint: '' },
                      { value: 3, label: '金额', hint: '' },
                      { value: 4, label: '菜谱', hint: '' },
                      { value: 5, label: '时长', hint: '' },
                      { value: 6, label: '自定义单价', hint: '' },
                      { value: 255, label: '餐别模式', hint: '' },
                    ]
                ).map((item) => ({
                  value: item.value,
                  label: item.hint ? `${item.label}（${item.hint}）` : item.label,
                }))}
              />
            </Form.Item>
            <Form.Item name="DiscountRate" label="折扣率" style={{ width: 150 }} tooltip="100 表示不打折；保存在 BS_MocModeExt">
              <InputNumber min={0} max={100} precision={0} style={{ width: '100%' }} addonAfter="%" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="LimitTimes" label="限次" style={{ flex: 1 }} tooltip="留空表示继承餐别的限次">
              <InputNumber min={0} max={9999} precision={0} style={{ width: '100%' }} addonAfter="次" />
            </Form.Item>
            <Form.Item name="LimitFund" label="限额" style={{ flex: 1 }} tooltip="留空表示继承餐别的限额">
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
          </Space>
          <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '备注最长 50 个字符' }]}>
            <Input.TextArea rows={2} maxLength={50} showCount />
          </Form.Item>
          <Typography.Text type="secondary">
            保存后会生成下发任务；覆盖模式选「键值」时，需先在「键值设置」里给该终端配置键值组。
          </Typography.Text>
        </Form>
      </Modal>

      <Modal
        title="复制到其它终端"
        open={copyOpen}
        onCancel={() => setCopyOpen(false)}
        onOk={() => void submitCopy()}
        confirmLoading={copySaving}
        okText="开始复制"
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text>
            源终端：<b>{terminal?.mocName ?? mocNo}</b>（{rows.length} 条餐别覆盖）
          </Typography.Text>
          <Select
            mode="multiple"
            allowClear
            style={{ width: '100%' }}
            placeholder="选择目标终端（可多选）"
            value={copyTargets}
            onChange={setCopyTargets}
            optionFilterProp="label"
            options={terminalOptions.filter((item) => item.value !== mocNo)}
            maxTagCount="responsive"
          />
          <Space size={8}>
            <Switch checked={copyOverwrite} onChange={setCopyOverwrite} />
            <span className="consume-muted">目标终端已有同餐别配置时覆盖</span>
          </Space>
        </Space>
      </Modal>
    </div>
  );
}
