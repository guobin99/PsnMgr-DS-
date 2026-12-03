import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  TreeSelect,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleOutlined, CloudDownloadOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { fetchCardDeptTree } from '@/services/card';
import { fetchAccountTypes, searchPersonal } from '@/services/cardAccount';
import {
  clearSubsidy,
  collectSubsidy,
  createSubsidyBatch,
  fetchSubsidyBatch,
  fetchSubsidyBatches,
  previewSubsidy,
  reverseSubsidyBatch,
  revokeSubsidyCollect,
  runSubsidyBatch,
} from '@/services/cardFund';
import type { CardDeptNode } from '@/types/card';
import type { CardAccountTypeRow } from '@/types/cardAccount';
import type {
  CardSubsidyBatchDetail,
  CardSubsidyBatchItemRow,
  CardSubsidyBatchRow,
  CardSubsidyCollectResult,
  CardSubsidyPersonRow,
  CardSubsidyPreviewResult,
} from '@/types/cardFund';
import { formatDateTime } from './shared';
import { cardStateTag, money, newRequestNo as makeRequestNo } from './accountShared';
import {
  BATCH_STATUS_OPTIONS,
  batchItemStatusTag,
  batchStatusTag,
  toMoneyText,
} from './fundShared';
import ReadCardButton from '@/components/CardReader/ReadCardButton';

interface IssueFormValues {
  SubsidyDate: Dayjs;
  Amount: number;
  DataType: number;
  DeptIds?: number[];
  TypeNos?: string[];
  PersonIds?: number[];
  Remark?: string;
}

interface CollectLogRow extends CardSubsidyCollectResult {
  personName?: string | null;
  /** 撤销成功后置为 true，按钮转为已撤销 */
  revoked?: boolean;
}

/** 人员下拉项：label 用于展示，name 单独留存用于领取记录回显 */
interface PersonOption {
  value: number;
  label: string;
  name: string;
}

/** 部门树节点，与 TreeSelect 的 DefaultOptionType 兼容 */
interface DeptTreeNode {
  value: number;
  title: string;
  children: DeptTreeNode[];
}

const DATA_TYPE_OPTIONS = [
  { value: 0, label: '新发' },
  { value: 1, label: '补发' },
];

/**
 * 补贴发放：三段式（发放设置 / 批次与名单 / 动作区）。
 * 发放分两阶段：先建批次只写名单，再逐人一个事务写 ST_Subsidy 与 ST_Card。
 * 只使用补贴的帐户类别（Is_OnlySubsidy = 1）补贴余额被本次金额覆盖，其他帐户类别累加。
 */
export default function SubsidyPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [issueForm] = Form.useForm<IssueFormValues>();
  const [collectForm] = Form.useForm<{ PersonId?: number; Amount?: number; Remark?: string }>();
  const [clearForm] = Form.useForm<{
    SubsidyRange: [Dayjs, Dayjs];
    ConsumeRange: [Dayjs, Dayjs];
    ConfirmText: string;
  }>();

  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [typeOptions, setTypeOptions] = useState<CardAccountTypeRow[]>([]);
  const [typeForbidden, setTypeForbidden] = useState<string | null>(null);
  const [personOptions, setPersonOptions] = useState<PersonOption[]>([]);

  const [preview, setPreview] = useState<CardSubsidyPreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingRequest, setPendingRequest] = useState<IssueFormValues | null>(null);

  const [batches, setBatches] = useState<CardSubsidyBatchRow[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchStatus, setBatchStatus] = useState<string | undefined>();
  const [batchRange, setBatchRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(60, 'day'), dayjs()]);
  const [batchPage, setBatchPage] = useState(1);
  const [batchPageSize, setBatchPageSize] = useState(20);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<CardSubsidyBatchDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseTarget, setReverseTarget] = useState<string | null>(null);

  const [collectOpen, setCollectOpen] = useState(false);
  const [collectSaving, setCollectSaving] = useState(false);
  const [collectLogs, setCollectLogs] = useState<CollectLogRow[]>([]);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<CollectLogRow | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    fetchCardDeptTree(true)
      .then(setDeptNodes)
      .catch(() => setDeptNodes([]));
    fetchAccountTypes({ includeDisabled: false })
      .then((result) => {
        setTypeOptions(result.items);
        setTypeForbidden(null);
      })
      .catch((error) => {
        setTypeOptions([]);
        setTypeForbidden(error instanceof Error ? error.message : '帐户类别列表不可用');
      });
  }, []);

  const deptTreeData = useMemo<DeptTreeNode[]>(() => {
    const map = new Map<number, DeptTreeNode>();
    deptNodes.forEach((node) => {
      map.set(node.deptId, {
        value: node.deptId,
        title: `${node.deptName ?? '未命名部门'}${node.isDel ? '（已停用）' : ''}`,
        children: [],
      });
    });
    const roots: DeptTreeNode[] = [];
    deptNodes.forEach((node) => {
      const current = map.get(node.deptId);
      if (!current) return;
      const parent = node.parentId != null ? map.get(node.parentId) : undefined;
      if (parent) parent.children.push(current);
      else roots.push(current);
    });
    return roots;
  }, [deptNodes]);

  const loadBatches = useCallback(() => {
    setBatchLoading(true);
    fetchSubsidyBatches({
      status: batchStatus,
      dateFrom: batchRange[0].format('YYYY-MM-DD'),
      dateTo: batchRange[1].format('YYYY-MM-DD'),
      page: batchPage,
      pageSize: batchPageSize,
    })
      .then((result) => {
        setBatches(result.items);
        setBatchTotal(result.total);
      })
      .catch(() => {
        setBatches([]);
        setBatchTotal(0);
      })
      .finally(() => setBatchLoading(false));
  }, [batchStatus, batchRange, batchPage, batchPageSize]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  const buildPayload = (values: IssueFormValues) => ({
    SubsidyDate: values.SubsidyDate.format('YYYY-MM-DD'),
    Amount: toMoneyText(values.Amount),
    DataType: values.DataType ?? 0,
    Scope: {
      DeptIds: values.DeptIds ?? [],
      TypeNos: values.TypeNos ?? [],
      PersonIds: values.PersonIds ?? [],
    },
    Remark: values.Remark?.trim() || undefined,
  });

  const handlePreview = async () => {
    const values = await issueForm.validateFields();
    setPreviewing(true);
    try {
      const result = await previewSubsidy({ ...buildPayload(values), RequestNo: makeRequestNo() });
      setPreview(result);
      message.success(`命中 ${result.personCount} 人，计划金额 ¥${toMoneyText(result.totalAmount)}`);
    } catch (error) {
      setPreview(null);
      message.error(error instanceof Error ? error.message : '预览失败');
    } finally {
      setPreviewing(false);
    }
  };

  const openConfirm = async () => {
    const values = await issueForm.validateFields();
    if (!preview) {
      message.warning('请先预览发放范围');
      return;
    }
    setPendingRequest(values);
    setConfirmOpen(true);
  };

  const submitBatch = async () => {
    if (!pendingRequest) return;
    setCreating(true);
    let batchNo = '';
    try {
      const created = await createSubsidyBatch({ ...buildPayload(pendingRequest), RequestNo: makeRequestNo() });
      batchNo = created.batchNo;
      message.success(`批次 ${created.batchNo} 已生成，共 ${created.personCount} 人`);
      setConfirmOpen(false);
      setBatchPage(1);
      loadBatches();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '生成批次失败');
      setCreating(false);
      return;
    }

    // 批次已生成，执行失败不回滚名单，可在列表中重试失败项
    try {
      const run = await runSubsidyBatch(batchNo);
      if (run.status === 'DONE') message.success(`批次 ${run.batchNo} 全部发放成功（${run.successCount} 人）`);
      else message.warning(`批次 ${run.batchNo} 执行完成：成功 ${run.successCount} 人，失败 ${run.failCount} 人`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '执行批次失败，可在批次列表中重试');
    } finally {
      setCreating(false);
      loadBatches();
      setDetailOpen(true);
      setDetailLoading(true);
      try {
        setDetail(await fetchSubsidyBatch(batchNo));
      } catch {
        setDetail(null);
      } finally {
        setDetailLoading(false);
      }
    }
  };

  const openDetail = async (batchNo: string) => {
    setDetailOpen(true);
    setDetail(null);
    setDetailLoading(true);
    try {
      setDetail(await fetchSubsidyBatch(batchNo));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取批次详情失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRun = async (batchNo: string) => {
    setRunning(true);
    try {
      const result = await runSubsidyBatch(batchNo);
      message.success(
        `批次 ${result.batchNo} 执行完成：成功 ${result.successCount} 人，失败 ${result.failCount} 人，跳过 ${result.thisRunSkipped} 人`,
      );
      loadBatches();
      if (detailOpen) setDetail(await fetchSubsidyBatch(batchNo));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '执行批次失败');
    } finally {
      setRunning(false);
    }
  };

  const handleReverse = async () => {
    if (!reverseTarget) return;
    setReversing(true);
    try {
      const result = await reverseSubsidyBatch(reverseTarget, reverseReason.trim() || undefined);
      message.success(`批次 ${result.batchNo} 已冲正：成功 ${result.reversed} 笔，失败 ${result.failed} 笔`);
      setReverseOpen(false);
      setReverseTarget(null);
      setReverseReason('');
      loadBatches();
      if (detailOpen) setDetail(await fetchSubsidyBatch(result.batchNo));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '冲正失败');
    } finally {
      setReversing(false);
    }
  };

  const searchPersons = useCallback((keyword: string) => {
    if (!keyword.trim()) {
      setPersonOptions([]);
      return;
    }
    searchPersonal({ keyword: keyword.trim(), personScope: 'active', page: 1, pageSize: 20 })
      .then((result) =>
        setPersonOptions(
          result.items.map((item) => ({
            value: item.personId,
            name: item.personName ?? '',
            label: `${item.personName ?? ''}（${item.personNo ?? '-'}）${item.cardNo ? ` · ${item.cardNo}` : ''}`,
          })),
        ),
      )
      .catch(() => setPersonOptions([]));
  }, []);

  /**
   * 读卡查人：按卡号查在册人员；唯一命中直接返回 personId，
   * 多条命中时把候选放进下拉让操作员自己选（避免同卡号多账户时误选）。
   */
  const scanPersonByCardNo = useCallback(async (cardNo: string): Promise<number | undefined> => {
    try {
      const result = await searchPersonal({ keyword: cardNo, personScope: 'active', page: 1, pageSize: 20 });
      setPersonOptions(
        result.items.map((item) => ({
          value: item.personId,
          name: item.personName ?? '',
          label: `${item.personName ?? ''}（${item.personNo ?? '-'}）${item.cardNo ? ` · ${item.cardNo}` : ''}`,
        })),
      );
      return result.items.length === 1 ? result.items[0].personId : undefined;
    } catch {
      return undefined;
    }
  }, []);

  const submitCollect = async () => {
    const values = await collectForm.validateFields();
    if (!values.PersonId) {
      message.warning('请选择领取人');
      return;
    }
    setCollectSaving(true);
    try {
      const result = await collectSubsidy({
        PersonId: values.PersonId,
        Amount: values.Amount ? toMoneyText(values.Amount) : undefined,
        Remark: values.Remark?.trim() || undefined,
        RequestNo: makeRequestNo(),
      });
      const option = personOptions.find((item) => item.value === values.PersonId);
      setCollectLogs((prev) => [
        {
          ...result,
          personName: option?.name ?? null,
          revoked: false,
        },
        ...prev,
      ]);
      message.success(
        result.duplicate
          ? '重复提交，已返回首次领取结果'
          : `领取成功，补贴余额 ¥${toMoneyText(result.subsidyAfter)}`,
      );
      setCollectOpen(false);
      collectForm.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '领取登记失败');
    } finally {
      setCollectSaving(false);
    }
  };

  const submitRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      const result = await revokeSubsidyCollect(revokeTarget.idKey, revokeReason.trim() || undefined);
      setCollectLogs((prev) =>
        prev.map((item) => (item.idKey === revokeTarget.idKey ? { ...item, revoked: true } : item)),
      );
      message.success(`已撤销，补贴余额 ¥${toMoneyText(result.subsidyAfter)}`);
      setRevokeOpen(false);
      setRevokeTarget(null);
      setRevokeReason('');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '撤销失败');
    } finally {
      setRevoking(false);
    }
  };

  const submitClear = async () => {
    const values = await clearForm.validateFields();
    setClearing(true);
    try {
      const result = await clearSubsidy({
        SubsidyBegin: values.SubsidyRange[0].format('YYYY-MM-DD'),
        SubsidyEnd: values.SubsidyRange[1].format('YYYY-MM-DD'),
        ConsumeBegin: values.ConsumeRange[0].format('YYYY-MM-DD'),
        ConsumeEnd: values.ConsumeRange[1].format('YYYY-MM-DD'),
        ConfirmText: values.ConfirmText.trim(),
        RequestNo: makeRequestNo(),
      });
      message.success(`补贴清理已执行：${result.subsidyBegin}~${result.subsidyEnd}`);
      setClearOpen(false);
      clearForm.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '补贴清理失败');
    } finally {
      setClearing(false);
    }
  };

  const batchColumns: ColumnsType<CardSubsidyBatchRow> = [
    { title: '批次号', dataIndex: 'batchNo', key: 'batchNo', width: 140, render: (v: string) => <strong>{v}</strong> },
    {
      title: '补贴日期',
      dataIndex: 'subsidyDate',
      key: 'subsidyDate',
      width: 110,
      render: (v: string) => (v ? v.slice(0, 10) : '-'),
    },
    { title: '金额', dataIndex: 'amount', key: 'amount', width: 100, align: 'right', render: (v: number) => `¥${money(v)}` },
    { title: '人数', dataIndex: 'personCount', key: 'personCount', width: 80, align: 'right' },
    {
      title: '计划总额',
      dataIndex: 'totalAmount',
      key: 'totalAmount',
      width: 120,
      align: 'right',
      render: (v: number) => `¥${money(v)}`,
    },
    { title: '成功 / 失败', key: 'counts', width: 110, render: (_, record) => `${record.successCount} / ${record.failCount}` },
    { title: '状态', dataIndex: 'status', key: 'status', width: 110, render: (v: string | null) => batchStatusTag(v) },
    { title: '发放范围', dataIndex: 'scopeDesc', key: 'scopeDesc', render: (v: string | null) => v || '-' },
    { title: '创建人', dataIndex: 'createUser', key: 'createUser', width: 100, render: (v: string | null) => v || '-' },
    {
      title: '创建时间',
      dataIndex: 'createTime',
      key: 'createTime',
      width: 140,
      render: (v: string | null) => formatDateTime(v),
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      fixed: 'right',
      render: (_, record) => {
        const status = (record.status ?? '').toUpperCase();
        return (
          <Space size={4}>
            <Button type="link" size="small" onClick={() => openDetail(record.batchNo)}>
              查看
            </Button>
            {has('card:subsidy:issue') && ['DRAFT', 'PARTIAL', 'FAILED'].includes(status) ? (
              <Button type="link" size="small" loading={running} onClick={() => handleRun(record.batchNo)}>
                执行
              </Button>
            ) : null}
            {has('card:subsidy:issue') && ['DONE', 'PARTIAL'].includes(status) ? (
              <Button
                type="link"
                size="small"
                danger
                onClick={() => {
                  setReverseTarget(record.batchNo);
                  setReverseReason('');
                  setReverseOpen(true);
                }}
              >
                冲正
              </Button>
            ) : null}
          </Space>
        );
      },
    },
  ];

  const previewColumns: ColumnsType<CardSubsidyPersonRow> = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100 },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 170, render: (v: string | null) => v || '-' },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (v: string | null) => v || '-' },
    { title: '卡状态', dataIndex: 'cardState', key: 'cardState', width: 90, render: (v: number | null) => cardStateTag(v) },
    {
      title: '补贴规则',
      dataIndex: 'isOnlySubsidy',
      key: 'isOnlySubsidy',
      width: 120,
      render: (v: number) => (v === 1 ? <Tag color="blue">覆盖</Tag> : <Tag>累加</Tag>),
    },
    { title: '主账户', dataIndex: 'balance', key: 'balance', width: 110, align: 'right', render: (v: number | null) => `¥${money(v)}` },
    {
      title: '补贴余额',
      dataIndex: 'subsidyFund',
      key: 'subsidyFund',
      width: 110,
      align: 'right',
      render: (v: number | null) => `¥${money(v)}`,
    },
  ];

  const itemColumns: ColumnsType<CardSubsidyBatchItemRow> = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110, render: (v: string | null) => v || '-' },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100, render: (v: string | null) => v || '-' },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (v: string | null) => v || '-' },
    { title: '金额', dataIndex: 'amount', key: 'amount', width: 100, align: 'right', render: (v: number) => `¥${money(v)}` },
    { title: '结果', dataIndex: 'status', key: 'status', width: 100, render: (v: string | null) => batchItemStatusTag(v) },
    { title: '说明', dataIndex: 'errorMessage', key: 'errorMessage', render: (v: string | null) => v || '-' },
    { title: '时间', dataIndex: 'opTime', key: 'opTime', width: 140, render: (v: string | null) => formatDateTime(v) },
  ];

  const collectColumns: ColumnsType<CollectLogRow> = [
    { title: '领取记录号', dataIndex: 'idKey', key: 'idKey', width: 110 },
    { title: '人员', dataIndex: 'personName', key: 'personName', render: (v: string | null) => v || '-' },
    { title: '金额', dataIndex: 'amount', key: 'amount', width: 110, align: 'right', render: (v: number | null) => `¥${money(v)}` },
    { title: '凭证号', dataIndex: 'voucherNo', key: 'voucherNo', width: 150, render: (v: string | null) => v || '-' },
    { title: '时间', dataIndex: 'opTime', key: 'opTime', width: 150, render: (v: string | null) => formatDateTime(v) },
    {
      title: '操作',
      key: 'actions',
      width: 100,
      render: (_, record) =>
        record.revoked ? (
          <span className="card-muted">已撤销</span>
        ) : has('card:subsidy:collect') ? (
          <Button
            type="link"
            size="small"
            danger
            onClick={() => {
              setRevokeTarget(record);
              setRevokeReason('');
              setRevokeOpen(true);
            }}
          >
            撤销
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar">
          <span className="card-toolbar-label">补贴发放</span>
          <Button icon={<ReloadOutlined />} onClick={loadBatches}>
            刷新批次
          </Button>
          <span className="card-muted">
            发放分两阶段：先建批次只写名单，再逐人一个事务写 ST_Subsidy 与 ST_Card
          </span>
        </div>

        <Card size="small" title="发放设置">
          <Form form={issueForm} layout="vertical" initialValues={{ SubsidyDate: dayjs(), DataType: 0 }}>
            <Row gutter={16}>
              <Col span={4}>
                <Form.Item name="SubsidyDate" label="补贴日期" rules={[{ required: true, message: '请选择补贴日期' }]}>
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col span={4}>
                <Form.Item
                  name="Amount"
                  label="补贴金额（元）"
                  rules={[
                    {
                      validator: (_, value) => {
                        const parsed = Number(value);
                        if (!Number.isFinite(parsed) || parsed <= 0) {
                          return Promise.reject(new Error('请输入大于 0 的金额'));
                        }
                        if (Math.round(parsed * 100) !== parsed * 100) {
                          return Promise.reject(new Error('最多两位小数'));
                        }
                        return Promise.resolve();
                      },
                    },
                  ]}
                >
                  <InputNumber style={{ width: '100%' }} min={0} precision={2} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={4}>
                <Form.Item name="DataType" label="补贴类型">
                  <Select options={DATA_TYPE_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="DeptIds" label="部门范围">
                  <TreeSelect
                    multiple
                    allowClear
                    treeDefaultExpandAll
                    treeData={deptTreeData}
                    placeholder="可多选，含下级部门"
                    maxTagCount="responsive"
                  />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item
                  name="TypeNos"
                  label="帐户类别范围"
                  extra={typeForbidden ? `帐户类别列表不可用：${typeForbidden}` : undefined}
                >
                  <Select
                    mode="multiple"
                    allowClear
                    placeholder="可多选"
                    maxTagCount="responsive"
                    options={typeOptions.map((item) => ({
                      value: item.typeNo,
                      label: `${item.typeNo} ${item.typeName ?? ''}${item.isOnlySubsidy ? '（只使用补贴）' : ''}`,
                    }))}
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item
                  name="PersonIds"
                  label="指定人员"
                  extra={
                    <span>
                      与部门、帐户类别任一命中即可，至少选择一项
                      <ReadCardButton
                        size="small"
                        type="text"
                        withDiagnostics={false}
                        text="读卡查人"
                        title="读卡后按卡号自动匹配人员"
                        onCardNoRead={async (result) => {
                          if (!result.cardNo) return;
                          const pid = await scanPersonByCardNo(result.cardNo);
                          if (pid) issueForm.setFieldValue('PersonIds', [pid]);
                          else message.info(`卡号 ${result.cardNo} 未唯一匹配到人员，请在下方下拉中选择`);
                        }}
                      />
                    </span>
                  }
                >
                  <Select
                    mode="multiple"
                    allowClear
                    showSearch
                    filterOption={false}
                    placeholder="输入人员编号 / 姓名 / 卡号检索"
                    maxTagCount="responsive"
                    onSearch={searchPersons}
                    options={personOptions}
                  />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '不超过 50 个字' }]}>
                  <Input maxLength={50} placeholder="例如 11 月伙食补贴" />
                </Form.Item>
              </Col>
              <Col span={4}>
                <Form.Item label=" ">
                  <Space>
                    <Button icon={<CloudDownloadOutlined />} loading={previewing} onClick={handlePreview}>
                      预览
                    </Button>
                    <Button
                      type="primary"
                      icon={<ThunderboltOutlined />}
                      loading={creating}
                      disabled={!preview || !has('card:subsidy:issue')}
                      onClick={openConfirm}
                    >
                      发放
                    </Button>
                  </Space>
                </Form.Item>
              </Col>
            </Row>
          </Form>

          {preview ? (
            <Alert
              type="info"
              showIcon
              message={`预览：命中 ${preview.personCount} 人，每人 ¥${money(preview.amount)}，计划总额 ¥${money(
                preview.totalAmount,
              )}`}
              description={`发放范围 ${preview.scopeText}；单批上限 ${preview.maxPersons} 人，每批提交 ${preview.batchSize} 人。下表为前 ${preview.items.length} 人。`}
            />
          ) : null}

          {preview && preview.items.length > 0 ? (
            <Table
              style={{ marginTop: 12 }}
              rowKey="personId"
              size="small"
              columns={previewColumns}
              dataSource={preview.items}
              pagination={false}
              scroll={{ x: 1000 }}
            />
          ) : null}
        </Card>

        <Card size="small" title="批次与名单" style={{ marginTop: 16 }}>
          <div className="system-toolbar">
            <Select
              allowClear
              style={{ width: 150 }}
              placeholder="全部状态"
              value={batchStatus}
              options={BATCH_STATUS_OPTIONS}
              onChange={(value) => {
                setBatchPage(1);
                setBatchStatus(value);
              }}
            />
            <DatePicker.RangePicker
              value={batchRange}
              allowClear={false}
              onChange={(values) => {
                if (values && values[0] && values[1]) {
                  setBatchPage(1);
                  setBatchRange([values[0], values[1]]);
                }
              }}
            />
            <Button icon={<ReloadOutlined />} onClick={loadBatches}>
              刷新
            </Button>
          </div>
          <Table
            rowKey="batchNo"
            size="small"
            loading={batchLoading}
            columns={batchColumns}
            dataSource={batches}
            scroll={{ x: 1500 }}
            pagination={{
              current: batchPage,
              pageSize: batchPageSize,
              total: batchTotal,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (count) => `共 ${count} 个批次`,
              onChange: (nextPage, nextSize) => {
                setBatchPage(nextPage);
                setBatchPageSize(nextSize);
              },
            }}
          />
        </Card>

        <Card size="small" title="领取与清理" style={{ marginTop: 16 }}>
          <Tabs
            items={[
              {
                key: 'collect',
                label: '领取登记',
                children: (
                  <>
                    <Space style={{ marginBottom: 12 }}>
                      <Button
                        type="primary"
                        icon={<CheckCircleOutlined />}
                        disabled={!has('card:subsidy:collect')}
                        onClick={() => {
                          collectForm.resetFields();
                          setCollectOpen(true);
                        }}
                      >
                        领取登记
                      </Button>
                      <span className="card-muted">
                        金额留空表示领取该人员当前全部补贴余额；领取记录写 XF_Subsidy（Card_No 固定 0、Moc_No 固定 000000）
                      </span>
                    </Space>
                    <Table
                      rowKey={(record) => `${record.idKey}`}
                      size="small"
                      columns={collectColumns}
                      dataSource={collectLogs}
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本次会话暂无领取记录" /> }}
                    />
                  </>
                ),
              },
              {
                key: 'clear',
                label: '补贴清理',
                children: (
                  <Space direction="vertical" style={{ width: '100%' }}>
                    <Alert
                      type="warning"
                      showIcon
                      message="补贴清理不可逆"
                      description="清理调用 CS 存储过程 SF_PD_ClearSubsidy，按补贴区间与消费区间重算补贴余额；执行前需输入确认短语。"
                    />
                    <Button
                      danger
                      disabled={!has('card:subsidy:clear')}
                      onClick={() => {
                        clearForm.resetFields();
                        clearForm.setFieldsValue({
                          SubsidyRange: [dayjs().startOf('month'), dayjs()],
                          ConsumeRange: [dayjs().startOf('month'), dayjs()],
                        });
                        setClearOpen(true);
                      }}
                    >
                      执行补贴清理
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      </section>

      <Modal
        title="确认发放"
        open={confirmOpen}
        onOk={submitBatch}
        confirmLoading={creating}
        okText="生成批次并发放"
        onCancel={() => setConfirmOpen(false)}
        destroyOnClose
      >
        <Descriptions size="small" bordered column={1}>
          <Descriptions.Item label="补贴日期">
            {pendingRequest?.SubsidyDate.format('YYYY-MM-DD') ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label="补贴金额">¥{toMoneyText(pendingRequest?.Amount)}</Descriptions.Item>
          <Descriptions.Item label="补贴类型">
            {pendingRequest?.DataType === 1 ? '补发' : '新发'}
          </Descriptions.Item>
          <Descriptions.Item label="命中人数">{preview?.personCount ?? 0}</Descriptions.Item>
          <Descriptions.Item label="计划总额">¥{money(preview?.totalAmount)}</Descriptions.Item>
          <Descriptions.Item label="发放范围">{preview?.scopeText ?? '-'}</Descriptions.Item>
        </Descriptions>
        <Alert
          style={{ marginTop: 12 }}
          type="warning"
          showIcon
          message="确认后将立即逐人写库"
          description="只使用补贴的帐户类别补贴余额被本次金额覆盖，其他帐户类别累加；主账户一律累加。"
        />
      </Modal>

      <Drawer
        title={detail ? `批次 ${detail.batch.batchNo}` : '批次详情'}
        width={900}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
        extra={
          detail ? (
            <Space>
              {has('card:subsidy:issue') &&
              ['DRAFT', 'PARTIAL', 'FAILED'].includes((detail.batch.status ?? '').toUpperCase()) ? (
                <Button loading={running} onClick={() => handleRun(detail.batch.batchNo)}>
                  执行 / 重试失败项
                </Button>
              ) : null}
              <Button icon={<ReloadOutlined />} onClick={() => openDetail(detail.batch.batchNo)}>
                刷新
              </Button>
            </Space>
          ) : null
        }
      >
        {detailLoading || !detail ? (
          <Card loading bordered={false} />
        ) : (
          <>
            <Descriptions size="small" bordered column={3} title="批次汇总">
              <Descriptions.Item label="批次号">{detail.batch.batchNo}</Descriptions.Item>
              <Descriptions.Item label="补贴日期">{detail.batch.subsidyDate?.slice(0, 10) || '-'}</Descriptions.Item>
              <Descriptions.Item label="状态">{batchStatusTag(detail.batch.status)}</Descriptions.Item>
              <Descriptions.Item label="金额">¥{money(detail.batch.amount)}</Descriptions.Item>
              <Descriptions.Item label="人数">{detail.batch.personCount}</Descriptions.Item>
              <Descriptions.Item label="计划总额">¥{money(detail.batch.totalAmount)}</Descriptions.Item>
              <Descriptions.Item label="成功">{detail.batch.successCount}</Descriptions.Item>
              <Descriptions.Item label="失败">{detail.batch.failCount}</Descriptions.Item>
              <Descriptions.Item label="类型">
                {detail.batch.dataType === 1 ? '补发' : '新发'}
              </Descriptions.Item>
              <Descriptions.Item label="发放范围" span={2}>
                {detail.batch.scopeDesc || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="备注">{detail.batch.remark || '-'}</Descriptions.Item>
              <Descriptions.Item label="创建">{`${detail.batch.createUser || '-'} · ${formatDateTime(
                detail.batch.createTime,
              )}`}</Descriptions.Item>
              <Descriptions.Item label="完成时间" span={2}>
                {formatDateTime(detail.batch.finishTime)}
              </Descriptions.Item>
            </Descriptions>

            <Table
              style={{ marginTop: 16 }}
              rowKey="personId"
              size="small"
              columns={itemColumns}
              dataSource={detail.items}
              scroll={{ x: 900 }}
              pagination={{ pageSize: 50, showTotal: (count) => `共 ${count} 人` }}
            />
          </>
        )}
      </Drawer>

      <Modal
        title="冲正批次"
        open={reverseOpen}
        onOk={handleReverse}
        confirmLoading={reversing}
        okText="确认冲正"
        okButtonProps={{ danger: true }}
        onCancel={() => setReverseOpen(false)}
      >
        <Alert
          type="warning"
          showIcon
          message={`将冲正批次 ${reverseTarget ?? ''} 中全部成功发放的记录`}
          description="冲正按成功明细写反向 ST_Subsidy 与 BS_FundLog，不删除原记录；主账户余额不足的人员记为失败。"
        />
        <Input.TextArea
          style={{ marginTop: 12 }}
          rows={3}
          maxLength={100}
          placeholder="冲正原因（选填，写入审计备注）"
          value={reverseReason}
          onChange={(event) => setReverseReason(event.target.value)}
        />
      </Modal>

      <Modal
        title="领取登记"
        open={collectOpen}
        onOk={submitCollect}
        confirmLoading={collectSaving}
        okText="确认领取"
        onCancel={() => setCollectOpen(false)}
        destroyOnClose
      >
        <Form form={collectForm} layout="vertical" preserve={false}>
          <Form.Item
            name="PersonId"
            label="领取人"
            rules={[{ required: true, message: '请选择领取人' }]}
            extra={
              <ReadCardButton
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡查人"
                title="读卡后按卡号自动匹配领取人"
                onCardNoRead={async (result) => {
                  if (!result.cardNo) return;
                  const pid = await scanPersonByCardNo(result.cardNo);
                  if (pid) collectForm.setFieldValue('PersonId', pid);
                  else message.info(`卡号 ${result.cardNo} 未唯一匹配到人员，请用下拉选择`);
                }}
              />
            }
          >
            <Select
              allowClear
              showSearch
              filterOption={false}
              placeholder="输入人员编号 / 姓名 / 卡号检索"
              onSearch={searchPersons}
              options={personOptions}
            />
          </Form.Item>
          <Form.Item name="Amount" label="领取金额（元）" extra="留空表示领取该人员当前全部补贴余额">
            <InputNumber style={{ width: '100%' }} min={0} precision={2} placeholder="全部领取" />
          </Form.Item>
          <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '不超过 50 个字' }]}>
            <Input maxLength={50} placeholder="现场领取补贴" />
          </Form.Item>
        </Form>
        <Alert
          type="info"
          showIcon
          message="领取只增加卡内补贴余额"
          description="写 XF_Subsidy 后把 Subsidy_Flag 置 1；实际领取金额以提交结果为准。"
        />
      </Modal>

      <Modal
        title="撤销领取"
        open={revokeOpen}
        onOk={submitRevoke}
        confirmLoading={revoking}
        okText="确认撤销"
        okButtonProps={{ danger: true }}
        onCancel={() => setRevokeOpen(false)}
      >
        <Alert
          type="warning"
          showIcon
          message={`将撤销领取记录 ${revokeTarget?.idKey ?? ''}，金额 ¥${money(revokeTarget?.amount)}`}
          description="撤销写一条负金额的 XF_Subsidy 记录并扣减补贴余额，不删除原记录。"
        />
        <Input.TextArea
          style={{ marginTop: 12 }}
          rows={3}
          maxLength={100}
          placeholder="撤销原因（必填建议填写，写入审计备注）"
          value={revokeReason}
          onChange={(event) => setRevokeReason(event.target.value)}
        />
      </Modal>

      <Modal
        title="补贴清理"
        open={clearOpen}
        onOk={submitClear}
        confirmLoading={clearing}
        okText="确认清理"
        okButtonProps={{ danger: true }}
        onCancel={() => setClearOpen(false)}
        destroyOnClose
      >
        <Alert
          type="error"
          showIcon
          message="该操作不可逆"
          description="调用存储过程 SF_PD_ClearSubsidy，按补贴区间与消费区间重算补贴余额；四个日期必须成对填写。"
        />
        <Form form={clearForm} layout="vertical" style={{ marginTop: 12 }} preserve={false}>
          <Form.Item name="SubsidyRange" label="补贴区间" rules={[{ required: true, message: '请选择补贴区间' }]}>
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="ConsumeRange" label="消费区间" rules={[{ required: true, message: '请选择消费区间' }]}>
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="ConfirmText"
            label="确认短语"
            rules={[{ required: true, message: '请输入确认短语' }]}
            extra="需与参数 Card.Subsidy.ClearConfirm 完全一致，默认「确认清理」"
          >
            <Input maxLength={20} placeholder="确认清理" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
