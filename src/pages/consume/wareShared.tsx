import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DownloadOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeWareImportPlan,
  ConsumeWareRow,
  ConsumeWareTypeRow,
  ConsumeWareUsage,
} from '@/types/consume';
import {
  checkWareBarCode,
  commitWareImport,
  createWare,
  createWareType,
  deleteWare,
  deleteWarePhoto,
  deleteWareType,
  downloadWareTemplate,
  exportWares,
  fetchWareTypeOptions,
  fetchWareTypes,
  fetchWares,
  previewWareImport,
  setWareStatus,
  setWareTypeStatus,
  submitBatchPrice,
  updateWare,
  updateWareType,
  uploadWarePhoto,
} from '@/services/consume';
import {
  ConsumeEmpty,
  ConsumeHint,
  ConsumePageHeader,
  WareThumb,
  enabledTag,
  formatTime,
  intText,
  invalidateWarePhoto,
  money,
} from './shared';

/**
 * 菜谱设置（900203，System_No=SF）与商品档案（900205，System_No=XF）的共用实现。
 *
 * 两页共用同一套表：类别 XF_WareType（Type_Mode 区分用途）、明细 XF_WareInfo（System_No 区分）。
 * 因此这里不做两份代码，只用 systemNo / usage / 权限前缀三个参数区分行为，
 * 差异只体现在文案、默认值、条码列是否显示（条码只对商品有业务意义）。
 */
export interface WareWorkspaceProps {
  systemNo: 'SF' | 'XF';
  usage: ConsumeWareUsage;
  title: string;
  itemLabel: string;
  permPrefix: 'menu' | 'ware';
  description: string;
}

export function WareWorkspace({ systemNo, usage, title, itemLabel, permPrefix, description }: WareWorkspaceProps) {
  const [tab, setTab] = useState<'type' | 'ware'>('ware');
  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader title={title} description={description} />
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as 'type' | 'ware')}
        items={[
          {
            key: 'ware',
            label: `${itemLabel}信息`,
            children: <WareTab systemNo={systemNo} usage={usage} itemLabel={itemLabel} permPrefix={permPrefix} />,
          },
          {
            key: 'type',
            label: `${itemLabel}类别`,
            children: <TypeTab usage={usage} itemLabel={itemLabel} permPrefix={permPrefix} />,
          },
        ]}
      />
    </div>
  );
}

/* ==================== 类别 ==================== */

function TypeTab({
  usage,
  itemLabel,
  permPrefix,
}: {
  usage: ConsumeWareUsage;
  itemLabel: string;
  permPrefix: 'menu' | 'ware';
}) {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canUpdate = has(`consume:${permPrefix}:update`);
  const canDelete = has(`consume:${permPrefix}:delete`);

  const [rows, setRows] = useState<ConsumeWareTypeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [useTypeMode, setUseTypeMode] = useState(false);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeWareTypeRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchWareTypes({ usage, keyword: keyword.trim() || undefined, enabled: onlyEnabled || undefined });
      setRows(result.items ?? []);
      setUseTypeMode(Boolean(result.useTypeMode));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载类别失败');
    } finally {
      setLoading(false);
    }
  }, [keyword, message, onlyEnabled, usage]);

  useEffect(() => {
    void load();
  }, [load]);

  const openModal = (row?: ConsumeWareTypeRow) => {
    setEditing(row ?? null);
    form.setFieldsValue({
      TypeName: row?.typeName ?? '',
      Remark: row?.remark ?? '',
      SortNo: row?.sortNo ?? rows.length * 10,
      Enabled: row?.enabled ?? true,
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await updateWareType(usage, editing.typeNo, values);
        message.success('类别已更新');
      } else {
        const result = await createWareType(usage, values);
        message.success(`类别已新增，编号 ${result.typeNo}`);
      }
      setOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存类别失败');
    } finally {
      setSaving(false);
    }
  };

  const toggle = (row: ConsumeWareTypeRow) => {
    const next = !row.enabled;
    modal.confirm({
      title: `${next ? '启用' : '停用'}类别「${row.typeName}」？`,
      content: next
        ? '启用后可在新增/修改时选择该类别。'
        : `停用后该类别不再出现在选择列表中，已归属的${itemLabel}保留原类别不变。`,
      okButtonProps: { danger: !next },
      onOk: async () => {
        try {
          await setWareTypeStatus(usage, row.typeNo, { Enabled: next });
          message.success(next ? '已启用' : '已停用');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const remove = (row: ConsumeWareTypeRow) => {
    if (row.refCount > 0) {
      message.warning(`该类别下还有 ${row.refCount} 个${itemLabel}，请先调整归类或改为停用`);
      return;
    }
    modal.confirm({
      title: `删除类别「${row.typeName}」？`,
      content: `删除后不可恢复；类别编号不会回收（CS 使用 ST_Identity 计数表发号）。`,
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteWareType(usage, row.typeNo);
          message.success('类别已删除');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const columns: ColumnsType<ConsumeWareTypeRow> = [
    {
      title: '类别编号',
      dataIndex: 'typeNo',
      width: 130,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '类别名称', dataIndex: 'typeName', width: 200, ellipsis: true },
    {
      title: '用途',
      dataIndex: 'typeMode',
      width: 110,
      render: (value: number) => {
        if (!useTypeMode) return <Tag>未区分</Tag>;
        return value === 1 ? <Tag color="blue">菜谱</Tag> : <Tag color="cyan">商品</Tag>;
      },
    },
    {
      title: `${itemLabel}数`,
      dataIndex: 'refCount',
      width: 100,
      align: 'right',
      render: (value: number) => `${intText(value)} 个`,
    },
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

  return (
    <>
      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <Input
            allowClear
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            placeholder="搜索类别编号 / 名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Space size={6}>
            <Switch size="small" checked={onlyEnabled} onChange={setOnlyEnabled} />
            <span className="consume-muted">仅启用</span>
          </Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} disabled={!canUpdate} onClick={() => openModal()}>
            新增类别
          </Button>
        </Space>
        {useTypeMode ? (
          <ConsumeHint
            type="info"
            items={['库中该类别的 Type_Mode 已区分用途，未勾选对应用途的类别不会出现在本页的新增/修改下拉中']}
          />
        ) : null}
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="typeNo"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1000 }}
          locale={{ emptyText: <ConsumeEmpty text={`暂无${itemLabel}类别`} /> }}
          pagination={false}
        />
      </Card>

      <Modal
        title={editing ? `修改类别（${editing.typeNo}）` : `新增${itemLabel}类别`}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        destroyOnClose
        okText="保存"
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="TypeName"
            label="类别名称"
            rules={[
              { required: true, message: '请输入类别名称' },
              { max: 50, message: '类别名称最长 50 个字符' },
            ]}
          >
            <Input placeholder={`例如：${itemLabel === '商品' ? '饮料' : '荤菜'}`} />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="SortNo" label="排序号" style={{ width: 160 }}>
              <InputNumber min={0} max={9999} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="Enabled" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item name="Remark" label="备注" rules={[{ max: 100, message: '备注最长 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount />
          </Form.Item>
          <Typography.Text type="secondary">
            编号按 CS 规则由 st_pd_GetMaxID 发号，修改时保持不变；菜谱类别与商品类别共用同一张表。
          </Typography.Text>
        </Form>
      </Modal>
    </>
  );
}

/* ==================== 信息 ==================== */

function WareTab({
  systemNo,
  usage,
  itemLabel,
  permPrefix,
}: {
  systemNo: 'SF' | 'XF';
  usage: ConsumeWareUsage;
  itemLabel: string;
  permPrefix: 'menu' | 'ware';
}) {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has(`consume:${permPrefix}:create`);
  const canUpdate = has(`consume:${permPrefix}:update`);
  const canDelete = has(`consume:${permPrefix}:delete`);
  const canImport = has(`consume:${permPrefix}:import`);
  const canExport = has(`consume:${permPrefix}:export`);

  const [rows, setRows] = useState<ConsumeWareRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [typeNo, setTypeNo] = useState<string | undefined>(undefined);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);
  const [unclassified, setUnclassified] = useState(false);

  const [types, setTypes] = useState<Array<{ typeNo: string; typeName: string; enabled: boolean }>>([]);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ConsumeWareRow | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const [photoRow, setPhotoRow] = useState<ConsumeWareRow | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPlan, setImportPlan] = useState<ConsumeWareImportPlan | null>(null);
  const [importOverwrite, setImportOverwrite] = useState(true);
  const [importBusy, setImportBusy] = useState(false);

  const [priceOpen, setPriceOpen] = useState(false);
  const [priceMode, setPriceMode] = useState<'percent' | 'amount'>('percent');
  const [priceValue, setPriceValue] = useState<number>(5);
  const [pricePreview, setPricePreview] = useState<Awaited<ReturnType<typeof submitBatchPrice>> | null>(null);
  const [priceBusy, setPriceBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchWares({
        systemNo,
        typeNo,
        keyword: keyword.trim() || undefined,
        enabled: enabledFilter,
        unclassified: unclassified || undefined,
        page,
        pageSize,
      });
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (error) {
      message.error(error instanceof Error ? error.message : `加载${itemLabel}失败`);
    } finally {
      setLoading(false);
    }
  }, [enabledFilter, itemLabel, keyword, message, page, pageSize, systemNo, typeNo, unclassified]);

  const loadTypes = useCallback(async () => {
    try {
      const result = await fetchWareTypeOptions({ onlyEnabled: false });
      setTypes((usage === 'menu' ? result.menu : result.goods) ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载类别失败');
    }
  }, [message, usage]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadTypes();
  }, [loadTypes]);

  const openModal = (row?: ConsumeWareRow) => {
    setEditing(row ?? null);
    form.setFieldsValue({
      WareNo: row?.wareNo ?? '',
      WareName: row?.wareName ?? '',
      WareType: row?.wareType ?? types[0]?.typeNo ?? undefined,
      WarePrice: row?.warePrice ?? 0,
      WareDiscount: row?.wareDiscount ?? 100,
      WareUnit: row?.wareUnit ?? '',
      BarCode: row?.barCode ?? '',
      Remark: row?.remark ?? '',
      SortNo: row?.sortNo ?? 0,
      Enabled: row?.enabled ?? true,
      PyLocked: row?.pyLocked ?? false,
      AliasName: row?.aliasName ?? '',
      PackSize: row?.packSize ?? undefined,
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await updateWare(editing.wareId, { ...values, SystemNo: systemNo, UpdateTime: editing.updateTime ?? undefined });
        message.success(`${itemLabel}已更新`);
      } else {
        await createWare({ ...values, SystemNo: systemNo });
        message.success(`${itemLabel}已新增`);
      }
      setOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : `保存${itemLabel}失败`);
    } finally {
      setSaving(false);
    }
  };

  const toggle = (row: ConsumeWareRow) => {
    const next = !row.enabled;
    modal.confirm({
      title: `${next ? '启用' : '停用'}${itemLabel}「${row.wareName}」？`,
      content: next
        ? '启用后可被每日菜品排布与终端售卖。'
        : `停用后该${itemLabel}不再出现在排布与终端售卖清单中，历史消费数据不受影响。`,
      okButtonProps: { danger: !next },
      onOk: async () => {
        try {
          await setWareStatus(row.wareId, { Enabled: next });
          message.success(next ? '已启用' : '已停用');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const remove = async (row: ConsumeWareRow) => {
    const refs = row.consumeRefs ?? [];
    if (refs.length > 0) {
      message.warning(`该${itemLabel}已有消费流水（${refs.join('、')}），建议改为停用以保留账目`);
      return;
    }
    const content =
      row.dishRefCount > 0
        ? `该${itemLabel}被 ${row.dishRefCount} 条每日菜品排布引用，删除将同时移除这些排布。`
        : '删除后不可恢复。';
    modal.confirm({
      title: `删除${itemLabel}「${row.wareName}」？`,
      content,
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const result = await deleteWare(row.wareId);
          message.success(
            result.removedDishRows > 0 ? `已删除，同时移除 ${result.removedDishRows} 条每日菜品排布` : '已删除',
          );
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const checkBarCode = async (code: string) => {
    if (!code.trim()) return;
    try {
      const result = await checkWareBarCode(code.trim(), systemNo);
      if (result.duplicated) {
        message.warning(result.message ?? '条码已被占用');
      } else {
        message.success('条码可用');
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '条码校验失败');
    }
  };

  const handleUploadPhoto = async (file: File) => {
    if (!photoRow) return false;
    setPhotoBusy(true);
    try {
      const result = await uploadWarePhoto(photoRow.wareId, file, systemNo);
      invalidateWarePhoto(photoRow.wareId);
      message.success(`图片已上传（${(result.bytes / 1024).toFixed(1)} KB）`);
      setPhotoRow({ ...photoRow, hasPhoto: 1 });
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setPhotoBusy(false);
    }
    return false;
  };

  const handleDeletePhoto = async () => {
    if (!photoRow) return;
    setPhotoBusy(true);
    try {
      await deleteWarePhoto(photoRow.wareId, systemNo);
      invalidateWarePhoto(photoRow.wareId);
      message.success('图片已删除');
      setPhotoRow({ ...photoRow, hasPhoto: 0 });
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    } finally {
      setPhotoBusy(false);
    }
  };

  /* ---------------- 导入 ---------------- */

  const runPreview = async (file: File) => {
    setImportBusy(true);
    try {
      const plan = await previewWareImport(file, systemNo);
      setImportPlan(plan);
      setImportFile(file);
      if (plan.invalid > 0) message.warning(`有 ${plan.invalid} 行未通过校验，可修正后重新上传`);
      else message.success(`校验通过：可新增 ${plan.createCount} 行、更新 ${plan.updateCount} 行`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入预演失败');
    } finally {
      setImportBusy(false);
    }
  };

  const runCommit = async () => {
    if (!importFile) return;
    setImportBusy(true);
    try {
      const result = await commitWareImport(importFile, systemNo, importOverwrite);
      message.success(`导入完成：新增 ${result.created} 行、更新 ${result.updated} 行`);
      setImportOpen(false);
      setImportFile(null);
      setImportPlan(null);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入提交失败');
    } finally {
      setImportBusy(false);
    }
  };

  /* ---------------- 批量调价 ---------------- */

  const runPrice = async (preview: boolean) => {
    setPriceBusy(true);
    try {
      const result = await submitBatchPrice({
        SystemNo: systemNo,
        WareIds: rows.map((row) => row.wareId),
        Mode: priceMode,
        Value: priceValue,
        Preview: preview,
      });
      setPricePreview(result);
      if (!preview) {
        message.success(`调价完成：更新 ${result.affected} 行、跳过 ${result.skipped} 行`);
        setPriceOpen(false);
        await load();
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '调价失败');
    } finally {
      setPriceBusy(false);
    }
  };

  const columns: ColumnsType<ConsumeWareRow> = [
    {
      title: '图片',
      dataIndex: 'hasPhoto',
      width: 66,
      align: 'center',
      render: (value: number, row) => (
        <span
          role="button"
          tabIndex={0}
          className="consume-thumb-wrap"
          onClick={() => setPhotoRow(row)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') setPhotoRow(row);
          }}
        >
          <WareThumb wareId={row.wareId} hasPhoto={value} size={40} />
        </span>
      ),
    },
    {
      title: '编号',
      dataIndex: 'wareNo',
      width: 120,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '名称', dataIndex: 'wareName', width: 180, ellipsis: true },
    {
      title: '类别',
      dataIndex: 'typeName',
      width: 130,
      render: (value: string | undefined, row) =>
        value || row.wareType ? (
          <span>
            {value ?? '-'}
            <span className="consume-muted"> {row.wareType}</span>
          </span>
        ) : (
          <Tag color="gold">未分类</Tag>
        ),
    },
    { title: '单价', dataIndex: 'warePrice', width: 100, align: 'right', render: (value: number) => money(value) },
    {
      title: '折扣',
      dataIndex: 'wareDiscount',
      width: 90,
      align: 'right',
      render: (value: number) => (value >= 100 ? '-' : `${value}%`),
    },
    { title: '单位', dataIndex: 'wareUnit', width: 80, render: (value?: string) => value || '-' },
    {
      title: '条码',
      dataIndex: 'barCode',
      width: 150,
      ellipsis: true,
      render: (value?: string) =>
        value ? <Typography.Text copyable={{ text: value }}>{value}</Typography.Text> : '-',
    },
    { title: '拼音码', dataIndex: 'warePy', width: 110, render: (value?: string) => value || '-' },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (value: boolean) => enabledTag(value) },
    { title: '最后修改', dataIndex: 'updateTime', width: 160, render: (value?: string) => formatTime(value) },
    {
      title: '操作',
      key: 'action',
      width: 160,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => openModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => toggle(row)}>
            {row.enabled ? '停用' : '启用'}
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => void remove(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <Select
            allowClear
            style={{ width: 200 }}
            placeholder="全部类别"
            value={typeNo}
            onChange={(value) => {
              setTypeNo(value);
              setUnclassified(false);
              setPage(1);
            }}
            options={types.map((item) => ({
              value: item.typeNo,
              label: item.enabled ? item.typeName : `${item.typeName}（停用）`,
            }))}
          />
          <Input
            allowClear
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            placeholder={'搜索编号 / 名称 / 拼音码 / 条码'}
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
          <Button
            type={unclassified ? 'primary' : 'default'}
            ghost={unclassified}
            onClick={() => {
              setUnclassified(!unclassified);
              setTypeNo(undefined);
              setPage(1);
            }}
          >
            仅未分类
          </Button>
          <span className="consume-muted">共 {intText(total)} 条</span>
        </Space>
        <div className="consume-toolbar">
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={() => openModal()}>
            新增{itemLabel}
          </Button>
          <Button disabled={!canUpdate || rows.length === 0} onClick={() => setPriceOpen(true)}>
            批量调价（当前页 {rows.length} 条）
          </Button>
          <Button icon={<ImportOutlined />} disabled={!canImport} onClick={() => setImportOpen(true)}>
            导入
          </Button>
          <Button icon={<DownloadOutlined />} disabled={!canImport} onClick={() => void downloadWareTemplate(systemNo)}>
            下载模板
          </Button>
          <Button
            icon={<DownloadOutlined />}
            disabled={!canExport}
            onClick={async () => {
              try {
                await exportWares({ systemNo, typeNo, keyword: keyword.trim() || undefined, enabled: enabledFilter, unclassified });
                message.success('导出已完成');
              } catch (error) {
                message.error(error instanceof Error ? error.message : '导出失败');
              }
            }}
          >
            导出
          </Button>
        </div>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="wareId"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1480 }}
          locale={{ emptyText: <ConsumeEmpty text={`暂无${itemLabel}，可新增或导入`} /> }}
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

      {/* 新增 / 修改 */}
      <Modal
        title={editing ? `修改${itemLabel}（${editing.wareNo}）` : `新增${itemLabel}`}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        destroyOnClose
        okText="保存"
        width={680}
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="WareNo"
              label={`${itemLabel}编号`}
              style={{ flex: 1 }}
              rules={[
                { required: true, message: `请输入${itemLabel}编号` },
                { max: 20, message: '编号最长 20 位' },
                { pattern: /^\S+$/, message: '编号不能包含空格' },
              ]}
            >
              <Input placeholder="例如 001 或 A-1001" disabled={Boolean(editing)} />
            </Form.Item>
            <Form.Item
              name="WareName"
              label={`${itemLabel}名称`}
              style={{ flex: 2 }}
              rules={[
                { required: true, message: `请输入${itemLabel}名称` },
                { max: 50, message: '名称最长 50 个字符' },
              ]}
            >
              <Input placeholder="拼音码会按名称自动生成" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="WareType" label="类别" style={{ flex: 1 }} rules={[{ required: true, message: '请选择类别' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择类别"
                options={types.map((item) => ({
                  value: item.typeNo,
                  label: `${item.typeName}（${item.typeNo}）`,
                  disabled: !item.enabled,
                }))}
              />
            </Form.Item>
            <Form.Item name="WarePrice" label="单价" style={{ width: 150 }} rules={[{ required: true, message: '请输入单价' }]}>
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="WareDiscount" label="折扣率" style={{ width: 130 }} tooltip="1–100，100 表示不打折">
              <InputNumber min={1} max={100} precision={0} style={{ width: '100%' }} addonAfter="%" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="WareUnit" label="单位" style={{ width: 140 }}>
              <Input placeholder="份 / 个 / 瓶" maxLength={8} />
            </Form.Item>
            <Form.Item
              name="BarCode"
              label="条码"
              style={{ flex: 1 }}
              rules={[{ pattern: /^[0-9A-Za-z]{0,100}$/, message: '条码只允许数字与字母，最长 100 位' }]}
            >
              <Input
                placeholder="扫码枪录入或手工输入"
                maxLength={100}
                addonAfter={
                  <Button type="link" size="small" onClick={() => void checkBarCode(form.getFieldValue('BarCode') ?? '')}>
                    校验
                  </Button>
                }
              />
            </Form.Item>
            <Form.Item name="SortNo" label="排序号" style={{ width: 130 }}>
              <InputNumber min={0} max={9999} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="AliasName" label="别名" style={{ flex: 1 }} tooltip="用于小票或终端显示，留空则显示名称">
              <Input maxLength={50} />
            </Form.Item>
            <Form.Item name="PackSize" label="包装数" style={{ width: 140 }} tooltip="按箱/按包入库时的换算数量">
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="PyLocked" label="锁定拼音码" valuePropName="checked" tooltip="锁定后修改名称不再重算拼音码">
              <Switch />
            </Form.Item>
            <Form.Item name="Enabled" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item name="Remark" label="备注" rules={[{ max: 30, message: '备注最长 30 个字符' }]}>
            <Input.TextArea rows={2} maxLength={30} showCount />
          </Form.Item>
          {editing ? (
            <Space direction="vertical" size={2}>
              <Typography.Text type="secondary">
                {itemLabel}内部 ID {editing.wareId}；拼音码 {editing.warePy || '（未生成）'}
              </Typography.Text>
              <Typography.Text type="secondary">
                保存时按最后修改时间做并发校验：若他人先改过，会提示刷新后重试。
              </Typography.Text>
            </Space>
          ) : (
            <Typography.Text type="secondary">
              内部 ID 取全表最大号 +1（含菜谱与商品），与 CS 共用同一序列。
            </Typography.Text>
          )}
        </Form>
      </Modal>

      {/* 图片 */}
      <Modal
        title={`${itemLabel}图片：${photoRow?.wareName ?? ''}`}
        open={Boolean(photoRow)}
        onCancel={() => setPhotoRow(null)}
        footer={
          <Space>
            <Button onClick={() => setPhotoRow(null)}>关闭</Button>
            <Button danger disabled={!photoRow?.hasPhoto || !canUpdate || photoBusy} loading={photoBusy} onClick={() => void handleDeletePhoto()}>
              删除图片
            </Button>
            <Upload
              accept="image/png,image/jpeg,image/bmp"
              showUploadList={false}
              beforeUpload={(file) => {
                void handleUploadPhoto(file as File);
                return false;
              }}
              disabled={!canUpdate || photoBusy}
            >
              <Button type="primary" icon={<UploadOutlined />} loading={photoBusy} disabled={!canUpdate}>
                上传/替换
              </Button>
            </Upload>
          </Space>
        }
        width={420}
      >
        {photoRow ? (
          <div className="consume-photo-modal">
            <WareThumb wareId={photoRow.wareId} hasPhoto={photoRow.hasPhoto} size={220} />
            <Typography.Text type="secondary">
              {photoRow.hasPhoto ? '支持 PNG / JPG / BMP，建议 4:3，单张不超过 2MB' : '尚未上传图片'}
            </Typography.Text>
            <Typography.Text type="secondary">图片存放在 XF_WareInfoPhoto，与 CS 同表</Typography.Text>
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未选择" />
        )}
      </Modal>

      {/* 导入 */}
      <Modal
        title={`导入${itemLabel}（${systemNo === 'XF' ? '商品档案' : '菜谱信息'}）`}
        open={importOpen}
        onCancel={() => {
          setImportOpen(false);
          setImportFile(null);
          setImportPlan(null);
        }}
        width={760}
        footer={
          <Space>
            <Button
              onClick={() => {
                setImportOpen(false);
                setImportFile(null);
                setImportPlan(null);
              }}
            >
              取消
            </Button>
            <Button type="primary" disabled={!importPlan || importPlan.valid === 0} loading={importBusy} onClick={() => void runCommit()}>
              提交导入
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="先预演再提交：预演逐行校验并把错误行一次性列全，提交时按同一份结果执行，不会写入半成品。"
          />
          <Space wrap>
            <Upload
              accept=".xlsx"
              maxCount={1}
              showUploadList={false}
              beforeUpload={(file) => {
                void runPreview(file as File);
                return false;
              }}
              disabled={importBusy}
            >
              <Button icon={<UploadOutlined />} loading={importBusy}>
                选择 Excel 文件
              </Button>
            </Upload>
            <Button icon={<DownloadOutlined />} onClick={() => void downloadWareTemplate(systemNo)}>
              下载模板
            </Button>
            <span className="consume-muted">{importFile ? importFile.name : '未选择文件'}</span>
            <Space size={6}>
              <Switch size="small" checked={importOverwrite} onChange={setImportOverwrite} />
              <span className="consume-muted">同编号覆盖更新</span>
            </Space>
          </Space>
          {importPlan ? (
            <>
              <Space wrap size={16}>
                <span>
                  总行数 <b>{importPlan.total}</b>
                </span>
                <span>
                  可导入 <b>{importPlan.valid}</b>
                </span>
                <span>
                  错误 <b>{importPlan.invalid}</b>
                </span>
                <span>
                  将新增 <b>{importPlan.createCount}</b> / 更新 <b>{importPlan.updateCount}</b>
                </span>
                {importPlan.errorsTruncated ? <Tag color="gold">错误行过多，仅显示前 100 条</Tag> : null}
              </Space>
              {importPlan.errors.length > 0 ? (
                <Table
                  size="small"
                  rowKey={(row, index) => `${row.row ?? index}-${row.wareNo ?? ''}`}
                  dataSource={importPlan.errors}
                  pagination={false}
                  scroll={{ y: 160 }}
                  columns={[
                    { title: '行号', dataIndex: 'row', width: 70 },
                    { title: '编号', dataIndex: 'wareNo', width: 130 },
                    { title: '问题', dataIndex: 'message' },
                  ]}
                />
              ) : null}
            </>
          ) : null}
        </Space>
      </Modal>

      {/* 批量调价 */}
      <Modal
        title="批量调价"
        open={priceOpen}
        onCancel={() => {
          setPriceOpen(false);
          setPricePreview(null);
        }}
        width={680}
        footer={
          <Space>
            <Button
              onClick={() => {
                setPriceOpen(false);
                setPricePreview(null);
              }}
            >
              取消
            </Button>
            <Button loading={priceBusy} onClick={() => void runPrice(true)}>
              预演
            </Button>
            <Button type="primary" loading={priceBusy} onClick={() => void runPrice(false)}>
              确认调价
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message={`调价范围为当前页 ${rows.length} 条${itemLabel}；先预演确认再提交，提交后生成下发任务。`}
          />
          <Space wrap>
            <Radio.Group value={priceMode} onChange={(event) => setPriceMode(event.target.value)}>
              <Radio.Button value="percent">按比例</Radio.Button>
              <Radio.Button value="amount">统一金额</Radio.Button>
            </Radio.Group>
            <InputNumber
              min={priceMode === 'percent' ? -90 : 0}
              max={priceMode === 'percent' ? 900 : 99999}
              precision={2}
              value={priceValue}
              onChange={(value) => setPriceValue(value ?? 0)}
              addonAfter={priceMode === 'percent' ? '%' : '元'}
            />
            <span className="consume-muted">
              {priceMode === 'percent' ? '正数为上调，例如 5 表示 +5%' : '所有选中行改为该金额'}
            </span>
          </Space>
          {pricePreview ? (
            <>
              <Space wrap size={16}>
                <span>
                  将变更 <b>{pricePreview.affected}</b> 行
                </span>
                <span>
                  跳过 <b>{pricePreview.skipped}</b> 行
                </span>
              </Space>
              <Table
                size="small"
                rowKey="wareId"
                dataSource={pricePreview.changes.slice(0, 50)}
                pagination={false}
                scroll={{ y: 200 }}
                columns={[
                  { title: '编号', dataIndex: 'wareNo', width: 110 },
                  { title: '名称', dataIndex: 'wareName', ellipsis: true },
                  { title: '原价', dataIndex: 'before', width: 90, align: 'right', render: (v: number) => money(v) },
                  { title: '新价', dataIndex: 'after', width: 90, align: 'right', render: (v: number) => money(v) },
                ]}
              />
            </>
          ) : null}
        </Space>
      </Modal>
    </>
  );
}
