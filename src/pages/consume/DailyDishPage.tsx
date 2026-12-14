import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Dropdown,
  Empty,
  Form,
  Input,
  Modal,
  Popover,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  HolderOutlined,
  MinusOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  UpOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { ConsumeAreaRow, ConsumeDishCell, ConsumeDishMatrix, ConsumeWareRow } from '@/types/consume';
import {
  clearDishCell,
  copyDishPlan,
  dedupeDishPlan,
  fetchAreaOptions,
  fetchDishMatrix,
  fetchWares,
  saveDishCell,
} from '@/services/consume';
import { ConsumeHint, ConsumePageHeader, WEEK_NAMES, intText, money } from './shared';

/** 无食堂归属的菜单：Area_No 为空，表示“全部食堂通用”，与 CS 口径一致 */
const COMMON_AREA = '';
const WARE_PAGE_SIZE = 500;
const CELL_LIMIT = 200;

type ViewMode = 'list' | 'schedule' | 'reverse';
type CellTone = 'is-empty' | 'is-normal' | 'has-disabled' | 'has-duplicate';
type CellCoord = { weekNo: number; repastNo: string };

interface ReverseRow {
  wareId: number;
  wareName: string;
  wareNo: string;
  typeName: string;
  total: number;
  days: Record<number, { repasts: string[]; count: number }>;
  disabled: boolean;
  duplicated: boolean;
}

const TYPE_COLORS = ['#1677ff', '#13a8a8', '#d46b08', '#722ed1', '#eb2f96', '#389e0d', '#fa541c', '#08979c'];

function typeColor(name?: string | null) {
  if (!name) return '#bfbfbf';
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return TYPE_COLORS[hash % TYPE_COLORS.length];
}

function shortRepast(name: string) {
  return name.replace(/餐$/, '').slice(0, 2);
}

function cellTone(cell: ConsumeDishCell): CellTone {
  if (cell.empty) return 'is-empty';
  if (cell.items.some((item) => item.duplicated)) return 'has-duplicate';
  if (cell.items.some((item) => !item.enabled)) return 'has-disabled';
  return 'is-normal';
}

function DishCellPreview({
  cell,
  highlightWareId,
}: {
  cell: ConsumeDishCell;
  highlightWareId: number | null;
}) {
  return (
    <div className="consume-dish-preview">
      <div className="consume-dish-preview-head">
        {cell.repastName ?? cell.repastNo} · 共 {cell.count} 个
      </div>
      <div className="consume-dish-preview-list">
        {cell.items.map((item) => (
          <div
            key={`${item.wareId}-${item.idKey}`}
            className={
              'consume-dish-preview-row' +
              (!item.enabled ? ' is-disabled' : '') +
              (highlightWareId === item.wareId ? ' is-highlight' : '')
            }
          >
            <span className="consume-muted">{item.wareNo ?? '-'}</span>
            <span className="consume-dish-preview-name">{item.wareName ?? `菜品 ${item.wareId}`}</span>
            <span className="consume-dish-preview-price">{money(item.price)}</span>
            {!item.enabled ? <Tag bordered={false} color="default">停用</Tag> : null}
            {item.duplicated ? <Tag bordered={false} color="error">重复</Tag> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 900204 每日菜品。
 *
 * 排布维度是「食堂 + 星期 + 餐别」，一周七天一次看全，点格子编辑。
 * 单元格保存是「全量替换」语义：提交的菜品集合就是该格最终结果，
 * 后端在事务内用 UPDLOCK,HOLDLOCK 先锁后比对，避免两人同时编辑互相覆盖。
 *
 * 编辑器采用穿梭式：左侧按类别/关键字筛选菜品库，右侧为已选清单，支持勾选批量增删、
 * 扫码/粘贴编号添加、拖拽整理顺序。注意终端售卖清单按 Ware_ID 排序，
 * 拖拽顺序仅用于编辑核对，不会改变终端展示顺序。
 */
export default function ConsumeDailyDishPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canUpdate = has('consume:dailyDish:update');

  const [areas, setAreas] = useState<ConsumeAreaRow[]>([]);
  const [areaNo, setAreaNo] = useState<string>(COMMON_AREA);
  const [weekDate, setWeekDate] = useState<Dayjs>(dayjs());
  const [matrix, setMatrix] = useState<Record<number, ConsumeDishMatrix>>({});
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [highlightWareId, setHighlightWareId] = useState<number | null>(null);
  const [hoverCell, setHoverCell] = useState<CellCoord | null>(null);
  const [focusCell, setFocusCell] = useState<CellCoord | null>(null);

  const [wares, setWares] = useState<ConsumeWareRow[]>([]);
  const [wareLoading, setWareLoading] = useState(false);

  const [cellOpen, setCellOpen] = useState(false);
  const [cellCtx, setCellCtx] = useState<{ weekNo: number; repastNo: string; repastName: string } | null>(null);
  const [cellWares, setCellWares] = useState<number[]>([]);
  const [cellSaving, setCellSaving] = useState(false);
  const [leftChecked, setLeftChecked] = useState<number[]>([]);
  const [rightChecked, setRightChecked] = useState<number[]>([]);
  const [pickerKeyword, setPickerKeyword] = useState('');
  const [pickerType, setPickerType] = useState<string | undefined>(undefined);
  const [scanText, setScanText] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const dragIndexRef = useRef<number | null>(null);

  const [copyOpen, setCopyOpen] = useState(false);
  const [copyForm] = Form.useForm();
  const [copySaving, setCopySaving] = useState(false);

  const [dedupeOpen, setDedupeOpen] = useState(false);

  const [quickCtx, setQuickCtx] = useState<{ weekNo: number; repastNo: string; repastName: string } | null>(null);
  const [quickMode, setQuickMode] = useState<'days' | 'repasts'>('days');
  const [quickDays, setQuickDays] = useState<number[]>([]);
  const [quickRepasts, setQuickRepasts] = useState<string[]>([]);
  const [quickOverwrite, setQuickOverwrite] = useState(true);
  const [quickSaving, setQuickSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const date = weekDate.format('YYYY-MM-DD');
      const results = await Promise.all(
        WEEK_NAMES.map((_, index) =>
          fetchDishMatrix({ areaNo: areaNo || undefined, weekNo: index + 1, date }),
        ),
      );
      const next: Record<number, ConsumeDishMatrix> = {};
      results.forEach((item, index) => {
        next[index + 1] = item;
      });
      setMatrix(next);
      const hints: string[] = [];
      const duplicate = results.some((item) => item.duplicateHint);
      const disabled = results.reduce((sum, item) => sum + (item.disabledCount ?? 0), 0);
      if (duplicate) hints.push('存在重复排布（同星期、同餐别、同菜品），建议执行「一键去重」');
      if (disabled > 0) hints.push(`本周共有 ${disabled} 条排布指向已停用菜品，未计入终端售卖清单`);
      setHint(hints);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载每日菜品失败');
    } finally {
      setLoading(false);
    }
  }, [areaNo, message, weekDate]);

  const loadAreas = useCallback(async () => {
    try {
      const result = await fetchAreaOptions({ systemNo: 'SF' });
      setAreas(result.items ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载食堂失败');
    }
  }, [message]);

  /** 菜品库上限 500/页，循环拉取，保证菜品多时穿梭框也不会漏项 */
  const loadWares = useCallback(async () => {
    setWareLoading(true);
    try {
      const all: ConsumeWareRow[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const result = await fetchWares({ systemNo: 'SF', enabled: true, page, pageSize: WARE_PAGE_SIZE });
        const items = result.items ?? [];
        all.push(...items);
        if (items.length < WARE_PAGE_SIZE) break;
      }
      setWares(all);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载菜品失败');
    } finally {
      setWareLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadAreas();
    void loadWares();
  }, [loadAreas, loadWares]);

  useEffect(() => {
    void load();
  }, [load]);

  const wareById = useMemo(() => {
    const map = new Map<number, ConsumeWareRow>();
    wares.forEach((item) => map.set(item.wareId, item));
    return map;
  }, [wares]);

  const wareTypes = useMemo(
    () => Array.from(new Set(wares.map((item) => item.typeName).filter((v): v is string => Boolean(v)))).sort(),
    [wares],
  );

  const candidateWares = useMemo(() => {
    const keyword = pickerKeyword.trim().toLowerCase();
    return wares.filter((item) => {
      if (pickerType && item.typeName !== pickerType) return false;
      if (!keyword) return true;
      return [item.wareNo, item.wareName, item.warePy, item.barCode, item.aliasName]
        .some((value) => (value ?? '').toLowerCase().includes(keyword));
    });
  }, [pickerKeyword, pickerType, wares]);

  const selectedWares = useMemo(
    () => cellWares.map((id) => wareById.get(id)).filter((item): item is ConsumeWareRow => Boolean(item)),
    [cellWares, wareById],
  );

  const addWareIds = useCallback((ids: number[]) => {
    setCellWares((prev) => {
      const next = [...prev];
      ids.forEach((id) => {
        if (id > 0 && !next.includes(id) && next.length < CELL_LIMIT) next.push(id);
      });
      return next;
    });
  }, []);

  const removeWareIds = useCallback((ids: number[]) => {
    const set = new Set(ids);
    setCellWares((prev) => prev.filter((id) => !set.has(id)));
  }, []);

  const findWareByCode = useCallback((text: string) => {
    const key = text.trim().toLowerCase();
    if (!key) return undefined;
    return wares.find((item) =>
      [item.barCode, item.wareNo, item.warePy].some((value) => (value ?? '').toLowerCase() === key),
    );
  }, [wares]);

  const openCell = (weekNo: number, cell: ConsumeDishCell) => {
    setCellCtx({ weekNo, repastNo: cell.repastNo, repastName: cell.repastName ?? cell.repastNo });
    setCellWares(Array.from(new Set(cell.items.map((item) => item.wareId))));
    setLeftChecked([]);
    setRightChecked([]);
    setPickerKeyword('');
    setPickerType(undefined);
    setScanText('');
    setCellOpen(true);
    if (wares.length === 0) void loadWares();
  };

  const submitCell = async () => {
    if (!cellCtx) return;
    if (cellWares.length > CELL_LIMIT) {
      message.warning(`单日单餐别菜品数不得超过 ${CELL_LIMIT} 个（与终端菜单容量相关）`);
      return;
    }
    setCellSaving(true);
    try {
      const result = await saveDishCell({
        AreaNo: areaNo || undefined,
        WeekNo: cellCtx.weekNo,
        RepastNo: cellCtx.repastNo,
        Date: weekDate.format('YYYY-MM-DD'),
        WareIds: cellWares,
      });
      message.success(
        `已保存：新增 ${result.added} 条、移除 ${result.removed} 条、保留 ${result.kept} 条` +
          (result.syncTaskNo ? `；下发任务 ${result.syncTaskNo}` : ''),
      );
      setCellOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setCellSaving(false);
    }
  };

  const clearCell = (weekNo: number, cell: ConsumeDishCell) => {
    if (cell.count === 0) {
      message.info('该格没有菜品');
      return;
    }
    modal.confirm({
      title: `清空「${WEEK_NAMES[weekNo - 1]} · ${cell.repastName}」的菜品？`,
      content: `将删除该格 ${cell.count} 条排布，其它格不受影响。`,
      okText: '清空',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const result = await clearDishCell({
            areaNo: areaNo || undefined,
            weekNo,
            repastNo: cell.repastNo,
            date: weekDate.format('YYYY-MM-DD'),
          });
          message.success(`已清空 ${result.affected} 条`);
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '清空失败');
        }
      },
    });
  };

  const handleScan = () => {
    const ware = findWareByCode(scanText);
    if (!ware) {
      message.warning('未找到对应菜品，请确认条码 / 编号 / 拼音码');
      return;
    }
    if (!ware.enabled) {
      message.warning(`${ware.wareName ?? ware.wareNo} 已停用，无法排布`);
      return;
    }
    if (cellWares.includes(ware.wareId)) {
      message.info('该菜品已在本格');
      return;
    }
    addWareIds([ware.wareId]);
    setScanText('');
    message.success(`已加入 ${ware.wareName ?? ware.wareNo}`);
  };

  const submitPaste = () => {
    const tokens = pasteText.split(/[\s,，;；、]+/).map((item) => item.trim()).filter(Boolean);
    if (tokens.length === 0) {
      message.warning('请先粘贴条码或编号');
      return;
    }
    const matched: number[] = [];
    const missed: string[] = [];
    tokens.forEach((token) => {
      const ware = findWareByCode(token);
      if (ware && ware.enabled) matched.push(ware.wareId);
      else missed.push(token);
    });
    addWareIds(matched);
    setPasteOpen(false);
    setPasteText('');
    message.success(
      `已加入 ${matched.length} 个菜品${missed.length > 0 ? `，未识别 ${missed.length} 个：${missed.slice(0, 5).join('、')}` : ''}`,
    );
  };

  const moveWare = (from: number, to: number) => {
    if (from === to || to < 0 || to >= cellWares.length) return;
    setCellWares((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const onRowDragStart = (event: DragEvent<HTMLDivElement>, index: number) => {
    dragIndexRef.current = index;
    event.dataTransfer.effectAllowed = 'move';
  };

  const onRowDrop = (index: number) => {
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    if (from === null) return;
    moveWare(from, index);
  };

  const openCopy = () => {
    copyForm.setFieldsValue({
      FromAreaNo: areaNo || COMMON_AREA,
      FromWeekNo: 1,
      FromRepastNo: undefined,
      ToAreaNo: areaNo || COMMON_AREA,
      ToWeekNo: 1,
      ToRepastNo: undefined,
      Overwrite: true,
    });
    setCopyOpen(true);
  };

  const submitCopy = async () => {
    const values = await copyForm.validateFields();
    if (values.FromWeekNo === values.ToWeekNo && (values.FromAreaNo ?? '') === (values.ToAreaNo ?? '') && !values.ToRepastNo && !values.FromRepastNo) {
      message.warning('源与目标相同，无需复制');
      return;
    }
    setCopySaving(true);
    try {
      const result = await copyDishPlan({
        ...values,
        Date: weekDate.format('YYYY-MM-DD'),
      });
      message.success(`复制完成：${result.copiedCells} 格、${result.copiedRows} 条`);
      if (result.hint) message.info(result.hint);
      setCopyOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '复制失败');
    } finally {
      setCopySaving(false);
    }
  };

  const submitDedupe = async () => {
    try {
      const result = await dedupeDishPlan({ AreaNo: areaNo || undefined, Confirm: true });
      message.success(result.message ?? `已去重：移除 ${result.removed} 条、涉及 ${result.groups} 组`);
      setDedupeOpen(false);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '去重失败');
    }
  };

  const openQuick = (mode: 'days' | 'repasts', weekNo: number, repastNo: string, repastName: string) => {
    setQuickCtx({ weekNo, repastNo, repastName });
    setQuickMode(mode);
    setQuickDays([]);
    setQuickRepasts([]);
    setQuickOverwrite(true);
  };

  const submitQuick = async () => {
    if (!quickCtx) return;
    const targets = quickMode === 'days' ? quickDays : quickRepasts;
    if (targets.length === 0) {
      message.warning('请选择目标');
      return;
    }
    setQuickSaving(true);
    try {
      let copiedCells = 0;
      let copiedRows = 0;
      let skipped = 0;
      for (const target of targets) {
        const toWeekNo = quickMode === 'days' ? Number(target) : quickCtx.weekNo;
        const toRepastNo = quickMode === 'days' ? quickCtx.repastNo : String(target);
        if (toWeekNo === quickCtx.weekNo && toRepastNo === quickCtx.repastNo) continue;
        const result = await copyDishPlan({
          FromAreaNo: areaNo || undefined,
          FromWeekNo: quickCtx.weekNo,
          FromRepastNo: quickCtx.repastNo,
          ToAreaNo: areaNo || undefined,
          ToWeekNo: toWeekNo,
          ToRepastNo: toRepastNo,
          Overwrite: quickOverwrite,
          Date: weekDate.format('YYYY-MM-DD'),
        });
        copiedCells += result.copiedCells;
        copiedRows += result.copiedRows;
        skipped += result.skipped ?? 0;
      }
      message.success(`已复制 ${copiedCells} 格、${copiedRows} 条${skipped > 0 ? `，跳过 ${skipped} 格` : ''}`);
      setQuickCtx(null);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '复制失败');
    } finally {
      setQuickSaving(false);
    }
  };

  const repasts = useMemo(() => matrix[1]?.repasts ?? [], [matrix]);
  const highlightCount = useMemo(() => {
    if (highlightWareId === null) return 0;
    return WEEK_NAMES.reduce(
      (sum, _, index) =>
        sum +
        (matrix[index + 1]?.cells.filter((cell) => cell.items.some((item) => item.wareId === highlightWareId)).length ?? 0),
      0,
    );
  }, [highlightWareId, matrix]);

  const stats = useMemo(() => {
    const result = { total: 0, normal: 0, empty: 0, abnormal: 0, items: 0, disabled: 0, dup: 0 };
    repasts.forEach((repast) => {
      WEEK_NAMES.forEach((_, index) => {
        const cell = matrix[index + 1]?.cells.find((item) => item.repastNo === repast.repastNo);
        if (!cell) return;
        result.total += 1;
        const tone = cellTone(cell);
        if (tone === 'is-empty') result.empty += 1;
        else if (tone === 'is-normal') result.normal += 1;
        else result.abnormal += 1;
        result.items += cell.count;
        result.disabled += cell.items.filter((item) => !item.enabled).length;
        result.dup += cell.items.filter((item) => item.duplicated).length;
      });
    });
    return result;
  }, [matrix, repasts]);

  const reverseRows = useMemo<ReverseRow[]>(() => {
    const map = new Map<number, ReverseRow>();
    WEEK_NAMES.forEach((_, index) => {
      const weekNo = index + 1;
      matrix[weekNo]?.cells.forEach((cell) => {
        cell.items.forEach((item) => {
          let row = map.get(item.wareId);
          if (!row) {
            const w = wareById.get(item.wareId);
            row = {
              wareId: item.wareId,
              wareName: item.wareName ?? w?.wareName ?? `菜品 ${item.wareId}`,
              wareNo: item.wareNo ?? w?.wareNo ?? '',
              typeName: w?.typeName ?? '',
              total: 0,
              days: {},
              disabled: false,
              duplicated: false,
            };
            map.set(item.wareId, row);
          }
          row.total += 1;
          if (!item.enabled) row.disabled = true;
          if (item.duplicated) row.duplicated = true;
          const day = row.days[weekNo] ?? (row.days[weekNo] = { repasts: [], count: 0 });
          day.count += 1;
          const repastName = cell.repastName ?? cell.repastNo;
          if (!day.repasts.includes(repastName)) day.repasts.push(repastName);
        });
      });
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.wareName.localeCompare(b.wareName));
  }, [matrix, wareById]);

  const reverseColumns: ColumnsType<ReverseRow> = useMemo(
    () => [
      {
        title: '菜品',
        dataIndex: 'wareName',
        width: 220,
        fixed: 'left',
        render: (value: string, row) => (
          <div className="consume-dish-reverse-ware">
            <span className="consume-dish-type-bar" style={{ background: typeColor(row.typeName) }} />
            <span>
              <strong>{value}</strong>
              <small className="consume-muted">{row.wareNo || '-'}</small>
            </span>
          </div>
        ),
      },
      {
        title: '出现格数',
        dataIndex: 'total',
        width: 110,
        sorter: (a, b) => a.total - b.total,
        render: (value: number) => <span className="consume-dish-count is-normal">{value} 格</span>,
      },
      ...WEEK_NAMES.map((name, index) => ({
        title: name,
        key: `reverse-${index + 1}`,
        width: 130,
        render: (_: unknown, row: ReverseRow) => {
          const day = row.days[index + 1];
          if (!day) return <span className="consume-muted">-</span>;
          return (
            <div className="consume-dish-reverse-marks">
              {day.repasts.map((repast) => (
                <span
                  key={repast}
                  className={`consume-dish-reverse-mark ${row.duplicated ? 'is-dup' : ''}`}
                  title={repast}
                >
                  {shortRepast(repast)}
                </span>
              ))}
            </div>
          );
        },
      })),
    ],
    [],
  );

  const locateCell = (kind: 'empty' | 'abnormal') => {
    if (kind === 'empty' && stats.empty === 0) {
      message.info('本周没有未排布的格子');
      return;
    }
    if (kind === 'abnormal' && stats.abnormal === 0) {
      message.info('本周没有异常格子');
      return;
    }
    for (const repast of repasts) {
      for (let index = 0; index < WEEK_NAMES.length; index += 1) {
        const weekNo = index + 1;
        const cell = matrix[weekNo]?.cells.find((item) => item.repastNo === repast.repastNo);
        if (!cell) continue;
        const tone = cellTone(cell);
        const match =
          kind === 'empty'
            ? tone === 'is-empty'
            : tone === 'has-disabled' || tone === 'has-duplicate';
        if (!match) continue;
        setViewMode('list');
        setFocusCell({ weekNo, repastNo: cell.repastNo });
        window.setTimeout(() => {
          document
            .querySelector(`[data-cell-key="${weekNo}-${cell.repastNo}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        }, 80);
        return;
      }
    }
  };

  const columns: ColumnsType<{ repastNo: string; repastName: string }> = useMemo(
    () => [
      {
        title: '餐别',
        dataIndex: 'repastName',
        width: 128,
        fixed: 'left',
        render: (value: string, row) => {
          const repast = repasts.find((item) => item.repastNo === row.repastNo);
          return (
            <div
              className={
                'consume-dish-repast' +
                (hoverCell?.repastNo === row.repastNo ? ' is-cross' : '') +
                (focusCell?.repastNo === row.repastNo ? ' is-focus' : '')
              }
            >
              <strong>{value}</strong>
              <span>
                {repast?.bgnTime ?? '-'} ~ {repast?.endTime ?? '-'}
                {repast && !repast.enabled ? <Tag color="default">停用</Tag> : null}
              </span>
            </div>
          );
        },
      },
      ...WEEK_NAMES.map((name, index) => {
        const weekNo = index + 1;
        return {
          title: (
            <span>
              {name}
              <span className="consume-muted"> {matrix[weekNo]?.weekStart?.slice(5) ?? ''}</span>
            </span>
          ),
          key: `week-${weekNo}`,
          width: 190,
          render: (_: unknown, row: { repastNo: string }) => {
            const cell = matrix[weekNo]?.cells.find((item) => item.repastNo === row.repastNo);
            if (!cell) return <span className="consume-muted">-</span>;
            const tone = cellTone(cell);
            const highlighted = highlightWareId !== null && cell.items.some((item) => item.wareId === highlightWareId);
            const cross = hoverCell !== null && (hoverCell.weekNo === weekNo || hoverCell.repastNo === cell.repastNo);
            const focused = focusCell !== null && focusCell.weekNo === weekNo && focusCell.repastNo === cell.repastNo;
            const toneText =
              tone === 'is-empty'
                ? '未排布'
                : tone === 'has-duplicate'
                  ? '有重复'
                  : tone === 'has-disabled'
                    ? '有停用'
                    : '正常';
            const menu: MenuProps['items'] = [
              {
                key: 'edit',
                label: '编辑菜品',
                icon: <EditOutlined />,
                disabled: !canUpdate,
                onClick: () => openCell(weekNo, cell),
              },
              {
                key: 'copy-days',
                label: '复制到本周其他天',
                icon: <CopyOutlined />,
                disabled: !canUpdate || cell.count === 0,
                onClick: () => openQuick('days', weekNo, cell.repastNo, cell.repastName ?? cell.repastNo),
              },
              {
                key: 'copy-repasts',
                label: '复制到其他餐别',
                icon: <CopyOutlined />,
                disabled: !canUpdate || cell.count === 0,
                onClick: () => openQuick('repasts', weekNo, cell.repastNo, cell.repastName ?? cell.repastNo),
              },
              { type: 'divider' },
              {
                key: 'clear',
                label: '清空本格',
                icon: <DeleteOutlined />,
                danger: true,
                disabled: !canUpdate || cell.count === 0,
                onClick: () => clearCell(weekNo, cell),
              },
            ];
            return (
              <div
                className={
                  'consume-dish-cell' +
                  (viewMode === 'list' ? ' is-list' : ' is-schedule') +
                  ` ${tone}` +
                  (highlighted ? ' is-highlight' : '') +
                  (cross ? ' is-cross' : '') +
                  (focused ? ' is-focus' : '')
                }
                data-cell-key={`${weekNo}-${cell.repastNo}`}
                onMouseEnter={() => setHoverCell({ weekNo, repastNo: cell.repastNo })}
                onMouseLeave={() => setHoverCell(null)}
              >
                <div className="consume-dish-cell-head">
                  <Popover
                    content={<DishCellPreview cell={cell} highlightWareId={highlightWareId} />}
                    title={`${name} · ${cell.repastName ?? cell.repastNo}`}
                    trigger="click"
                    placement="bottomLeft"
                  >
                    <button type="button" className="consume-dish-count-btn" title="点击查看全部菜品（含编号）">
                      <span className={`consume-dish-count ${tone}`}>
                        {viewMode === 'schedule' ? cell.count : `${cell.count} 个`}
                      </span>
                    </button>
                  </Popover>
                  {viewMode === 'schedule' ? <span className={`consume-dish-tone ${tone}`}>{toneText}</span> : null}
                  <Space size={0}>
                    <Tooltip title="编辑菜品">
                      <Button
                        type="text"
                        size="small"
                        icon={<EditOutlined />}
                        disabled={!canUpdate}
                        onClick={() => openCell(weekNo, cell)}
                      />
                    </Tooltip>
                    <Dropdown menu={{ items: menu }} trigger={['click']} disabled={!canUpdate}>
                      <Button type="text" size="small" icon={<MoreOutlined />} />
                    </Dropdown>
                  </Space>
                </div>
                {viewMode === 'list' ? (
                  <div className="consume-dish-list-items">
                    {cell.empty ? (
                      <span className="consume-muted">未排布</span>
                    ) : (
                      cell.items.map((item) => (
                        <div
                          key={`${item.wareId}-${item.idKey}`}
                          className={
                            'consume-dish-list-row' +
                            (!item.enabled ? ' is-disabled' : '') +
                            (item.duplicated ? ' is-dup' : '') +
                            (highlightWareId === item.wareId ? ' is-highlight' : '')
                          }
                        >
                          <span
                            className="consume-dish-type-bar"
                            style={{ background: typeColor(wareById.get(item.wareId)?.typeName) }}
                            title={wareById.get(item.wareId)?.typeName ?? '未分类'}
                          />
                          <span className="consume-dish-list-name">{item.wareName}</span>
                          <span className="consume-dish-list-price">{money(item.price)}</span>
                          {!item.enabled ? <span className="consume-dish-badge is-stop">停</span> : null}
                          {item.duplicated ? <span className="consume-dish-badge is-dup">重</span> : null}
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            );
          },
        } as ColumnsType<{ repastNo: string; repastName: string }>[number];
      }),
    ],
    // 单元格内的打开/清空/复制依赖当前数据与筛选状态，随这些值变化重建即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canUpdate, matrix, repasts, viewMode, highlightWareId, hoverCell, focusCell, wareById],
  );

  const weekTotal = useMemo(
    () => WEEK_NAMES.reduce((sum, _, index) => sum + (matrix[index + 1]?.cells.reduce((acc, cell) => acc + cell.count, 0) ?? 0), 0),
    [matrix],
  );

  const areaOptions = useMemo(
    () => [
      { value: COMMON_AREA, label: '全部食堂通用（CS 传统口径）' },
      ...areas.map((item) => ({ value: item.areaNo, label: `${item.areaName}（${item.areaNo}）` })),
    ],
    [areas],
  );

  const repastOptions = useMemo(
    () => repasts.map((item) => ({ value: item.repastNo, label: `${item.repastName}（${item.repastNo}）` })),
    [repasts],
  );

  const reverseOptions = useMemo(
    () => wares.map((item) => ({
      value: item.wareId,
      label: `${item.wareNo ?? ''} ${item.wareName ?? ''}`.trim() || `菜品 ${item.wareId}`,
    })),
    [wares],
  );

  const pickerFooter = (
    <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
      <Typography.Text type="secondary">
        终端菜单按菜品编号排序；拖拽仅用于本格核对，不改变终端展示顺序
      </Typography.Text>
      <Space>
        <Button onClick={() => setCellOpen(false)}>取消</Button>
        <Button type="primary" loading={cellSaving} onClick={() => void submitCell()}>
          保存本格
        </Button>
      </Space>
    </Space>
  );

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="每日菜品"
        description={
          '按「食堂 + 星期 + 餐别」排布一周菜单。清单视图看全菜名，排期视图看全貌，反查视图看菜品分布\n' +
          '格子保存为全量替换：提交的集合就是最终结果；「通用」表示所有食堂共用同一份菜单'
        }
        extra={
          <Space wrap>
            <Segmented
              value={viewMode}
              onChange={(value) => {
                setViewMode(value as ViewMode);
                setHoverCell(null);
                setFocusCell(null);
              }}
              options={[
                { label: '清单', value: 'list' },
                { label: '排期', value: 'schedule' },
                { label: '反查', value: 'reverse' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button icon={<CopyOutlined />} disabled={!canUpdate} onClick={openCopy}>
              复制菜单
            </Button>
            <Button icon={<ThunderboltOutlined />} disabled={!canUpdate} onClick={() => setDedupeOpen(true)}>
              一键去重
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">食堂</span>
          <Select
            style={{ width: 240 }}
            value={areaNo}
            onChange={(value) => setAreaNo(value ?? COMMON_AREA)}
            options={areaOptions}
            showSearch
            optionFilterProp="label"
          />
          <span className="consume-muted">基准日期</span>
          <DatePicker
            value={weekDate}
            onChange={(value) => setWeekDate(value ?? dayjs())}
            allowClear={false}
            style={{ width: 150 }}
          />
          <span className="consume-muted">本周共 {intText(weekTotal)} 条排布</span>
          <span className="consume-muted">反查菜品</span>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 240 }}
            placeholder="选择菜品，高亮所在格子"
            value={highlightWareId ?? undefined}
            onChange={(value) => setHighlightWareId(value ?? null)}
            options={reverseOptions}
          />
          {highlightWareId !== null ? (
            <Tag color="processing">命中 {highlightCount} 格</Tag>
          ) : null}
        </Space>
      </Card>

      <div className="consume-dish-stats">
        <span className="consume-dish-stat">
          <span className="consume-dish-stat-label">本周格数</span>
          <strong>{stats.total}</strong>
        </span>
        <span className="consume-dish-stat is-normal">
          <span className="consume-dish-stat-label">正常</span>
          <strong>{stats.normal}</strong>
        </span>
        <button
          type="button"
          className={`consume-dish-stat is-clickable ${stats.empty > 0 ? 'is-warning' : ''}`}
          disabled={stats.empty === 0}
          title="定位到第一个未排布格子"
          onClick={() => locateCell('empty')}
        >
          <span className="consume-dish-stat-label">未排布 · 点击定位</span>
          <strong>{stats.empty}</strong>
        </button>
        <button
          type="button"
          className={`consume-dish-stat is-clickable ${stats.abnormal > 0 ? 'is-danger' : ''}`}
          disabled={stats.abnormal === 0}
          title="定位到第一个异常格子"
          onClick={() => locateCell('abnormal')}
        >
          <span className="consume-dish-stat-label">异常 · 点击定位</span>
          <strong>{stats.abnormal}</strong>
        </button>
        <span className="consume-dish-stat">
          <span className="consume-dish-stat-label">排布条数</span>
          <strong>{intText(stats.items)}</strong>
        </span>
        {stats.disabled > 0 ? (
          <span className="consume-dish-stat is-warning">
            <span className="consume-dish-stat-label">停用菜品</span>
            <strong>{stats.disabled}</strong>
          </span>
        ) : null}
        {stats.dup > 0 ? (
          <span className="consume-dish-stat is-danger">
            <span className="consume-dish-stat-label">重复排布</span>
            <strong>{stats.dup}</strong>
          </span>
        ) : null}
      </div>

      <ConsumeHint items={hint} />

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        {viewMode === 'reverse' ? (
          <Table<ReverseRow>
            rowKey="wareId"
            size="small"
            loading={loading}
            dataSource={reverseRows}
            columns={reverseColumns}
            scroll={{ x: 1200 }}
            pagination={false}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="本周暂无排布菜品"
                />
              ),
            }}
          />
        ) : (
          <Table
            rowKey="repastNo"
            size="small"
            loading={loading}
            dataSource={repasts}
            columns={columns}
            scroll={{ x: viewMode === 'list' ? 1700 : 1100 }}
            pagination={false}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无餐别，请先在「餐别」页维护" /> }}
          />
        )}
      </Card>

      {/* 穿梭式编辑单元格 */}
      <Modal
        title={cellCtx ? `编辑菜品：${WEEK_NAMES[cellCtx.weekNo - 1]} · ${cellCtx.repastName}` : '编辑菜品'}
        open={cellOpen}
        onCancel={() => setCellOpen(false)}
        footer={pickerFooter}
        width={1040}
        destroyOnClose
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            当前 {cellWares.length} 个菜品（上限 {CELL_LIMIT}）。保存时按全量替换：移出列表的菜品会从本格删除。
          </Typography.Text>
          <div className="consume-dish-picker">
            <div className="consume-dish-picker-col">
              <div className="consume-dish-picker-title">
                菜品库 · 共 {candidateWares.length} 个
                <Select
                  allowClear
                  size="small"
                  loading={wareLoading}
                  style={{ width: 130 }}
                  placeholder="全部类别"
                  value={pickerType}
                  onChange={(value) => setPickerType(value ?? undefined)}
                  options={wareTypes.map((type) => ({ value: type, label: type }))}
                />
              </div>
              <Input
                allowClear
                size="small"
                placeholder="搜索编号 / 名称 / 拼音 / 条码"
                value={pickerKeyword}
                onChange={(event) => setPickerKeyword(event.target.value)}
                prefix={<span className="consume-muted">⌕</span>}
              />
              <div className="consume-dish-picker-list">
                {candidateWares.slice(0, 120).map((item) => (
                  <div
                    key={item.wareId}
                    className={
                      'consume-dish-picker-item' +
                      (cellWares.includes(item.wareId) ? ' is-selected' : '') +
                      (!item.enabled ? ' is-disabled' : '')
                    }
                  >
                    <Checkbox
                      checked={leftChecked.includes(item.wareId)}
                      disabled={!item.enabled || cellWares.includes(item.wareId)}
                      onChange={(event) =>
                        setLeftChecked((prev) =>
                          event.target.checked ? [...prev, item.wareId] : prev.filter((id) => id !== item.wareId),
                        )
                      }
                    />
                    <span className="consume-dish-picker-code">{item.wareNo ?? '-'}</span>
                    <span className="consume-dish-picker-name">{item.wareName ?? `菜品 ${item.wareId}`}</span>
                    <span className="consume-muted">{item.typeName ?? '-'}</span>
                    <span className="consume-dish-picker-price">{money(item.warePrice)}</span>
                    <Tooltip title={cellWares.includes(item.wareId) ? '已在本格' : item.enabled ? '加入本格' : '已停用'}>
                      <Button
                        type="text"
                        size="small"
                        icon={<PlusOutlined />}
                        disabled={!item.enabled || cellWares.includes(item.wareId)}
                        onClick={() => addWareIds([item.wareId])}
                      />
                    </Tooltip>
                  </div>
                ))}
                {candidateWares.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的菜品" />
                ) : null}
                {candidateWares.length > 120 ? (
                  <div className="consume-muted consume-dish-picker-more">仅显示前 120 个，请用搜索或类别缩小范围</div>
                ) : null}
              </div>
            </div>

            <div className="consume-dish-picker-actions">
              <Tooltip title="加入勾选的菜品">
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  disabled={leftChecked.length === 0}
                  onClick={() => {
                    addWareIds(leftChecked);
                    setLeftChecked([]);
                  }}
                />
              </Tooltip>
              <Tooltip title="移除勾选的菜品">
                <Button
                  size="small"
                  icon={<MinusOutlined />}
                  danger
                  disabled={rightChecked.length === 0}
                  onClick={() => {
                    removeWareIds(rightChecked);
                    setRightChecked([]);
                  }}
                />
              </Tooltip>
              <Tooltip title="扫码添加">
                <Input
                  size="small"
                  placeholder="扫码 / 编号"
                  value={scanText}
                  onChange={(event) => setScanText(event.target.value)}
                  onPressEnter={() => handleScan()}
                  suffix={
                    <Button type="link" size="small" onClick={() => handleScan()}>
                      加入
                    </Button>
                  }
                />
              </Tooltip>
              <Button size="small" onClick={() => setPasteOpen(true)}>
                批量粘贴
              </Button>
            </div>

            <div className="consume-dish-picker-col">
              <div className="consume-dish-picker-title">
                本格菜品 · {cellWares.length} 个
                <Button size="small" danger onClick={() => { setCellWares([]); setRightChecked([]); }}>
                  清空
                </Button>
              </div>
              <div className="consume-dish-picker-list">
                {selectedWares.map((item, index) => (
                  <div
                    key={item.wareId}
                    className="consume-dish-picker-item is-right"
                    draggable
                    onDragStart={(event) => onRowDragStart(event, index)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => onRowDrop(index)}
                  >
                    <Checkbox
                      checked={rightChecked.includes(item.wareId)}
                      onChange={(event) =>
                        setRightChecked((prev) =>
                          event.target.checked ? [...prev, item.wareId] : prev.filter((id) => id !== item.wareId),
                        )
                      }
                    />
                    <HolderOutlined className="consume-muted" />
                    <span className="consume-dish-picker-code">{item.wareNo ?? '-'}</span>
                    <span className="consume-dish-picker-name">{item.wareName ?? `菜品 ${item.wareId}`}</span>
                    <span className="consume-dish-picker-price">{money(item.warePrice)}</span>
                    <Tooltip title="上移">
                      <Button type="text" size="small" icon={<UpOutlined />} disabled={index === 0} onClick={() => moveWare(index, index - 1)} />
                    </Tooltip>
                    <Tooltip title="下移">
                      <Button type="text" size="small" icon={<DownOutlined />} disabled={index === cellWares.length - 1} onClick={() => moveWare(index, index + 1)} />
                    </Tooltip>
                    <Tooltip title="移出本格">
                      <Button type="text" size="small" danger icon={<MinusOutlined />} onClick={() => removeWareIds([item.wareId])} />
                    </Tooltip>
                  </div>
                ))}
                {selectedWares.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本格暂无菜品" />
                ) : null}
              </div>
            </div>
          </div>
        </Space>
      </Modal>

      {/* 批量粘贴编号 */}
      <Modal
        title="批量粘贴菜品编号 / 条码"
        open={pasteOpen}
        onCancel={() => setPasteOpen(false)}
        onOk={() => submitPaste()}
        okText="加入本格"
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            支持换行、空格、逗号、分号分隔；按条码、编号或拼音码精确匹配，未识别的项会在结果中提示。
          </Typography.Text>
          <Input.TextArea
            rows={8}
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            placeholder={'例如：\n001\n002\n6901234567890'}
          />
        </Space>
      </Modal>

      {/* 格子快捷复制 */}
      <Modal
        title={quickCtx ? `${quickCtx.repastName} · 快捷复制` : '快捷复制'}
        open={Boolean(quickCtx)}
        onCancel={() => setQuickCtx(null)}
        onOk={() => void submitQuick()}
        confirmLoading={quickSaving}
        okText="执行复制"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {quickCtx ? (
            <Typography.Text type="secondary">
              源：{WEEK_NAMES[quickCtx.weekNo - 1]} · {quickCtx.repastName}
            </Typography.Text>
          ) : null}
          <Segmented
            value={quickMode}
            onChange={(value) => setQuickMode(value as 'days' | 'repasts')}
            options={[
              { label: '复制到其他天', value: 'days' },
              { label: '复制到其他餐别', value: 'repasts' },
            ]}
          />
          {quickMode === 'days' ? (
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              placeholder="选择目标星期（可多选）"
              value={quickDays}
              onChange={(value) => setQuickDays(value)}
              options={WEEK_NAMES.map((name, index) => ({
                value: index + 1,
                label: name,
                disabled: index + 1 === quickCtx?.weekNo,
              }))}
            />
          ) : (
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              placeholder="选择目标餐别（可多选）"
              value={quickRepasts}
              onChange={(value) => setQuickRepasts(value)}
              options={repastOptions.map((item) => ({
                ...item,
                disabled: item.value === quickCtx?.repastNo,
              }))}
            />
          )}
          <Space size={8}>
            <Switch checked={quickOverwrite} onChange={(checked) => setQuickOverwrite(checked)} />
            <Typography.Text type="secondary">目标格已有菜品时覆盖</Typography.Text>
          </Space>
        </Space>
      </Modal>

      {/* 复制 */}
      <Modal
        title="复制菜单"
        open={copyOpen}
        onCancel={() => setCopyOpen(false)}
        onOk={() => void submitCopy()}
        confirmLoading={copySaving}
        okText="执行复制"
        width={680}
        destroyOnClose
      >
        <Form form={copyForm} layout="vertical">
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="FromAreaNo" label="源食堂" style={{ flex: 1 }} rules={[{ required: true, message: '请选择源食堂' }]}>
              <Select options={areaOptions} showSearch optionFilterProp="label" />
            </Form.Item>
            <Form.Item name="FromWeekNo" label="源星期" style={{ width: 130 }} rules={[{ required: true, message: '请选择源星期' }]}>
              <Select options={WEEK_NAMES.map((name, index) => ({ value: index + 1, label: name }))} />
            </Form.Item>
            <Form.Item name="FromRepastNo" label="源餐别（空=全部）" style={{ width: 170 }}>
              <Select allowClear options={repastOptions} placeholder="全部餐别" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="ToAreaNo" label="目标食堂" style={{ flex: 1 }} rules={[{ required: true, message: '请选择目标食堂' }]}>
              <Select options={areaOptions} showSearch optionFilterProp="label" />
            </Form.Item>
            <Form.Item name="ToWeekNo" label="目标星期" style={{ width: 130 }} rules={[{ required: true, message: '请选择目标星期' }]}>
              <Select options={WEEK_NAMES.map((name, index) => ({ value: index + 1, label: name }))} />
            </Form.Item>
            <Form.Item name="ToRepastNo" label="目标餐别（空=保持原餐别）" style={{ width: 190 }}>
              <Select allowClear options={repastOptions} placeholder="保持原餐别" />
            </Form.Item>
          </Space>
          <Form.Item name="Overwrite" label="目标格已有菜品时覆盖" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Typography.Text type="secondary">
            目标格已有菜品且未勾选覆盖时，该格会被跳过并在结果中列出；整周复制请把目标星期依次执行，或用「源餐别为空」一次成型。
          </Typography.Text>
        </Form>
      </Modal>

      {/* 去重 */}
      <Modal
        title="一键去重"
        open={dedupeOpen}
        onCancel={() => setDedupeOpen(false)}
        onOk={() => void submitDedupe()}
        okText="确认去重"
        okButtonProps={{ danger: true }}
      >
        <Space direction="vertical" size={10}>
          <Typography.Text>
            去重范围为当前食堂的全部排布：同「食堂 + 星期 + 餐别 + 菜品」只保留最早一条，其余删除。
          </Typography.Text>
          <Typography.Text type="secondary">
            CS 端历史数据可能因为并发或重复导入产生同格重复行，去重后终端菜单不再重复计价。
          </Typography.Text>
        </Space>
      </Modal>
    </div>
  );
}
