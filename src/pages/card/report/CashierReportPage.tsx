import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, DatePicker, Input, Modal, Select, Space, Switch, Tabs, Tooltip } from 'antd';
import { FileTextOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/store/auth';
import {
  exportCashierReport,
  fetchCashierReport,
  fetchCashierVoucherText,
} from '@/services/cardReport';
import type { CashierReportResult, ReportRow } from '@/types/cardReport';
import {
  DeptScopeSelect,
  ExportButton,
  QueryButton,
  ReportLoading,
  ReportMetaBar,
  ReportNotes,
  ReportStat,
  ReportTable,
  directionTag,
  money,
  useReportExport,
} from './reportShared';

/** 单次查询跨度上限（文档 3.2 原则六：跨度上限 366 天，超出返回 40905） */
const MAX_SPAN_DAYS = 366;

/** 与后端保持一致：本月 1 日至昨天 */
function monthRange(): [Dayjs, Dayjs] {
  const today = dayjs();
  const first = today.startOf('month');
  const yesterday = today.subtract(1, 'day');
  return [first, yesterday.isBefore(first) ? today : yesterday];
}

/**
 * 会计出纳报表（/card/report/cashier，菜单 910401）。
 * 数据来自 CS 存储过程 st_pd_AccountRep 与 st_pd_CardForegiftCharge，BS 只调用不重写；
 * 期初/期末、现金方向、占比、差异均为结果派生，不改变过程输出。
 */
export default function CashierReportPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();
  const navigate = useNavigate();

  const isAdmin = useMemo(() => {
    const role = (user?.roleNo ?? '').toLowerCase();
    const no = (user?.userId ?? '').toLowerCase();
    return role === 'administrators' || no === 'admin';
  }, [user]);

  const [range, setRange] = useState<[Dayjs, Dayjs]>(monthRange);
  const [cashierNo, setCashierNo] = useState<string>(user?.userId ?? '');
  const [deptNos, setDeptNos] = useState<string | undefined>();
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [subsidyAsCash, setSubsidyAsCash] = useState(false);

  const [report, setReport] = useState<CashierReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherText, setVoucherText] = useState('');
  const [voucherLoading, setVoucherLoading] = useState(false);

  const exportAction = useReportExport();

  const buildQuery = useCallback(
    () => ({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      cashierNo: cashierNo.trim() || undefined,
      deptNos,
      includeDeleted,
      subsidyAsCash,
    }),
    [range, cashierNo, deptNos, includeDeleted, subsidyAsCash],
  );

  const load = useCallback(() => {
    setLoading(true);
    setBlocked(null);
    fetchCashierReport(buildQuery())
      .then(setReport)
      .catch((error: Error & { code?: string | number }) => {
        setReport(null);
        if (String(error.code) === '40902') {
          setBlocked('缺少报表存储过程，请执行 CS 升级脚本（ST_CreateObject.SQL）后再查询');
          return;
        }
        message.error(error.message || '读取会计出纳报表失败');
      })
      .finally(() => setLoading(false));
  }, [buildQuery, message]);

  useEffect(() => {
    load();
    // 首次进入按默认条件出数；条件变化后由「查询」按钮触发，避免频繁请求
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRangeChange = (values: [Dayjs | null, Dayjs | null] | null) => {
    if (!values?.[0] || !values[1]) return;
    const span = values[1].startOf('day').diff(values[0].startOf('day'), 'day') + 1;
    if (span > MAX_SPAN_DAYS) {
      message.warning(`查询时间跨度不能超过 ${MAX_SPAN_DAYS} 天，请分段查询`);
      return;
    }
    setRange([values[0], values[1]]);
  };

  /** 下钻到资金明细：按业务类型预置类型筛选 */
  const drillDown = (row: ReportRow) => {
    const fundType = String(row.fundType ?? '');
    if (!fundType) {
      message.info('该行没有对应的流水类型，无法下钻');
      return;
    }
    navigate(`/card/report/fund-detail?types=${encodeURIComponent(fundType)}`);
  };

  const openVoucher = async () => {
    setVoucherOpen(true);
    setVoucherLoading(true);
    try {
      const result = await fetchCashierVoucherText(buildQuery());
      setVoucherText(result.text);
    } catch (error) {
      setVoucherText('');
      message.error(error instanceof Error ? error.message : '生成凭证摘要失败');
    } finally {
      setVoucherLoading(false);
    }
  };

  const copyVoucher = async () => {
    try {
      await navigator.clipboard.writeText(voucherText);
      message.success('凭证摘要已复制');
    } catch {
      message.warning('当前浏览器不允许访问剪贴板，请手动选择复制');
    }
  };

  const cards = report?.cards;
  const incomeRows = report?.rows ?? [];

  /** 占比列以进度条呈现（文档 4.3） */
  const incomeRenderers = useMemo(
    () => ({
      direction: (_row: ReportRow, value: string | number | null | undefined) => directionTag(String(value ?? '')),
      ratio: (_row: ReportRow, value: string | number | null | undefined) => {
        const ratio = Number(value ?? 0);
        return (
          <div className="report-ratio">
            <span className="report-ratio-bar">
              <i style={{ width: `${Math.min(100, Math.max(0, ratio))}%` }} />
            </span>
            <span className="report-ratio-text">{ratio.toFixed(2)}%</span>
          </div>
        );
      },
    }),
    [],
  );

  /** 押金卡费：差异不为 0 的行标黄并悬浮说明（文档 4.3） */
  const foregiftRenderers = useMemo(
    () => ({
      foregiftDiff: (_row: ReportRow, value: string | number | null | undefined) => {
        const diff = Number(value ?? 0);
        if (Math.abs(diff) < 0.005) return <span className="report-money">0.00</span>;
        return (
          <Tooltip title="应收与实收不一致，通常是开户时覆盖了账户信息里的默认值">
            <span className="report-money is-diff">{money(diff)}</span>
          </Tooltip>
        );
      },
      chargeDiff: (_row: ReportRow, value: string | number | null | undefined) => {
        const diff = Number(value ?? 0);
        if (Math.abs(diff) < 0.005) return <span className="report-money">0.00</span>;
        return (
          <Tooltip title="卡费应收与实收不一致，请核对该卡类账户信息配置">
            <span className="report-money is-diff">{money(diff)}</span>
          </Tooltip>
        );
      },
    }),
    [],
  );

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar report-toolbar">
          <span className="card-toolbar-label">会计出纳报表</span>
          <DatePicker.RangePicker value={range} allowClear={false} onChange={handleRangeChange} />
          <Input
            allowClear
            style={{ width: 150 }}
            placeholder="出纳员编号"
            disabled={!isAdmin && Boolean(cashierNo)}
            value={cashierNo}
            onChange={(event) => setCashierNo(event.target.value)}
          />
          {isAdmin ? (
            <Select
              style={{ width: 130 }}
              value={cashierNo ? 'self' : 'all'}
              options={[
                { value: 'self', label: '当前出纳员' },
                { value: 'all', label: '全部出纳员' },
              ]}
              onChange={(value) => setCashierNo(value === 'all' ? '' : (user?.userId ?? ''))}
            />
          ) : null}
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} />
          <Tooltip title="默认排除 ST_Person.Is_Del = 1 的人员，开启后与财务口径不同，请谨慎核对">
            <span className="report-switch">
              <Switch size="small" checked={includeDeleted} onChange={setIncludeDeleted} />
              含注销
            </span>
          </Tooltip>
          <Tooltip title="补贴多为直接入账、不形成现金收付，默认不计入现金净额">
            <span className="report-switch">
              <Switch size="small" checked={subsidyAsCash} onChange={setSubsidyAsCash} />
              补贴计入现金
            </span>
          </Tooltip>
          <QueryButton loading={loading} disabled={Boolean(blocked)} onClick={load} />
          <Button icon={<ReloadOutlined />} onClick={load} disabled={Boolean(blocked)}>
            刷新
          </Button>
          <ExportButton
            allowed={has('card:report:cashier:export')}
            exporting={exportAction.state.exporting}
            progress={exportAction.state.progress}
            onClick={() =>
              exportAction.run(() => exportCashierReport(buildQuery()), '会计出纳报表')
            }
          />
          <Button icon={<FileTextOutlined />} disabled={!report} onClick={openVoucher}>
            凭证摘要
          </Button>
        </div>

        {blocked ? <Alert type="warning" showIcon message={blocked} style={{ marginBottom: 12 }} /> : null}
        {subsidyAsCash && report ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="口径已调整：补贴已计入现金净额，导出文件的条件行会记录该开关状态"
          />
        ) : null}

        <ReportNotes notes={report?.notes} />

        {loading && !report ? (
          <ReportLoading tip="统计中，请稍候…" />
        ) : report ? (
          <>
            <ReportMetaBar
              generatedAt={report.generatedAt}
              asOf={report.to}
              extra={
                <span className="card-muted">
                  区间 {report.from} ~ {report.to} · 出纳员 {report.cashierName || '全部'}
                </span>
              }
            />

            <div className="report-stat-row">
              <ReportStat
                label="期初余额"
                value={`¥${money(cards?.beginBalance)}`}
                hint="起始日零点的全部门期末推算合计"
              />
              <ReportStat
                label="本期收入"
                value={`¥${money(cards?.income)}`}
                tone="income"
                hint="充值 + 开户卡费押金（+ 补贴，若勾选计入）"
              />
              <ReportStat
                label="本期支出"
                value={`¥${money(cards?.expense)}`}
                tone="expense"
                hint="取款 + 销户退款 + 换卡工费"
              />
              <ReportStat
                label="期末余额"
                value={`¥${money(cards?.endBalance)}`}
                hint={`现金净额 ¥${money(cards?.netCash)} · 期初加收减付`}
              />
            </div>

            <Tabs
              className="report-tabs"
              items={[
                {
                  key: 'income',
                  label: '收支汇总',
                  children: (
                    <ReportTable
                      columns={report.columns}
                      rows={incomeRows}
                      summary={report.summary}
                      loading={loading}
                      renderers={incomeRenderers}
                      rowKey={(row, index) => `${row.opType ?? index}`}
                      onRowClick={drillDown}
                    />
                  ),
                },
                {
                  key: 'foregift',
                  label: '押金卡费',
                  children: report.foregift ? (
                    <ReportTable
                      columns={report.foregift.columns}
                      rows={report.foregift.rows}
                      summary={report.foregift.summary}
                      loading={loading}
                      renderers={foregiftRenderers}
                      rowKey={(row, index) => `${row.typeNo ?? index}`}
                      rowClassName={(row) =>
                        Number(row.foregiftDiff ?? 0) !== 0 || Number(row.chargeDiff ?? 0) !== 0
                          ? 'report-row-warn'
                          : ''
                      }
                    />
                  ) : (
                    <Alert type="info" showIcon message="当前条件没有押金卡费数据" />
                  ),
                },
              ]}
            />
          </>
        ) : (
          <Alert type="info" showIcon message="暂无数据，请调整条件后查询" />
        )}
      </section>

      <Modal
        open={voucherOpen}
        title="凭证摘要"
        width={620}
        onCancel={() => setVoucherOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setVoucherOpen(false)}>关闭</Button>
            <Button type="primary" onClick={copyVoucher} disabled={!voucherText.trim()}>
              复制
            </Button>
          </Space>
        }
      >
        <p className="card-muted" style={{ marginTop: 0 }}>
          内容由收支汇总自动拼装，可补充文字后复制；不落库、不生成编号，仅记录一次审计。
        </p>
        <Input.TextArea
          value={voucherText}
          onChange={(event) => setVoucherText(event.target.value)}
          autoSize={{ minRows: 8, maxRows: 16 }}
          disabled={voucherLoading}
          placeholder={voucherLoading ? '正在拼装…' : ''}
        />
      </Modal>
    </div>
  );
}
