import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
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
import {
  ApplyDetailModal,
  AuditTag,
  AUDIT_OPTIONS,
  BatchJobModal,
  DeptSider,
  PersonSelect,
  EXC_TABLE,
  FilterSelect,
  PreviewLine,
  REST_CLASS_OPTIONS,
  SOURCE_OPTIONS,
  SourceTag,
  UnlockDialog,
  dayText,
  defaultRange,
  disabledByAccount,
  useExceptionMeta,
  type Row,
  type UnlockTarget,
} from './exceptionShared';

const { RangePicker } = DatePicker;

function RestPageContent() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canCreate = has('attendance:makeup:create');
  const canUpdate = has('attendance:makeup:update');
  const canDelete = has('attendance:makeup:delete');
  const canBatch = has('attendance:makeup:batch');
  const canUnlock = has('attendance:exception:unlock');

  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [adjustClass, setAdjustClass] = useState('');
  const [source, setSource] = useState('');
  const [auditState, setAuditState] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [detailApply, setDetailApply] = useState<Row | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<UnlockTarget | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [unlockToken, setUnlockToken] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<Row | null>(null);
  const [form] = Form.useForm();
  const watchPerson = Form.useWatch('PersonId', form);
  const watchDate = Form.useWatch('AdjustDate', form);
  const watchClass = Form.useWatch('AdjustClass', form);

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
      const res = await attendanceApi.exceptions.restAdjustments.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        adjustClass: adjustClass === '' ? undefined : Number(adjustClass),
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
    } catch (e) {
      message.error(errText(e, '加载调休补班记录失败'));
    } finally {
      setLoading(false);
    }
  }, [range, deptId, keywordApplied, adjustClass, source, auditState, page, pageSize, message]);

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
    form.setFieldsValue({ PersonId: undefined, AdjustDate: range ? range[0] : dayjs(), AdjustClass: 0, AdjustHour: 0, Remark: '' });
    setEditOpen(true);
  };
  const openEdit = (row: Row, token?: string) => {
    setEditing(row);
    setUnlockToken(token);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({ PersonId: Number(row.personId), AdjustDate: dayjs(String(row.adjustDate)), AdjustClass: Number(row.adjustClass) === 1 ? 1 : 0, AdjustHour: Number(row.adjustHour || 0), Remark: row.remark || '' });
    setEditOpen(true);
  };
  const save = async () => {
    const v = await form.validateFields();
    if (!v.PersonId) {
      message.warning('请选择人员');
      return;
    }
    setSaving(true);
    try {
      const payload = { PersonId: Number(v.PersonId), AdjustDate: dayText(v.AdjustDate), AdjustClass: Number(v.AdjustClass), AdjustHour: Number(v.AdjustHour ?? 0), Remark: v.Remark || '' };
      const res = editing
        ? await attendanceApi.exceptions.restAdjustments.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.restAdjustments.create(payload);
      notify(res, editing ? '调休补班已修改' : '调休补班已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存调休补班失败'));
    } finally {
      setSaving(false);
    }
  };
  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.restAdjustments.remove(Number(row.idKey), { unlockToken: token });
      notify(res, '调休补班已删除');
      await load();
    } catch (e) {
      message.error(errText(e, '删除调休补班失败'));
    }
  };

  const openBatch = () => {
    if (!meta.canWrite) {
      message.warning('当前账套为历史账套，仅允许只读查看');
      return;
    }
    setBatchPreview(null);
    batchForm.resetFields();
    batchForm.setFieldsValue({ Range: range ? [range[0], range[1]] : undefined, PersonIds: [], AdjustClass: 0, AdjustHour: 0, SkipRestDays: false, Remark: '' });
    setBatchOpen(true);
  };
  const batchPayload = () => {
    const v = batchForm.getFieldsValue();
    return {
      DateBgn: v.Range ? dayText(v.Range[0]) : '',
      DateEnd: v.Range ? dayText(v.Range[1]) : '',
      PersonIds: (v.PersonIds || []).map((x: any) => Number(x)),
      AdjustClass: Number(v.AdjustClass),
      AdjustHour: Number(v.AdjustHour ?? 0),
      SkipRestDays: Boolean(v.SkipRestDays),
      Remark: v.Remark || '',
    };
  };
  const previewRun = async () => {
    try {
      await batchForm.validateFields();
      if (!batchForm.getFieldValue('Range')) {
        message.warning('请选择起止日期');
        return;
      }
      setBatchBusy(true);
      const res = await attendanceApi.exceptions.restAdjustments.batchPreview(batchPayload());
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
      const res = await attendanceApi.exceptions.restAdjustments.batch({ ...batchPayload(), RequestHash: batchPreview.requestHash });
      message.success({ content: res.warning ? `${res.message}。${res.warning}` : res.message || '批量调休补班完成', duration: 5 });
      setBatchOpen(false);
      if (res.jobId) {
        setJobId(Number(res.jobId));
        setJobOpen(true);
      }
      await load();
    } catch (e) {
      message.error(errText(e, '批量登记执行失败'));
    } finally {
      setBatchBusy(false);
    }
  };

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 160, ellipsis: true, render: (v: string) => v || '-' },
    { title: '日期', dataIndex: 'adjustDate', width: 108 },
    {
      title: '类别', dataIndex: 'adjustClassText', width: 96,
      render: (_: any, r: Row) => <Tag color={Number(r.adjustClass) === 1 ? 'blue' : 'orange'}>{r.adjustClassText}</Tag>,
    },
    { title: '时长', dataIndex: 'hourText', width: 96 },
    { title: '来源', dataIndex: 'sourceText', width: 84, render: (_: any, r: Row) => <SourceTag row={r} onClick={r.source === 'WECHAT' && r.sourceApply ? () => setDetailApply(r.sourceApply) : undefined} /> },
    ...(meta.auditEnabled ? [{ title: '审核状态', dataIndex: 'auditText', width: 130, render: (_: any, r: Row) => <AuditTag row={r} auditEnabled={meta.auditEnabled} /> }] : []),
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '操作', key: 'op', width: 168, fixed: 'right',
      render: (_: any, r: Row) => {
        const disabledWrite = !meta.canWrite;
        if (r.audited) {
          return (
            <Space size={4} wrap>
              {canUpdate ? <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.rest, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button> : null}
              {canDelete ? <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.rest, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button> : null}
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

  const afterAdjust = Number(watchClass) === 1 ? '按当日班次计出勤（调为上班）' : '不计当日出勤（调为休息）';

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="调休补班"
        description={'对应 CS KQ_0503 / TfrmAdjustRest；0 调为休息、1 调为上班，时长 0 表示整天；同人同日唯一（KQ_AdjustRest）。\n批量登记默认不跳过休息日（与 CS 一致），已存在记录跳过并计数；预计新增超过 500 条时转后台作业分片执行。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button icon={<PlusOutlined />} disabled={!canBatch || !meta.canWrite} onClick={openBatch}>批量登记</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !meta.canWrite} onClick={openCreate}>新增调休/补班</Button>
          </Space>
        }
      />
      {meta.auditWarning ? <Alert type="warning" showIcon message={meta.auditWarning} /> : null}
      {!meta.canWrite ? <Alert type="info" showIcon message="当前为历史账套（已结转/已转入），仅允许只读查看单据，写入口已禁用。" /> : null}
      <div className="exc-layout">
        <DeptSider departments={meta.departments} persons={meta.persons} deptId={deptId} onChange={(v) => { setDeptId(v); setPage(1); }} />
        <div className="exc-main att-card">
          <div className="exc-filters">
            <RangePicker value={range} allowClear={false} disabledDate={disabledByAccount(meta.account)} onChange={(v) => { if (v && v[0] && v[1]) { setRange([v[0], v[1]]); setPage(1); } }} />
            <Input allowClear prefix={<SearchOutlined />} placeholder="人员编号 / 姓名 / 卡号" style={{ width: 180 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => { setKeywordApplied(keyword.trim()); setPage(1); }} />
            <Button onClick={() => { setKeywordApplied(keyword.trim()); setPage(1); }}>查询</Button>
            <FilterSelect value={adjustClass} onChange={(v) => { setAdjustClass(v == null ? '' : String(v)); setPage(1); }} options={[{ value: '', label: '全部类别' }, ...REST_CLASS_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))]} width={130} />
            <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
            {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
            <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setAdjustClass(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
          </div>
          <Table<Row>
            rowKey="idKey"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1220 }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
            locale={{ emptyText: '当前账套与区间内没有调休补班记录' }}
          />
        </div>
      </div>

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={540}
        destroyOnClose
        title={editing ? `修改调休补班 #${editing.idKey}` : '新增调休补班'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={<Space style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setEditOpen(false)}>取消</Button><Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save()}>保存</Button></Space>}
      >
        <Form form={form} layout="vertical">
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <Form.Item label="日期" name="AdjustDate" rules={[{ required: true, message: '请选择日期' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
          </Form.Item>
          <Form.Item label="类别" name="AdjustClass" rules={[{ required: true, message: '请选择类别' }]}>
            <Radio.Group options={REST_CLASS_OPTIONS} optionType="button" buttonStyle="solid" />
          </Form.Item>
          <Form.Item label="时长（小时）" name="AdjustHour" extra="0 表示整天；调为休息通常整天；调为上班时长 >0 才有意义（0 仍可保存，与 CS 一致）">
            <InputNumber min={0} max={24} step={0.5} precision={2} style={{ width: '100%' }} addonAfter={Number(form.getFieldValue('AdjustHour') || 0) === 0 ? '整天' : '小时'} />
          </Form.Item>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="调休/补班原因（不超过 100 字节）" />
          </Form.Item>
        </Form>
        <Alert
          type="info"
          showIcon
          message={`调整后判定：${afterAdjust}`}
          description={
            <div className="exc-legend">
              {ctx ? <>当日班次：{ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班'}{ctx.restDay ? '（休息日）' : ''}；</> : null}
              {ctx?.leaves?.length ? `当日已有请假 ${ctx.leaves.length} 条；` : ''}
              {ctx?.overtimes?.length ? '当日已有加班登记，调休与加班可叠加计算；' : ''}
              调休优先决定“是否上班”，补班按当日班次计出勤；与请假/加班可同日共存，保存仅提示不互斥。
            </div>
          }
        />
      </Drawer>

      <Modal
        open={batchOpen}
        title="批量调休补班登记"
        width={700}
        onCancel={() => setBatchOpen(false)}
        destroyOnClose
        footer={<Space><Button onClick={() => setBatchOpen(false)}>取消</Button><Button loading={batchBusy} disabled={!meta.canWrite} onClick={() => void previewRun()}>预演</Button><Button type="primary" loading={batchBusy} disabled={!batchPreview || !meta.canWrite} onClick={() => void batchRun()}>确认执行{batchPreview ? `（将写入 ${batchPreview.willInsert} 条）` : ''}</Button></Space>}
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="同人同日已存在调休/补班记录时跳过并计数（CS 批量直接插入会产生重复，BS 增加查重预检）；已审核记录同样跳过。" />
        <Form form={batchForm} layout="vertical" onValuesChange={() => setBatchPreview(null)}>
          <div className="exc-form-row" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1.2fr) 140px' }}>
            <Form.Item label="起止日期" name="Range" rules={[{ required: true, message: '请选择起止日期' }]}>
              <RangePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
            </Form.Item>
            <Form.Item label="类别" name="AdjustClass" rules={[{ required: true }]}>
              <Radio.Group options={REST_CLASS_OPTIONS} optionType="button" buttonStyle="solid" />
            </Form.Item>
            <Form.Item label="时长（小时）" name="AdjustHour">
              <InputNumber min={0} max={24} step={0.5} precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <Form.Item label="人员（可搜索多选）" name="PersonIds" rules={[{ required: true, message: '请至少选择一名人员' }]}>
            <PersonSelect multiple departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门整批勾选）" />
          </Form.Item>
          <Form.Item name="SkipRestDays" valuePropName="checked" extra="默认关闭（与 CS 一致，不跳过休息日）；勾选后按 KQ_Person.Rest_Mode/Rest_Days 跳过休息日">
            <Checkbox>跳过休息日</Checkbox>
          </Form.Item>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input maxLength={100} placeholder="批量登记备注（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {batchPreview ? (
          <>
            <PreviewLine items={[
              ['有效人员', batchPreview.validPersons],
              ['计划条数', batchPreview.totalSlots],
              ['将写入', batchPreview.willInsert],
              ['跳过已存在', batchPreview.skipExisting],
              ['跳过已审核', batchPreview.skipAudited],
              ['跳过休息日', batchPreview.skipRest],
              ['无效人员', batchPreview.invalidPersons],
            ]} />
            {batchPreview.warning ? <Alert type="warning" showIcon style={{ marginTop: 8 }} message={batchPreview.warning} /> : null}
            {batchPreview.estimatedAsync ? <Alert type="info" showIcon style={{ marginTop: 8 }} message="预计新增超过 500 条，将转后台作业分片执行，提交后可在作业进度中查看逐条结果。" /> : null}
          </>
        ) : null}
      </Modal>

      <ApplyDetailModal apply={detailApply} onClose={() => setDetailApply(null)} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
      <BatchJobModal jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => void load()} />
    </div>
  );
}

export default function RestAdjustPage() {
  return (
    <AttendanceGuard>
      <RestPageContent />
    </AttendanceGuard>
  );
}
