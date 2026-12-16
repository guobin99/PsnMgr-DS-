import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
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
import {
  CloudUploadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeAreaRow,
  ConsumeDiscountRow,
  ConsumeKeyGroupRow,
  ConsumeSyncTaskRow,
  ConsumeTerminalBatchRequest,
  ConsumeTerminalRow,
  ConsumeTerminalRequest,
} from '@/types/consume';
import {
  batchUpdateTerminals,
  createTerminal,
  deleteTerminal,
  fetchAreaOptions,
  fetchDiscounts,
  fetchKeyGroups,
  fetchSyncTask,
  fetchTerminal,
  fetchTerminals,
  retrySyncTask,
  setTerminalStatus,
  syncTerminals,
  updateTerminal,
} from '@/services/consume';
import {
  CONSUME_MODE_VALUES,
  CONSUME_USE_TYPES,
  ConsumeHint,
  ConsumePageHeader,
  SyncStatusTag,
  allowedModeValues,
  consumeModeText,
  formatTime,
  intText,
  money,
  useTypeLabel,
} from './shared';

/**
 * 900208 终端机。
 *
 * 终端档案落在 ST_MOC（34 列），BS 端只写与消费基础资料相关的字段，
 * 通讯服务维护的列（Comm_Content/Comm_Status 等）保持只读。
 * 参数下发走两级表：BS_TerminalSyncTask + BS_TerminalSyncItem。
 * TERMINAL 任务由 BS 直接调用消费服务并写回逐台结果；其他资料类型未配置硬件通讯服务时落为「待人工」。
 */
export default function ConsumeTerminalPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:terminal:create');
  const canUpdate = has('consume:terminal:update');
  const canDelete = has('consume:terminal:delete');
  const canSync = has('consume:terminal:sync');

  const [rows, setRows] = useState<ConsumeTerminalRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [areas, setAreas] = useState<ConsumeAreaRow[]>([]);
  const [areaNo, setAreaNo] = useState<string | undefined>(undefined);
  const [useType, setUseType] = useState<number | undefined>(undefined);
  const [accessType, setAccessType] = useState<number | undefined>(undefined);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);
  const [downloadStatus, setDownloadStatus] = useState<number | undefined>(undefined);

  const [keyGroups, setKeyGroups] = useState<ConsumeKeyGroupRow[]>([]);
  const [discounts, setDiscounts] = useState<ConsumeDiscountRow[]>([]);
  // 消费模式目录取自系统参数 MODE_SF；capabilities 为后端按 CS 机型规则算出的各机型可用模式
  const [modeOptions, setModeOptions] = useState<Array<{ value: number; label: string }>>([]);
  const [modeCapabilities, setModeCapabilities] = useState<Array<{ value: number; modes: number[] }>>([]);

  const [selected, setSelected] = useState<string[]>([]);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeTerminalRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const useTypeWatch = Form.useWatch<number | undefined>('KqUseType', form);
  const accessTypeWatch = Form.useWatch<number | undefined>('KqMocType', form);
  const modeWatch = Form.useWatch<number | undefined>('ConsumeMode', form);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchForm] = Form.useForm();
  const [batchBusy, setBatchBusy] = useState(false);
  const batchUseTypeWatch = Form.useWatch<number | undefined>('UseType', batchForm);

  const [taskOpen, setTaskOpen] = useState(false);
  const [taskNo, setTaskNo] = useState<string | null>(null);
  const [task, setTask] = useState<ConsumeSyncTaskRow | null>(null);
  const [taskItems, setTaskItems] = useState<ConsumeSyncTaskRow['items']>([]);
  const [taskLoading, setTaskLoading] = useState(false);

  const [syncOpen, setSyncOpen] = useState(false);
  const [syncRemark, setSyncRemark] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchTerminals({
        areaNo,
        useType,
        kqMocType: accessType,
        keyword: keyword.trim() || undefined,
        enabled: enabledFilter,
        downloadStatus,
        page,
        pageSize,
      });
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
      if (result.modeOptions && result.modeOptions.length > 0) setModeOptions(result.modeOptions);
      if (result.modeCapabilities && result.modeCapabilities.length > 0) setModeCapabilities(result.modeCapabilities);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载终端失败');
    } finally {
      setLoading(false);
    }
  }, [accessType, areaNo, downloadStatus, enabledFilter, keyword, message, page, pageSize, useType]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    fetchAreaOptions({ systemNo: 'SF' })
      .then((result) => setAreas(result.items ?? []))
      .catch(() => setAreas([]));
    fetchKeyGroups()
      .then((result) => setKeyGroups(result.items ?? []))
      .catch(() => setKeyGroups([]));
    fetchDiscounts({ pageSize: 100 })
      .then((result) => setDiscounts(result.items ?? []))
      .catch(() => setDiscounts([]));
  }, []);

  // 机型可用模式按 CS 源码 uMocSetSF 的规则判定，最终值集来自系统参数 MODE_SF。
  // 判据与后端 ConsumeMoc.AllowedModes 一致，避免下拉出现该机型不支持的模式。
  const isBioUseType = useCallback((value?: number | null) => {
    const code = Number(value ?? 0);
    return CONSUME_USE_TYPES.some((item) => item.value === code && item.bio);
  }, []);

  // 当前机型可用模式：优先用后端按 CS 规则算好的 capabilities，否则用本地同口径规则；
  // 始终与 MODE_SF 值集取交集。下拉显示全部模式，不允许的置灰（见 ConsumeMode 的 Select）。
  const allowedModes = useMemo(() => {
    const sfValues = modeOptions.length > 0 ? modeOptions.map((item) => item.value) : CONSUME_MODE_VALUES;
    const cap = modeCapabilities.find((item) => item.value === Number(useTypeWatch));
    if (cap) return sfValues.filter((v) => cap.modes.includes(v));
    return allowedModeValues(useTypeWatch, sfValues);
  }, [modeCapabilities, modeOptions, useTypeWatch]);

  useEffect(() => {
    const current = form.getFieldValue('ConsumeMode');
    if (current !== undefined && current !== null && !allowedModes.includes(Number(current))) {
      form.setFieldValue('ConsumeMode', allowedModes[0]);
    }
  }, [allowedModes, form]);

  const openModal = async (row?: ConsumeTerminalRow) => {
    if (row) {
      try {
        const detail = await fetchTerminal(row.mocNo);
        // 详情接口返回 { row, references, ... }；若后端/演示返回异常结构，则退回列表行，避免表单被清空
        const data: ConsumeTerminalRow = detail?.row ?? row;
        setEditing({ ...row, ...data });
        // Drawer 用 forceRender，表单实例常驻，先清空再回填，避免残留上一次的值
        form.resetFields();
        // 表单字段名是 PascalCase，须逐项映射；不能整包展开后端的 camelCase 对象
        form.setFieldsValue({
          MocNo: data.mocNo ?? row.mocNo,
          MocName: data.mocName ?? '',
          AreaNo: data.areaNo ?? undefined,
          MocType: data.mocType ?? 'MOC',
          IpAddr: data.ipAddr ?? '',
          Addr485: data.addr485 ?? '',
          ComNo: data.comNo ?? '',
          ConsumeMode: data.consumeMode,
          KeyType: data.keyType || undefined,
          DiscountKind: data.discountKind || undefined,
          KqUseType: data.kqUseType || undefined,
          KqMocType: data.kqMocType || 1,
          IsDiscount: data.isDiscount,
          IsCorrect: data.isCorrect,
          IsUseSubsidy: data.isUseSubsidy,
          IsFirstInput: data.isFirstInput,
          IsOrderCtrl: data.isOrderCtrl,
          Enabled: data.enabled,
          LimitFund: data.limitFund,
          LimitDeal: data.limitDeal,
          UnitNumber: data.unitNumber,
          UnitPrice: data.unitPrice,
          Telphone: data.telphone ?? '',
          Remark: data.remark ?? '',
          MocModel: data.mocModel ?? '',
          MocSn: data.mocSn ?? '',
          BsRemark: data.bsRemark ?? '',
          SyncPolicy: data.syncPolicy ?? 0,
        });
      } catch (error) {
        message.error(error instanceof Error ? error.message : '加载终端详情失败');
        return;
      }
    } else {
      setEditing(null);
      form.resetFields();
      form.setFieldsValue({
        MocType: 'MOC',
        ConsumeMode: 1,
        KqUseType: 1,
        KqMocType: 1,
        Unit: 0,
        LimitFund: 99999,
        LimitDeal: 1,
        Enabled: true,
        IsDiscount: true,
        IsCorrect: true,
        IsUseSubsidy: false,
        IsFirstInput: false,
        IsOrderCtrl: false,
        SyncPolicy: 0,
      });
    }
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const payload: ConsumeTerminalRequest = { ...values, KqMocType: values.KqMocType ?? 1 };
    setSaving(true);
    try {
      if (editing) {
        const result = await updateTerminal(editing.mocNo, payload);
        message.success(
          result.syncTaskNo
            ? `终端已更新，已生成下发任务 ${result.syncTaskNo}`
            : '终端已更新',
        );
      } else {
        const result = await createTerminal(payload);
        message.success(`终端已新增，编号 ${result.mocNo}`);
      }
      setOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存终端失败');
    } finally {
      setSaving(false);
    }
  };

  const submitBatch = async () => {
    const values = await batchForm.validateFields();
    const payload: Record<string, unknown> = {};
    Object.entries(values).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') payload[key] = value;
    });
    const { AreaNo: _area, UseType: _useType, ...changes } = payload;
    if (Object.keys(changes).length === 0) {
      message.warning('请至少选择一项要修改的参数');
      return;
    }
    setBatchBusy(true);
    try {
      const result = await batchUpdateTerminals(payload as ConsumeTerminalBatchRequest);
      message.success(
        `已修改 ${result.affected} 台终端${result.syncTaskNo ? `，下发任务 ${result.syncTaskNo}` : ''}`,
      );
      setBatchOpen(false);
      batchForm.resetFields();
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '批量修改失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const toggle = (row: ConsumeTerminalRow) => {
    const next = !row.enabled;
    modal.confirm({
      title: `${next ? '启用' : '停用'}终端「${row.mocName ?? row.mocNo}」？`,
      content: next
        ? '启用后终端重新参与下发与消费。'
        : '停用只影响 BS 端的可用范围与下发目标，终端现场仍需在设备上下线。',
      okButtonProps: { danger: !next },
      onOk: async () => {
        try {
          await setTerminalStatus(row.mocNo, { Enabled: next });
          message.success(next ? '已启用' : '已停用');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const remove = (row: ConsumeTerminalRow) => {
    modal.confirm({
      title: `删除终端「${row.mocName ?? row.mocNo}」？`,
      content:
        '存在消费流水、消费明细、餐别模式或下发明细的终端不允许删除；建议先停用。删除后不会自动清理历史引用。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteTerminal(row.mocNo);
          message.success('终端已删除');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const runSync = async () => {
    if (selected.length === 0) {
      message.warning('请先勾选需要下发的终端');
      return;
    }
    setSyncBusy(true);
    try {
      const result = await syncTerminals({ MocNos: selected, SyncType: 'TERMINAL', Remark: syncRemark || undefined });
      message.success(result.message || `下发任务 ${result.taskNo} 已创建，共 ${result.mocTotal} 台`);
      setSyncOpen(false);
      setSyncRemark('');
      setSelected([]);
      setTaskNo(result.taskNo);
      setTaskOpen(true);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '下发失败');
    } finally {
      setSyncBusy(false);
    }
  };

  const loadTask = useCallback(
    async (no: string) => {
      setTaskLoading(true);
      try {
        const result = await fetchSyncTask(no);
        setTask(result.task);
        setTaskItems(result.items ?? []);
      } catch (error) {
        message.error(error instanceof Error ? error.message : '加载下发任务失败');
      } finally {
        setTaskLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    if (!taskOpen || !taskNo) return;
    void loadTask(taskNo);
    // 下发在后台线程执行，任务详情打开时若仍在进行中，自动轮询到结束。
    const timer = window.setInterval(() => {
      if (task && (task.status === 0 || task.status === 1)) void loadTask(taskNo);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [taskOpen, taskNo, loadTask, task?.status]);

  const retry = async () => {
    if (!taskNo) return;
    try {
      const result = await retrySyncTask(taskNo);
      message.success(result.message || '失败明细已重置为待下发');
      await loadTask(taskNo);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '重试失败');
    }
  };

  const columns: ColumnsType<ConsumeTerminalRow> = [
    {
      title: '终端编号',
      dataIndex: 'mocNo',
      width: 110,
      fixed: 'left',
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '名称', dataIndex: 'mocName', width: 160, ellipsis: true },
    { title: '食堂', dataIndex: 'areaName', width: 130, render: (value?: string) => value || '-' },
    {
      title: '机型',
      dataIndex: 'kqUseType',
      width: 170,
      render: (value: number) => <span>{useTypeLabel(value)}</span>,
    },
    {
      title: '接入方式',
      dataIndex: 'accessText',
      width: 150,
      render: (value?: string) => value || '-',
    },
    {
      title: '默认模式',
      dataIndex: 'consumeMode',
      width: 100,
      render: (value: number) => consumeModeText(value),
    },
    {
      title: '键值组 / 折扣',
      key: 'refs',
      width: 130,
      render: (_, row) => (
        <span>
          {row.keyType || '-'} / {row.discountKind || '-'}
        </span>
      ),
    },
    {
      title: '限次 / 限额',
      key: 'limit',
      width: 140,
      align: 'right',
      render: (_, row) => (
        <span>
          {intText(row.limitDeal)} / {money(row.limitFund)}
        </span>
      ),
    },
    {
      title: '餐别模式',
      dataIndex: 'modeCount',
      width: 100,
      align: 'right',
      render: (value: number) => (value > 0 ? `${value} 条` : <span className="consume-muted">-</span>),
    },
    {
      title: '下发状态',
      dataIndex: 'lastSyncStatus',
      width: 140,
      render: (_, row: ConsumeTerminalRow) => {
        const color =
          row.lastSyncStatus === 2 ? 'green'
          : row.lastSyncStatus === 3 ? 'red'
          : row.lastSyncStatus === 1 ? 'blue'
          : 'default';
        return (
          <Space direction="vertical" size={0}>
            <Tooltip title={row.lastSyncErrorMsg || row.lastSyncTaskNo || undefined}>
              <Tag color={color}>{row.lastSyncText || '未下发'}</Tag>
            </Tooltip>
            <span className="consume-muted">{row.lastSyncTime ? formatTime(row.lastSyncTime) : '-'}</span>
          </Space>
        );
      },
    },
    {
      title: '通讯状态',
      dataIndex: 'commStatus',
      width: 200,
      render: (value: number | null | undefined, row: ConsumeTerminalRow) => {
        const online = (value ?? (row.onlineStatus === 1 ? 1 : 0)) === 1;
        return (
          <Space direction="vertical" size={0}>
            <Space size={4} wrap>
              <Badge status={online ? 'success' : 'default'} text={row.commStatusText || (online ? '联机' : '脱机')} />
              {row.busyText ? <Tag color="processing">{row.busyText}</Tag> : null}
            </Space>
            <span className="consume-muted" title={row.commContent ?? ''}>
              {row.commContent || '无通讯内容'}
            </span>
          </Space>
        );
      },
    },
    {
      title: '在线状态 / 心跳',
      dataIndex: 'lastHeartbeat',
      width: 180,
      render: (value?: string, row?: ConsumeTerminalRow) => (
        <Space direction="vertical" size={0}>
          <span>
            {row?.onlineStatus === 1 ? (
              <Tag color="green">在线</Tag>
            ) : row?.onlineStatus === 2 ? (
              <Tag>离线</Tag>
            ) : (
              <Tag color="default">未知</Tag>
            )}
          </span>
          <span className="consume-muted">{value ? formatTime(value) : '无心跳记录'}</span>
        </Space>
      ),
    },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (value: boolean) => (value ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    {
      title: '操作',
      key: 'action',
      width: 170,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => void openModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" disabled={!canSync} onClick={() => {
            setSelected([row.mocNo]);
            setSyncOpen(true);
          }}>
            下发
          </Button>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => toggle(row)}>
            {row.enabled ? '停用' : '启用'}
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => remove(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const areaOptions = useMemo(
    () => areas.map((item) => ({ value: item.areaNo, label: `${item.areaName}（${item.areaNo}）` })),
    [areas],
  );
  const useTypeOptions = useMemo(
    () => CONSUME_USE_TYPES.map((item) => ({ value: item.value, label: item.label })),
    [],
  );
  // 全部模式选项来自 MODE_SF（后端 modeOptions），缺失时回退到文档默认全集
  const allModeValues = useMemo(
    () => (modeOptions.length > 0 ? modeOptions.map((item) => item.value) : CONSUME_MODE_VALUES),
    [modeOptions],
  );
  const allModeOptions = useMemo(
    () => (modeOptions.length > 0
      ? modeOptions
      : allModeValues.map((value) => ({ value, label: consumeModeText(value) }))),
    [allModeValues, modeOptions],
  );
  // 批量范围指定机型时置灰该机型不支持的模式；未指定机型则保留全集，由后端逐台校验
  const batchAllowedModes = useMemo(() => {
    if (!batchUseTypeWatch) return allModeValues;
    const cap = modeCapabilities.find((item) => item.value === Number(batchUseTypeWatch));
    if (cap) return cap.modes;
    return allowedModeValues(batchUseTypeWatch, allModeValues);
  }, [allModeValues, batchUseTypeWatch, modeCapabilities]);

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="终端机"
        description={
          '维护消费终端档案与参数：编号、名称、机型、接入方式、食堂、默认模式、键值组、折扣方案、限次限额\n' +
          '终端参数下发由 BS 直接调用消费服务，逐台记录结果；其他资料未配置硬件通讯服务时为「待人工」'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button
              icon={<EditOutlined />}
              disabled={!canUpdate}
              onClick={() => {
                batchForm.resetFields();
                setBatchOpen(true);
              }}
            >
              批量修改
            </Button>
            <Button
              icon={<CloudUploadOutlined />}
              disabled={!canSync || selected.length === 0}
              onClick={() => setSyncOpen(true)}
            >
              批量下发（{selected.length}）
            </Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={() => void openModal()}>
              新增终端
            </Button>
          </Space>
        }
      />

      <ConsumeHint
        type="info"
        items={['终端参数下发由 BS 直接调用消费服务并写回逐台结果；商品/菜品等资料未配置 Sync.Service.Url 时为「待人工」']}
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <Select
            allowClear
            style={{ width: 200 }}
            placeholder="全部食堂"
            value={areaNo}
            onChange={(value) => {
              setAreaNo(value);
              setPage(1);
            }}
            options={areaOptions}
            showSearch
            optionFilterProp="label"
          />
          <Select
            allowClear
            style={{ width: 170 }}
            placeholder="全部机型"
            value={useType}
            onChange={(value) => {
              setUseType(value);
              setPage(1);
            }}
            options={useTypeOptions}
          />
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部接入方式"
            value={accessType}
            onChange={(value) => {
              setAccessType(value);
              setPage(1);
            }}
            options={[
              { value: 1, label: 'IP 接入' },
              { value: 2, label: '485 接入' },
            ]}
          />
          <Input
            allowClear
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder="搜索编号 / 名称 / IP"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
          />
          <Select
            allowClear
            style={{ width: 130 }}
            placeholder="启用状态"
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
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="下发状态"
            value={downloadStatus}
            onChange={(value) => {
              setDownloadStatus(value);
              setPage(1);
            }}
            options={[
              { value: 0, label: '未下发' },
              { value: 1, label: '下发中' },
              { value: 2, label: '下发成功' },
              { value: 3, label: '下发失败' },
              { value: 5, label: '待人工' },
            ]}
          />
          <span className="consume-muted">共 {intText(total)} 台</span>
        </Space>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="mocNo"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1860 }}
          rowSelection={{
            selectedRowKeys: selected,
            onChange: (keys) => setSelected(keys as string[]),
            preserveSelectedRowKeys: false,
          }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消费终端" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${value} 台`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      {/* 终端档案：参照人员档案用抽屉 + 标签页分区，字段两列排布，一屏可见更多 */}
      <Drawer
        title={editing ? `修改终端（${editing.mocNo}）` : '新增终端'}
        width={900}
        open={open}
        onClose={() => setOpen(false)}
        maskClosable={false}
        forceRender
        extra={
          <Space>
            <Button onClick={() => setOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} onClick={() => void submit()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical">
          <Tabs
            items={[
              {
                key: 'base',
                label: '基本信息',
                forceRender: true,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col span={12}>
                        {editing ? (
                          <Form.Item name="MocNo" label="终端编号" extra="主键，不可修改">
                            <Input disabled />
                          </Form.Item>
                        ) : (
                          <Form.Item label="终端编号" extra="由系统按 SF + 4 位流水自动生成">
                            <Input placeholder="自动生成" disabled />
                          </Form.Item>
                        )}
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          name="MocName"
                          label="终端名称"
                          rules={[
                            { required: true, message: '请输入终端名称' },
                            { max: 20, message: '名称最长 20 个字符（中文按 2 字符计）' },
                          ]}
                        >
                          <Input maxLength={20} placeholder="如 一食堂一楼 1 号机" />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="AreaNo" label="所属食堂" rules={[{ required: true, message: '请选择食堂' }]}>
                          <Select showSearch optionFilterProp="label" options={areaOptions} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="KqUseType" label="机型" rules={[{ required: true, message: '请选择机型' }]}>
                          <Select options={useTypeOptions} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="MocModel" label="设备型号">
                          <Input maxLength={50} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          name="MocSn"
                          label="设备序列号"
                          extra="人脸、指纹、掌静脉机型必填"
                          rules={[
                            {
                              validator: async (_, value) => {
                                if (isBioUseType(useTypeWatch) && !value) {
                                  throw new Error('人脸、指纹、掌静脉机型必须填写设备序列号');
                                }
                              },
                            },
                          ]}
                        >
                          <Input maxLength={72} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="Telphone" label="联系电话">
                          <Input maxLength={35} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          name="KqMocType"
                          label="接入方式"
                          rules={[{ required: true, message: '请选择接入方式' }]}
                        >
                          <Select
                            options={[
                              { value: 1, label: 'IP 接入' },
                              { value: 2, label: '485 接入' },
                            ]}
                          />
                        </Form.Item>
                      </Col>
                      {accessTypeWatch === 2 ? (
                        <>
                          <Col span={12}>
                            <Form.Item
                              name="Addr485"
                              label="485 硬件机号"
                              rules={[
                                { required: true, message: '485 接入时硬件机号必填' },
                                { pattern: /^\d{1,3}$/, message: '485 地址为 1–3 位数字' },
                              ]}
                            >
                              <Input placeholder="1–255" />
                            </Form.Item>
                          </Col>
                          <Col span={12}>
                            <Form.Item name="ComNo" label="串口号">
                              <Input placeholder="COM1" />
                            </Form.Item>
                          </Col>
                        </>
                      ) : (
                        <Col span={12}>
                          <Form.Item
                            name="IpAddr"
                            label="IP 地址"
                            rules={[
                              { required: true, message: 'IP 接入时 IP 地址必填' },
                              { pattern: /^(\d{1,3}\.){3}\d{1,3}$/, message: 'IP 格式不正确' },
                            ]}
                          >
                            <Input placeholder="192.168.1.10" />
                          </Form.Item>
                        </Col>
                      )}
                      <Col span={12}>
                        <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '备注最长 50 个字符' }]}>
                          <Input.TextArea rows={2} maxLength={50} showCount />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="BsRemark" label="BS 端备注" rules={[{ max: 200, message: '最长 200 个字符' }]}>
                          <Input.TextArea rows={2} maxLength={200} showCount />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Typography.Text type="secondary">
                      {editing
                        ? `终端编号 ${editing.mocNo} 为主键，不可修改；上次下发：${formatTime(editing.downloadTime)}`
                        : '编号由系统按 SF + 4 位流水生成（6 位）；生物识别机型需填写设备序列号'}
                    </Typography.Text>
                  </>
                ),
              },
              {
                key: 'consume',
                label: '消费参数',
                forceRender: true,
                children: (
                  <>
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item
                          name="ConsumeMode"
                          label="默认消费模式"
                          extra={`当前机型“${useTypeLabel(useTypeWatch)}”可用：${allowedModes.map(consumeModeText).join(' / ')}；其余模式该机型不支持`}
                          rules={[{ required: true, message: '请选择模式' }]}
                        >
                          <Select
                            options={allModeOptions.map((item) => ({
                              ...item,
                              disabled: !allowedModes.includes(item.value),
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          name="KeyType"
                          label="键值组"
                          extra="默认模式为「键值」时必填"
                          rules={[
                            {
                              validator: async (_, value) => {
                                if (modeWatch === 2 && !value) throw new Error('消费模式为键值时必须选择键值组');
                              },
                            },
                          ]}
                        >
                          <Select
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            options={keyGroups.map((item) => ({
                              value: item.keyType,
                              label: `${item.keyType} · ${item.keyTypeName ?? '未命名'}（${item.keyCount} 键）`,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="DiscountKind" label="折扣方案">
                          <Select
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            options={discounts.map((item) => ({
                              value: item.kind,
                              label: `${item.kind} · ${item.name}（${item.optionText ?? ''}）`,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="LimitFund" label="限额" extra="单笔消费金额上限">
                          <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="LimitDeal" label="限次" extra="脱机限定份数，必须大于 0">
                          <InputNumber min={1} max={9999} precision={0} style={{ width: '100%' }} addonAfter="次" />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="UnitNumber" label="计量数">
                          <InputNumber min={0} max={9999} precision={0} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="UnitPrice" label="单价" extra="记份/计时类终端的单价">
                          <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={16} style={{ marginTop: 8 }}>
                      <Col span={8}>
                        <Form.Item name="IsFirstInput" label="首输金额" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="IsDiscount" label="参与折扣" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="IsCorrect" label="允许纠错" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="IsUseSubsidy" label="使用补贴" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="IsOrderCtrl" label="订单控制" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="Enabled" label="启用" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
            ]}
          />
        </Form>
      </Drawer>

      {/* 批量修改 */}
      <Modal
        title="批量修改终端参数"
        open={batchOpen}
        onCancel={() => setBatchOpen(false)}
        onOk={() => void submitBatch()}
        confirmLoading={batchBusy}
        okText="开始修改"
        width={720}
        destroyOnClose
      >
        <Form form={batchForm} layout="vertical">
          <Space size={12} wrap style={{ display: 'flex' }}>
            <Form.Item name="AreaNo" label="食堂（范围）" style={{ width: 240 }}>
              <Select allowClear showSearch optionFilterProp="label" placeholder="全部食堂" options={areaOptions} />
            </Form.Item>
            <Form.Item name="UseType" label="机型（范围）" style={{ width: 240 }}>
              <Select allowClear placeholder="全部机型" options={useTypeOptions} />
            </Form.Item>
          </Space>
          <Typography.Text type="secondary">按食堂或机型筛选目标终端，至少填写一项范围；随后选择需要统一修改的参数。</Typography.Text>
          <Space size={12} wrap style={{ display: 'flex', marginTop: 12 }}>
            <Form.Item name="ConsumeMode" label="默认消费模式" style={{ width: 170 }}>
              <Select
                allowClear
                options={allModeOptions.map((item) => ({
                  ...item,
                  disabled: !batchAllowedModes.includes(item.value),
                }))}
              />
            </Form.Item>
            <Form.Item name="KeyType" label="键值组" style={{ width: 200 }}>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={keyGroups.map((item) => ({ value: item.keyType, label: `${item.keyType} · ${item.keyTypeName ?? '未命名'}` }))}
              />
            </Form.Item>
            <Form.Item name="DiscountKind" label="折扣方案" style={{ width: 220 }}>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={discounts.map((item) => ({ value: item.kind, label: `${item.kind} · ${item.name}` }))}
              />
            </Form.Item>
            <Form.Item name="LimitFund" label="限额" style={{ width: 150 }}>
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="LimitDeal" label="限次" style={{ width: 140 }}>
              <InputNumber min={1} max={9999} precision={0} style={{ width: '100%' }} addonAfter="次" />
            </Form.Item>
          </Space>
          <Space size={20} wrap>
            <Form.Item name="IsFirstInput" label="首输金额" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="IsDiscount" label="参与折扣" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="IsCorrect" label="允许纠错" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="IsUseSubsidy" label="使用补贴" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="IsOrderCtrl" label="订单控制" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      {/* 下发确认 */}
      <Modal
        title="下发终端参数"
        open={syncOpen}
        onCancel={() => setSyncOpen(false)}
        onOk={() => void runSync()}
        confirmLoading={syncBusy}
        okText="开始下发"
        width={520}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text>
            将下发 <b>{selected.length}</b> 台终端，资料类型：终端参数、菜品、打折、键值。
          </Typography.Text>
          <Input.TextArea
            rows={2}
            placeholder="下发说明（选填，写入任务备注）"
            value={syncRemark}
            onChange={(event) => setSyncRemark(event.target.value)}
            maxLength={100}
          />
          <Typography.Text type="secondary">
            终端参数会立即下发并写回逐台结果；失败或待人工明细可在此重试。
          </Typography.Text>
        </Space>
      </Modal>

      {/* 下发任务详情 */}
      <Drawer
        width={760}
        open={taskOpen}
        onClose={() => setTaskOpen(false)}
        title={task ? `下发任务 ${task.taskNo}` : '下发任务'}
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} loading={taskLoading} onClick={() => taskNo && void loadTask(taskNo)}>
              刷新
            </Button>
            <Button
              type="primary"
              icon={<SyncOutlined />}
              disabled={!canSync || !taskItems?.some((item) => item?.status === 3)}
              onClick={() => void retry()}
            >
              重试失败项
            </Button>
          </Space>
        }
      >
        {task ? (
          <>
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'status', label: '状态', children: <SyncStatusTag status={task.status} /> },
                { key: 'type', label: '类型', children: task.syncType || '-' },
                { key: 'total', label: '终端数', children: intText(task.mocTotal) },
                { key: 'ok', label: '成功/失败', children: `${intText(task.successCount)} / ${intText(task.failCount)}` },
                { key: 'user', label: '创建人', children: task.createUser || '-' },
                { key: 'create', label: '创建时间', children: formatTime(task.createTime) },
                { key: 'finish', label: '完成时间', children: formatTime(task.finishTime) },
                { key: 'remark', label: '说明', children: task.remark || '-', span: 2 },
              ]}
            />
            <Table
              style={{ marginTop: 12 }}
              size="small"
              rowKey={(row) => String(row.itemId)}
              loading={taskLoading}
              dataSource={taskItems ?? []}
              pagination={false}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无逐台记录" /> }}
              columns={[
                { title: '终端', dataIndex: 'mocNo', width: 110 },
                { title: '名称', dataIndex: 'mocName', ellipsis: true },
                { title: '状态', dataIndex: 'status', width: 110, render: (value: number) => <SyncStatusTag status={value} /> },
                { title: '重试', dataIndex: 'retryCount', width: 70, align: 'right' },
                { title: '完成时间', dataIndex: 'finishTime', width: 160, render: (value?: string) => formatTime(value) },
                {
                  title: '结果',
                  dataIndex: 'errorMsg',
                  render: (value?: string) => value || '-',
                },
              ]}
            />
          </>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无任务信息" />
        )}
      </Drawer>

    </div>
  );
}
