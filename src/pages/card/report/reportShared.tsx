import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { App, Button, Empty, Spin, Table, Tag, Tooltip, TreeSelect } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { fetchCardDeptTree } from '@/services/card';
import { compactParams, downloadReportJob, waitReportJob } from '@/services/cardReport';
import type { ReportColumn, ReportJob, ReportRow } from '@/types/cardReport';
import type { CardDeptNode } from '@/types/card';

/**
 * 结算与报表公共件。
 * 设计文档 3.3–3.5 要求：查询条吸顶、结果区展示「生成时间 / 数据截止」、
 * 含敏感信息的报表标注提示、列由服务端下发后按类型渲染、导出走同一数据源。
 */

/* ---------------- 数值与标签 ---------------- */

export function money(value?: string | number | null): string {
  const amount = typeof value === 'number' ? value : Number(value ?? 0);
  return (Number.isFinite(amount) ? amount : 0).toFixed(2);
}

export function intText(value?: string | number | null): string {
  const count = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(count) ? String(Math.trunc(count)) : '0';
}

/** 卡状态：0 正常（绿）、1 挂失（橙）、2 注销（灰）—— 与文档 2.2 第三条事实一致 */
export function cardStateTag(state?: string | number | null) {
  const value = Number(state ?? 0);
  if (value === 1) return <Tag color="orange">挂失</Tag>;
  if (value === 2) return <Tag>注销</Tag>;
  return <Tag color="green">正常</Tag>;
}

/** 资金方向标签：入绿、出红、内部灰、消费蓝 */
export function directionTag(direction?: string | null) {
  const value = (direction ?? '').toUpperCase();
  if (value === 'IN') return <Tag color="green">入</Tag>;
  if (value === 'OUT') return <Tag color="red">出</Tag>;
  if (value === 'INNER') return <Tag>内部</Tag>;
  if (value === 'CONSUME') return <Tag color="blue">消费</Tag>;
  return <span className="card-muted">-</span>;
}

/** 口径角标：实时 / 推算 / 快照（文档 3.2 原则二，禁止混排） */
export function BasisTag({ basis }: { basis?: string | null }) {
  if (!basis) return null;
  const color = basis === '实时' ? 'green' : basis === '快照' ? 'blue' : 'gold';
  return (
    <Tooltip
      title={
        basis === '实时'
          ? '直接聚合 ST_Card.Card_Balance，与明细同源'
          : basis === '快照'
            ? '读取月结快照 BS_ReportSnapshot，不与实时值混算'
            : '按流水累计推算（st_fn_PersonTransStat），与当前余额口径不同'
      }
    >
      <Tag color={color}>{basis}</Tag>
    </Tooltip>
  );
}

/* ---------------- 提示与页头 ---------------- */

/** 口径提示条：服务端 notes 原样渲染在表格上方 */
export function ReportNotes({ notes }: { notes?: string[] }) {
  const list = (notes ?? []).filter((item) => Boolean(item && item.trim()));
  if (list.length === 0) return null;
  return (
    <div className="report-notes">
      <InfoCircleOutlined />
      <div>
        {list.map((note) => (
          <div key={note}>{note}</div>
        ))}
      </div>
    </div>
  );
}

/** 敏感信息提示：余额明细、资金明细、花名册必须显示 */
export function SensitiveTip({ text = '含敏感信息，请勿外传' }: { text?: string }) {
  return <span className="report-sensitive">{text}</span>;
}

/** 结果区头部：生成时间 + 数据截止 + 口径，让用户知道看到的是哪一刻的数据 */
export function ReportMetaBar({
  generatedAt,
  asOf,
  basis,
  extra,
}: {
  generatedAt?: string | null;
  asOf?: string | null;
  basis?: string | null;
  extra?: ReactNode;
}) {
  return (
    <div className="report-meta">
      <span>
        生成时间：<b>{generatedAt || '-'}</b>
      </span>
      {asOf ? (
        <span>
          数据截止：<b>{asOf}</b>
        </span>
      ) : null}
      {basis ? <BasisTag basis={basis} /> : null}
      {extra}
    </div>
  );
}

/* ---------------- 数字卡 ---------------- */

export function ReportStat({
  label,
  value,
  hint,
  tone = 'default',
  suffix,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'default' | 'income' | 'expense' | 'warn';
  suffix?: string;
}) {
  return (
    <div className={`report-stat is-${tone}`}>
      <span className="report-stat-label">{label}</span>
      <strong className="report-stat-value">
        {value}
        {suffix ? <em className="report-stat-suffix">{suffix}</em> : null}
      </strong>
      {hint ? <span className="report-stat-hint">{hint}</span> : null}
    </div>
  );
}

/* ---------------- 通用报表表格 ---------------- */

export type CellRenderer = (row: ReportRow, value: string | number | null | undefined) => ReactNode;

/**
 * 按服务端列定义渲染表格。
 * - type=money 右对齐并保留两位小数；int 右对齐；state 走状态标签
 * - sum=true 的列在表尾渲染合计行，取值来自 summary
 * - renderers 允许页面覆盖个别列的展示（如二维码、环比）
 */
export function ReportTable({
  columns,
  rows,
  summary,
  loading,
  renderers,
  rowKey,
  pageSize = 50,
  scrollX,
  expandable,
  rowClassName,
  footer,
  onRowClick,
}: {
  columns: ReportColumn[];
  rows: ReportRow[];
  summary?: ReportRow | null;
  loading?: boolean;
  renderers?: Record<string, CellRenderer>;
  rowKey?: string | ((row: ReportRow, index?: number) => string);
  pageSize?: number;
  scrollX?: number;
  expandable?: { expandedRowRender: (row: ReportRow) => ReactNode; rowExpandable?: (row: ReportRow) => boolean };
  rowClassName?: (row: ReportRow, index: number) => string;
  footer?: ReactNode;
  /** 行点击（用于下钻），有值时行显示为可点击 */
  onRowClick?: (row: ReportRow) => void;
}) {
  const antColumns: ColumnsType<ReportRow> = columns.map((column) => ({
    title: column.title,
    dataIndex: column.key,
    key: column.key,
    width: column.width,
    align: column.type === 'money' || column.type === 'int' ? 'right' : undefined,
    ellipsis: column.type === 'string',
    render: (value: string | number | null | undefined, row: ReportRow) => {
      const custom = renderers?.[column.key];
      if (custom) return custom(row, value);
      if (value === null || value === undefined || value === '') return <span className="card-muted">-</span>;
      if (column.type === 'money') {
        const amount = Number(value);
        return <span className={amount < 0 ? 'report-money is-negative' : 'report-money'}>{money(amount)}</span>;
      }
      if (column.type === 'int') return intText(value);
      if (column.type === 'state') return cardStateTag(value);
      return String(value);
    },
  }));

  return (
    <div className="report-table-wrap">
      <Table<ReportRow>
        size="small"
        bordered
        loading={loading}
        columns={antColumns}
        dataSource={rows}
        rowKey={rowKey ?? ((row, index) => String(row.idKey ?? row.key ?? index))}
        pagination={
          rows.length > pageSize
            ? { pageSize, showSizeChanger: false, showTotal: (total) => `共 ${total} 行` }
            : false
        }
        scroll={scrollX ? { x: scrollX } : undefined}
        expandable={expandable}
        rowClassName={rowClassName}
        onRow={
          onRowClick
            ? (row) => ({ onClick: () => onRowClick(row), style: { cursor: 'pointer' } })
            : undefined
        }
        footer={
          summary && columns.some((column) => column.sum)
            ? () => (
                <div className="report-sum-row">
                  <span className="report-sum-label">合计</span>
                  {columns.map((column) => (
                    <span key={column.key} className="report-sum-cell" style={{ width: column.width }}>
                      {column.sum ? (column.type === 'int' ? intText(summary[column.key]) : money(summary[column.key])) : ''}
                    </span>
                  ))}
                </div>
              )
            : undefined
        }
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的数据" /> }}
      />
      {footer}
    </div>
  );
}

/* ---------------- 图表：环形图与趋势折线（纯 SVG，不引入图表库） ---------------- */

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export function DonutChart({
  segments,
  total,
  size = 168,
  centerLabel = '卡数',
}: {
  segments: DonutSegment[];
  total: number;
  size?: number;
  centerLabel?: string;
}) {
  const radius = size / 2 - 14;
  const stroke = 20;
  const circumference = 2 * Math.PI * radius;
  const sum = segments.reduce((acc, item) => acc + Math.max(0, item.value), 0);
  let offset = 0;

  return (
    <div className="report-donut">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="状态分布环形图">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#eef1f6" strokeWidth={stroke} />
        {sum > 0
          ? segments.map((item) => {
              const length = (Math.max(0, item.value) / sum) * circumference;
              const dash = `${length} ${circumference - length}`;
              const circle = (
                <circle
                  key={item.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={stroke}
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                >
                  <title>{`${item.label}：${item.value}`}</title>
                </circle>
              );
              offset += length;
              return circle;
            })
          : null}
        <text x="50%" y="47%" textAnchor="middle" className="report-donut-value">
          {total}
        </text>
        <text x="50%" y="60%" textAnchor="middle" className="report-donut-label">
          {centerLabel}
        </text>
      </svg>
      <ul className="report-donut-legend">
        {segments.map((item) => (
          <li key={item.label}>
            <i style={{ background: item.color }} />
            <span>{item.label}</span>
            <b>{item.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface TrendPoint {
  label: string;
  value: number;
  secondary?: number;
}

/** 近 12 期趋势折线：主序列总卡数，次序列挂失数 */
export function TrendChart({ points, height = 150 }: { points: TrendPoint[]; height?: number }) {
  if (points.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />;
  }
  const width = 520;
  const padding = { top: 12, right: 12, bottom: 22, left: 34 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const maxValue = Math.max(1, ...points.map((point) => point.value));
  const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;
  const toX = (index: number) => padding.left + index * stepX;
  const toY = (value: number) => padding.top + innerH - (value / maxValue) * innerH;
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${toX(index)},${toY(point.value)}`).join(' ');
  const secondaryLine = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${toX(index)},${toY(point.secondary ?? 0)}`)
    .join(' ');

  return (
    <div className="report-trend">
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {[0, 0.5, 1].map((ratio) => (
          <g key={ratio}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={padding.top + innerH * ratio}
              y2={padding.top + innerH * ratio}
              stroke="#eef1f6"
              strokeWidth={1}
            />
            <text x={4} y={padding.top + innerH * ratio + 4} className="report-trend-axis">
              {Math.round(maxValue * (1 - ratio))}
            </text>
          </g>
        ))}
        <path d={line} fill="none" stroke="#1677ff" strokeWidth={2} strokeLinejoin="round" />
        <path d={secondaryLine} fill="none" stroke="#fa8c16" strokeWidth={1.5} strokeDasharray="4 3" />
        {points.map((point, index) => (
          <circle key={point.label} cx={toX(index)} cy={toY(point.value)} r={2.5} fill="#1677ff">
            <title>{`${point.label}：${point.value}`}</title>
          </circle>
        ))}
        {points.map((point, index) => (
          <text key={`${point.label}-x`} x={toX(index)} y={height - 6} textAnchor="middle" className="report-trend-axis">
            {point.label.slice(-2)}
          </text>
        ))}
      </svg>
      <div className="report-trend-legend">
        <span>
          <i style={{ background: '#1677ff' }} />
          总卡数
        </span>
        <span>
          <i style={{ background: '#fa8c16' }} />
          挂失数
        </span>
      </div>
    </div>
  );
}

/* ---------------- 部门多选树 ---------------- */

interface DeptOption {
  value: string;
  title: string;
  children?: DeptOption[];
}

function toDeptOptions(nodes: CardDeptNode[]): DeptOption[] {
  const map = new Map<number, DeptOption & { children: DeptOption[] }>();
  const visible = nodes.filter((node) => !node.isDel && node.deptNo);
  visible.forEach((node) => {
    map.set(node.deptId, {
      value: node.deptNo as string,
      title: `${node.deptName ?? '未命名部门'}（${node.deptNo}）`,
      children: [],
    });
  });
  const roots: DeptOption[] = [];
  visible.forEach((node) => {
    const current = map.get(node.deptId);
    if (!current) return;
    const parent = node.parentId != null ? map.get(node.parentId) : undefined;
    if (parent) parent.children.push(current);
    else roots.push(current);
  });
  return roots;
}

/** 部门范围选择：值为 Dept_No，后端按前缀包含子部门（与 CS 的 LIKE @DeptNo+'%' 一致） */
export function DeptScopeSelect({
  value,
  onChange,
  width = 260,
  placeholder = '全部权限部门',
}: {
  value?: string;
  onChange: (value?: string) => void;
  width?: number;
  placeholder?: string;
}) {
  const [nodes, setNodes] = useState<CardDeptNode[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetchCardDeptTree(false)
      .then(setNodes)
      .catch(() => setNodes([]))
      .finally(() => setLoading(false));
  }, []);

  const options = useMemo(() => toDeptOptions(nodes), [nodes]);
  const selected = value ? value.split(',').filter(Boolean) : [];

  return (
    <TreeSelect
      multiple
      showSearch
      allowClear
      treeCheckable
      maxTagCount="responsive"
      treeNodeFilterProp="title"
      style={{ width }}
      placeholder={placeholder}
      loading={loading}
      value={selected}
      treeData={options}
      onChange={(next) => onChange((next as string[]).join(',') || undefined)}
    />
  );
}

/* ---------------- 导出动作 ---------------- */

export interface ExportState {
  exporting: boolean;
  jobNo?: string;
  progress?: string;
}

/**
 * 导出按钮状态与动作：同步下载直接提示成功；异步导出轮询任务并显示进度。
 * 两个按钮共用同一套逻辑，避免各页面重复写轮询。
 */
export function useReportExport() {
  const { message } = App.useApp();
  const [state, setState] = useState<ExportState>({ exporting: false });

  const run = useCallback(
    async (fn: () => Promise<string | null>, fileName: string) => {
      setState({ exporting: true });
      try {
        const jobNo = await fn();
        if (!jobNo) {
          message.success(`${fileName} 已导出`);
          setState({ exporting: false });
          return;
        }
        setState({ exporting: true, jobNo, progress: '排队中' });
        message.info('数据量较大，已转为后台导出');
        const job: ReportJob = await waitReportJob(jobNo, (current) =>
          setState({ exporting: true, jobNo, progress: current.statusText }),
        );
        await downloadReportJob(job.jobNo);
        message.success(`${fileName} 已导出（${job.rowCount ?? 0} 行）`);
        setState({ exporting: false });
      } catch (error) {
        message.error(error instanceof Error ? error.message : '导出失败');
        setState({ exporting: false });
      }
    },
    [message],
  );

  return { state, run };
}

/** 导出按钮：无导出权限码时不显示（前端隐藏不等于后端放行） */
export function ExportButton({
  allowed,
  exporting,
  progress,
  onClick,
  text = '导出',
}: {
  allowed: boolean;
  exporting?: boolean;
  progress?: string;
  onClick: () => void;
  text?: string;
}) {
  if (!allowed) return null;
  return (
    <Tooltip title={progress ? `后台导出：${progress}` : ''}>
      <Button icon={<DownloadOutlined />} loading={exporting} onClick={onClick}>
        {text}
      </Button>
    </Tooltip>
  );
}

/* ---------------- 其它 ---------------- */

/** 查询按钮：依赖对象缺失（40902）时禁用，提示先执行升级脚本 */
export function QueryButton({
  loading,
  onClick,
  disabled,
  text = '查询',
}: {
  loading?: boolean;
  onClick: () => void;
  disabled?: boolean;
  text?: string;
}) {
  return (
    <Button type="primary" loading={loading} disabled={disabled} onClick={onClick}>
      {text}
    </Button>
  );
}

export function ReportLoading({ tip = '统计中…' }: { tip?: string }) {
  return (
    <div className="report-loading">
      <Spin />
      <span>{tip}</span>
    </div>
  );
}

export { compactParams };
