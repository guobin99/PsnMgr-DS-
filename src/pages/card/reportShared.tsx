import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Empty, Select, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { fetchCardDeptTree } from '@/services/card';
import type { CardDeptNode } from '@/types/card';
import type { ReportColumn, ReportResult } from '@/types/report';

/** 与后端参数 Report.MaxSpanDays 的默认值保持一致 */
export const REPORT_MAX_SPAN_DAYS = 366;

/** 卡状态：-1 表示该人员尚未开卡（报表行会显式给 -1） */
export function reportCardStateTag(state: unknown) {
  const value = Number(state);
  if (value === 1) return <Tag color="gold">挂失</Tag>;
  if (value === 2) return <Tag color="red">冻结</Tag>;
  if (value === 0) return <Tag color="green">正常</Tag>;
  if (value === -1) return <Tag color="default">未开卡</Tag>;
  return <Tag>未知</Tag>;
}

/** 人员状态：0 在册、1 已注销 */
export function reportPersonStateTag(state: unknown) {
  return Number(state) === 1 ? <Tag color="default">已注销</Tag> : <Tag color="green">在册</Tag>;
}

/** 单元格渲染：按后端下发的列类型统一格式，避免各页面重复判断 */
export function reportCell(column: ReportColumn, value: unknown): ReactNode {
  if (column.type === 'state') {
    return column.key === 'personState' ? reportPersonStateTag(value) : reportCardStateTag(value);
  }
  if (value === null || value === undefined || value === '') return '-';
  if (column.type === 'money') {
    const amount = Number(value);
    return Number.isFinite(amount) ? `¥${amount.toFixed(2)}` : String(value);
  }
  if (column.type === 'int') {
    const count = Number(value);
    return Number.isFinite(count) ? count.toLocaleString('zh-CN') : String(value);
  }
  return String(value);
}

/**
 * 通用报表表格：列、行、合计全部由后端 ReportResult 驱动，
 * 后端加列前端无需改动；合计行只在 summary 里存在对应键时渲染。
 */
export function ReportTable({
  result,
  loading = false,
  emptyText = '暂无数据',
  scrollX,
  pageSize,
  pagination,
  rowKeyPrefix = 'row',
}: {
  result: ReportResult | null;
  loading?: boolean;
  emptyText?: string;
  scrollX?: number;
  /** 静态分页窗口；传 0 表示不分页（一屏展示全部行） */
  pageSize?: number;
  /** 受控分页（后端分页时使用），传了就不再使用 pageSize */
  pagination?: {
    current: number;
    pageSize: number;
    total: number;
    onChange: (page: number, size: number) => void;
  };
  rowKeyPrefix?: string;
}) {
  const columns = useMemo<ColumnsType<Record<string, unknown>>>(() => {
    const list = result?.columns ?? [];
    return list.map((column) => ({
      title: column.title,
      dataIndex: column.key,
      key: column.key,
      width: column.width,
      align: column.type === 'money' || column.type === 'int' ? ('right' as const) : ('left' as const),
      ellipsis: column.type === 'string',
      render: (value: unknown) => reportCell(column, value),
    }));
  }, [result]);

  const dataSource = useMemo(
    () => (result?.rows ?? []).map((row, index) => ({ ...row, __rowKey: `${rowKeyPrefix}-${index}` })),
    [result, rowKeyPrefix],
  );

  const summaryKeys = useMemo(
    () => (result ? result.columns.filter((column) => column.key in (result.summary ?? {})).map((column) => column.key) : []),
    [result],
  );

  return (
    <Table
      rowKey="__rowKey"
      size="small"
      bordered
      loading={loading}
      columns={columns}
      dataSource={dataSource}
      scroll={scrollX ? { x: scrollX } : undefined}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} /> }}
      pagination={
        pagination
          ? {
              current: pagination.current,
              pageSize: pagination.pageSize,
              total: pagination.total,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100, 200],
              showTotal: (count) => `共 ${count} 条`,
              onChange: pagination.onChange,
            }
          : pageSize === 0
            ? false
            : { pageSize: pageSize ?? 20, showSizeChanger: false, size: 'small' }
      }
      summary={() =>
        result && summaryKeys.length > 0 ? (
          <Table.Summary.Row>
            {result.columns.map((column, index) => (
              <Table.Summary.Cell key={column.key} index={index} align={column.type === 'money' || column.type === 'int' ? 'right' : 'left'}>
                {index === 0 ? (
                  <Typography.Text strong>合计</Typography.Text>
                ) : column.key in (result.summary ?? {}) ? (
                  <Typography.Text strong>{reportCell(column, result.summary[column.key])}</Typography.Text>
                ) : null}
              </Table.Summary.Cell>
            ))}
          </Table.Summary.Row>
        ) : null
      }
    />
  );
}

/** 日期区间合法性提示：与后端 40929 同一口径，前端先拦一次避免无谓请求 */
export function checkRangeDays(from: string, to: string): string | null {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '日期格式不正确';
  if (end < start) return '结束日期不能早于开始日期';
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  if (days > REPORT_MAX_SPAN_DAYS) return `查询跨度不能超过 ${REPORT_MAX_SPAN_DAYS} 天（当前 ${days} 天）`;
  return null;
}

/**
 * 部门范围选择：取卡务部门树的 Dept_No 拼成后端的 deptNos 参数。
 * 不选表示「按当前登录人的数据权限」，与后端 ST_DeptRight 口径一致。
 */
export function DeptScopeSelect({
  value,
  onChange,
  placeholder = '全部授权部门',
  width = 260,
}: {
  value?: string[];
  onChange: (deptNos: string[]) => void;
  placeholder?: string;
  width?: number;
}) {
  const [nodes, setNodes] = useState<CardDeptNode[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    fetchCardDeptTree(false)
      .then(setNodes)
      .catch(() => setNodes([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const options = useMemo(
    () =>
      nodes
        .filter((node) => Boolean(node.deptNo))
        .map((node) => ({
          value: String(node.deptNo),
          label: `${node.deptName ?? ''}（${node.deptNo}）`,
        })),
    [nodes],
  );

  return (
    <Select
      mode="multiple"
      allowClear
      showSearch
      loading={loading}
      style={{ width }}
      maxTagCount="responsive"
      placeholder={placeholder}
      value={value ?? []}
      optionFilterProp="label"
      options={options}
      onChange={(next) => onChange(next as string[])}
    />
  );
}

/** deptNos 数组 -> 后端逗号分隔参数 */
export function joinDeptNos(deptNos?: string[]): string | undefined {
  const list = (deptNos ?? []).map((item) => item.trim()).filter(Boolean);
  return list.length > 0 ? list.join(',') : undefined;
}
