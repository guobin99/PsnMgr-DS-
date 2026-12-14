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
  Space,
  Switch,
  Table,
  TimePicker,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { ConsumeRepastLane, ConsumeRepastRow } from '@/types/consume';
import {
  createRepast,
  deleteRepast,
  fetchRepastTimeline,
  fetchRepasts,
  setRepastStatus,
  updateRepast,
} from '@/services/consume';
import { ConsumeHint, ConsumePageHeader, enabledTag, intText, money } from './shared';

/**
 * 900202 餐别。
 *
 * 餐别是每日菜品排布的维度，也是终端判断“当前处于哪个餐别”的依据。
 * 时段重叠只提示不阻断（文档 5.3 弱校验），因此保存成功后把重叠结论回显在提示条上。
 */
export default function ConsumeRepastPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:repast:create');
  const canUpdate = has('consume:repast:update');
  const canDelete = has('consume:repast:delete');

  const [rows, setRows] = useState<ConsumeRepastRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);

  const [lanes, setLanes] = useState<ConsumeRepastLane[]>([]);
  const [overlaps, setOverlaps] = useState<string[]>([]);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeRepastRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [saveHint, setSaveHint] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchRepasts({
        keyword: keyword.trim() || undefined,
        enabled: enabledFilter,
        page,
        pageSize,
      });
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载餐别失败');
    } finally {
      setLoading(false);
    }
  }, [enabledFilter, keyword, message, page, pageSize]);

  const loadTimeline = useCallback(async () => {
    try {
      const result = await fetchRepastTimeline();
      setLanes(result.items ?? []);
      setOverlaps(result.overlaps ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载时间轴失败');
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadTimeline();
  }, [loadTimeline]);

  const openModal = (row?: ConsumeRepastRow) => {
    setEditing(row ?? null);
    setSaveHint([]);
    form.setFieldsValue({
      RepastName: row?.repastName ?? '',
      BgnTime: row?.bgnTime ? dayjs(row.bgnTime, 'HH:mm') : undefined,
      EndTime: row?.endTime ? dayjs(row.endTime, 'HH:mm') : undefined,
      CrossDay: row?.crossDay ?? false,
      Price: row?.price ?? 0,
      SecondPrice: row?.secondPrice ?? 0,
      LimitTimes: row?.limitTimes ?? 999,
      LimitFunds: row?.limitFunds ?? 99999,
      Remark: row?.remark ?? '',
      SortNo: row?.sortNo ?? rows.length * 10,
      Enabled: row?.enabled ?? true,
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const payload = {
      ...values,
      BgnTime: values.BgnTime ? dayjs(values.BgnTime).format('HH:mm') : '',
      EndTime: values.EndTime ? dayjs(values.EndTime).format('HH:mm') : '',
    };
    setSaving(true);
    try {
      if (editing) {
        const result = await updateRepast(editing.repastNo, payload);
        message.success(`餐别已更新（编号 ${editing.repastNo} 不变）`);
        const hints = [...(result.overlaps ?? [])];
        if (result.syncTaskNo) hints.push(`已生成下发任务 ${result.syncTaskNo}`);
        if (hints.length > 0) {
          setSaveHint(hints);
          setOpen(false);
        } else {
          setOpen(false);
        }
      } else {
        const result = await createRepast(payload);
        message.success(`餐别已新增，编号 ${result.repastNo}`);
        if ((result.overlaps ?? []).length > 0) setSaveHint(result.overlaps);
        setOpen(false);
      }
      await load();
      await loadTimeline();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存餐别失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = (row: ConsumeRepastRow) => {
    const next = !row.enabled;
    modal.confirm({
      title: `${next ? '启用' : '停用'}餐别「${row.repastName}」？`,
      content: next
        ? '启用后终端可按该餐别判定时段与计价。'
        : '停用后该餐别不再出现在每日菜品与终端餐别范围中，已有排布保留但不下发。',
      okButtonProps: { danger: !next },
      onOk: async () => {
        try {
          await setRepastStatus(row.repastNo, { Enabled: next });
          message.success(next ? '已启用' : '已停用');
          await load();
          await loadTimeline();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const remove = (row: ConsumeRepastRow) => {
    modal.confirm({
      title: `删除餐别「${row.repastName}」？`,
      content: '每日菜品、终端餐别覆盖若引用该餐别，删除会被拒绝，需先解除引用。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteRepast(row.repastNo);
          message.success('餐别已删除');
          await load();
          await loadTimeline();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const columns: ColumnsType<ConsumeRepastRow> = [
    {
      title: '编号',
      dataIndex: 'repastNo',
      width: 80,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '餐别名称', dataIndex: 'repastName', width: 140 },
    {
      title: '时段',
      key: 'time',
      width: 150,
      render: (_, row) => (
        <span>
          {row.bgnTime || '-'} ~ {row.endTime || '-'}
          {row.crossDay ? <Typography.Text type="secondary">（跨天）</Typography.Text> : null}
        </span>
      ),
    },
    { title: '基础价格', dataIndex: 'price', width: 110, align: 'right', render: (value: number) => money(value) },
    {
      title: '第二价格',
      dataIndex: 'secondPrice',
      width: 110,
      align: 'right',
      render: (value: number) => (value ? money(value) : '-'),
    },
    { title: '限次', dataIndex: 'limitTimes', width: 90, align: 'right', render: (value: number) => intText(value) },
    { title: '限额', dataIndex: 'limitFunds', width: 110, align: 'right', render: (value: number) => money(value) },
    { title: '排序', dataIndex: 'sortNo', width: 80, align: 'right' },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (value: boolean) => enabledTag(value) },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (value?: string) => value || '-' },
    {
      title: '操作',
      key: 'action',
      width: 150,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => openModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => toggleStatus(row)}>
            {row.enabled ? '停用' : '启用'}
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => remove(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  /* ---------------- 时间轴：0–1440 分钟，跨天时段尾端越过 24:00 ---------------- */

  const timeline = useMemo(() => {
    const maxMinute = Math.max(1440, ...lanes.map((lane) => lane.endMinute));
    return lanes
      .slice()
      .sort((a, b) => a.bgnMinute - b.bgnMinute)
      .map((lane) => {
        const left = (lane.bgnMinute / maxMinute) * 100;
        const width = Math.max(0.6, ((lane.endMinute - lane.bgnMinute) / maxMinute) * 100);
        return { ...lane, left, width };
      });
  }, [lanes]);

  const hourTicks = useMemo(() => Array.from({ length: 25 }, (_, index) => index), []);

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="餐别"
        description={
          '维护消费时段：编号、名称、起止时间、基础价格、限次、限额与第二价格\n' +
          '时段重叠为弱校验：允许保存，但会提示与哪些餐别重叠，便于现场自行取舍'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={() => openModal()}>
              新增餐别
            </Button>
          </Space>
        }
      />

      <ConsumeHint items={[overlaps.length > 0 ? `时段重叠提示 ${overlaps.length} 条：${overlaps.join('；')}` : null]} />
      <ConsumeHint items={saveHint} type="info" />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <Input
            allowClear
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            placeholder="搜索餐别编号 / 名称"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
          />
          <Button
            size="middle"
            onClick={() => {
              setEnabledFilter(enabledFilter === true ? undefined : true);
              setPage(1);
            }}
            type={enabledFilter === true ? 'primary' : 'default'}
            ghost={enabledFilter === true}
          >
            仅启用
          </Button>
          <Button
            size="middle"
            onClick={() => {
              setEnabledFilter(enabledFilter === false ? undefined : false);
              setPage(1);
            }}
            type={enabledFilter === false ? 'primary' : 'default'}
            ghost={enabledFilter === false}
          >
            仅停用
          </Button>
          <span className="consume-muted">共 {intText(total)} 条</span>
        </Space>
      </Card>

      {timeline.length > 0 ? (
        <Card className="table-card consume-timeline-card" styles={{ body: { padding: '16px 18px 6px' } }}>
          <Typography.Text type="secondary" className="consume-timeline-title">
            时段分布（跨天时段会越过 24:00 右侧边界）
          </Typography.Text>
          <div className="consume-timeline">
            {timeline.map((lane) => (
              <div key={lane.repastNo} className="consume-timeline-row">
                <div className="consume-timeline-label">
                  <strong>{lane.repastName}</strong>
                  <span>
                    {lane.bgnTime} ~ {lane.endTime}
                  </span>
                </div>
                <div className="consume-timeline-track">
                  {hourTicks.map((hour) => (
                    <span key={hour} className="consume-timeline-tick" style={{ left: `${(hour / 24) * 100}%` }} />
                  ))}
                  <Tooltip title={`${lane.repastName} ${lane.bgnTime}~${lane.endTime}`}>
                    <span className="consume-timeline-bar" style={{ left: `${lane.left}%`, width: `${lane.width}%` }} />
                  </Tooltip>
                </div>
              </div>
            ))}
            <div className="consume-timeline-row is-axis">
              <div className="consume-timeline-label" />
              <div className="consume-timeline-track">
                {[0, 4, 8, 12, 16, 20, 24].map((hour) => (
                  <span key={hour} className="consume-timeline-hour" style={{ left: `${(hour / 24) * 100}%` }}>
                    {String(hour).padStart(2, '0')}:00
                  </span>
                ))}
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="repastNo"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1180 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无餐别，请先新增" /> }}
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

      <Modal
        title={editing ? `修改餐别（${editing.repastNo}）` : '新增餐别'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        destroyOnClose
        okText="保存"
        width={620}
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="RepastName"
              label="餐别名称"
              style={{ flex: 1 }}
              rules={[
                { required: true, message: '请输入餐别名称' },
                { max: 20, message: '名称最长 20 个字符' },
              ]}
            >
              <Input placeholder="例如：早餐" />
            </Form.Item>
            <Form.Item name="SortNo" label="排序号" style={{ width: 120 }}>
              <InputNumber min={0} max={9999} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="Enabled" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="BgnTime" label="开始时间" style={{ flex: 1 }} rules={[{ required: true, message: '请选择开始时间' }]}>
              <TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} placeholder="HH:mm" />
            </Form.Item>
            <Form.Item name="EndTime" label="结束时间" style={{ flex: 1 }} rules={[{ required: true, message: '请选择结束时间' }]}>
              <TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} placeholder="HH:mm" />
            </Form.Item>
            <Form.Item name="CrossDay" label="跨天" valuePropName="checked" tooltip="结束时间早于开始时间时必须勾选">
              <Switch />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="Price" label="基础价格" style={{ flex: 1 }} rules={[{ required: true, message: '请输入基础价格' }]}>
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="SecondPrice" label="第二价格" style={{ flex: 1 }} tooltip="用于第二份或第二档计价，0 表示不启用">
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="LimitTimes" label="限次" style={{ flex: 1 }} tooltip="单个人员在此时段内的最大消费次数，CS 默认为 999">
              <InputNumber min={0} max={9999} precision={0} style={{ width: '100%' }} addonAfter="次" />
            </Form.Item>
            <Form.Item name="LimitFunds" label="限额" style={{ flex: 1 }} tooltip="单个人员在此时段内的最大消费金额，CS 默认为 99999">
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
          </Space>
          <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '备注最长 50 个字符' }]}>
            <Input.TextArea rows={2} maxLength={50} showCount />
          </Form.Item>
          {editing ? (
            <Typography.Text type="secondary">
              餐别编号 {editing.repastNo} 由系统发号（同子系统最大号 +1，补零 3 位），修改时保持不变。
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">编号按 CS 规则自动生成：同子系统最大号 +1，补零 3 位。</Typography.Text>
          )}
        </Form>
      </Modal>
    </div>
  );
}
