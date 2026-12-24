import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Empty,
  Input,
  Modal,
  Progress,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Tree,
} from 'antd';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  ClearOutlined,
  CloseCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router-dom';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText, SHIFT_TYPES } from './shared';

type Row = Record<string, any>;
type Dept = { deptId: number; deptName: string; parentId?: number | null; isDel?: boolean };

const JOB_ACTIVE = [0, 1];

function ScheduleContent() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const canAssign = has('attendance:schedule:assign') || has('attendance:schedule:batch');
  const canCancel = has('attendance:schedule:cancel');
  const [searchParams] = useSearchParams();

  /* ---- 班次树 ---- */
  const [shifts, setShifts] = useState<Row[]>([]);
  const [shiftLoading, setShiftLoading] = useState(false);
  const [shiftKeyword, setShiftKeyword] = useState('');
  const [selectedNo, setSelectedNo] = useState<string>('');
  const [mode, setMode] = useState<'assign' | 'calendar'>(searchParams.get('mode') === 'calendar' ? 'calendar' : 'assign');

  /* ---- 人员树 ---- */
  const [persons, setPersons] = useState<Row[]>([]);
  const [departments, setDepartments] = useState<Dept[]>([]);
  const [personTotal, setPersonTotal] = useState(0);
  const [personLoading, setPersonLoading] = useState(false);
  const [personKeyword, setPersonKeyword] = useState('');
  const [checkedKeys, setCheckedKeys] = useState<React.Key[]>([]);
  const personReqRef = useRef(false);

  /* ---- 已排班人员 ---- */
  const [assigned, setAssigned] = useState<Row[]>([]);
  const [assignedTotal, setAssignedTotal] = useState(0);
  const [assignedPage, setAssignedPage] = useState(1);
  const [assignedLoading, setAssignedLoading] = useState(false);
  const [assignedKeyword, setAssignedKeyword] = useState('');

  /* ---- 按班次安排 ---- */
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [assigning, setAssigning] = useState(false);

  /* ---- 异步作业 ---- */
  const [jobOpen, setJobOpen] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [job, setJob] = useState<Row | null>(null);
  const [jobLoading, setJobLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const jobTimer = useRef<number | null>(null);

  /* ---- 日历排班 ---- */
  const [calStart, setCalStart] = useState<Dayjs>(dayjs());
  const [calLoading, setCalLoading] = useState(false);
  const [calData, setCalData] = useState<Row | null>(null);
  const [calDraft, setCalDraft] = useState<Record<string, string>>({});
  const [calSavedDraft, setCalSavedDraft] = useState<Record<string, string>>({});
  const [calSaturday, setCalSaturday] = useState(false);
  const [calFillClass, setCalFillClass] = useState<string | undefined>(undefined);
  const [calWeekFillClass, setCalWeekFillClass] = useState<string | undefined>(undefined);
  const [calFillWorkdaysOnly, setCalFillWorkdaysOnly] = useState(false);
  const [showSideTrees, setShowSideTrees] = useState(searchParams.get('mode') !== 'calendar');
  const [calPreviewOpen, setCalPreviewOpen] = useState(false);
  const [calPreview, setCalPreview] = useState<Row | null>(null);
  const [calPreviewLoading, setCalPreviewLoading] = useState(false);
  const [calSaving, setCalSaving] = useState(false);

  const selectedShift = useMemo(() => shifts.find((s) => s.classNo === selectedNo) || null, [shifts, selectedNo]);
  const selectedType = selectedShift?.classType as string | undefined;
  const personIds = useMemo(
    () => checkedKeys.map((k) => String(k)).filter((k) => k.startsWith('p-')).map((k) => Number(k.slice(2))).filter((n) => n > 0),
    [checkedKeys],
  );

  /* ==================== 加载 ==================== */

  const loadShifts = useCallback(async () => {
    setShiftLoading(true);
    try {
      const res = await attendanceApi.shifts.list({});
      const items: Row[] = res.items || [];
      setShifts(items);
      return items;
    } catch (e) {
      message.error(errText(e, '加载班次列表失败'));
      return [];
    } finally {
      setShiftLoading(false);
    }
  }, [message]);

  const loadPersons = useCallback(async () => {
    if (personReqRef.current) return;
    personReqRef.current = true;
    setPersonLoading(true);
    try {
      const all: Row[] = [];
      let p = 1;
      let total = 0;
      let depts: Dept[] = [];
      // 一次取全量（后端 pageSize 上限 2000），避免按 200 分页串行请求 8 次导致 20 秒以上等待
      do {
        const res = await attendanceApi.persons.list({ page: p, pageSize: 2000, includeDisabled: false });
        all.push(...((res.items || []) as Row[]));
        total = res.total || 0;
        depts = (res.departments || []) as Dept[];
        p += 1;
      } while (all.length < total && p <= 10);
      setPersons(all);
      setDepartments(depts);
      setPersonTotal(total);
    } catch (e) {
      message.error(errText(e, '加载人员列表失败'));
    } finally {
      personReqRef.current = false;
      setPersonLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void (async () => {
      const items = await loadShifts();
      const wanted = searchParams.get('classNo');
      if (wanted && items.some((s) => s.classNo === wanted)) setSelectedNo(wanted);
      else if (searchParams.get('mode') === 'calendar') {
        const d = items.find((s) => s.classType === 'D');
        if (d) setSelectedNo(d.classNo);
      } else if (items.length > 0) setSelectedNo(items[0].classNo);
    })();
    void loadPersons();
    return () => {
      if (jobTimer.current) window.clearInterval(jobTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- 人员树 ---- */
  const personTree = useMemo(() => {
    const kw = personKeyword.trim().toLowerCase();
    const filtered = persons.filter((p) => !kw || `${p.personName || ''} ${p.personNo || ''} ${p.cardNo || ''}`.toLowerCase().includes(kw));
    const countMap = new Map<number, number>();
    filtered.forEach((p) => countMap.set(Number(p.deptId), (countMap.get(Number(p.deptId)) || 0) + 1));
    const nodes = new Map<number, any>();
    departments.forEach((d) => {
      if (d.isDel) return;
      const count = countMap.get(d.deptId) || 0;
      nodes.set(d.deptId, {
        key: `d-${d.deptId}`,
        title: `${d.deptName}${count > 0 ? `（${count}）` : ''}`,
        selectable: false,
        children: [] as any[],
        _count: count,
      });
    });
    filtered.forEach((p) => {
      const node = nodes.get(Number(p.deptId));
      if (!node) return;
      node.children.push({
        key: `p-${p.personId}`,
        title: `${p.personName || '未命名'}（${p.personNo || p.personId}）`,
        isLeaf: true,
      });
    });
    const roots: any[] = [];
    nodes.forEach((node, id) => {
      const d = departments.find((x) => x.deptId === id);
      const parent = d?.parentId != null ? nodes.get(d.parentId) : null;
      if (parent && parent !== node) parent.children.push(node);
      else roots.push(node);
    });
    const prune = (list: any[]): any[] =>
      list
        .map((n) => (n.isLeaf ? n : { ...n, children: prune(n.children || []) }))
        .filter((n) => n.isLeaf || n.children.length > 0 || (n._count || 0) > 0)
        .map((n) => {
          if (n.isLeaf) return n;
          const { _count, ...rest } = n;
          return rest;
        });
    const pruned = prune(roots);
    if (pruned.length === 0) return [];
    return [{ key: 'd-root', title: `全部人员（${filtered.length}）`, selectable: false, children: pruned }];
  }, [departments, personKeyword, persons]);

  /* ---- 已排班人员 ---- */
  const loadAssigned = useCallback(async (classNo = selectedNo, page = assignedPage, kw = assignedKeyword) => {
    if (!classNo) {
      setAssigned([]);
      setAssignedTotal(0);
      return;
    }
    setAssignedLoading(true);
    try {
      const res = await attendanceApi.schedules.list({ classNo, page, pageSize: 10, keyword: kw.trim() || undefined });
      setAssigned(res.items || []);
      setAssignedTotal(res.total || 0);
    } catch (e) {
      message.error(errText(e, '加载已排班人员失败'));
      setAssigned([]);
      setAssignedTotal(0);
    } finally {
      setAssignedLoading(false);
    }
  }, [assignedKeyword, assignedPage, message, selectedNo]);

  useEffect(() => {
    if (mode === 'assign' && selectedNo) void loadAssigned(selectedNo, assignedPage, assignedKeyword);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedNo, assignedPage]);

  /* ---- 日历数据 ---- */
  const loadCalendar = useCallback(async (classNo = selectedNo, start = calStart) => {
    if (!classNo) return;
    setCalLoading(true);
    try {
      const res = await attendanceApi.schedules.calendar({ classNo, startDate: start.format('YYYY-MM-DD') });
      setCalData(res);
      const draft: Record<string, string> = {};
      (res.items || []).forEach((it: Row) => {
        if (it.dayClassNo) draft[it.worktimeDate] = it.dayClassNo;
      });
      setCalDraft(draft);
      setCalSavedDraft(JSON.parse(JSON.stringify(draft)));
      setCalSaturday(Boolean(res.isSaturdayOrSunday));
      setCalFillClass(res.normalClasses?.[0]?.classNo);
    } catch (e) {
      setCalData(null);
      message.error(errText(e, '加载日历排班失败'));
    } finally {
      setCalLoading(false);
    }
  }, [calStart, message, selectedNo]);

  useEffect(() => {
    if (mode === 'calendar' && selectedNo && selectedType === 'D') void loadCalendar(selectedNo, calStart);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedNo, calStart]);

  const calDirty = useMemo(
    () => JSON.stringify(calDraft) !== JSON.stringify(calSavedDraft) || Boolean(calData && calSaturday !== Boolean(calData.isSaturdayOrSunday)),
    [calData, calDraft, calSavedDraft, calSaturday],
  );

  /* ==================== 班次 / 模式选择 ==================== */

  const guardCalDirty = (action: () => void) => {
    if (!calDirty) {
      action();
      return;
    }
    Modal.confirm({ title: '放弃未保存的日历排班修改？', content: '切换班次、起始日期或模式后，当前日历草稿将丢失。', okText: '放弃修改', onOk: action });
  };

  const selectShift = (classNo: string) => {
    guardCalDirty(() => {
      setSelectedNo(classNo);
      setAssignedPage(1);
      setAssignedKeyword('');
      if (mode === 'calendar' && shifts.find((s) => s.classNo === classNo)?.classType !== 'D') setMode('assign');
    });
  };

  const changeMode = (next: 'assign' | 'calendar') => {
    guardCalDirty(() => {
      if (next === 'calendar' && selectedType !== 'D') {
        const d = shifts.find((s) => s.classType === 'D');
        if (!d) {
          message.warning('尚无自定义班次（D 类），请先到“班次设置”创建并排好小班次');
          setMode('calendar');
          setSelectedNo('');
          return;
        }
        setSelectedNo(d.classNo);
        setAssignedPage(1);
      }
      setMode(next);
      setShowSideTrees(next !== 'calendar');
    });
  };

  const shiftTree = useMemo(() => {
    const kw = shiftKeyword.trim().toLowerCase();
    const groups = SHIFT_TYPES.map((t) => ({
      key: `g-${t.key}`,
      title: `${t.label}（${shifts.filter((s) => s.classType === t.key).length}）`,
      selectable: false,
      children: shifts
        .filter((s) => s.classType === t.key && (!kw || `${s.className} ${s.classNo}`.toLowerCase().includes(kw)))
        .map((s) => ({ key: `s-${s.classNo}`, title: `${s.className} [${s.classNo}]`, isLeaf: true })),
    })).filter((g) => g.children.length > 0 || !kw);
    return groups;
  }, [shiftKeyword, shifts]);

  /* ==================== 按班次安排 ==================== */

  const openAssignPreview = async () => {
    if (!selectedNo) return;
    if (personIds.length === 0) {
      message.warning('请先在中间人员树勾选至少一名人员');
      return;
    }
    setPreviewOpen(true);
    setPreview(null);
    setPreviewLoading(true);
    try {
      setPreview(await attendanceApi.schedules.assignPreview({ ClassNo: selectedNo, PersonIds: personIds }));
    } catch (e) {
      message.error(errText(e, '安排预演失败'));
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const stopPolling = () => {
    if (jobTimer.current) {
      window.clearInterval(jobTimer.current);
      jobTimer.current = null;
    }
  };

  const pollJob = useCallback(async (id: number, isAlive?: () => boolean) => {
    try {
      const res = await attendanceApi.schedules.job(id);
      if (isAlive && !isAlive()) return;
      setJob(res);
      if (!JOB_ACTIVE.includes(Number(res.status))) {
        stopPolling();
        if (Number(res.status) === 2 || Number(res.status) === 3) {
          message[res.status === 2 ? 'success' : 'warning'](res.message || '排班作业完成');
          void loadAssigned(selectedNo, assignedPage, assignedKeyword);
          void loadCalendar(selectedNo, calStart);
        }
      }
    } catch (e) {
      stopPolling();
      message.error(errText(e, '查询作业进度失败'));
    }
  }, [assignedKeyword, assignedPage, calStart, loadAssigned, loadCalendar, message, selectedNo]);

  const openJob = (id: number) => {
    setJobId(id);
    setJob(null);
    setJobOpen(true);
    setJobLoading(true);
    stopPolling();
    void attendanceApi.schedules.job(id).then((res) => {
      setJob(res);
      if (JOB_ACTIVE.includes(Number(res.status))) {
        jobTimer.current = window.setInterval(() => void pollJob(id), 800);
      } else if (Number(res.status) === 2 || Number(res.status) === 3) {
        void loadAssigned(selectedNo, assignedPage, assignedKeyword);
      }
    }).catch((e) => message.error(errText(e, '查询作业进度失败'))).finally(() => setJobLoading(false));
  };

  const executeAssign = async () => {
    if (!selectedNo) return;
    setAssigning(true);
    try {
      const res = await attendanceApi.schedules.assign({ ClassNo: selectedNo, PersonIds: personIds });
      setPreviewOpen(false);
      if (res.async) {
        message.info(`超过同步阈值，已创建异步作业 #${res.jobId}`);
        openJob(Number(res.jobId));
      } else {
        Modal.success({
          title: '按班次安排完成',
          width: 520,
          content: (
            <div>
              <p><b>{preview?.className}</b> [{selectedNo}] 本次共处理 <b>{res.total}</b> 人：变更 <b style={{ color: '#2f6fed' }}>{res.changed}</b> 人，无变化（原班次相同）<b>{res.unchanged}</b> 人，失败/跳过 <b style={{ color: res.failed ? '#e5484d' : undefined }}>{res.failed}</b> 人。</p>
              <p className="att-hint">作业号 #{res.jobId} 已记录到 BS_KqScheduleJob，逐人结果写入 BS_KqScheduleJobItem，班次变更写入 BS_KqPersonLog（排班写入）。</p>
            </div>
          ),
          okText: '知道了',
        });
        void loadAssigned(selectedNo, assignedPage, assignedKeyword);
      }
    } catch (e) {
      message.error(errText(e, '按班次安排失败'));
    } finally {
      setAssigning(false);
    }
  };

  const cancelJob = async () => {
    if (!jobId) return;
    setCancelling(true);
    try {
      await attendanceApi.schedules.cancelJob(jobId);
      message.success('已取消作业；已提交的分片保留，未执行分片丢弃');
      await pollJob(jobId);
      void loadAssigned(selectedNo, assignedPage, assignedKeyword);
    } catch (e) {
      message.error(errText(e, '取消作业失败'));
    } finally {
      setCancelling(false);
    }
  };

  /* ==================== 日历排班 ==================== */

  const calEntries = () => Object.keys(calDraft).filter((d) => calDraft[d]).sort().map((d) => ({ WorktimeDate: d, DayClassNo: calDraft[d] }));

  const isWeekend = (it: Row) => Number(it.ofWeek) === 0 || Number(it.ofWeek) === 6;

  /* 周一为首列：按首个日期的星期补前置空格，尾部补齐到整周 */
  const calWeeks = useMemo<Array<Array<Row | null>>>(() => {
    const items = (calData?.items || []) as Row[];
    if (items.length === 0) return [];
    const lead = (Number(items[0].ofWeek) + 6) % 7;
    const cells: Array<Row | null> = [...Array(lead).fill(null), ...items];
    while (cells.length % 7 !== 0) cells.push(null);
    const weeks: Array<Array<Row | null>> = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  }, [calData]);

  const fillWeek = (week: Array<Row | null>, weekdaysOnly = false) => {
    if (!calWeekFillClass) { message.warning('请先选择按周填充的班次'); return; }
    setCalDraft((prev) => {
      const next = { ...prev };
      week.forEach((it) => {
        if (!it) return;
        if (weekdaysOnly && isWeekend(it)) return;
        next[it.worktimeDate] = calWeekFillClass;
      });
      return next;
    });
    message.success(weekdaysOnly ? '已填充本周工作日' : '已填充本周');
  };

  const copyPrevWeek = (weekIndex: number) => {
    if (weekIndex <= 0) return;
    const prevWeek = calWeeks[weekIndex - 1];
    const curWeek = calWeeks[weekIndex];
    setCalDraft((prev) => {
      const next = { ...prev };
      curWeek.forEach((it, col) => {
        const src = prevWeek[col];
        if (!it || !src) return;
        const value = prev[src.worktimeDate];
        if (value) next[it.worktimeDate] = value;
        else delete next[it.worktimeDate];
      });
      return next;
    });
    message.success('已按星期复制上周班次');
  };

  const fillAll = () => {
    if (!calData || !calFillClass) { message.warning('请选择要填充的正常班次'); return; }
    const next: Record<string, string> = {};
    (calData.items || []).forEach((it: Row) => {
      if (calFillWorkdaysOnly && isWeekend(it)) return;
      next[it.worktimeDate] = calFillClass;
    });
    setCalDraft(next);
    message.success(calFillWorkdaysOnly ? '已填充 31 天窗口内的工作日，请预演/保存' : '已将 31 天窗口全部填充为所选班次，请预演/保存');
  };

  const clearAll = () => {
    Modal.confirm({
      title: '清空 31 天窗口内的全部日历设置？',
      content: '仅清空当前页面草稿；保存后窗口内所有日期记录都会被删除。',
      okText: '清空草稿',
      okButtonProps: { danger: true },
      onOk: () => { setCalDraft({}); setCalSaturday(false); },
    });
  };

  const openCalPreview = async () => {
    if (!calData) return;
    setCalPreviewOpen(true);
    setCalPreview(null);
    setCalPreviewLoading(true);
    try {
      const res = await attendanceApi.schedules.calendarPreview({
        ClassNo: selectedNo,
        StartDate: calStart.format('YYYY-MM-DD'),
        Entries: calEntries(),
        IsSaturdayOrSunday: calSaturday,
      });
      setCalPreview(res);
    } catch (e) {
      message.error(errText(e, '日历排班预演失败'));
      setCalPreviewOpen(false);
    } finally {
      setCalPreviewLoading(false);
    }
  };

  const executeSaveCalendar = async () => {
    if (!calData) return;
    setCalSaving(true);
    try {
      const res = await attendanceApi.schedules.saveCalendar({
        ClassNo: selectedNo,
        StartDate: calStart.format('YYYY-MM-DD'),
        Entries: calEntries(),
        IsSaturdayOrSunday: calSaturday,
      });
      message.success(res.message || '日历排班已保存');
      setCalPreviewOpen(false);
      setCalDirtyAfterSave(res);
      await loadCalendar(selectedNo, calStart);
    } catch (e) {
      message.error(errText(e, '保存日历排班失败'));
    } finally {
      setCalSaving(false);
    }
  };

  const setCalDirtyAfterSave = (_res: Row) => {
    // 保存后 loadCalendar 会重置草稿与已保存快照
  };

  const changedCalCount = useMemo(
    () => Object.keys(calDraft).filter((d) => calDraft[d] && calDraft[d] !== calSavedDraft[d]).length + Object.keys(calSavedDraft).filter((d) => calSavedDraft[d] && calDraft[d] !== calSavedDraft[d]).length,
    [calDraft, calSavedDraft],
  );

  /* ==================== 渲染 ==================== */

  const renderAssignPanel = () => (
    <div className="att-panel">
      <div className="att-panel-title">
        <span>
          已安排班次人员信息
          {selectedShift ? <span style={{ marginLeft: 8 }}><span className="att-code">{selectedShift.classNo}</span> {selectedShift.className}</span> : null}
        </span>
        <Space wrap>
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder="编号 / 姓名 / 卡号"
            style={{ width: 170 }}
            value={assignedKeyword}
            onChange={(e) => setAssignedKeyword(e.target.value)}
            onPressEnter={() => { setAssignedPage(1); void loadAssigned(selectedNo, 1, assignedKeyword); }}
          />
          <Button size="small" icon={<ReloadOutlined />} loading={assignedLoading} onClick={() => void loadAssigned(selectedNo, assignedPage, assignedKeyword)}>刷新</Button>
          <Tooltip title={!selectedNo ? '请先选择班次' : personIds.length === 0 ? '请先在中间人员树勾选人员' : !canAssign ? '缺少按班次安排权限' : '先预演再确认执行'}>
            <Button type="primary" icon={<UserAddOutlined />} disabled={!selectedNo || personIds.length === 0 || !canAssign} onClick={() => void openAssignPreview()}>
              安排{personIds.length ? `（已选 ${personIds.length} 人）` : ''}
            </Button>
          </Tooltip>
        </Space>
      </div>
      <Table<Row>
        rowKey="personId"
        size="small"
        loading={assignedLoading}
        dataSource={assigned}
        scroll={{ x: 640 }}
        pagination={{
          current: assignedPage,
          pageSize: 10,
          total: assignedTotal,
          size: 'small',
          showSizeChanger: false,
          showTotal: (t) => `共 ${t} 人`,
          onChange: (p) => setAssignedPage(p),
        }}
        locale={{ emptyText: selectedNo ? '该班次下暂无已排班人员' : '请先从左侧选择班次' }}
        columns={[
          { title: '人员编号', dataIndex: 'personNo', width: 120 },
          { title: '姓名', dataIndex: 'personName', width: 100 },
          { title: '部门', dataIndex: 'deptName', ellipsis: true },
          { title: '卡号', dataIndex: 'cardNo', width: 130 },
          { title: '当前班次', key: 'cls', width: 170, render: (_, r) => <span><span className="att-code">{r.classNo}</span> {r.className}</span> },
          { title: '状态', dataIndex: 'stateText', width: 74, render: (v, r) => <Tag color={r.personState === 0 ? 'green' : 'default'}>{v}</Tag> },
        ]}
      />
      <div className="att-hint" style={{ marginTop: 8 }}>
        保存前后端会做影响预演：原班次相同的人员自动跳过（无变化），停用/不存在人员记为失败明细；异步作业按每批 100 人分片提交，可取消。
      </div>
    </div>
  );

  const renderCalendarPanel = () => {
    if (!selectedNo || selectedType !== 'D') {
      return (
        <div className="att-panel">
          <Empty description={selectedNo ? `班次 [${selectedNo}] 为${selectedType || ''}类，日历排班仅适用于自定义班次（D 类）` : '请从左侧选择一个自定义班次（D 类）'}>
            <Button type="primary" onClick={() => changeMode('assign')}>切换到“按班次安排”</Button>
          </Empty>
        </div>
      );
    }
    if (calLoading && !calData) return <div className="att-panel" style={{ textAlign: 'center', padding: 60 }}><Spin /></div>;
    if (!calData) return <div className="att-panel"><Empty description="日历数据加载失败" /></div>;
    return (
      <div className="att-panel">
        <div className="att-panel-title">
          <span>
            按日历排班 <span className="att-code">{calData.classNo}</span> {calData.className}
          </span>
          <Space wrap>
            {!showSideTrees ? (
              <Select
                size="small"
                style={{ minWidth: 210 }}
                placeholder="选择自定义班次"
                value={selectedNo || undefined}
                onChange={(v) => selectShift(v)}
                options={shifts.filter((s) => s.classType === 'D').map((s) => ({ value: s.classNo, label: `${s.classNo} ${s.className}` }))}
                showSearch
                optionFilterProp="label"
              />
            ) : null}
            <Tag color="green">已排班人员 {calData.assignedCount ?? 0} 人</Tag>
            <Button size="small" icon={<ReloadOutlined />} loading={calLoading} onClick={() => guardCalDirty(() => void loadCalendar(selectedNo, calStart))}>刷新</Button>
            <Button size="small" icon={<CheckCircleOutlined />} disabled={!canAssign} onClick={() => void openCalPreview()}>预演 / 保存</Button>
          </Space>
        </div>
        <div className="att-cal-wrap">
          <div className="att-cal-tools">
            <span>起始日期</span>
            <DatePicker
              allowClear={false}
              value={calStart}
              onChange={(d) => { if (d) guardCalDirty(() => setCalStart(d.startOf('day'))); }}
              disabledDate={(d) => d && calData.startDate && d.format('YYYY-MM-DD') < calData.startDate ? false : false}
            />
            <span className="att-hint">窗口 {calData.startDate} ~ {calData.endDate}（31 天）</span>
            <span style={{ marginLeft: 8 }}>是否包含周六周日</span>
            <Switch checked={calSaturday} onChange={(v) => setCalSaturday(v)} checkedChildren="含" unCheckedChildren="不含" />
            <span className="att-hint">保存时写入 KQ_SysParam.Is_SaturdayOrSunday</span>
          </div>
          <div className="att-cal-tools">
            <span>批量填充（仅正常班次）</span>
            <Select
              value={calFillClass}
              onChange={setCalFillClass}
              options={(calData.normalClasses || []).map((c: Row) => ({ value: c.classNo, label: `${c.classNo} ${c.className}` }))}
              showSearch
              optionFilterProp="label"
            />
            <Button icon={<SendOutlined />} onClick={fillAll}>全部填充</Button>
            <Button icon={<ClearOutlined />} danger onClick={clearAll}>清空</Button>
            <span style={{ marginLeft: 8 }}>仅工作日填充</span>
            <Switch size="small" checked={calFillWorkdaysOnly} onChange={setCalFillWorkdaysOnly} />
            <span className="att-cal-hint">未设置的日期在保存时会从窗口内删除（与 CS 的 KQ_pd_UpdateDefineClass 窗口语义一致）。</span>
          </div>
          <div className="att-cal-tools">
            <span>按周填充班次</span>
            <Select
              value={calWeekFillClass}
              onChange={setCalWeekFillClass}
              options={(calData.normalClasses || []).map((c: Row) => ({ value: c.classNo, label: `${c.classNo} ${c.className}` }))}
              showSearch
              optionFilterProp="label"
            />
            <span className="att-cal-hint">每周标题栏可用：填充本周 / 仅工作日 / 复制上周；点击单元格下拉可单独指定班次。</span>
          </div>
          {calDirty ? <Alert type="warning" showIcon message={`日历草稿有未保存修改（约 ${changedCalCount} 个日期，含系统开关变化请以保存为准）。点击“预演 / 保存”查看将新增/修改/删除的日期并确认入库。`} /> : null}
          <div className="att-daygrid-wrap">
            <div className="att-daygrid-head">
              {['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((w) => <span key={w}>{w}</span>)}
            </div>
            {calWeeks.map((week, wi) => {
              const days = week.filter((x): x is Row => Boolean(x));
              const label = days.length ? `${days[0].worktimeDate} ~ ${days[days.length - 1].worktimeDate}` : '—';
              return (
                <div className="att-week" key={`week-${wi}`}>
                  <div className="att-week-head">
                    <span className="att-week-label">第 {wi + 1} 周 · {label}</span>
                    <Space size={4} wrap>
                      <Button size="small" onClick={() => fillWeek(week)}>填充本周</Button>
                      <Button size="small" onClick={() => fillWeek(week, true)}>仅工作日</Button>
                      <Button size="small" disabled={wi === 0} onClick={() => copyPrevWeek(wi)}>复制上周</Button>
                    </Space>
                  </div>
                  <div className="att-daygrid">
                    {week.map((it, ci) => {
                      if (!it) return <div key={`blank-${wi}-${ci}`} className="att-daycell is-blank" />;
                      const val = calDraft[it.worktimeDate];
                      const weekend = isWeekend(it);
                      return (
                        <div key={it.worktimeDate} className={`att-daycell ${weekend ? 'is-weekend' : ''} ${val ? 'is-set' : ''}`}>
                          <div className="att-daycell-head">
                            <b>{it.worktimeDate.slice(5)}</b>
                            <span>{it.weekday}</span>
                          </div>
                          <Select
                            size="small"
                            allowClear
                            style={{ width: '100%' }}
                            placeholder="未设置"
                            value={val}
                            showSearch
                            optionFilterProp="label"
                            options={(calData.normalClasses || []).map((c: Row) => ({ value: c.classNo, label: `${c.classNo} ${c.className}` }))}
                            onChange={(v) => setCalDraft((prev) => {
                              const next = { ...prev };
                              if (v) next[it.worktimeDate] = v;
                              else delete next[it.worktimeDate];
                              return next;
                            })}
                          />
                          <div className="att-daycell-empty" title={val ? (calData.normalClasses || []).find((c: Row) => c.classNo === val)?.className : undefined}>{val ? (calData.normalClasses || []).find((c: Row) => c.classNo === val)?.className || '—' : '—'}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="安排班次"
        description={'按班次安排：选班次 + 勾人员 → 预演 → 写入 KQ_Person.Class_No；人数超过阈值（默认 200）自动转异步作业，分片事务、可查进度、可取消。\n按日历排班：选自定义班次（D 类）+ 起始日期 → 31 天周历（周一为首列）逐日指定正常班次，支持按周填充/复制上周 → 写入 KQ_DefineClassSub，并同步 Is_SaturdayOrSunday。'}
        extra={
          <Space wrap>
            <Segmented
              value={mode}
              onChange={(v) => changeMode(v as 'assign' | 'calendar')}
              options={[{ value: 'assign', label: <span><UserAddOutlined /> 按班次安排</span> }, { value: 'calendar', label: <span><CalendarOutlined /> 按日历排班</span> }]}
            />
            <Button icon={<ReloadOutlined />} onClick={() => { void loadShifts(); void loadPersons(); if (selectedNo) { void loadAssigned(selectedNo, assignedPage, assignedKeyword); if (selectedType === 'D') void loadCalendar(selectedNo, calStart); } }}>刷新数据</Button>
            {mode === 'calendar' ? <Button size="small" onClick={() => setShowSideTrees((v) => !v)}>{showSideTrees ? '收起侧栏' : '展开侧栏'}</Button> : null}
          </Space>
        }
      />

      <div className={`att-split-wide ${mode === 'calendar' && !showSideTrees ? 'is-calendar-wide' : ''}`}>
        {showSideTrees ? (<>
        {/* 左：班次树 */}
        <div className="att-panel att-tree-panel">
          <div className="att-panel-title"><span>班次树</span><span className="att-hint">{shifts.length} 个</span></div>
          <Input allowClear size="small" prefix={<SearchOutlined />} placeholder="搜索班次名称/编号" value={shiftKeyword} onChange={(e) => setShiftKeyword(e.target.value)} className="att-tree-search" />
          {shiftLoading && shifts.length === 0 ? <div style={{ textAlign: 'center', padding: 30 }}><Spin /></div> : (
            <div className="att-shift-tree">
              <Tree
                treeData={shiftTree}
                defaultExpandAll
                blockNode
                selectedKeys={selectedNo ? [`s-${selectedNo}`] : []}
                onSelect={(keys) => {
                  const k = String(keys[0] || '');
                  if (k.startsWith('s-')) selectShift(k.slice(2));
                }}
              />
            </div>
          )}
          <div className="att-hint" style={{ marginTop: 8 }}>只能选择具体班次（类型分组不可选）；切换班次会刷新右侧已排班人员。无班次时请先到“班次设置”创建。</div>
        </div>

        {/* 中：人员树 */}
        <div className="att-panel att-tree-panel">
          <div className="att-panel-title">
            <span>人员树</span>
            <Tag color={personIds.length ? 'blue' : 'default'}>已选 {personIds.length} 人</Tag>
          </div>
          <Input allowClear size="small" prefix={<SearchOutlined />} placeholder="姓名 / 编号 / 卡号" value={personKeyword} onChange={(e) => setPersonKeyword(e.target.value)} className="att-tree-search" />
          <div className="att-toolbar" style={{ marginBottom: 6 }}>
            <span className="att-hint">共 {personTotal} 名正常人员</span>
            <Space size={4}>
              <Button size="small" type="link" onClick={() => setCheckedKeys([])} disabled={personIds.length === 0}>清空已选</Button>
            </Space>
          </div>
          {personLoading && persons.length === 0 ? <div style={{ textAlign: 'center', padding: 30 }}><Spin /></div> : personTree.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={personKeyword ? '没有匹配的人员' : '没有可排班的正常人员'} />
          ) : (
            <div className="att-shift-tree" style={{ maxHeight: 540 }}>
              <Tree
                checkable
                treeData={personTree}
                defaultExpandAll
                blockNode
                checkedKeys={checkedKeys}
                onCheck={(keys) => {
                  const list = (Array.isArray(keys) ? keys : keys.checked) as React.Key[];
                  // 仅保留人员叶子键，父节点勾选状态由 Tree 自动推导
                  const onlyPersons = list.filter((k) => String(k).startsWith('p-'));
                  setCheckedKeys(onlyPersons);
                }}
              />
            </div>
          )}
          <div className="att-hint" style={{ marginTop: 8 }}>仅显示 Person_State=0 的正常人员；勾选部门会级联选中其下人员。停用人员无法安排。</div>
        </div>
        </>) : null}

        {/* 右：工作区 */}
        <div>
          {mode === 'assign' ? renderAssignPanel() : renderCalendarPanel()}
        </div>
      </div>

      {/* 按班次安排预演 */}
      <Modal
        title={`按班次安排预演 · ${selectedNo || ''} ${preview?.className || selectedShift?.className || ''}`}
        open={previewOpen}
        width={820}
        onCancel={() => !assigning && setPreviewOpen(false)}
        maskClosable={false}
        footer={
          <Space>
            <Button onClick={() => setPreviewOpen(false)} disabled={assigning}>取消</Button>
            <Button type="primary" icon={<UserAddOutlined />} loading={assigning} disabled={!preview || preview.willChange + preview.outOfScope + preview.skipped === 0} onClick={() => void executeAssign()}>
              确认安排{preview ? `（${preview.requestCount} 人）` : ''}
            </Button>
          </Space>
        }
      >
        {previewLoading || !preview ? <div style={{ padding: 36, textAlign: 'center' }}><Spin /></div> : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div className="att-job-stats">
              <div className="att-job-stat"><span>请求人数</span><b>{preview.requestCount}</b></div>
              <div className="att-job-stat"><span>将变更</span><b style={{ color: '#2f6fed' }}>{preview.willChange}</b></div>
              <div className="att-job-stat"><span>原班次相同（跳过）</span><b>{preview.unchanged}</b></div>
              <div className="att-job-stat"><span>停用/不存在 · 越范围</span><b style={{ color: preview.skipped + preview.outOfScope > 0 ? '#e5484d' : undefined }}>{preview.skipped} · {preview.outOfScope}</b></div>
            </div>
            {preview.outOfScope > 0 ? <Alert type="error" showIcon message={`有 ${preview.outOfScope} 人超出您的数据范围`} description="执行时后端会直接拒绝整批请求（40302），请取消勾选越范围人员后重试。" /> : null}
            {preview.requestCount > 200 ? <Alert type="info" showIcon message={`超过同步阈值，将转为异步作业分片执行（当前请求 ${preview.requestCount} 人）`} description="创建后可查看进度、取消；同一账套同时只允许一个进行中的排班作业。" /> : null}
            <Table
              size="small"
              rowKey="personId"
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={preview.items || []}
              columns={[
                { title: '人员编号', dataIndex: 'personNo', width: 110 },
                { title: '姓名', dataIndex: 'personName', width: 90 },
                { title: '部门', dataIndex: 'deptName', ellipsis: true },
                { title: '原班次', dataIndex: 'currentClassNo', width: 100, render: (v) => v || <Tag color="orange">未排班</Tag> },
                { title: '处理', dataIndex: 'action', width: 110, render: (v) => <Tag color={v === 'change' ? 'blue' : v === 'unchanged' ? 'default' : 'red'}>{v === 'change' ? '将变更' : v === 'unchanged' ? '无变化' : v === 'outOfScope' ? '越范围' : '停用/不存在'}</Tag> },
                { title: '说明', dataIndex: 'message', ellipsis: true },
              ]}
            />
          </Space>
        )}
      </Modal>

      {/* 异步作业进度 */}
      <Modal
        title={`排班作业 #${jobId ?? ''} · ${job?.statusText || ''}`}
        open={jobOpen}
        width={760}
        onCancel={() => setJobOpen(false)}
        footer={
          <Space>
            {job && JOB_ACTIVE.includes(Number(job.status)) && canCancel ? (
              <Button danger icon={<StopOutlined />} loading={cancelling} onClick={() => void cancelJob()}>取消作业</Button>
            ) : null}
            <Button type="primary" onClick={() => setJobOpen(false)}>{job && JOB_ACTIVE.includes(Number(job.status)) ? '后台继续运行' : '关闭'}</Button>
          </Space>
        }
      >
        {jobLoading && !job ? <div style={{ padding: 36, textAlign: 'center' }}><Spin /></div> : job ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={job.status === 2 ? 'success' : job.status === 3 ? 'warning' : job.status === 4 ? 'info' : 'info'}
              showIcon
              message={job.message || job.statusText}
              description={`${job.scopeDesc || ''}；创建时间 ${job.createTime || '-'}${job.finishTime ? `，完成时间 ${job.finishTime}` : ''}。作业按每批 100 人独立事务提交；取消后已提交分片保留、未执行分片丢弃。`}
            />
            <Progress percent={Number(job.progress || 0)} status={job.status === 3 ? 'exception' : job.status === 2 ? 'success' : 'active'} />
            <div className="att-job-stats">
              <div className="att-job-stat"><span>总数</span><b>{job.total}</b></div>
              <div className="att-job-stat"><span>已处理</span><b style={{ color: '#2f6fed' }}>{job.done}</b></div>
              <div className="att-job-stat"><span>失败/跳过</span><b style={{ color: job.failed ? '#e5484d' : undefined }}>{job.failed}</b></div>
              <div className="att-job-stat"><span>待处理</span><b style={{ color: job.pending ? '#d48806' : undefined }}>{job.pending}</b></div>
            </div>
            {JOB_ACTIVE.includes(Number(job.status)) ? <div className="att-hint"><Spin size="small" /> 后台处理中，每 0.8 秒自动刷新进度…</div> : null}
            {(job.failedItems || []).length > 0 ? (
              <div>
                <div className="att-subhead"><CloseCircleOutlined style={{ color: '#e5484d' }} /> 失败/跳过明细（{(job.failedItems || []).length}）</div>
                <Table
                  size="small"
                  rowKey="idKey"
                  pagination={{ pageSize: 5, showSizeChanger: false }}
                  dataSource={job.failedItems}
                  columns={[
                    { title: 'Person_ID', dataIndex: 'personId', width: 100 },
                    { title: '姓名', dataIndex: 'personName', width: 110 },
                    { title: '原因', dataIndex: 'message' },
                  ]}
                />
              </div>
            ) : null}
            {Number(job.failed) === 0 && Number(job.done) > 0 ? (
              <Alert type="success" showIcon message={`已成功处理 ${job.done} 人（含原班次相同而跳过的人员），失败 0 人`} />
            ) : null}
          </Space>
        ) : <Empty description="暂无作业信息" />}
      </Modal>

      {/* 日历预演 / 确认保存 */}
      <Modal
        title={`日历排班预演 · ${calData?.classNo || ''} ${calData?.className || ''}`}
        open={calPreviewOpen}
        width={720}
        onCancel={() => !calSaving && setCalPreviewOpen(false)}
        maskClosable={false}
        footer={
          <Space>
            <Button onClick={() => setCalPreviewOpen(false)} disabled={calSaving}>取消</Button>
            <Button type="primary" loading={calSaving} disabled={!calPreview} onClick={() => void executeSaveCalendar()}>确认保存日历</Button>
          </Space>
        }
      >
        {calPreviewLoading || !calPreview ? <div style={{ padding: 36, textAlign: 'center' }}><Spin /></div> : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={calPreview.removed > 0 ? 'warning' : 'info'}
              showIcon
              message={`窗口 ${calPreview.startDate} ~ ${calPreview.endDate}（31 天），本次设置 ${calPreview.cells} 天`}
              description={calPreview.warning}
            />
            <div className="att-job-stats">
              <div className="att-job-stat"><span>新增日期</span><b style={{ color: '#16a34a' }}>{calPreview.added}</b></div>
              <div className="att-job-stat"><span>修改日期</span><b style={{ color: '#2f6fed' }}>{calPreview.updated}</b></div>
              <div className="att-job-stat"><span>删除日期（窗口内未设置）</span><b style={{ color: calPreview.removed ? '#e5484d' : undefined }}>{calPreview.removed}</b></div>
              <div className="att-job-stat"><span>无变化 · 影响人员</span><b>{calPreview.unchanged} · {calPreview.affectedPersons}</b></div>
            </div>
            {calPreview.removedDates?.length > 0 ? (
              <Alert type="error" showIcon message={`以下 ${calPreview.removedDates.length} 个日期的原有日历记录将被删除`} description={calPreview.removedDates.join('、')} />
            ) : null}
            {calPreview.addedDates?.length > 0 ? <div className="att-hint"><b>新增：</b>{calPreview.addedDates.join('、')}</div> : null}
            {calPreview.updatedDates?.length > 0 ? <div className="att-hint"><b>修改：</b>{calPreview.updatedDates.join('、')}</div> : null}
            <div className="att-hint">
              保存时还将写入 KQ_SysParam.Is_SaturdayOrSunday = <b>{calSaturday ? '1（含周六周日）' : '0（不含）'}</b>；影响该自定义班次下的 {calPreview.affectedPersons} 名正常人员，逐人写入 BS_KqPersonLog（排班写入），并生成一条已完成的日历排班作业记录。
            </div>
          </Space>
        )}
      </Modal>
    </div>
  );
}

export default function SchedulePage() {
  return (
    <AttendanceGuard>
      <ScheduleContent />
    </AttendanceGuard>
  );
}
