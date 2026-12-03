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
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useCardReader } from '@/hooks/useCardReader';
import { fetchCardDeptTree } from '@/services/card';
import {
  checkCardAvailable,
  closeAccount,
  exportAccounts,
  exportCloseRecords,
  fetchAccounts,
  fetchCloseRecords,
  fetchOpenOptions,
  fetchRefundPreview,
  openAccount,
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
import { cardStateTag, money, newRequestNo } from './accountShared';
import { reportCardWrite } from '@/services/cardReaderApi';
import { toCardTypeNo } from '@/services/cardReader';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import IssueCardModal, { type IssueCardTarget } from '@/components/CardReader/IssueCardModal';

interface OpenFormValues {
  TypeNo: string;
  CardNo?: string;
  CardSn?: string;
  Password?: string;
  ValidDate?: Dayjs | null;
  MainFund?: number;
  SmallFund?: number;
  Remark?: string;
  ConfirmBlacklist: boolean;
}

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
  const { reader, config: readerConfig } = useCardReader();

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
  const [openTarget, setOpenTarget] = useState<CardAccountRow | null>(null);
  const [issueTarget, setIssueTarget] = useState<IssueCardTarget | null>(null);
  const [openSaving, setOpenSaving] = useState(false);
  const [cardCheck, setCardCheck] = useState<string>('');
  const [openForm] = Form.useForm<OpenFormValues>();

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
    setOpenTarget(record);
    setCardCheck('');
    openForm.resetFields();
    let current = options;
    if (!current) {
      try {
        current = await fetchOpenOptions();
        setOptions(current);
      } catch (error) {
        message.error(error instanceof Error ? error.message : '读取开户选项失败');
        return;
      }
    }
    const first = current.items[0];
    const cardNo = current.isPersonNoAsCardNo === 1 ? record.personNo ?? '' : '';
    openForm.setFieldsValue({
      TypeNo: first?.typeNo ?? '',
      CardNo: cardNo,
      CardSn: '',
      Password: '',
      ValidDate: first ? dayjs().add(first.validity ?? 365, 'day') : null,
      MainFund: 0,
      SmallFund: 0,
      Remark: '',
      ConfirmBlacklist: false,
    });
    if (cardNo) void verifyCardNo(cardNo, record.personId);
  };

  const verifyCardNo = async (cardNo: string, personId: number) => {
    if (!cardNo.trim()) {
      setCardCheck('');
      return;
    }
    try {
      const result = await checkCardAvailable(cardNo.trim(), personId);
      setCardCheck(result.available ? (result.reason ? `可用（${result.reason}）` : '卡号可用') : `不可用：${result.reason ?? ''}`);
    } catch {
      setCardCheck('');
    }
  };

  const submitOpen = async () => {
    if (!openTarget) return;
    const values = await openForm.validateFields();
    if (cardCheck.startsWith('不可用')) {
      message.error('卡号不可用，请先更换卡号');
      return;
    }

    const target = openTarget;
    const issuedCardNo = values.CardNo?.trim() || '';
    // 只有 IC 卡且填了卡号才需要写卡：ID 卡没有扇区，虚拟账户没有物理卡
    const needWriteCard = Boolean(issuedCardNo) && options?.isIcCard === true;

    const pwdText = String(values.Password ?? '').trim();
    const cardPassword =
      /^\d{1,5}$/.test(pwdText) && Number(pwdText) <= 65535 ? pwdText.padStart(4, '0') : undefined;
    const personName = String(target.personName ?? '').trim();
    const canWriteName = readerConfig.writePersonName && personName.length > 0 && Array.from(personName).length <= 4;

    /** 落库。只在「写卡成功」或「无需写卡」之后调用，保证库里不会出现卡内没有数据的账户 */
    const saveToDb = async () => {
      await openAccount({
        PersonId: target.personId,
        TypeNo: values.TypeNo,
        CardNo: issuedCardNo || undefined,
        // 卡序列号只对 IC 卡启用；非 IC 卡即使表单残留数值也不提交
        CardSn: options?.isIcCard ? values.CardSn?.trim() || undefined : undefined,
        Password: values.Password?.trim() || undefined,
        ValidDate: values.ValidDate ? values.ValidDate.format('YYYY-MM-DD') : undefined,
        MainFund: values.MainFund ?? 0,
        // 小账户只存在于 IC 卡；非 IC 卡即使表单残留数值也不提交
        SmallFund: options?.isIcCard ? values.SmallFund ?? 0 : 0,
        ConfirmBlacklist: values.ConfirmBlacklist === true,
        Remark: values.Remark?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      message.success('开户完成');
      setOpenTarget(null);
      loadRows();
    };

    // ID 卡 / 虚拟账户：没有可写的扇区，直接落库
    if (!needWriteCard) {
      setOpenSaving(true);
      try {
        await saveToDb();
      } catch (error) {
        message.error(error instanceof Error ? error.message : '开户失败');
      } finally {
        setOpenSaving(false);
      }
      return;
    }

    // IC 卡：先写卡，写成功后才落库 —— 否则一旦写卡失败，库里会留下一个卡内是空白卡的账户，
    // 后续所有刷卡业务都会对不上，只能靠人工补卡。
    modal.confirm({
      title: '请把新卡放到读卡器上',
      width: 480,
      content: (
        <ul style={{ paddingLeft: 18, lineHeight: 1.9, margin: 0 }}>
          <li>卡号：{issuedCardNo}</li>
          <li>帐户类别：{values.TypeNo}</li>
          <li>主账户：¥{money(values.MainFund ?? 0)}</li>
          {Number(values.SmallFund) > 0 ? <li>小账户：¥{money(values.SmallFund ?? 0)}</li> : null}
          {cardPassword ? <li>帐户密码：{cardPassword}</li> : <li>帐户密码：不写入（帐户密码需为 1~5 位数字）</li>}
          {canWriteName ? <li>姓名：{personName}</li> : null}
          <li style={{ color: '#8c8c8c' }}>
            写入约需 2 秒，写后自动回读校验；<b>写卡成功后才会建立账户</b>，写卡失败不会在系统里留下半开的账户
          </li>
        </ul>
      ),
      okText: '写入卡片并开户',
      cancelText: '取消',
      onOk: async () => {
        setOpenSaving(true);
        let cardWritten = false;
        // 参数类问题（卡号被占、黑名单没勾、小账户超限）要回表单改，不能留在写卡对话框里重试
        let needFixForm = false;
        try {
          // 1. 写卡前把「后端一定会在保存时拒绝」的情况先挡掉，否则卡写好了、账户存不进去
          //    1.1 卡号可用性（表单里的校验结果可能已过期：别人刚占用了这个号）
          const check = await checkCardAvailable(issuedCardNo, target.personId);
          if (!check.available) {
            needFixForm = true;
            throw new Error(`卡号 ${issuedCardNo} 不可用：${check.reason ?? '已被占用'}。未写卡，也未开户`);
          }
          //    1.2 黑名单卡必须显式确认，否则后端 40911
          if (check.blacklisted && values.ConfirmBlacklist !== true) {
            needFixForm = true;
            throw new Error(
              `卡号 ${issuedCardNo} 在 ${check.blackDate ?? ''} 进入黑名单，请先勾选「确认该卡号在黑名单中仍要开户」。未写卡，也未开户`,
            );
          }
          //    1.3 小账户上限（只在 IC 卡存在），超限后端会拒，卡内金额也就白写了
          const smallFund = Number(values.SmallFund ?? 0);
          if (smallFund > 0) {
            const rawMax = cardTypes.find((item) => item.typeNo === values.TypeNo)?.smallAccountMax;
            // 后端没下发这个字段时（老版本后端、或模型漏了属性）不要拦：
            // 前端拿不到值不等于系统真的没配，硬拦会把本来能办的业务挡掉，交给后端在保存时判断
            if (rawMax !== undefined && rawMax !== null) {
              const smallMax = Number(rawMax);
              if (smallMax <= 0) {
                needFixForm = true;
                throw new Error(
                  '「账户信息设置」里的小账户上限为 0，系统不允许转入小账户。' +
                    '请把小账户金额改为 0，或先到「卡务 → 账户信息设置」填写小账户上限后重试。未写卡，也未开户',
                );
              }
              if (smallFund > smallMax) {
                needFixForm = true;
                throw new Error(`小账户金额 ¥${money(smallFund)} 超过上限 ¥${money(smallMax)}。未写卡，也未开户`);
              }
            }
          }

          // 2. 写卡
          if (!reader.isReady) await reader.requestDevice();
          const result = await reader.writeCard(
            {
              cardNo: issuedCardNo,
              cardTypeNo: toCardTypeNo(values.TypeNo),
              password: cardPassword,
              compCode: readerConfig.compCode || undefined,
              mainBalance: values.MainFund ?? 0,
              smallBalance: Number(values.SmallFund) > 0 ? values.SmallFund : undefined,
              personName: canWriteName ? personName : undefined,
            },
            { expectCardNo: issuedCardNo },
          );
          cardWritten = true;
          reportCardWrite({
            cardNo: issuedCardNo,
            personId: target.personId,
            uid: result.uid,
            scene: 'ISSUE',
            success: true,
            steps: result.steps,
            card: result.card,
          }).catch(() => undefined);

          // 3. 写卡成功才落库
          await saveToDb();
          modal.success({
            title: '开户完成，卡片已写入',
            content: `卡号 ${result.card?.cardNo ?? issuedCardNo}，卡内余额 ¥${money(
              result.card?.mainBalance ?? 0,
            )}，已回读校验；账户已建立。`,
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : '操作失败';
          if (!cardWritten) {
            // 卡没写成功：账户也没建，库里是干净的
            message.error(`未写卡，账户也未建立：${text}`);
            // 参数问题让对话框关掉、回表单改；设备/放帐户类别问题保持对话框，方便直接重试
            if (needFixForm) return;
            throw error instanceof Error ? error : new Error(text);
          }
          // 卡已写好、只是落库失败：这是最容易出事的中间态，必须说清楚
          modal.error({
            title: '卡片已写入，但账户未保存',
            width: 520,
            content: (
              <div style={{ lineHeight: 1.9 }}>
                <Typography.Paragraph style={{ marginBottom: 8 }}>{text}</Typography.Paragraph>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                  卡片已经写好（卡内卡号 {issuedCardNo}、余额 ¥{money(values.MainFund ?? 0)}），但系统里还没有建立账户。
                  排除上面这个原因后重新点「开户」即可，卡号保持不变、不需要换卡；同一张卡重复写入是安全的。
                </Typography.Paragraph>
              </div>
            ),
          });
        } finally {
          setOpenSaving(false);
        }
      },
    });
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

      {/* 开户 */}
      <Modal
        title={openTarget ? `开户：${openTarget.personName ?? ''}（${openTarget.personNo ?? ''}）` : '开户'}
        open={Boolean(openTarget)}
        onOk={submitOpen}
        confirmLoading={openSaving}
        onCancel={() => setOpenTarget(null)}
        okText="确认开户"
        width={720}
        forceRender
        maskClosable={false}
      >
        {options?.isIcCard ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="IC 卡开户：先写卡，写卡成功后才保存账户"
            description="点「确认开户」后先把卡号、帐户类别、金额写进卡片并回读校验，写卡成功才在系统里建立账户；写卡失败不会留下「库里有账户、卡里是空白卡」的半开状态。ID 卡与不填卡号的虚拟账户直接保存。"
          />
        ) : null}
        <Form form={openForm} layout="vertical">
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
                  const type = cardTypes.find((item) => item.typeNo === value);
                  if (type) {
                    openForm.setFieldValue('ValidDate', dayjs().add(type.validity ?? 365, 'day'));
                  }
                }}
              />
            </Form.Item>
            <Form.Item
              name="CardNo"
              label="卡号"
              extra={
                cardCheck ||
                (options?.isIcCard
                  ? '留空表示不绑定卡片（虚拟账户）'
                  : 'ID 卡：卡号即卡片序列号，点「读序列号」自动带入；留空表示不绑定卡片')
              }
              validateStatus={cardCheck.startsWith('不可用') ? 'error' : undefined}
            >
              <Input
                maxLength={12}
                placeholder={options?.isIcCard ? '最长 12 位' : 'ID 卡序列号，最长 12 位'}
                addonAfter={
                  <ReadCardButton
                    size="small"
                    type="text"
                    withDiagnostics={false}
                    text={options?.isIcCard ? '读卡' : '读序列号'}
                    title={
                      options?.isIcCard
                        ? '用本机读卡器读取 IC 卡卡号与卡序列号'
                        : '用本机读卡器读取 ID 卡序列号，序列号即卡号'
                    }
                    onCardNoRead={(result) => {
                      if (!result.cardNo) {
                        message.warning(
                          options?.isIcCard
                            ? '这是一张空白卡，卡内还没有卡号，可手工输入卡号后发卡'
                            : '没有读到 ID 卡序列号，请重新贴卡或手工输入卡号',
                        );
                        return;
                      }
                      openForm.setFieldValue('CardNo', result.cardNo);
                      // IC 卡：序列号写入 ST_Person.Card_SN；ID 卡：卡号本身就是序列号，Card_SN 留空
                      openForm.setFieldValue('CardSn', options?.isIcCard ? result.serial : undefined);
                      if (openTarget) void verifyCardNo(result.cardNo, openTarget.personId);
                    }}
                  />
                }
                onBlur={(event) => {
                  if (openTarget) void verifyCardNo(event.target.value, openTarget.personId);
                }}
              />
            </Form.Item>
            <Form.Item
              name="CardSn"
              label="卡序列号"
              extra={
                options?.isIcCard
                  ? '仅 IC 卡需要录入，最长 12 位，写入 ST_Person.Card_SN'
                  : `账户信息登记的卡类型为「${options?.cardType || '未设置'}」，不是 IC 卡，不启用卡序列号（卡号已存序列号）`
              }
            >
              <Input maxLength={12} disabled={!options?.isIcCard} placeholder="仅 IC 卡可填" />
            </Form.Item>
            <Form.Item name="Password" label="帐户密码" extra="留空表示开户后不设密码；按 CS EncryptStr 加密存入 Card_Password">
              <Input.Password maxLength={20} autoComplete="new-password" />
            </Form.Item>
            <Form.Item name="ValidDate" label="有效期" extra="默认取帐户类别的有效天数，可手工调整">
              <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item
              name="MainFund"
              label="开户充值（主账户）"
              extra="充值流水 ST_SupplyFund.Card_Balance 记充值前余额（开户时为 0）"
            >
              <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="SmallFund"
              label="小账户初始金额"
              extra={
                options?.isIcCard
                  ? '仅 IC 卡可转入小账户（电子钱包）'
                  : `账户信息登记的卡类型为「${options?.cardType || '未设置'}」，不是 IC 卡，不支持小账户`
              }
            >
              <InputNumber
                min={0}
                max={99999999}
                precision={2}
                style={{ width: '100%' }}
                disabled={!options?.isIcCard}
              />
            </Form.Item>
            <Form.Item name="Remark" label="备注">
              <Input maxLength={50} />
            </Form.Item>
          </div>
          {cardCheck ? <Alert style={{ marginBottom: 12 }} type={cardCheck.startsWith('不可用') ? 'error' : 'info'} showIcon message={cardCheck} /> : null}
          <Form.Item name="ConfirmBlacklist" valuePropName="checked">
            <Checkbox>卡号曾进入黑名单，已核实可以继续开户</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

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
              <Input maxLength={30} />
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
