import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  AutoComplete,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Timeline,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import { fetchCardDeptTree } from '@/services/card';
import { fetchLossHistory, fetchLossList, lossCard, unlossCard } from '@/services/cardAccount';
import type { CardCardRow, CardLogRow } from '@/types/cardAccount';
import type { CardDeptNode } from '@/types/card';
import { CardDeptSearchRow, CardDeptTreePanel, filterCardDeptNodes, formatDateTime } from './shared';
import {
  CARD_STATE_OPTIONS,
  LOSS_REASONS,
  PERSON_SCOPE_OPTIONS,
  cardStateTagOf,
  isCardReadOnly,
  money,
  newRequestNo,
  opTypeText,
} from './accountShared';

interface LossFormValues {
  ReasonText: string;
  Channel: 'WINDOW' | 'PHONE';
  Contact?: string;
  PoliceReport: boolean;
  Password?: string;
  AuthCode?: string;
  FoundNote?: string;
}

/**
 * 卡挂失与解挂：状态机 0 →(挂失) 1 →(解挂) 0。
 * 已补卡的挂失记录禁止解挂（后端返回 40920），挂失卡禁止消费。
 */
export default function CardLossPage() {
  const { message } = App.useApp();
  const { has } = usePermission();

  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptKeyword, setDeptKeyword] = useState('');
  const [deptId, setDeptId] = useState<number | undefined>();
  const [showDisabled, setShowDisabled] = useState(false);

  const [rows, setRows] = useState<CardCardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [cardState, setCardState] = useState<number | undefined>();
  const [personScope, setPersonScope] = useState<'active' | 'deleted' | 'all'>('active');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [remindDays, setRemindDays] = useState(30);

  const [lossTarget, setLossTarget] = useState<CardCardRow | null>(null);
  const [unlossTarget, setUnlossTarget] = useState<CardCardRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<LossFormValues>();

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<CardLogRow[]>([]);
  const [historyTitle, setHistoryTitle] = useState('');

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
    fetchLossList({
      keyword: keyword.trim() || undefined,
      // 默认不限定卡状态：在册人员的正常卡要查得到才能挂失，挂失卡要查得到才能解挂
      cardState,
      deptId,
      includeChildren: true,
      personScope,
      page,
      pageSize,
    })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
        setRemindDays(result.remindDays ?? 30);
      })
      .catch((error) => {
        setRows([]);
        setTotal(0);
        message.error(error instanceof Error ? error.message : '读取挂失清单失败');
      })
      .finally(() => setLoading(false));
  }, [keyword, cardState, deptId, personScope, page, pageSize, message]);

  useEffect(() => {
    load();
  }, [load]);

  const openLoss = (record: CardCardRow) => {
    setLossTarget(record);
    form.resetFields();
    form.setFieldsValue({
      ReasonText: LOSS_REASONS[0],
      Channel: 'WINDOW',
      Contact: record.mobile ?? '',
      PoliceReport: false,
      Password: '',
      AuthCode: '',
      FoundNote: '',
    });
  };

  const openUnloss = (record: CardCardRow) => {
    setUnlossTarget(record);
    form.resetFields();
    form.setFieldsValue({ FoundNote: '' });
  };

  const submitLoss = async () => {
    if (!lossTarget) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      await lossCard(lossTarget.personId, {
        ReasonText: values.ReasonText,
        Channel: values.Channel,
        Contact: values.Contact?.trim() || undefined,
        PoliceReport: values.PoliceReport === true,
        Password: values.Password?.trim() || undefined,
        AuthCode: values.AuthCode?.trim() || undefined,
        FoundNote: values.FoundNote?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      message.success('挂失成功，该卡已禁止消费');
      setLossTarget(null);
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '挂失失败');
    } finally {
      setSaving(false);
    }
  };

  const submitUnloss = async () => {
    if (!unlossTarget) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      await unlossCard(unlossTarget.personId, {
        ReasonText: '核实卡片已找回，解除挂失',
        FoundNote: values.FoundNote?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      message.success('解挂成功，卡已恢复正常');
      setUnlossTarget(null);
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '解挂失败');
    } finally {
      setSaving(false);
    }
  };

  const openHistory = async (record: CardCardRow) => {
    setHistoryOpen(true);
    setHistoryTitle(`${record.personName ?? ''}（${record.personNo ?? ''}）`);
    setHistoryLoading(true);
    setHistoryItems([]);
    try {
      const result = await fetchLossHistory(record.personId);
      setHistoryItems(result.items ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取挂失记录失败');
    } finally {
      setHistoryLoading(false);
    }
  };

  const columns: ColumnsType<CardCardRow> = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 100 },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 160, render: (value: string | null) => value || '-' },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (value: string | null) => value || '-' },
    { title: '帐户类别', key: 'typeNo', width: 150, render: (_, record) => (record.typeNo ? `${record.typeNo} ${record.typeName ?? ''}` : '-') },
    { title: '状态', key: 'cardState', width: 90, render: (_, record) => cardStateTagOf(record) },
    { title: '主账户', dataIndex: 'balance', key: 'balance', width: 100, align: 'right', render: (value: number | null) => money(value) },
    {
      title: '销户时间',
      dataIndex: 'closeDate',
      key: 'closeDate',
      width: 150,
      render: (value: string | null) => formatDateTime(value),
    },
    {
      title: '挂失天数',
      key: 'lostDays',
      width: 130,
      render: (_, record) =>
        record.lostDays > 0 ? (
          <Space size={4}>
            <span>{record.lostDays} 天</span>
            {record.longTerm ? <Tag color="red">待处理</Tag> : null}
          </Space>
        ) : (
          <span className="card-muted">-</span>
        ),
    },
    {
      title: '受理渠道',
      dataIndex: 'lostChannel',
      key: 'lostChannel',
      width: 200,
      render: (value: string | null) => value || <span className="card-muted">-</span>,
    },
    { title: '最近挂失', dataIndex: 'lastLockTime', key: 'lastLockTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    { title: '最近解挂', dataIndex: 'lastUnlockTime', key: 'lastUnlockTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          {has('card:cardLoss:loss') && (
            <Button
              type="link"
              size="small"
              danger
              disabled={isCardReadOnly(record) || record.cardState !== 0}
              title={
                isCardReadOnly(record)
                  ? '该人员当前没有可用卡（已注销 / 已销户 / 未开户），不能办理挂失'
                  : record.cardState !== 0
                    ? '只有正常状态可以挂失'
                    : undefined
              }
              onClick={() => openLoss(record)}
            >
              挂失
            </Button>
          )}
          {has('card:cardLoss:unloss') && (
            <Button
              type="link"
              size="small"
              disabled={isCardReadOnly(record) || record.cardState !== 1}
              title={
                isCardReadOnly(record)
                  ? '该人员当前没有可用卡（已注销 / 已销户 / 未开户），不能办理解挂'
                  : record.cardState !== 1
                    ? '只有挂失状态可以解挂'
                    : undefined
              }
              onClick={() => openUnloss(record)}
            >
              解挂
            </Button>
          )}
          <Button type="link" size="small" onClick={() => openHistory(record)}>
            记录
          </Button>
        </Space>
      ),
    },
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
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
          />
          <ReadCardButton
            size="middle"
            text="读卡定位"
            title="刷卡后自动按卡号过滤，避免手工输错卡号挂错人"
            onCardRead={(card) => {
              if (!card.cardNo) {
                message.warning('这张卡卡内没有卡号，无法定位人员');
                return;
              }
              setPage(1);
              setKeyword(card.cardNo);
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
          {personScope === 'active' ? (
            <Select
              allowClear
              style={{ width: 140 }}
              placeholder="全部卡状态"
              value={cardState}
              onChange={(value) => {
                setPage(1);
                setCardState(value);
              }}
              options={CARD_STATE_OPTIONS}
            />
          ) : null}
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <span className="card-muted">
            {personScope === 'active'
              ? `默认查询全部卡状态（正常可直接挂失、挂失可解挂）；挂失超过 ${remindDays} 天标记为待处理，已补卡的挂失记录不可解挂`
              : '已注销 / 已销户 / 未开户人员没有可用卡，只能查看挂失解挂历史，不能办理挂失与解挂'}
          </span>
        </div>

        <Table
          rowKey="personId"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 1620 }}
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
      </section>

      <Modal
        title={lossTarget ? `挂失：${lossTarget.personName ?? ''}（${lossTarget.cardNo ?? ''}）` : '挂失'}
        open={Boolean(lossTarget)}
        onOk={submitLoss}
        confirmLoading={saving}
        onCancel={() => setLossTarget(null)}
        okText="确认挂失"
        okButtonProps={{ danger: true }}
        width={680}
        destroyOnClose
      >
        <Alert
          style={{ marginBottom: 12 }}
          type="warning"
          showIcon
          message="挂失后该卡禁止消费，写 ST_LockCard"
          description="挂失卡不允许冻结；如需恢复使用请办理解挂或补卡。"
        />
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="ReasonText" label="挂失原因" rules={[{ required: true, message: '请选择或填写挂失原因' }]}>
            <AutoComplete
              options={LOSS_REASONS.map((item) => ({ value: item }))}
              filterOption={(input, option) => String(option?.value ?? '').includes(input)}
            />
          </Form.Item>
          <Form.Item name="Channel" label="受理渠道" rules={[{ required: true }]}>
            <Radio.Group
              options={[
                { value: 'WINDOW', label: '窗口受理' },
                { value: 'PHONE', label: '电话受理' },
              ]}
            />
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, next) => prev.Channel !== next.Channel}
          >
            {({ getFieldValue }) =>
              getFieldValue('Channel') === 'PHONE' ? (
                <Form.Item
                  name="Contact"
                  label="联系方式"
                  rules={[{ required: true, message: '电话受理必须填写联系方式' }, { max: 30, message: '不超过 30 位' }]}
                >
                  <Input maxLength={30} placeholder="来电号码或回访电话" />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item name="PoliceReport" label="是否已报警" valuePropName="checked">
            <Switch checkedChildren="已报警" unCheckedChildren="未报警" />
          </Form.Item>
          <div className="card-form-grid">
            <Form.Item name="Password" label="帐户密码">
              <Input.Password maxLength={20} autoComplete="new-password" />
            </Form.Item>
            <Form.Item name="AuthCode" label="复核码">
              <Input.Password maxLength={30} autoComplete="new-password" />
            </Form.Item>
          </div>
          <Form.Item name="FoundNote" label="补充说明">
            <Input.TextArea rows={2} maxLength={100} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={unlossTarget ? `解挂：${unlossTarget.personName ?? ''}（${unlossTarget.cardNo ?? ''}）` : '解挂'}
        open={Boolean(unlossTarget)}
        onOk={submitUnloss}
        confirmLoading={saving}
        onCancel={() => setUnlossTarget(null)}
        okText="确认解挂"
        destroyOnClose
      >
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="已补卡的挂失记录不可解挂"
          description="后端会校验挂失之后是否存在补卡记录（ST_AlterCard），存在时返回「该卡已补办」。"
        />
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="FoundNote" label="卡片找回经过">
            <Input.TextArea rows={3} maxLength={100} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={`挂失解挂记录：${historyTitle}`}
        width={560}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        destroyOnClose
      >
        {historyLoading ? (
          <Card loading bordered={false} />
        ) : historyItems.length === 0 ? (
          <p className="card-muted">暂无挂失解挂记录</p>
        ) : (
          <Timeline
            items={historyItems.map((item) => ({
              color: item.opType === 'LOSS' ? 'orange' : 'green',
              children: (
                <div>
                  <Space size={6} wrap>
                    <strong>{opTypeText(item.opType)}</strong>
                    <span className="card-muted">{formatDateTime(item.opTime)}</span>
                    <span className="card-muted">操作员 {item.opUser || '-'}</span>
                  </Space>
                  <div className="card-muted">
                    状态 {item.beforeState ?? '-'} → {item.afterState ?? '-'}
                    {item.remark ? ` · ${item.remark}` : ''}
                    {item.ext1 ? ` · ${item.ext1}` : ''}
                  </div>
                </div>
              ),
            }))}
          />
        )}
      </Drawer>
    </div>
  );
}
