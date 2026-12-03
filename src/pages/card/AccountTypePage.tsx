import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Col,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Row,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { ColumnSettingButton, toColumnOptions, useColumnSetting } from '@/components/ColumnSetting';
import { usePermission } from '@/hooks/usePermission';
import {
  createAccountType,
  fetchAccountTypes,
  fetchAccountTypeUsageOptions,
  setAccountTypeStatus,
  updateAccountType,
} from '@/services/cardAccount';
import type {
  CardAccountTypeMachineOption,
  CardAccountTypeRepastOption,
  CardAccountTypeRow,
  CardAccountTypeUsageOptions,
} from '@/types/cardAccount';
import { money } from './accountShared';

interface TypeFormValues {
  TypeNo?: string;
  TypeName: string;
  Validity?: number;
  MinBalance?: number;
  Subsidy?: number;
  MaxIcFunds?: number;
  SfMaxFund?: number;
  SfMaxDayFund?: number;
  SfLimitTimes?: number;
  SfDiscount?: number;
  SmallDiscount?: number;
  Remark?: string;
}

interface RepastSetting {
  selected: boolean;
  /** 每餐限次，0 表示不限次 */
  limit: number;
}

/** Use_MOC 解析：ALL 表示全部终端机；否则为逗号分隔的机器编号（CS 写入时带结尾逗号） */
function parseUseMoc(value?: string | null): { all: boolean; nos: string[] } {
  const text = (value ?? '').trim();
  if (!text) return { all: false, nos: [] };
  if (text.toUpperCase() === 'ALL') return { all: true, nos: [] };
  return {
    all: false,
    nos: Array.from(new Set(text.split(',').map((item) => item.trim()).filter(Boolean))),
  };
}

/** Use_MOC 序列化：全部终端机写 ALL，否则写「编号,编号,」（与 CS 保持一致） */
function buildUseMoc(all: boolean, nos: string[], options: CardAccountTypeMachineOption[]): string {
  if (all) return 'ALL';
  const order = options.map((item) => item.mocNo);
  const selected = [...nos].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
  });
  return selected.length ? `${selected.join(',')},` : '';
}

/** Use_Repast 解析：格式为「餐别编号|每餐限次」，多餐别用分号分隔，0 表示不限次 */
function parseUseRepast(value?: string | null): Record<string, RepastSetting> {
  const result: Record<string, RepastSetting> = {};
  (value ?? '').split(';').forEach((segment) => {
    const [noPart, limitPart] = segment.split('|');
    const repastNo = noPart?.trim();
    if (!repastNo) return;
    const parsed = Number(limitPart);
    const limit = Number.isFinite(parsed) ? Math.min(255, Math.max(0, Math.trunc(parsed))) : 0;
    result[repastNo] = { selected: true, limit };
  });
  return result;
}

/** Use_Repast 序列化：仅输出勾选的餐别，格式与 CS 一致 */
function buildUseRepast(
  settings: Record<string, RepastSetting>,
  options: CardAccountTypeRepastOption[],
): string {
  const order = options.map((item) => item.repastNo);
  return Object.keys(settings)
    .filter((repastNo) => settings[repastNo]?.selected)
    .sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
    })
    .map((repastNo) => `${repastNo}|${Math.min(255, Math.max(0, Math.trunc(settings[repastNo].limit ?? 0)))}`)
    .join(';');
}

/** 列表展示：可用终端机，ALL 显示为「全部终端机」，其余按编号列出（超过 3 个折叠） */
function renderUseMoc(value?: string | null) {
  const moc = parseUseMoc(value);
  if (moc.all) return <Tag color="blue">全部终端机</Tag>;
  if (!moc.nos.length) return <span className="card-muted">-</span>;
  const shown = moc.nos.slice(0, 3);
  return (
    <Tooltip title={moc.nos.join('、')}>
      <span>
        {shown.map((mocNo) => (
          <Tag key={mocNo}>{mocNo}</Tag>
        ))}
        {moc.nos.length > shown.length ? <Tag>+{moc.nos.length - shown.length}</Tag> : null}
      </span>
    </Tooltip>
  );
}

/** 列表展示：可用餐别，格式「002|0;003|1」，0 次表示该餐别不限次 */
function renderUseRepast(value?: string | null) {
  const settings = parseUseRepast(value);
  const nos = Object.keys(settings);
  if (!nos.length) return <span className="card-muted">不限餐别</span>;
  const describe = (repastNo: string) => {
    const limit = settings[repastNo]?.limit ?? 0;
    return `${repastNo}：${limit <= 0 ? '不限次' : `${limit} 次`}`;
  };
  const shown = nos.slice(0, 3);
  return (
    <Tooltip title={nos.map(describe).join('；')}>
      <span>
        {shown.map((repastNo) => {
          const limit = settings[repastNo]?.limit ?? 0;
          return (
            <Tag key={repastNo} color={limit <= 0 ? 'green' : 'blue'}>
              {repastNo}
              {limit <= 0 ? '·不限' : `·${limit}次`}
            </Tag>
          );
        })}
        {nos.length > shown.length ? <Tag>+{nos.length - shown.length}</Tag> : null}
      </span>
    </Tooltip>
  );
}

/** 账户类别设置：维护 ST_CardType（帐户类别）的有效期、消费限额、补贴规则与适用范围 */
export default function AccountTypePage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();

  const [items, setItems] = useState<CardAccountTypeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [nextNo, setNextNo] = useState<string>('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CardAccountTypeRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<TypeFormValues>();

  const [usageOptions, setUsageOptions] = useState<CardAccountTypeUsageOptions | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [mocAll, setMocAll] = useState(true);
  const [mocNos, setMocNos] = useState<string[]>([]);
  const [repastSettings, setRepastSettings] = useState<Record<string, RepastSetting>>({});
  const [onlySubsidy, setOnlySubsidy] = useState(false);

  // 列表列显示/隐藏（存 localStorage，下次进入保持）
  const columnSetting = useColumnSetting('psnmgr.table.card.accountType.columns');

  const load = useCallback(() => {
    setLoading(true);
    fetchAccountTypes({ keyword: keyword.trim() || undefined, includeDisabled })
      .then((result) => {
        setItems(result.items);
        setNextNo(result.nextNo ?? '');
      })
      .catch((error) => {
        setItems([]);
        message.error(error instanceof Error ? error.message : '读取账户类别失败');
      })
      .finally(() => setLoading(false));
  }, [keyword, includeDisabled, message]);

  const loadUsageOptions = useCallback(() => {
    setUsageLoading(true);
    fetchAccountTypeUsageOptions()
      .then(setUsageOptions)
      .catch((error) => {
        setUsageOptions(null);
        message.error(error instanceof Error ? error.message : '读取可用终端机与餐别失败');
      })
      .finally(() => setUsageLoading(false));
  }, [message]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadUsageOptions();
  }, [loadUsageOptions]);

  const isIcCard = usageOptions?.isIcCard === true;

  // 终端机候选：补上历史数据中已不在 ST_MOC 的编号，避免编辑时丢失
  const machineOptions = useMemo<CardAccountTypeMachineOption[]>(() => {
    const known = usageOptions?.machines ?? [];
    const extras = mocNos
      .filter((mocNo) => !known.some((item) => item.mocNo === mocNo))
      .map((mocNo) => ({ mocNo, mocName: '（终端机表中不存在）', systemNo: '' }));
    return [...known, ...extras];
  }, [usageOptions, mocNos]);

  // 餐别候选：补上历史数据中已不在 SF_Repast 的编号
  const repastOptions = useMemo<CardAccountTypeRepastOption[]>(() => {
    const known = usageOptions?.repasts ?? [];
    const extras = Object.keys(repastSettings)
      .filter((repastNo) => !known.some((item) => item.repastNo === repastNo))
      .map((repastNo) => ({
        repastNo,
        repastName: '（餐别表中不存在）',
        bgnTime: '',
        endTime: '',
      }));
    return [...known, ...extras];
  }, [usageOptions, repastSettings]);

  const closeEditor = () => setDrawerOpen(false);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setMocAll(true);
    setMocNos([]);
    setRepastSettings({});
    setOnlySubsidy(false);
    form.setFieldsValue({
      TypeNo: nextNo,
      Validity: 365,
      MinBalance: 0,
      Subsidy: 0,
      MaxIcFunds: 0,
      SfMaxFund: 0,
      SfMaxDayFund: 0,
      SfLimitTimes: 0,
      SfDiscount: 100,
      SmallDiscount: 100,
    });
    setDrawerOpen(true);
  };

  const openEdit = (record: CardAccountTypeRow) => {
    setEditing(record);
    form.resetFields();
    const moc = parseUseMoc(record.useMoc);
    setMocAll(moc.all);
    setMocNos(moc.nos);
    setRepastSettings(parseUseRepast(record.useRepast));
    setOnlySubsidy(record.isOnlySubsidy === true);
    form.setFieldsValue({
      TypeNo: record.typeNo,
      TypeName: record.typeName ?? '',
      Validity: record.validity ?? 0,
      MinBalance: record.minBalance ?? 0,
      Subsidy: record.subsidy ?? 0,
      MaxIcFunds: record.maxIcFunds ?? 0,
      SfMaxFund: record.sfMaxFund ?? 0,
      SfMaxDayFund: record.sfMaxDayFund ?? 0,
      SfLimitTimes: record.sfLimitTimes ?? 0,
      SfDiscount: record.sfDiscount ?? 100,
      SmallDiscount: record.smallDiscount ?? 100,
      Remark: record.remark ?? '',
    });
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const payload = {
        TypeNo: values.TypeNo?.trim() || undefined,
        TypeName: values.TypeName.trim(),
        Validity: values.Validity ?? 0,
        MinBalance: values.MinBalance ?? 0,
        Subsidy: values.Subsidy ?? 0,
        MaxIcFunds: values.MaxIcFunds ?? 0,
        SfMaxFund: values.SfMaxFund ?? 0,
        SfMaxDayFund: values.SfMaxDayFund ?? 0,
        SfLimitTimes: values.SfLimitTimes ?? 0,
        SfDiscount: values.SfDiscount ?? 100,
        SmallDiscount: values.SmallDiscount ?? 100,
        IsOnlySubsidy: isIcCard ? onlySubsidy : editing?.isOnlySubsidy === true,
        UseMoc: buildUseMoc(mocAll, mocNos, machineOptions),
        UseRepast: buildUseRepast(repastSettings, repastOptions),
        Remark: values.Remark?.trim() || undefined,
        // 以下字段界面不展示，编辑时原样保留，避免保存时被清零
        SfMaxCount: editing?.sfMaxCount ?? 0,
        LhMaxFund: editing?.lhMaxFund ?? 0,
        LhMaxDayFund: editing?.lhMaxDayFund ?? 0,
        LhDiscount: editing?.lhDiscount ?? 100,
        TypeSign: editing?.typeSign ?? undefined,
      };
      if (editing) {
        await updateAccountType(editing.typeNo, payload);
        message.success('账户类别已更新');
      } else {
        await createAccountType(payload);
        message.success('账户类别已新增');
      }
      setDrawerOpen(false);
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = (record: CardAccountTypeRow) => {
    const disabling = record.isDel !== true;
    modal.confirm({
      title: disabling
        ? `确认停用账户类别「${record.typeName}」？`
        : `确认启用账户类别「${record.typeName}」？`,
      content: disabling
        ? '账户类别被人员账户占用时不允许停用；停用后不能再开户。'
        : '启用后可以继续开户。',
      okButtonProps: { danger: disabling },
      onOk: async () => {
        try {
          await setAccountTypeStatus(record.typeNo, disabling);
          message.success(disabling ? '账户类别已停用' : '账户类别已启用');
          load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '操作失败');
        }
      },
    });
  };

  const toggleAllMoc = (checked: boolean) => {
    setMocAll(checked);
    // 从“全部”切换到手工选择时，先把当前终端机全部勾上，再由用户取消部分
    if (!checked && mocNos.length === 0) {
      setMocNos(machineOptions.map((item) => item.mocNo));
    }
  };

  const toggleMachine = (mocNo: string, checked: boolean) => {
    setMocNos((prev) =>
      checked ? Array.from(new Set([...prev, mocNo])) : prev.filter((item) => item !== mocNo),
    );
  };

  const updateRepast = (repastNo: string, patch: Partial<RepastSetting>) => {
    setRepastSettings((prev) => ({
      ...prev,
      [repastNo]: { ...(prev[repastNo] ?? { selected: false, limit: 0 }), ...patch },
    }));
  };

  const allColumns: ColumnsType<CardAccountTypeRow> = [
    // 前两列固定，横向滚动时始终可见
    { title: '编号', dataIndex: 'typeNo', key: 'typeNo', width: 80, fixed: 'left' },
    { title: '名称', dataIndex: 'typeName', key: 'typeName', width: 140, fixed: 'left' },
    {
      title: '有效期(天)',
      dataIndex: 'validity',
      key: 'validity',
      width: 100,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '最低余额',
      dataIndex: 'minBalance',
      key: 'minBalance',
      width: 100,
      align: 'right',
      render: (value: number | null) => money(value),
    },
    {
      title: '默认发放补贴金额',
      dataIndex: 'subsidy',
      key: 'subsidy',
      width: 140,
      align: 'right',
      render: (value: number | null) => money(value),
    },
    {
      title: 'IC 卡最大余额',
      dataIndex: 'maxIcFunds',
      key: 'maxIcFunds',
      width: 130,
      align: 'right',
      render: (value: number | null) => money(value),
    },
    {
      title: '单次限额',
      dataIndex: 'sfMaxFund',
      key: 'sfMaxFund',
      width: 100,
      align: 'right',
      render: (value: number | null) => money(value),
    },
    {
      title: '日限额',
      dataIndex: 'sfMaxDayFund',
      key: 'sfMaxDayFund',
      width: 100,
      align: 'right',
      render: (value: number | null) => money(value),
    },
    {
      title: '每日消费次数',
      dataIndex: 'sfLimitTimes',
      key: 'sfLimitTimes',
      width: 120,
      align: 'right',
      render: (value: number | null) => (value == null ? '-' : value <= 0 ? '不限' : `${value} 次`),
    },
    {
      title: '消费折扣',
      dataIndex: 'sfDiscount',
      key: 'sfDiscount',
      width: 100,
      align: 'right',
      render: (value: number | null) => (value == null ? '-' : `${value}%`),
    },
    {
      title: '小账户折扣',
      dataIndex: 'smallDiscount',
      key: 'smallDiscount',
      width: 110,
      align: 'right',
      render: (value: number | null) => (value == null ? '-' : `${value}%`),
    },
    {
      title: '只能用补贴',
      dataIndex: 'isOnlySubsidy',
      key: 'isOnlySubsidy',
      width: 110,
      render: (value: boolean | null) =>
        value ? <Tag color="orange">是</Tag> : <span className="card-muted">否</span>,
    },
    {
      title: '可用终端机',
      dataIndex: 'useMoc',
      key: 'useMoc',
      width: 220,
      render: (value: string | null) => renderUseMoc(value),
    },
    {
      title: '可用餐别',
      dataIndex: 'useRepast',
      key: 'useRepast',
      width: 220,
      render: (value: string | null) => renderUseRepast(value),
    },
    {
      title: '在用卡数',
      dataIndex: 'cardCount',
      key: 'cardCount',
      width: 100,
      align: 'right',
      render: (value: number) =>
        value > 0 ? <Tag color="blue">{value} 张</Tag> : <span className="card-muted">0</span>,
    },
    {
      title: '状态',
      dataIndex: 'isDel',
      key: 'isDel',
      width: 90,
      render: (value: boolean | null) => (value ? <Tag>已停用</Tag> : <Tag color="green">启用</Tag>),
    },
    { title: '备注', dataIndex: 'remark', key: 'remark', render: (value: string | null) => value || '-' },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          {has('card:accountType:update') && (
            <Button type="link" size="small" onClick={() => openEdit(record)}>
              编辑
            </Button>
          )}
          {has('card:accountType:delete') && (
            <Button type="link" size="small" danger={record.isDel !== true} onClick={() => toggleStatus(record)}>
              {record.isDel === true ? '启用' : '停用'}
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const columnOptions = toColumnOptions(allColumns);

  // 操作列固定显示，其余列按「列设置」过滤
  const columns = allColumns.filter(
    (column) => column.key === 'actions' || !columnSetting.hiddenKeys.includes(String(column.key)),
  );

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar">
          <Input.Search
            allowClear
            placeholder="搜索类别编号 / 名称"
            style={{ width: 260 }}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Space size={6}>
            <span className="card-muted">显示已停用</span>
            <Switch size="small" checked={includeDisabled} onChange={setIncludeDisabled} />
          </Space>
          <Space wrap>
            <ColumnSettingButton
              options={columnOptions}
              hiddenKeys={columnSetting.hiddenKeys}
              onChange={columnSetting.setHiddenKeys}
              onShowAll={columnSetting.showAll}
              onReset={columnSetting.reset}
            />
            {has('card:accountType:create') && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新增账户类别
              </Button>
            )}
            <Button
              icon={<ReloadOutlined />}
              onClick={() => {
                load();
                loadUsageOptions();
              }}
            >
              刷新
            </Button>
          </Space>
          {nextNo ? <span className="card-muted">下一个可用编号：{nextNo}</span> : null}
        </div>

        <Table
          rowKey="typeNo"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={items}
          scroll={{ x: 'max-content' }}
          pagination={{
            pageSize: 20,
            showSizeChanger: false,
            showTotal: (count) => `共 ${count} 个账户类别`,
          }}
        />
      </section>

      <Drawer
        title={editing ? `编辑账户类别：${editing.typeName ?? ''}` : '新增账户类别'}
        width={760}
        open={drawerOpen}
        onClose={closeEditor}
        maskClosable={false}
        forceRender
        extra={
          <Space>
            <Button onClick={closeEditor}>取消</Button>
            <Button type="primary" loading={saving} onClick={handleSave}>
              保存
            </Button>
          </Space>
        }
      >
        {!usageOptions && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="未能读取终端机、餐别与卡类型数据"
            description="请点击页面上的「刷新」重试；在读取成功前，「只能用补贴」按不可编辑处理。"
          />
        )}
        <Form form={form} layout="vertical">
          <Tabs
            items={[
              {
                key: 'base',
                label: '基本信息',
                forceRender: true,
                children: (
                  <Row gutter={16}>
                    <Col span={12}>
                      <Form.Item name="TypeNo" label="类别编号" extra="1 至 3 位，留空自动生成">
                        <Input maxLength={3} disabled={Boolean(editing)} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item
                        name="TypeName"
                        label="类别名称"
                        rules={[
                          { required: true, message: '请输入类别名称' },
                          { max: 20, message: '不超过 20 个字符' },
                        ]}
                      >
                        <Input maxLength={20} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="Validity" label="有效期（天）" extra="1 至 3650">
                        <InputNumber min={0} max={3650} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="MinBalance" label="最低余额">
                        <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="Subsidy" label="默认发放补贴金额">
                        <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="MaxIcFunds" label="IC 卡最大余额">
                        <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="Remark" label="备注">
                        <Input.TextArea maxLength={50} showCount rows={2} />
                      </Form.Item>
                    </Col>
                  </Row>
                ),
              },
              {
                key: 'rule',
                label: '消费规则',
                forceRender: true,
                children: (
                  <Row gutter={16}>
                    <Col span={12}>
                      <Form.Item name="SfMaxFund" label="单次消费限额">
                        <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="SfMaxDayFund" label="日消费限额">
                        <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="SfLimitTimes" label="每日消费次数" extra="0 表示不限次">
                        <InputNumber min={0} max={9999} precision={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="SfDiscount" label="消费折扣(%)" extra="70 表示七折">
                        <InputNumber min={0} max={100} precision={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="SmallDiscount" label="小账户折扣(%)">
                        <InputNumber min={0} max={100} precision={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    {/* 只有 ST_CardInfo.Card_Type 为 IC 卡时才允许查看和编辑「只能用补贴」 */}
                    {isIcCard && (
                      <Col span={12}>
                        <Form.Item label="只能用补贴" extra="仅 IC 卡可配置">
                          <Switch
                            checked={onlySubsidy}
                            onChange={setOnlySubsidy}
                            checkedChildren="是"
                            unCheckedChildren="否"
                          />
                        </Form.Item>
                      </Col>
                    )}
                    <Col span={24}>
                      <Alert
                        type="info"
                        showIcon
                        message="押金、卡费、小账户上限请在「账户信息设置」中维护"
                        description="押金、卡费与小账户上限属于全局卡务参数（ST_CardInfo 全表单条记录），对所有账户类别生效，不随类别新增写入。本页只维护类别本身的消费规则。"
                      />
                    </Col>
                  </Row>
                ),
              },
              {
                key: 'scope',
                label: '使用范围',
                forceRender: true,
                children: (
                  <Row gutter={16}>
                    <Col span={24}>
                      <Form.Item
                        label="可用终端机（机器编号）"
                        extra="取自 ST_MOC 中 System_No 为 LH / SF 的终端机；ALL 表示全部终端机"
                      >
                        <div>
                          <Checkbox checked={mocAll} onChange={(event) => toggleAllMoc(event.target.checked)}>
                            全部终端机（ALL）
                          </Checkbox>
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '6px 18px',
                              marginTop: 8,
                              paddingLeft: 24,
                              maxHeight: 220,
                              overflowY: 'auto',
                              opacity: mocAll ? 0.55 : 1,
                            }}
                          >
                            {machineOptions.length ? (
                              machineOptions.map((machine) => (
                                <Checkbox
                                  key={machine.mocNo}
                                  checked={mocAll || mocNos.includes(machine.mocNo)}
                                  disabled={mocAll}
                                  onChange={(event) => toggleMachine(machine.mocNo, event.target.checked)}
                                >
                                  {machine.mocNo}
                                  {machine.mocName ? ` - ${machine.mocName}` : ''}
                                  {machine.systemNo ? `（${machine.systemNo}）` : ''}
                                </Checkbox>
                              ))
                            ) : (
                              <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description={usageLoading ? '正在读取终端机…' : '暂无 LH / SF 终端机'}
                              />
                            )}
                          </div>
                        </div>
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item
                        label="可用餐别"
                        extra="餐别编号取自 ST_Repast.Repast_No（无该表时取 SF_Repast.Repast_No）；保存格式 002|0;003|1，0 表示不限次，不勾选表示不限制餐别"
                      >
                        {repastOptions.length ? (
                          <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                            {repastOptions.map((repast) => {
                              const setting = repastSettings[repast.repastNo] ?? { selected: false, limit: 0 };
                              return (
                                <div
                                  key={repast.repastNo}
                                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 0' }}
                                >
                                  <Checkbox
                                    checked={setting.selected}
                                    style={{ minWidth: 280 }}
                                    onChange={(event) =>
                                      updateRepast(repast.repastNo, { selected: event.target.checked })
                                    }
                                  >
                                    {repast.repastNo} {repast.repastName}
                                    {repast.bgnTime || repast.endTime
                                      ? `（${repast.bgnTime ?? ''}-${repast.endTime ?? ''}）`
                                      : ''}
                                  </Checkbox>
                                  <InputNumber
                                    size="small"
                                    min={0}
                                    max={255}
                                    precision={0}
                                    addonAfter="次/餐"
                                    disabled={!setting.selected}
                                    value={setting.limit}
                                    onChange={(value) =>
                                      updateRepast(repast.repastNo, {
                                        limit: typeof value === 'number' ? value : 0,
                                      })
                                    }
                                    style={{ width: 160 }}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={usageLoading ? '正在读取餐别…' : '暂无餐别数据（ST_Repast / SF_Repast）'}
                          />
                        )}
                      </Form.Item>
                    </Col>
                  </Row>
                ),
              },
            ]}
          />
        </Form>
      </Drawer>
    </div>
  );
}
