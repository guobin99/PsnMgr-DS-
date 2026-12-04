import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ReloadOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { fetchCardDeptTree } from '@/services/card';
import {
  closeAccount,
  exportAccounts,
  exportCloseRecords,
  fetchAccounts,
  fetchCloseRecords,
  fetchOpenOptions,
  fetchRefundPreview,
  updateAccount,
} from '@/services/cardAccount';
import type { CardDeptNode } from '@/types/card';
import type {
  CardAccountRow,
  CardCloseRecordRow,
  CardOpenOptions,
  CardRefundPreview,
} from '@/types/cardAccount';
import { CardDeptSearchRow, CardDeptTreePanel, filterCardDeptNodes, formatDateTime } from './shared';
import { cardStateTag, money, newRequestNo, newVoucherNo } from './accountShared';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import IssueCardModal, { type IssueCardTarget } from '@/components/CardReader/IssueCardModal';
import OpenAccountModal, { type OpenAccountTarget } from '@/components/CardReader/OpenAccountModal';

interface UpdateFormValues {
  TypeNo: string;
  ValidDate?: Dayjs | null;
  Password?: string;
  ConfirmTypeChange: boolean;
}

interface CloseFormValues {
  RefundFund?: number;
  ReadCardBalance?: number;
  RefundMode: string;
  VoucherNo: string;
  DeletePerson: boolean;
  ConfirmLost: boolean;
  Confirmed: boolean;
  Remark?: string;
}

/**
 * 开户与销户：以人员为主线管理账户。
 * 开户写 ST_Card + ST_Person.Card_No + ST_Person.C_PSD，销户按有无卡片/是否注销人员分三种落账方式。
 */
export default function AccountOpenPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();

  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptKeyword, setDeptKeyword] = useState('');
  const [deptId, setDeptId] = useState<number | undefined>();
  // 组织结构是否显示已停用（注销）部门，默认隐藏
  const [showDisabled, setShowDisabled] = useState(false);

  const [tab, setTab] = useState<'unopened' | 'opened' | 'records'>('unopened');
  const [keyword, setKeyword] = useState('');
  const [cardState, setCardState] = useState<number | undefined>();
  const [typeNo, setTypeNo] = useState<string | undefined>();
  // 销卡记录按销卡时间查询
  const [delRange, setDelRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [rows, setRows] = useState<CardAccountRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const [records, setRecords] = useState<CardCloseRecordRow[]>([]);
  const [recordTotal, setRecordTotal] = useState(0);
  const [recordLoading, setRecordLoading] = useState(false);

  const [options, setOptions] = useState<CardOpenOptions | null>(null);
  const [openTarget, setOpenTarget] = useState<OpenAccountTarget | null>(null);
  const [issueTarget, setIssueTarget] = useState<IssueCardTarget | null>(null);

  const [editTarget, setEditTarget] = useState<CardAccountRow | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm<UpdateFormValues>();
  // 帐户类别变更时实时提示确认项
  const editTypeNo = Form.useWatch('TypeNo', editForm);

  const [closeTarget, setCloseTarget] = useState<CardAccountRow | null>(null);
  const [closePreview, setClosePreview] = useState<CardRefundPreview | null>(null);
  const [closeLoading, setCloseLoading] = useState(false);
  const [closeSaving, setCloseSaving] = useState(false);
  const [closeForm] = Form.useForm<CloseFormValues>();

  const loadDeptTree = useCallback(() => {
    setDeptLoading(true);
    fetchCardDeptTree(true)
      .then(setDeptNodes)
      .catch(() => setDeptNodes([]))
      .finally(() => setDeptLoading(false));
  }, []);

  useEffect(() => {
    loadDeptTree();
  }, [loadDeptTree]);

  // 组织结构：默认隐藏已停用（注销）部门，可切换显示
  const treeDeptNodes = useMemo(
    () => (showDisabled ? deptNodes : deptNodes.filter((node) => node.isDel !== true)),
    [deptNodes, showDisabled],
  );
  const disabledDeptCount = useMemo(() => deptNodes.filter((node) => node.isDel === true).length, [deptNodes]);
  const matchedDeptCount = useMemo(
    () => filterCardDeptNodes(treeDeptNodes, deptKeyword).length,
    [treeDeptNodes, deptKeyword],
  );

  const loadRows = useCallback(() => {
    if (tab === 'records') return;
    setLoading(true);
    fetchAccounts({
      keyword: keyword.trim() || undefined,
      deptId,
      includeChildren: true,
      typeNo,
      cardState: tab === 'opened' ? cardState : undefined,
      opened: tab === 'opened',
      page,
      pageSize,
    })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
      })
      .catch((error) => {
        setRows([]);
        setTotal(0);
        message.error(error instanceof Error ? error.message : '读取账户失败');
      })
      .finally(() => setLoading(false));
  }, [tab, keyword, deptId, typeNo, cardState, page, pageSize, message]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const loadRecords = useCallback(() => {
    setRecordLoading(true);
    fetchCloseRecords({
      keyword: keyword.trim() || undefined,
      from: delRange?.[0] ? delRange[0].format('YYYY-MM-DD') : undefined,
      to: delRange?.[1] ? delRange[1].format('YYYY-MM-DD') : undefined,
      // 销卡记录同样按左侧组织结构过滤，选中上级部门时包含下级
      deptId,
      includeChildren: true,
      page,
      pageSize,
    })
      .then((result) => {
        setRecords(result.items);
        setRecordTotal(result.total);
      })
      .catch((error) => {
        setRecords([]);
        setRecordTotal(0);
        message.error(error instanceof Error ? error.message : '读取销卡记录失败');
      })
      .finally(() => setRecordLoading(false));
  }, [keyword, page, pageSize, delRange, deptId, message]);

  useEffect(() => {
    if (tab === 'records') loadRecords();
  }, [tab, loadRecords]);

  /** 导出当前页签的查询结果（已开户账户 / 销卡记录） */
  const handleExport = async () => {
    setExporting(true);
    try {
      if (tab === 'records') {
        await exportCloseRecords({
          keyword: keyword.trim() || undefined,
          from: delRange?.[0] ? delRange[0].format('YYYY-MM-DD') : undefined,
          to: delRange?.[1] ? delRange[1].format('YYYY-MM-DD') : undefined,
          deptId,
          includeChildren: true,
        });
      } else {
        await exportAccounts({
          keyword: keyword.trim() || undefined,
          deptId,
          includeChildren: true,
          typeNo,
          cardState,
        });
      }
      message.success('导出已开始，请稍候查看下载文件');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const cardTypes = options?.items ?? [];

  const openOpenModal = async (record: CardAccountRow) => {
    setOpenTarget({ personId: record.personId, personName: record.personName, personNo: record.personNo });
    // 开户表单与写卡流程统一在 OpenAccountModal 内，这里只负责预取选项缓存
    if (!options) {
      try {
        setOptions(await fetchOpenOptions());
      } catch (error) {
        message.error(error instanceof Error ? error.message : '读取开户选项失败');
      }
    }
  };

  const openEditModal = async (record: CardAccountRow) => {
    setEditTarget(record);
    editForm.resetFields();
    // 「帐户类别」下拉依赖 open-options，未加载过时先取一次，
    // 否则帐户类别与有效期会因为选项为空、值未回填而显示不出来
    if (!options) {
      try {
        setOptions(await fetchOpenOptions());
      } catch (error) {
        message.error(error instanceof Error ? error.message : '读取帐户类别失败');
      }
    }
    editForm.setFieldsValue({
      TypeNo: record.typeNo ?? '',
      ValidDate: record.validDate ? dayjs(record.validDate) : null,
      Password: record.cardPassword ?? '',
      ConfirmTypeChange: false,
    });
  };

  const submitEdit = async () => {
    if (!editTarget) return;
    const values = await editForm.validateFields();
    setEditSaving(true);
    try {
      await updateAccount(editTarget.personId, {
        TypeNo: values.TypeNo,
        ValidDate: values.ValidDate ? values.ValidDate.format('YYYY-MM-DD') : undefined,
        Password: values.Password?.trim() || undefined,
        ConfirmTypeChange: values.ConfirmTypeChange === true,
      });
      message.success('卡信息已保存');
      setEditTarget(null);
      loadRows();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setEditSaving(false);
    }
  };

  const openCloseModal = async (record: CardAccountRow) => {
    setCloseTarget(record);
    setClosePreview(null);
    closeForm.resetFields();
    closeForm.setFieldsValue({
      RefundFund: 0,
      ReadCardBalance: undefined,
      RefundMode: '现金',
      VoucherNo: '',
      DeletePerson: false,
      ConfirmLost: false,
      Confirmed: false,
      Remark: '',
    });
    setCloseLoading(true);
    try {
      const preview = await fetchRefundPreview(record.personId);
      setClosePreview(preview);
      closeForm.setFieldsValue({
        RefundFund: preview.refundFund,
        // 读卡余额只对 IC 卡有意义，非 IC 卡不预填
        ReadCardBalance: preview.isIcCard && preview.icBalance > 0 ? preview.icBalance : undefined,
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取退款试算失败');
    } finally {
      setCloseLoading(false);
    }
  };

  const submitClose = async () => {
    if (!closeTarget) return;
    const values = await closeForm.validateFields();
    setCloseSaving(true);
    try {
      const result = await closeAccount(closeTarget.personId, {
        RefundFund: values.RefundFund ?? 0,
        // 非 IC 卡不提交读卡余额，后端也只在 IC 卡时采信该值
        ReadCardBalance: closePreview?.isIcCard ? values.ReadCardBalance : undefined,
        RefundMode: values.RefundMode,
        VoucherNo: values.VoucherNo?.trim(),
        DeletePerson: values.DeletePerson === true,
        HasCard: Boolean(closeTarget.typeNo),
        ConfirmLost: values.ConfirmLost === true,
        Confirmed: values.Confirmed === true,
        ConfirmText: '确认销户',
        Remark: values.Remark?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      modal.success({
        title: '销户完成',
        content: `实退金额 ¥${money(result.refundFund)}，销卡记录号 ${result.deleteCardId}${
          result.takeFundId ? `，取款流水号 ${result.takeFundId}` : ''
        }`,
      });
      setCloseTarget(null);
      loadRows();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '销户失败');
    } finally {
      setCloseSaving(false);
    }
  };

  const columns: ColumnsType<CardAccountRow> = useMemo(() => {
    const base: ColumnsType<CardAccountRow> = [
      { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110, fixed: 'left' },
      { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100, fixed: 'left' },
      { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 160, render: (value: string | null) => value || '-' },
    ];

    if (tab === 'unopened') {
      return [
        ...base,
        {
          title: '状态',
          dataIndex: 'personIsDel',
          key: 'personIsDel',
          width: 90,
          render: (value: boolean | null) => (value ? <Tag>已注销</Tag> : <Tag color="green">在册</Tag>),
        },
        {
          title: '操作',
          key: 'actions',
          width: 120,
          fixed: 'right',
          render: (_, record) =>
            has('card:accountOpen:open') ? (
              <Button type="link" size="small" onClick={() => openOpenModal(record)}>
                开户
              </Button>
            ) : null,
        },
      ];
    }

    return [
      ...base,
      { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (value: string | null) => value || '-' },
      {
        title: '帐户类别',
        key: 'typeNo',
        width: 150,
        render: (_, record) => (record.typeNo ? `${record.typeNo} ${record.typeName ?? ''}` : '-'),
      },
      {
        title: '状态',
        key: 'cardState',
        width: 90,
        render: (_, record) => cardStateTag(record.cardState),
      },
      {
        title: '主账户',
        dataIndex: 'balance',
        key: 'balance',
        width: 100,
        align: 'right',
        render: (value: number | null) => money(value),
      },
      {
        title: '小账户',
        dataIndex: 'smallBalance',
        key: 'smallBalance',
        width: 100,
        align: 'right',
        render: (value: number | null) => money(value),
      },
      {
        title: '押金',
        dataIndex: 'foregift',
        key: 'foregift',
        width: 90,
        align: 'right',
        render: (value: number | null) => money(value),
      },
      {
        // 开户时间取 ST_Card.Card_NewDate
        title: '开户时间',
        dataIndex: 'newDate',
        key: 'newDate',
        width: 150,
        render: (value: string | null) => formatDateTime(value),
      },
      {
        // 有效期取 ST_Card.Card_ValidDate
        title: '有效期',
        dataIndex: 'validDate',
        key: 'validDate',
        width: 120,
        render: (value: string | null) => (value ? value.slice(0, 10) : '长期'),
      },
      {
        // 密码取 ST_Card.Card_Password（CS 后台 EncryptStr 密文，后端已解密）
        title: '密码',
        dataIndex: 'cardPassword',
        key: 'cardPassword',
        width: 120,
        render: (value: string | null) =>
          value ? (
            <Tooltip title="来源 ST_Card.Card_Password（已按 EncryptStr 算法解密）">
              <span style={{ fontFamily: 'Consolas, monospace' }}>{value}</span>
            </Tooltip>
          ) : (
            <Tag>未设</Tag>
          ),
      },
      {
        title: '操作',
        key: 'actions',
        width: 210,
        fixed: 'right',
        render: (_, record) => (
          <Space size="small">
            {/* 已开户但未填卡号（虚拟账户）时提供开卡入口 */}
            {has('card:accountOpen:open') && !record.cardNo && (
              <Button
                type="link"
                size="small"
                onClick={() =>
                  setIssueTarget({
                    personId: record.personId,
                    personName: record.personName,
                    personNo: record.personNo,
                    cardTypeNo: record.typeNo,
                    cardTypeName: record.typeName,
                  })
                }
              >
                开卡
              </Button>
            )}
            {has('card:accountOpen:update') && (
              <Button type="link" size="small" onClick={() => void openEditModal(record)}>
                改卡
              </Button>
            )}
            {has('card:accountOpen:close') && (
              <Button type="link" size="small" danger onClick={() => openCloseModal(record)}>
                销户
              </Button>
            )}
          </Space>
        ),
      },
    ];
  }, [tab, has, openOpenModal, openEditModal, openCloseModal]);

  const recordColumns: ColumnsType<CardCloseRecordRow> = [
    { title: '销卡时间', dataIndex: 'delDate', key: 'delDate', width: 150, render: (value: string | null) => formatDateTime(value) },
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100 },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 160, render: (value: string | null) => value || '-' },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130 },
    { title: '开户时间', dataIndex: 'newDate', key: 'newDate', width: 150, render: (value: string | null) => formatDateTime(value) },
    { title: '押金退还', dataIndex: 'backForegift', key: 'backForegift', width: 100, align: 'right', render: (value: number | null) => money(value) },
    { title: '小账户退还', dataIndex: 'backSmallFund', key: 'backSmallFund', width: 110, align: 'right', render: (value: number | null) => money(value) },
    { title: '卡费', dataIndex: 'cardCharge', key: 'cardCharge', width: 90, align: 'right', render: (value: number | null) => money(value) },
    { title: '实退金额', dataIndex: 'factFund', key: 'factFund', width: 110, align: 'right', render: (value: number | null) => money(value) },
    { title: '操作员', dataIndex: 'userNo', key: 'userNo', width: 100, render: (value: string | null) => value || '-' },
    { title: '备注', dataIndex: 'remark', key: 'remark', render: (value: string | null) => value || '-' },
  ];

  return (
    <div className="system-page">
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
            selectedKey={deptId}
            keyword={deptKeyword}
            onSelect={(value) => {
              setPage(1);
              setDeptId(value);
            }}
          />
          <div className="card-tree-footer">
            <span className="card-muted">
              {deptKeyword.trim()
                ? `匹配 ${matchedDeptCount} 个部门`
                : showDisabled && disabledDeptCount > 0
                  ? `共 ${treeDeptNodes.length} 个部门（含 ${disabledDeptCount} 个停用）`
                  : `共 ${treeDeptNodes.length} 个部门${disabledDeptCount > 0 ? `，已隐藏 ${disabledDeptCount} 个停用` : ''}`}
            </span>
            <Button size="small" type="link" disabled={!deptId} onClick={() => setDeptId(undefined)}>
              清除
            </Button>
          </div>
        </Card>
      </aside>

      <section className="system-workspace">
        <div className="system-toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 220 }}
            placeholder="搜索编号 / 姓名 / 卡号"
            value={keyword}
            suffix={
              <ReadCardButton
                variant="icon"
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡"
                title="用本机读卡器读取卡号后自动填入查询条件"
                onCardNoRead={(result) => {
                  if (!result.cardNo) return;
                  setPage(1);
                  setKeyword(result.cardNo);
                }}
              />
            }
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
          />
          {tab === 'opened' ? (
            <>
              <Select
                allowClear
                style={{ width: 140 }}
                placeholder="卡状态"
                value={cardState}
                onChange={(value) => {
                  setPage(1);
                  setCardState(value);
                }}
                options={[
                  { value: 0, label: '正常' },
                  { value: 1, label: '挂失' },
                  { value: 2, label: '冻结' },
                ]}
              />
              <Select
                allowClear
                showSearch
                style={{ width: 190 }}
                placeholder="帐户类别"
                value={typeNo}
                onChange={(value) => {
                  setPage(1);
                  setTypeNo(value);
                }}
                options={(options?.items ?? []).map((item) => ({
                  value: item.typeNo,
                  label: `${item.typeNo} ${item.typeName ?? ''}`,
                }))}
                onDropdownVisibleChange={(open) => {
                  if (open && !options) fetchOpenOptions().then(setOptions).catch(() => undefined);
                }}
              />
            </>
          ) : null}
          {tab === 'records' ? (
            <DatePicker.RangePicker
              allowEmpty={[true, true]}
              style={{ width: 260 }}
              placeholder={['销卡开始日期', '销卡结束日期']}
              value={delRange}
              onChange={(value) => {
                setPage(1);
                setDelRange(value);
              }}
            />
          ) : null}
          {tab !== 'unopened' ? (
            <Button loading={exporting} icon={<DownloadOutlined />} onClick={() => void handleExport()}>
              导出
            </Button>
          ) : null}
          <Button icon={<ReloadOutlined />} onClick={() => (tab === 'records' ? loadRecords() : loadRows())}>
            刷新
          </Button>
        </div>

        <Tabs
          activeKey={tab}
          onChange={(key) => {
            setPage(1);
            setTab(key as 'unopened' | 'opened' | 'records');
          }}
          items={[
            {
              key: 'unopened',
              label: '待开户人员',
              children: (
                <Table
                  rowKey="personId"
                  size="small"
                  loading={loading}
                  columns={columns}
                  dataSource={rows}
                  scroll={{ x: 'max-content' }}
                  pagination={{
                    current: page,
                    pageSize,
                    total,
                    showSizeChanger: true,
                    pageSizeOptions: [20, 50, 100],
                    showTotal: (count) => `共 ${count} 人待开户`,
                    onChange: (nextPage, nextSize) => {
                      setPage(nextPage);
                      setPageSize(nextSize);
                    },
                  }}
                />
              ),
            },
            {
              key: 'opened',
              label: '已开户账户',
              children: (
                <Table
                  rowKey="personId"
                  size="small"
                  loading={loading}
                  columns={columns}
                  dataSource={rows}
                  scroll={{ x: 'max-content' }}
                  pagination={{
                    current: page,
                    pageSize,
                    total,
                    showSizeChanger: true,
                    pageSizeOptions: [20, 50, 100],
                    showTotal: (count) => `共 ${count} 个账户`,
                    onChange: (nextPage, nextSize) => {
                      setPage(nextPage);
                      setPageSize(nextSize);
                    },
                  }}
                />
              ),
            },
            {
              key: 'records',
              label: '销卡记录',
              children: (
                <Table
                  rowKey="idKey"
                  size="small"
                  loading={recordLoading}
                  columns={recordColumns}
                  dataSource={records}
                  scroll={{ x: 'max-content' }}
                  pagination={{
                    current: page,
                    pageSize,
                    total: recordTotal,
                    showSizeChanger: true,
                    pageSizeOptions: [20, 50, 100],
                    showTotal: (count) => `共 ${count} 条销卡记录`,
                    onChange: (nextPage, nextSize) => {
                      setPage(nextPage);
                      setPageSize(nextSize);
                    },
                  }}
                />
              ),
            },
          ]}
        />
      </section>

      {/* 开户：与「人员档案 → 开户」共用同一套表单与写卡流程 */}
      <OpenAccountModal
        open={Boolean(openTarget)}
        target={openTarget}
        options={options}
        onOptionsLoaded={setOptions}
        onClose={() => setOpenTarget(null)}
        onSuccess={() => {
          setTab('opened');
          loadRows();
        }}
        defaultRemark="开卡与销户开户"
      />

      {/* 改卡 */}
      <Modal
        title={editTarget ? `修改卡信息：${editTarget.personName ?? ''}` : '修改卡信息'}
        open={Boolean(editTarget)}
        onOk={submitEdit}
        confirmLoading={editSaving}
        onCancel={() => setEditTarget(null)}
        okText="保存"
        forceRender
        maskClosable={false}
      >
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="卡号变更请走「换卡与补卡」"
          description="本页只改帐户类别、有效期与密码；卡号与余额变更需在换卡、开户充值中处理。"
        />
        <Form form={editForm} layout="vertical">
          <div className="card-form-grid">
            <Form.Item name="TypeNo" label="帐户类别" rules={[{ required: true, message: '请选择帐户类别' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={cardTypes.map((item) => ({
                  value: item.typeNo,
                  label: `${item.typeNo} ${item.typeName ?? ''}（有效期 ${item.validity ?? 0} 天）`,
                }))}
                onChange={(value) => {
                  // 换帐户类别时按新帐户类别的有效天数重算有效期，与原帐户类别一致时保留原值
                  const type = cardTypes.find((item) => item.typeNo === value);
                  if (type && value !== editTarget?.typeNo) {
                    editForm.setFieldValue('ValidDate', dayjs().add(type.validity ?? 365, 'day'));
                  }
                }}
              />
            </Form.Item>
            <Form.Item name="ValidDate" label="有效期" extra="默认沿用原卡有效期">
              <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
            </Form.Item>
          </div>
          <Form.Item name="Password" label="帐户密码" extra="已带出 Card_Password 解密后的当前密码，留空表示不修改">
            <Input.Password maxLength={20} autoComplete="new-password" />
          </Form.Item>
          {editTarget && editTypeNo !== editTarget.typeNo ? (
            <Form.Item name="ConfirmTypeChange" valuePropName="checked">
              <Checkbox>确认变更帐户类别（消费折扣、限额将按新帐户类别执行）</Checkbox>
            </Form.Item>
          ) : null}
        </Form>
      </Modal>

      {/* 销户 */}
      <Modal
        title={closeTarget ? `销户：${closeTarget.personName ?? ''}（${closeTarget.personNo ?? ''}）` : '销户'}
        open={Boolean(closeTarget)}
        onOk={submitClose}
        confirmLoading={closeSaving}
        onCancel={() => setCloseTarget(null)}
        okText="确认销户"
        okButtonProps={{ danger: true, disabled: !has('card:accountOpen:closeConfirm') }}
        width={760}
        forceRender
        maskClosable={false}
      >
        {!has('card:accountOpen:closeConfirm') ? (
          <Alert
            style={{ marginBottom: 12 }}
            type="error"
            showIcon
            message="缺少销户复核权限"
            description="销户需要「销户办理」与「销户复核」两个权限，请联系管理员分配 card:accountOpen:closeConfirm。"
          />
        ) : null}
        <Alert
          style={{ marginBottom: 12 }}
          type="warning"
          showIcon
          message="销户不可撤销"
          description="确认后卡号进入黑名单、账户记录归档；人员档案是否注销由下方选项决定。"
        />
        {closeLoading ? (
          <Card loading bordered={false} />
        ) : closePreview ? (
          <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
            <Descriptions.Item label="卡号">{closePreview.cardNo || '-'}</Descriptions.Item>
            <Descriptions.Item label="帐户类别">
              {closePreview.typeNo ? `${closePreview.typeNo} ${closePreview.typeName ?? ''}` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="卡状态">{cardStateTag(closePreview.cardState)}</Descriptions.Item>
            <Descriptions.Item label="押金">¥{money(closePreview.foregift)}</Descriptions.Item>
            <Descriptions.Item label="主账户">¥{money(closePreview.balance)}</Descriptions.Item>
            <Descriptions.Item label="小账户">¥{money(closePreview.smallBalance)}</Descriptions.Item>
            {closePreview.isIcCard ? (
              <Descriptions.Item label="卡内余额（IC）">¥{money(closePreview.icBalance)}</Descriptions.Item>
            ) : null}
            <Descriptions.Item label="卡费（不退）">
              <Tooltip title={closePreview.chargeNote ?? '卡费只登记不退还'}>¥{money(closePreview.charge)}</Tooltip>
            </Descriptions.Item>
            <Descriptions.Item label="应退合计">¥{money(closePreview.refundFund)}</Descriptions.Item>
          </Descriptions>
        ) : null}
        <Form form={closeForm} layout="vertical">
          <div className="card-form-grid">
            <Form.Item name="RefundFund" label="实退金额" rules={[{ required: true, message: '请填写实退金额' }]}>
              <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="ReadCardBalance"
              label="读卡余额"
              extra={
                closePreview?.isIcCard
                  ? 'IC 卡以读卡值为准，差额写入 Back_Fund'
                  : `账户信息登记的卡类型为「${closePreview?.cardType || '未设置'}」，不是 IC 卡，不启用读卡余额`
              }
            >
              <InputNumber
                min={0}
                max={99999999}
                precision={2}
                style={{ width: '100%' }}
                disabled={!closePreview?.isIcCard}
              />
            </Form.Item>
            <Form.Item name="RefundMode" label="退款方式" rules={[{ required: true, message: '请选择退款方式' }]}>
              <Select
                options={[
                  { value: '现金', label: '现金' },
                  { value: '转账', label: '转账' },
                  { value: '冲抵', label: '冲抵其他费用' },
                ]}
              />
            </Form.Item>
            <Form.Item name="VoucherNo" label="凭证号" rules={[{ required: true, message: '请填写凭证号' }]}>
              <Input
                maxLength={30}
                placeholder="手工填写，或点右侧图标自动生成"
                suffix={
                  <Tooltip title="自动生成凭证号">
                    <Button
                      type="text"
                      size="small"
                      icon={<ThunderboltOutlined />}
                      onClick={() => closeForm.setFieldValue('VoucherNo', newVoucherNo())}
                    />
                  </Tooltip>
                }
              />
            </Form.Item>
          </div>
          <Form.Item name="Remark" label="备注">
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item name="DeletePerson" valuePropName="checked">
            <Checkbox>同时注销人员档案（人员不再在册）</Checkbox>
          </Form.Item>
          {closeTarget?.cardState === 1 ? (
            <Form.Item name="ConfirmLost" valuePropName="checked">
              <Checkbox>该卡处于挂失状态，已确认按挂失卡销户</Checkbox>
            </Form.Item>
          ) : null}
          <Form.Item
            name="Confirmed"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value ? Promise.resolve() : Promise.reject(new Error('请勾选确认项后再提交')),
              },
            ]}
          >
            <Checkbox>我已核对退款金额与凭证号，确认销户且不可撤销</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      <IssueCardModal
        open={issueTarget !== null}
        target={issueTarget}
        options={options}
        onClose={() => setIssueTarget(null)}
        onSuccess={() => {
          setIssueTarget(null);
          void loadRows();
        }}
      />
    </div>
  );
}
