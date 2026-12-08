import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, DatePicker, Input, Radio, Space, Switch, Tooltip } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { exportBalanceReport, fetchBalanceDetail, fetchBalanceSummary } from '@/services/cardReport';
import type { BalanceDetailResult, BalanceSummaryResult, ReportRow } from '@/types/cardReport';
import { ColumnSettingButton, useColumnSetting } from '@/components/ColumnSetting';
import {
  DeptScopeSelect,
  ExportButton,
  QueryButton,
  ReportLoading,
  ReportMetaBar,
  ReportNotes,
  ReportStat,
  ReportTable,
  cardStateTag,
  money,
  useReportExport,
} from './reportShared';

/** 明细附加列白名单：服务端只认识这四个键，非白名单值直接忽略 */
const OPTIONAL_COLUMNS = [
  { key: 'small', title: '小账户余额' },
  { key: 'subsidy', title: '补贴余额' },
  { key: 'state', title: '卡状态' },
  { key: 'endFund', title: '期末余额' },
];

/**
 * 账户余额表（/card/report/balance，菜单 910402）。
 * 汇总与明细不同源：汇总走 st_fn_PersonTransStat 的期末推算（截止日为今天时改用当前余额），
 * 明细取 ST_Card.Card_Balance 当前值。两者数字可能不等，页面以角标区分，绝不混排在同一合计里。
 */
export default function BalanceReportPage() {
  const { message } = App.useApp();
  const { has } = usePermission();

  const [asOf, setAsOf] = useState<Dayjs>(dayjs());
  const [view, setView] = useState<'summary' | 'detail'>('summary');
  const [deptNos, setDeptNos] = useState<string | undefined>();
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [summary, setSummary] = useState<BalanceSummaryResult | null>(null);
  const [detail, setDetail] = useState<BalanceDetailResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

  // 列偏好在明细视图下生效，存本地，不落服务端（文档 5.4）
  const optional = useColumnSetting('card.report.balance.columns', ['small', 'subsidy', 'state']);
  const exportAction = useReportExport();

  const visibleExtras = useMemo(
    () => OPTIONAL_COLUMNS.filter((item) => !optional.hiddenKeys.includes(item.key)).map((item) => item.key),
    [optional.hiddenKeys],
  );

  const query = useMemo(
    () => ({
      asOf: asOf.format('YYYY-MM-DD'),
      deptNos,
      includeDeleted,
      viewColumns: visibleExtras.join(','),
      keyword: keyword.trim() || undefined,
    }),
    [asOf, deptNos, includeDeleted, visibleExtras, keyword],
  );

  const loadSummary = useCallback(() => {
    setLoading(true);
    setBlocked(null);
    fetchBalanceSummary(query)
      .then(setSummary)
      .catch((error: Error & { code?: string | number }) => {
        setSummary(null);
        if (String(error.code) === '40904') {
          setBlocked('未配置部门权限，请联系管理员');
          return;
        }
        if (String(error.code) === '40902') {
          setBlocked('缺少报表函数 st_fn_PersonTransStat，请执行 CS 升级脚本后再查询');
          return;
        }
        message.error(error.message || '读取余额汇总失败');
      })
      .finally(() => setLoading(false));
  }, [query, message]);

  const loadDetail = useCallback(() => {
    setLoading(true);
    setBlocked(null);
    fetchBalanceDetail({ ...query, page, pageSize })
      .then(setDetail)
      .catch((error: Error & { code?: string | number }) => {
        setDetail(null);
        if (String(error.code) === '40904') {
          setBlocked('未配置部门权限，请联系管理员');
          return;
        }
        message.error(error.message || '读取余额明细失败');
      })
      .finally(() => setLoading(false));
  }, [query, page, pageSize, message]);

  useEffect(() => {
    if (view === 'summary') loadSummary();
    else loadDetail();
  }, [view, loadSummary, loadDetail]);

  const reload = () => {
    if (view === 'summary') loadSummary();
    else loadDetail();
  };

  const isToday = asOf.isSame(dayjs(), 'day');

  /** 明细行：注销人员以灰行呈现并标注（文档 5.4） */
  const detailRenderers = useMemo(
    () => ({
      cardState: (_row: ReportRow, value: string | number | null | undefined) => cardStateTag(value),
      isDel: (_row: ReportRow, value: string | number | null | undefined) =>
        Number(value ?? 0) === 1 ? <span className="report-del-tag">已注销</span> : '',
    }),
    [],
  );

  const summaryResult = summary;

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar report-toolbar">
          <span className="card-toolbar-label">账户余额表</span>
          <DatePicker
            allowClear={false}
            value={asOf}
            onChange={(value) => {
              if (!value) return;
              setPage(1);
              setAsOf(value);
            }}
          />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} />
          <Radio.Group
            value={view}
            optionType="button"
            buttonStyle="solid"
            onChange={(event) => {
              setPage(1);
              setView(event.target.value as 'summary' | 'detail');
            }}
            options={[
              { value: 'summary', label: '部门汇总' },
              { value: 'detail', label: '人员明细' },
            ]}
          />
          <Tooltip title="默认排除 ST_Person.Is_Del = 1 的注销人员">
            <span className="report-switch">
              <Switch size="small" checked={includeDeleted} onChange={setIncludeDeleted} />
              含注销
            </span>
          </Tooltip>
          {view === 'detail' ? (
            <>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                style={{ width: 200 }}
                placeholder="人员编号 / 姓名 / 卡号"
                value={keyword}
                onChange={(event) => {
                  setPage(1);
                  setKeyword(event.target.value);
                }}
              />
              <ColumnSettingButton
                options={OPTIONAL_COLUMNS}
                hiddenKeys={optional.hiddenKeys}
                onChange={optional.setHiddenKeys}
                onShowAll={optional.showAll}
                onReset={optional.reset}
              />
            </>
          ) : null}
          <QueryButton loading={loading} disabled={Boolean(blocked)} onClick={reload} />
          <Button icon={<ReloadOutlined />} onClick={reload} disabled={Boolean(blocked)}>
            刷新
          </Button>
          <ExportButton
            allowed={has('card:report:balance:export')}
            exporting={exportAction.state.exporting}
            progress={exportAction.state.progress}
            onClick={() =>
              exportAction.run(
                () =>
                  exportBalanceReport({
                    ...query,
                    viewColumns: view === 'detail' ? visibleExtras.join(',') + ',view:detail' : '',
                  }),
                view === 'summary' ? '账户余额表（部门汇总）' : '账户余额表（人员明细）',
              )
            }
          />
          <span className="report-sensitive">含敏感信息，请勿外传</span>
        </div>

        {blocked ? <Alert type="warning" showIcon message={blocked} style={{ marginBottom: 12 }} /> : null}

        {view === 'summary' ? (
          loading && !summaryResult ? (
            <ReportLoading tip={isToday ? '统计中…' : '按流水推算，耗时较长，请稍候…'} />
          ) : summaryResult ? (
            <>
              <ReportNotes notes={summaryResult.notes} />
              <ReportMetaBar
                generatedAt={summaryResult.generatedAt}
                asOf={summaryResult.asOf ?? query.asOf}
                basis={summaryResult.basis}
              />
              <div className="report-stat-row">
                <ReportStat
                  label="部门数"
                  value={summaryResult.rows.length}
                  hint="受部门数据权限限制"
                />
                <ReportStat
                  label="在册人数"
                  value={summaryResult.totalPersons}
                  hint="排除注销人员，按部门去重"
                />
                <ReportStat
                  label="账户余额合计"
                  value={`¥${money(summaryResult.totalBalance)}`}
                  hint={summaryResult.basis === '实时' ? '当前余额同源合计' : '期末推算合计'}
                />
                <ReportStat
                  label="查询口径"
                  value={summaryResult.basis ?? '-'}
                  tone={summaryResult.basis === '推算' ? 'warn' : 'default'}
                  hint={
                    summaryResult.basis === '实时'
                      ? '截止日为今天，直接聚合 ST_Card.Card_Balance'
                      : summaryResult.basis === '快照'
                        ? '读取月结快照 BS_ReportSnapshot'
                        : 'st_fn_PersonTransStat 按流水累计到截止时点'
                  }
                />
              </div>
              <ReportTable
                columns={summaryResult.columns}
                rows={summaryResult.rows}
                summary={summaryResult.summary}
                loading={loading}
                renderers={{
                  ratio: (_row, value) => {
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
                }}
                rowKey={(row) => String(row.deptNo ?? '')}
              />
            </>
          ) : (
            <Alert type="info" showIcon message="暂无数据，请调整条件后查询" />
          )
        ) : loading && !detail ? (
          <ReportLoading tip="读取明细…" />
        ) : detail ? (
          <>
            <ReportNotes notes={detail.notes} />
            <ReportMetaBar
              generatedAt={detail.generatedAt}
              asOf={detail.asOf ?? query.asOf}
              basis={detail.basis}
              extra={
                <Space size={12}>
                  <span className="card-muted">
                    本页合计 ¥{money(detail.summary?.cardBalance)} · 全部合计 ¥
                    {money(detail.totals?.cardBalance ?? detail.summary?.cardBalance)}
                  </span>
                </Space>
              }
            />
            <ReportTable
              columns={detail.columns}
              rows={detail.rows}
              summary={detail.summary}
              loading={loading}
              renderers={detailRenderers}
              rowKey={(row, index) => `${row.personId ?? row.personNo ?? index}`}
              rowClassName={(row) => (Number(row.isDel ?? 0) === 1 ? 'report-row-deleted' : '')}
              footer={
                (detail.paging?.total ?? 0) > pageSize ? (
                  <div className="report-pager">
                    <span className="card-muted">
                      每页 {pageSize} 行，共 {detail.paging?.total ?? 0} 行
                    </span>
                    <Space size={4}>
                      <a
                        className={page <= 1 ? 'is-disabled' : ''}
                        onClick={() => page > 1 && setPage(page - 1)}
                      >
                        上一页
                      </a>
                      <span>
                        {page} / {Math.max(1, Math.ceil((detail.paging?.total ?? 0) / pageSize))}
                      </span>
                      <a
                        className={
                          page >= Math.ceil((detail.paging?.total ?? 0) / pageSize) ? 'is-disabled' : ''
                        }
                        onClick={() => {
                          const max = Math.ceil((detail.paging?.total ?? 0) / pageSize);
                          if (page < max) setPage(page + 1);
                        }}
                      >
                        下一页
                      </a>
                      <select
                        className="report-page-size"
                        value={pageSize}
                        onChange={(event) => {
                          setPage(1);
                          setPageSize(Number(event.target.value));
                        }}
                      >
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                        <option value={200}>200</option>
                      </select>
                    </Space>
                  </div>
                ) : null
              }
            />
          </>
        ) : (
          <Alert type="info" showIcon message="暂无数据，请调整条件后查询" />
        )}
      </section>
    </div>
  );
}
