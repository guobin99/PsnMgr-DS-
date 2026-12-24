import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { attendanceApi } from '@/services/attendance';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';

/** J101–J118 与 KQ_Monthly 月报列一一对应，禁止新建区间外编号、禁止删除 */
const inMonthlyRange = (no: string): boolean => /^J1(0[1-9]|1[0-8])$/.test(String(no || '').toUpperCase());

type LeaveType = {
  kindNo: string;
  kindName: string;
  kindCode: string;
  isDeduct: boolean;
  enabled: boolean;
  sortNo: number;
  remark: string;
  currentUsage: number;
  historyUsage: number;
  usageCount: number;
  hasMonthlyColumn: boolean;
  monthlyColumnText: string;
};

function LeaveTypesContent() {
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);
  const [suggestedNo, setSuggestedNo] = useState('J104');
  const [selectedNo, setSelectedNo] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const [usageOpen, setUsageOpen] = useState(false);
  const [usageData, setUsageData] = useState<any>(null);

  const [deleteTarget, setDeleteTarget] = useState<LeaveType | null>(null);
  const [deleteInput, setDeleteInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const selected = useMemo(() => rows.find((r) => r.kindNo === selectedNo) || null, [rows, selectedNo]);

  const fillForm = useCallback((row: LeaveType | null, isCreate: boolean, nextNo?: string) => {
    if (row) {
      form.setFieldsValue({
        KindNo: row.kindNo,
        KindName: row.kindName,
        KindCode: row.kindCode || '',
        IsDeduct: row.isDeduct,
        Enabled: row.enabled,
        SortNo: row.sortNo,
        Remark: row.remark || '',
      });
    } else if (isCreate) {
      form.setFieldsValue({
        KindNo: nextNo || suggestedNo,
        KindName: '',
        KindCode: '',
        IsDeduct: true,
        Enabled: true,
        SortNo: rows.length * 10 + 10,
        Remark: '',
      });
    } else {
      form.resetFields();
    }
  }, [form, rows.length, suggestedNo]);

  const load = useCallback(async (keepSelection = true) => {
    setLoading(true);
    try {
      const res = await attendanceApi.leaveTypes.list({ keyword: keyword.trim() || undefined, enabled: enabledFilter, pageSize: 200 });
      const list = (res.items || []) as LeaveType[];
      setRows(list);
      setSuggestedNo(res.suggestedKindNo || 'J119');
      if (keepSelection && selectedNo && list.some((r) => r.kindNo === selectedNo)) {
        const row = list.find((r) => r.kindNo === selectedNo)!;
        if (!creating) fillForm(row, false);
      } else if (list.length > 0 && !creating) {
        setSelectedNo(list[0].kindNo);
        fillForm(list[0], false);
      } else if (list.length === 0) {
        setSelectedNo(null);
        fillForm(null, false);
      }
    } catch (e) {
      message.error(errText(e, '加载假种列表失败'));
    } finally {
      setLoading(false);
    }
  }, [creating, fillForm, keyword, message, selectedNo]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledFilter]);

  const selectRow = (row: LeaveType) => {
    if (creating && form.isFieldsTouched()) {
      modal.confirm({
        title: '放弃新建的假种？',
        content: '当前正在新建假种，切换后将丢弃未保存内容。',
        okText: '放弃并切换',
        onOk: () => {
          setCreating(false);
          setSelectedNo(row.kindNo);
          fillForm(row, false);
        },
      });
      return;
    }
    setCreating(false);
    setSelectedNo(row.kindNo);
    fillForm(row, false);
  };

  const startCreate = () => {
    setCreating(true);
    setSelectedNo(null);
    fillForm(null, true, suggestedNo);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const payload = {
      KindNo: String(values.KindNo || '').trim().toUpperCase(),
      KindName: String(values.KindName || '').trim(),
      KindCode: String(values.KindCode || '').trim().toUpperCase(),
      IsDeduct: Boolean(values.IsDeduct),
      Enabled: Boolean(values.Enabled),
      SortNo: Number(values.SortNo || 0),
      Remark: values.Remark || '',
    };
    setSaving(true);
    try {
      if (creating) {
        const created = await attendanceApi.leaveTypes.create(payload);
        message.success(`假种 ${created.kindNo} 已新增（已绑定月报列）`);
        setCreating(false);
        setSelectedNo(created.kindNo);
        fillForm(created as LeaveType, false);
        await load(false);
      } else if (selected) {
        await attendanceApi.leaveTypes.update(selected.kindNo, payload);
        message.success(`假种 ${selected.kindNo} 已保存`);
        await load();
      }
    } catch (e) {
      message.error(errText(e, '保存假种失败'));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (row: LeaveType, enabled: boolean) => {
    try {
      await attendanceApi.leaveTypes.update(row.kindNo, { enabled });
      message.success(`假种 ${row.kindNo} 已${enabled ? '启用' : '停用'}（CS 端仍可见停用假种，这是已知差异）`);
      await load();
    } catch (e) {
      message.error(errText(e, '切换状态失败'));
    }
  };

  const showUsage = async (row: LeaveType) => {
    try {
      const res = await attendanceApi.leaveTypes.usage(row.kindNo);
      setUsageData(res);
      setUsageOpen(true);
    } catch (e) {
      message.error(errText(e, '引用检查失败'));
    }
  };

  const askDelete = async (row: LeaveType) => {
    try {
      const res = await attendanceApi.leaveTypes.usage(row.kindNo);
      if (!res.canDelete) {
        modal.warning({
          title: `假种 ${row.kindNo} ${row.kindName} 不能删除`,
          width: 560,
          content: (
            <div>
              <p>{res.message}</p>
              <p className="att-hint">删除会令历史请假记录悬挂；如不再使用，请在右侧关闭“启用”开关改为停用，历史数据与月报不受影响。</p>
            </div>
          ),
          okText: '知道了',
        });
        return;
      }
      setDeleteTarget(row);
      setDeleteInput('');
    } catch (e) {
      message.error(errText(e, '引用检查失败'));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteInput.trim() !== deleteTarget.kindName) {
      message.warning('请输入要删除的假种名称以确认');
      return;
    }
    setDeleting(true);
    try {
      await attendanceApi.leaveTypes.remove(deleteTarget.kindNo);
      message.success(`假种 ${deleteTarget.kindNo} 已删除`);
      setDeleteTarget(null);
      if (selectedNo === deleteTarget.kindNo) setSelectedNo(null);
      await load(false);
    } catch (e) {
      message.error(errText(e, '删除假种失败'));
    } finally {
      setDeleting(false);
    }
  };

  const columns: ColumnsType<LeaveType> = [
    {
      title: '排序',
      dataIndex: 'sortNo',
      width: 62,
      align: 'right',
      render: (v) => <span className="att-hint">{v}</span>,
    },
    {
      title: '编号',
      dataIndex: 'kindNo',
      width: 82,
      render: (v, row) => (
        <Space size={4}>
          <span className="att-code">{v}</span>
          {!row.hasMonthlyColumn ? (
            <Tooltip title="不在 J101–J118，考勤月报无对应列">
              <Tag color="orange" style={{ marginInlineEnd: 0 }}>无月报列</Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    { title: '名称', dataIndex: 'kindName', width: 90, ellipsis: true },
    { title: '代码', dataIndex: 'kindCode', width: 64, render: (v) => v || '-' },
    { title: '扣减', dataIndex: 'isDeduct', width: 64, render: (v) => (v ? <Tag color="red">扣减</Tag> : <Tag>不扣</Tag>) },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 74,
      render: (v, row) => <Switch size="small" checked={v} onChange={(checked) => void toggleEnabled(row, checked)} />,
    },
    {
      title: '引用',
      dataIndex: 'usageCount',
      width: 80,
      render: (v, row) => (
        <Tooltip title={`当前账套 ${row.currentUsage} 条 / 历史 ${row.historyUsage} 条，点击查看明细`}>
          <Button type="link" size="small" style={{ padding: 0 }} onClick={(e) => { e.stopPropagation(); void showUsage(row); }}>
            {v} 条
          </Button>
        </Tooltip>
      ),
    },
    {
      title: '操作',
      key: 'op',
      width: 68,
      render: (_, row) => {
        const locked = inMonthlyRange(row.kindNo);
        return (
          <Tooltip title={locked ? 'J101–J118 与月报列绑定，不允许删除；请改为停用' : '删除假种'}>
            <Button
              type="link"
              size="small"
              danger
              disabled={locked}
              icon={<DeleteOutlined />}
              onClick={(e) => { e.stopPropagation(); void askDelete(row); }}
            >
              删除
            </Button>
          </Tooltip>
        );
      },
    },
  ];

  const isEditingExisting = Boolean(selected) && !creating;

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="假种定义"
        description={'假种（请假类别）是请假登记与月报统计的分类维度；编号只能是 J101–J118，与 KQ_Monthly 的 36 个请假列一一对应。\n编号不可修改；J101–J118 假种不允许删除，不再使用时请改为停用。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={startCreate}>新建假种</Button>
          </Space>
        }
      />

      <div className="att-split" style={{ gridTemplateColumns: 'minmax(0, 1.35fr) minmax(340px, 0.9fr)' }}>
        <div className="att-card">
          <div className="att-toolbar" style={{ marginBottom: 12 }}>
            <div className="att-toolbar-left">
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索编号 / 名称 / 代码"
                style={{ width: 240 }}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onPressEnter={() => void load()}
              />
              <Button onClick={() => void load()}>查询</Button>
              <Space size={4}>
                <Button size="small" type={enabledFilter === undefined ? 'primary' : 'default'} onClick={() => setEnabledFilter(undefined)}>全部</Button>
                <Button size="small" type={enabledFilter === true ? 'primary' : 'default'} onClick={() => setEnabledFilter(true)}>启用</Button>
                <Button size="small" type={enabledFilter === false ? 'primary' : 'default'} onClick={() => setEnabledFilter(false)}>停用</Button>
              </Space>
            </div>
            <span className="att-hint">共 {rows.length} 个假种</span>
          </div>
          <Table<LeaveType>
            rowKey="kindNo"
            size="small"
            loading={loading}
            dataSource={rows}
            columns={columns}
            pagination={false}
            scroll={{ x: 620, y: 560 }}
            rowClassName={(row) => (row.kindNo === selectedNo ? 'ant-table-row-selected' : '')}
            onRow={(row) => ({ onClick: () => selectRow(row), style: { cursor: 'pointer' } })}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的假种" /> }}
          />
        </div>

        <div className="att-panel">
          <div className="att-panel-title">
            <span>{creating ? '新建假种' : selected ? `编辑假种 · ${selected.kindNo}` : '假种编辑'}</span>
            {isEditingExisting ? <Tag color={selected?.enabled ? 'green' : 'default'}>{selected?.enabled ? '启用中' : '已停用'}</Tag> : null}
          </div>
          {!creating && !selected ? (
            <Empty description="请选择左侧假种，或点击“新建假种”" />
          ) : (
            <>
              {creating ? (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="编号只能是 J101–J118"
                  description="该区间与考勤月报列一一对应；已占用的编号不可重复，请从列表中选择空闲编号。"
                />
              ) : null}
              {!creating && selected && !selected.hasMonthlyColumn ? (
                <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="该假种编号不在 J101–J118" description="考勤月报无对应列，请假数据不会进入月报的假种工时/天数统计。" />
              ) : null}
              {!creating && selected ? (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={`月报列：${selected.monthlyColumnText}`}
                  description={`引用情况：当前账套 ${selected.currentUsage} 条、历史账套 ${selected.historyUsage} 条。改号会使历史请假悬挂，因此编号只读。`}
                />
              ) : null}
              <Form form={form} layout="vertical" requiredMark>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Form.Item
                    name="KindNo"
                    label="假种编号"
                    rules={[
                      { required: true, message: '请输入假种编号' },
                      { pattern: /^J1(0[1-9]|1[0-8])$/, message: '编号只能是 J101–J118（如 J104）' },
                    ]}
                    extra={isEditingExisting ? '编号不可修改（避免历史请假与月报列错位）' : '只能是 J101–J118（与月报列一一对应）'}
                  >
                    <Input maxLength={4} disabled={isEditingExisting} placeholder="如 J104" onChange={(e) => form.setFieldValue('KindNo', e.target.value.toUpperCase())} />
                  </Form.Item>
                  <Form.Item name="KindCode" label="假种代码" rules={[{ max: 3, message: '最多 3 个字符' }]} extra="单字母缩写，如 S / B / H">
                    <Input maxLength={3} placeholder="可空" onChange={(e) => form.setFieldValue('KindCode', e.target.value.toUpperCase())} />
                  </Form.Item>
                </div>
                <Form.Item
                  name="KindName"
                  label="假种名称"
                  rules={[
                    { required: true, whitespace: true, message: '请输入假种名称' },
                    { validator: (_, v) => { const s = String(v || ''); const bytes = s.split('').reduce((n, ch) => n + (ch.charCodeAt(0) > 127 ? 2 : 1), 0); return bytes > 10 ? Promise.reject(new Error('最多 5 个汉字（varchar(10) 字节长度）')) : Promise.resolve(); } },
                  ]}
                  extra="CS 字段 Kind_Name 为 varchar(10)，最多 5 个汉字"
                >
                  <Input maxLength={10} placeholder="如 事假" />
                </Form.Item>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Form.Item name="IsDeduct" label="是否扣减" valuePropName="checked" extra="1 扣减（不计出勤/扣全勤）；0 不扣">
                    <Switch checkedChildren="扣减" unCheckedChildren="不扣" />
                  </Form.Item>
                  <Form.Item name="Enabled" label="BS 启用" valuePropName="checked" extra="停用后不出现在请假登记下拉，不影响历史数据">
                    <Switch checkedChildren="启用" unCheckedChildren="停用" />
                  </Form.Item>
                </div>
                <Form.Item name="SortNo" label="排序号" extra="小的在前；相同值按编号升序">
                  <InputNumber style={{ width: '100%' }} precision={0} />
                </Form.Item>
                <Form.Item name="Remark" label="备注">
                  <Input.TextArea rows={2} maxLength={50} showCount />
                </Form.Item>
              </Form>
              <Space style={{ marginTop: 4 }}>
                <Button
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={saving}
                  onClick={() => void submit()}
                >
                  {creating ? '保存新假种' : '保存修改'}
                </Button>
                <Button
                  onClick={() => {
                    setCreating(false);
                    if (selected) { setSelectedNo(selected.kindNo); fillForm(selected, false); }
                    else if (rows.length > 0) selectRow(rows[0]);
                    else form.resetFields();
                  }}
                  disabled={saving}
                >
                  取消
                </Button>
              </Space>
              <div className="att-hint" style={{ marginTop: 12 }}>
                <InfoCircleOutlined /> 停用状态仅 BS 端生效，CS 桌面端仍可看到停用假种并继续使用（设计已接受的差异）。
              </div>
            </>
          )}
        </div>
      </div>

      <Modal title={`引用检查 · ${usageData?.kindNo || ''} ${usageData?.kindName || ''}`} open={usageOpen} onCancel={() => setUsageOpen(false)} footer={<Button onClick={() => setUsageOpen(false)}>关闭</Button>} width={640}>
        {usageData ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={usageData.canDelete ? 'success' : 'warning'}
              showIcon
              message={usageData.canDelete ? '未被引用，可以删除' : '已被请假记录引用，禁止删除'}
              description={`当前账套 ${usageData.currentCount} 条，历史账套 ${usageData.historyCount} 条，合计 ${usageData.totalCount} 条。${usageData.canDelete ? '' : '建议改为停用。'}`}
            />
            <Table
              size="small"
              rowKey={(r: any) => `${r.personId}-${r.leaveDate}`}
              pagination={false}
              dataSource={usageData.recent || []}
              locale={{ emptyText: '当前账套没有请假记录' }}
              columns={[
                { title: '人员ID', dataIndex: 'personId', width: 90 },
                { title: '请假日期', dataIndex: 'leaveDate', width: 120 },
                { title: '假种', dataIndex: 'kindNo', width: 80 },
                { title: '小时', dataIndex: 'leaveHour', width: 80 },
                { title: '备注', dataIndex: 'remark', ellipsis: true },
              ]}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        title={`删除假种 · ${deleteTarget?.kindNo || ''} ${deleteTarget?.kindName || ''}`}
        open={Boolean(deleteTarget)}
        onCancel={() => !deleting && setDeleteTarget(null)}
        onOk={() => void confirmDelete()}
        okText="确认删除"
        okButtonProps={{ danger: true, disabled: deleteInput.trim() !== (deleteTarget?.kindName || '') }}
        confirmLoading={deleting}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Alert type="warning" showIcon message="删除前已通过引用检查（当前/历史均无请假记录）" description="删除后无法恢复；若只是暂时不用，建议改为停用。" />
          <div>
            请输入假种名称 <b>{deleteTarget?.kindName}</b> 以确认：
            <Input style={{ marginTop: 6 }} value={deleteInput} onChange={(e) => setDeleteInput(e.target.value)} placeholder="输入假种名称" onPressEnter={() => void confirmDelete()} />
          </div>
          <Typography.Text type="secondary">删除将写入 BS_OperLog 审计（含完整行快照）。</Typography.Text>
        </Space>
      </Modal>
    </div>
  );
}

export default function LeaveTypesPage() {
  return (
    <AttendanceGuard>
      <LeaveTypesContent />
    </AttendanceGuard>
  );
}
