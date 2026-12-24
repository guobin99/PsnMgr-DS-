import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CalendarOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SyncOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { attendanceApi, isBizError } from '@/services/attendance';
import { AttendanceGuard, AttendancePageHeader, errText, toDateText, weekdayName } from './shared';

type Cyclic = { holidayDate: string; holidayName: string; yearRefCount: number };
type DraftCell = { type: 0 | 1 };
type ImportRow = { date: string; name: string; type: string };

const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const WEEK_HEAD = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseCsv(text: string): ImportRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows: ImportRow[] = [];
  lines.forEach((line, idx) => {
    const cols = line.split(/[,，\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (idx === 0 && /日期|date/i.test(cols[0] || '')) return;
    if (cols.length === 0) return;
    rows.push({ date: cols[0] || '', name: cols[1] || '', type: cols[2] || '' });
  });
  return rows;
}

function defaultName(cyclic: Cyclic[], date: string, type: 0 | 1): string {
  if (type === 1) return '调休上班';
  const mmdd = date.slice(5, 10);
  return cyclic.find((c) => c.holidayDate === mmdd)?.holidayName || '节假日';
}

function HolidaysContent() {
  const { message, modal } = App.useApp();
  const thisYear = new Date().getFullYear();
  const [tab, setTab] = useState('cyclic');

  /* ---- 循环法定假 ---- */
  const [cyclic, setCyclic] = useState<Cyclic[]>([]);
  const [syncToCs, setSyncToCs] = useState(false);
  const [cyclicLoading, setCyclicLoading] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editMode, setEditMode] = useState<'create' | 'edit'>('create');
  const [editOriginal, setEditOriginal] = useState<Cyclic | null>(null);
  const [cyclicSaving, setCyclicSaving] = useState(false);
  const [cyclicForm] = Form.useForm();

  /* ---- 年度节假日 ---- */
  const [year, setYear] = useState(thisYear);
  const [yearInput, setYearInput] = useState(thisYear);
  const [yearLoading, setYearLoading] = useState(false);
  const [yearItems, setYearItems] = useState<any[]>([]);
  const [yearSummary, setYearSummary] = useState<any>(null);
  const [draft, setDraft] = useState<Record<string, DraftCell>>({});
  const [savedDraft, setSavedDraft] = useState<Record<string, DraftCell>>({});
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [yearSaving, setYearSaving] = useState(false);
  const [rangeStart, setRangeStart] = useState<Dayjs | null>(null);
  const [rangeEnd, setRangeEnd] = useState<Dayjs | null>(null);
  const [importRows, setImportRows] = useState<ImportRow[] | null>(null);
  const [importResult, setImportResult] = useState<any>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadCyclic = useCallback(async () => {
    setCyclicLoading(true);
    try {
      const res = await attendanceApi.holidays.cyclic();
      setCyclic((res.items || []) as Cyclic[]);
      setSyncToCs(Boolean(res.syncToCs));
    } catch (e) {
      message.error(errText(e, '加载循环法定假失败'));
    } finally {
      setCyclicLoading(false);
    }
  }, [message]);

  const loadYear = useCallback(async (y: number) => {
    setYearLoading(true);
    try {
      const res = await attendanceApi.holidays.year(y);
      setYearItems(res.items || []);
      setYearSummary(res.summary || null);
      setSyncToCs(Boolean(res.syncToCs));
      const next: Record<string, DraftCell> = {};
      (res.items || []).forEach((it: any) => {
        next[it.holidayDate] = { type: it.dayType === 1 ? 1 : 0 };
      });
      setDraft(next);
      setSavedDraft(JSON.parse(JSON.stringify(next)));
    } catch (e) {
      message.error(errText(e, '加载年度节假日失败'));
    } finally {
      setYearLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadCyclic();
    void loadYear(thisYear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reloadAll = async () => {
    await loadCyclic();
    await loadYear(year);
  };

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(savedDraft), [draft, savedDraft]);
  const draftDates = useMemo(() => Object.keys(draft).sort(), [draft]);

  /* ==================== 循环假操作 ==================== */

  const openCreateCyclic = () => {
    setEditMode('create');
    setEditOriginal(null);
    cyclicForm.resetFields();
    cyclicForm.setFieldsValue({ holidayDate: '', holidayName: '' });
    setEditOpen(true);
  };

  const openEditCyclic = (row: Cyclic) => {
    setEditMode('edit');
    setEditOriginal(row);
    cyclicForm.setFieldsValue({ holidayDate: row.holidayDate, holidayName: row.holidayName });
    setEditOpen(true);
  };

  const submitCyclic = async () => {
    const values = await cyclicForm.validateFields();
    setCyclicSaving(true);
    try {
      if (editMode === 'create') {
        await attendanceApi.holidays.create({ HolidayDate: values.holidayDate.trim(), HolidayName: values.holidayName.trim() });
        message.success('循环法定假已新增（每年重复生效）');
      } else if (editOriginal) {
        await attendanceApi.holidays.update(editOriginal.holidayDate, { HolidayName: values.holidayName.trim() });
        message.success('循环法定假名称已更新');
      }
      setEditOpen(false);
      await loadCyclic();
    } catch (e) {
      message.error(errText(e, '保存循环法定假失败'));
    } finally {
      setCyclicSaving(false);
    }
  };

  const removeCyclic = async (row: Cyclic, confirmed = false) => {
    try {
      await attendanceApi.holidays.remove(row.holidayDate, confirmed);
      message.success(`循环法定假 ${row.holidayDate} 已删除`);
      await loadCyclic();
    } catch (e) {
      if (isBizError(e, '40941') && !confirmed) {
        modal.confirm({
          title: `循环法定假 ${row.holidayDate} 已被年度节假日引用`,
          content: `${errText(e)} 删除后次年该日不再放假。`,
          okText: '仍然删除',
          okButtonProps: { danger: true },
          cancelText: '取消',
          onOk: () => removeCyclic(row, true),
        });
        return;
      }
      message.error(errText(e, '删除循环法定假失败'));
    }
  };

  /* ==================== 年度维护 ==================== */

  const changeYear = (next: number) => {
    const y = Math.min(2100, Math.max(2000, Math.floor(next || thisYear)));
    const go = () => {
      setYear(y);
      setYearInput(y);
      setRangeStart(null);
      setRangeEnd(null);
      void loadYear(y);
    };
    if (dirty) {
      modal.confirm({ title: '放弃未保存的年度修改？', content: `切换到 ${y} 年后，当前未保存的草稿将丢失。`, okText: '放弃并切换', onOk: go });
    } else go();
  };

  const cycleDate = (date: string) => {
    setDraft((prev) => {
      const next = { ...prev };
      const cur = next[date];
      if (!cur) next[date] = { type: 0 };
      else if (cur.type === 0) next[date] = { type: 1 };
      else delete next[date];
      return next;
    });
  };

  const applyRange = (type: 'holiday' | 'workday' | 'clear') => {
    if (!rangeStart || !rangeEnd) {
      message.warning('请先选择起止日期');
      return;
    }
    const a = rangeStart.format('YYYY-MM-DD');
    const b = rangeEnd.format('YYYY-MM-DD');
    if (a > b) {
      message.warning('起始日期不能晚于结束日期');
      return;
    }
    if (!a.startsWith(`${year}-`) || !b.startsWith(`${year}-`)) {
      message.warning(`起止日期必须落在 ${year} 年内`);
      return;
    }
    setDraft((prev) => {
      const next = { ...prev };
      let cur = new Date(`${a}T00:00:00`);
      const end = new Date(`${b}T00:00:00`);
      while (cur <= end) {
        const key = toDateText(cur);
        if (type === 'clear') delete next[key];
        else next[key] = { type: type === 'holiday' ? 0 : 1 };
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
      }
      return next;
    });
    message.success(`已${type === 'clear' ? '清除' : type === 'holiday' ? '设为放假' : '设为调休上班'}：${a} ~ ${b}`);
  };

  const generateFromCyclic = () => {
    if (cyclic.length === 0) {
      message.warning('循环法定假为空，无法生成');
      return;
    }
    const apply = () => {
      const next: Record<string, DraftCell> = {};
      cyclic.forEach((c) => {
        const date = `${year}-${c.holidayDate}`;
        const d = new Date(`${date}T00:00:00`);
        if (!Number.isNaN(d.getTime()) && d.getFullYear() === year) next[date] = { type: 0 };
      });
      setDraft(next);
      message.success(`已按 ${year} 年展开循环法定假 ${Object.keys(next).length} 条（仅覆盖当前草稿，点击“保存年度”后入库）`);
    };
    if (Object.keys(draft).length > 0) {
      modal.confirm({ title: `用循环法定假重新生成 ${year} 年草稿？`, content: '当前年份草稿（含已手工设置的调休上班）将被循环假展开结果整体替换；需点击“保存年度”才会写入数据库。', okText: '重新生成', onOk: apply });
    } else apply();
  };

  const buildRows = (source: Record<string, DraftCell>): Array<{ HolidayDate: string; HolidayName: string; DayType: string }> =>
    Object.keys(source)
      .sort()
      .map((date) => ({ HolidayDate: date, HolidayName: defaultName(cyclic, date, source[date].type), DayType: String(source[date].type) }));

  const saveYearDraft = async () => {
    if (Object.keys(draft).length === 0) {
      message.warning('全年没有任何日期，无法保存空年度；请至少保留放假或调休上班日期');
      return;
    }
    setYearSaving(true);
    try {
      const rows = buildRows(draft);
      const dry = await attendanceApi.holidays.importYear(year, { DryRun: true, Rows: rows });
      if (!dry.canImport) {
        modal.error({
          title: '保存前校验未通过',
          width: 620,
          content: (
            <div>
              <p>{dry.message}</p>
              <ul style={{ maxHeight: 220, overflow: 'auto', paddingLeft: 18 }}>
                {(dry.rows || []).filter((r: any) => !r.valid).map((r: any) => (
                  <li key={r.row}>第 {r.row} 行 {r.holidayDate}：{r.error}</li>
                ))}
              </ul>
            </div>
          ),
        });
        return;
      }
      modal.confirm({
        title: `保存 ${year} 年年度节假日？`,
        width: 560,
        content: (
          <div>
            <p>共 <b>{rows.length}</b> 条：放假 <b>{rows.filter((r) => r.DayType === '0').length}</b> 天，调休上班 <b>{rows.filter((r) => r.DayType === '1').length}</b> 天。</p>
            <p>保存会先清空并整批替换 {year} 年年度记录（不会影响其他年份，也不会自动改写 CS 的循环假 KQ_Holiday）。</p>
            <p className="att-hint">当前“同步到 CS 循环假”开关：<b>{syncToCs ? '开启' : '关闭'}</b>（配置 Kq.Holiday.SyncToCs）。</p>
          </div>
        ),
        okText: '确认保存',
        onOk: async () => {
          const res = await attendanceApi.holidays.importYear(year, { DryRun: false, Rows: rows, Source: 2, Replace: true });
          message.success(res.message || `已保存 ${year} 年年度节假日`);
          await loadYear(year);
        },
      });
    } catch (e) {
      message.error(errText(e, '保存年度节假日失败'));
    } finally {
      setYearSaving(false);
    }
  };

  /* ==================== CSV 导入 / 导出 ==================== */

  const triggerImport = () => {
    if (fileRef.current) {
      fileRef.current.value = '';
      fileRef.current.click();
    }
  };

  const onPickFile = async (file: File) => {
    setImportFileName(file.name);
    const text = await file.text();
    const rows = parseCsv(text);
    if (rows.length === 0) {
      message.warning('文件中没有可识别的数据行（模板列：日期,名称,类型）');
      return;
    }
    setImportBusy(true);
    try {
      const res = await attendanceApi.holidays.importYear(year, {
        DryRun: true,
        Rows: rows.map((r) => ({ HolidayDate: r.date, HolidayName: r.name, DayType: r.type })),
      });
      setImportRows(rows);
      setImportResult(res);
    } catch (e) {
      message.error(errText(e, '导入预校验失败'));
    } finally {
      setImportBusy(false);
    }
  };

  const confirmImport = async () => {
    if (!importRows) return;
    setImportBusy(true);
    try {
      const res = await attendanceApi.holidays.importYear(year, {
        DryRun: false,
        Source: 3,
        Replace: true,
        Rows: importRows.map((r) => ({ HolidayDate: r.date, HolidayName: r.name, DayType: r.type })),
      });
      message.success(res.message || `已导入 ${year} 年年度节假日`);
      setImportRows(null);
      setImportResult(null);
      await loadYear(year);
    } catch (e) {
      message.error(errText(e, '导入年度节假日失败'));
    } finally {
      setImportBusy(false);
    }
  };

  const exportCsv = () => {
    const rows = buildRows(dirty ? draft : Object.fromEntries(yearItems.map((it: any) => [it.holidayDate, { type: it.dayType === 1 ? 1 : 0 } as DraftCell])));
    const lines = ['日期,名称,类型', ...rows.map((r) => `${r.HolidayDate},${r.HolidayName},${r.DayType === '0' ? '放假' : '上班'}`)];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `年度节假日_${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ==================== 渲染 ==================== */

  const cyclicColumns: ColumnsType<Cyclic> = [
    { title: '日期（每年重复）', dataIndex: 'holidayDate', width: 150, render: (v) => <span className="att-code" style={{ fontSize: 13 }}>{v}</span> },
    { title: '假日名称', dataIndex: 'holidayName' },
    {
      title: '年度表引用',
      dataIndex: 'yearRefCount',
      width: 120,
      render: (v) => (v > 0 ? <Tag color="blue">{v} 条年度记录</Tag> : <span className="att-hint">未引用</span>),
    },
    {
      title: '操作',
      key: 'op',
      width: 170,
      render: (_, row) => (
        <Space size={0}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEditCyclic(row)}>改名称</Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => void removeCyclic(row)}>删除</Button>
        </Space>
      ),
    },
  ];

  const listColumns: ColumnsType<{ date: string; type: 0 | 1; name: string; weekday: string }> = [
    { title: '日期', dataIndex: 'date', width: 130 },
    { title: '星期', dataIndex: 'weekday', width: 80 },
    { title: '类型', dataIndex: 'type', width: 110, render: (v) => (v === 0 ? <Tag color="red">放假</Tag> : <Tag color="blue">调休上班</Tag>) },
    { title: '名称', dataIndex: 'name' },
    {
      title: '操作',
      key: 'op',
      width: 120,
      render: (_, row) => (
        <Button type="link" size="small" danger onClick={() => setDraft((prev) => { const n = { ...prev }; delete n[row.date]; return n; })}>清除该日</Button>
      ),
    },
  ];

  const renderMonth = (month: number) => {
    const first = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7; // 周一为一周第一天
    const cells: Array<{ date?: string; day?: number }> = [];
    for (let i = 0; i < offset; i += 1) cells.push({});
    for (let d = 1; d <= daysInMonth; d += 1) cells.push({ day: d, date: `${year}-${pad2(month + 1)}-${pad2(d)}` });
    while (cells.length % 7 !== 0) cells.push({});
    const todayText = toDateText(new Date());
    return (
      <div className="att-month" key={month}>
        <div className="att-month-title">
          <span>{MONTH_NAMES[month]} · {year}</span>
          <span className="att-hint">
            {cells.filter((c) => c.date && draft[c.date]?.type === 0).length} 假 / {cells.filter((c) => c.date && draft[c.date]?.type === 1).length} 班
          </span>
        </div>
        <div className="att-month-weeks">
          {WEEK_HEAD.map((w) => <span key={w}>{w}</span>)}
        </div>
        <div className="att-month-days">
          {cells.map((c, idx) => {
            if (!c.date) return <div key={`e-${idx}`} className="att-month-day is-empty" />;
            const cell = draft[c.date];
            const dt = new Date(`${c.date}T00:00:00`);
            const weekend = dt.getDay() === 0 || dt.getDay() === 6;
            const cls = ['att-month-day'];
            if (cell?.type === 0) cls.push('is-holiday');
            if (cell?.type === 1) cls.push('is-workday');
            if (weekend) cls.push('is-weekend');
            if (c.date === todayText) cls.push('is-today');
            return (
              <Tooltip key={c.date} title={`${c.date} ${weekdayName(c.date)} · ${cell ? (cell.type === 0 ? '放假' : '调休上班') : '未设置'}（点击循环切换：未设→放假→上班→未设）`}>
                <div className={cls.join(' ')} onClick={() => cycleDate(c.date!)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') cycleDate(c.date!); }}>
                  {c.day}
                </div>
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  };

  const yearTab = (
    <Spin spinning={yearLoading}>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          message={`年度节假日按年维护，优先于循环法定假；CS 桌面端只读取 KQ_Holiday 循环假，当前“同步回写循环假”开关：${syncToCs ? '已开启（仅新增放假日，不改名不删除）' : '关闭（默认）'}。`}
          description="在此保存年度节假日不会自动回写 CS 的 KQ_Holiday；如需 CS 与 BS 结果一致，请让管理员在 BS_SysConfig 设置 Kq.Holiday.SyncToCs=1。"
        />
        <div className="att-card">
          <div className="att-toolbar">
            <div className="att-toolbar-left">
              <span>年份</span>
              <InputNumber min={2000} max={2100} precision={0} value={yearInput} onChange={(v) => setYearInput(Number(v || thisYear))} style={{ width: 100 }} />
              <Button type="primary" onClick={() => changeYear(yearInput)}>切换年份</Button>
              <Button icon={<SyncOutlined />} onClick={generateFromCyclic}>从循环法定假生成</Button>
              <Button icon={<UploadOutlined />} loading={importBusy} onClick={triggerImport}>导入 CSV</Button>
              <Button icon={<DownloadOutlined />} onClick={exportCsv}>导出 CSV</Button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onPickFile(f);
                }}
              />
            </div>
            <div className="att-toolbar-right">
              <Segmented value={viewMode} onChange={(v) => setViewMode(v as 'calendar' | 'list')} options={[{ value: 'calendar', label: <span><CalendarOutlined /> 月历视图</span> }, { value: 'list', label: '列表视图' }]} />
              <Button type="primary" icon={<SaveOutlined />} loading={yearSaving} disabled={!dirty} onClick={() => void saveYearDraft()}>保存年度{dirty ? ' *' : ''}</Button>
              <Button icon={<ReloadOutlined />} onClick={() => void loadYear(year)}>刷新</Button>
            </div>
          </div>
          <div className="att-cal-tools" style={{ marginTop: 12 }}>
            <span className="att-hint">批量设置：</span>
            <DatePicker value={rangeStart} onChange={setRangeStart} placeholder="起始日期" />
            <span>~</span>
            <DatePicker value={rangeEnd} onChange={setRangeEnd} placeholder="结束日期" />
            <Button size="small" onClick={() => applyRange('holiday')}>设为放假</Button>
            <Button size="small" onClick={() => applyRange('workday')}>设为调休上班</Button>
            <Button size="small" danger onClick={() => applyRange('clear')}>清除区间</Button>
            <span className="att-hint">点击日期循环切换：未设 → 放假（红）→ 调休上班（蓝）→ 未设；草稿修改后需点击“保存年度”。</span>
          </div>
        </div>

        {viewMode === 'calendar' ? (
          <div className="att-year-grid">
            {Array.from({ length: 12 }, (_, m) => renderMonth(m))}
          </div>
        ) : (
          <div className="att-card">
            <Table
              rowKey="date"
              size="small"
              pagination={{ pageSize: 20, showSizeChanger: false }}
              dataSource={draftDates.map((date) => ({ date, weekday: weekdayName(date), type: draft[date].type, name: defaultName(cyclic, date, draft[date].type) }))}
              columns={listColumns}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`尚未维护 ${year} 年节假日，可点击“从循环法定假生成”或直接在月历中点击日期`} /> }}
            />
          </div>
        )}

        <div className="att-card">
          <div className="att-toolbar">
            <div className="att-toolbar-left">
              <b>已保存的 {year} 年记录</b>
              <Tag color="red">放假 {yearSummary?.holidayCount ?? 0} 天</Tag>
              <Tag color="blue">调休上班 {yearSummary?.workdayCount ?? 0} 天</Tag>
              {dirty ? <Tag color="orange">草稿有未保存修改</Tag> : <Tag color="green">已同步</Tag>}
            </div>
          </div>
          <Table
            style={{ marginTop: 10 }}
            rowKey="holidayDate"
            size="small"
            pagination={{ pageSize: 8, showSizeChanger: false }}
            dataSource={yearItems}
            locale={{ emptyText: `尚未维护 ${year} 年年度节假日` }}
            columns={[
              { title: '日期', dataIndex: 'holidayDate', width: 120 },
              { title: '星期', key: 'week', width: 70, render: (_, r) => weekdayName(r.holidayDate) },
              { title: '类型', dataIndex: 'dayType', width: 100, render: (v) => (v === 0 ? <Tag color="red">放假</Tag> : <Tag color="blue">调休上班</Tag>) },
              { title: '名称', dataIndex: 'holidayName' },
              { title: '来源', dataIndex: 'sourceText', width: 100 },
              { title: '更新时间', dataIndex: 'updateDate', width: 160 },
            ]}
          />
        </div>
      </Space>
    </Spin>
  );

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="法定假定义"
        description={'循环法定假（KQ_Holiday，MM-DD 每年重复）对齐 CS 现有口径；年度节假日（BS_KqHolidayYear）按年区分放假与调休上班。\n两者并存时 BS 优先读年度表；年度表为空时回退循环假。'}
        extra={<Button icon={<ReloadOutlined />} onClick={() => void reloadAll()}>刷新</Button>}
      />

      <Tabs
        activeKey={tab}
        onChange={(k) => {
          setTab(k);
          if (k === 'cyclic') void loadCyclic();
          else void loadYear(year);
        }}
        items={[
          {
            key: 'cyclic',
            label: `循环法定假（${cyclic.length}）`,
            children: (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <Alert
                  type="info"
                  showIcon
                  message="每年重复生效的法定假（MM-DD）"
                  description="CS 初始数据为 01-01、05-01、05-02、05-03、10-02、10-03、10-04（没有 10-01）；BS 不自动补齐，避免改变现场既有计算结果。"
                />
                <div className="att-card">
                  <div className="att-toolbar" style={{ marginBottom: 10 }}>
                    <span className="att-hint">共 {cyclic.length} 条；名称最长 10 个汉字（Holiday_Name varchar(20)）</span>
                    <Button type="primary" icon={<PlusOutlined />} onClick={openCreateCyclic}>新增循环法定假</Button>
                  </div>
                  <Table<Cyclic>
                    rowKey="holidayDate"
                    size="middle"
                    loading={cyclicLoading}
                    dataSource={cyclic}
                    columns={cyclicColumns}
                    pagination={false}
                    locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未维护循环法定假" /> }}
                  />
                </div>
              </Space>
            ),
          },
          { key: 'year', label: `年度节假日（${year}）`, children: yearTab },
        ]}
      />

      <Modal
        title={editMode === 'create' ? '新增循环法定假' : `修改循环法定假 · ${editOriginal?.holidayDate || ''}`}
        open={editOpen}
        onCancel={() => !cyclicSaving && setEditOpen(false)}
        onOk={() => void submitCyclic()}
        confirmLoading={cyclicSaving}
        okText="保存"
        destroyOnClose
      >
        <Form form={cyclicForm} layout="vertical">
          <Form.Item
            name="holidayDate"
            label="日期（MM-DD）"
            rules={[
              { required: true, message: '请输入日期' },
              { pattern: /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, message: '格式应为 MM-DD，如 05-01' },
              {
                validator: (_, v) => {
                  const m = /^(\d{2})-(\d{2})$/.exec(String(v || ''));
                  if (!m) return Promise.resolve();
                  const mo = Number(m[1]); const d = Number(m[2]);
                  const max = new Date(2000, mo, 0).getDate();
                  return d > max ? Promise.reject(new Error(`${mo} 月最多 ${max} 天`)) : Promise.resolve();
                },
              },
            ]}
            extra="格式 MM-DD；按闰年校验（允许 02-29），每年重复生效；与已有日期重复会被拒绝"
          >
            <Input placeholder="如 05-01" maxLength={5} disabled={editMode === 'edit'} />
          </Form.Item>
          <Form.Item name="holidayName" label="假日名称" rules={[{ required: true, whitespace: true, message: '请输入假日名称' }, { max: 10, message: '最多 10 个汉字' }]} extra="CS 字段 Holiday_Name 为 varchar(20)，最多 10 个汉字">
            <Input placeholder="如 劳动节" maxLength={10} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`导入预校验 · ${year} 年 · ${importFileName}`}
        open={Boolean(importResult)}
        width={760}
        onCancel={() => { if (!importBusy) { setImportRows(null); setImportResult(null); } }}
        footer={
          <Space>
            <Button disabled={importBusy} onClick={() => { setImportRows(null); setImportResult(null); }}>取消</Button>
            <Button type="primary" loading={importBusy} disabled={!importResult?.canImport} onClick={() => void confirmImport()}>
              确认导入并替换 {year} 年
            </Button>
          </Space>
        }
      >
        {importResult ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Alert
              type={importResult.canImport ? 'success' : 'error'}
              showIcon
              message={importResult.canImport ? `预校验通过，共 ${importResult.total} 行` : `发现 ${importResult.invalidCount} 行错误，整批不会入库`}
              description={importResult.canImport ? '确认后将整批替换该年度记录（同一年份原有记录会被删除），不会影响其他年份。' : '请修正文件后重新选择文件；错误行已在下表标出。'}
            />
            <Table<any>
              size="small"
              rowKey="row"
              pagination={{ pageSize: 10, showSizeChanger: false }}
              dataSource={importResult.rows || []}
              columns={[
                { title: '行号', dataIndex: 'row', width: 64 },
                { title: '日期', dataIndex: 'holidayDate', width: 120 },
                { title: '名称', dataIndex: 'holidayName', width: 150 },
                { title: '类型', dataIndex: 'dayTypeText', width: 90, render: (v, r) => (r.valid ? <Tag color={r.dayType === 0 ? 'red' : 'blue'}>{v}</Tag> : v) },
                { title: '校验', dataIndex: 'valid', width: 80, render: (v) => (v ? <Tag color="green">通过</Tag> : <Tag color="red">错误</Tag>) },
                { title: '说明', dataIndex: 'error', render: (v) => v || '—' },
              ]}
            />
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}

export default function HolidaysPage() {
  return (
    <AttendanceGuard>
      <HolidaysContent />
    </AttendanceGuard>
  );
}
