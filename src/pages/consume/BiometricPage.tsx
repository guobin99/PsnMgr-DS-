import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ClearOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  ReloadOutlined,
  SearchOutlined,
  StopOutlined,
  UndoOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useSearchParams } from 'react-router-dom';
import { usePermission } from '@/hooks/usePermission';
import type {
  ConsumeBioBatchItemResult,
  ConsumeBioDeviceRow,
  ConsumeBioDeptRow,
  ConsumeBioLogRow,
  ConsumeBioNameLogRow,
  ConsumeBioPersonRow,
  ConsumeBioScope,
} from '@/types/consume';
import {
  batchSyncBio,
  clearBioDevices,
  deleteBioPersons,
  downloadBioPersons,
  fetchBioDevices,
  fetchBioLog,
  fetchBioLogs,
  fetchBioNameLogs,
  fetchBioPersons,
  previewBioScope,
  retryBioLog,
  retryBioNameLogs,
  setBioUserType,
  unenrollBioPersons,
} from '@/services/consume';
import { fetchCardDeptTree } from '@/services/card';
import type { CardDeptNode } from '@/types/card';
import {
  ConsumeEmpty,
  ConsumeHint,
  ConsumePageHeader,
  formatTime,
  intText,
  useTypeLabel,
} from './shared';
import { CardDeptSearchRow, CardDeptTreePanel, filterCardDeptNodes } from '@/pages/card/shared';

/** 页签一里十个动作的受理弹窗，用同一个 modal 承载不同表单，避免十份弹窗重复 */
type ActionKind =
  | 'upload'
  | 'download'
  | 'delete'
  | 'clear'
  | 'unenroll'
  | 'userType'
  | null;

const USER_TYPE_OPTIONS = [
  { value: 0, label: '用户' },
  { value: 1, label: '管理员' },
  { value: 2, label: '登记员' },
];

/** 批量动作结果压缩成一句话：成功台数 + 首个失败原因（原样展示，不翻译） */
function summarizeResults(results: ConsumeBioBatchItemResult[]): string {
  if (results.length === 0) return '没有可执行的终端';
  const ok = results.filter((item) => item.ok);
  const fail = results.filter((item) => !item.ok);
  if (fail.length === 0) return `${ok.length} 台已受理`;
  const first = fail[0];
  return `${ok.length} 台成功，${fail.length} 台失败（${first.mocNo}：${first.message || '未知原因'}）`;
}

/** 操作结果明细：每个操作执行完后弹出，逐台展示受理结果与失败原因 */
interface BioActionResultRow {
  mocNo: string;
  ok: boolean;
  batchNo?: string;
  personTotal?: number;
  running?: boolean;
  message?: string;
}
interface BioActionResult {
  title: string;
  summary: string;
  rows: BioActionResultRow[];
}

/**
 * 900210 生物识别消费机管理（文档第十三章，CS 的 TfrmFPManagerXF / SF_0107）。
 *
 * 版式对齐 CS：左侧设备勾选列表 + 右侧两个页签（生物识别信息设置、名单下传日志）。
 * CS 另外三个页签在 FormCreate 里被置为不可见，BS 不实现、不建接口、不占权限码。
 *
 * 勾选是全局的（切页签不丢），所有动作作用于勾选设备；机型 4 不支持按人操作（V1303），
 * 6–11 走服务端通道（V1304），下发人数受设备容量限制（V1305），
 * 同一终端同一时刻只允许一个批次（V1306，由服务端条件更新保证）。
 */
export default function ConsumeBiometricPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [searchParams] = useSearchParams();
  const canSync = has('consume:biometric:sync');
  const canUpdate = has('consume:biometric:update');

  /* ---------------- 设备 ---------------- */
  const [keyword, setKeyword] = useState('');
  const [devices, setDevices] = useState<ConsumeBioDeviceRow[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [checkedMocs, setCheckedMocs] = useState<string[]>([]);
  const [activeMoc, setActiveMoc] = useState('');
  /** 从端机状态页跳转过来时带 ?mocs=A,B，首屏加载后按这些编号预勾选 */
  const preselectRef = useRef<string[] | null>(
    searchParams.get('mocs')?.split(',').map((item) => item.trim()).filter(Boolean) ?? null,
  );

  /* ---------------- 人员 ---------------- */
  const [deptNo, setDeptNo] = useState<string | undefined>(undefined);
  /** 左侧组织树：与个人帐户页一致；节点选中后映射为 deptNo 传给后端（后端按部门编号含下级筛选） */
  const [cardDeptId, setCardDeptId] = useState<number | null>(null);
  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptKeyword, setDeptKeyword] = useState('');
  const [showDisabled, setShowDisabled] = useState(false);
  const [personKeyword, setPersonKeyword] = useState('');
  const [onlyRegistered, setOnlyRegistered] = useState(false);
  const [persons, setPersons] = useState<ConsumeBioPersonRow[]>([]);
  const [departments, setDepartments] = useState<ConsumeBioDeptRow[]>([]);
  const [personTotal, setPersonTotal] = useState(0);
  const [personPage, setPersonPage] = useState(1);
  const [personPageSize, setPersonPageSize] = useState(50);
  const [personLoading, setPersonLoading] = useState(false);
  const [checkedPersons, setCheckedPersons] = useState<string[]>([]);

  /* ---------------- 动作弹窗 ---------------- */
  const [action, setAction] = useState<ActionKind>(null);
  const [actionBusy, setActionBusy] = useState(false);
  /** 最近一次操作的结果明细（逐台），执行完即弹出，避免 toast 一闪而过看不到结果 */
  const [actionResult, setActionResult] = useState<BioActionResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);

  // 上传
  const [scopeMode, setScopeMode] = useState<'all' | 'dept' | 'persons'>('all');
  const [increment, setIncrement] = useState(false);
  const [scope, setScope] = useState<ConsumeBioScope | null>(null);
  const [scopeLoading, setScopeLoading] = useState(false);

  // 下载
  const [downloadAll, setDownloadAll] = useState(false);
  // 删除 / 注销 的确认词
  const [confirmText, setConfirmText] = useState('');
  // 清空：逐台输入设备编号
  const [confirmMap, setConfirmMap] = useState<Record<string, string>>({});
  // 修改权限
  const [userType, setUserType] = useState(0);
  /* ---------------- 批次与日志 ---------------- */
  const [batchLogs, setBatchLogs] = useState<ConsumeBioLogRow[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchPage, setBatchPage] = useState(1);
  const [batchPageSize, setBatchPageSize] = useState(20);
  const [batchMocNo, setBatchMocNo] = useState<string | undefined>(undefined);
  const [batchOpType, setBatchOpType] = useState<number | undefined>(undefined);
  const [batchOpTypes, setBatchOpTypes] = useState<Array<{ value: number; label: string }>>([]);
  const [batchFrom, setBatchFrom] = useState<Dayjs | null>(null);
  const [logRow, setLogRow] = useState<ConsumeBioLogRow | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [logRunning, setLogRunning] = useState(false);

  const [nameLogs, setNameLogs] = useState<ConsumeBioNameLogRow[]>([]);
  const [nameStates, setNameStates] = useState<Array<{ value: number; label: string }>>([]);
  const [nameLoading, setNameLoading] = useState(false);
  const [nameTotal, setNameTotal] = useState(0);
  const [namePage, setNamePage] = useState(1);
  const [namePageSize, setNamePageSize] = useState(50);
  const [checkedLogIds, setCheckedLogIds] = useState<number[]>([]);
  const [logMocNo, setLogMocNo] = useState<string | undefined>(undefined);
  const [logFrom, setLogFrom] = useState<Dayjs>(() => dayjs().subtract(7, 'day'));
  const [logState, setLogState] = useState<number | undefined>(undefined);
  const [logKeyword, setLogKeyword] = useState('');

  const [activeTab, setActiveTab] = useState('setting');

  /* ---------------- 加载 ---------------- */

  const loadDevices = useCallback(async () => {
    setDeviceLoading(true);
    try {
      const result = await fetchBioDevices({ keyword: keyword.trim() || undefined });
      const items = result.items ?? [];
      setDevices(items);

      const pending = preselectRef.current;
      if (pending) {
        preselectRef.current = null;
        const valid = pending.filter((no) => items.some((item) => item.mocNo === no));
        if (valid.length > 0) {
          setCheckedMocs(valid);
          setActiveMoc(valid[0]);
          return;
        }
      }

      setCheckedMocs((prev) => {
        const next = prev.filter((no) => items.some((item) => item.mocNo === no));
        return next.length === prev.length ? prev : next;
      });
      setActiveMoc((prev) => {
        if (prev && items.some((item) => item.mocNo === prev)) return prev;
        return items[0]?.mocNo ?? '';
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载生物识别设备失败');
    } finally {
      setDeviceLoading(false);
    }
  }, [keyword, message]);

  const loadPersons = useCallback(async () => {
    setPersonLoading(true);
    try {
      const result = await fetchBioPersons({
        deptNo,
        keyword: personKeyword.trim() || undefined,
        onlyRegistered,
        page: personPage,
        pageSize: personPageSize,
      });
      setPersons(result.items ?? []);
      setDepartments(result.departments ?? []);
      setPersonTotal(result.total ?? 0);
      setCheckedPersons((prev) => prev.filter((no) => (result.items ?? []).some((row) => row.personNo === no)));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载人员失败');
    } finally {
      setPersonLoading(false);
    }
  }, [deptNo, personKeyword, onlyRegistered, personPage, personPageSize, message]);

  const loadDeptTree = useCallback(() => {
    setDeptLoading(true);
    fetchCardDeptTree(true)
      .then(setDeptNodes)
      .catch(() => setDeptNodes([]))
      .finally(() => setDeptLoading(false));
  }, []);

  /** 组织树选中：deptId → deptNo（含下级的编号前缀），与筛选/上传的 DeptNo 口径一致 */
  const selectCardDept = (deptId: number | null) => {
    setCardDeptId(deptId);
    const node = deptId != null ? deptNodes.find((item) => item.deptId === deptId) : null;
    setDeptNo(node?.deptNo ?? undefined);
    setPersonPage(1);
  };

  const loadBatchLogs = useCallback(async () => {
    setBatchLoading(true);
    try {
      const result = await fetchBioLogs({
        mocNo: batchMocNo,
        opType: batchOpType,
        from: batchFrom ? batchFrom.format('YYYY-MM-DD HH:mm:ss') : undefined,
        page: batchPage,
        pageSize: batchPageSize,
      });
      setBatchLogs(result.items ?? []);
      setBatchTotal(result.total ?? 0);
      setBatchOpTypes(result.opTypes ?? []);
    } catch {
      /* 批次记录失败不阻断页面 */
    } finally {
      setBatchLoading(false);
    }
  }, [batchMocNo, batchOpType, batchFrom, batchPage, batchPageSize]);

  const loadNameLogs = useCallback(async () => {
    setNameLoading(true);
    try {
      const result = await fetchBioNameLogs({
        mocNo: logMocNo,
        from: logFrom.format('YYYY-MM-DD HH:mm:ss'),
        state: logState,
        keyword: logKeyword.trim() || undefined,
        page: namePage,
        pageSize: namePageSize,
      });
      setNameLogs(result.items ?? []);
      setNameStates(result.states ?? []);
      setNameTotal(result.total ?? 0);
      setCheckedLogIds([]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载名单下传日志失败');
    } finally {
      setNameLoading(false);
    }
  }, [logMocNo, logFrom, logState, logKeyword, namePage, namePageSize, message]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    loadDeptTree();
  }, [loadDeptTree]);

  useEffect(() => {
    void loadPersons();
  }, [loadPersons]);

  useEffect(() => {
    if (activeTab === 'logs') void loadNameLogs();
    if (activeTab === 'batches') void loadBatchLogs();
  }, [activeTab, loadNameLogs, loadBatchLogs]);

  /* ---------------- 派生 ---------------- */

  const selectedDevices = useMemo(
    () => devices.filter((item) => checkedMocs.includes(item.mocNo)),
    [devices, checkedMocs],
  );
  const onlineCount = useMemo(() => devices.filter((item) => item.commStatus === 1).length, [devices]);
  const deviceOptions = useMemo(
    () => devices.map((item) => ({ value: item.mocNo, label: `${item.mocNo} ${item.mocName ?? ''}`.trim() })),
    [devices],
  );
  const hasModel4 = useMemo(() => selectedDevices.some((item) => item.kqUseType === 4), [selectedDevices]);
  const treeDeptNodes = useMemo(
    () => (showDisabled ? deptNodes : deptNodes.filter((node) => node.isDel !== true)),
    [deptNodes, showDisabled],
  );
  const disabledDeptCount = useMemo(() => deptNodes.filter((node) => node.isDel === true).length, [deptNodes]);
  const matchedDeptCount = useMemo(
    () => filterCardDeptNodes(treeDeptNodes, deptKeyword).length,
    [treeDeptNodes, deptKeyword],
  );
  const deptOptions = useMemo(
    () => departments.map((item) => ({ value: item.deptNo, label: `${item.deptNo} ${item.deptName ?? ''}` })),
    [departments],
  );
  const checkedPersonRows = useMemo(
    () => persons.filter((row) => row.personNo && checkedPersons.includes(row.personNo)),
    [persons, checkedPersons],
  );

  const requireDevices = () => {
    if (checkedMocs.length === 0) {
      message.warning('请先在左侧勾选终端');
      return false;
    }
    return true;
  };

  const requirePersons = () => {
    if (checkedPersons.length === 0) {
      message.warning('请先勾选人员');
      return false;
    }
    return true;
  };

  /* ---------------- 动作 ---------------- */

  const openAction = (kind: ActionKind) => {
    setConfirmText('');
    setConfirmMap({});
    setScope(null);
    setActionBusy(false);
    if (kind === 'upload') {
      setScopeMode(checkedPersons.length > 0 ? 'persons' : 'all');
      setIncrement(false);
      void runPreview(checkedPersons.length > 0 ? 'persons' : 'all');
    }
    if (kind === 'download') setDownloadAll(checkedPersons.length === 0);
    if (kind === 'userType') setUserType(0);
    setAction(kind);
  };

  const runPreview = async (mode: 'all' | 'dept' | 'persons' = scopeMode) => {
    const mocNo = checkedMocs[0] ?? activeMoc;
    if (!mocNo) {
      setScope(null);
      return;
    }
    if (mode === 'persons' && checkedPersons.length === 0) {
      setScope(null);
      return;
    }
    const body =
      mode === 'persons' ? { PersonNos: checkedPersons } : mode === 'dept' && deptNo ? { DeptNo: deptNo } : {};
    setScopeLoading(true);
    try {
      const result = await previewBioScope(mocNo, body);
      setScope(result);
    } catch (error) {
      setScope(null);
      message.error(error instanceof Error ? error.message : '预演失败');
    } finally {
      setScopeLoading(false);
    }
  };

  /** 统一弹出结果明细：逐台列出成功/失败、批次号与失败原因，并自动刷新批次表 */
  const showResult = (title: string, summary: string, rows: BioActionResultRow[]) => {
    setActionResult({ title, summary, rows });
    setResultOpen(true);
    void loadBatchLogs();
    void loadDevices();
  };

  const runAction = async () => {
    if (!action) return;
    setActionBusy(true);
    try {
      switch (action) {
        case 'upload': {
          if (!requireDevices()) break;
          if (scopeMode === 'persons' && !requirePersons()) break;
          const result = await batchSyncBio({
            MocNos: checkedMocs,
            DeptNo: scopeMode === 'dept' ? deptNo : undefined,
            PersonNos: scopeMode === 'persons' ? checkedPersons : undefined,
            Increment: increment,
          });
          showResult('上传员工信息', `${summarizeResults(result.results)}，已受理 ${result.accepted} 台`, result.results);
          setAction(null);
          break;
        }
        case 'download': {
          if (!requireDevices()) break;
          if (!downloadAll && !requirePersons()) break;
          const result = await downloadBioPersons({
            MocNos: checkedMocs,
            PersonNos: downloadAll ? undefined : checkedPersons,
          });
          showResult('下载员工信息', summarizeResults(result.results), result.results);
          setAction(null);
          break;
        }
        case 'delete': {
          if (!requireDevices() || !requirePersons()) break;
          if (confirmText.trim() !== '删除') {
            message.warning('请输入「删除」两字以确认');
            break;
          }
          const result = await deleteBioPersons({
            MocNos: checkedMocs,
            PersonNos: checkedPersons,
            ConfirmText: confirmText.trim(),
          });
          showResult('删除终端人员', `${summarizeResults(result.results)}，共 ${intText(result.personTotal)} 人`, result.results);
          setAction(null);
          break;
        }
        case 'clear': {
          if (!requireDevices()) break;
          const missing = checkedMocs.filter((no) => (confirmMap[no] ?? '').trim() !== no);
          if (missing.length > 0) {
            message.warning(`请为每台终端输入其编号以确认：${missing.join('、')}`);
            break;
          }
          const result = await clearBioDevices({
            MocNos: checkedMocs,
            ConfirmText: checkedMocs.length === 1 ? checkedMocs[0] : undefined,
            ConfirmTextMap: confirmMap,
          });
          showResult('清空终端人员', summarizeResults(result.results), result.results);
          setAction(null);
          break;
        }
        case 'unenroll': {
          if (!requirePersons()) break;
          if (confirmText.trim() !== '注销') {
            message.warning('请输入「注销」两字以确认');
            break;
          }
          const result = await unenrollBioPersons({
            PersonNos: checkedPersons,
            MocNos: checkedMocs.length > 0 ? checkedMocs : undefined,
            ConfirmText: confirmText.trim(),
          });
          showResult('注销生物识别信息', `${result.message}（库内 ${intText(result.affected)} 条）`, result.terminalTasks);
          setAction(null);
          void loadPersons();
          break;
        }
        case 'userType': {
          if (!requirePersons()) break;
          const result = await setBioUserType({ PersonNos: checkedPersons, UserType: userType });
          showResult('修改终端机权限', `${result.message}（${intText(result.affected)} 条）`, []);
          setAction(null);
          void loadPersons();
          break;
        }
        default:
          break;
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setActionBusy(false);
    }
  };

  const openBatchLog = async (row: ConsumeBioLogRow) => {
    setLogRow(row);
    setLogOpen(true);
    setLogRunning(!row.endTime);
    try {
      const result = await fetchBioLog(row.logId);
      setLogRow(result.row);
      setLogRunning(result.running);
    } catch {
      /* 详情失败时仍展示列表行 */
    }
  };

  const retryBatchLog = async (row: ConsumeBioLogRow) => {
    try {
      const result = await retryBioLog(row.logId);
      message.success(`已生成重试批次 ${result.batchNo}，共 ${intText(result.personTotal)} 人`);
      setLogOpen(false);
      void loadBatchLogs();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '重试失败');
    }
  };

  const retryNameLogs = async () => {
    if (checkedLogIds.length === 0) return;
    try {
      const result = await retryBioNameLogs({ LogIds: checkedLogIds });
      message.success(result.message || summarizeResults(result.results));
      void loadNameLogs();
      void loadBatchLogs();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '重新下传失败');
    }
  };

  /* ---------------- 列定义 ---------------- */

  const personColumns: ColumnsType<ConsumeBioPersonRow> = [
    { title: '人员编号', dataIndex: 'personNo', width: 120 },
    { title: '姓名', dataIndex: 'personName', width: 110, render: (value?: string) => value || '-' },
    { title: '部门', dataIndex: 'deptName', width: 150, render: (value?: string) => value || '-' },
    {
      title: '注册特征',
      dataIndex: 'regCount',
      width: 90,
      align: 'right',
      render: (value: number) => intText(value),
    },
    {
      title: '特征类型',
      key: 'feature',
      width: 150,
      render: (_, row) => (
        <Space size={4} wrap>
          {row.hasFace ? <Tag color="blue">人脸</Tag> : null}
          {row.hasVein ? <Tag color="purple">掌静脉</Tag> : null}
          {row.hasPhoto ? <Tag color="green">照片</Tag> : null}
          {!row.hasFace && !row.hasVein && !row.hasPhoto ? <Tag>无</Tag> : null}
        </Space>
      ),
    },
    {
      title: '终端权限',
      dataIndex: 'userTypeText',
      width: 100,
      render: (value: string | null | undefined, row) =>
        value || USER_TYPE_OPTIONS.find((item) => item.value === row.userType)?.label || '-',
    },
    {
      title: '可下发',
      dataIndex: 'canSync',
      width: 90,
      render: (value: boolean) => (value ? <Tag color="green">可以</Tag> : <Tag color="gold">需补特征</Tag>),
    },
  ];

  const batchColumns: ColumnsType<ConsumeBioLogRow> = [
    { title: '终端', key: 'moc', width: 170, render: (_, row) => `${row.mocNo ?? '-'} ${row.mocName ?? ''}` },
    { title: '操作', dataIndex: 'opText', width: 120, render: (value?: string) => value || '-' },
    { title: '人数', dataIndex: 'personTotal', width: 80, align: 'right', render: (value: number) => intText(value) },
    { title: '成功', dataIndex: 'successCount', width: 80, align: 'right', render: (value: number) => intText(value) },
    {
      title: '失败',
      dataIndex: 'failCount',
      width: 80,
      align: 'right',
      render: (value: number) => (value > 0 ? <span className="consume-danger">{intText(value)}</span> : intText(value)),
    },
    { title: '开始', dataIndex: 'startTime', width: 160, render: (value?: string) => formatTime(value) },
    {
      title: '结束',
      dataIndex: 'endTime',
      width: 150,
      render: (value?: string) => (value ? formatTime(value) : <Tag color="processing">进行中</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => void openBatchLog(row)}>
          详情
        </Button>
      ),
    },
  ];

  const nameColumns: ColumnsType<ConsumeBioNameLogRow> = [
    { title: '下发时间', dataIndex: 'uploadTime', width: 160, render: (value?: string) => formatTime(value) },
    { title: '终端', key: 'moc', width: 170, render: (_, row) => `${row.mocNo ?? '-'} ${row.mocName ?? ''}` },
    { title: '人员编号', dataIndex: 'personNo', width: 110, render: (value?: string) => value || '-' },
    { title: '姓名', dataIndex: 'personName', width: 110, render: (value?: string) => value || '-' },
    { title: '部门', dataIndex: 'deptName', width: 150, render: (value?: string) => value || '-' },
    {
      title: '结果',
      dataIndex: 'state',
      width: 110,
      render: (value: number, row) =>
        value === 1 ? (
          <Tag color="green">{row.stateText || '下传成功'}</Tag>
        ) : value === -1 ? (
          <Tag color="red">{row.stateText || '下传失败'}</Tag>
        ) : (
          <Tag color="gold">{row.stateText || '未执行'}</Tag>
        ),
    },
    { title: '失败原因', dataIndex: 'errorMsg', render: (value?: string) => value || '-' },
  ];

  /* ---------------- 渲染 ---------------- */

  const actionTitle: Record<Exclude<ActionKind, null>, string> = {
    upload: '上传员工信息到消费机',
    download: '从消费机下载员工信息',
    delete: '删除消费机员工信息',
    clear: '清空消费机全部员工信息',
    unenroll: '注销员工生物识别信息',
    userType: '修改员工终端机权限',
  };

  const renderActionBody = () => {
    switch (action) {
      case 'upload':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Radio.Group
              value={scopeMode}
              onChange={(event) => {
                setScopeMode(event.target.value);
                setScope(null);
                void runPreview(event.target.value);
              }}
              optionType="button"
              options={[
                { value: 'all', label: '全部在册人员' },
                { value: 'dept', label: '按部门' },
                { value: 'persons', label: '已勾选人员' },
              ]}
            />
            {scopeMode === 'dept' ? (
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                style={{ width: '100%' }}
                placeholder="选择部门（含下级）"
                value={deptNo}
                onChange={(value) => {
                  setDeptNo(value);
                  setScope(null);
                  void runPreview('dept');
                }}
                options={deptOptions}
              />
            ) : null}
            <Space size={12}>
              <Switch checked={increment} disabled={scopeMode !== 'all'} onChange={setIncrement} />
              <Typography.Text>
                增量下发（只发变化人员）；按部门或按人勾选时逐人强制下发，不受此开关影响
              </Typography.Text>
            </Space>
            <Typography.Text type="secondary">
              预演以第一台勾选终端 {checkedMocs[0] ?? '-'} 为准；确认后对全部勾选终端逐台受理。
            </Typography.Text>
            {scopeLoading ? (
              <Spin />
            ) : scope ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space size={16} wrap>
                  <span>
                    范围内 <b>{intText(scope.total)}</b> 人
                  </span>
                  <span>
                    可下发 <b>{intText(scope.withFeature)}</b> 人
                  </span>
                  <span>
                    跳过 <b>{intText(scope.total - scope.withFeature)}</b> 人
                  </span>
                  {scope.truncated ? <Tag color="gold">明细已截断</Tag> : null}
                </Space>
                {scope.skipped.length > 0 ? (
                  <Table
                    size="small"
                    rowKey={(row) => String(row.personNo ?? '')}
                    dataSource={scope.skipped}
                    pagination={false}
                    scroll={{ y: 180 }}
                    columns={[
                      { title: '人员编号', dataIndex: 'personNo', width: 110, render: (v?: string) => v || '-' },
                      { title: '姓名', dataIndex: 'personName', width: 100, render: (v?: string) => v || '-' },
                      { title: '跳过原因', dataIndex: 'reason', render: (v?: string) => v || '-' },
                    ]}
                  />
                ) : (
                  <Typography.Text type="success">没有需要跳过的人员</Typography.Text>
                )}
              </Space>
            ) : (
              <Typography.Text type="secondary">暂无预演结果</Typography.Text>
            )}
            {hasModel4 ? (
              <Typography.Text type="warning">勾选终端包含机型 4，按人操作会被服务端拒绝（V1303）</Typography.Text>
            ) : null}
          </Space>
        );
      case 'download':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Radio.Group
              value={downloadAll ? 'all' : 'persons'}
              onChange={(event) => setDownloadAll(event.target.value === 'all')}
              optionType="button"
              options={[
                { value: 'persons', label: `已勾选人员（${checkedPersons.length}）` },
                { value: 'all', label: '下载所有员工信息' },
              ]}
            />
            <Typography.Text type="secondary">
              从终端取回人员与特征写入库中；终端上已不存在的特征不会在库内被删除。
            </Typography.Text>
          </Space>
        );
      case 'delete':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              将从 {checkedMocs.length} 台终端上删除勾选的 {checkedPersons.length} 人，删除后该人员无法在这些终端上消费。
            </Typography.Paragraph>
            <Typography.Text>请输入「删除」两字以确认：</Typography.Text>
            <Input value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="删除" />
          </Space>
        );
      case 'clear':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              清空后终端上没有可用人员，直到重新下发。请为每台终端输入其编号以确认：
            </Typography.Paragraph>
            {selectedDevices.map((item) => (
              <Input
                key={item.mocNo}
                addonBefore={`${item.mocNo} ${item.mocName ?? ''}`.trim()}
                placeholder={`输入 ${item.mocNo} 确认`}
                value={confirmMap[item.mocNo] ?? ''}
                onChange={(event) => setConfirmMap((prev) => ({ ...prev, [item.mocNo]: event.target.value }))}
              />
            ))}
          </Space>
        );
      case 'unenroll':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              注销后库内特征标记为删除 {checkedMocs.length > 0 ? `，并同步删除 ${checkedMocs.length} 台终端上的特征` : '，不在终端上删除'}。
            </Typography.Paragraph>
            <Typography.Text>请输入「注销」两字以确认：</Typography.Text>
            <Input value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="注销" />
          </Space>
        );
      case 'userType':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Text>对勾选的 {checkedPersons.length} 人设置终端机权限：</Typography.Text>
            <Select style={{ width: 220 }} value={userType} onChange={setUserType} options={USER_TYPE_OPTIONS} />
            <Typography.Text type="secondary">权限写在 ST_Fingerprint.User_type，随下次名单下发生效。</Typography.Text>
          </Space>
        );
      default:
        return null;
    }
  };

  /** 组织结构树：放在「生物识别信息设置」页签内，页签切换时不丢失选择 */
  const renderDeptTree = () => (
    <aside>
      <Card
        size="small"
        className="system-context-card"
        title="组织结构"
        extra={
          <Button size="small" type="text" icon={<ReloadOutlined />} onClick={loadDeptTree}>
            刷新
          </Button>
        }
      >
        <CardDeptSearchRow
          keyword={deptKeyword}
          onKeywordChange={setDeptKeyword}
          showDisabled={showDisabled}
          disabledCount={disabledDeptCount}
          onToggleDisabled={() => setShowDisabled((prev) => !prev)}
        />
        <CardDeptTreePanel
          nodes={treeDeptNodes}
          loading={deptLoading}
          selectedKey={cardDeptId}
          keyword={deptKeyword}
          onSelect={(value) => selectCardDept(value)}
        />
        <div className="card-tree-footer">
          <span className="card-muted">
            {deptKeyword.trim()
              ? `匹配 ${matchedDeptCount} 个部门`
              : showDisabled && disabledDeptCount > 0
                ? `共 ${treeDeptNodes.length} 个部门（含 ${disabledDeptCount} 个停用）`
                : `共 ${treeDeptNodes.length} 个部门${disabledDeptCount > 0 ? `，已隐藏 ${disabledDeptCount} 个停用` : ''}`}
          </span>
          <Button size="small" type="link" disabled={!cardDeptId} onClick={() => selectCardDept(null)}>
            清除
          </Button>
        </div>
      </Card>
    </aside>
  );

  const renderSettingTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={8}>
          <Button type="primary" icon={<CloudUploadOutlined />} disabled={!canSync} onClick={() => openAction('upload')}>
            上传员工信息
          </Button>
          <Button icon={<CloudDownloadOutlined />} disabled={!canSync} onClick={() => openAction('download')}>
            下载员工信息
          </Button>
          <Button icon={<DeleteOutlined />} disabled={!canSync} onClick={() => openAction('delete')}>
            删除终端人员
          </Button>
          <Button danger icon={<ClearOutlined />} disabled={!canSync} onClick={() => openAction('clear')}>
            清空终端人员
          </Button>
          <Button icon={<StopOutlined />} disabled={!canSync} onClick={() => openAction('unenroll')}>
            注销生物识别信息
          </Button>
          <Button icon={<UserSwitchOutlined />} disabled={!canUpdate} onClick={() => openAction('userType')}>
            修改终端机权限
          </Button>
          <Tooltip title="刷新人员">
            <Button type="text" icon={<ReloadOutlined />} onClick={() => void loadPersons()} />
          </Tooltip>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          已勾选 {checkedMocs.length} 台终端、{checkedPersons.length} 人；勾选是全局的，切换页签不丢失。
        </Typography.Text>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <Typography.Text type="secondary">
            部门：{deptNo || '全部（含下级）'}（在当前页签左侧组织结构树中选择）
          </Typography.Text>
          <Input
            allowClear
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder="人员编号 / 姓名 / 卡号"
            value={personKeyword}
            onChange={(event) => setPersonKeyword(event.target.value)}
            onPressEnter={() => {
              setPersonPage(1);
              void loadPersons();
            }}
          />
          <Space size={6}>
            <Switch checked={onlyRegistered} onChange={setOnlyRegistered} />
            <span className="consume-muted">只看已注册特征</span>
          </Space>
          <Button
            type="primary"
            onClick={() => {
              setPersonPage(1);
              void loadPersons();
            }}
          >
            查询
          </Button>
          <Button
            onClick={() => {
              setCheckedPersons(persons.map((row) => row.personNo ?? '').filter(Boolean));
            }}
          >
            全选本页
          </Button>
          <Button onClick={() => setCheckedPersons([])}>清空勾选</Button>
          <span className="consume-muted">共 {intText(personTotal)} 人</span>
        </Space>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey={(row) => row.personNo ?? String(row.personId)}
          size="small"
          loading={personLoading}
          dataSource={persons}
          columns={personColumns}
          rowSelection={{
            selectedRowKeys: checkedPersons,
            onChange: (keys) => setCheckedPersons(keys.map((key) => String(key))),
          }}
          pagination={{
            current: personPage,
            pageSize: personPageSize,
            total: personTotal,
            showSizeChanger: true,
            showTotal: (total) => `共 ${intText(total)} 人`,
            onChange: (page, size) => {
              setPersonPage(page);
              setPersonPageSize(size);
            },
          }}
          scroll={{ x: 900 }}
          locale={{ emptyText: <ConsumeEmpty text="没有符合条件的人员" /> }}
        />
      </Card>

    </Space>
  );

  /** 下发批次：每次批量操作的汇总结果，独立页签展示 */
  const renderBatchTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">终端</span>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 200 }}
            placeholder="全部终端"
            value={batchMocNo}
            onChange={(value) => { setBatchMocNo(value); setBatchPage(1); }}
            options={deviceOptions}
          />
          <span className="consume-muted">操作</span>
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部操作"
            value={batchOpType}
            onChange={(value) => { setBatchOpType(value); setBatchPage(1); }}
            options={batchOpTypes}
          />
          <span className="consume-muted">起始时间</span>
          <DatePicker
            showTime
            allowClear
            style={{ width: 190 }}
            value={batchFrom}
            onChange={(value) => { setBatchFrom(value); setBatchPage(1); }}
          />
          <Button type="primary" onClick={() => { setBatchPage(1); void loadBatchLogs(); }}>
            查询
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void loadBatchLogs()}>
            刷新
          </Button>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          批次为每次下发的汇总结果，点「详情」查看逐人成功/失败明细；进行中的批次可稍后刷新查看。
        </Typography.Text>
      </Card>
      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="logId"
          size="small"
          loading={batchLoading}
          dataSource={batchLogs}
          columns={batchColumns}
          pagination={{
            current: batchPage,
            pageSize: batchPageSize,
            total: batchTotal,
            showSizeChanger: true,
            showTotal: (total) => `共 ${intText(total)} 条`,
            onChange: (page, size) => { setBatchPage(page); setBatchPageSize(size); },
          }}
          scroll={{ x: 1000 }}
          locale={{ emptyText: <ConsumeEmpty text="暂无下发批次" /> }}
        />
      </Card>
    </Space>
  );

  const renderLogTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">终端</span>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 200 }}
            placeholder="全部终端"
            value={logMocNo}
            onChange={(value) => {
              setLogMocNo(value);
              setNamePage(1);
            }}
            options={deviceOptions}
          />
          <span className="consume-muted">起始时间</span>
          <DatePicker
            showTime
            allowClear={false}
            style={{ width: 190 }}
            value={logFrom}
            onChange={(value) => value && setLogFrom(value)}
          />
          <span className="consume-muted">结果</span>
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部"
            value={logState}
            onChange={(value) => {
              setLogState(value);
              setNamePage(1);
            }}
            options={nameStates.length > 0 ? nameStates : [{ value: 1, label: '下传成功' }]}
          />
          <Input
            allowClear
            style={{ width: 180 }}
            prefix={<SearchOutlined />}
            placeholder="人员编号 / 姓名"
            value={logKeyword}
            onChange={(event) => setLogKeyword(event.target.value)}
            onPressEnter={() => {
              setNamePage(1);
              void loadNameLogs();
            }}
          />
          <Button type="primary" onClick={() => {
            setNamePage(1);
            void loadNameLogs();
          }}>
            查询
          </Button>
          <Button
            icon={<UndoOutlined />}
            disabled={!canSync || checkedLogIds.length === 0}
            onClick={() => void retryNameLogs()}
          >
            重新下传（{checkedLogIds.length}）
          </Button>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          日志由消费服务写入 st_moc_upload_name_log，BS 只读并触发重试，不修改历史行。
        </Typography.Text>
      </Card>

      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="logId"
          size="small"
          loading={nameLoading}
          dataSource={nameLogs}
          columns={nameColumns}
          rowSelection={{
            selectedRowKeys: checkedLogIds,
            onChange: (keys) => setCheckedLogIds(keys.map((key) => Number(key))),
          }}
          pagination={{
            current: namePage,
            pageSize: namePageSize,
            total: nameTotal,
            showSizeChanger: true,
            showTotal: (total) => `共 ${intText(total)} 条`,
            onChange: (page, size) => {
              setNamePage(page);
              setNamePageSize(size);
            },
          }}
          scroll={{ x: 1000 }}
          locale={{ emptyText: <ConsumeEmpty text="该范围内没有下传记录" /> }}
        />
      </Card>
    </Space>
  );

  return (
    <div className="system-page biometric-device-layout">
      <aside>
        <Card
          className="system-context-card"
          styles={{ body: { padding: 14 } }}
        extra={
          <Tooltip title="刷新终端">
            <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void loadDevices()} />
          </Tooltip>
        }
      >
        <p className="system-context-title">
          生物识别终端（机型 2–11） · 联机 {onlineCount}/{devices.length}
        </p>
        <Input
          allowClear
          size="small"
          className="system-context-search"
          prefix={<SearchOutlined />}
          placeholder="搜索编号 / 名称 / 序列号"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <Space size={8} style={{ marginBottom: 6 }}>
          <Button
            size="small"
            type="link"
            style={{ padding: 0 }}
            onClick={() => setCheckedMocs(devices.map((item) => item.mocNo))}
          >
            全选
          </Button>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setCheckedMocs([])}>
            全清
          </Button>
          <Typography.Text type="secondary">已选 {checkedMocs.length} 台</Typography.Text>
        </Space>
        <div className="system-context-list">
          <Spin spinning={deviceLoading}>
            {devices.length === 0 ? (
              <ConsumeEmpty text="暂无生物识别终端" />
            ) : (
              devices.map((item) => {
                const checked = checkedMocs.includes(item.mocNo);
                const capacity = item.faceCapacity ?? 0;
                const used = item.faceCount ?? 0;
                return (
                  <div
                    key={item.mocNo}
                    className={`system-context-item consume-device-item${item.mocNo === activeMoc ? ' is-active' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setActiveMoc(item.mocNo)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setActiveMoc(item.mocNo);
                    }}
                  >
                    <Checkbox
                      checked={checked}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) =>
                        setCheckedMocs((prev) =>
                          event.target.checked ? [...prev, item.mocNo] : prev.filter((no) => no !== item.mocNo),
                        )
                      }
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>
                        {item.mocName ?? item.mocNo}
                        {item.runningBatches > 0 ? <Tag color="processing">下发中</Tag> : null}
                        {item.commStatus === 1 ? <Tag color="green">联机</Tag> : <Tag>脱机</Tag>}
                      </strong>
                      <span>
                        {item.mocNo} · {useTypeLabel(item.kqUseType)}
                      </span>
                      <span>
                        容量 {capacity > 0 ? `${intText(used)}/${intText(capacity)}` : '未配置'}
                        {item.lastSyncTime ? ` · 上次 ${formatTime(item.lastSyncTime)}` : ''}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </Spin>
        </div>
      </Card>
      </aside>

      <section className="system-workspace">
        <ConsumePageHeader
          title="生物识别消费机管理"
          description={
            '把库中人员与特征下发到终端、把终端上的人员与特征取回库中、清洗终端上的错误数据\n' +
            '勾选终端后执行动作；机型 4 不支持按人操作，6–11 走服务端通道，下发人数受设备容量限制'
          }
          extra={
            <Space>
              <Tag color="blue">人员 {intText(personTotal)}</Tag>
              <Tag color="green">联机 {onlineCount}</Tag>
              <Tag>终端 {devices.length}</Tag>
            </Space>
          }
        />

        <ConsumeHint
          items={[
            checkedMocs.length === 0 ? '尚未勾选终端：所有下发与清洗动作都需要先勾选终端' : null,
            hasModel4 ? '勾选终端包含机型 4（人脸 F5501/F5502），不支持上传人员与删除终端人员（V1303）' : null,
            selectedDevices.some((item) => (item.faceCapacity ?? 0) > 0 && (item.faceCount ?? 0) >= (item.faceCapacity ?? 0))
              ? '有终端已下发人数达到人脸库容量，继续下发会失败，请先清理或扩容（V1305）'
              : null,
            selectedDevices.some((item) => item.runningBatches > 0)
              ? '有终端存在进行中的批次，同一终端同一时刻只允许一个批次（V1306）'
              : null,
          ]}
        />

        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'setting',
              label: '生物识别信息设置',
              children: (
                <div className="system-page">
                  {renderDeptTree()}
                  <section className="system-workspace">{renderSettingTab()}</section>
                </div>
              ),
            },
            { key: 'logs', label: '名单下传日志', children: renderLogTab() },
            { key: 'batches', label: '下发批次', children: renderBatchTab() },
          ]}
        />
      </section>

      {/* 十个动作共用受理弹窗 */}
      <Modal
        title={action ? actionTitle[action] : ''}
        open={action !== null}
        onCancel={() => setAction(null)}
        onOk={() => void runAction()}
        confirmLoading={actionBusy}
        okText="确认执行"
        width={action === 'upload' ? 760 : 560}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            作用于已勾选终端：{checkedMocs.length > 0 ? checkedMocs.join('、') : '（未勾选）'}
          </Typography.Text>
          {checkedPersonRows.length > 0 ? (
            <Typography.Text type="secondary">
              已勾选人员：{checkedPersonRows.slice(0, 6).map((row) => `${row.personNo ?? ''} ${row.personName ?? ''}`.trim()).join('、')}
              {checkedPersonRows.length > 6 ? ` 等 ${checkedPersonRows.length} 人` : ''}
            </Typography.Text>
          ) : null}
          {renderActionBody()}
        </Space>
      </Modal>

      {/* 批次详情 */}
      <Modal
        title={logRow ? `批次详情：${logRow.batchNo ?? ''}` : '批次详情'}
        open={logOpen}
        onCancel={() => setLogOpen(false)}
        width={640}
        footer={
          <Space>
            <Button onClick={() => setLogOpen(false)}>关闭</Button>
            {logRow && logRow.failCount > 0 ? (
              <Button type="primary" icon={<UndoOutlined />} disabled={!canSync} onClick={() => void retryBatchLog(logRow)}>
                重试失败人员
              </Button>
            ) : null}
          </Space>
        }
      >
        {logRow ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'device', label: '终端', children: `${logRow.mocNo ?? '-'} ${logRow.mocName ?? ''}` },
                { key: 'op', label: '操作', children: logRow.opText || '-' },
                { key: 'total', label: '人数', children: intText(logRow.personTotal) },
                { key: 'result', label: '成功/失败', children: `${intText(logRow.successCount)} / ${intText(logRow.failCount)}` },
                { key: 'start', label: '开始', children: formatTime(logRow.startTime) },
                { key: 'end', label: '结束', children: logRunning ? '进行中' : formatTime(logRow.endTime) },
                { key: 'user', label: '操作人', children: logRow.opUser || '-' },
              ]}
            />
            <Typography.Paragraph style={{ margin: 0 }} type="secondary">
              {logRow.detail || '无附加说明'}
            </Typography.Paragraph>
          </Space>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未选择批次" />
        )}
      </Modal>

      {/* 操作结果明细：逐台列出受理结果，避免 toast 一闪而过看不到结果 */}
      <Modal
        title={actionResult ? `执行结果：${actionResult.title}` : '执行结果'}
        open={resultOpen}
        onCancel={() => setResultOpen(false)}
        width={720}
        footer={
          <Space>
            <Button
              onClick={() => {
                setResultOpen(false);
                setBatchPage(1);
                setActiveTab('batches');
                void loadBatchLogs();
              }}
            >
              查看批次
            </Button>
            <Button type="primary" onClick={() => setResultOpen(false)}>知道了</Button>
          </Space>
        }
        destroyOnClose
      >
        {actionResult ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text type="secondary">{actionResult.summary}</Typography.Text>
            {actionResult.rows.length > 0 ? (
              <Table
                size="small"
                rowKey={(row, index) => `${row.mocNo || 'row'}-${index}`}
                dataSource={actionResult.rows}
                pagination={false}
                scroll={{ y: 360 }}
                columns={[
                  { title: '终端', dataIndex: 'mocNo', width: 110, render: (v?: string) => v || '-' },
                  {
                    title: '结果',
                    dataIndex: 'ok',
                    width: 90,
                    render: (ok: boolean) => (ok ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>),
                  },
                  {
                    title: '人数',
                    dataIndex: 'personTotal',
                    width: 80,
                    align: 'right',
                    render: (v?: number) => (v == null ? '-' : intText(v)),
                  },
                  { title: '批次号', dataIndex: 'batchNo', width: 170, render: (v?: string) => v || '-' },
                  {
                    title: '说明',
                    dataIndex: 'message',
                    render: (v: string | undefined, row: BioActionResultRow) =>
                      row.running ? `${v || ''}（进行中）` : v || '-',
                  },
                ]}
              />
            ) : (
              <Typography.Text type="secondary">本次操作无逐台终端结果（已按人员范围直接更新库内数据）。</Typography.Text>
            )}
            <Typography.Text type="secondary">
              异步批次可在「下发批次」页签查看进度，点「详情」查看成功/失败人数。
            </Typography.Text>
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}
