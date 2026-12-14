import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  EditOutlined,
  EllipsisOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import type { ConsumeAreaRow, ConsumeSectionRow } from '@/types/consume';
import {
  createArea,
  createSection,
  deleteArea,
  deleteSection,
  fetchAreaReferences,
  fetchAreas,
  fetchSections,
  setAreaStatus,
  setSectionStatus,
  updateArea,
  updateSection,
} from '@/services/consume';
import { ConsumePageHeader, enabledTag, formatTime, intText } from './shared';

/**
 * 900201 区域与食堂。
 *
 * 左侧是区域（XF_Section），右侧是食堂/场所（XF_Area）。两级结构决定终端的可选范围，
 * 因此删除一律先查引用：被终端引用时只允许停用，不允许删除。
 * 编号由后端发号（区域 MAX+1 补零 4 位，食堂走 XF_pd_GetMaxAreaNo），页面只读展示。
 */
export default function ConsumeAreaPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canCreate = has('consume:area:create');
  const canUpdate = has('consume:area:update');
  const canDelete = has('consume:area:delete');

  const [areaLabel, setAreaLabel] = useState('食堂');
  const [sections, setSections] = useState<ConsumeSectionRow[]>([]);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [sectionKeyword, setSectionKeyword] = useState('');
  const [activeSectNo, setActiveSectNo] = useState<string | null>(null);

  const [rows, setRows] = useState<ConsumeAreaRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);

  const [sectionOpen, setSectionOpen] = useState(false);
  const [editingSection, setEditingSection] = useState<ConsumeSectionRow | null>(null);
  const [sectionForm] = Form.useForm();
  const [sectionSaving, setSectionSaving] = useState(false);

  const [areaOpen, setAreaOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<ConsumeAreaRow | null>(null);
  const [areaForm] = Form.useForm();
  const [areaSaving, setAreaSaving] = useState(false);

  const loadSections = useCallback(async () => {
    setSectionLoading(true);
    try {
      const result = await fetchSections({ keyword: sectionKeyword.trim() || undefined, pageSize: 200 });
      setSections(result.items ?? []);
      if (result.areaLabel) setAreaLabel(result.areaLabel);
      setActiveSectNo((prev) => {
        if (prev && (result.items ?? []).some((item) => item.sectNo === prev)) return prev;
        return result.items?.[0]?.sectNo ?? null;
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载区域失败');
    } finally {
      setSectionLoading(false);
    }
  }, [message, sectionKeyword]);

  const loadAreas = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchAreas({
        sectNo: activeSectNo ?? undefined,
        keyword: keyword.trim() || undefined,
        enabled: enabledFilter,
        page,
        pageSize,
      });
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
      if (result.areaLabel) setAreaLabel(result.areaLabel);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载食堂失败');
    } finally {
      setLoading(false);
    }
  }, [activeSectNo, enabledFilter, keyword, message, page, pageSize]);

  useEffect(() => {
    void loadSections();
    // 只有在搜索词变化时才重新拉区域，避免翻页时重置选中的区域
  }, [loadSections]);

  useEffect(() => {
    void loadAreas();
  }, [loadAreas]);

  const activeSection = useMemo(
    () => sections.find((item) => item.sectNo === activeSectNo) ?? null,
    [sections, activeSectNo],
  );

  /* ---------------- 区域操作 ---------------- */

  const openSectionModal = (row?: ConsumeSectionRow) => {
    setEditingSection(row ?? null);
    sectionForm.setFieldsValue({
      SectName: row?.sectName ?? '',
      Remark: row?.remark ?? '',
      SortNo: row?.sortNo ?? sections.length * 10,
      Enabled: row?.enabled ?? true,
    });
    setSectionOpen(true);
  };

  const submitSection = async () => {
    const values = await sectionForm.validateFields();
    setSectionSaving(true);
    try {
      if (editingSection) {
        await updateSection(editingSection.sectNo, values);
        message.success(`区域已更新（编号 ${editingSection.sectNo} 不变）`);
      } else {
        const result = await createSection(values);
        message.success(`区域已新增，编号 ${result.sectNo}`);
        setActiveSectNo(result.sectNo);
      }
      setSectionOpen(false);
      await loadSections();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存区域失败');
    } finally {
      setSectionSaving(false);
    }
  };

  const runSectionStatus = async (row: ConsumeSectionRow, enabled: boolean) => {
    try {
      await setSectionStatus(row.sectNo, { Enabled: enabled, Force: !enabled && row.areaCount > 0 });
      message.success(enabled ? '区域已启用' : '区域已停用');
      await loadSections();
      await loadAreas();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const toggleSection = (row: ConsumeSectionRow, enabled: boolean) => {
    if (enabled || row.areaCount === 0) {
      void runSectionStatus(row, enabled);
      return;
    }
    modal.confirm({
      title: `停用区域「${row.sectName}」？`,
      content: `该区域下有 ${row.areaCount} 个${areaLabel}，停用区域只影响新增时的可选范围，已归属的${areaLabel}与终端保持不变。`,
      okText: '停用',
      okButtonProps: { danger: true },
      onOk: () => runSectionStatus(row, enabled),
    });
  };

  const removeSection = (row: ConsumeSectionRow) => {
    if (row.areaCount > 0) {
      message.warning(`该区域下还有 ${row.areaCount} 个${areaLabel}，请先转移或删除${areaLabel}`);
      return;
    }
    modal.confirm({
      title: `删除区域「${row.sectName}」？`,
      content: '删除后不可恢复；区域编号不会被回收，后续新增仍按最大号 +1 发号。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteSection(row.sectNo);
          message.success('区域已删除');
          if (activeSectNo === row.sectNo) setActiveSectNo(null);
          await loadSections();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      },
    });
  };

  /* ---------------- 食堂操作 ---------------- */

  const openAreaModal = (row?: ConsumeAreaRow) => {
    if (!activeSectNo) {
      message.warning('请先在左侧选择或新增一个区域');
      return;
    }
    setEditingArea(row ?? null);
    areaForm.setFieldsValue({
      AreaName: row?.areaName ?? '',
      SectNo: row?.sectNo ?? activeSectNo,
      Manager: row?.manager ?? '',
      Tel: row?.tel ?? '',
      CostCenter: row?.costCenter ?? '',
      Remark: row?.remark ?? '',
      SortNo: row?.sortNo ?? rows.length * 10,
      Enabled: row?.enabled ?? true,
    });
    setAreaOpen(true);
  };

  const submitArea = async () => {
    const values = await areaForm.validateFields();
    setAreaSaving(true);
    try {
      if (editingArea) {
        await updateArea(editingArea.areaNo, values);
        message.success(`${areaLabel}已更新（编号 ${editingArea.areaNo} 不变）`);
      } else {
        const result = await createArea(values);
        message.success(`${areaLabel}已新增，编号 ${result.areaNo}`);
      }
      setAreaOpen(false);
      await loadAreas();
      await loadSections();
    } catch (error) {
      message.error(error instanceof Error ? error.message : `保存${areaLabel}失败`);
    } finally {
      setAreaSaving(false);
    }
  };

  const runAreaStatus = async (row: ConsumeAreaRow, next: boolean) => {
    try {
      await setAreaStatus(row.areaNo, { Enabled: next, Force: !next && row.mocCount > 0 });
      message.success(next ? '已启用' : '已停用');
      await loadAreas();
      await loadSections();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const toggleArea = (row: ConsumeAreaRow) => {
    const next = !row.enabled;
    if (next || row.mocCount === 0) {
      void runAreaStatus(row, next);
      return;
    }
    modal.confirm({
      title: `停用${areaLabel}「${row.areaName}」？`,
      content: `该${areaLabel}下有 ${row.mocCount} 台终端在运行，停用后终端仍可消费，但不再出现在新增终端的可选范围内。`,
      okText: '停用',
      okButtonProps: { danger: true },
      onOk: () => runAreaStatus(row, next),
    });
  };

  const removeArea = async (row: ConsumeAreaRow) => {
    try {
      const reference = await fetchAreaReferences(row.areaNo);
      if (!reference.deletable) {
        message.warning(reference.message ?? `该${areaLabel}被终端引用，不能删除；可改为停用`);
        return;
      }
      modal.confirm({
        title: `删除${areaLabel}「${row.areaName}」？`,
        content: '删除后不可恢复，与该场所关联的历史消费数据不受影响。',
        okText: '删除',
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            await deleteArea(row.areaNo);
            message.success('已删除');
            await loadAreas();
            await loadSections();
          } catch (error) {
            message.error(error instanceof Error ? error.message : '删除失败');
          }
        },
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const columns: ColumnsType<ConsumeAreaRow> = [
    {
      title: `${areaLabel}编号`,
      dataIndex: 'areaNo',
      width: 130,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    {
      title: `${areaLabel}名称`,
      dataIndex: 'areaName',
      width: 200,
      ellipsis: true,
      render: (value: string, row) => (
        <Space size={6}>
          <span>{value}</span>
          {row.enabled ? null : <span className="consume-muted">（停用）</span>}
        </Space>
      ),
    },
    { title: '所属区域', dataIndex: 'sectName', width: 140, render: (value?: string) => value || '-' },
    { title: '负责人', dataIndex: 'manager', width: 110, render: (value?: string) => value || '-' },
    { title: '联系电话', dataIndex: 'tel', width: 130, render: (value?: string) => value || '-' },
    { title: '成本中心', dataIndex: 'costCenter', width: 120, render: (value?: string) => value || '-' },
    {
      title: '终端数',
      dataIndex: 'mocCount',
      width: 90,
      align: 'right',
      render: (value: number) => (value > 0 ? <span>{intText(value)} 台</span> : <span className="consume-muted">-</span>),
    },
    { title: '排序', dataIndex: 'sortNo', width: 80, align: 'right' },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (value: boolean) => enabledTag(value) },
    { title: '最后修改', dataIndex: 'updateTime', width: 160, render: (value?: string) => formatTime(value) },
    {
      title: '操作',
      key: 'action',
      width: 160,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => openAreaModal(row)}>
            修改
          </Button>
          <Button type="link" size="small" disabled={!canUpdate} onClick={() => void toggleArea(row)}>
            {row.enabled ? '停用' : '启用'}
          </Button>
          <Button type="link" size="small" danger disabled={!canDelete} onClick={() => void removeArea(row)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="system-page">
      <Card
        className="system-context-card"
        title={null}
        styles={{ body: { padding: 14 } }}
        extra={
          <Space size={4}>
            <Tooltip title="刷新区域">
              <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void loadSections()} />
            </Tooltip>
            <Tooltip title="修改当前区域">
              <Button
                size="small"
                type="text"
                icon={<EditOutlined />}
                disabled={!canUpdate || !activeSection}
                onClick={() => openSectionModal(activeSection ?? undefined)}
              />
            </Tooltip>
            <Button size="small" type="primary" ghost icon={<PlusOutlined />} disabled={!canCreate} onClick={() => openSectionModal()}>
              区域
            </Button>
          </Space>
        }
      >
        <p className="system-context-title">区域（一级，统计与结算维度）</p>
        <Input
          allowClear
          size="small"
          className="system-context-search"
          prefix={<SearchOutlined />}
          placeholder="搜索区域编号 / 名称"
          value={sectionKeyword}
          onChange={(event) => setSectionKeyword(event.target.value)}
        />
        <div className="system-context-list">
          {sectionLoading ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="加载中…" />
          ) : sections.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无区域，请先新增" />
          ) : (
            sections.map((item) => (
              <div
                key={item.sectNo}
                role="button"
                tabIndex={0}
                className={`system-context-item${item.sectNo === activeSectNo ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveSectNo(item.sectNo);
                  setPage(1);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    setActiveSectNo(item.sectNo);
                    setPage(1);
                  }
                }}
              >
                <div className="consume-section-row">
                  <strong>
                    {item.sectName}
                    {item.enabled ? null : <span className="consume-muted"> · 停用</span>}
                  </strong>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        { key: 'edit', icon: <EditOutlined />, label: '修改区域', disabled: !canUpdate },
                        { key: 'toggle', label: item.enabled ? '停用区域' : '启用区域', disabled: !canUpdate },
                        { key: 'delete', icon: <DeleteOutlined />, label: '删除区域', danger: true, disabled: !canDelete },
                      ],
                      onClick: ({ key, domEvent }) => {
                        domEvent.stopPropagation();
                        if (key === 'edit') openSectionModal(item);
                        if (key === 'toggle') void toggleSection(item, !item.enabled);
                        if (key === 'delete') void removeSection(item);
                      },
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      className="consume-section-more"
                      icon={<EllipsisOutlined />}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </Dropdown>
                </div>
                <span>
                  {item.sectNo} · {areaLabel} {item.areaCount} 个（启用 {item.enabledAreaCount}）
                </span>
              </div>
            ))
          )}
        </div>
      </Card>

      <div className="system-workspace">
        <ConsumePageHeader
          title={`${areaLabel}（二级，终端归属与消费归集维度）`}
          description={`当前区域：${activeSection ? `${activeSection.sectName}（${activeSection.sectNo}）` : '未选择'}\n编号规则沿用 CS：前 2 位为子系统段码，其后为层级段码，最长 12 位`}
          extra={
            <Space>
              <Button icon={<ReloadOutlined />} onClick={() => void loadAreas()}>
                刷新
              </Button>
              <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !activeSectNo} onClick={() => openAreaModal()}>
                新增{areaLabel}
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
              placeholder={`搜索${areaLabel}编号 / 名称 / 负责人`}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value);
                setPage(1);
              }}
            />
            <Select
              allowClear
              style={{ width: 140 }}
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
            <span className="consume-muted">共 {intText(total)} 条</span>
          </Space>
        </Card>

        <Card className="table-card" styles={{ body: { padding: 0 } }}>
          <Table
            rowKey="areaNo"
            size="small"
            loading={loading}
            dataSource={rows}
            columns={columns}
            scroll={{ x: 1380 }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`该区域下暂无${areaLabel}`} /> }}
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
      </div>

      <Modal
        title={editingSection ? '修改区域' : '新增区域'}
        open={sectionOpen}
        onCancel={() => setSectionOpen(false)}
        onOk={() => void submitSection()}
        confirmLoading={sectionSaving}
        destroyOnClose
        okText="保存"
      >
        <Form form={sectionForm} layout="vertical">
          <Form.Item
            name="SectName"
            label="区域名称"
            rules={[
              { required: true, message: '请输入区域名称' },
              { max: 20, message: '区域名称最长 20 个字符（CS 表结构限制）' },
            ]}
          >
            <Input placeholder="例如：一食堂区域" />
          </Form.Item>
          <Form.Item name="SortNo" label="排序号（越小越靠前）">
            <InputNumber min={0} max={9999} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="Remark" label="备注" rules={[{ max: 20, message: '备注最长 20 个字符' }]}>
            <Input.TextArea rows={2} maxLength={20} showCount />
          </Form.Item>
          <Form.Item name="Enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
          {editingSection ? (
            <Typography.Text type="secondary">
              区域编号 {editingSection.sectNo} 由系统发号，修改时保持不变。
            </Typography.Text>
          ) : null}
        </Form>
      </Modal>

      <Modal
        title={editingArea ? `修改${areaLabel}` : `新增${areaLabel}`}
        open={areaOpen}
        onCancel={() => setAreaOpen(false)}
        onOk={() => void submitArea()}
        confirmLoading={areaSaving}
        destroyOnClose
        okText="保存"
        width={620}
      >
        <Form form={areaForm} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="AreaName"
              label={`${areaLabel}名称`}
              style={{ flex: 1 }}
              rules={[
                { required: true, message: `请输入${areaLabel}名称` },
                { max: 30, message: '名称最长 30 个字符（CS 表结构限制）' },
              ]}
            >
              <Input placeholder="例如：一食堂一楼" />
            </Form.Item>
            <Form.Item name="SectNo" label="所属区域" style={{ width: 200 }} rules={[{ required: true, message: '请选择区域' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={sections.map((item) => ({
                  value: item.sectNo,
                  label: `${item.sectName}（${item.sectNo}）`,
                  disabled: !item.enabled,
                }))}
              />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="Manager" label="负责人" style={{ flex: 1 }}>
              <Input placeholder="选填" maxLength={20} />
            </Form.Item>
            <Form.Item
              name="Tel"
              label="联系电话"
              style={{ flex: 1 }}
              rules={[{ pattern: /^[0-9\-+() ]{0,20}$/, message: '电话只能包含数字、空格与 - + ( )' }]}
            >
              <Input placeholder="选填" maxLength={20} />
            </Form.Item>
            <Form.Item name="CostCenter" label="成本中心" style={{ flex: 1 }}>
              <Input placeholder="选填，用于财务归集" maxLength={30} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="SortNo" label="排序号" style={{ width: 160 }}>
              <InputNumber min={0} max={9999} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="Enabled" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item name="Remark" label="备注" rules={[{ max: 20, message: '备注最长 20 个字符' }]}>
            <Input.TextArea rows={2} maxLength={20} showCount />
          </Form.Item>
          {editingArea ? (
            <Typography.Text type="secondary">
              {areaLabel}编号 {editingArea.areaNo} 由系统按层级规则发号，修改时保持不变。
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">
              新增时按「子系统段码 + 层级段码」自动发号，与 CS 端保持同一套规则。
            </Typography.Text>
          )}
        </Form>
      </Modal>
    </div>
  );
}
