import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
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
  AuditTag,
  AUDIT_OPTIONS,
  DeptSider,
  PersonSelect,
  EXC_TABLE,
  FILL_CLASS_OPTIONS,
  FilterSelect,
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

function FillPageContent() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canCreate = has('attendance:supplement:create');
  const canBatch = has('attendance:supplement:batch');
  const canUpdate = has('attendance:supplement:update');
  const canDelete = has('attendance:supplement:delete');
  const canUnlock = has('attendance:exception:unlock');

  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [fillClass, setFillClass] = useState('');
  const [source, setSource] = useState('');
  const [auditState, setAuditState] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<UnlockTarget | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [unlockToken, setUnlockToken] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<Row | null>(null);
  const [form] = Form.useForm();
  const watchPerson = Form.useWatch('PersonId', form);
  const watchDate = Form.useWatch('FillDate', form);
  const watchClass = Form.useWatch('FillClass', form);

  useEffect(() => {
    if (meta.meta && !range) setRange(defaultRange(meta.meta.account));
  }, [meta.meta, range]);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.fills.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        fillClass: fillClass === '' ? undefined : Number(fillClass),
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
    } catch (e) {
      message.error(errText(e, '加载补出勤/补加班记录失败'));
    } finally {
      setLoading(false);
    }
  }, [range, deptId, keywordApplied, fillClass, source, auditState, page, pageSize, message]);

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
    form.setFieldsValue({ PersonId: undefined, FillDate: range ? range[0] : dayjs(), FillClass: 0, FillHour: undefined, Remark: '' });
    setEditOpen(true);
  };
  const openEdit = (row: Row, token?: string) => {
    setEditing(row);
    setUnlockToken(token);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({ PersonId: Number(row.personId), FillDate: dayjs(String(row.fillDate)), FillClass: Number(row.fillClass) === 1 ? 1 : 0, FillHour: Number(row.fillHour), Remark: row.remark || '' });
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
      const payload = { PersonId: Number(v.PersonId), FillDate: dayText(v.FillDate), FillClass: Number(v.FillClass), FillHour: v.FillHour == null ? null : Number(v.FillHour), Remark: v.Remark || '' };
      const res = editing
        ? await attendanceApi.exceptions.fills.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.fills.create(payload);
      notify(res, editing ? '记录已修改' : '记录已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存补出勤/补加班失败'));
    } finally {
      setSaving(false);
    }
  };
  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.fills.remove(Number(row.idKey), { unlockToken: token });
      notify(res, '记录已删除');
      await load();
    } catch (e) {
      message.error(errText(e, '删除记录失败'));
    }
  };

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 150, ellipsis: true, render: (v: string) => v || '-' },
    { title: '日期', dataIndex: 'fillDate', width: 108 },
    {
      title: '类别', dataIndex: 'fillClassText', width: 96,
      render: (_: any, r: Row) => <Tag color={Number(r.fillClass) === 1 ? 'purple' : 'cyan'}>{r.fillClassText}</Tag>,
    },
    {
      title: '工时', dataIndex: 'fillHour', width: 108,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <b>{Number(r.fillHour || 0)}</b> 小时
          {r.outOfBsRange ? <Tooltip title="历史数据由 CS 写入 0 或负值/超过 24 小时，BS 仅只读展示；修改时按 >0 保存"><Tag color="red">CS异常值</Tag></Tooltip> : null}
        </Space>
      ),
    },
    {
      title: '当日请假/调休标记', key: 'conflict', width: 230,
      render: (_: any, r: Row) => r.conflictTags && r.conflictTags.length
        ? <Space size={2} wrap>{r.conflictTags.map((t: string) => <Tag key={t} color="orange">{t}</Tag>)}</Space>
        : <span className="exc-legend">无冲突</span>,
    },
    { title: '来源', dataIndex: 'sourceText', width: 84, render: (_: any, r: Row) => <SourceTag row={r} /> },
    ...(meta.auditEnabled ? [{ title: '审核状态', dataIndex: 'auditText', width: 130, render: (_: any, r: Row) => <AuditTag row={r} auditEnabled={meta.auditEnabled} /> }] : []),
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v: string) => v || '-' },
    {
      title: '操作', key: 'op', width: 168, fixed: 'right',
      render: (_: any, r: Row) => {
        const disabledWrite = !meta.canWrite;
        if (r.audited) {
          return (
            <Space size={4} wrap>
              {canUpdate ? <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.fill, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button> : null}
              {canDelete ? <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.fill, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button> : null}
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

  const ctxTags = (ctx?.conflictTags || []) as string[];
  const previewTags = [...ctxTags];
  if (Number(watchClass) === 1 && !previewTags.some((t) => t.includes('加班登记'))) {
    const hasOt = ((ctx?.overtimes || []) as Row[]).length > 0;
    if (hasOt) previewTags.push('同日既有加班登记又有补加班，请确认是否重复');
  }

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="补出勤补加班"
        description={'对应 CS KQ_0506 / TfrmFillAttend；同人同日同类别唯一（补出勤与补加班可同日共存）。\nCS 未校验时长（允许 0/负值），BS 强制 >0 且 ≤24；与请假/调休/加班同日冲突仅提示不阻断，均记审计。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !meta.canWrite} onClick={openCreate}>新增补出勤/补加班</Button>
            <Button icon={<PlusOutlined />} disabled={!canBatch || !meta.canWrite} onClick={() => setBatchOpen(true)}>批量补出勤补加班</Button>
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
            <FilterSelect value={fillClass} onChange={(v) => { setFillClass(v == null ? '' : String(v)); setPage(1); }} options={[{ value: '', label: '全部类别' }, ...FILL_CLASS_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))]} width={125} />
            <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
            {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
            <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setFillClass(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
          </div>
          <Alert type="info" showIcon style={{ marginBottom: 8 }} message="范围与语义：补出勤计入应出勤、补加班计入加班工时，两者可同日并存；计算时按“补卡→班次调整→请假→调休→补出勤→加班”顺序叠加，不自动冲抵。" />
          <Table<Row>
            rowKey="idKey"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1420 }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
            locale={{ emptyText: '当前账套与区间内没有补出勤/补加班记录' }}
          />
        </div>
      </div>

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={540}
        destroyOnClose
        title={editing ? `修改补出勤/补加班 #${editing.idKey}` : '新增补出勤/补加班'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={<Space style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setEditOpen(false)}>取消</Button><Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save()}>保存</Button></Space>}
      >
        <Form form={form} layout="vertical">
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <Form.Item label="日期" name="FillDate" rules={[{ required: true, message: '请选择日期' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
          </Form.Item>
          <Form.Item label="类别" name="FillClass" rules={[{ required: true }]} extra="切换类别提示：补出勤计入应出勤；补加班计入加班工时，两者可同日并存（同类别同日仅一条）">
            <Radio.Group optionType="button" buttonStyle="solid" options={FILL_CLASS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
          </Form.Item>
          <Form.Item label="工时（小时）" name="FillHour" rules={[{ required: true, message: '请填写工时' }]} extra="必须大于 0、不超过 24 小时，保留 2 位小数（CS 允许 0/负值，BS 已收紧）">
            <InputNumber min={0.01} max={24} step={0.5} precision={2} style={{ width: '100%' }} addonAfter="小时" placeholder="例如 8" />
          </Form.Item>
          <Form.Item label="备注（外勤地点 / 事由）" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="外勤地点、事由（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {ctx ? (
          <Alert
            type={previewTags.length ? 'warning' : 'info'}
            showIcon
            message={`当日班次：${ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班'}${ctx.restDay ? '（休息日）' : ''} · 当日请假 ${(ctx.leaves || []).length} 条 · 调休 ${(ctx.rests || []).length} 条 · 加班登记 ${(ctx.overtimes || []).length} 条`}
            description={
              <div className="exc-legend">
                <div>保存提示：{previewTags.length ? previewTags.join('；') : '当日暂未发现请假/调休/加班冲突；仍将在保存时按最新数据复核并记审计。'}</div>
                <div>冲突只提示不阻断保存；补出勤与补加班工时分别进入应出勤与加班统计，不做自动冲抵。</div>
              </div>
            }
          />
        ) : null}
      </Drawer>

      <ExtraBatchModal kind="fill" open={batchOpen} onClose={() => setBatchOpen(false)} meta={meta.meta || {}} deptId={deptId} range={range} onFinished={() => void load()} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
    </div>
  );
}

export default function FillPage() {
  return (
    <AttendanceGuard>
      <FillPageContent />
    </AttendanceGuard>
  );
}
