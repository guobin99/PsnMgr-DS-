import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  EditOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import type { CardDeptNode } from '@/types/card';
import { CardDeptTreePanel } from '../card/shared';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';

type Row = Record<string, any>;

const WEEK_OPTIONS = [
  { label: '周一', value: 1 },
  { label: '周二', value: 2 },
  { label: '周三', value: 3 },
  { label: '周四', value: 4 },
  { label: '周五', value: 5 },
  { label: '周六', value: 6 },
  { label: '周日', value: 7 },
];

function PersonsContent() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canUpdate = has('attendance:person:update');
  const canBatch = has('attendance:person:batch');
  const canSync = has('attendance:person:sync');

  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<Row>({});
  const [modeOptions, setModeOptions] = useState<Row>({ worktime: [], overtime: [], rest: [] });
  const [departments, setDepartments] = useState<Row[]>([]);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [pendingSync, setPendingSync] = useState(false);
  const [scopeRestricted, setScopeRestricted] = useState(false);

  const [keyword, setKeyword] = useState('');
  const [keywordApplied, setKeywordApplied] = useState('');
  const [deptKeyword, setDeptKeyword] = useState('');
  const [deptId, setDeptId] = useState<number | undefined>(undefined);
  const [classFilter, setClassFilter] = useState<string | undefined>(undefined);
  const [stateFilter, setStateFilter] = useState<number | undefined>(undefined);
  const [assignFilter, setAssignFilter] = useState<string>('all');
  const [includeDisabled, setIncludeDisabled] = useState(false);

  const [classOptions, setClassOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm();
  const watchedRestMode = Form.useWatch('RestMode', editForm);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchForm] = Form.useForm();
  const [batchMasks, setBatchMasks] = useState<Record<string, boolean>>({});
  const [batchClassNo, setBatchClassNo] = useState<string | undefined>(undefined);
  const batchRestMode = Form.useWatch('RestMode', batchForm);

  const [logsOpen, setLogsOpen] = useState(false);
  const [logsPerson, setLogsPerson] = useState<Row | null>(null);
  const [logs, setLogs] = useState<Row[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsRange, setLogsRange] = useState<[any, any] | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<Row | null>(null);

  const load = useCallback(async (p = page, ps = pageSize) => {
    setLoading(true);
    try {
      const res = await attendanceApi.persons.list({
        deptId,
        keyword: keywordApplied || undefined,
        classNo: classFilter || undefined,
        state: stateFilter,
        unassigned: assignFilter === 'yes' ? true : assignFilter === 'no' ? false : undefined,
        includeDisabled,
        page: p,
        pageSize: ps,
      });
      setRows(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setModeOptions(res.modeOptions || { worktime: [], overtime: [], rest: [] });
      setDepartments(res.departments || []);
      setLastSyncTime(res.lastSyncTime || null);
      setPendingSync(Boolean(res.pendingSync));
      setScopeRestricted(Boolean(res.scopeRestricted));
      setSelectedKeys([]);
    } catch (e) {
      message.error(errText(e, '加载人员考勤信息失败'));
    } finally {
      setLoading(false);
    }
  }, [assignFilter, classFilter, deptId, includeDisabled, keywordApplied, message, page, pageSize, stateFilter]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, deptId, classFilter, stateFilter, assignFilter, includeDisabled, keywordApplied]);

  useEffect(() => {
    attendanceApi.shifts
      .list({})
      .then((res) => {
        const list: Row[] = res.items || [];
        setClassOptions(list.map((s) => ({ value: s.classNo, label: `[${s.classType}] ${s.className}（${s.classNo}）` })));
      })
      .catch(() => undefined);
    attendanceApi.persons
      .syncStatus()
      .then((res) => {
        setPendingSync(Boolean(res.pendingSync));
        setLastSyncTime(res.lastSyncTime || null);
      })
      .catch(() => undefined);
  }, []);

  // 部门树与卡务中心同款：后端 departments 已带人数，映射为 CardDeptNode
  const deptNodes = useMemo<CardDeptNode[]>(() => departments.map((d) => ({
    deptId: Number(d.deptId),
    deptNo: d.deptNo ?? '',
    deptName: d.deptName ?? '',
    parentId: d.parentId ?? null,
    level: Number(d.level ?? 1),
    sortNo: d.sortNo ?? null,
    deptType: d.deptType ?? '',
    personCount: d.personCount ?? 0,
    activeDirect: d.activeDirect ?? 0,
    activeCount: d.activeCount ?? 0,
    isDel: Boolean(d.isDel),
  })), [departments]);

  const modeLabel = (kind: 'worktime' | 'overtime' | 'rest', value: any) => {
    if (value == null || value === '') return '-';
    const list: Row[] = (modeOptions as Row)[kind] || [];
    const hit = list.find((o) => Number(o.value) === Number(value));
    return hit ? hit.text || hit.label || `编码 ${value}` : `编码 ${value}`;
  };

  const applySearch = () => {
    setPage(1);
    setKeywordApplied(keyword.trim());
  };

  const restDaysText = (row: Row) => {
    const raw = String(row.restDays || '').trim();
    if (!raw) return '无固定休息日';
    if (Number(row.restMode) === 1) {
      return raw.split(',').map((x) => WEEK_OPTIONS.find((w) => String(w.value) === x.trim())?.label || x).join('、');
    }
    return raw;
  };

  /* ---------------- 单人编辑 ---------------- */
  const openEdit = (row: Row) => {
    setEditing(row);
    const restMode = Number(row.restMode ?? 1);
    const restDays = String(row.restDays || '').split(',').map((s) => s.trim()).filter(Boolean);
    editForm.setFieldsValue({
      ClassNo: row.classNo || undefined,
      WorktimeMode: Number(row.worktimeMode ?? 1),
      OvertimeMode: Number(row.overtimeMode ?? 1),
      RestMode: restMode,
      RestWeek: restMode === 1 ? restDays.map((x) => Number(x)).filter((n) => !Number.isNaN(n)) : [],
      RestDates: restMode === 2 ? restDays : [],
      IsHolidayAsWorkTime: Boolean(row.isHolidayAsWorkTime),
      IsOverTimeAsWorkTime: Boolean(row.isOverTimeAsWorkTime),
      BsRemark: row.bsRemark || '',
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    if (!editing) return;
    const v = await editForm.validateFields();
    const restMode = Number(v.RestMode || 1);
    const restDays = restMode === 1 ? (v.RestWeek || []).join(',') : (v.RestDates || []).map((s: string) => String(s).trim()).filter(Boolean).join(',');
    setEditSaving(true);
    try {
      await attendanceApi.persons.update(Number(editing.personId), {
        ClassNo: v.ClassNo || '',
        WorktimeMode: Number(v.WorktimeMode),
        OvertimeMode: Number(v.OvertimeMode),
        RestMode: restMode,
        RestDays: restDays,
        IsHolidayAsWorkTime: Boolean(v.IsHolidayAsWorkTime),
        IsOverTimeAsWorkTime: Boolean(v.IsOverTimeAsWorkTime),
        BsRemark: v.BsRemark || '',
        UpdateDate: editing.updateDate || undefined,
      });
      message.success('人员考勤资料已保存');
      setEditOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '保存人员考勤资料失败'));
    } finally {
      setEditSaving(false);
    }
  };

  /* ---------------- 批量修改 ---------------- */
  const openBatch = () => {
    if (selectedKeys.length === 0) {
      message.warning('请先在表格中勾选人员');
      return;
    }
    if (selectedKeys.length > 2000) {
      message.warning('单次批量修改最多 2000 人，请缩小范围');
      return;
    }
    setBatchMasks({});
    setBatchClassNo(undefined);
    batchForm.resetFields();
    batchForm.setFieldsValue({ WorktimeMode: 1, OvertimeMode: 1, RestMode: 1, RestWeek: [], RestDates: [], IsHolidayAsWorkTime: false, IsOverTimeAsWorkTime: false, BsRemark: '' });
    setBatchOpen(true);
  };

  const submitBatch = async () => {
    const v = await batchForm.validateFields();
    const fields: string[] = [];
    const payload: Row = { PersonIds: selectedKeys.map((k) => Number(k)), Fields: fields };
    if (batchMasks.ClassNo) { fields.push('ClassNo'); payload.ClassNo = batchClassNo || ''; }
    if (batchMasks.WorktimeMode) { fields.push('WorktimeMode'); payload.WorktimeMode = Number(v.WorktimeMode); }
    if (batchMasks.OvertimeMode) { fields.push('OvertimeMode'); payload.OvertimeMode = Number(v.OvertimeMode); }
    if (batchMasks.RestMode) {
      fields.push('RestMode', 'RestDays');
      payload.RestMode = Number(v.RestMode);
      payload.RestDays = Number(v.RestMode) === 1 ? (v.RestWeek || []).join(',') : (v.RestDates || []).map((s: string) => String(s).trim()).filter(Boolean).join(',');
    }
    if (batchMasks.IsHolidayAsWorkTime) { fields.push('IsHolidayAsWorkTime'); payload.IsHolidayAsWorkTime = Boolean(v.IsHolidayAsWorkTime); }
    if (batchMasks.IsOverTimeAsWorkTime) { fields.push('IsOverTimeAsWorkTime'); payload.IsOverTimeAsWorkTime = Boolean(v.IsOverTimeAsWorkTime); }
    if (batchMasks.BsRemark) { fields.push('BsRemark'); payload.BsRemark = v.BsRemark || ''; }
    if (fields.length === 0) {
      message.warning('请至少勾选一个要修改的字段（未勾选的字段不会写入）');
      return;
    }
    setBatchSaving(true);
    try {
      const res = await attendanceApi.persons.batchUpdate(payload);
      message.success(res.message || `已批量修改 ${res.updated} 人`);
      setBatchOpen(false);
      await load();
    } catch (e) {
      message.error(errText(e, '批量修改失败'));
    } finally {
      setBatchSaving(false);
    }
  };

  /* ---------------- 同步 ---------------- */
  const runSync = () => {
    modal.confirm({
      title: '同步考勤人员',
      width: 560,
      okText: '开始同步',
      content: (
        <div>
          <p>将调用 CS 既有过程 <b>KQ_pd_SynchronizePerson('KQ', 操作员)</b>，按“子系统权限 + 卡/指纹 + 人员是否注销”重算人员是否参与考勤：</p>
          <ul style={{ paddingLeft: 18 }}>
            <li>新增符合条件但尚无考勤资料的人员（默认班次为空、方式 1/1/1、休息日 6,7）；</li>
            <li>停用无权限/已注销/无卡无指纹的人员（Person_State=1，不物理删除）；</li>
            <li>恢复重新获得权限并补卡的人员（保留原班次与方式）。</li>
          </ul>
          <p className="att-hint">同步不会改写已有人员的班次与方式；可能影响较多人员，请确认后再执行。</p>
        </div>
      ),
      onOk: async () => {
        setSyncing(true);
        try {
          const res = await attendanceApi.persons.sync();
          setSyncResult(res);
          message.success(res.message || '同步完成');
          if (res.skipped) message.info('ST_SubSystem.Update_State1=1，本次未执行重算（无待同步变更）');
          setPage(1);
          await load(1, pageSize);
        } catch (e) {
          message.error(errText(e, '同步考勤人员失败'));
          throw e;
        } finally {
          setSyncing(false);
        }
      },
    });
  };

  /* ---------------- 变更日志 ---------------- */
  const loadLogs = useCallback(async (personId: number, p: number, range: [any, any] | null) => {
    setLogsLoading(true);
    try {
      const res = await attendanceApi.persons.logs(personId, {
        page: p,
        pageSize: 10,
        from: range?.[0]?.format('YYYY-MM-DD'),
        to: range?.[1]?.format('YYYY-MM-DD'),
      });
      setLogs(res.items || []);
      setLogsTotal(res.total || 0);
    } catch (e) {
      message.error(errText(e, '加载变更日志失败'));
    } finally {
      setLogsLoading(false);
    }
  }, [message]);

  const openLogs = (row: Row) => {
    setLogsPerson(row);
    setLogs([]);
    setLogsTotal(0);
    setLogsPage(1);
    setLogsRange(null);
    setLogsOpen(true);
    void loadLogs(Number(row.personId), 1, null);
  };

  const columns: ColumnsType<Row> = [
    {
      title: '人员',
      key: 'person',
      width: 190,
      fixed: 'left',
      render: (_, r) => (
        <div>
          <div style={{ fontWeight: 600 }}>{r.personName || '（未找到姓名）'}</div>
          <div className="att-hint">{r.personNo || '-'} · 卡号 {r.cardNo || '-'}</div>
        </div>
      ),
    },
    { title: '部门', dataIndex: 'deptName', width: 190, ellipsis: true, render: (v) => v || '-' },
    {
      title: '班次',
      key: 'class',
      width: 210,
      render: (_, r) =>
        r.classNo ? (
          <div>
            <span className="att-code">{r.classNo}</span> <span>{r.className}</span>
          </div>
        ) : (
          <Tag color="orange">未排班</Tag>
        ),
    },
    { title: '考勤方式', key: 'work', width: 110, render: (_, r) => modeLabel('worktime', r.worktimeMode) },
    { title: '加班方式', key: 'ot', width: 110, render: (_, r) => modeLabel('overtime', r.overtimeMode) },
    {
      title: '休息方式 / 休息日',
      key: 'rest',
      width: 190,
      render: (_, r) => (
        <div>
          <div>{modeLabel('rest', r.restMode)}</div>
          <div className="att-hint">{restDaysText(r)}</div>
        </div>
      ),
    },
    { title: '节假日按上班', dataIndex: 'isHolidayAsWorkTime', width: 108, align: 'center', render: (v) => (v ? <Tag color="blue">是</Tag> : <span className="att-hint">否</span>) },
    { title: '加班按上班', dataIndex: 'isOverTimeAsWorkTime', width: 100, align: 'center', render: (v) => (v ? <Tag color="blue">是</Tag> : <span className="att-hint">否</span>) },
    {
      title: '状态',
      dataIndex: 'personState',
      width: 80,
      render: (v, r) => <Tag color={v === 0 ? 'green' : 'default'}>{r.stateText}</Tag>,
    },
    { title: 'BS 备注', dataIndex: 'bsRemark', width: 140, ellipsis: true, render: (v) => v || '-' },
    {
      title: '操作',
      key: 'op',
      fixed: 'right',
      width: 150,
      render: (_, row) => (
        <Space size={0}>
          <Tooltip title={row.personState === 1 ? '停用人员不允许修改考勤资料，请先同步恢复' : ''}>
            <Button type="link" size="small" icon={<EditOutlined />} disabled={!canUpdate || row.personState === 1} onClick={() => openEdit(row)}>编辑</Button>
          </Tooltip>
          <Button type="link" size="small" icon={<HistoryOutlined />} onClick={() => openLogs(row)}>日志</Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="人员考勤信息"
        description={'维护人员在考勤子系统内的资料：归属班次、考勤/加班/休息方式、休息日、节假日与加班是否按上班，以及 BS 备注。\n人员是否参与考勤（Person_State）由“同步考勤人员”按权限、卡/指纹、注销状态重算，不在本页直接修改。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
            <Button icon={<TeamOutlined />} disabled={!canBatch} onClick={openBatch}>批量修改{selectedKeys.length ? `（${selectedKeys.length}）` : ''}</Button>
            <Tooltip title="调用 KQ_pd_SynchronizePerson 重算参与考勤人员，执行前会二次确认">
              <Button type="primary" icon={<SyncOutlined />} loading={syncing} disabled={!canSync} onClick={runSync}>同步考勤人员</Button>
            </Tooltip>
          </Space>
        }
      />

      <Alert
        type={pendingSync ? 'warning' : 'info'}
        showIcon
        message={
          <span>
            上次同步时间：<b>{lastSyncTime || '尚未同步'}</b>；ST_SubSystem(SysNo=KQ).Update_State1 = <b>{pendingSync ? '0（存在待同步变更）' : '1（无待同步标记）'}</b>
            {scopeRestricted ? '；当前账号受部门数据范围限制，仅显示授权部门人员' : ''}
          </span>
        }
        description="BS 不会在人员/卡务变更后自动同步；如卡务中心新增人员、发卡、回收权限或注销后，请管理员在此手工触发同步。"
      />

      <div className="att-split" style={{ gridTemplateColumns: '250px minmax(0, 1fr)' }}>
        <div className="att-panel att-tree-panel">
          <div className="att-panel-title">
            <span>部门</span>
            <Button type="link" size="small" onClick={() => { setDeptId(undefined); setPage(1); }}>全部</Button>
          </div>
          <div style={{ padding: '0 8px 8px' }}>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索部门名称 / 编号"
              value={deptKeyword}
              onChange={(e) => setDeptKeyword(e.target.value)}
            />
          </div>
          <CardDeptTreePanel
            nodes={deptNodes}
            loading={loading}
            keyword={deptKeyword}
            selectedKey={deptId ?? null}
            emptyText="暂无部门"
            onSelect={(id) => { setDeptId(id); setPage(1); }}
          />
          <div className="att-hint" style={{ marginTop: 10 }}>
            点击部门可按部门（含下级）筛选人员；部门树来自 ST_Department。
          </div>
        </div>

        <div className="att-card">
          <div className="att-toolbar" style={{ marginBottom: 10 }}>
            <div className="att-toolbar-left">
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="人员编号 / 姓名 / 卡号"
                style={{ width: 210 }}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onPressEnter={applySearch}
              />
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="班次"
                style={{ width: 210 }}
                value={classFilter}
                options={classOptions}
                onChange={(v) => { setClassFilter(v); setPage(1); }}
              />
              <Select
                allowClear
                placeholder="参勤状态"
                style={{ width: 120 }}
                value={stateFilter}
                options={[{ value: 0, label: '正常' }, { value: 1, label: '停用' }]}
                onChange={(v) => { setStateFilter(v); setPage(1); }}
              />
              <Select
                style={{ width: 140 }}
                value={assignFilter}
                options={[{ value: 'all', label: '是否已排班：全部' }, { value: 'yes', label: '未排班' }, { value: 'no', label: '已排班' }]}
                onChange={(v) => { setAssignFilter(v); setPage(1); }}
              />
              <Button type="primary" icon={<SearchOutlined />} onClick={applySearch}>查询</Button>
              <Checkbox checked={includeDisabled} onChange={(e) => { setIncludeDisabled(e.target.checked); setPage(1); }}>包含停用人员</Checkbox>
            </div>
            <Space size={10}>
              <Tag color="green">正常 {summary.activeCount ?? 0}</Tag>
              <Tag>停用 {summary.disabledCount ?? 0}</Tag>
              <Tag color="orange">未排班 {summary.unassignedCount ?? 0}</Tag>
            </Space>
          </div>

          <Table<Row>
            rowKey="personId"
            size="middle"
            loading={loading}
            dataSource={rows}
            columns={columns}
            scroll={{ x: 1660 }}
            rowSelection={{ selectedRowKeys: selectedKeys, onChange: setSelectedKeys, preserveSelectedRowKeys: false }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 人`,
              onChange: (p, s) => { setPage(p); setPageSize(s); },
            }}
            locale={{ emptyText: '没有符合条件的人员；未选择部门或包含停用后可扩大范围' }}
          />
        </div>
      </div>

      {/* 编辑抽屉 */}
      <Drawer
        title={editing ? `编辑人员考勤资料 · ${editing.personName || ''}（${editing.personNo || editing.personId}）` : '编辑人员考勤资料'}
        width={620}
        open={editOpen}
        onClose={() => !editSaving && setEditOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setEditOpen(false)} disabled={editSaving}>取消</Button>
            <Button type="primary" loading={editSaving} onClick={() => void submitEdit()}>保存</Button>
          </Space>
        }
      >
        {editing ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 14 }}
            message={`${editing.personName || ''} · ${editing.deptName || '未分配部门'} · 参勤状态：${editing.stateText}`}
            description={`当前班次：${editing.classNo ? `${editing.classNo} ${editing.className}` : '未排班'}。保存时以 Update_Date 做乐观锁，若期间他人/CS 已修改会要求刷新。`}
          />
        ) : null}
        <Form form={editForm} layout="vertical">
          <Form.Item name="ClassNo" label="班次" extra="清空表示未排班；组合班次（规律/灵活/自定义）也可直接分配给人员">
            <Select allowClear showSearch optionFilterProp="label" placeholder="未排班（不选择班次）" options={classOptions} />
          </Form.Item>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <Form.Item name="WorktimeMode" label="考勤（上班）方式" rules={[{ required: true, message: '请选择' }]}>
              <Select options={(modeOptions.worktime || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
            </Form.Item>
            <Form.Item name="OvertimeMode" label="加班方式" rules={[{ required: true, message: '请选择' }]}>
              <Select options={(modeOptions.overtime || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
            </Form.Item>
            <Form.Item name="RestMode" label="休息方式" rules={[{ required: true, message: '请选择' }]}>
              <Select options={(modeOptions.rest || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
            </Form.Item>
          </div>
          {Number(watchedRestMode ?? 1) === 2 ? (
            <Form.Item name="RestDates" label="休息日（按日期）" extra="输入 yyyy-MM-dd 后回车添加；Rest_Days 为 varchar(40)，条目不能过多">
              <Select mode="tags" open={false} placeholder="如 2026-12-25，回车添加" tokenSeparators={[',', '，']} />
            </Form.Item>
          ) : (
            <Form.Item name="RestWeek" label="休息日（按星期）" extra="可空表示无固定休息日；默认 6,7 表示周六周日">
              <Checkbox.Group options={WEEK_OPTIONS} />
            </Form.Item>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Form.Item name="IsHolidayAsWorkTime" label="法定假按上班处理" valuePropName="checked" extra="1 表示节假日也计出勤">
              <Switch checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
            <Form.Item name="IsOverTimeAsWorkTime" label="加班按上班处理" valuePropName="checked" extra="1 表示加班不计加班工时">
              <Switch checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
          </div>
          <Form.Item name="BsRemark" label="BS 备注" rules={[{ max: 50, message: '最多 50 个汉字（varchar(100) 字节长度）' }]} extra="与 CS 的 Remark 分开存储，互不覆盖">
            <Input.TextArea rows={2} maxLength={50} showCount />
          </Form.Item>
        </Form>
        <div className="att-hint">修改会写入 BS_KqPersonLog（单人编辑）与 BS_OperLog；Person_State 不在本表单内修改。</div>
      </Drawer>

      {/* 批量修改弹窗 */}
      <Modal
        title={`批量修改人员考勤资料（已选 ${selectedKeys.length} 人）`}
        open={batchOpen}
        width={720}
        onCancel={() => !batchSaving && setBatchOpen(false)}
        onOk={() => void submitBatch()}
        confirmLoading={batchSaving}
        okText="确认批量修改"
        destroyOnClose
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="只写入已勾选的字段；未勾选字段保持每人原值不动。若所选人员中包含停用人员，整批会回滚并提示。" />
        <Form form={batchForm} layout="vertical">
          <div className="att-rule-item" style={{ padding: '8px 4px' }}>
            <Checkbox checked={Boolean(batchMasks.ClassNo)} onChange={(e) => setBatchMasks((m) => ({ ...m, ClassNo: e.target.checked }))}>班次</Checkbox>
            <Select allowClear showSearch optionFilterProp="label" disabled={!batchMasks.ClassNo} style={{ width: 330 }} placeholder="清空=设为未排班" options={classOptions} value={batchClassNo} onChange={(v) => setBatchClassNo(v)} />
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px' }}>
            <Checkbox checked={Boolean(batchMasks.WorktimeMode)} onChange={(e) => setBatchMasks((m) => ({ ...m, WorktimeMode: e.target.checked }))}>考勤（上班）方式</Checkbox>
            <Form.Item name="WorktimeMode" noStyle rules={batchMasks.WorktimeMode ? [{ required: true, message: '请选择' }] : []}>
              <Select disabled={!batchMasks.WorktimeMode} style={{ width: 180 }} options={(modeOptions.worktime || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
            </Form.Item>
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px' }}>
            <Checkbox checked={Boolean(batchMasks.OvertimeMode)} onChange={(e) => setBatchMasks((m) => ({ ...m, OvertimeMode: e.target.checked }))}>加班方式</Checkbox>
            <Form.Item name="OvertimeMode" noStyle rules={batchMasks.OvertimeMode ? [{ required: true, message: '请选择' }] : []}>
              <Select disabled={!batchMasks.OvertimeMode} style={{ width: 180 }} options={(modeOptions.overtime || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
            </Form.Item>
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px', alignItems: 'flex-start' }}>
            <Checkbox checked={Boolean(batchMasks.RestMode)} onChange={(e) => setBatchMasks((m) => ({ ...m, RestMode: e.target.checked }))}>休息方式+休息日</Checkbox>
            <div style={{ flex: 1, textAlign: 'left' }}>
              <Form.Item name="RestMode" noStyle rules={batchMasks.RestMode ? [{ required: true, message: '请选择' }] : []}>
                <Select disabled={!batchMasks.RestMode} style={{ width: 180 }} options={(modeOptions.rest || []).map((o: Row) => ({ value: o.value, label: `${o.label || o.text || '编码 ' + o.value}（${o.value}）` }))} />
              </Form.Item>
              <div style={{ marginTop: 8 }}>
                {Number(batchRestMode ?? 1) === 2 ? (
                  <Form.Item name="RestDates" noStyle>
                    <Select mode="tags" open={false} disabled={!batchMasks.RestMode} style={{ width: '100%' }} placeholder="输入 yyyy-MM-dd 后回车；留空=无固定休息日" tokenSeparators={[',', '，']} />
                  </Form.Item>
                ) : (
                  <Form.Item name="RestWeek" noStyle>
                    <Checkbox.Group disabled={!batchMasks.RestMode} options={WEEK_OPTIONS} />
                  </Form.Item>
                )}
              </div>
            </div>
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px' }}>
            <Checkbox checked={Boolean(batchMasks.IsHolidayAsWorkTime)} onChange={(e) => setBatchMasks((m) => ({ ...m, IsHolidayAsWorkTime: e.target.checked }))}>法定假按上班</Checkbox>
            <Form.Item name="IsHolidayAsWorkTime" valuePropName="checked" noStyle>
              <Switch disabled={!batchMasks.IsHolidayAsWorkTime} checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px' }}>
            <Checkbox checked={Boolean(batchMasks.IsOverTimeAsWorkTime)} onChange={(e) => setBatchMasks((m) => ({ ...m, IsOverTimeAsWorkTime: e.target.checked }))}>加班按上班</Checkbox>
            <Form.Item name="IsOverTimeAsWorkTime" valuePropName="checked" noStyle>
              <Switch disabled={!batchMasks.IsOverTimeAsWorkTime} checkedChildren="是" unCheckedChildren="否" />
            </Form.Item>
          </div>
          <div className="att-rule-item" style={{ padding: '8px 4px', borderBottom: 'none' }}>
            <Checkbox checked={Boolean(batchMasks.BsRemark)} onChange={(e) => setBatchMasks((m) => ({ ...m, BsRemark: e.target.checked }))}>BS 备注</Checkbox>
            <Form.Item name="BsRemark" noStyle>
              <Input disabled={!batchMasks.BsRemark} style={{ width: 330 }} maxLength={50} placeholder="留空将清空所选人员的 BS 备注" />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      {/* 日志抽屉 */}
      <Drawer
        title={logsPerson ? `变更日志 · ${logsPerson.personName || ''}（${logsPerson.personNo || logsPerson.personId}）` : '变更日志'}
        width={860}
        open={logsOpen}
        onClose={() => setLogsOpen(false)}
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <span>时间范围</span>
          <DatePicker.RangePicker
            value={logsRange}
            onChange={(v) => {
              const range = v && v[0] && v[1] ? [v[0], v[1]] : null;
              setLogsRange(range as any);
              setLogsPage(1);
              if (logsPerson) void loadLogs(Number(logsPerson.personId), 1, range as any);
            }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => logsPerson && void loadLogs(Number(logsPerson.personId), logsPage, logsRange)}>刷新</Button>
          <span className="att-hint">数据来源：BS_KqPersonLog（单人编辑/批量修改/同步/排班写入）</span>
        </Space>
        <Table<Row>
          rowKey="idKey"
          size="small"
          loading={logsLoading}
          dataSource={logs}
          pagination={{ current: logsPage, pageSize: 10, total: logsTotal, showSizeChanger: false, onChange: (p) => { setLogsPage(p); if (logsPerson) void loadLogs(Number(logsPerson.personId), p, logsRange); } }}
          columns={[
            { title: '时间', dataIndex: 'opTime', width: 150 },
            { title: '类型', dataIndex: 'changeTypeText', width: 86, render: (v) => <Tag color={v === '同步' ? 'purple' : v === '排班写入' ? 'blue' : v === '批量修改' ? 'cyan' : 'default'}>{v}</Tag> },
            { title: '字段', dataIndex: 'fieldList', width: 150 },
            { title: '原值', dataIndex: 'oldValue', ellipsis: true },
            { title: '新值', dataIndex: 'newValue', ellipsis: true },
            { title: '操作人', dataIndex: 'operator', width: 76 },
            { title: '说明', dataIndex: 'remark', width: 150, ellipsis: true },
          ]}
          expandable={{ expandedRowRender: (r) => (
            <div style={{ fontSize: 12, lineHeight: 1.8 }}>
              <div><b>字段：</b>{r.fieldList || '-'}</div>
              <div><b>原值：</b>{r.oldValue || '（空）'}</div>
              <div><b>新值：</b>{r.newValue || '（空）'}</div>
              <div><b>说明：</b>{r.remark || '-'}</div>
            </div>
          ) }}
          locale={{ emptyText: '暂无变更日志' }}
        />
      </Drawer>

      {/* 同步结果 */}
      <Modal
        title="同步考勤人员结果"
        open={Boolean(syncResult)}
        width={720}
        onCancel={() => setSyncResult(null)}
        footer={<Button type="primary" onClick={() => setSyncResult(null)}>知道了</Button>}
      >
        {syncResult ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Alert
              type={syncResult.skipped ? 'info' : syncResult.failed ? 'warning' : 'success'}
              showIcon
              message={syncResult.message}
              description={`同步时间：${syncResult.syncTime || '-'}；过程返回标志：${syncResult.flag}（0=已执行，1=Update_State1 已为 1，跳过重算）`}
            />
            <div className="att-job-stats">
              <div className="att-job-stat"><span>新增人员</span><b style={{ color: '#16a34a' }}>{syncResult.inserted}</b></div>
              <div className="att-job-stat"><span>停用人员</span><b style={{ color: '#e5484d' }}>{syncResult.stopped}</b></div>
              <div className="att-job-stat"><span>恢复人员</span><b style={{ color: '#2f6fed' }}>{syncResult.restored}</b></div>
              <div className="att-job-stat"><span>正常 / 停用 合计</span><b>{syncResult.state0} / {syncResult.state1}</b></div>
            </div>
            {[
              { title: `新增人员（${syncResult.inserted}）`, list: syncResult.insertedPersons || [], color: 'green' },
              { title: `停用人员（${syncResult.stopped}）`, list: syncResult.stoppedPersons || [], color: 'red' },
              { title: `恢复人员（${syncResult.restored}）`, list: syncResult.restoredPersons || [], color: 'blue' },
            ].map((grp) => (grp.list.length > 0 ? (
              <div key={grp.title}>
                <div className="att-subhead"><Tag color={grp.color}>{grp.title}</Tag><span className="att-hint">最多展示前 100 人</span></div>
                <Table
                  size="small"
                  rowKey="personId"
                  pagination={false}
                  scroll={{ y: 160 }}
                  dataSource={grp.list}
                  columns={[{ title: 'Person_ID', dataIndex: 'personId', width: 110 }, { title: '姓名', dataIndex: 'personName' }]}
                />
              </div>
            ) : null))}
            <div className="att-hint">同步过程调用 KQ_pd_SynchronizePerson 并写入 BS_KqPersonLog（同步）与 BS_OperLog。停用人员不会物理删除，可在列表勾选“包含停用人员”查看。</div>
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}

export default function PersonsPage() {
  return (
    <AttendanceGuard>
      <PersonsContent />
    </AttendanceGuard>
  );
}
