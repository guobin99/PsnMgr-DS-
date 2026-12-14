import { useCallback, useEffect, useState } from 'react';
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
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type { ConsumeKeyGroupRow, ConsumeKeyItemRow } from '@/types/consume';
import {
  createKeyGroup,
  deleteKeyGroup,
  fetchKeyGroup,
  fetchKeyGroups,
  fillKeyItems,
  renameKeyGroup,
  saveKeyItems,
} from '@/services/consume';
import { ConsumeHint, ConsumePageHeader, intText, money } from './shared';

/**
 * 900209 键值。
 *
 * 键值模式终端在结算时按用户按键取值（按键 1 = 5 元、按键 2 = 10 元），
 * 键值组 = XF_KeyType 里同一 Key_Type 的一组键位，由终端的 Key_Type 引用。
 * 键位保存是「全量替换」；键位号不连续只提示不阻断（现场有人故意留号）。
 */
export default function ConsumeKeyValuePage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:keyvalue:create');
  const canUpdate = has('consume:keyvalue:update');
  const canDelete = has('consume:keyvalue:delete');

  const [groups, setGroups] = useState<ConsumeKeyGroupRow[]>([]);
  const [groupLoading, setGroupLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [activeKey, setActiveKey] = useState<number | null>(null);

  const [items, setItems] = useState<ConsumeKeyItemRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [gaps, setGaps] = useState<number[]>([]);
  const [mocs, setMocs] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm();
  const [creating, setCreating] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameForm] = Form.useForm();
  const [renaming, setRenaming] = useState(false);

  const [fillOpen, setFillOpen] = useState(false);
  const [fillForm] = Form.useForm();
  const [filling, setFilling] = useState(false);

  const loadGroups = useCallback(async () => {
    setGroupLoading(true);
    try {
      const result = await fetchKeyGroups({ keyword: keyword.trim() || undefined });
      setGroups(result.items ?? []);
      setActiveKey((prev) => {
        if (prev && (result.items ?? []).some((item) => item.keyType === prev)) return prev;
        return result.items?.[0]?.keyType ?? null;
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载键值组失败');
    } finally {
      setGroupLoading(false);
    }
  }, [keyword, message]);

  const loadDetail = useCallback(async () => {
    if (activeKey === null) {
      setItems([]);
      setGaps([]);
      setMocs([]);
      return;
    }
    setDetailLoading(true);
    try {
      const result = await fetchKeyGroup(activeKey);
      setItems(result.items ?? []);
      setGaps(result.gaps ?? []);
      setMocs(result.mocs ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载键位失败');
    } finally {
      setDetailLoading(false);
    }
  }, [activeKey, message]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const activeGroup = groups.find((item) => item.keyType === activeKey) ?? null;

  const patchItem = (index: number, patch: Partial<ConsumeKeyItemRow>) => {
    setItems((prev) => prev.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  };

  const addRow = () => {
    const max = items.reduce((acc, item) => Math.max(acc, item.keyValue), 0);
    setItems((prev) => [
      ...prev,
      { keyValue: max + 1, keyFund: 0, remark: '', keyType: activeKey ?? undefined, keyTypeName: activeGroup?.keyTypeName ?? '' },
    ]);
  };

  const removeRow = (index: number) => {
    setItems((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
  };

  const submitItems = async () => {
    if (activeKey === null) return;
    if (items.length === 0) {
      message.warning('每组至少需要 1 个键位');
      return;
    }
    const seen = new Set<number>();
    for (const item of items) {
      if (!item.keyValue || item.keyValue < 1) {
        message.warning('键位号必须是从 1 开始的整数');
        return;
      }
      if (seen.has(item.keyValue)) {
        message.warning(`键位号 ${item.keyValue} 重复，请先修正`);
        return;
      }
      seen.add(item.keyValue);
    }
    setSaving(true);
    try {
      const result = await saveKeyItems(activeKey, items);
      message.success(`键位已保存，共 ${result.count} 个`);
      await loadDetail();
      await loadGroups();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存键位失败');
    } finally {
      setSaving(false);
    }
  };

  const submitCreate = async () => {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      const result = await createKeyGroup(values);
      message.success(`键值组已新增，编号 ${result.keyType}（${result.keyCount} 个键位）`);
      setCreateOpen(false);
      setActiveKey(result.keyType);
      await loadGroups();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '新增键值组失败');
    } finally {
      setCreating(false);
    }
  };

  const submitRename = async () => {
    if (activeKey === null) return;
    const values = await renameForm.validateFields();
    setRenaming(true);
    try {
      await renameKeyGroup(activeKey, values);
      message.success('组名已更新');
      setRenameOpen(false);
      await loadGroups();
      await loadDetail();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '更新组名失败');
    } finally {
      setRenaming(false);
    }
  };

  const submitFill = async (preview: boolean) => {
    if (activeKey === null) return;
    const values = await fillForm.validateFields();
    setFilling(true);
    try {
      const result = await fillKeyItems(activeKey, { ...values, Preview: preview });
      if (preview) {
        message.success(`预演：将生成 ${result.count} 个键位，起始 ${values.StartFund} 元、步长 ${values.Step} 元`);
      } else {
        message.success(`已批量填充 ${result.count} 个键位`);
        setFillOpen(false);
        await loadDetail();
        await loadGroups();
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '填充失败');
    } finally {
      setFilling(false);
    }
  };

  const removeGroup = () => {
    if (activeKey === null || !activeGroup) return;
    if (mocs.length > 0) {
      message.warning(`该键值组被 ${mocs.length} 台终端引用（${mocs.slice(0, 5).join('、')}），请先解绑`);
      return;
    }
    modal.confirm({
      title: `删除键值组 ${activeKey}「${activeGroup.keyTypeName ?? ''}」？`,
      content: `将同时删除该组的 ${activeGroup.keyCount} 个键位，不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteKeyGroup(activeKey);
          message.success('键值组已删除');
          setActiveKey(null);
          await loadGroups();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  const columns: ColumnsType<ConsumeKeyItemRow> = [
    {
      title: '键位',
      dataIndex: 'keyValue',
      width: 110,
      render: (value: number, __, index) => (
        <InputNumber
          min={1}
          max={64}
          precision={0}
          value={value}
          style={{ width: '100%' }}
          onChange={(next) => patchItem(index, { keyValue: next ?? 0 })}
        />
      ),
    },
    {
      title: '金额',
      dataIndex: 'keyFund',
      width: 170,
      render: (value: number | null | undefined, __, index) => (
        <InputNumber
          min={0}
          max={99999}
          precision={2}
          value={value ?? 0}
          style={{ width: '100%' }}
          addonAfter="元"
          onChange={(next) => patchItem(index, { keyFund: next ?? 0 })}
        />
      ),
    },
    {
      title: '备注',
      dataIndex: 'remark',
      render: (value: string | undefined, __, index) => (
        <Input
          value={value ?? ''}
          maxLength={50}
          placeholder="选填"
          onChange={(event) => patchItem(index, { remark: event.target.value })}
        />
      ),
    },
    {
      title: '',
      key: 'action',
      width: 60,
      render: (_, __, index) => (
        <Tooltip title="删除该键位">
          <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => removeRow(index)} />
        </Tooltip>
      ),
    },
  ];

  return (
    <div className="system-page">
      <Card
        className="system-context-card"
        styles={{ body: { padding: 14 } }}
        extra={
          <Space size={4}>
            <Tooltip title="刷新键值组">
              <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void loadGroups()} />
            </Tooltip>
            <Button size="small" type="primary" ghost icon={<PlusOutlined />} disabled={!canCreate} onClick={() => {
              createForm.setFieldsValue({ KeyCount: 10 });
              setCreateOpen(true);
            }}>
              新增组
            </Button>
          </Space>
        }
      >
        <p className="system-context-title">键值组（终端按键位取值）</p>
        <Input
          allowClear
          size="small"
          className="system-context-search"
          prefix={<SearchOutlined />}
          placeholder="搜索组名 / 组号"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className="system-context-list">
          {groupLoading ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="加载中…" />
          ) : groups.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无键值组" />
          ) : (
            groups.map((item) => (
              <div
                key={item.keyType}
                role="button"
                tabIndex={0}
                className={`system-context-item${item.keyType === activeKey ? ' is-active' : ''}`}
                onClick={() => setActiveKey(item.keyType)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') setActiveKey(item.keyType);
                }}
              >
                <strong>{item.keyTypeName || `键值组 ${item.keyType}`}</strong>
                <span>
                  {item.keyType} · {item.keyCount} 键 · 最高 {money(item.maxFund)} · 引用 {item.mocCount} 台
                </span>
              </div>
            ))
          )}
        </div>
      </Card>

      <div className="system-workspace">
        <ConsumePageHeader
          title={activeGroup ? `键位维护：${activeGroup.keyTypeName ?? ''}（${activeGroup.keyType}）` : '键位维护'}
          description={
            '键值模式终端按用户按键取值，键位号从 1 开始；键位不连续只提示不阻断\n' +
            '保存为全量替换：当前表格就是该组的最终键位集合'
          }
          extra={
            <Space>
              <Button icon={<ReloadOutlined />} onClick={() => void loadDetail()} loading={detailLoading} disabled={activeKey === null}>
                刷新
              </Button>
              <Button icon={<EditOutlined />} disabled={!canUpdate || activeKey === null} onClick={() => {
                renameForm.setFieldsValue({ KeyTypeName: activeGroup?.keyTypeName ?? '' });
                setRenameOpen(true);
              }}>
                改组名
              </Button>
              <Button icon={<ThunderboltOutlined />} disabled={!canUpdate || activeKey === null} onClick={() => {
                fillForm.setFieldsValue({ StartFund: 5, Step: 5, Count: 10 });
                setFillOpen(true);
              }}>
                批量填充
              </Button>
              <Button icon={<PlusOutlined />} disabled={!canUpdate || activeKey === null} onClick={addRow}>
                新增键位
              </Button>
              <Button type="primary" loading={saving} disabled={!canUpdate || activeKey === null} onClick={() => void submitItems()}>
                保存键位
              </Button>
              <Button danger icon={<DeleteOutlined />} disabled={!canDelete || activeKey === null} onClick={removeGroup}>
                删除组
              </Button>
            </Space>
          }
        />

        {activeKey === null ? (
          <Card className="table-card" styles={{ body: { padding: 24 } }}>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请在左侧选择键值组，或新增一个组" />
          </Card>
        ) : (
          <>
            <ConsumeHint
              items={[
                gaps.length > 0
                  ? `键位编号不连续（缺少 ${gaps.slice(0, 10).join('、')}${gaps.length > 10 ? ' 等' : ''}），只提示不阻断保存`
                  : null,
                mocs.length > 0
                  ? `该组被 ${mocs.length} 台终端引用：${mocs.slice(0, 8).join('、')}${mocs.length > 8 ? ' 等' : ''}`
                  : null,
              ]}
            />
            <Card className="table-card" styles={{ body: { padding: 0 } }}>
              <Table
                size="small"
                rowKey={(_, index) => `key-${index}`}
                loading={detailLoading}
                dataSource={items}
                columns={columns}
                pagination={false}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无键位，点「新增键位」" /> }}
                footer={() => (
                  <Space size={16}>
                    <span className="consume-muted">共 {items.length} 个键位</span>
                    <span className="consume-muted">
                      合计金额 {money(items.reduce((sum, item) => sum + Number(item.keyFund ?? 0), 0))}
                    </span>
                    <span className="consume-muted">
                      最高键位 {intText(items.reduce((max, item) => Math.max(max, item.keyValue), 0))}
                    </span>
                  </Space>
                )}
              />
            </Card>
          </>
        )}
      </div>

      {/* 新增组 */}
      <Modal
        title="新增键值组"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submitCreate()}
        confirmLoading={creating}
        okText="新增"
        destroyOnClose
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="KeyTypeName"
            label="组名"
            rules={[
              { required: true, message: '请输入组名' },
              { max: 20, message: '组名最长 20 个字符' },
            ]}
          >
            <Input placeholder="例如：早餐标准键值" />
          </Form.Item>
          <Form.Item name="KeyCount" label="初始键位数" rules={[{ required: true, message: '请输入键位数' }]} tooltip="1–64，后续可增删">
            <InputNumber min={1} max={64} precision={0} style={{ width: '100%' }} />
          </Form.Item>
          <Typography.Text type="secondary">
            组号取 Key_Type 最大值 +1；初始键位金额为 0，可用「批量填充」一次设好。
          </Typography.Text>
        </Form>
      </Modal>

      {/* 改组名 */}
      <Modal
        title={`修改组名（${activeKey ?? ''}）`}
        open={renameOpen}
        onCancel={() => setRenameOpen(false)}
        onOk={() => void submitRename()}
        confirmLoading={renaming}
        okText="保存"
        destroyOnClose
      >
        <Form form={renameForm} layout="vertical">
          <Form.Item
            name="KeyTypeName"
            label="组名"
            rules={[
              { required: true, message: '请输入组名' },
              { max: 20, message: '组名最长 20 个字符' },
            ]}
          >
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      {/* 批量填充 */}
      <Modal
        title="批量填充键位金额"
        open={fillOpen}
        onCancel={() => setFillOpen(false)}
        okText="确认填充"
        onOk={() => void submitFill(false)}
        confirmLoading={filling}
        destroyOnClose
        footer={
          <Space>
            <Button onClick={() => setFillOpen(false)}>取消</Button>
            <Button loading={filling} onClick={() => void submitFill(true)}>
              预演
            </Button>
            <Button type="primary" loading={filling} onClick={() => void submitFill(false)}>
              确认填充
            </Button>
          </Space>
        }
      >
        <Form form={fillForm} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="StartFund" label="起始金额" style={{ flex: 1 }} rules={[{ required: true, message: '请输入起始金额' }]}>
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="Step" label="步长" style={{ flex: 1 }} rules={[{ required: true, message: '请输入步长' }]}>
              <InputNumber min={0} max={99999} precision={2} style={{ width: '100%' }} addonAfter="元" />
            </Form.Item>
            <Form.Item name="Count" label="键位数" style={{ width: 140 }} rules={[{ required: true, message: '请输入键位数' }]}>
              <InputNumber min={1} max={64} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Typography.Text type="secondary">
            键位 1 取起始金额，其后每个键位递增一个步长（例如 5 / 5 / 10 → 5、10、15…）。填充会覆盖现有键位金额。
          </Typography.Text>
        </Form>
      </Modal>
    </div>
  );
}
