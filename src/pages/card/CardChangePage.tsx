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
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SearchOutlined, SwapOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { useCardReader } from '@/hooks/useCardReader';
import { reportCardWrite } from '@/services/cardReaderApi';
import { toCardTypeNo } from '@/services/cardReader';
import { fetchCardDeptTree } from '@/services/card';
import {
  changeCard,
  checkNewCardNo,
  fetchAlterRecords,
  fetchCards,
  fetchChangeContext,
} from '@/services/cardAccount';
import type { CardAlterRow, CardCardRow, CardChangeContext } from '@/types/cardAccount';
import type { CardDeptNode } from '@/types/card';
import { CardDeptSearchRow, CardDeptTreePanel, filterCardDeptNodes, formatDateTime } from './shared';
import {
  PERSON_SCOPE_OPTIONS,
  cardStateTag,
  cardStateTagOf,
  isCardReadOnly,
  money,
  newRequestNo,
} from './accountShared';
import ReadCardButton from '@/components/CardReader/ReadCardButton';

interface ChangeFormValues {
  NewCardNo: string;
  NewCardSn?: string;
  AlterFee?: number;
  ResetPassword: boolean;
  NewPassword?: string;
  Password?: string;
  AuthCode?: string;
  Remark?: string;
}

/**
 * 换卡与补卡：旧卡入黑名单、人员卡号改写、IC 卡清小账户并恢复状态。
 * 换卡允许正常与挂失状态，补卡只允许挂失状态；工本费只登记不退。
 * 在册 / 注销只按 ST_Person.Is_Del 判定；已注销、已销户、未开户人员没有可用卡，只能查换卡记录。
 */
export default function CardChangePage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const { reader, config: readerConfig } = useCardReader();

  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptKeyword, setDeptKeyword] = useState('');
  const [deptId, setDeptId] = useState<number | undefined>();
  const [showDisabled, setShowDisabled] = useState(false);

  const [tab, setTab] = useState<'cards' | 'records'>('cards');
  const [personScope, setPersonScope] = useState<'active' | 'deleted' | 'all'>('active');

  const [rows, setRows] = useState<CardCardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [records, setRecords] = useState<CardAlterRow[]>([]);
  const [recordTotal, setRecordTotal] = useState(0);
  const [recordLoading, setRecordLoading] = useState(false);
  const [recordKeyword, setRecordKeyword] = useState('');
  const [recordRange, setRecordRange] = useState<[Dayjs, Dayjs] | null>([dayjs().subtract(30, 'day'), dayjs()]);

  const [target, setTarget] = useState<CardCardRow | null>(null);
  const [context, setContext] = useState<CardChangeContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [changeType, setChangeType] = useState<'CHANGE' | 'REPLACE'>('CHANGE');
  const [newCardCheck, setNewCardCheck] = useState('');
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<ChangeFormValues>();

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

  const treeDeptNodes = useMemo(
    () => (showDisabled ? deptNodes : deptNodes.filter((node) => node.isDel !== true)),
    [deptNodes, showDisabled],
  );
  const disabledDeptCount = useMemo(() => deptNodes.filter((node) => node.isDel === true).length, [deptNodes]);
  const matchedDeptCount = useMemo(
    () => filterCardDeptNodes(treeDeptNodes, deptKeyword).length,
    [treeDeptNodes, deptKeyword],
  );

  const load = useCallback(() => {
    setLoading(true);
    fetchCards({
      keyword: keyword.trim() || undefined,
      deptId,
      includeChildren: true,
      personScope,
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
        message.error(error instanceof Error ? error.message : '读取卡片列表失败');
      })
      .finally(() => setLoading(false));
  }, [keyword, deptId, personScope, page, pageSize, message]);

  useEffect(() => {
    load();
  }, [load]);

  const loadRecords = useCallback(() => {
    setRecordLoading(true);
    fetchAlterRecords({
      keyword: recordKeyword.trim() || undefined,
      from: recordRange?.[0]?.format('YYYY-MM-DD'),
      to: recordRange?.[1]?.format('YYYY-MM-DD'),
      deptId,
      includeChildren: true,
      personScope,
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
        message.error(error instanceof Error ? error.message : '读取换卡记录失败');
      })
      .finally(() => setRecordLoading(false));
  }, [recordKeyword, recordRange, deptId, personScope, page, pageSize, message]);

  useEffect(() => {
    if (tab === 'records') loadRecords();
  }, [tab, loadRecords]);

  const openChange = async (record: CardCardRow, type: 'CHANGE' | 'REPLACE') => {
    setTarget(record);
    setChangeType(type);
    setContext(null);
    setNewCardCheck('');
    form.resetFields();
    form.setFieldsValue({
      NewCardNo: '',
      NewCardSn: '',
      AlterFee: 0,
      ResetPassword: false,
      NewPassword: '',
      Password: '',
      AuthCode: '',
      Remark: type === 'REPLACE' ? '补卡' : '换卡',
    });
    setContextLoading(true);
    try {
      const detail = await fetchChangeContext(record.personId);
      setContext(detail);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取换卡上下文失败');
    } finally {
      setContextLoading(false);
    }
  };

  const verifyNewCardNo = async (cardNo: string) => {
    if (!target || !cardNo.trim()) {
      setNewCardCheck('');
      return;
    }
    try {
      const result = await checkNewCardNo({
        cardNo: cardNo.trim(),
        personId: target.personId,
        oldCardNo: context?.oldCardNo ?? undefined,
      });
      if (result.available) {
        setNewCardCheck(result.reason ? `可用（${result.reason}）` : '卡号可用');
      } else {
        setNewCardCheck(`不可用：${result.reason ?? ''}`);
      }
    } catch {
      setNewCardCheck('');
    }
  };

  const submit = async () => {
    if (!target) return;
    const values = await form.validateFields();
    if (newCardCheck.startsWith('不可用')) {
      message.error('新卡号不可用，请更换后再提交');
      return;
    }
    if (changeType === 'CHANGE' && context?.isIcCard) {
      const confirmed = await new Promise<boolean>((resolve) => {
        modal.confirm({
          title: 'IC 卡换卡会清零小账户余额',
          content: '按 CS 口径，IC 卡换卡后 Card_SmallBalance 归零、卡状态恢复为正常。确认继续？',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!confirmed) return;
    }
    const newCardNo = values.NewCardNo.trim();
    // 只有 IC 卡需要写新卡：ID 卡没有扇区，读序列号即为卡号
    const needWriteCard = context?.isIcCard === true && Boolean(newCardNo);

    const pwdText = String(values.NewPassword ?? '').trim();
    const cardPassword =
      values.ResetPassword && /^\d{1,5}$/.test(pwdText) && Number(pwdText) <= 65535 ? pwdText.padStart(4, '0') : undefined;
    const personName = String(context?.personName ?? '').trim();
    const canWriteName = readerConfig.writePersonName && personName.length > 0 && Array.from(personName).length <= 4;
    // 换卡时主账户余额结转、小账户按 CS 口径清零
    const carriedBalance = Number(context?.balance ?? 0);
    // 原帐户密码/授权码由后端在保存时校验，前端无法预校验（校验失败会累加失败次数甚至锁卡），
    // 只能在这里提醒：两项都没填时，卡设了密码就一定过不了，而那时新卡已经写好了
    const noCredential =
      !String(values.Password ?? '').trim() && !String(values.AuthCode ?? '').trim();

    /** 落库。只在「写新卡成功」或「ID 卡无需写卡」之后调用，保证旧卡不会提前作废 */
    const saveToDb = async (cardWritten: boolean, resolvedCardSn?: string) => {
      const newCardSn = context?.isIcCard ? String(resolvedCardSn ?? values.NewCardSn ?? '').trim() : '';
      const result = await changeCard(target.personId, {
        OldCardNo: context?.oldCardNo ?? undefined,
        NewCardNo: newCardNo,
        NewCardSn: newCardSn || undefined,
        AlterFee: values.AlterFee ?? 0,
        ResetPassword: values.ResetPassword === true,
        NewPassword: values.ResetPassword ? values.NewPassword?.trim() || undefined : undefined,
        ChangeType: changeType,
        Password: values.Password?.trim() || undefined,
        AuthCode: values.AuthCode?.trim() || undefined,
        Remark: values.Remark?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      modal.success({
        title: `${changeType === 'REPLACE' ? '补卡' : '换卡'}完成${cardWritten ? '，新卡已写入' : ''}`,
        content: `旧卡号 ${result.oldCardNo || '-'} → 新卡号 ${
          result.newCardNo || '-'
        }，工本费 ¥${money(result.alterFee)}，换卡记录号 ${result.alterId}${
          cardWritten ? `；卡内余额 ¥${money(carriedBalance)}，已回读校验` : ''
        }`,
      });
      setTarget(null);
      load();
    };

    // ID 卡：没有可写的扇区，直接落库
    if (!needWriteCard) {
      setSaving(true);
      try {
        await saveToDb(false);
      } catch (error) {
        message.error(error instanceof Error ? error.message : '换卡失败');
      } finally {
        setSaving(false);
      }
      return;
    }

    // IC 卡：先写新卡，写成功后才落库 —— 一旦落库，旧卡立即进黑名单、新卡号立即绑定，
    // 此时若写新卡失败，客户手上两张卡都不能用（旧卡已废、新卡空白），业务会直接中断。
    modal.confirm({
      title: '请把新卡放到读卡器上',
      width: 480,
      content: (
        <ul style={{ paddingLeft: 18, lineHeight: 1.9, margin: 0 }}>
          <li>新卡号：{newCardNo}</li>
          <li>
            新卡序列号：
            {values.NewCardSn?.trim() ? (
              values.NewCardSn.trim()
            ) : (
              <span style={{ color: '#1677ff' }}>未填，写入时自动从卡片读取并登记</span>
            )}
          </li>
          <li>帐户类别：{context?.typeNo || '-'}</li>
          <li>主账户：¥{money(carriedBalance)}</li>
          <li>小账户：¥0.00（换卡按 CS 口径清零）</li>
          {cardPassword ? <li>帐户密码：{cardPassword}</li> : <li>帐户密码：不写入（未重置或不是 1~5 位数字）</li>}
          {canWriteName ? <li>姓名：{personName}</li> : null}
          {noCredential ? (
            <li style={{ color: '#d46b08' }}>
              原帐户密码与授权码都没填：原卡设了密码时，提交换卡会被拒绝，而那时新卡已经写好。
              建议先取消、补填后再提交（原卡无密码时可直接继续）
            </li>
          ) : null}
          <li style={{ color: '#8c8c8c' }}>
            写入约需 2 秒，写后自动回读校验；<b>写卡成功后才会提交换卡</b>，写卡失败不会动旧卡
          </li>
        </ul>
      ),
      okText: '写入新卡并提交',
      cancelText: '取消',
      onOk: async () => {
        setSaving(true);
        let cardWritten = false;
        // 参数类问题（新卡号被占）要回表单改，不能留在写卡对话框里重试
        let needFixForm = false;
        try {
          // 1. 写卡前复核新卡号：表单校验结果可能已过期
          const check = await checkNewCardNo({
            cardNo: newCardNo,
            personId: target.personId,
            oldCardNo: context?.oldCardNo ?? undefined,
          });
          if (!check.available) {
            needFixForm = true;
            throw new Error(`新卡号 ${newCardNo} 不可用：${check.reason ?? '已被占用'}。未写卡，也未换卡`);
          }

          // 2. 写新卡
          if (!reader.isReady) await reader.requestDevice();
          const written = await reader.writeCard(
            {
              cardNo: newCardNo,
              cardTypeNo: toCardTypeNo(context?.typeNo),
              password: cardPassword,
              compCode: readerConfig.compCode || undefined,
              mainBalance: carriedBalance,
              smallBalance: 0,
              personName: canWriteName ? personName : undefined,
            },
            { expectCardNo: newCardNo },
          );
          cardWritten = true;

          // 新卡序列号：没手输就用写卡时读到的卡片物理序列号；手输与卡片不一致时按卡片更正
          const typedCardSn = String(values.NewCardSn ?? '').trim();
          const actualCardSn = String(written.uid ?? '').trim();
          const resolvedCardSn = actualCardSn || typedCardSn;
          if (actualCardSn && typedCardSn !== actualCardSn) {
            form.setFieldValue('NewCardSn', actualCardSn);
            if (typedCardSn) {
              message.warning(`输入的新卡序列号 ${typedCardSn} 与卡片实际序列号 ${actualCardSn} 不一致，已按卡片实际序列号登记`);
            } else {
              message.info(`未填新卡序列号，已从卡片读取 ${actualCardSn} 并登记`);
            }
          }

          reportCardWrite({
            cardNo: newCardNo,
            personId: target.personId,
            uid: written.uid,
            scene: 'CHANGE',
            success: true,
            steps: written.steps,
            card: written.card,
          }).catch(() => undefined);

          // 3. 写卡成功才落库
          await saveToDb(true, resolvedCardSn);
        } catch (error) {
          const text = error instanceof Error ? error.message : '操作失败';
          if (!cardWritten) {
            message.error(`未写新卡，换卡也未提交，旧卡仍可正常使用：${text}`);
            if (needFixForm) return;
            throw error instanceof Error ? error : new Error(text);
          }
          // 新卡已写、换卡没存：新卡此时刷不出账户（库里还绑着旧卡号），必须说清楚
          modal.error({
            title: '新卡已写入，但换卡未保存',
            width: 540,
            content: (
              <div style={{ lineHeight: 1.9 }}>
                <Typography.Paragraph style={{ marginBottom: 8 }}>{text}</Typography.Paragraph>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                  新卡（{newCardNo}）已经写好、卡内是这位人员的数据，但系统里仍然绑着旧卡号 {context?.oldCardNo || '-'}。
                  此时<b>旧卡照常可用，新卡暂时刷不出账户</b>，请先不要把新卡发给持卡人；
                  排除上面这个原因后重新点「确认换卡」即可，新卡号保持不变、不需要换卡，同一张卡重复写入是安全的。
                </Typography.Paragraph>
              </div>
            ),
          });
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const columns: ColumnsType<CardCardRow> = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100 },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 160, render: (value: string | null) => value || '-' },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (value: string | null) => value || '-' },
    { title: '卡序列号', dataIndex: 'cardSn', key: 'cardSn', width: 120, render: (value: string | null) => value || '-' },
    { title: '帐户类别', key: 'typeNo', width: 150, render: (_, record) => (record.typeNo ? `${record.typeNo} ${record.typeName ?? ''}` : '-') },
    { title: '状态', key: 'cardState', width: 90, render: (_, record) => cardStateTagOf(record) },
    { title: '主账户', dataIndex: 'balance', key: 'balance', width: 100, align: 'right', render: (value: number | null) => money(value) },
    { title: '小账户', dataIndex: 'smallBalance', key: 'smallBalance', width: 100, align: 'right', render: (value: number | null) => money(value) },
    {
      title: '销户时间',
      dataIndex: 'closeDate',
      key: 'closeDate',
      width: 150,
      render: (value: string | null) => formatDateTime(value),
    },
    { title: '换卡次数', dataIndex: 'alterCount', key: 'alterCount', width: 100, align: 'right', render: (value: number) => (value > 0 ? <Tag color="blue">{value} 次</Tag> : <span className="card-muted">0</span>) },
    { title: '最近冻结', dataIndex: 'lastLockTime', key: 'lastLockTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '操作',
      key: 'actions',
      width: 170,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          {has('card:cardChange:change') && (
            <Button
              type="link"
              size="small"
              icon={<SwapOutlined />}
              disabled={isCardReadOnly(record) || (record.cardState !== 0 && record.cardState !== 1)}
              title={
                isCardReadOnly(record)
                  ? '该人员当前没有可用卡（已注销 / 已销户 / 未开户），不能办理换卡'
                  : record.cardState === 2
                    ? '冻结状态不允许换卡'
                    : undefined
              }
              onClick={() => openChange(record, 'CHANGE')}
            >
              换卡
            </Button>
          )}
          {has('card:cardChange:change') && (
            <Button
              type="link"
              size="small"
              disabled={isCardReadOnly(record) || record.cardState !== 1}
              title={
                isCardReadOnly(record)
                  ? '该人员当前没有可用卡（已注销 / 已销户 / 未开户），不能办理补卡'
                  : record.cardState !== 1
                    ? '补卡只允许挂失状态'
                    : undefined
              }
              onClick={() => openChange(record, 'REPLACE')}
            >
              补卡
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const recordColumns: ColumnsType<CardAlterRow> = [
    { title: '换卡时间', dataIndex: 'alterDate', key: 'alterDate', width: 150, render: (value: string | null) => formatDateTime(value) },
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100 },
    {
      title: '部门',
      dataIndex: 'deptName',
      key: 'deptName',
      width: 160,
      render: (value: string | null) => value || '-',
    },
    {
      title: '人员状态',
      key: 'personStatus',
      width: 90,
      render: (_, record) => (record.personIsDel ? <Tag color="default">已注销</Tag> : <Tag color="green">在册</Tag>),
    },
    { title: '旧卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (value: string | null) => value || '-' },
    { title: '新卡号', dataIndex: 'newCardNo', key: 'newCardNo', width: 130, render: (value: string | null) => value || '-' },
    { title: '工本费', dataIndex: 'alterFee', key: 'alterFee', width: 100, align: 'right', render: (value: number | null) => money(value) },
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
        <Tabs
          activeKey={tab}
          onChange={(key) => {
            setPage(1);
            setTab(key as 'cards' | 'records');
          }}
          items={[
            {
              key: 'cards',
              label: '换卡与补卡',
              children: (
                <>
                  <div className="system-toolbar">
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      style={{ width: 220 }}
                      placeholder="搜索编号 / 姓名 / 卡号"
                      value={keyword}
                      onChange={(event) => {
                        setPage(1);
                        setKeyword(event.target.value);
                      }}
                    />
                    <Select
                      style={{ width: 140 }}
                      value={personScope}
                      onChange={(value) => {
                        setPage(1);
                        setPersonScope(value);
                      }}
                      options={PERSON_SCOPE_OPTIONS}
                    />
                    <Button icon={<ReloadOutlined />} onClick={load}>
                      刷新
                    </Button>
                    <span className="card-muted">
                      {personScope === 'active'
                        ? '冻结状态不允许换卡；补卡只允许挂失状态，且原挂失记录保留'
                        : '已注销 / 已销户 / 未开户人员没有可用卡，只能查看卡务历史，不能办理换卡与补卡'}
                    </span>
                  </div>
                  <Table
                    rowKey="personId"
                    size="small"
                    loading={loading}
                    columns={columns}
                    dataSource={rows}
                    scroll={{ x: 1560 }}
                    pagination={{
                      current: page,
                      pageSize,
                      total,
                      showSizeChanger: true,
                      pageSizeOptions: [20, 50, 100],
                      showTotal: (count) => `共 ${count} 张卡`,
                      onChange: (nextPage, nextSize) => {
                        setPage(nextPage);
                        setPageSize(nextSize);
                      },
                    }}
                  />
                </>
              ),
            },
            {
              key: 'records',
              label: '换卡记录',
              children: (
                <>
                  <div className="system-toolbar">
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      style={{ width: 220 }}
                      placeholder="搜索人员或卡号"
                      value={recordKeyword}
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
                            setRecordKeyword(result.cardNo);
                          }}
                        />
                      }
                      onChange={(event) => {
                        setPage(1);
                        setRecordKeyword(event.target.value);
                      }}
                    />
                    <DatePicker.RangePicker
                      value={recordRange}
                      onChange={(values) => {
                        setPage(1);
                        setRecordRange(values as [Dayjs, Dayjs] | null);
                      }}
                    />
                    <Select
                      style={{ width: 140 }}
                      value={personScope}
                      onChange={(value) => {
                        setPage(1);
                        setPersonScope(value);
                      }}
                      options={PERSON_SCOPE_OPTIONS}
                    />
                    <Button icon={<ReloadOutlined />} onClick={loadRecords}>
                      刷新
                    </Button>
                  </div>
                  <Table
                    rowKey="idKey"
                    size="small"
                    loading={recordLoading}
                    columns={recordColumns}
                    dataSource={records}
                    scroll={{ x: 1300 }}
                    pagination={{
                      current: page,
                      pageSize,
                      total: recordTotal,
                      showSizeChanger: true,
                      pageSizeOptions: [20, 50, 100],
                      showTotal: (count) => `共 ${count} 条换卡记录`,
                      onChange: (nextPage, nextSize) => {
                        setPage(nextPage);
                        setPageSize(nextSize);
                      },
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </section>

      <Modal
        title={
          target
            ? `${changeType === 'REPLACE' ? '补卡' : '换卡'}：${target.personName ?? ''}（${target.personNo ?? ''}）`
            : '换卡'
        }
        open={Boolean(target)}
        onOk={submit}
        confirmLoading={saving}
        onCancel={() => setTarget(null)}
        okText={changeType === 'REPLACE' ? '确认补卡' : '确认换卡'}
        width={760}
        destroyOnClose
      >
        {contextLoading ? (
          <Card loading bordered={false} />
        ) : context ? (
          <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
            <Descriptions.Item label="旧卡号">{context.oldCardNo || '-'}</Descriptions.Item>
            <Descriptions.Item label="卡状态">{cardStateTag(context.cardState)}</Descriptions.Item>
            <Descriptions.Item label="帐户类别">
              {context.typeNo ? `${context.typeNo} ${context.typeName ?? ''}` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="是否 IC 卡">{context.isIcCard ? <Tag color="blue">是</Tag> : <Tag>否</Tag>}</Descriptions.Item>
            <Descriptions.Item label="主账户">¥{money(context.balance)}</Descriptions.Item>
            <Descriptions.Item label="小账户">¥{money(context.smallBalance)}</Descriptions.Item>
            <Descriptions.Item label="押金">¥{money(context.foregift)}</Descriptions.Item>
            <Descriptions.Item label="最近冻结">{formatDateTime(context.lastLockTime)}</Descriptions.Item>
          </Descriptions>
        ) : null}

        {context?.isIcCard ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="IC 卡换卡：先写新卡，写卡成功后才提交换卡"
            description="点「确认换卡」后先把新卡号、帐户类别、结转余额写进新卡并回读校验，写卡成功才提交，旧卡这时才作废。写卡失败不会动旧卡，客户照常可以用旧卡。ID 卡无需写卡，直接提交。"
          />
        ) : null}

        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item label="办理类型">
            <Radio.Group
              value={changeType}
              onChange={(event) => setChangeType(event.target.value as 'CHANGE' | 'REPLACE')}
              options={[
                { value: 'CHANGE', label: '换卡（正常 / 挂失）' },
                { value: 'REPLACE', label: '补卡（仅挂失）' },
              ]}
            />
          </Form.Item>
          <div className="card-form-grid">
            <Form.Item
              name="NewCardNo"
              label="新卡号"
              rules={[
                { required: true, message: '请输入新卡号' },
                { max: 12, message: '不超过 12 位' },
              ]}
              validateStatus={newCardCheck.startsWith('不可用') ? 'error' : undefined}
              extra={newCardCheck || '输入后失焦即时校验占用、禁用与黑名单'}
            >
              <Input
                maxLength={12}
                placeholder={context?.isIcCard ? '最长 12 位' : 'ID 卡序列号，最长 12 位'}
                addonAfter={
                  <ReadCardButton
                    size="small"
                    type="text"
                    withDiagnostics={false}
                    text={context?.isIcCard ? '读卡' : '读序列号'}
                    title={
                      context?.isIcCard
                        ? '用读卡器读取新 IC 卡卡号与序列号'
                        : '用读卡器读取新 ID 卡序列号，序列号即卡号'
                    }
                    onCardNoRead={(result) => {
                      if (!result.cardNo) {
                        message.warning(
                          context?.isIcCard
                            ? '这张卡卡内没有卡号，请手工输入新卡号后再发卡'
                            : '没有读到 ID 卡序列号，请重新贴卡或手工输入卡号',
                        );
                        return;
                      }
                      form.setFieldValue('NewCardNo', result.cardNo);
                      // IC 卡：新卡序列号写入 ST_Person.Card_SN；ID 卡：卡号即序列号，Card_SN 留空
                      form.setFieldValue('NewCardSn', context?.isIcCard ? result.serial : undefined);
                      void verifyNewCardNo(result.cardNo);
                    }}
                  />
                }
                onBlur={(event) => {
                  void verifyNewCardNo(event.target.value);
                }}
              />
            </Form.Item>
            <Form.Item
              name="NewCardSn"
              label="新卡序列号"
              rules={[{ max: 12, message: '不超过 12 位' }]}
              extra={
                context?.isIcCard
                  ? '仅 IC 卡需要录入，最长 12 位；留空则在写卡时自动从卡片读取并登记'
                  : '账户信息登记的卡类型不是 IC 卡，不启用卡序列号（卡号已存序列号）'
              }
            >
              <Input maxLength={12} disabled={!context?.isIcCard} placeholder="留空则写卡时自动读取" />
            </Form.Item>
            <Form.Item name="AlterFee" label="工本费" extra="只登记不退">
              <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </div>

          <Form.Item name="ResetPassword" label="同时重置帐户密码" valuePropName="checked">
            <Switch checkedChildren="重置" unCheckedChildren="保持" />
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, next) => prev.ResetPassword !== next.ResetPassword}
          >
            {({ getFieldValue }) =>
              getFieldValue('ResetPassword') ? (
                <Form.Item
                  name="NewPassword"
                  label="新帐户密码"
                  rules={[{ required: true, message: '请输入新帐户密码' }, { max: 20, message: '不超过 20 位' }]}
                >
                  <Input.Password maxLength={20} autoComplete="new-password" />
                </Form.Item>
              ) : null
            }
          </Form.Item>

          {changeType === 'CHANGE' ? (
            <>
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message="换卡需要校验旧帐户密码或复核码"
                description="补卡可免密；换卡按系统参数 Card.PwdVerify.Mode 校验。"
              />
              <div className="card-form-grid">
                <Form.Item name="Password" label="旧帐户密码">
                  <Input.Password maxLength={20} autoComplete="new-password" />
                </Form.Item>
                <Form.Item name="AuthCode" label="复核码">
                  <Input.Password maxLength={30} autoComplete="new-password" />
                </Form.Item>
              </div>
            </>
          ) : null}

          <Form.Item name="Remark" label="备注">
            <Input maxLength={50} />
          </Form.Item>
          <Checkbox disabled checked>
            旧卡号将写入黑名单，人员卡号与加密卡号同步更新
          </Checkbox>
        </Form>
      </Modal>
    </div>
  );
}
