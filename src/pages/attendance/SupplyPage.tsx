import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  AutoComplete,
  Badge,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  Radio,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { LockOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UnlockOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';
import { ExtraBatchModal } from './extraBatchShared';
import {
  ApplyAuditDrawer,
  ApplyDetailModal,
  AuditTag,
  AUDIT_OPTIONS,
  DeptSider,
  PersonSelect,
  EXC_TABLE,
  FilterSelect,
  SOURCE_OPTIONS,
  SUPPLY_CLASS_OPTIONS,
  SUPPLY_REASON_OPTIONS,
  SourceTag,
  UnlockDialog,
  dayText,
  defaultRange,
  disabledByAccount,
  useExceptionMeta,
  type Row,
  type UnlockTarget,
} from './exceptionShared';

const { RangePicker, TimePicker } = DatePicker;

function SupplyPageContent() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canCreate = has('attendance:makeupCard:create');
  const canBatch = has('attendance:makeupCard:batch');
  const canUpdate = has('attendance:makeupCard:update');
  const canDelete = has('attendance:makeupCard:delete');
  const canUnlock = has('attendance:exception:unlock');

  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [supplyClass, setSupplyClass] = useState('');
  const [source, setSource] = useState('');
  const [auditState, setAuditState] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [auditOpen, setAuditOpen] = useState(false);
  const [detailApply, setDetailApply] = useState<Row | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<UnlockTarget | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [unlockToken, setUnlockToken] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<Row | null>(null);
  const [form] = Form.useForm();
  const watchPerson = Form.useWatch('PersonId', form);
  const watchDate = Form.useWatch('SupplyDate', form);
  const watchTime = Form.useWatch('SupplyTime', form);
  const watchClass = Form.useWatch('SupplyClass', form);

  useEffect(() => {
    if (meta.meta && !range) setRange(defaultRange(meta.meta.account));
  }, [meta.meta, range]);

  const refreshPending = useCallback(async () => {
    try {
      const res = await attendanceApi.exceptions.supplies.pendingApplies();
      setPendingCount(Number(res.count || 0));
    } catch {
      /* 待审批计数仅提示 */
    }
  }, []);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.supplies.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        supplyClass: supplyClass === '' ? undefined : Number(supplyClass),
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
    } catch (e) {
      message.error(errText(e, '加载补卡记录失败'));
    } finally {
      setLoading(false);
    }
    void refreshPending();
  }, [range, deptId, keywordApplied, supplyClass, source, auditState, page, pageSize, message, refreshPending]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!editOpen || !watchPerson || !watchDate) {
      setCtx(null);
      return undefined;
    }
    let alive = true;
    attendanceApi.exceptions
      .context(Number(watchPerson), dayText(watchDate))
      .then((res) => {
        if (alive) setCtx(res);
      })
      .catch(() => {
        if (alive) setCtx(null);
      });
    return () => {
      alive = false;
    };
  }, [editOpen, watchPerson, watchDate]);


  const notify = (res: Row, fallback: string) => {
    message.success({ content: res.warning ? `${res.message || fallback}。${res.warning}` : res.message || fallback, duration: 5 });
  };

  const openCreate = () => {
    if (!meta.canWrite) {
      message.warning('当前账套为历史账套，仅允许只读查看');
      return;
    }
    setEditing(null);
    setUnlockToken(undefined);
    setCtx(null);
    form.resetFields();
    const baseDate = range ? range[0] : dayjs();
    form.setFieldsValue({
      PersonId: undefined,
      SupplyDate: baseDate,
      SupplyTime: dayjs('08:00', 'HH:mm'),
      SupplyClass: 0,
      SupplyReason: '',
      Remark: '',
    });
    setEditOpen(true);
  };
  const openEdit = (row: Row, token?: string) => {
    setEditing(row);
    setUnlockToken(token);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({
      PersonId: Number(row.personId),
      SupplyDate: dayjs(String(row.supplyDate)),
      SupplyTime: dayjs(String(row.supplyTime || '08:00'), 'HH:mm'),
      SupplyClass: Number(row.supplyClass ?? 0),
      SupplyReason: row.supplyReason || '',
      Remark: row.remark || '',
    });
    setEditOpen(true);
  };

  const buildPayload = (v: Row, force: boolean) => ({
    PersonId: Number(v.PersonId),
    SupplyDate: dayText(v.SupplyDate),
    SupplyTime: v.SupplyTime ? v.SupplyTime.format('HH:mm') : '',
    SupplyClass: Number(v.SupplyClass),
    SupplyReason: v.SupplyReason || '',
    Remark: v.Remark || '',
    Force: force,
  });

  const save = async (force = false) => {
    let v: Row;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    if (!v.PersonId) {
      message.warning('请选择人员');
      return;
    }
    if (!v.SupplyTime) {
      message.warning('请选择补卡时刻');
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload(v, force);
      const res = editing
        ? await attendanceApi.exceptions.supplies.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.supplies.create(payload);
      notify(res, editing ? '补卡登记已修改' : '补卡登记已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      const err = e as { code?: string; data?: Row };
      if (err.code === '40968' && err.data?.canForce) {
        const isBrush = err.data.type === 'brush';
        modal.confirm({
          title: isBrush ? '该时刻已有真实刷卡记录' : '已有待审批/已通过的微信申请',
          icon: null,
          width: 520,
          content: (
            <Space direction="vertical" size={6}>
              <div>{errText(e)}</div>
              <Alert type="warning" showIcon message={isBrush ? '强制保存不会删除真实刷卡，补卡是否生效由计算引擎按 Brush_Time 与班次规则判定，本次强制保存将记入审计。' : '强制保存后，微信申请审批通过时仍可能回写同人同日同类别的补卡；本次强制保存将记入审计。'} />
            </Space>
          ),
          okText: '确认强制保存',
          okButtonProps: { danger: true },
          onOk: async () => {
            await save(true);
          },
        });
      } else {
        message.error(errText(e, '保存补卡登记失败'));
      }
    } finally {
      setSaving(false);
    }
  };

  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.supplies.remove(Number(row.idKey), { confirm: false, unlockToken: token });
      notify(res, '补卡登记已删除');
      await load();
    } catch (e) {
      if ((e as { code?: string }).code === '40003') {
        modal.confirm({
          title: '删除微信回写单据',
          icon: null,
          content: errText(e, '该单据由微信申请回写，删除后申请仍为已通过'),
          okText: '确认删除',
          okButtonProps: { danger: true },
          onOk: async () => {
            try {
              const res = await attendanceApi.exceptions.supplies.remove(Number(row.idKey), { confirm: true, unlockToken: token });
              notify(res, '补卡登记已删除');
              await load();
            } catch (e2) {
              message.error(errText(e2, '删除补卡登记失败'));
              throw e2;
            }
          },
        });
      } else {
        message.error(errText(e, '删除补卡登记失败'));
      }
    }
  };

  const openSource = async (row: Row) => {
    if (row.source !== 'WECHAT') return;
    if (row.sourceApply) {
      setDetailApply(row.sourceApply);
      return;
    }
    try {
      const detail = await attendanceApi.exceptions.supplies.detail(Number(row.idKey));
      if (detail.sourceApply) setDetailApply(detail.sourceApply);
      else message.info('未反查到对应的微信申请（可能为历史微信回写数据）');
    } catch (e) {
      message.error(errText(e, '查询来源申请失败'));
    }
  };

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 150, ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '补卡日期', dataIndex: 'supplyDate', width: 122,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <span>{r.supplyDate}</span>
          {r.beforeAccountDate ? <Tooltip title="该补卡日期早于当前账套起始日 1 天，可能对应跨天班次凌晨补卡（结转时随前一日一起搬出）"><Tag color="orange">账套前1天</Tag></Tooltip> : null}
        </Space>
      ),
    },
    { title: '补卡时刻', dataIndex: 'supplyTime', width: 88, render: (v: string) => <b>{v || '-'}</b> },
    { title: '类别', dataIndex: 'supplyClassText', width: 86, render: (_: any, r: Row) => <Tag color={Number(r.supplyClass) === 0 ? 'blue' : Number(r.supplyClass) === 1 ? 'cyan' : 'purple'}>{r.supplyClassText}</Tag> },
    { title: '原因', dataIndex: 'supplyReason', width: 120, ellipsis: true, render: (v: string) => v || '-' },
    { title: '来源', dataIndex: 'sourceText', width: 160, render: (_: any, r: Row) => <SourceTag row={r} onClick={r.source === 'WECHAT' ? () => void openSource(r) : undefined} /> },
    ...(meta.auditEnabled ? [{ title: '审核状态', dataIndex: 'auditText', width: 130, render: (_: any, r: Row) => <AuditTag row={r} auditEnabled={meta.auditEnabled} /> }] : []),
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '操作', key: 'op', width: 168, fixed: 'right',
      render: (_: any, r: Row) => {
        const disabledWrite = !meta.canWrite;
        if (r.audited) {
          return (
            <Space size={4} wrap>
              {canUpdate ? <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.supply, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button> : null}
              {canDelete ? <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.supply, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button> : null}
            </Space>
          );
        }
        return (
          <Space size={4} wrap>
            <Tooltip title={disabledWrite ? '历史账套只读' : (!canUpdate ? '无修改权限' : '')}>
              <Button size="small" disabled={disabledWrite || !canUpdate} onClick={() => openEdit(r)}>修改</Button>
            </Tooltip>
            <Button size="small" danger disabled={disabledWrite || !canDelete} onClick={() => void performDelete(r)}>删除</Button>
          </Space>
        );
      },
    },
  ];

  const ctxBrush = (ctx?.brushCards || []) as string[];
  const currentTime = watchTime ? watchTime.format('HH:mm') : '';
  const brushSame = Boolean(currentTime && ctxBrush.includes(currentTime));
  const classLabel = SUPPLY_CLASS_OPTIONS.find((o) => Number(o.value) === Number(watchClass))?.label || '进/出';

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="增补刷卡"
        description={'对应 CS KQ_0505 / TfrmSupplyTime（微信端补签与申诉共用本表）；同人同日同时刻唯一，Supply_Time 固定 5 位 HH:mm。\n补卡日期最多可早于账套起始日 1 天（跨天班次）；与真实刷卡/微信待审批申请冲突时提示，可确认强制保存并记审计。'}
        extra={
          <Space wrap>
            <Badge count={pendingCount} size="small">
              <Button onClick={() => setAuditOpen(true)}>补签/申诉待审批</Button>
            </Badge>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !meta.canWrite} onClick={openCreate}>新增补卡</Button>
            <Button icon={<PlusOutlined />} disabled={!canBatch || !meta.canWrite} onClick={() => setBatchOpen(true)}>批量增补刷卡</Button>
          </Space>
        }
      />
      {meta.auditWarning ? <Alert type="warning" showIcon message={meta.auditWarning} /> : null}
      {!meta.canWrite ? <Alert type="info" showIcon message="当前为历史账套（已结转/已转入），仅允许只读查看单据，写入口已禁用。" /> : null}
      {pendingCount > 0 ? (
        <Alert
          type="warning"
          showIcon
          message={`有 ${pendingCount} 条补签/申诉申请待审批`}
          description="微信补签与申诉审批通过后会回写 KQ_SupplyTime（User_No=WECHAT）。人工补卡前请先核对待审批申请，避免重复登记。"
          action={<Button size="small" type="primary" onClick={() => setAuditOpen(true)}>查看并审批</Button>}
        />
      ) : null}
      <div className="exc-layout">
        <DeptSider departments={meta.departments} persons={meta.persons} deptId={deptId} onChange={(v) => { setDeptId(v); setPage(1); }} />
        <div className="exc-main att-card">
          <div className="exc-filters">
            <RangePicker value={range} allowClear={false} disabledDate={disabledByAccount(meta.account, true)} onChange={(v) => { if (v && v[0] && v[1]) { setRange([v[0], v[1]]); setPage(1); } }} />
            <Input allowClear prefix={<SearchOutlined />} placeholder="人员编号 / 姓名 / 卡号" style={{ width: 180 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => { setKeywordApplied(keyword.trim()); setPage(1); }} />
            <Button onClick={() => { setKeywordApplied(keyword.trim()); setPage(1); }}>查询</Button>
            <FilterSelect value={supplyClass} onChange={(v) => { setSupplyClass(v == null ? '' : String(v)); setPage(1); }} options={[{ value: '', label: '全部类别' }, ...SUPPLY_CLASS_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))]} width={125} />
            <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
            {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
            <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setSupplyClass(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
          </div>
          <Table<Row>
            rowKey="idKey"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1380 }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
            locale={{ emptyText: '当前区间没有补卡记录' }}
          />
        </div>
      </div>

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={600}
        destroyOnClose
        title={editing ? `修改补卡登记 #${editing.idKey}` : '新增补卡登记'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={<Space style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setEditOpen(false)}>取消</Button><Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save(false)}>保存</Button></Space>}
      >
        <Form form={form} layout="vertical">
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <div className="exc-form-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 170px' }}>
            <Form.Item label="补卡日期（最多可早于账套起始日 1 天）" name="SupplyDate" rules={[{ required: true, message: '请选择补卡日期' }]}>
              <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account, true)} />
            </Form.Item>
            <Form.Item label="补卡时刻（HH:mm）" name="SupplyTime" rules={[{ required: true, message: '请选择补卡时刻' }]}>
              <TimePicker style={{ width: '100%' }} format="HH:mm" minuteStep={1} allowClear={false} />
            </Form.Item>
          </div>
          <Form.Item label="类别（决定补哪一头）" name="SupplyClass" rules={[{ required: true }]}>
            <Radio.Group optionType="button" buttonStyle="solid" options={SUPPLY_CLASS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
          </Form.Item>
          <Form.Item label="补卡原因" name="SupplyReason" rules={[{ max: 40, message: '原因不能超过 40 个字符' }]} extra="常用原因可直接选择或自由输入；申诉来源回写时必须填写">
            <AutoComplete options={SUPPLY_REASON_OPTIONS.map((v) => ({ value: v }))} placeholder="例如：忘带卡 / 设备故障 / 公务外出" filterOption={(input, option) => String(option?.value || '').includes(input)} />
          </Form.Item>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="补充说明（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {ctx ? (
          <Alert
            type={brushSame ? 'warning' : 'info'}
            showIcon
            message={`当日真实刷卡：${ctxBrush.length ? ctxBrush.join('、') : '无'} · 当日班次：${ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班'}${ctx.restDay ? '（休息日）' : ''}`}
            description={
              <div className="exc-legend">
                <div>本次补卡将记为“{classLabel}”{currentTime ? ` ${currentTime}` : ''}；{brushSame ? '该时刻已有真实刷卡记录，保存时将提示冲突，可确认强制保存。' : '未命中同日同时刻真实刷卡（容差按 KQ_SysParam.Brush_Time）。'}</div>
                <div>当日已有微信申请：{(ctx.applies || []).length ? (ctx.applies || []).map((x: Row) => `${x.applyNo} ${x.applyTypeText} ${x.statusText}`).join('；') : '无'}</div>
              </div>
            }
          />
        ) : null}
      </Drawer>

      <ApplyAuditDrawer open={auditOpen} initialType="resign,appeal" onClose={() => setAuditOpen(false)} onChanged={() => void load()} />
      <ApplyDetailModal apply={detailApply} onClose={() => setDetailApply(null)} />
      <ExtraBatchModal kind="supply" open={batchOpen} onClose={() => setBatchOpen(false)} meta={meta.meta || {}} deptId={deptId} range={range} onFinished={() => void load()} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
    </div>
  );
}

export default function SupplyPage() {
  return (
    <AttendanceGuard>
      <SupplyPageContent />
    </AttendanceGuard>
  );
}
