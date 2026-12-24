import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Badge,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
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
import {
  ApplyAuditDrawer,
  ApplyDetailModal,
  AuditTag,
  AUDIT_OPTIONS,
  BatchJobModal,
  DeptSider,
  EXC_TABLE,
  FilterSelect,
  PersonSelect,
  PreviewLine,
  SECT_OPTIONS,
  SOURCE_OPTIONS,
  SourceTag,
  UnlockDialog,
  dateTimeText,
  dayText,
  defaultRange,
  disabledByAccount,
  useExceptionMeta,
  type Row,
  type UnlockTarget,
} from './exceptionShared';

const { RangePicker } = DatePicker;

function LeavePageContent() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canCreate = has('attendance:leave:create');
  const canUpdate = has('attendance:leave:update');
  const canDelete = has('attendance:leave:delete');
  const canBatch = has('attendance:leave:batch');
  const canUnlock = has('attendance:exception:unlock');

  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [kindNo, setKindNo] = useState('');
  const [source, setSource] = useState('');
  const [auditState, setAuditState] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [loading, setLoading] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [auditOpen, setAuditOpen] = useState(false);
  const [detailApply, setDetailApply] = useState<Row | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<UnlockTarget | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [unlockToken, setUnlockToken] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<Row | null>(null);
  const [form] = Form.useForm();
  const watchPerson = Form.useWatch('PersonId', form);
  const watchDate = Form.useWatch('LeaveDate', form);
  const watchBgn = Form.useWatch('LeaveTimeBgn', form);
  const watchEnd = Form.useWatch('LeaveTimeEnd', form);
  const watchHour = Form.useWatch('LeaveHour', form);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchForm] = Form.useForm();
  const [batchPreview, setBatchPreview] = useState<Row | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  useEffect(() => {
    if (meta.meta && !range) setRange(defaultRange(meta.meta.account));
  }, [meta.meta, range]);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.leaves.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        kindNo: kindNo || undefined,
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
      setSummary(res.summary || {});
    } catch (e) {
      message.error(errText(e, '加载请假记录失败'));
    } finally {
      setLoading(false);
    }
    try {
      const pend = await attendanceApi.exceptions.applies.list({ status: 0, type: 'leave', pageSize: 1, page: 1 });
      setPendingCount(Number(pend.total || 0));
    } catch {
      /* 待审批数量仅提示，不影响列表 */
    }
  }, [range, deptId, keywordApplied, kindNo, source, auditState, page, pageSize, message]);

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

  const crossDay = Boolean(watchBgn && watchEnd && watchBgn.format('YYYY-MM-DD') !== watchEnd.format('YYYY-MM-DD'));
  useEffect(() => {
    if (editOpen && crossDay) {
      form.setFieldValue('IsOutLeave', true);
    }
  }, [editOpen, crossDay, form]);

  const notify = (res: Row, fallback: string) => {
    const text = res.warning ? `${res.message || fallback}。${res.warning}` : res.message || fallback;
    message.success({ content: text, duration: 5 });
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
    form.setFieldsValue({
      PersonId: undefined,
      LeaveDate: range ? range[0] : dayjs(),
      KindNo: undefined,
      LeaveHour: 0,
      LeaveSect: 0,
      IsOutLeave: false,
      LeaveTimeBgn: null,
      LeaveTimeEnd: null,
      SplitByDay: false,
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
      LeaveDate: dayjs(String(row.leaveDate)),
      KindNo: row.kindNo || undefined,
      LeaveHour: Number(row.leaveHour || 0),
      LeaveSect: Number(row.leaveSect || 0),
      IsOutLeave: Boolean(row.isOutLeave),
      LeaveTimeBgn: row.leaveTimeBgn ? dayjs(String(row.leaveTimeBgn)) : null,
      LeaveTimeEnd: row.leaveTimeEnd ? dayjs(String(row.leaveTimeEnd)) : null,
      SplitByDay: false,
      Remark: row.remark || '',
    });
    setEditOpen(true);
  };

  const buildPayload = (v: Row) => ({
    PersonId: Number(v.PersonId),
    KindNo: v.KindNo,
    LeaveDate: dayText(v.LeaveDate),
    LeaveHour: Number(v.LeaveHour ?? 0),
    LeaveSect: Number(v.LeaveSect ?? 0),
    IsOutLeave: Boolean(v.IsOutLeave),
    LeaveTimeBgn: dateTimeText(v.LeaveTimeBgn),
    LeaveTimeEnd: dateTimeText(v.LeaveTimeEnd),
    Remark: v.Remark || '',
    SplitByDay: Boolean(v.SplitByDay),
  });

  const save = async () => {
    const v = await form.validateFields();
    if (!v.PersonId) {
      message.warning('请选择人员');
      return;
    }
    if (!v.KindNo) {
      message.warning('请选择假种');
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload(v);
      const res = editing
        ? await attendanceApi.exceptions.leaves.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.leaves.create(payload);
      notify(res, editing ? '请假登记已修改' : '请假登记已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存请假登记失败'));
    } finally {
      setSaving(false);
    }
  };

  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.leaves.remove(Number(row.idKey), { confirm: false, unlockToken: token });
      notify(res, '请假登记已删除');
      await load();
      return true;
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
              const res = await attendanceApi.exceptions.leaves.remove(Number(row.idKey), { confirm: true, unlockToken: token });
              notify(res, '请假登记已删除');
              await load();
            } catch (e2) {
              message.error(errText(e2, '删除请假登记失败'));
              throw e2;
            }
          },
        });
      } else {
        message.error(errText(e, '删除请假登记失败'));
      }
      return false;
    }
  };

  const openBatch = () => {
    if (!meta.canWrite) {
      message.warning('当前账套为历史账套，仅允许只读查看');
      return;
    }
    setBatchPreview(null);
    batchForm.resetFields();
    batchForm.setFieldsValue({
      Range: range ? [range[0], range[1]] : undefined,
      PersonIds: [],
      KindNo: undefined,
      LeaveHour: 0,
      LeaveSect: 0,
      IsOutLeave: false,
      LeaveTimeBgn: null,
      LeaveTimeEnd: null,
      Remark: '',
    });
    setBatchOpen(true);
  };

  const batchPayload = () => {
    const v = batchForm.getFieldsValue();
    return {
      DateBgn: v.Range ? dayText(v.Range[0]) : '',
      DateEnd: v.Range ? dayText(v.Range[1]) : '',
      PersonIds: (v.PersonIds || []).map((x: any) => Number(x)),
      KindNo: v.KindNo,
      LeaveHour: Number(v.LeaveHour ?? 0),
      LeaveSect: Number(v.LeaveSect ?? 0),
      IsOutLeave: Boolean(v.IsOutLeave),
      LeaveTimeBgn: dateTimeText(v.LeaveTimeBgn),
      LeaveTimeEnd: dateTimeText(v.LeaveTimeEnd),
      Remark: v.Remark || '',
    };
  };

  const batchPreviewRun = async () => {
    try {
      await batchForm.validateFields();
      if (!batchForm.getFieldValue('Range')) {
        message.warning('请选择批量请假的起止日期');
        return;
      }
      if (!(batchForm.getFieldValue('PersonIds') || []).length) {
        message.warning('请至少选择一名人员');
        return;
      }
      setBatchBusy(true);
      const res = await attendanceApi.exceptions.leaves.batchPreview(batchPayload());
      setBatchPreview(res);
    } catch (e) {
      if ((e as { errorFields?: unknown }).errorFields) return;
      message.error(errText(e, '批量预演失败'));
    } finally {
      setBatchBusy(false);
    }
  };

  const batchRun = async () => {
    if (!batchPreview) return;
    setBatchBusy(true);
    try {
      const res = await attendanceApi.exceptions.leaves.batch({ ...batchPayload(), RequestHash: batchPreview.requestHash });
      message.success({ content: res.warning ? `${res.message}。${res.warning}` : res.message || '批量请假完成', duration: 5 });
      setBatchOpen(false);
      if (res.jobId) {
        setJobId(Number(res.jobId));
        setJobOpen(true);
      }
      await load();
    } catch (e) {
      message.error(errText(e, '批量请假执行失败'));
    } finally {
      setBatchBusy(false);
    }
  };

  const kindOptions = meta.leaveTypes.map((k) => ({ value: k.kindNo, label: `${k.kindNo} ${k.kindName}${k.enabled ? '' : '（已停用）'}`, disabled: !k.enabled }));

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 160, ellipsis: true, render: (v: string) => v || '-' },
    { title: '请假日期', dataIndex: 'leaveDate', width: 108 },
    {
      title: '假种', dataIndex: 'kindName', width: 105,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <span>{r.kindName || r.kindNo || '-'}</span>
          {r.kindEnabled === false ? <Tag color="red">已停用</Tag> : null}
        </Space>
      ),
    },
    {
      title: '时长', dataIndex: 'hourText', width: 94,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <span>{r.hourText || '-'}</span>
          {r.outOfBsRange ? <Tooltip title="历史数据超出 BS 校验范围（0–24 小时），仅只读展示"><Tag color="red">超范围</Tag></Tooltip> : null}
        </Space>
      ),
    },
    { title: '段次', dataIndex: 'sectText', width: 84 },
    { title: '段内外出', dataIndex: 'isOutLeave', width: 84, render: (v: boolean, r: Row) => <Space size={2} wrap><Tag color={v ? 'orange' : 'default'}>{v ? '是' : '否'}</Tag>{r.crossDay ? <Tag color="purple">跨天</Tag> : null}</Space> },
    {
      title: '时段', key: 'time', width: 190,
      render: (_: any, r: Row) => r.leaveTimeBgn || r.leaveTimeEnd ? (
        <span className="exc-legend">{r.leaveTimeBgn || '—'} ~ {r.leaveTimeEnd || '—'}</span>
      ) : '-',
    },
    {
      title: '来源', dataIndex: 'sourceText', width: 160,
      render: (_: any, r: Row) => <SourceTag row={r} onClick={r.source === 'WECHAT' && r.sourceApply ? () => setDetailApply(r.sourceApply) : undefined} />,
    },
    ...(meta.auditEnabled ? [{ title: '审核状态', dataIndex: 'auditText', width: 130, render: (_: any, r: Row) => <AuditTag row={r} auditEnabled={meta.auditEnabled} /> }] : []),
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '操作', key: 'op', width: 176, fixed: 'right',
      render: (_: any, r: Row) => {
        const disabledWrite = !meta.canWrite;
        if (r.audited) {
          return (
            <Space size={4} wrap>
              {canUpdate ? (
                <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.leave, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button>
              ) : null}
              {canDelete ? (
                <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.leave, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button>
              ) : null}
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

  const ctxLeaves = (ctx?.leaves || []) as Row[];
  const ctxApplies = (ctx?.applies || []) as Row[];

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="请假登记"
        description={'对应 CS KQ_0501 / TfrmLeave；KQ_Leave 同人同日同假种唯一，0 小时表示整天。\n跨天请假按 Leave_Date 归属起始日账套；保存后需重算每日考勤才生效。'}
        extra={
          <Space wrap>
            <Badge count={pendingCount} size="small">
              <Button onClick={() => setAuditOpen(true)}>微信待审批申请</Button>
            </Badge>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button icon={<PlusOutlined />} disabled={!canBatch || !meta.canWrite} onClick={openBatch}>批量请假</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !meta.canWrite} onClick={openCreate}>新增请假</Button>
          </Space>
        }
      />
      {meta.auditWarning ? <Alert type="warning" showIcon message={meta.auditWarning} /> : null}
      {!meta.canWrite ? <Alert type="info" showIcon message="当前为历史账套（已结转/已转入），仅允许只读查看单据，写入口已禁用。" /> : null}
      <div className="exc-layout">
        <DeptSider departments={meta.departments} persons={meta.persons} deptId={deptId} onChange={(v) => { setDeptId(v); setPage(1); }} />
        <div className="exc-main att-card">
          <div className="exc-filters">
            <RangePicker
              value={range}
              allowClear={false}
              disabledDate={disabledByAccount(meta.account)}
              onChange={(v) => { if (v && v[0] && v[1]) { setRange([v[0], v[1]]); setPage(1); } }}
            />
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="人员编号 / 姓名 / 卡号"
              style={{ width: 190 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onPressEnter={() => { setKeywordApplied(keyword.trim()); setPage(1); }}
            />
            <Button onClick={() => { setKeywordApplied(keyword.trim()); setPage(1); }}>查询</Button>
            <FilterSelect value={kindNo} onChange={(v) => { setKindNo(v || ''); setPage(1); }} options={[{ value: '', label: '全部假种' }, ...kindOptions.map((k) => ({ value: String(k.value), label: k.label }))]} width={170} />
            <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
            {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
            <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setKindNo(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
          </div>
          <div className="exc-summary-bar">
            <span>当前筛选：<b>{summary.count ?? total}</b> 条</span>
            <span>合计请假时长：<b>{summary.totalHours ?? 0}</b> 小时（0 表示整天）</span>
            <span>数据来源：人工登记与微信审批回写双通道，微信来源可点击标签反查申请号</span>
          </div>
          <Table<Row>
            rowKey="idKey"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1620 }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
            locale={{ emptyText: '当前账套与区间内没有请假记录' }}
          />
        </div>
      </div>

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={640}
        destroyOnClose
        title={editing ? `修改请假登记 #${editing.idKey}` : '新增请假登记'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setEditOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save()}>保存</Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" requiredMark>
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <div className="exc-form-row">
            <Form.Item label="请假日期（归属日）" name="LeaveDate" rules={[{ required: true, message: '请选择请假日期' }]}>
              <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
            </Form.Item>
            <Form.Item label="假种" name="KindNo" rules={[{ required: true, message: '请选择假种' }]}>
              <Select showSearch optionFilterProp="label" placeholder="请选择启用中的假种" options={kindOptions} />
            </Form.Item>
          </div>
          <div className="exc-form-row is-3">
            <Form.Item label="请假时长（小时）" name="LeaveHour">
              <InputNumber min={0} max={24} step={0.5} precision={2} style={{ width: '100%' }} addonAfter={Number(watchHour || 0) === 0 ? '整天' : '小时'} />
            </Form.Item>
            <Form.Item label="段次" name="LeaveSect">
              <Select options={SECT_OPTIONS} />
            </Form.Item>
            <Form.Item label="段内外出/跨天" name="IsOutLeave" valuePropName="checked">
              <Switch checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
          </div>
          <div className="exc-form-hint">时长说明：0 表示整天；&gt;0 时单日不超过 24 小时。</div>
          <div className="exc-form-row">
            <Form.Item label="时段开始（可选）" name="LeaveTimeBgn">
              <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="时段结束（可选，允许跨天）" name="LeaveTimeEnd">
              <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" style={{ width: '100%' }} />
            </Form.Item>
          </div>
          {crossDay ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="跨天请假：已自动置“段内外出/跨天”=是，一条记录归属请假起始日账套；次日部分仍归属起始日账套。"
              description="如需拆成逐日记录（与微信回写一致），可勾选下方“按天拆分”，系统将按天切分时段与时长。"
            />
          ) : null}
          {(!editing || editing.audited) ? (
            <Form.Item name="SplitByDay" valuePropName="checked">
              <Checkbox disabled={Boolean(editing)}>按天拆分（仅新增跨天请假时生效）</Checkbox>
            </Form.Item>
          ) : null}
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="请假事由等（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {ctx ? (
          <Alert
            type={ctxLeaves.length > 0 || ctxApplies.length > 0 ? 'warning' : 'info'}
            showIcon
            message={`当日班次：${ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班'}${ctx.sectionCount ? `（${ctx.sectionCount} 段）` : ''}${ctx.restDay ? ' · 休息日' : ''} · 当日真实刷卡：${(ctx.brushCards || []).join('、') || '无'}`}
            description={
              <div className="exc-legend">
                <div>当日已有请假：{ctxLeaves.length ? ctxLeaves.map((x) => `${x.kindName || x.kindNo}(${x.leaveHour === 0 ? '整天' : `${x.leaveHour}h`})`).join('、') : '无'}</div>
                <div>当日已有微信申请：{ctxApplies.length ? ctxApplies.map((x) => `${x.applyNo} ${x.applyTypeText} ${x.statusText}`).join('；') : '无'}</div>
              </div>
            }
            style={{ marginTop: 4 }}
          />
        ) : null}
      </Drawer>

      <Modal
        open={batchOpen}
        title="批量请假登记"
        width={720}
        onCancel={() => setBatchOpen(false)}
        destroyOnClose
        footer={
          <Space>
            <Button onClick={() => setBatchOpen(false)}>取消</Button>
            <Button loading={batchBusy} disabled={!meta.canWrite} onClick={() => void batchPreviewRun()}>预演</Button>
            <Button type="primary" loading={batchBusy} disabled={!batchPreview || !meta.canWrite} onClick={() => void batchRun()}>确认执行{batchPreview ? `（将写入 ${batchPreview.willInsert} 条）` : ''}</Button>
          </Space>
        }
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="批量请假复用 CS 过程 KQ_pd_BatchUpdateLeave：跳过休息日与同人同日同假种已有记录；人数 ≤ 200 且跨度 ≤ 31 天同步执行，否则转后台作业分片执行。" />
        <Form form={batchForm} layout="vertical" onValuesChange={() => setBatchPreview(null)}>
          <div className="exc-form-row">
            <Form.Item label="起止日期" name="Range" rules={[{ required: true, message: '请选择起止日期' }]}>
              <RangePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
            </Form.Item>
            <Form.Item label="假种" name="KindNo" rules={[{ required: true, message: '请选择假种' }]}>
              <Select showSearch optionFilterProp="label" options={kindOptions} placeholder="请选择假种" />
            </Form.Item>
          </div>
          <Form.Item label="人员（部门树 + 多选）" name="PersonIds" rules={[{ required: true, message: '请至少选择一名人员' }]}>
            <PersonSelect multiple departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门整批勾选）" />
          </Form.Item>
          <div className="exc-form-row is-3">
            <Form.Item label="请假时长（小时）" name="LeaveHour">
              <InputNumber min={0} max={24} step={0.5} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="段次" name="LeaveSect">
              <Select options={SECT_OPTIONS} />
            </Form.Item>
            <Form.Item label="段内外出" name="IsOutLeave" valuePropName="checked">
              <Switch checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
          </div>
          <div className="exc-form-hint">时长说明：0=整天；&gt;0 时单日不超过 24 小时。</div>
          <div className="exc-form-row">
            <Form.Item label="时段开始（可选，统一写入每日）" name="LeaveTimeBgn">
              <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="时段结束（可选）" name="LeaveTimeEnd">
              <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input maxLength={100} placeholder="批量请假备注（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {batchPreview ? (
          <>
            <PreviewLine items={[
              ['有效人员', batchPreview.validPersons],
              ['计划条数', batchPreview.totalSlots],
              ['将写入', batchPreview.willInsert],
              ['跳过休息日', batchPreview.skipRest],
              ['跳过已存在', batchPreview.skipExisting],
              ['停用/不存在人员', batchPreview.invalidPersons],
            ]} />
            {batchPreview.warning ? <Alert type="warning" showIcon style={{ marginTop: 8 }} message={batchPreview.warning} /> : null}
            {batchPreview.estimatedAsync ? <Alert type="info" showIcon style={{ marginTop: 8 }} message="按当前规模将转后台作业分片执行，提交后可在作业进度中查看逐条结果。" /> : null}
          </>
        ) : null}
      </Modal>

      <ApplyAuditDrawer open={auditOpen} initialType="leave" onClose={() => setAuditOpen(false)} onChanged={() => void load()} />
      <ApplyDetailModal apply={detailApply} onClose={() => setDetailApply(null)} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
      <BatchJobModal jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => void load()} />
    </div>
  );
}

export default function LeavePage() {
  return (
    <AttendanceGuard>
      <LeavePageContent />
    </AttendanceGuard>
  );
}
