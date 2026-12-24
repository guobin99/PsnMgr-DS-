import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  TreeSelect,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { LockOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UnlockOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';
import { buildCardDeptTreeSelectOptions, matchCardDeptOption } from '../card/shared';
import {
  ApplyDetailModal,
  AuditTag,
  AUDIT_OPTIONS,
  BatchJobModal,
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
  toExcCardDeptNodes,
  useExceptionMeta,
  type Row,
  type UnlockTarget,
} from './exceptionShared';

const { RangePicker } = DatePicker;

function ClassAdjustPageContent() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const meta = useExceptionMeta();
  const canUpdate = has('attendance:adjust:update');
  const canBatch = has('attendance:adjust:batch');
  const canUnlock = has('attendance:exception:unlock');
  const [tab, setTab] = useState<'list' | 'grid'>('list');

  /* ---------- 列表状态 ---------- */
  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [classNo, setClassNo] = useState('');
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

  /* ---------- 31 天网格状态 ---------- */
  const [gridStart, setGridStart] = useState<Dayjs | null>(null);
  const [gridDeptId, setGridDeptId] = useState<number | undefined>(undefined);
  const [gridKeyword, setGridKeyword] = useState('');
  const [gridKeywordApplied, setGridKeywordApplied] = useState('');
  const [gridRows, setGridRows] = useState<Row[]>([]);
  const [gridWindow, setGridWindow] = useState<Row[]>([]);
  const [gridClasses, setGridClasses] = useState<Row[]>([]);
  const [gridTotalPersons, setGridTotalPersons] = useState(0);
  const [gridTruncated, setGridTruncated] = useState(false);
  const [gridLoading, setGridLoading] = useState(false);
  const [gridEdits, setGridEdits] = useState<Record<string, string>>({});
  const [gridPreview, setGridPreview] = useState<Row | null>(null);
  const [gridBusy, setGridBusy] = useState(false);
  const [gridDeleteResult, setGridDeleteResult] = useState<Row | null>(null);
  const [editingCell, setEditingCell] = useState<{
    key: string;
    left: number;
    top: number;
    rectTop: number;
    width: number;
  } | null>(null);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  useEffect(() => {
    if (meta.meta && !range) setRange(defaultRange(meta.meta.account));
    if (meta.meta && !gridStart) setGridStart(defaultRange(meta.meta.account)[0]);
  }, [meta.meta, range, gridStart]);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const res = await attendanceApi.exceptions.classAdjustments.list({
        deptId,
        dateBgn: dayText(range[0]),
        dateEnd: dayText(range[1]),
        keyword: keywordApplied || undefined,
        classNo: classNo || undefined,
        source: source || undefined,
        auditState: auditState === '' ? undefined : Number(auditState),
        page,
        pageSize,
      });
      setRows(res.items || []);
      setTotal(Number(res.total || 0));
    } catch (e) {
      message.error(errText(e, '加载班次调整记录失败'));
    } finally {
      setLoading(false);
    }
  }, [range, deptId, keywordApplied, classNo, source, auditState, page, pageSize, message]);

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

  const classOptions = useMemo(
    () => meta.classes.map((c) => ({ value: c.classNo, label: c.label || `${c.classNo} ${c.className}` })),
    [meta.classes],
  );
  const gridDeptOptions = useMemo(
    () => buildCardDeptTreeSelectOptions(toExcCardDeptNodes(meta.departments, meta.persons)),
    [meta.departments, meta.persons],
  );

  /* ---------- 单人编辑 ---------- */
  const openCreate = () => {
    if (!meta.canWrite) {
      message.warning('当前账套为历史账套，仅允许只读查看');
      return;
    }
    setEditing(null);
    setUnlockToken(undefined);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({ PersonId: undefined, AdjustDate: range ? range[0] : dayjs(), ClassNo: undefined, Remark: '' });
    setEditOpen(true);
  };
  const openEdit = (row: Row, token?: string) => {
    setEditing(row);
    setUnlockToken(token);
    setCtx(null);
    form.resetFields();
    form.setFieldsValue({ PersonId: Number(row.personId), AdjustDate: dayjs(String(row.adjustDate)), ClassNo: row.classNo || undefined, Remark: row.remark || '' });
    setEditOpen(true);
  };
  const save = async () => {
    const v = await form.validateFields();
    if (!v.PersonId) {
      message.warning('请选择人员');
      return;
    }
    if (!v.ClassNo) {
      message.warning('请选择调整后的班次');
      return;
    }
    setSaving(true);
    try {
      const payload = { PersonId: Number(v.PersonId), AdjustDate: dayText(v.AdjustDate), ClassNo: v.ClassNo, Remark: v.Remark || '' };
      const res = editing
        ? await attendanceApi.exceptions.classAdjustments.update(Number(editing.idKey), payload, unlockToken)
        : await attendanceApi.exceptions.classAdjustments.create(payload);
      notify(res, editing ? '班次调整已修改' : '班次调整已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存班次调整失败'));
    } finally {
      setSaving(false);
    }
  };
  const performDelete = async (row: Row, token?: string) => {
    try {
      const res = await attendanceApi.exceptions.classAdjustments.remove(Number(row.idKey), { unlockToken: token });
      notify(res, '班次调整已删除');
      await load();
    } catch (e) {
      message.error(errText(e, '删除班次调整失败'));
    }
  };

  /* ---------- 网格 ---------- */
  const loadGrid = useCallback(async (start?: Dayjs | null, dept?: number, kw?: string) => {
    const s = start || gridStart;
    if (!s) return;
    setGridLoading(true);
    try {
      const res = await attendanceApi.exceptions.classAdjustments.calendar({
        startDate: dayText(s),
        deptId: dept !== undefined ? dept : gridDeptId,
        keyword: (kw !== undefined ? kw : gridKeywordApplied) || undefined,
        limit: 200,
      });
      setGridRows(res.persons || []);
      setGridWindow(res.window || []);
      setGridClasses(res.classes || []);
      setGridTotalPersons(Number(res.totalPersons || 0));
      setGridTruncated(Boolean(res.truncated));
      setGridEdits({});
      setGridPreview(null);
      setGridDeleteResult(null);
      setEditingCell(null);
    } catch (e) {
      message.error(errText(e, '加载 31 天调整网格失败'));
    } finally {
      setGridLoading(false);
    }
  }, [gridStart, gridDeptId, gridKeywordApplied, message]);

  useEffect(() => {
    if (gridStart && tab === 'grid') {
      void loadGrid(gridStart, gridDeptId, gridKeywordApplied);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, gridStart]);

  useEffect(() => {
    if (!editingCell) return undefined;
    const close = () => setEditingCell(null);
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest?.('.ant-select-dropdown')) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [editingCell]);

  const gridClassOptions = useMemo(
    () => gridClasses.map((c) => ({ value: c.classNo, label: `${c.classNo} ${c.className || ''}`.trim() })),
    [gridClasses],
  );
  const gridClassMap = useMemo(
    () => new Map<string, string>(gridClasses.map((c) => [String(c.classNo), String(c.className || '')])),
    [gridClasses],
  );

  const gridCellsPayload = () => {
    const cells: Array<{ PersonId: number; Date: string; ClassNo: string }> = [];
    gridRows.forEach((r) => {
      gridWindow.forEach((d) => {
        if (!d.inAccount) return;
        const key = `${r.personId}|${d.date}`;
        const existing = r.cells?.[d.date];
        const cur = key in gridEdits ? gridEdits[key] : (existing?.classNo || '');
        if (cur) cells.push({ PersonId: Number(r.personId), Date: String(d.date), ClassNo: String(cur) });
      });
    });
    return cells;
  };

  const previewGrid = async () => {
    if (!gridStart) return;
    if (!gridRows.length) {
      message.warning('请先加载人员网格');
      return;
    }
    setGridBusy(true);
    try {
      const res = await attendanceApi.exceptions.classAdjustments.batchPreview({ StartDate: dayText(gridStart), Cells: gridCellsPayload() });
      setGridPreview(res);
    } catch (e) {
      message.error(errText(e, '网格预演失败'));
    } finally {
      setGridBusy(false);
    }
  };

  const saveGrid = async () => {
    if (!gridStart || !gridPreview) return;
    setGridBusy(true);
    try {
      const res = await attendanceApi.exceptions.classAdjustments.batch({ StartDate: dayText(gridStart), Cells: gridCellsPayload(), RequestHash: gridPreview.requestHash });
      message.success({ content: res.message || '批量班次调整完成', duration: 5 });
      setGridPreview(null);
      if (res.jobId) {
        setJobId(Number(res.jobId));
        setJobOpen(true);
      }
      await loadGrid(gridStart, gridDeptId, gridKeywordApplied);
      await load();
    } catch (e) {
      message.error(errText(e, '批量保存班次调整失败'));
    } finally {
      setGridBusy(false);
    }
  };

  const deleteWindow = () => {
    if (!gridStart) return;
    if (!gridRows.length) {
      message.warning('请先加载人员网格');
      return;
    }
    const personIds = gridRows.map((r) => Number(r.personId));
    const rangeText = `${dayText(gridStart)} ~ ${dayText(gridStart.add(30, 'day'))}`;
    modal.confirm({
      title: '删除窗口内调整（BS 增强动作）',
      icon: null,
      width: 520,
      content: (
        <div>
          <p>将删除所选 <b>{personIds.length}</b> 名人员在窗口 <b>{rangeText}</b> 内的班次调整记录；已审核记录会跳过并列入结果。</p>
          <Alert type="warning" showIcon message="此动作与 CS 批量行为不同：CS 的 KQ_pd_UpdateAdjustClass 删除语句被注释，清空网格不会删除记录；本动作需单独确认并逐条写日志。" />
        </div>
      ),
      okText: '确认删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const res = await attendanceApi.exceptions.classAdjustments.batchDelete({ StartDate: dayText(gridStart), PersonIds: personIds, Confirm: true });
          message.success(res.message || '删除窗口调整完成');
          setGridDeleteResult(res);
          await loadGrid(gridStart, gridDeptId, gridKeywordApplied);
          await load();
        } catch (e) {
          message.error(errText(e, '删除窗口调整失败'));
          throw e;
        }
      },
    });
  };

  const listColumns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 105, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', width: 88, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', width: 150, ellipsis: true, render: (v: string) => v || '-' },
    { title: '调整日期', dataIndex: 'adjustDate', width: 108 },
    {
      title: '原班次（当日排班）', key: 'orig', width: 180,
      render: (_: any, r: Row) => r.originalClassNo ? <span>{r.originalClassNo} <span className="exc-legend">{r.originalClassName || ''}</span></span> : <span className="exc-legend">无排班</span>,
    },
    {
      title: '调整后班次', key: 'cls', width: 190,
      render: (_: any, r: Row) => <span><Tag color="blue">{r.classType || '-'}</Tag>{r.classNo} <span className="exc-legend">{r.className || ''}</span></span>,
    },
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
              {canUpdate ? <Button size="small" icon={<UnlockOutlined />} disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.adjust, id: Number(r.idKey), onDone: (tok) => openEdit(r, tok) })}>解锁修改</Button> : null}
              {canUpdate ? <Button size="small" danger disabled={disabledWrite || !canUnlock} onClick={() => setUnlockTarget({ table: EXC_TABLE.adjust, id: Number(r.idKey), onDone: async (tok) => { await performDelete(r, tok); } })}>解锁删除</Button> : null}
            </Space>
          );
        }
        return (
          <Space size={4} wrap>
            <Tooltip title={disabledWrite ? '历史账套只读' : (!canUpdate ? '无修改权限' : '')}>
              <Button size="small" disabled={disabledWrite || !canUpdate} onClick={() => openEdit(r)}>修改</Button>
            </Tooltip>
            <Button size="small" danger disabled={disabledWrite || !canUpdate} onClick={() => void performDelete(r)}>删除</Button>
          </Space>
        );
      },
    },
  ];

  const gridColumns: ColumnsType<Row> = useMemo(() => {
    const fixedCols: ColumnsType<Row> = [
      {
        title: '人员', key: 'person', width: 150, fixed: 'left',
        render: (_: any, r: Row) => (
          <div className="exc-person-cell">
            <div><b>{r.personName}</b> <span className="exc-legend">{r.personNo}</span></div>
            <small>{r.deptName || '-'}</small>
          </div>
        ),
      },
    ];
    const dayCols: ColumnsType<Row> = gridWindow.map((d) => {
      const weekend = Number(d.weekday) === 6 || Number(d.weekday) === 7;
      return {
        title: (
          <div className={`exc-day-head${weekend ? ' is-weekend' : ''}${d.inAccount ? '' : ' is-out'}`}>
            <b>{String(d.date).slice(5)}</b>
            <span>{d.weekdayText}{d.inAccount ? '' : ' · 账套外'}</span>
          </div>
        ),
        key: String(d.date),
        width: 112,
        render: (_: any, r: Row) => {
          if (!d.inAccount) return <span className="exc-legend">—</span>;
          const existing = r.cells?.[d.date];
          const key = `${r.personId}|${d.date}`;
          const val = key in gridEdits ? gridEdits[key] : (existing?.classNo || '');
          const locked = Boolean(existing?.audited);
          const clearDirty = key in gridEdits && existing?.classNo && !gridEdits[key];
          const clsName = val ? (gridClassMap.get(val) || existing?.className || '') : '';
          const title = locked
            ? '已审核，批量保存将跳过该单元格'
            : clearDirty
              ? '清空只表示本次不调整，不会删除已存在的调整记录'
              : val
                ? `${val} ${clsName}（点击修改或清空）`
                : '点击设置班次';
          return (
            <button
              type="button"
              className={`exc-grid-cell-btn${locked ? ' is-locked' : ''}${clearDirty ? ' is-cleared' : ''}${val ? '' : ' is-empty'}`}
              title={title}
              disabled={locked || !canBatch || !meta.canWrite}
              onClick={(e) => {
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setEditingCell({ key, left: rect.left, top: rect.bottom, rectTop: rect.top, width: rect.width });
              }}
            >
              {val ? <span className="exc-grid-cell-no">{val}</span> : null}
              {val ? <span className="exc-grid-cell-name">{clsName}</span> : null}
            </button>
          );
        },
      };
    });
    return [...fixedCols, ...dayCols];
  }, [gridWindow, gridEdits, gridClassMap, canBatch, meta.canWrite]);

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="班次调整"
        description={'对应 CS KQ_0502 / TfrmAdjustClass；KQ_AdjustClass 仅替换某人某天的班次，优先于长期排班与自定义日历。\n批量网格空白单元格表示“不调整”，不会删除既有调整；需撤销请使用“删除窗口调整”。'}
        extra={
          <Space wrap>
            <Radio.Group value={tab} onChange={(e) => setTab(e.target.value)} optionType="button" buttonStyle="solid" options={[{ label: '单据列表', value: 'list' }, { label: '批量调整（31 天）', value: 'grid' }]} />
            <Button icon={<ReloadOutlined />} onClick={() => (tab === 'list' ? void load() : void loadGrid(gridStart, gridDeptId, gridKeywordApplied))}>刷新</Button>
            {tab === 'list' ? <Button type="primary" icon={<PlusOutlined />} disabled={!canUpdate || !meta.canWrite} onClick={openCreate}>新增调整</Button> : null}
          </Space>
        }
      />
      {meta.auditWarning ? <Alert type="warning" showIcon message={meta.auditWarning} /> : null}
      {!meta.canWrite ? <Alert type="info" showIcon message="当前为历史账套（已结转/已转入），仅允许只读查看单据，写入口已禁用。" /> : null}

      {tab === 'list' ? (
        <div className="exc-layout">
          <DeptSider departments={meta.departments} persons={meta.persons} deptId={deptId} onChange={(v) => { setDeptId(v); setPage(1); }} />
          <div className="exc-main att-card">
            <div className="exc-filters">
              <RangePicker value={range} allowClear={false} disabledDate={disabledByAccount(meta.account)} onChange={(v) => { if (v && v[0] && v[1]) { setRange([v[0], v[1]]); setPage(1); } }} />
              <Input allowClear prefix={<SearchOutlined />} placeholder="人员编号 / 姓名 / 卡号" style={{ width: 180 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => { setKeywordApplied(keyword.trim()); setPage(1); }} />
              <Button onClick={() => { setKeywordApplied(keyword.trim()); setPage(1); }}>查询</Button>
              <FilterSelect value={classNo} onChange={(v) => { setClassNo(v || ''); setPage(1); }} options={[{ value: '', label: '全部班次' }, ...classOptions.map((c) => ({ value: String(c.value), label: c.label }))]} width={180} />
              <FilterSelect value={source} onChange={(v) => { setSource(v || ''); setPage(1); }} options={SOURCE_OPTIONS} width={135} />
              {meta.auditEnabled ? <FilterSelect value={auditState} onChange={(v) => { setAuditState(v == null ? '' : String(v)); setPage(1); }} options={AUDIT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} width={145} /> : null}
              <Button type="link" size="small" onClick={() => { setKeyword(''); setKeywordApplied(''); setClassNo(''); setSource(''); setAuditState(''); setPage(1); }}>重置条件</Button>
            </div>
            <Table<Row>
              rowKey="idKey"
              size="small"
              loading={loading}
              columns={listColumns}
              dataSource={rows}
              scroll={{ x: 1450 }}
              pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { setPage(p); setPageSize(ps); } }}
              locale={{ emptyText: '当前账套与区间内没有班次调整记录' }}
            />
          </div>
        </div>
      ) : (
        <div className="att-card">
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 10 }}
            message="清空语义：清空单元格只表示本次不调整，不会删除已存在的调整记录（对应 CS 过程 KQ_pd_UpdateAdjustClass 删除语句被注释的实际行为）。"
            description="点击任意单元格即可搜索并选择/清空班次（一次仅打开一个下拉，网格加载更快）；如需撤销窗口内已有调整，请点击“删除窗口调整”，该动作独立确认、逐条写日志，并自动跳过已审核记录。网格已审核单元格锁定并标红。"
          />
          <div className="exc-filters">
            <span>起始日期</span>
            <DatePicker value={gridStart} allowClear={false} onChange={(v) => { setGridStart(v); setGridEdits({}); setGridPreview(null); }} />
            <span className="exc-legend">{gridStart ? `${dayText(gridStart)} ~ ${dayText(gridStart.add(30, 'day'))}` : ''}</span>
            <TreeSelect
              style={{ width: 200 }}
              treeData={gridDeptOptions as never}
              treeDefaultExpandAll
              allowClear
              showSearch
              filterTreeNode={(input, node) => matchCardDeptOption(input, node)}
              placeholder="搜索部门名称/编号"
              value={gridDeptId}
              onChange={(value: number) => { setGridDeptId(value ?? undefined); setGridPreview(null); setEditingCell(null); }}
            />
            <Input allowClear prefix={<SearchOutlined />} placeholder="人员编号 / 姓名筛选" style={{ width: 180 }} value={gridKeyword} onChange={(e) => setGridKeyword(e.target.value)} onPressEnter={() => { setGridKeywordApplied(gridKeyword.trim()); }} />
            <Button onClick={() => { const kw = gridKeyword.trim(); setGridKeywordApplied(kw); setGridPreview(null); void loadGrid(gridStart, gridDeptId, kw); }}>加载网格</Button>
            <Button loading={gridBusy} disabled={!canBatch || !meta.canWrite} onClick={() => void previewGrid()}>预演</Button>
            <Button type="primary" loading={gridBusy} disabled={!gridPreview || !canBatch || !meta.canWrite} onClick={() => void saveGrid()}>保存网格</Button>
            <Button danger disabled={!canBatch || !meta.canWrite} onClick={deleteWindow}>删除窗口调整</Button>
          </div>
          {gridTruncated ? <Alert type="info" showIcon style={{ marginBottom: 8 }} message={`共 ${gridTotalPersons} 名有效人员，网格仅加载前 200 名；请用部门或姓名筛选缩小范围后再操作。`} /> : null}
          {gridPreview ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 8 }}
              message={`预演结果：将新增 ${gridPreview.added} 条、修改 ${gridPreview.updated} 条、已审核跳过 ${gridPreview.skippedAudited} 条、相同无需修改 ${gridPreview.unchanged} 条。`}
              description={`窗口内已有 ${gridPreview.windowExisting} 条调整，其中 ${gridPreview.unaffected} 条不受影响；清空单元格不会删除已有调整。${gridPreview.warning ? gridPreview.warning : ''}`}
            />
          ) : null}
          {gridDeleteResult ? (
            <Alert
              type={gridDeleteResult.skippedAudited > 0 ? 'warning' : 'success'}
              showIcon
              style={{ marginBottom: 8 }}
              message={gridDeleteResult.message || `已删除 ${gridDeleteResult.deleted} 条窗口内调整`}
              description={gridDeleteResult.skippedAudited > 0 ? `有 ${gridDeleteResult.skippedAudited} 条已审核调整被跳过，未删除。` : undefined}
              closable
              onClose={() => setGridDeleteResult(null)}
            />
          ) : null}
          <Table<Row>
            className="exc-grid"
            rowKey="personId"
            size="small"
            bordered
            loading={gridLoading}
            columns={gridColumns}
            dataSource={gridRows}
            scroll={{ x: 150 + 31 * 112, y: 520 }}
            pagination={false}
            sticky
            locale={{ emptyText: '没有符合条件的人员，请调整起始日期/部门/姓名后重新加载网格' }}
          />
        </div>
      )}

      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        width={560}
        destroyOnClose
        title={editing ? `修改班次调整 #${editing.idKey}` : '新增班次调整'}
        extra={editing?.audited ? <Tag color="gold" icon={<LockOutlined />}>已解锁授权修改</Tag> : null}
        footer={<Space style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setEditOpen(false)}>取消</Button><Button type="primary" loading={saving} disabled={!meta.canWrite} onClick={() => void save()}>保存</Button></Space>}
      >
        <Form form={form} layout="vertical">
          <Form.Item label="人员" name="PersonId" rules={[{ required: true, message: '请选择人员' }]}>
            <PersonSelect departments={meta.departments} persons={meta.persons} deptId={deptId} placeholder="点击选择人员（可按部门树筛选）" />
          </Form.Item>
          <Form.Item label="调整日期" name="AdjustDate" rules={[{ required: true, message: '请选择调整日期' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={disabledByAccount(meta.account)} />
          </Form.Item>
          <Form.Item label="目标班次（正常/组合/规律/灵活班次均可）" name="ClassNo" rules={[{ required: true, message: '请选择目标班次' }]}>
            <Select showSearch optionFilterProp="label" placeholder="请选择班次" options={classOptions} />
          </Form.Item>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input.TextArea rows={2} maxLength={100} showCount placeholder="调整原因（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {ctx ? (
          <Alert
            type="info"
            showIcon
            message={`${ctx.person?.personName || ''}（${ctx.person?.personNo || ''}）当日有效班次：${ctx.classNo ? `${ctx.classNo} ${ctx.className || ''}` : '无排班'}${ctx.restDay ? '（休息日）' : ''} · 当日真实刷卡：${(ctx.brushCards || []).join('、') || '无'}`}
            description={<span className="exc-legend">班次调整在计算时优先于长期排班与日历班次。修改已有调整时，此处显示的是含本单据后的有效班次；列表中的“原班次”列展示不含调整的排班。</span>}
          />
        ) : null}
      </Drawer>

      {editingCell
        ? createPortal(
            <div
              className="exc-grid-editor"
              style={{
                left: Math.max(4, Math.min(editingCell.left, window.innerWidth - 160)),
                top: editingCell.top + 260 > window.innerHeight
                  ? Math.max(4, editingCell.rectTop - 36)
                  : editingCell.top + 2,
                width: Math.max(130, editingCell.width),
              }}
            >
              <Select
                size="small"
                autoFocus
                defaultOpen
                showSearch
                allowClear
                optionFilterProp="label"
                placeholder="选择班次"
                options={gridClassOptions}
                value={(editingCell.key in gridEdits ? gridEdits[editingCell.key] : '') || undefined}
                popupMatchSelectWidth={false}
                getPopupContainer={(trigger) => (trigger.parentElement as HTMLElement) || document.body}
                onChange={(v) => {
                  setGridEdits((prev) => ({ ...prev, [editingCell.key]: v ? String(v) : '' }));
                  setGridPreview(null);
                  setEditingCell(null);
                }}
                onOpenChange={(open) => {
                  if (!open) setEditingCell(null);
                }}
              />
            </div>,
            document.body,
          )
        : null}
      <ApplyDetailModal apply={detailApply} onClose={() => setDetailApply(null)} />
      <UnlockDialog target={unlockTarget} onClose={() => setUnlockTarget(null)} />
      <BatchJobModal jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={() => void load()} />
    </div>
  );
}

export default function ClassAdjustPage() {
  return (
    <AttendanceGuard>
      <ClassAdjustPageContent />
    </AttendanceGuard>
  );
}
