import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, DatePicker, Input, Radio, Select, Space, Tag, Tooltip } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useSearchParams } from 'react-router-dom';
import { usePermission } from '@/hooks/usePermission';
import { exportFundDetail, fetchFundDetail, fetchFundDetailSummary } from '@/services/cardReport';
import type { FundDetailSummary, ReportResult, ReportRow } from '@/types/cardReport';
import {
  DeptScopeSelect,
  ExportButton,
  QueryButton,
  ReportMetaBar,
  ReportNotes,
  ReportStat,
  ReportTable,
  directionTag,
  money,
  useReportExport,
} from './reportShared';

/** 七类流水，与后端投影的 Op_Type 一一对应 */
const TYPE_OPTIONS = [
  { value: 'RECHARGE', label: '充值' },
  { value: 'TAKE', label: '取款' },
  { value: 'TRANSFER', label: '转账' },
  { value: 'SUBSIDY', label: '补贴' },
  { value: 'CONSUME', label: '消费' },
  { value: 'REFUND', label: '销户退款' },
  { value: 'ALTER', label: '换卡工费' },
];

const DIRECTION_OPTIONS = [
  { value: 'IN', label: '入' },
  { value: 'OUT', label: '出' },
  { value: 'INNER', label: '内部划转' },
  { value: 'CONSUME', label: '消费' },
];

const MAX_SPAN_DAYS = 366;
const MAX_PAGE_SIZE = 200;

/**
 * 资金明细报表（/card/report/fund-detail，菜单 910404）。
 * 七类流水结构不同，不能直接 UNION：各表按固定形态投影后在服务端归并，按时间 + 主键稳定排序分页。
 * 「操作后余额」为推算值（各表记的是操作前余额），页脚统一注明。
 */
export default function FundDetailReportPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [searchParams] = useSearchParams();

  const initialTypes = useMemo(() => {
    const raw = searchParams.get('types');
    if (!raw) return [] as string[];
    return raw
      .split(',')
      .map((item) => item.trim().toUpperCase())
      .filter((item) => TYPE_OPTIONS.some((option) => option.value === item));
  }, [searchParams]);

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [types, setTypes] = useState<string[]>(initialTypes);
  const [direction, setDirection] = useState<string | undefined>();
  const [deptNos, setDeptNos] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [detail, setDetail] = useState<ReportResult | null>(null);
  const [summary, setSummary] = useState<FundDetailSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

  const exportAction = useReportExport();

  const query = useMemo(
    () => ({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      types: types.join(',') || undefined,
      direction,
      deptNos,
      keyword: keyword.trim() || undefined,
    }),
    [range, types, direction, deptNos, keyword],
  );

  const load = useCallback(() => {
    setLoading(true);
    setBlocked(null);
    fetchFundDetail({ ...query, page, pageSize })
      .then(setDetail)
      .catch((error: Error & { code?: string | number }) => {
        setDetail(null);
        const code = String(error.code);
        if (code === '40905') {
          setBlocked('查询时间跨度超过 366 天，请缩小范围或分段查询');
          return;
        }
        if (code === '40908') {
          setBlocked('单次扫描行数超过上限，请增加筛选条件（人员、类型或缩短区间）');
          return;
        }
        message.error(error.message || '读取资金明细失败');
      })
      .finally(() => setLoading(false));
  }, [query, page, pageSize, message]);

  const loadSummary = useCallback(() => {
    fetchFundDetailSummary(query)
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleRangeChange = (values: [Dayjs | null, Dayjs | null] | null) => {
    if (!values?.[0] || !values[1]) return;
    const span = values[1].startOf('day').diff(values[0].startOf('day'), 'day') + 1;
    if (span > MAX_SPAN_DAYS) {
      message.warning(`查询时间跨度不能超过 ${MAX_SPAN_DAYS} 天，请分段查询`);
      return;
    }
    setPage(1);
    setRange([values[0], values[1]]);
  };

  const total = detail?.paging?.total ?? 0;
  const maxPage = Math.max(1, Math.ceil(total / pageSize));

  /** 类型列用颜色标签，金额列带正负号（文档 7.4） */
  const renderers = useMemo(
    () => ({
      opType: (row: ReportRow) => {
        const code = String(row.opTypeCode ?? '');
        const label = String(row.opType ?? code);
        const color =
          code === 'RECHARGE' || code === 'SUBSIDY'
            ? 'green'
            : code === 'TAKE' || code === 'REFUND' || code === 'ALTER'
              ? 'red'
              : code === 'CONSUME'
                ? 'blue'
                : 'default';
        return <Tag color={color}>{label}</Tag>;
      },
      direction: (_row: ReportRow, value: string | number | null | undefined) => directionTag(String(value ?? '')),
      amount: (_row: ReportRow, value: string | number | null | undefined) => {
        const amount = Number(value ?? 0);
        const className = amount < 0 ? 'report-money is-negative' : 'report-money is-positive';
        return <span className={className}>{`${amount < 0 ? '' : '+'}${money(amount)}`}</span>;
      },
    }),
    [],
  );

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar report-toolbar">
          <span className="card-toolbar-label">资金明细报表</span>
          <DatePicker.RangePicker value={range} allowClear={false} onChange={handleRangeChange} />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            style={{ width: 260 }}
            placeholder="全部类型"
            value={types}
            options={TYPE_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setTypes(value);
            }}
          />
          <Radio.Group
            value={direction}
            onChange={(event) => {
              setPage(1);
              setDirection(event.target.value);
            }}
            options={[{ value: '', label: '全部方向' }, ...DIRECTION_OPTIONS]}
          />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} width={200} />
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
          <QueryButton loading={loading} disabled={Boolean(blocked)} onClick={load} />
          <Button icon={<ReloadOutlined />} onClick={load} disabled={Boolean(blocked)}>
            刷新
          </Button>
          <ExportButton
            allowed={has('card:report:fundDetail:export')}
            exporting={exportAction.state.exporting}
            progress={exportAction.state.progress}
            onClick={() => exportAction.run(() => exportFundDetail(query), '资金明细报表')}
          />
          <span className="report-sensitive">含敏感信息，请勿外传</span>
        </div>

        {blocked ? <Alert type="warning" showIcon message={blocked} style={{ marginBottom: 12 }} /> : null}

        <div className="report-stat-row is-compact">
          <ReportStat label="入合计" value={`¥${money(summary?.income)}`} tone="income" hint="充值 + 补贴" />
          <ReportStat label="出合计" value={`¥${money(summary?.expense)}`} tone="expense" hint="取款 + 销户退款 + 换卡工费" />
          <ReportStat label="净额" value={`¥${money(summary?.net)}`} hint="入 - 出，不含内部划转与消费" />
          <ReportStat label="笔数" value={summary?.count ?? 0} hint="当前筛选条件的全部记录数" />
          <ReportStat label="消费合计" value={`¥${money(summary?.consume)}`} hint="消费侧单独统计，不与现金侧混算" />
        </div>

        <ReportNotes
          notes={[
            '余额为推算值，仅供比对：各流水表记录的是操作前余额，报表按方向加减本次金额得到操作后余额。',
            ...(detail?.notes ?? []),
          ]}
        />

        {detail ? (
          <ReportMetaBar
            generatedAt={detail.generatedAt}
            asOf={`${query.from} ~ ${query.to}`}
            extra={<span className="card-muted">共 {total} 条，按时间升序、主键次序稳定排序</span>}
          />
        ) : null}

        <ReportTable
          columns={detail?.columns ?? []}
          rows={detail?.rows ?? []}
          loading={loading}
          renderers={renderers}
          rowKey={(row, index) => `${row.srcTable ?? ''}-${row.idKey ?? index}`}
          expandable={{
            expandedRowRender: (row) => (
              <div className="report-expand">
                <div>
                  <span className="card-muted">来源表：</span>
                  {String(row.srcTable ?? '-')}
                </div>
                <div>
                  <span className="card-muted">主键：</span>
                  {String(row.idKey ?? '-')}
                </div>
                <div>
                  <span className="card-muted">人员：</span>
                  {String(row.personName ?? '-')}（{String(row.personNo ?? '-')}）
                </div>
                <div>
                  <span className="card-muted">备注：</span>
                  {String(row.remark ?? '-')}
                </div>
                <div>
                  <span className="card-muted">操作员：</span>
                  {String(row.opUser ?? '-')}
                </div>
              </div>
            ),
          }}
          footer={
            total > pageSize ? (
              <div className="report-pager">
                <span className="card-muted">
                  每页 {pageSize} 行，共 {total} 行
                </span>
                <Space size={4}>
                  <Button size="small" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    上一页
                  </Button>
                  <span>
                    {page} / {maxPage}
                  </span>
                  <Button size="small" disabled={page >= maxPage} onClick={() => setPage(page + 1)}>
                    下一页
                  </Button>
                  <Tooltip title="页码超过 200 页时请缩小时间范围或增加筛选条件">
                    <Select
                      size="small"
                      style={{ width: 90 }}
                      value={pageSize}
                      options={[50, 100, MAX_PAGE_SIZE].map((size) => ({ value: size, label: `${size} 行/页` }))}
                      onChange={(value) => {
                        setPage(1);
                        setPageSize(value);
                      }}
                    />
                  </Tooltip>
                </Space>
              </div>
            ) : null
          }
        />
      </section>
    </div>
  );
}
