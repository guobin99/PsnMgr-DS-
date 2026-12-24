import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import {
  CalendarOutlined,
  DeleteOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { attendanceApi } from '@/services/attendance';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText, SHIFT_TYPES, toDateText } from './shared';

type Sec = { index: number; inTime: string; outTime: string; ahead: number; after: number; deduct: number; inCard: number; outCard: number; overtime: boolean };
type SubEdit = { idKey?: number; shiftClassNo?: string; shiftDays?: number; worktimeDate?: string; dayClassNo?: string; className?: string };
type ShiftItem = Record<string, any>;

const EMPTY_SECTIONS: Sec[] = [1, 2, 3, 4, 5].map((index) => ({ index, inTime: '', outTime: '', ahead: 0, after: 0, deduct: 0, inCard: 1, outCard: 1, overtime: false }));

/* CS 口径（uClassInfo.dfm / uDayRep.pas）：
   - 班次记号：下拉 A–L，存值 1–12，默认 1
   - 是否刷卡：三选项 是(1)/否(0)/可(2)，“可”= 有卡按卡、无卡按班次时间自动填充
   - 轮班模式：按天数轮班(0)/按月数轮班(1)/在月内轮班(2)
   - 灵活班次：按当日打卡时间与子班次逐一匹配得分取最佳，不能提前预览某天对应班次 */
const CLASS_MARK_OPTIONS = 'ABCDEFGHIJKL'.split('').map((c, i) => ({ value: i + 1, label: `${c}（${i + 1}）` }));
const CARD_OPTIONS = [
  { value: 1, label: '是' },
  { value: 0, label: '否' },
  { value: 2, label: '可' },
];
const RULE_MODE_OPTIONS = [
  { value: 0, label: '0 · 按天数轮班' },
  { value: 1, label: '1 · 按月数轮班' },
  { value: 2, label: '2 · 在月内轮班' },
];

function ShiftsContent() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const { has } = usePermission();
  const canCreate = has('attendance:shift:create');
  const canUpdate = has('attendance:shift:update');
  const canDelete = has('attendance:shift:delete');

  const [allItems, setAllItems] = useState<ShiftItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ A: 0, B: 0, C: 0, D: 0 });
  const [listLoading, setListLoading] = useState(false);
  const [type, setType] = useState('A');
  const [keyword, setKeyword] = useState('');

  const [selectedNo, setSelectedNo] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShiftItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [mainForm] = Form.useForm();
  const [sections, setSections] = useState<Sec[]>(EMPTY_SECTIONS);
  const [subs, setSubs] = useState<SubEdit[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();
  const createType = Form.useWatch('ClassType', createForm);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<ShiftItem | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteInput, setDeleteInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const normalClasses = useMemo(() => allItems.filter((i) => i.classType === 'A').map((i) => ({ value: i.classNo, label: `${i.classNo} ${i.className}` })), [allItems]);
  const normalOptions = useMemo(() => allItems.filter((i) => i.classType === 'A').map((i) => ({ value: i.classNo, label: `${i.className}（${i.classNo}）` })), [allItems]);

  const filteredItems = useMemo(
    () => allItems.filter((i) => i.classType === type && (!keyword.trim() || `${i.classNo} ${i.className}`.toLowerCase().includes(keyword.trim().toLowerCase()))),
    [allItems, keyword, type],
  );

  const loadList = useCallback(async () => {
    setListLoading(true);
    try {
      const res = await attendanceApi.shifts.list({});
      setAllItems((res.items || []) as ShiftItem[]);
      setCounts(res.counts || { A: 0, B: 0, C: 0, D: 0 });
      return (res.items || []) as ShiftItem[];
    } catch (e) {
      message.error(errText(e, '加载班次列表失败'));
      return [];
    } finally {
      setListLoading(false);
    }
  }, [message]);

  const applyDetail = useCallback((d: ShiftItem) => {
    setDetail(d);
    setDirty(false);
    mainForm.setFieldsValue({
      ClassName: d.className,
      ClassMark: d.classMark ?? 1,
      Remark: d.remark || '',
      StartDate: d.startDate ? dayjs(d.startDate) : null,
      RuleMode: d.ruleMode ?? 0,
    });
    if (d.classType === 'A') {
      const list: Sec[] = [1, 2, 3, 4, 5].map((idx) => {
        const hit = (d.sections || []).find((s: Sec) => Number(s.index) === idx);
        return hit
          ? { index: idx, inTime: hit.inTime || '', outTime: hit.outTime || '', ahead: Number(hit.ahead ?? 0), after: Number(hit.after ?? 0), deduct: Number(hit.deduct ?? 0), inCard: Number(hit.inCard ?? 1), outCard: Number(hit.outCard ?? 1), overtime: Boolean(hit.overtime) }
          : { ...EMPTY_SECTIONS[idx - 1] };
      });
      setSections(list);
      setSubs([]);
    } else if (d.classType === 'B') {
      setSubs((d.subs || []).map((s: any) => ({ idKey: s.idKey, shiftClassNo: s.shiftClassNo, shiftDays: Number(s.shiftDays ?? 1) })));
      setSections(EMPTY_SECTIONS);
    } else if (d.classType === 'C') {
      setSubs((d.subs || []).map((s: any) => ({ idKey: s.idKey, shiftClassNo: s.shiftClassNo })));
      setSections(EMPTY_SECTIONS);
    } else {
      setSubs((d.subs || []).map((s: any) => ({ idKey: s.idKey, worktimeDate: s.worktimeDate, dayClassNo: s.dayClassNo })));
      setSections(EMPTY_SECTIONS);
    }
  }, [mainForm]);

  const selectShift = useCallback(async (classNo: string) => {
    setSelectedNo(classNo);
    setDetailLoading(true);
    try {
      const d = await attendanceApi.shifts.detail(classNo);
      applyDetail(d);
    } catch (e) {
      message.error(errText(e, '加载班次详情失败'));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [applyDetail, message]);

  useEffect(() => {
    void (async () => {
      const items = await loadList();
      const first = items.find((i) => i.classType === 'A');
      if (first) void selectShift(first.classNo);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const guardDirty = (action: () => void, title = '放弃未保存的班次修改？') => {
    if (!dirty) {
      action();
      return;
    }
    modal.confirm({ title, content: '当前编辑区有未保存修改，继续操作将丢弃这些修改。', okText: '放弃修改', onOk: action });
  };

  const changeTab = (next: string) => {
    guardDirty(() => {
      setType(next);
      const first = allItems.find((i) => i.classType === next);
      if (first) void selectShift(first.classNo);
      else {
        setSelectedNo(null);
        setDetail(null);
        setDirty(false);
      }
    }, '切换班次类型并放弃未保存修改？');
  };

  const refreshListKeepSelection = async () => {
    const items = await loadList();
    if (selectedNo && items.some((i) => i.classNo === selectedNo)) {
      const d = await attendanceApi.shifts.detail(selectedNo);
      applyDetail(d);
    } else {
      const first = items.find((i) => i.classType === type) || items.find((i) => i.classType === 'A');
      if (first) {
        setType(first.classType);
        void selectShift(first.classNo);
      }
    }
  };

  /* ---------------- 保存 ---------------- */
  const saveShift = async () => {
    if (!selectedNo || !detail) return;
    const v = await mainForm.validateFields();
    let payload: Record<string, any> = { ClassName: String(v.ClassName || '').trim(), Remark: v.Remark || '' };
    if (detail.classType === 'A') {
      payload.ClassMark = Number(v.ClassMark ?? 1);
      payload.Sections = sections.map((s) => ({
        Index: s.index, InTime: s.inTime || '', OutTime: s.outTime || '',
        Ahead: Number(s.ahead || 0), After: Number(s.after || 0), Deduct: Number(s.deduct || 0),
        InCard: Number(s.inCard ?? 1), OutCard: Number(s.outCard ?? 1), Overtime: Boolean(s.overtime),
      }));
    } else if (detail.classType === 'B') {
      if (!v.StartDate) { message.warning('请选择规律班次起始日期'); return; }
      const sum = subs.reduce((n, s) => n + Number(s.shiftDays || 0), 0);
      payload.StartDate = (v.StartDate as Dayjs).format('YYYY-MM-DD');
      payload.RuleMode = Number(v.RuleMode ?? 0);
      payload.RuleCycle = sum;
      payload.Subs = subs.map((s) => ({ IdKey: s.idKey, ShiftClassNo: s.shiftClassNo, ShiftDays: Number(s.shiftDays || 0) }));
    } else if (detail.classType === 'C') {
      payload.Subs = subs.map((s) => ({ IdKey: s.idKey, ShiftClassNo: s.shiftClassNo }));
    } else {
      payload.Subs = subs.map((s) => ({ IdKey: s.idKey, WorktimeDate: s.worktimeDate, DayClassNo: s.dayClassNo }));
    }
    setSaving(true);
    try {
      const res = await attendanceApi.shifts.update(selectedNo, payload);
      applyDetail(res);
      message.success(res.message || '班次已保存');
      await loadList();
    } catch (e) {
      message.error(errText(e, '保存班次失败'));
    } finally {
      setSaving(false);
    }
  };

  const openPreview = async () => {
    if (!selectedNo) return;
    setPreviewOpen(true);
    setPreview(null);
    setPreviewLoading(true);
    try {
      const res = await attendanceApi.shifts.preview({ ClassNo: selectedNo, StartDate: toDateText(new Date()), Days: 31 });
      setPreview(res);
    } catch (e) {
      message.error(errText(e, '班次预览失败'));
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  /* ---------------- 新建 ---------------- */
  const openCreate = () => {
    createForm.resetFields();
    createForm.setFieldsValue({ ClassType: type, ClassName: '', ClassMark: 1, StartDate: dayjs(), ShiftClassNo: normalClasses[0]?.value, ShiftDays: 1 });
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    const v = await createForm.validateFields();
    const t = String(v.ClassType || type);
    const payload: Record<string, any> = { ClassType: t, ClassName: String(v.ClassName || '').trim() };
    if (t === 'A') payload.ClassMark = Number(v.ClassMark ?? 1);
    if (t === 'B') {
      payload.StartDate = (v.StartDate as Dayjs).format('YYYY-MM-DD');
      payload.RuleMode = 0;
      payload.Subs = [{ ShiftClassNo: v.ShiftClassNo, ShiftDays: Number(v.ShiftDays || 1) }];
      payload.RuleCycle = Number(v.ShiftDays || 1);
    }
    if (t === 'C') payload.Subs = [{ ShiftClassNo: v.ShiftClassNo }];
    if (t === 'D') payload.Subs = [];
    setCreating(true);
    try {
      const created = await attendanceApi.shifts.create(payload);
      message.success(`班次 ${created.classNo} 已创建`);
      setCreateOpen(false);
      setType(t);
      await loadList();
      setSelectedNo(created.classNo);
      applyDetail(created);
    } catch (e) {
      message.error(errText(e, '新建班次失败'));
    } finally {
      setCreating(false);
    }
  };

  const removeShift = async () => {
    if (!selectedNo || !detail) return;
    if (deleteInput.trim().toUpperCase() !== selectedNo.toUpperCase()) {
      message.warning('请输入班次编号确认删除');
      return;
    }
    setDeleting(true);
    try {
      await attendanceApi.shifts.remove(selectedNo, deleteInput.trim());
      message.success(`班次 ${selectedNo} 已删除`);
      setDeleteOpen(false);
      setDetail(null);
      setSelectedNo(null);
      setDirty(false);
      const items = await loadList();
      const first = items.find((i) => i.classType === type);
      if (first) void selectShift(first.classNo);
    } catch (e) {
      message.error(errText(e, '删除班次失败'));
    } finally {
      setDeleting(false);
    }
  };

  /* ---------------- 段次编辑 ---------------- */
  const updateSection = (idx: number, patch: Partial<Sec>) => {
    setDirty(true);
    setSections((prev) => {
      const next = prev.map((s) => (s.index === idx ? { ...s, ...patch } : { ...s }));
      const cur = next[idx - 1];
      // 当前段被清空（上下班时间均为空）时，同时清空后续段，避免被置灰的隐藏数据仍随保存提交
      if (cur && !cur.inTime.trim() && !cur.outTime.trim()) {
        next.forEach((s) => {
          if (s.index > idx) {
            s.inTime = '';
            s.outTime = '';
            s.ahead = 0;
            s.after = 0;
            s.deduct = 0;
            s.inCard = 1;
            s.outCard = 1;
            s.overtime = false;
          }
        });
      }
      return next;
    });
  };

  const sectionDisabled = (idx: number) => idx > 1 && !(sections[idx - 2]?.inTime?.trim() && sections[idx - 2]?.outTime?.trim());

  /* ---------------- 子项编辑 ---------------- */
  const updateSub = (index: number, patch: Partial<SubEdit>) => {
    setDirty(true);
    setSubs((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const addSubRow = () => {
    setDirty(true);
    if (type === 'B') setSubs((prev) => [...prev, { shiftClassNo: normalClasses[0]?.value, shiftDays: 1 }]);
    else if (type === 'C') setSubs((prev) => [...prev, { shiftClassNo: normalClasses[0]?.value }]);
    else setSubs((prev) => [...prev, { worktimeDate: toDateText(new Date()), dayClassNo: normalClasses[0]?.value }]);
  };

  const daySum = subs.reduce((n, s) => n + Number(s.shiftDays || 0), 0);

  const renderEditor = () => {
    if (detailLoading) return <div className="att-panel" style={{ textAlign: 'center', padding: 60 }}><Spin /></div>;
    if (!detail) return <div className="att-panel"><Empty description="请从左侧选择班次，或点击“新建班次”" /></div>;
    const refs = detail.refs || {};
    return (
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div className="att-panel">
          <div className="att-toolbar" style={{ marginBottom: 12 }}>
            <Space wrap>
              <span className="att-code" style={{ fontSize: 14 }}>{detail.classNo}</span>
              <Tag color={SHIFT_TYPES.find((t) => t.key === detail.classType)?.color}>{detail.typeName}</Tag>
              <div className="att-inline-tags">
                <Tag>人员 {refs.personCount ?? 0}</Tag>
                {detail.classType === 'A' ? (
                  <>
                    <Tag>规律子项 {refs.ruleSubCount ?? 0}</Tag>
                    <Tag>灵活子项 {refs.agileSubCount ?? 0}</Tag>
                    <Tag>自定义日历 {refs.defineSubCount ?? 0}</Tag>
                  </>
                ) : null}
              </div>
            </Space>
            <Space wrap>
              <Button icon={<EyeOutlined />} onClick={() => void openPreview()}>预览 31 天</Button>
              {detail.classType === 'D' ? (
                <Button icon={<CalendarOutlined />} onClick={() => { if (dirty) { message.warning('请先保存或放弃当前修改再进入日历排班'); return; } navigate(`/attendance/schedule?mode=calendar&classNo=${detail.classNo}`); }}>
                  按日历排班
                </Button>
              ) : null}
              <Tooltip title={!canUpdate ? '缺少 attendance:shift:update 权限' : '保存当前编辑区内容'}>
                <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!canUpdate} onClick={() => void saveShift()}>保存班次{dirty ? ' *' : ''}</Button>
              </Tooltip>
              <Tooltip title={(refs.total ?? 0) > 0 ? '被引用中，禁止删除' : !canDelete ? '缺少删除权限' : ''}>
                <Button danger icon={<DeleteOutlined />} disabled={!canDelete || (refs.total ?? 0) > 0} onClick={() => { setDeleteInput(''); setDeleteOpen(true); }}>删除</Button>
              </Tooltip>
            </Space>
          </div>
          {Number(refs.total || 0) > 0 ? <div className="att-ref-warning">当前班次被引用：人员 {refs.personCount}、规律班次 {refs.ruleSubCount}、灵活班次 {refs.agileSubCount}、自定义日历 {refs.defineSubCount}；引用未清零前禁止删除。修改名称/子项不影响已排班人员，但会影响后续考勤计算。</div> : null}
          <Form form={mainForm} layout="vertical" onValuesChange={() => setDirty(true)}>
            <div style={{ display: 'grid', gridTemplateColumns: detail.classType === 'A' ? '2fr 0.8fr 2fr' : detail.classType === 'B' ? '2fr 1fr 1fr 1fr' : '2fr 3fr', gap: 12 }}>
              <Form.Item name="ClassName" label="班次名称" rules={[{ required: true, whitespace: true, message: '请输入班次名称' }, { max: 20, message: '最多 20 个汉字（varchar(40) 字节长度）' }]} style={{ marginBottom: 8 }}>
                <Input maxLength={20} placeholder="班次名称（同一类型内唯一）" />
              </Form.Item>
              {detail.classType === 'A' ? (
                <Form.Item name="ClassMark" label="班次记号" rules={[{ required: true, message: '班次记号不能为空' }]} style={{ marginBottom: 8 }} extra="CS 口径：A–L 对应 1–12">
                  <Select options={CLASS_MARK_OPTIONS} style={{ width: '100%' }} />
                </Form.Item>
              ) : null}
              {detail.classType === 'B' ? (
                <>
                  <Form.Item name="StartDate" label="循环起始日期" rules={[{ required: true, message: '请选择起始日期' }]} style={{ marginBottom: 8 }}>
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="循环天数（子项天数合计）" style={{ marginBottom: 8 }}>
                    <InputNumber value={daySum} disabled style={{ width: '100%' }} addonAfter="天" />
                  </Form.Item>
                  <Form.Item name="RuleMode" label="轮班模式" style={{ marginBottom: 8 }} extra="CS 口径：按天数 / 按月数 / 在月内轮班">
                    <Select options={RULE_MODE_OPTIONS} />
                  </Form.Item>
                </>
              ) : null}
              <Form.Item name="Remark" label="备注" style={{ marginBottom: 8 }} rules={[{ max: 50, message: '最多 50 个汉字（varchar(100) 字节长度）' }]}>
                <Input maxLength={50} placeholder="可选" />
              </Form.Item>
            </div>
          </Form>
          {detail.warnings && detail.warnings.length > 0 ? (
            <Alert type="warning" showIcon style={{ marginTop: 6 }} message={detail.warnings.join('；')} />
          ) : null}
        </div>

        {detail.classType === 'A' ? (
          <div className="att-panel">
            <div className="att-panel-title">
              <span>段次设置（最多 5 段）</span>
              <span className="att-hint">HH:MM，允许 24:00–47:59 表示次日；填写第 1 段后才启用第 2 段；不完整的段会阻止保存</span>
            </div>
            <div className="att-section-grid">
              {sections.map((s) => {
                const disabled = sectionDisabled(s.index);
                return (
                  <div key={s.index} className={`att-section-row ${disabled ? 'is-unused' : ''}`}>
                    <div className="att-sec-label">第 {s.index} 段</div>
                    <div>
                      <div className="att-sec-head">提前(分)</div>
                      <InputNumber size="small" style={{ width: '100%' }} min={0} max={1440} precision={0} value={s.ahead} disabled={disabled} onChange={(v) => updateSection(s.index, { ahead: Number(v || 0) })} />
                    </div>
                    <div>
                      <div className="att-sec-head">上班</div>
                      <Input size="small" placeholder="08:00" value={s.inTime} disabled={disabled} maxLength={5} status={s.inTime && !s.outTime ? 'warning' : undefined} onChange={(e) => updateSection(s.index, { inTime: e.target.value })} />
                    </div>
                    <div>
                      <div className="att-sec-head">上班刷卡</div>
                      <Select size="small" style={{ width: '100%' }} value={s.inCard} disabled={disabled} options={CARD_OPTIONS} onChange={(v) => updateSection(s.index, { inCard: Number(v) })} />
                    </div>
                    <div>
                      <div className="att-sec-head">下班</div>
                      <Input size="small" placeholder="12:00" value={s.outTime} disabled={disabled} maxLength={5} status={s.outTime && !s.inTime ? 'warning' : undefined} onChange={(e) => updateSection(s.index, { outTime: e.target.value })} />
                    </div>
                    <div>
                      <div className="att-sec-head">下班刷卡</div>
                      <Select size="small" style={{ width: '100%' }} value={s.outCard} disabled={disabled} options={CARD_OPTIONS} onChange={(v) => updateSection(s.index, { outCard: Number(v) })} />
                    </div>
                    <div>
                      <div className="att-sec-head">推后(分)</div>
                      <InputNumber size="small" style={{ width: '100%' }} min={0} max={1440} precision={0} value={s.after} disabled={disabled} onChange={(v) => updateSection(s.index, { after: Number(v || 0) })} />
                    </div>
                    <div>
                      <div className="att-sec-head">段间扣除</div>
                      <InputNumber size="small" style={{ width: '100%' }} min={0} max={1440} precision={0} value={s.deduct} disabled={disabled} onChange={(v) => updateSection(s.index, { deduct: Number(v || 0) })} />
                    </div>
                    <div>
                      <div className="att-sec-head">计加班</div>
                      <Select size="small" style={{ width: '100%' }} value={s.overtime ? 1 : 0} disabled={disabled} options={[{ value: 0, label: '否' }, { value: 1, label: '是' }]} onChange={(v) => updateSection(s.index, { overtime: Number(v) === 1 })} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="att-hint" style={{ marginTop: 10 }}>列顺序与 CS 一致：提前(分) → 上班 → 上班刷卡 → 下班 → 下班刷卡 → 推后(分) → 段间扣除 → 计加班。刷卡三选项：是(1)=必须刷卡、否(0)=不必刷卡、可(2)=有卡按卡时点、无卡按班次时间自动填充。段次必须从第 1 段开始连续填写；跨天班次用 24:00–47:59 表示次日时间（如 18:00–30:00 表示次日 06:00）。提前+推后超过段时长时后端只提示、不阻断。</div>
          </div>
        ) : (
          <div className="att-panel">
            <div className="att-panel-title">
              <span>{detail.classType === 'B' ? '循环子项（小班次 + 连续天数）' : detail.classType === 'C' ? '轮转子项（按顺序循环）' : '日历明细（逐日指定小班次）'}</span>
              <Space>
                {detail.classType === 'B' ? <Tag color={daySum === Number(detail.ruleCycle || 0) ? 'green' : 'orange'}>天数合计 {daySum} 天 / 循环天数 {detail.ruleCycle ?? 0}</Tag> : null}
                <Button size="small" icon={<PlusOutlined />} disabled={!canUpdate} onClick={addSubRow}>添加子项</Button>
              </Space>
            </div>
            {subs.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无子项，点击“添加子项”" />
            ) : (
              <Table
                size="small"
                rowKey={(_, i) => String(i)}
                pagination={false}
                scroll={{ y: 380 }}
                dataSource={subs}
                columns={[
                  { title: '序号', key: 'seq', width: 60, render: (_, __, i) => i + 1 },
                  ...(detail.classType === 'D'
                    ? [
                        {
                          title: '日期', key: 'date', width: 170,
                          render: (_: any, r: SubEdit, i: number) => (
                            <DatePicker size="small" value={r.worktimeDate ? dayjs(r.worktimeDate) : null} disabled={!canUpdate} onChange={(d) => updateSub(i, { worktimeDate: d ? d.format('YYYY-MM-DD') : undefined })} />
                          ),
                        },
                        {
                          title: '小班次（仅正常班次）', key: 'c', render: (_: any, r: SubEdit, i: number) => (
                            <Select size="small" style={{ width: 260 }} showSearch optionFilterProp="label" value={r.dayClassNo} disabled={!canUpdate} options={normalOptions} onChange={(v) => updateSub(i, { dayClassNo: v })} />
                          ),
                        },
                      ]
                    : [
                        {
                          title: '小班次（仅正常班次）', key: 'c', render: (_: any, r: SubEdit, i: number) => (
                            <Select size="small" style={{ width: 280 }} showSearch optionFilterProp="label" value={r.shiftClassNo} disabled={!canUpdate} options={normalOptions} onChange={(v) => updateSub(i, { shiftClassNo: v })} />
                          ),
                        },
                        ...(detail.classType === 'B'
                          ? [{
                              title: '连续天数', key: 'd', width: 150, render: (_: any, r: SubEdit, i: number) => (
                                <InputNumber size="small" min={1} max={31} precision={0} value={r.shiftDays} disabled={!canUpdate} onChange={(v) => updateSub(i, { shiftDays: Number(v || 1) })} addonAfter="天" />
                              ),
                            }]
                          : []),
                      ]),
                  { title: '子项ID', key: 'id', width: 86, render: (_: any, r: SubEdit) => (r.idKey ? <span className="att-hint">#{r.idKey}</span> : <Tag color="green">新增</Tag>) },
                  {
                    title: '移除', key: 'rm', width: 70, render: (_: any, __: any, i: number) => (
                      <Button type="link" size="small" danger disabled={!canUpdate} onClick={() => { setDirty(true); setSubs((prev) => prev.filter((_, x) => x !== i)); }}>移除</Button>
                    ),
                  },
                ]}
              />
            )}
            <div className="att-hint" style={{ marginTop: 8 }}>
              {detail.classType === 'B' ? '规律班次按“起始日期”开始，每个小班次连续 N 天后切换到下一条；循环天数 = 子项天数合计，由后端自动回填。' : null}
              {detail.classType === 'C' ? '灵活班次：考勤计算时按当日打卡时间与各子班次逐一匹配得分，取得分最高的子班次作为当日班次；子项顺序不代表排班顺序，无法提前预览某天对应的班次。子项小班次不得重复。' : null}
              {detail.classType === 'D' ? '自定义班次按日期逐日指定正常班次；保存为差量（新增/修改/删除），同一日期只能一条；批量按日历排班请点击上方“按日历排班”。' : null}
            </div>
          </div>
        )}
      </Space>
    );
  };

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="班次设置"
        description={'班次分四类：正常班次（A，原子班次）/ 规律班次（B，按天数/月数/月内轮班）/ 灵活班次（C，按当日打卡时间匹配子班次，不能提前预览）/ 自定义班次（D，按日历逐日指定）。\n编号由 CS 既有存储过程 KQ_pd_GetMaxClassNo 生成（A/B/C/D + 5 位序号）；组合班次只能引用正常班次，引用未清零前禁止删除。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void refreshListKeepSelection()} loading={listLoading}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!canCreate} onClick={openCreate}>新建班次</Button>
          </Space>
        }
      />

      <Tabs
        activeKey={type}
        onChange={changeTab}
        items={SHIFT_TYPES.map((t) => ({ key: t.key, label: `${t.label}（${counts[t.key] ?? 0}）` }))}
      />

      <div className="att-split" style={{ gridTemplateColumns: '270px minmax(0, 1fr)' }}>
        <div className="att-panel">
          <div className="att-panel-title">
            <span>{SHIFT_TYPES.find((t) => t.key === type)?.label}列表</span>
            <span className="att-hint">{filteredItems.length} 个</span>
          </div>
          <Input allowClear size="small" prefix={<SearchOutlined />} placeholder="搜索名称或编号" value={keyword} onChange={(e) => setKeyword(e.target.value)} className="att-tree-search" />
          <div className="att-shift-tree">
            {filteredItems.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={listLoading ? '加载中…' : '该类型暂无班次'} />
            ) : (
              <List
                size="small"
                split={false}
                dataSource={filteredItems}
                renderItem={(item) => {
                  const active = item.classNo === selectedNo;
                  return (
                    <List.Item
                      onClick={() => guardDirty(() => void selectShift(item.classNo), '切换班次并放弃未保存修改？')}
                      style={{
                        cursor: 'pointer', borderRadius: 6, padding: '7px 8px', marginBottom: 2,
                        background: active ? 'rgba(47,111,237,0.1)' : undefined,
                        border: active ? '1px solid rgba(47,111,237,0.35)' : '1px solid transparent',
                      }}
                    >
                      <div style={{ minWidth: 0, width: '100%' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontWeight: active ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.className}</span>
                          <span className="att-code">{item.classNo}</span>
                        </div>
                        <div className="att-hint" style={{ marginTop: 2 }}>
                          {item.classType === 'A' ? `${item.subCount} 段次` : item.classType === 'B' ? `${item.subCount} 子项 / ${item.ruleCycle} 天` : item.classType === 'C' ? `${item.subCount} 子项按打卡匹配` : `${item.subCount} 天已排`}
                          {(item.refCount ?? 0) > 0 ? ` · 被引用 ${item.refCount}` : ''}
                        </div>
                      </div>
                    </List.Item>
                  );
                }}
              />
            )}
          </div>
          <div className="att-hint" style={{ marginTop: 8 }}>点击班次加载右侧编辑区；切换前有未保存修改会提示确认。</div>
        </div>

        <div>{renderEditor()}</div>
      </div>

      {/* 新建班次 */}
      <Modal
        title="新建班次"
        open={createOpen}
        onCancel={() => !creating && setCreateOpen(false)}
        onOk={() => void submitCreate()}
        confirmLoading={creating}
        okText="创建"
        destroyOnClose
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="编号由后端调用 KQ_pd_GetMaxClassNo 生成，创建后可在右侧继续维护子项/段次。" />
        <Form form={createForm} layout="vertical">
          <Form.Item name="ClassType" label="班次类型" rules={[{ required: true }]}>
            <Select
              options={SHIFT_TYPES.map((t) => ({
                value: t.key,
                label: `${t.label}（${t.key}）${t.key !== 'A' && normalClasses.length === 0 ? ' · 需先创建正常班次' : ''}`,
              }))}
            />
          </Form.Item>
          <Form.Item name="ClassName" label="班次名称" rules={[{ required: true, whitespace: true, message: '请输入班次名称' }, { max: 20, message: '最多 20 个汉字（varchar(40) 字节长度）' }]}>
            <Input maxLength={20} placeholder="同一类型内不得重名" />
          </Form.Item>
          {createType === 'A' ? (
            <Form.Item name="ClassMark" label="班次记号" rules={[{ required: true, message: '班次记号不能为空' }]} extra="CS 口径：A–L 对应 1–12，新增默认 A(1)">
              <Select options={CLASS_MARK_OPTIONS} style={{ width: '100%' }} />
            </Form.Item>
          ) : null}
          {createType === 'B' || createType === 'C' ? (
            <>
              {createType === 'B' ? (
                <Form.Item name="StartDate" label="循环起始日期" rules={[{ required: true, message: '请选择起始日期' }]}>
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              ) : null}
              <div style={{ display: 'grid', gridTemplateColumns: createType === 'B' ? '2fr 1fr' : '1fr', gap: 12 }}>
                <Form.Item name="ShiftClassNo" label="首条子项：小班次（仅正常班次）" rules={[{ required: true, message: '请选择正常班次' }]}>
                  <Select showSearch optionFilterProp="label" options={normalOptions} placeholder={normalClasses.length === 0 ? '请先创建正常班次' : '选择小班次'} />
                </Form.Item>
                {createType === 'B' ? (
                  <Form.Item name="ShiftDays" label="连续天数" rules={[{ required: true, message: '请输入天数' }]}>
                    <InputNumber min={1} max={31} precision={0} style={{ width: '100%' }} addonAfter="天" />
                  </Form.Item>
                ) : null}
              </div>
            </>
          ) : null}
          {createType === 'D' ? (
            <Alert type="warning" showIcon message="自定义班次创建后日历为空" description="创建成功后点击右侧“按日历排班”，选择起始日期并在 31 天网格中逐日指定正常班次。" />
          ) : null}
          {createType !== 'A' && normalClasses.length === 0 ? <Alert type="error" showIcon style={{ marginTop: 10 }} message="必须先存在至少一个正常班次（A 类），才能创建组合班次" /> : null}
        </Form>
      </Modal>

      {/* 预览 */}
      <Modal title={`31 天班次预览${preview ? ` · ${preview.classNo} ${preview.className}` : ''}`} open={previewOpen} width={900} footer={<Button onClick={() => setPreviewOpen(false)}>关闭</Button>} onCancel={() => setPreviewOpen(false)}>
        {previewLoading || !preview ? (
          <div style={{ padding: 40, textAlign: 'center' }}><Spin /></div>
        ) : (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Alert
              type={preview.classType === 'C' ? 'warning' : 'info'}
              showIcon
              message={`${preview.typeName}；起始日 ${preview.startDate}，共 ${preview.days} 天`}
              description={preview.classType === 'B' ? '按“起始日期 + 子项天数”和轮班模式循环推算，不受编辑区未保存内容影响（预览的是已保存版本）。' : preview.classType === 'C' ? '灵活班次按当日打卡时间与子班次逐一匹配得分取最佳，取决于实际打卡时间，无法提前预览某天对应的班次；下方列出的是可选子班次，并非每日排班结果。' : preview.classType === 'D' ? '直接读取已保存的日历明细；未指定日期显示“未排班”。' : '正常班次每天重复。'}
            />
            {preview.classType === 'C' ? (
              <div className="att-hint" style={{ marginBottom: 6 }}>
                可选子班次：{(preview.subClasses || []).map((sc: any) => `${sc.classNo} ${sc.className}`).join('、') || '未设置'}
              </div>
            ) : null}
            {preview.classType === 'C' ? (
              <div className="att-panel" style={{ padding: 16 }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>灵活班次不提供逐日班次预览</div>
                <div className="att-hint">
                  灵活班次没有“起始日 + 轮转”规则，某天到底使用哪个子班次完全由当天的打卡时间决定：考勤计算时会把当天刷卡记录与每个子班次的各段次逐一匹配打分，取得分最高的子班次。
                  因此无法在事前预览“某一天对应哪个班次”，只能维护好可选子班次，等实际打卡后由计算逻辑匹配。
                </div>
              </div>
            ) : (
              <div className="att-shift-preview-grid">
                {(preview.items || []).map((it: any) => (
                  <div key={it.date} className={`att-shift-preview-day ${it.classNo ? '' : 'is-off'}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <b>{it.date}</b>
                      <span className="att-hint">{it.weekday}</span>
                    </div>
                    <div style={{ color: it.classNo ? '#2f6fed' : '#999', fontWeight: 600 }}>{it.className}</div>
                    {(it.sections || []).filter((s: any) => s.used).map((s: any) => (
                      <div key={s.index} className="att-hint">第{s.index}段 {s.inTime}–{s.outTime}</div>
                    ))}
                    {it.classNo && (it.sections || []).filter((s: any) => s.used).length === 0 ? <span className="att-hint">未设置段次</span> : null}
                  </div>
                ))}
              </div>
            )}
          </Space>
        )}
      </Modal>

      {/* 删除确认 */}
      <Modal
        title={`删除班次 · ${selectedNo || ''} ${detail?.className || ''}`}
        open={deleteOpen}
        onCancel={() => !deleting && setDeleteOpen(false)}
        onOk={() => void removeShift()}
        okText="确认删除"
        okButtonProps={{ danger: true, disabled: deleteInput.trim().toUpperCase() !== (selectedNo || '').toUpperCase() }}
        confirmLoading={deleting}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="删除前已完成四表引用检查：当前无人员、无规律/灵活子项、无自定义日历引用"
            description="删除会同时移除该班次的段次/子项；历史排班与考勤结果不会被删除，但之后无法再按已删班次计算。操作写入 BS_OperLog。"
          />
          <div>
            请输入班次编号 <b>{selectedNo}</b> 以确认：
            <Input style={{ marginTop: 6 }} value={deleteInput} onChange={(e) => setDeleteInput(e.target.value)} placeholder="输入班次编号" onPressEnter={() => void removeShift()} />
          </div>
        </Space>
      </Modal>
    </div>
  );
}

export default function ShiftsPage() {
  return (
    <AttendanceGuard>
      <ShiftsContent />
    </AttendanceGuard>
  );
}
