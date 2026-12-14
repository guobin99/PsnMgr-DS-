import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeDiscountRangeType,
  ConsumeDiscountRow,
  ConsumeRangeRow,
  ConsumeRepastRow,
} from '@/types/consume';
import {
  createDiscount,
  deleteDiscount,
  fetchDiscount,
  fetchDiscountReferences,
  fetchDiscounts,
  fetchRepasts,
  replaceDiscountRanges,
  setDiscountStatus,
  updateDiscount,
} from '@/services/consume';
import { ConsumePageHeader, enabledTag, intText, money } from './shared';

/** 六个选项位：与 LH_DiscountKind.Discount_Option 的位定义一一对应 */
const OPTION_ITEMS = [
  { value: 1, label: '客户类别打折', hint: '按客户类别取折扣率' },
  { value: 2, label: '时段打折', hint: '按餐别时段取折扣率，与「时长打折」互斥' },
  { value: 4, label: '时长打折', hint: '按消费时长取折扣率，与「时段」「分钟折算」互斥' },
  { value: 8, label: '节假日打折', hint: '按日期取折扣率' },
  { value: 16, label: '星期打折', hint: '按星期取折扣率' },
  { value: 32, label: '分钟折算', hint: '按分钟数折算金额，与「时长打折」互斥' },
];

const RANGE_TABS: Array<{ key: ConsumeDiscountRangeType; label: string; hint: string }> = [
  { key: 'timepart', label: '时段打折', hint: '按餐别 + 起止时间取折扣率' },
  { key: 'timelen', label: '时长打折', hint: '按消费时长（小时）取折扣率' },
  { key: 'minute', label: '分钟折算', hint: '按分钟区间折算金额' },
  { key: 'feast', label: '节假日打折', hint: '按日期取折扣率' },
  { key: 'week', label: '星期打折', hint: '按星期取折扣率' },
];

type RangeMap = Record<ConsumeDiscountRangeType, ConsumeRangeRow[]>;

const EMPTY_RANGES: RangeMap = { timepart: [], timelen: [], minute: [], feast: [], week: [] };

/**
 * 900206 打折类型。
 *
 * 一个方案（LH_DiscountKind）可同时启用六类规则中的若干类，规则区间分别落在五张子表里。
 * 两个互斥对：时段 ↔ 时长、分钟折算 ↔ 时长；勾选冲突由后端返回 40406，页面预先拦一层。
 * 区间保存是「全量替换」：把当前页签的整张表提交上去，后端在同一事务内先删后插。
 */
export default function ConsumeDiscountPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:discount:create');
  const canUpdate = has('consume:discount:update');
  const canDelete = has('consume:discount:delete');

  const [rows, setRows] = useState<ConsumeDiscountRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);

  const [repasts, setRepasts] = useState<ConsumeRepastRow[]>([]);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeDiscountRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [option, setOption] = useState(0);

  const [rangeOpen, setRangeOpen] = useState(false);
  const [rangeKind, setRangeKind] = useState<ConsumeDiscountRow | null>(null);
  const [rangeTab, setRangeTab] = useState<ConsumeDiscountRangeType>('timepart');
  const [rangeMap, setRangeMap] = useState<RangeMap>(EMPTY_RANGES);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [rangeSaving, setRangeSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchDiscounts({
        keyword: keyword.trim() || undefined,
        enabled: enabledFilter,
        page,
        pageSize,
      });
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载打折方案失败');
    } finally {
      setLoading(false);
    }
  }, [enabledFilter, keyword, message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    fetchRepasts({ pageSize: 100 })
      .then((result) => setRepasts(result.items ?? []))
      .catch(() => setRepasts([]));
  }, []);

  const openModal = (row?: ConsumeDiscountRow) => {
    setEditing(row ?? null);
    setOption(row?.option ?? 0);
    form.setFieldsValue({
      Name: row?.name ?? '',
      DefaultFund: row?.defaultFund ?? 0,
      AlarmOverTime: row?.alarmOverTime ?? 0,
      IsLeastConsume: row?.isLeastConsume ?? false,
      LeastFund: row?.leastFund ?? 0,
      Remark: row?.remark ?? '',
      Enabled: row?.enabled ?? true,
    });
    setOpen(true);
  };

  const toggleOption = (value: number, checked: boolean) => {
    const next = checked ? option | value : option & ~value;
    // 互斥对在页面上先拦一层，避免提交后才报 40406
    if (checked && value === 4 && (next & 2) !== 0) {
      message.warning('「时长打折」与「时段打折」不能同时启用，请先取消时段打折');
      return;
    }
    if (checked && value === 4 && (next & 32) !== 0) {
      message.warning('「时长打折」与「分钟折算」不能同时启用，请先取消分钟折算');
      return;
    }
    if (checked && (value === 2 || value === 32) && (next & 4) !== 0) {
      message.warning('「时长打折」已启用，不能再启用时段打折或分钟折算');
      return;
    }
    setOption(next);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const removedBits = editing ? editing.option & ~option : 0;
    const riskBits = removedBits & (2 | 4 | 8 | 16 | 32);
    const run = async (confirmRemoveRanges: boolean) => {
      setSaving(true);
      try {
        const payload = { ...values, Option: option, ConfirmRemoveRanges: confirmRemoveRanges };
        if (editing) {
          const result = await updateDiscount(editing.kind, payload);
          message.success(
            result.removedRanges
              ? `方案已更新，同时清理了 ${result.removedRanges} 条已停用规则的区间`
              : '方案已更新',
          );
        } else {
          const result = await createDiscount(payload);
          message.success(`方案已新增，编号 ${result.kind}（${result.optionText}）`);
        }
        setOpen(false);
        await load();
      } catch (error) {
        message.error(error instanceof Error ? error.message : '保存方案失败');
      } finally {
        setSaving(false);
      }
    };

    if (editing && riskBits !== 0) {
      modal.confirm({
        title: '取消勾选的规则会被清空',
        content: '取消勾选意味着该规则停用，已配置的区间将被删除（不可恢复）。确认继续？',
        okText: '继续保存',
        okButtonProps: { danger: true },
        onOk: () => run(true),
      });
      return;
    }
    await run(false);
  };

  const toggleStatus = (row: ConsumeDiscountRow) => {
    const next = !row.enabled;
    modal.confirm({
      title: `${next ? '启用' : '停用'}方案「${row.name}」？`,
      content: next ? '启用后终端可按该方案取折扣率。' : '停用后终端不再使用该方案，建议先把引用该方案的终端改到其它方案。',
      okButtonProps: { danger: !next },
      onOk: async () => {
        try {
          await setDiscountStatus(row.kind, { Enabled: next });
          message.success(next ? '已启用' : '已停用');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const remove = async (row: ConsumeDiscountRow) => {
    try {
      const reference = await fetchDiscountReferences(row.kind);
      if (!reference.deletable) {
        message.warning(reference.message ?? '该方案被终端引用，不能删除；可改为停用');
        return;
      }
      modal.confirm({
        title: `删除方案「${row.name}」？`,
        content: `将同时删除该方案下的 ${row.ruleCount} 条规则区间，不可恢复。`,
        okText: '删除',
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            await deleteDiscount(row.kind);
            message.success('方案已删除');
            await load();
          } catch (error) {
            message.error(error instanceof Error ? error.message : '删除失败');
          }
        },
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const openRanges = async (row: ConsumeDiscountRow) => {
    setRangeKind(row);
    setRangeTab('timepart');
    setRangeOpen(true);
    setRangeLoading(true);
    try {
      const detail = await fetchDiscount(row.kind);
      setRangeMap({
        timepart: detail.timePart ?? [],
        timelen: detail.timeLen ?? [],
        minute: detail.minute ?? [],
        feast: detail.feast ?? [],
        week: detail.week ?? [],
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载区间失败');
    } finally {
      setRangeLoading(false);
    }
  };

  const patchRow = (type: ConsumeDiscountRangeType, index: number, patch: Partial<ConsumeRangeRow>) => {
    setRangeMap((prev) => ({
      ...prev,
      [type]: prev[type].map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  };

  const addRow = (type: ConsumeDiscountRangeType) => {
    const blank: ConsumeRangeRow =
      type === 'timepart'
        ? { bgn: '11:00', end: '13:00', discountNum: 90 }
        : type === 'timelen'
          ? { bgnFloat: 0, endFloat: 1, discountNum: 90 }
          : type === 'minute'
            ? { bgnValue: 0, endValue: 30, extra: 0 }
            : type === 'feast'
              ? { date: dayjs().format('YYYY-MM-DD'), discountNum: 90 }
              : { weekNo: 6, discountNum: 90 };
    setRangeMap((prev) => ({ ...prev, [type]: [...prev[type], blank] }));
  };

  const removeRow = (type: ConsumeDiscountRangeType, index: number) => {
    setRangeMap((prev) => ({ ...prev, [type]: prev[type].filter((_, itemIndex) => itemIndex !== index) }));
  };

  const saveRanges = async () => {
    if (!rangeKind) return;
    setRangeSaving(true);
    try {
      const items = rangeMap[rangeTab];
      const result = await replaceDiscountRanges(rangeKind.kind, rangeTab, items);
      message.success(`${RANGE_TABS.find((item) => item.key === rangeTab)?.label}保存成功，共 ${result.count} 条`);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存区间失败');
    } finally {
      setRangeSaving(false);
    }
  };

  const columns: ColumnsType<ConsumeDiscountRow> = [
    {
      title: '编号',
      dataIndex: 'kind',
      width: 70,
      render: (value: number) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '方案名称', dataIndex: 'name', width: 170, ellipsis: true },
    {
      title: '默认消费额',
      dataIndex: 'defaultFund',
      width: 120,
      align: 'right',
      render: (value: number) => money(value),
    },
    {
      title: '启用的规则',
      dataIndex: 'optionText',
      width: 240,
      render: (value: string | undefined) =>
        value && value !== '未启用任何规则' ? (
          <Space size={[4, 4]} wrap>
            {value.split('、').map((item) => (
              <Tag key={item} color="blue" bordered={false}>
                {item}
              </Tag>
            ))}
          </Space>
        ) : (
          <Tag color="gold">未启用任何规则</Tag>
        ),
    },
    {
      title: '区间数',
      dataIndex: 'ruleCount',
      width: 90,
      align: 'right',
      render: (value: number) => intText(value),
    },
    {
      title: '引用终端',
      dataIndex: 'mocCount',
      width: 100,
      align: 'right',
      render: (value: number) => (value > 0 ? `${intText(value)} 台` : <span className="consume-muted">-</span>),
    },
    {
      title: '最低消费',
      dataIndex: 'isLeastConsume',
      width: 130,
      render: (value: boolean, row) =>
        value ? <span>≥ {money(row.leastFund)}</span> : <span className="consume-muted">不限制</span>,
    },
    { title: '超时报警', dataIndex: 'alarmOverTime', width: 100, align: 'right', render: (v: number) => (v ? `${v} 分钟` : '-') },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (value: boolean) => enabledTag(value) },
    {
      title: '操作',
      key: 'action',
      width: 210,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => openModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" icon={<SettingOutlined />} onClick={() => void openRanges(row)}>
            规则区间
          </Button>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => toggleStatus(row)}>
            {row.enabled ? '停用' : '启用'}
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => void remove(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const currentRanges = useMemo(() => rangeMap[rangeTab] ?? [], [rangeMap, rangeTab]);

  const rangeColumns = useMemo<ColumnsType<ConsumeRangeRow>>(() => {
    const actionColumn: ColumnsType<ConsumeRangeRow>[number] = {
      title: '',
      key: 'action',
      width: 60,
      render: (_, __, index) => (
        <Tooltip title="删除此行">
          <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => removeRow(rangeTab, index)} />
        </Tooltip>
      ),
    };

    if (rangeTab === 'timepart') {
      return [
        {
          title: '开始时间',
          dataIndex: 'bgn',
          width: 110,
          render: (value: string | undefined, __, index) => (
            <Input
              value={value ?? ''}
              placeholder="HH:mm"
              onChange={(event) => patchRow(rangeTab, index, { bgn: event.target.value })}
            />
          ),
        },
        {
          title: '结束时间',
          dataIndex: 'end',
          width: 110,
          render: (value: string | undefined, __, index) => (
            <Input
              value={value ?? ''}
              placeholder="HH:mm"
              onChange={(event) => patchRow(rangeTab, index, { end: event.target.value })}
            />
          ),
        },
        {
          title: '折扣率',
          dataIndex: 'discountNum',
          width: 110,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={100}
              value={value ?? 0}
              style={{ width: '100%' }}
              addonAfter="%"
              onChange={(next) => patchRow(rangeTab, index, { discountNum: next ?? 0 })}
            />
          ),
        },
        {
          title: '备注',
          dataIndex: 'remark',
          render: (value: string | undefined, __, index) => (
            <Input value={value ?? ''} onChange={(event) => patchRow(rangeTab, index, { remark: event.target.value })} />
          ),
        },
        actionColumn,
      ];
    }

    if (rangeTab === 'timelen') {
      return [
        {
          title: '开始时长（小时）',
          dataIndex: 'bgnFloat',
          width: 150,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={24}
              step={0.5}
              value={value ?? 0}
              style={{ width: '100%' }}
              onChange={(next) => patchRow(rangeTab, index, { bgnFloat: next ?? 0 })}
            />
          ),
        },
        {
          title: '结束时长（小时）',
          dataIndex: 'endFloat',
          width: 150,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={24}
              step={0.5}
              value={value ?? 0}
              style={{ width: '100%' }}
              onChange={(next) => patchRow(rangeTab, index, { endFloat: next ?? 0 })}
            />
          ),
        },
        {
          title: '折扣率',
          dataIndex: 'discountNum',
          width: 110,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={100}
              value={value ?? 0}
              style={{ width: '100%' }}
              addonAfter="%"
              onChange={(next) => patchRow(rangeTab, index, { discountNum: next ?? 0 })}
            />
          ),
        },
        {
          title: '备注',
          dataIndex: 'remark',
          render: (value: string | undefined, __, index) => (
            <Input value={value ?? ''} onChange={(event) => patchRow(rangeTab, index, { remark: event.target.value })} />
          ),
        },
        actionColumn,
      ];
    }

    if (rangeTab === 'minute') {
      return [
        {
          title: '开始分钟',
          dataIndex: 'bgnValue',
          width: 130,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={1440}
              value={value ?? 0}
              style={{ width: '100%' }}
              onChange={(next) => patchRow(rangeTab, index, { bgnValue: next ?? 0 })}
            />
          ),
        },
        {
          title: '结束分钟',
          dataIndex: 'endValue',
          width: 130,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={1440}
              value={value ?? 0}
              style={{ width: '100%' }}
              onChange={(next) => patchRow(rangeTab, index, { endValue: next ?? 0 })}
            />
          ),
        },
        {
          title: '折算分钟',
          dataIndex: 'extra',
          width: 130,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={1440}
              value={value ?? 0}
              style={{ width: '100%' }}
              onChange={(next) => patchRow(rangeTab, index, { extra: next ?? 0 })}
            />
          ),
        },
        {
          title: '备注',
          dataIndex: 'remark',
          render: (value: string | undefined, __, index) => (
            <Input value={value ?? ''} onChange={(event) => patchRow(rangeTab, index, { remark: event.target.value })} />
          ),
        },
        actionColumn,
      ];
    }

    if (rangeTab === 'feast') {
      return [
        {
          title: '日期',
          dataIndex: 'date',
          width: 170,
          render: (value: string | undefined, __, index) => (
            <DatePicker
              style={{ width: '100%' }}
              value={value ? dayjs(value) : undefined}
              onChange={(next) => patchRow(rangeTab, index, { date: next ? next.format('YYYY-MM-DD') : undefined })}
            />
          ),
        },
        {
          title: '折扣率',
          dataIndex: 'discountNum',
          width: 110,
          render: (value: number | undefined, __, index) => (
            <InputNumber
              min={0}
              max={100}
              value={value ?? 0}
              style={{ width: '100%' }}
              addonAfter="%"
              onChange={(next) => patchRow(rangeTab, index, { discountNum: next ?? 0 })}
            />
          ),
        },
        {
          title: '备注',
          dataIndex: 'remark',
          render: (value: string | undefined, __, index) => (
            <Input value={value ?? ''} onChange={(event) => patchRow(rangeTab, index, { remark: event.target.value })} />
          ),
        },
        actionColumn,
      ];
    }

    return [
      {
        title: '星期',
        dataIndex: 'weekNo',
        width: 150,
        render: (value: number | undefined, __, index) => (
          <Select
            style={{ width: '100%' }}
            value={value ?? undefined}
            onChange={(next) => patchRow(rangeTab, index, { weekNo: next })}
            options={['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((name, itemIndex) => ({
              value: itemIndex + 1,
              label: name,
            }))}
          />
        ),
      },
      {
        title: '折扣率',
        dataIndex: 'discountNum',
        width: 110,
        render: (value: number | undefined, __, index) => (
          <InputNumber
            min={0}
            max={100}
            value={value ?? 0}
            style={{ width: '100%' }}
            addonAfter="%"
            onChange={(next) => patchRow(rangeTab, index, { discountNum: next ?? 0 })}
          />
        ),
      },
      {
        title: '备注',
        dataIndex: 'remark',
        render: (value: string | undefined, __, index) => (
          <Input value={value ?? ''} onChange={(event) => patchRow(rangeTab, index, { remark: event.target.value })} />
        ),
      },
      actionColumn,
    ];
  }, [rangeTab, repasts]);

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="打折类型"
        description={
          '一个方案是一套折扣规则，可同时启用时段、时长、节假日、星期等若干类\n' +
          '互斥关系：时段 ↔ 时长、分钟折算 ↔ 时长；同类区间不允许重叠'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={() => openModal()}>
              新增方案
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <Input
            allowClear
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            placeholder="搜索方案名称"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
          />
          <Select
            allowClear
            style={{ width: 130 }}
            placeholder="状态"
            value={enabledFilter}
            onChange={(value) => {
              setEnabledFilter(value);
              setPage(1);
            }}
            options={[
              { value: true, label: '仅启用' },
              { value: false, label: '仅停用' },
            ]}
          />
          <span className="consume-muted">共 {intText(total)} 个方案</span>
        </Space>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="kind"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1480 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无打折方案" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      {/* 方案基本信息 */}
      <Modal
        title={editing ? `修改方案（${editing.kind}）` : '新增打折方案'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        okText="保存"
        width={680}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="Name"
              label="方案名称"
              style={{ flex: 1 }}
              rules={[
                { required: true, message: '请输入方案名称' },
                { max: 30, message: '名称最长 30 个字符' },
              ]}
            >
              <Input placeholder="例如：员工餐 9 折" />
            </Form.Item>
            <Form.Item
              name="DefaultFund"
              label="默认消费额"
              style={{ width: 160 }}
              rules={[{ required: true, message: '请输入默认消费额' }]}
              tooltip="未命中任何区间时按该金额计价"
            >
              <InputNumber min={0.01} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="AlarmOverTime" label="超时报警" style={{ width: 150 }} tooltip="0 表示不报警，单位分钟">
              <InputNumber min={0} max={1440} precision={0} style={{ width: '100%' }} addonAfter="分钟" />
            </Form.Item>
          </Space>

          <Form.Item label="启用的规则" required>
            <div className="consume-option-grid">
              {OPTION_ITEMS.map((item) => (
                <Checkbox
                  key={item.value}
                  checked={(option & item.value) !== 0}
                  onChange={(event) => toggleOption(item.value, event.target.checked)}
                >
                  <span className="consume-option-label">{item.label}</span>
                  <span className="consume-option-hint">{item.hint}</span>
                </Checkbox>
              ))}
            </div>
          </Form.Item>

          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="IsLeastConsume" label="启用最低消费" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item
              name="LeastFund"
              label="最低消费金额"
              style={{ width: 200 }}
              dependencies={['IsLeastConsume']}
              rules={[
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!getFieldValue('IsLeastConsume')) return Promise.resolve();
                    if (value === undefined || value === null || value < 0) return Promise.reject(new Error('请输入最低消费金额'));
                    return Promise.resolve();
                  },
                }),
              ]}
            >
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
          </Space>

          <Form.Item name="Remark" label="备注" rules={[{ max: 100, message: '备注最长 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount />
          </Form.Item>
          <Form.Item name="Enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Typography.Text type="secondary">
            方案编号为自增列（LH_DiscountKind），由库生成；修改方案时若取消勾选规则，将提示是否清理对应区间。
          </Typography.Text>
        </Form>
      </Modal>

      {/* 规则区间 */}
      <Drawer
        width={880}
        open={rangeOpen}
        onClose={() => setRangeOpen(false)}
        title={
          rangeKind ? `规则区间：${rangeKind.name}（${rangeKind.kind}）` : '规则区间'
        }
        extra={
          <Space>
            <Button icon={<PlusOutlined />} disabled={!canUpdate} onClick={() => addRow(rangeTab)}>
              新增一行
            </Button>
            <Button type="primary" loading={rangeSaving} disabled={!canUpdate} onClick={() => void saveRanges()}>
              保存当前页签
            </Button>
          </Space>
        }
      >
        <Typography.Paragraph type="secondary" className="consume-hint-text">
          区间保存为全量替换：当前页签的整张表就是保存后的结果。同类区间不允许重叠，保存时由后端校验；
          未勾选的规则即使配了区间也不会生效。
        </Typography.Paragraph>
        <Tabs
          activeKey={rangeTab}
          onChange={(key) => setRangeTab(key as ConsumeDiscountRangeType)}
          items={RANGE_TABS.map((tab) => ({
            key: tab.key,
            label: `${tab.label}（${rangeMap[tab.key]?.length ?? 0}）`,
            children: (
              <>
                <Typography.Text type="secondary">{tab.hint}</Typography.Text>
                <Table
                  style={{ marginTop: 8 }}
                  size="small"
                  rowKey={(_, index) => `${tab.key}-${index}`}
                  loading={rangeLoading}
                  dataSource={rangeMap[tab.key] ?? []}
                  columns={rangeTab === tab.key ? rangeColumns : []}
                  pagination={false}
                  locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无区间，点右上角新增一行" /> }}
                />
              </>
            ),
          }))}
        />
        {currentRanges.length === 0 ? (
          <Typography.Text type="secondary">当前页签没有区间：若该规则已勾选，终端将按默认消费额计价。</Typography.Text>
        ) : null}
      </Drawer>
    </div>
  );
}
