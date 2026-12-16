import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Button, Card, Collapse, DatePicker, Descriptions, Empty, Input, Modal, Select, Space, Spin, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CreditCardOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { searchPersonal } from '@/services/cardAccount';
import type { CardPersonalRow } from '@/types/cardAccount';
import type { CardFundContext, CardFundRecordDetail, CardFundRecordQuery, CardFundRecordRow } from '@/types/cardFund';
import type { PagedResult } from '@/types/system';
import type { IcCardInfo } from '@/services/cardReader';
import { formatDateTime } from './shared';
import { cardStateTagOf, money } from './accountShared';
import ReadCardButton from '@/components/CardReader/ReadCardButton';

/* ---------------- 金额 ---------------- */

/**
 * 资金页面展示用余额：IC 卡读卡成功后一律取卡片实读值，ID 卡/未读卡时取数据库值。
 * 注意：这是“界面展示口径”，记账仍由服务端按库内 Card_Balance 校验。
 */
export interface FundDisplayAmounts {
  balance: number;
  smallBalance: number;
  subsidyFund: number;
  icBalance: number;
  source: 'card' | 'db';
}

export function fundDisplayAmounts(
  context?: CardFundContext | null,
  scannedCard?: IcCardInfo | null,
): FundDisplayAmounts {
  const isIc = `${context?.typeNo ?? ''}${context?.infoCardType ?? ''}`.toUpperCase().includes('IC');
  const fromCard = isIc && typeof scannedCard?.mainBalance === 'number';
  return {
    balance: fromCard ? Number(scannedCard!.mainBalance) : Number(context?.balance ?? 0),
    smallBalance:
      fromCard && typeof scannedCard?.smallBalance === 'number'
        ? Number(scannedCard!.smallBalance)
        : Number(context?.smallBalance ?? 0),
    subsidyFund: Number(context?.subsidyFund ?? 0),
    icBalance: fromCard ? Number(scannedCard!.mainBalance) : Number(context?.icBalance ?? 0),
    source: fromCard ? 'card' : 'db',
  };
}

/** 金额转十进制字符串：接口一律按字符串提交，最多两位小数 */
export function toMoneyText(value?: number | string | null): string {
  if (value === null || value === undefined || value === '') return '';
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(parsed)) return '';
  return parsed.toFixed(2);
}

/**
 * 金额校验：大于 0、最多两位小数、不超过单笔上限。
 * 返回 undefined 表示通过，否则为 AntD 规则的 reject 文案。
 */
export function amountRule(options: { max?: number; allowZero?: boolean; label?: string } = {}) {
  const label = options.label ?? '金额';
  return {
    validator: (_: unknown, value: unknown) => {
      const text = String(value ?? '').trim();
      if (!text) return Promise.reject(new Error(`请输入${label}`));
      const parsed = Number(text.replace(/,/g, ''));
      if (!Number.isFinite(parsed)) return Promise.reject(new Error(`${label}格式不正确`));
      if (parsed < 0) return Promise.reject(new Error(`${label}不能为负数`));
      if (!options.allowZero && parsed === 0) return Promise.reject(new Error(`${label}必须大于 0`));
      if (Math.round(parsed * 100) !== parsed * 100) return Promise.reject(new Error(`${label}最多两位小数`));
      if (options.max && options.max > 0 && parsed > options.max) {
        return Promise.reject(new Error(`${label}不能超过 ${options.max.toFixed(2)} 元`));
      }
      return Promise.resolve();
    },
  };
}

/* ---------------- 文案与标签 ---------------- */

/** 资金动作类型：与后端 FundOpType 一致 */
export function fundOpTypeText(type?: string | null): string {
  switch ((type ?? '').toUpperCase()) {
    case 'RECHARGE':
      return '充值';
    case 'WITHDRAW':
      return '取款';
    case 'TRANSFER':
      return '小账户转账';
    case 'SUBSIDY_ISSUE':
      return '补贴发放';
    case 'SUBSIDY_COLLECT':
      return '补贴领取';
    case 'SUBSIDY_REVOKE':
      return '领取撤销';
    case 'SUBSIDY_CLEAR':
      return '补贴清理';
    case 'CASHIER_ASSIGN':
      return '出纳授权';
    default:
      return type || '-';
  }
}

/** 支付状态：0 待提交、1 成功、2 失败、3 待对账，BS 不扩展枚举 */
export const PAY_STATE_OPTIONS = [
  { value: 0, label: '待提交' },
  { value: 1, label: '成功' },
  { value: 2, label: '失败' },
  { value: 3, label: '待对账' },
];

export function payStateText(state?: number | null): string {
  switch (state) {
    case 0:
      return '待提交';
    case 1:
      return '成功';
    case 2:
      return '失败';
    case 3:
      return '待对账';
    default:
      return '未知';
  }
}

export function payStateTag(state?: number | null) {
  if (state === 1) return <Tag color="green">成功</Tag>;
  if (state === 2) return <Tag color="red">失败</Tag>;
  if (state === 3)
    return (
      <Tooltip title="请求已发出但支付平台未返回，需人工对账">
        <Tag color="gold">待对账</Tag>
      </Tooltip>
    );
  if (state === 0) return <Tag>待提交</Tag>;
  return <Tag>未知</Tag>;
}

/** 对账标记类型：只追加不删除，以最新一条为准 */
export const NOTE_TYPE_OPTIONS = [
  { value: 'CHECKED', label: '已核对' },
  { value: 'REPOSTED', label: '已补记' },
  { value: 'SUSPECT', label: '疑似丢单' },
];

export function noteTypeText(type?: string | null): string {
  switch ((type ?? '').toUpperCase()) {
    case 'CHECKED':
      return '已核对';
    case 'REPOSTED':
      return '已补记';
    case 'SUSPECT':
      return '疑似丢单';
    default:
      return type || '-';
  }
}

export function noteTypeTag(type?: string | null) {
  const value = (type ?? '').toUpperCase();
  if (value === 'CHECKED') return <Tag color="green">已核对</Tag>;
  if (value === 'REPOSTED') return <Tag color="blue">已补记</Tag>;
  if (value === 'SUSPECT') return <Tag color="red">疑似丢单</Tag>;
  return <span className="card-muted">未标记</span>;
}

/** 补贴批次状态：DRAFT / RUNNING / DONE / PARTIAL / FAILED / REVERSED */
export const BATCH_STATUS_OPTIONS = [
  { value: 'DRAFT', label: '已生成名单' },
  { value: 'RUNNING', label: '执行中' },
  { value: 'DONE', label: '已完成' },
  { value: 'PARTIAL', label: '部分成功' },
  { value: 'FAILED', label: '全部失败' },
  { value: 'REVERSED', label: '已冲正' },
];

export function batchStatusText(status?: string | null): string {
  const value = (status ?? '').toUpperCase();
  const found = BATCH_STATUS_OPTIONS.find((item) => item.value === value);
  return found ? found.label : status || '-';
}

export function batchStatusTag(status?: string | null) {
  switch ((status ?? '').toUpperCase()) {
    case 'DRAFT':
      return <Tag>已生成名单</Tag>;
    case 'RUNNING':
      return <Tag color="processing">执行中</Tag>;
    case 'DONE':
      return <Tag color="green">已完成</Tag>;
    case 'PARTIAL':
      return <Tag color="gold">部分成功</Tag>;
    case 'FAILED':
      return <Tag color="red">全部失败</Tag>;
    case 'REVERSED':
      return <Tag color="default">已冲正</Tag>;
    default:
      return <Tag>{status || '未知'}</Tag>;
  }
}

/** 补贴明细状态 */
export function batchItemStatusTag(status?: string | null) {
  switch ((status ?? '').toUpperCase()) {
    case 'SUCCESS':
      return <Tag color="green">已发放</Tag>;
    case 'FAILED':
      return <Tag color="red">失败</Tag>;
    case 'SKIPPED':
      return <Tag color="default">跳过</Tag>;
    case 'PENDING':
      return <Tag>待执行</Tag>;
    default:
      return <Tag>{status || '未知'}</Tag>;
  }
}

/* ---------------- 人员检索侧栏 ---------------- */

interface FundPersonAsideProps {
  /** 按卡号读取账户；不传时由调用方自己回退到当前选中的卡片/人员 */
  onReadCard: (cardNo?: string) => void;
  loading: boolean;
  activePersonId?: number;
  onSelectPerson: (personId: number) => void;
  /** 卡状态异常时的提示语，展示在侧栏底部 */
  hint?: ReactNode;
  /** 读卡器（USB HID）读到卡片后的回调，带上卡内数据供页面比对 */
  onScanCard?: (card: IcCardInfo) => void;
  /** 是否显示“卡内与库内余额不一致”弹窗，仅余额校准页传 true */
  checkBalanceMismatch?: boolean;
}

/**
 * 资金业务左侧人员检索。
 *
 * 这里只有一个输入框：卡号、人员编号、姓名共用。
 * 以前是「卡号」框 + 「人员编号/姓名/卡号」框 + 两个读卡按钮，四个入口都能干同一件事，
 * 操作员要记住"哪个框能刷卡"；现在统一成「一个输入框 + 读取 + 读卡器读卡」。
 *
 * 纯数字输入按卡号直接读账户（卡号一定是数字），其余输入走人员检索。
 */
export function FundPersonAside({
  onReadCard,
  loading,
  activePersonId,
  onSelectPerson,
  hint,
  onScanCard,
  checkBalanceMismatch = false,
}: FundPersonAsideProps) {
  const [keyword, setKeyword] = useState('');
  const [personScope, setPersonScope] = useState<'active' | 'all'>('active');
  const [rows, setRows] = useState<CardPersonalRow[]>([]);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [forbidden, setForbidden] = useState<string | null>(null);

  const search = useCallback(() => {
    const text = keyword.trim();
    if (!text) {
      setRows([]);
      setTotal(0);
      setForbidden(null);
      return;
    }
    setSearching(true);
    searchPersonal({ keyword: text, personScope, page: 1, pageSize: 20 })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
        setForbidden(null);
      })
      .catch((error) => {
        setRows([]);
        setTotal(0);
        setForbidden(error instanceof Error ? error.message : '人员检索不可用');
      })
      .finally(() => setSearching(false));
  }, [keyword, personScope]);

  useEffect(() => {
    const timer = window.setTimeout(search, 320);
    return () => window.clearTimeout(timer);
  }, [search]);

  /** 输入框回车 / 点「读取」：纯数字当卡号直接读账户，否则交给下方人员列表 */
  const readOrSearch = () => {
    const text = keyword.trim();
    if (!text) return;
    if (/^\d{3,}$/.test(text)) {
      // 人员编号也是纯数字，所以读账户的同时把人员列表刷出来：
      // 万一这串数字是编号而不是卡号，读账户失败后还能直接从列表点人，不用再敲一次
      search();
      onReadCard(text);
      return;
    }
    search();
  };

  const hasRows = rows.length > 0;

  return (
    <Card
      size="small"
      className="system-context-card fund-person-aside"
      title="读取账户"
      extra={
        <Button
          size="small"
          type="text"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={() => (keyword.trim() ? search() : onReadCard())}
        >
          刷新
        </Button>
      }
    >
      <Input
        allowClear
        prefix={<SearchOutlined />}
        style={{ width: '100%' }}
        placeholder="卡号 / 姓名 / 编号"
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
        onPressEnter={readOrSearch}
        suffix={
          <ReadCardButton
            variant="icon"
            type="text"
            text="读卡"
            checkBalanceMismatch={checkBalanceMismatch}
            title="用本机读卡器读取卡片，读出后直接带出账户；右侧齿轮打开读卡器诊断（可做原始帧测试）"
            onCardRead={(card) => {
              if (!card.cardNo) return;
              setKeyword(card.cardNo);
              // 读卡即办业务：读出卡号立刻带出账户，不用再点按钮/回车
              if (onScanCard) onScanCard(card);
              else onReadCard(card.cardNo);
            }}
          />
        }
      />

      <div className="card-tree-search-row" style={{ marginTop: 8 }}>
        <Select
          size="small"
          style={{ width: 110 }}
          value={personScope}
          onChange={(value) => setPersonScope(value)}
          options={[
            { value: 'active', label: '在册人员' },
            { value: 'all', label: '含注销' },
          ]}
        />
        <span className="card-muted">默认只查状态正常的持卡人</span>
      </div>

      {keyword.trim() || forbidden ? (
        <div className="system-context-list" style={{ maxHeight: 360, overflowY: 'auto' }}>
          <Spin spinning={searching}>
            {forbidden ? (
              <Alert type="warning" showIcon message="人员检索不可用" description={forbidden} />
            ) : !hasRows ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配人员" />
            ) : (
              rows.map((item) => (
                <button
                  key={item.personId}
                  type="button"
                  className={`system-context-item${item.personId === activePersonId ? ' is-active' : ''}`}
                  onClick={() => onSelectPerson(item.personId)}
                >
                  <strong>
                    {item.personName || '未命名'}（{item.personNo || '-'}）
                  </strong>
                  <span>
                    {item.deptName || '无部门'} · {item.cardNo || '无卡'} · 主账户 ¥{money(item.balance)}
                  </span>
                </button>
              ))
            )}
          </Spin>
        </div>
      ) : (
        <div className="fund-aside-guide">
          <span>1</span>
          <p>
            <strong>读卡或检索账户</strong>
            点输入框右侧的读卡按钮直接刷卡带出账户；手工输卡号后回车读取，输姓名或编号则从下方列表点选。
          </p>
        </div>
      )}

      <div className="card-tree-footer">
        <span className="card-muted">
          {keyword.trim() ? `匹配 ${total} 人，显示前 ${rows.length} 人` : hint ?? '读卡成功后会锁定人员，防止读卡与人员错配'}
        </span>
      </div>
    </Card>
  );
}

/* ---------------- 人员与卡信息 ---------------- */

/** 资金业务的人员与卡信息面板：先突出人员、卡号和状态，其余规则按需展开 */
export function FundAccountPanel({ context }: { context: CardFundContext }) {
  return (
    <Card size="small" bordered={false} className="fund-account-panel">
      <div className="fund-person-summary">
        <div className="fund-person-avatar">{(context.personName || '人').slice(0, 1)}</div>
        <div className="fund-person-main">
          <div>
            <strong>{context.personName || '未命名'}</strong>
            {cardStateTagOf({ cardState: context.cardState, personIsDel: context.personIsDel })}
          </div>
          <span>
            {context.personNo || '-'} · {context.deptName || '未分配部门'}
          </span>
        </div>
        <div className="fund-card-number">
          <span>当前卡号</span>
          <strong>{context.cardNo || '-'}</strong>
        </div>
      </div>

      <div className="fund-account-facts">
        <div>
          <span>账户类别</span>
          <strong>{context.typeName || context.typeNo || '-'}</strong>
        </div>
        <div>
          <span>有效期</span>
          <strong>{context.validDate ? context.validDate.slice(0, 10) : '长期'}</strong>
        </div>
        <div>
          <span>帐户密码</span>
          <strong>{context.pwdConfigured === 1 ? '已设置' : '未设置'}</strong>
        </div>
      </div>

      <Collapse
        ghost
        size="small"
        className="fund-account-more"
        items={[
          {
            key: 'more',
            label: '账户规则与更多信息',
            children: (
              <Descriptions size="small" column={2} className="fund-account-descriptions">
                <Descriptions.Item label="补贴规则">
                  {context.isOnlySubsidy === 1 ? '只使用补贴' : '补贴累加'}
                </Descriptions.Item>
                <Descriptions.Item label="保底余额">¥{money(context.minBalance)}</Descriptions.Item>
                <Descriptions.Item label="小账户上限">¥{money(context.smallAccountMax)}</Descriptions.Item>
                <Descriptions.Item label="最近更新">{formatDateTime(context.lastOpTime)}</Descriptions.Item>
              </Descriptions>
            ),
          },
        ]}
      />
    </Card>
  );
}

/** 余额区：主账户作为核心指标，其余余额并列展示 */
export function FundBalanceCards({
  context,
  amounts,
}: {
  context: CardFundContext;
  amounts?: FundDisplayAmounts;
}) {
  const view = amounts ?? fundDisplayAmounts(context);
  const items = [
    { label: '小账户余额', value: view.smallBalance, hint: view.source === 'card' ? '卡片实读' : '以终端回传为准' },
    { label: '补贴余额', value: view.subsidyFund, hint: '按账户类别规则处理' },
    { label: 'IC 卡内余额', value: view.icBalance, hint: view.source === 'card' ? '卡片主账户实读' : '与主账户同步' },
  ];
  return (
    <section className="fund-balance-hero" aria-label="账户余额">
      <div className="fund-balance-primary">
        <span>主账户余额</span>
        <strong>
          <small>¥</small>
          {money(view.balance)}
        </strong>
        <em>{view.source === 'card' ? '卡片实读，办理前请与持卡人核对' : '办理前请与持卡人核对余额'}</em>
      </div>
      <div className="fund-balance-secondary">
        {items.map((item) => (
          <Tooltip key={item.label} title={item.hint}>
            <div>
              <span>{item.label}</span>
              <strong>¥{money(item.value)}</strong>
            </div>
          </Tooltip>
        ))}
      </div>
    </section>
  );
}

/** 金额快捷填入，减少窗口手输 */
export function FundQuickAmounts({
  values,
  onSelect,
  disabled,
}: {
  values: Array<number | { label: string; value: number }>;
  onSelect: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="fund-quick-amounts">
      <span>快捷金额</span>
      <div>
        {values.map((item) => {
          const value = typeof item === 'number' ? item : item.value;
          const label = typeof item === 'number' ? `¥${item}` : item.label;
          return (
            <Button key={label} size="small" disabled={disabled || value <= 0} onClick={() => onSelect(value)}>
              {label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- 凭证区 ---------------- */

export interface VoucherData {
  title: string;
  voucherNo?: string | null;
  cardNo?: string | null;
  amount?: number | null;
  beforeBalance?: number | null;
  afterBalance?: number | null;
  opUser?: string | null;
  opTime?: string | null;
  extra?: Array<[string, string]>;
}

/** 打印凭证：新开窗口写入统一模板后直接调起打印，避免影响当前页样式 */
export function printVoucher(voucher: VoucherData): boolean {
  const rows: Array<[string, string]> = [
    ['凭证号', voucher.voucherNo || '-'],
    ['卡号', voucher.cardNo || '-'],
    ['金额', `¥${money(voucher.amount)}`],
    ['操作前余额', `¥${money(voucher.beforeBalance)}`],
    ['操作后余额', `¥${money(voucher.afterBalance)}`],
    ['操作员', voucher.opUser || '-'],
    ['时间', voucher.opTime ? formatDateTime(voucher.opTime) : '-'],
    ...(voucher.extra ?? []),
  ];
  const win = window.open('', '_blank', 'width=420,height=620');
  if (!win) return false;
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><th align="left">${label}</th><td align="left">${String(value).replace(/</g, '&lt;')}</td></tr>`,
    )
    .join('');
  win.document.write(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${voucher.title}</title>` +
      '<style>body{font-family:"Microsoft YaHei",sans-serif;padding:16px;font-size:13px}' +
      'h1{font-size:16px;text-align:center;margin:0 0 12px}table{width:100%;border-collapse:collapse}' +
      'th,td{border-bottom:1px dashed #bbb;padding:6px 4px}th{width:38%;font-weight:400;color:#555}' +
      '.foot{margin-top:16px;color:#888;font-size:11px;text-align:center}</style></head><body>' +
      `<h1>${voucher.title}</h1><table>${body}</table>` +
      '<div class="foot">人脸通 BS 卡务中心 · 资金业务凭证</div></body></html>',
  );
  win.document.close();
  win.focus();
  win.print();
  return true;
}

/** 成功后展示的凭证区：操作类型、卡号、金额、操作后余额四要素 + 打印 */
export function FundVoucherPanel({ voucher, onClose }: { voucher: VoucherData; onClose?: () => void }) {
  const rows: Array<[string, ReactNode]> = [
    ['凭证号', voucher.voucherNo || '-'],
    ['卡号', voucher.cardNo || '-'],
    ['金额', `¥${money(voucher.amount)}`],
    ['操作前余额', `¥${money(voucher.beforeBalance)}`],
    ['操作后余额', `¥${money(voucher.afterBalance)}`],
    ['操作员', voucher.opUser || '-'],
    ['时间', voucher.opTime ? formatDateTime(voucher.opTime) : formatDateTime(new Date().toISOString())],
    ...(voucher.extra ?? []).map(([label, value]) => [label, value] as [string, ReactNode]),
  ];
  return (
    <Card
      size="small"
      className="fund-voucher"
      title={voucher.title}
      extra={
        <Space>
          <Button size="small" onClick={() => printVoucher(voucher)}>
            打印凭证
          </Button>
          {onClose ? (
            <Button size="small" type="text" onClick={onClose}>
              关闭
            </Button>
          ) : null}
        </Space>
      }
    >
      <Descriptions size="small" bordered column={4}>
        {rows.map(([label, value]) => (
          <Descriptions.Item key={label} label={label}>
            {value}
          </Descriptions.Item>
        ))}
      </Descriptions>
    </Card>
  );
}

/* ---------------- 记录查询区 ---------------- */

interface FundRecordSectionProps {
  /** 区块标题，例如「充值记录」 */
  title: string;
  /** 金额列标题，三类流水口径不同 */
  amountLabel: string;
  personId?: number;
  query: (params: CardFundRecordQuery) => Promise<PagedResult<CardFundRecordRow>>;
  detail: (id: number) => Promise<CardFundRecordDetail>;
  /** 当前操作的刷新令牌，成功后自增触发列表重载 */
  refreshToken?: number;
}

/**
 * 资金业务记录区：充值、取款、转账三页结构一致，只按人员查，不提供全量流水。
 * 查询区间默认近 30 天，截止日当天包含全天记录。
 */
export function FundRecordSection({ title, amountLabel, personId, query, detail, refreshToken }: FundRecordSectionProps) {
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(30, 'day'), dayjs()]);
  const [rows, setRows] = useState<CardFundRecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  /** 查询失败原因：以前这里静默吞掉异常，接口 403/500 时表格只会是空的，现场无法判断是没数据还是没权限 */
  const [error, setError] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [current, setCurrent] = useState<CardFundRecordDetail | null>(null);

  const load = useCallback(() => {
    // 没读卡时也查：后端在 personId 为空时按时间段返回全部人员的记录，
    // 以前这里直接 return，导致页面一打开明细就是空的，现场以为表格坏了。
    // 读了卡再自动收窄到当前人员，两种状态都能看到东西。
    setLoading(true);
    query({
      personId,
      dateFrom: range[0].format('YYYY-MM-DD'),
      dateTo: range[1].format('YYYY-MM-DD'),
      page,
      pageSize,
    })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
        setError(null);
      })
      .catch((e) => {
        setRows([]);
        setTotal(0);
        setError(e instanceof Error ? e.message : '记录查询失败');
      })
      .finally(() => setLoading(false));
  }, [personId, query, range, page, pageSize]);

  useEffect(() => {
    load();
  }, [load, refreshToken]);

  const openDetail = async (record: CardFundRecordRow) => {
    setDetailOpen(true);
    setCurrent(null);
    setDetailLoading(true);
    try {
      setCurrent(await detail(record.idKey));
    } catch {
      setCurrent(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const columns: ColumnsType<CardFundRecordRow> = [
    { title: '时间', dataIndex: 'opTime', key: 'opTime', width: 150, render: (value: string | null) => formatDateTime(value) },
    {
      title: '人员',
      dataIndex: 'personName',
      key: 'personName',
      width: 140,
      render: (value: string | null, record) => (
        <div className="fund-record-person">
          <strong>{value || '-'}</strong>
          <span>{record.personNo || '-'}</span>
        </div>
      ),
    },
    {
      title: amountLabel,
      dataIndex: 'amount',
      key: 'amount',
      width: 110,
      align: 'right',
      render: (value: number | null) => <strong>¥{money(value)}</strong>,
    },
    {
      title: '操作前余额',
      dataIndex: 'beforeBalance',
      key: 'beforeBalance',
      width: 120,
      align: 'right',
      render: (value: number | null) => `¥${money(value)}`,
    },
    { title: '凭证号', dataIndex: 'voucherNo', key: 'voucherNo', width: 150, render: (value: string | null) => value || '-' },
    {
      title: '操作',
      key: 'actions',
      width: 70,
      render: (_, record) => (
        <Button type="link" size="small" onClick={() => openDetail(record)}>
          详情
        </Button>
      ),
    },
  ];

  return (
    <div style={{ marginTop: 16 }}>
      <div className="system-toolbar">
        <span className="card-toolbar-label">{title}</span>
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          onChange={(values) => {
            if (values && values[0] && values[1]) {
              setPage(1);
              setRange([values[0], values[1]]);
            }
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={load} disabled={loading}>
          刷新
        </Button>
        <span className="card-muted">
          {personId
            ? '仅显示当前人员的记录，默认查询近 30 天，截止日当天包含全天记录'
            : '未读取账户时显示全部人员的记录；读取账户后自动只看该人员'}
        </span>
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 8 }}
          message={`${title}查询失败`}
          description={error}
        />
      ) : null}

      <Table
        rowKey="idKey"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={rows}
        scroll={{ x: 760 }}
        locale={{
          emptyText: error
            ? '查询失败，原因见上方提示'
            : `${range[0].format('YYYY-MM-DD')} 至 ${range[1].format('YYYY-MM-DD')} 没有${title}`,
        }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          showTotal: (count) => `共 ${count} 条记录`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
      />

      <Modal
        title="记录详情"
        open={detailOpen}
        footer={null}
        width={720}
        onCancel={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailLoading || !current ? (
          <Card loading bordered={false} />
        ) : (
          <>
            <Descriptions size="small" bordered column={2} title="流水">
              <Descriptions.Item label="时间">{formatDateTime(current.record.opTime)}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {current.record.personName || '-'}（{current.record.personNo || '-'}）
              </Descriptions.Item>
              <Descriptions.Item label="卡号">{current.record.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label={amountLabel}>¥{money(current.record.amount)}</Descriptions.Item>
              <Descriptions.Item label="操作前余额">¥{money(current.record.beforeBalance)}</Descriptions.Item>
              <Descriptions.Item label="操作员">{current.record.userNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="凭证号">{current.record.voucherNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="备注">{current.record.remark || '-'}</Descriptions.Item>
            </Descriptions>
            <Descriptions size="small" bordered column={2} title="资金动作审计" style={{ marginTop: 12 }}>
              <Descriptions.Item label="审计主键">{current.fundLog?.idKey ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="请求号">{current.fundLog?.requestNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="来源">{current.fundLog?.source || '-'}</Descriptions.Item>
              <Descriptions.Item label="操作员">{current.fundLog?.opUser || '-'}</Descriptions.Item>
              <Descriptions.Item label="操作时间">{formatDateTime(current.fundLog?.opTime)}</Descriptions.Item>
              <Descriptions.Item label="客户端 IP">{current.fundLog?.clientIp || '-'}</Descriptions.Item>
              <Descriptions.Item label="扩展" span={2}>
                {current.fundLog?.ext2 || '-'}
              </Descriptions.Item>
            </Descriptions>
          </>
        )}
      </Modal>
    </div>
  );
}

/* ---------------- 占位与拦截 ---------------- */

/** 未读取账户时的受理工作台：说明当前业务、办理步骤和注意事项 */
export function FundEmptyWorkspace({
  title,
  description,
  steps,
  tips,
}: {
  title: string;
  description: string;
  steps: string[];
  tips: string[];
}) {
  return (
    <div className="fund-empty-workspace">
      <div className="fund-empty-hero">
        <div className="fund-empty-icon">
          <CreditCardOutlined />
        </div>
        <div>
          <span className="fund-empty-eyebrow">账户资金办理</span>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>

      <div className="fund-empty-content">
        <section>
          <h3>办理流程</h3>
          <div className="fund-step-list">
            {steps.map((step, index) => (
              <div key={step}>
                <span>{index + 1}</span>
                <p>{step}</p>
              </div>
            ))}
          </div>
        </section>
        <section className="fund-rule-card">
          <h3>办理前请确认</h3>
          <ul>
            {tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </section>
      </div>

      <div className="fund-empty-footer">
        <SearchOutlined />
        从左侧输入完整卡号直接读取，或按人员编号、姓名、卡号检索
      </div>
    </div>
  );
}

/** 已注销 / 已销户 / 卡状态异常的通用拦截提示 */
export function FundBlockedAlert({ message, description }: { message: string; description?: string }) {
  return <Alert type="error" showIcon message={message} description={description} style={{ marginBottom: 12 }} />;
}

