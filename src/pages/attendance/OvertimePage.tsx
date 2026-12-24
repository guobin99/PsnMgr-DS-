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

function OvertimePageContent() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canCreate = has('attendance:overtime:create');
  const canBatch = has('attendance:overtime:batch');
  const canUpdate = has('attendance:overtime:update');
  const canDelete = has('attendance:overtime:delete');
  const canUnlock = has('attendance:exception:unlock');

  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [source, setSource] = useState('');
  const [auditState, setAuditState] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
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
  const watchDate = Form.useWatch('OverDate', form);

  useEffect(() => {
    if (meta.meta && !range) setRange(defaultRange(meta.meta.account));
  }, [meta.meta, range]);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.overtimes.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
      setSummary(res.summary || {});
    } catch (e) {
      message.error(errText(e, '加载加班记录失败'));
    } finally {
      setLoading(false);
    }
  }, [range, deptId, keywordApplied, source, auditState, page, pageSize, message]);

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
    form.setFieldsValue({ PersonId: undefined, OverDate: range ? range[0] : dayjs(), OverHour: undefined, Remark: '' });
    setEditOpen(true);
  };
  const openEdit = (row: Row, token?: string) => {
    setEditing(row);
    setUnlockToken(token);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({ PersonId: Number(row.personId), OverDate: dayjs(String(row.overDate)), OverHour: Number(row.overHour), Remark: row.remark || '' });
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
      const payload = { PersonId: Number(v.PersonId), OverDate: dayText(v.OverDate), OverHour: v.OverHour == null ? null : Number(v.OverHour), Remark: v.Remark || '' };
      const res = editing
        ? await attendanceApi.exceptions.overtimes.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.overtimes.create(payload);
      notify(res, editing ? '加班登记已修改' : '加班登记已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存加班登记失败'));
    } finally {
      setSaving(false);
    }
  };
  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.overtimes.remove(Number(row.idKey), { unlockToken: token });
      notify(res, '加班登记已删除');
      await load();
    } catch (e) {
      message.error(errText(e, '删除加班登记失败'));
    }
  };

  const columns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 160, ellipsis: true, render: (v: string) => v || '-' },
    { title: '加班日期', dataIndex: 'overDate', width: 108 },
    {
      title: '加班工时', dataIndex: 'overHour', width: 108,
      render: (_: any, r: Row) => (
        <Space size={2} wrap>
          <b>{Number(r.overHour || 0)}</b> 小时
          {r.outOfBsRange ? <Tooltip title="历史数据工时 ≤0 或 >24，仅只读展示"><Tag color="red">超范围</Tag></Tooltip> : null}
        </Space>
      ),
    },
    { title: '期间累计', dataIndex: 'personPeriodHours', width: 100, render: (v: number) => `${Number(v || 0)} 小时` },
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
              {canUpdate ? <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.overtime, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button> : null}
              {canDelete ? <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.overtime, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button> : null}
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

  const dayOvertimes = (ctx?.overtimes || []) as Row[];

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="加班登记"
        description={'对应 CS KQ_0504 / TfrmOverTime；KQ_Overtime 同人同日唯一，工时必须 >0（BS 同时限制 ≤24 小时）。\n加班不要求工作日；加班工时进入月报按 OverTimeDay 折算，修改后需重算才生效；不自动转为调休。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate || !meta.canWrite} onClick={openCreate}>新增加班</Button>
            <Button icon={<PlusOutlined />} disabled={!canBatch || !meta.canWrite} onClick={() => setBatchOpen(true)}>批量加班登记</Button>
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
            <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
            {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
            <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
          </div>
          <div className="exc-summary-bar">
            <span>当前筛选：<b>{summary.count ?? total}</b> 条</span>
            <span>合计加班：<b>{summary.totalHours ?? 0}</b> 小时</span>
            <span>涉及人员：<b>{summary.personCount ?? 0}</b> 人</span>
            <span className="exc-legend">期间累计按当前筛选日期区间逐人汇总</span>
          </div>
          <Table<Row>
            rowKey="idKey"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1220 }}
            pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
            locale={{ emptyText: '当前账套与区间内没有加班记录' }}
          />
        </div>
      </div>

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={520}
        destroyOnClose
        title={editing ? `修改加班登记 #${editing.idKey}` : '新增加班登记'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={<Space style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setEditOpen(false)}>取消</Button><Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save()}>保存</Button></Space>}
      >
        <Form form={form} layout="vertical">
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <Form.Item label="加班日期" name="OverDate" rules={[{ required: true, message: '请选择加班日期' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
          </Form.Item>
          <Form.Item label="加班工时（小时）" name="OverHour" rules={[{ required: true, message: '请填写加班工时' }]} extra="必须大于 0、不超过 24 小时，保留 2 位小数；与补加班(KQ_FillAttend)不互斥但会提示">
            <InputNumber min={0.01} max={24} step={0.5} precision={2} style={{ width: '100%' }} addonAfter="小时" placeholder="例如 2.5" />
          </Form.Item>
          <Form.Item label="备注（加班事由）" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="加班事由（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {ctx ? (
          <Alert
            type={!ctx.classNo ? 'warning' : 'info'}
            showIcon
            message={`当日班次：${ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班（不阻断登记）'} · 当日已登记加班：${dayOvertimes.length ? `${dayOvertimes.reduce((s, x) => s + Number(x.overHour || 0), 0)} 小时` : '无'}`}
            description={<span className="exc-legend">加班工时进入月报按加班折算参数换算天数；修改工时会使已计算日报/月报过期，保存后请重算。</span>}
          />
        ) : null}
      </Drawer>

      <ExtraBatchModal kind="overtime" open={batchOpen} onClose={() => setBatchOpen(false)} meta={meta.meta || {}} deptId={deptId} range={range} onFinished={() => void load()} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
    </div>
  );
}

export default function OvertimePage() {
  return (
    <AttendanceGuard>
      <OvertimePageContent />
    </AttendanceGuard>
  );
}
