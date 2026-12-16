import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { App, Button, Checkbox, Modal, Popover, Space, Tag, Tooltip, Typography } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { downloadReportJob, fetchReportJob } from '@/services/consume-report';
import type { ConsumeExportResult, ConsumeReportJobInfo } from '@/types/consume-report';

/**
 * 消费管理「明细报表 / 汇总报表」公共部件：
 *   - 标签与文案（Data_Type / Pay_state / BS_Biz_Type 与后端 ConsumeDataType 同源）
 *   - useReportExport：同步下载 / 异步任务轮询 + 下载弹窗
 *   - useColumnVisibility + ColumnSetting：列显隐（localStorage，按页隔离）
 *   - printReport：浏览器打印（@media print / 新窗口），页眉含报表名与打印人
 */

/* ---------------- 口径文案（与后端 ConsumeReportSupport 保持一致） ---------------- */

export const REPORT_DATA_TYPE_LABEL: Record<number, string> = {
  0: '正常消费',
  1: '手工补消费',
  2: '硬件纠错',
  3: '软件纠错',
  4: '纠错后消费',
  5: '假写卡',
  7: '未结算时长',
  81: '已清理',
};

export const REPORT_BIZ_TYPE_LABEL: Record<number, string> = {
  1: '纠错冲销',
  2: '补录',
  3: 'U盘导入',
  4: '冲正',
};

export const PAY_STATE_META: Record<number, { text: string; color: string }> = {
  0: { text: '未连接支付平台', color: 'default' },
  1: { text: '支付成功', color: 'success' },
  2: { text: '平台返回失败', color: 'error' },
  3: { text: '超时未返回', color: 'warning' },
};

export function dataTypeText(code?: number | null): string {
  const value = Number(code ?? 0);
  return REPORT_DATA_TYPE_LABEL[value] ?? `类型${value}`;
}

export function dataTypeColor(code?: number | null): string {
  const value = Number(code ?? 0);
  if (value === 0) return 'default';
  if (value === 2 || value === 3) return 'red';
  if (value === 1 || value === 4) return 'blue';
  if (value === 5) return 'orange';
  if (value === 7) return 'purple';
  if (value === 81) return 'default';
  return 'orange';
}

export function DataTypeTag({ value }: { value?: number | null }) {
  return <Tag color={dataTypeColor(value)}>{dataTypeText(value)}</Tag>;
}

export function PayStateTag({ value, label }: { value?: number | null; label?: string | null }) {
  const code = Number(value ?? 0);
  const meta = PAY_STATE_META[code];
  if (!meta) return <Tag color="default">{label ?? `未知(${code})`}</Tag>;
  const color = meta.color === 'success' ? 'green' : meta.color === 'error' ? 'red'
    : meta.color === 'warning' ? 'orange' : 'default';
  return <Tag color={color}>{label || meta.text}</Tag>;
}

export function bizTypeText(value?: number | null): string {
  if (value === null || value === undefined) return '终端写入';
  return REPORT_BIZ_TYPE_LABEL[value] ?? `来源${value}`;
}

export function BizTypeTag({ value }: { value?: number | null }) {
  if (value === null || value === undefined) return <Tag>终端写入</Tag>;
  return <Tag color="purple">{bizTypeText(value)}</Tag>;
}

/** 金额字体色：负数红、正数绿（财务口径与卡务报表一致） */
export function fundStyle(value?: number | null): { color?: string } {
  const num = Number(value ?? 0);
  if (num < 0) return { color: '#cf1322' };
  if (num > 0) return { color: '#3f8600' };
  return {};
}

/** 比率（0–1）格式化成百分比文本，保留两位小数 */
export function rateText(value?: number | null): string {
  if (value === null || value === undefined) return '-';
  return `${(Number(value) * 100).toFixed(2)}%`;
}

/* ---------------- 日期范围常用条件 ---------------- */

export function dateRangePresets(): Array<{ label: string; value: [Dayjs, Dayjs] }> {
  const now = dayjs();
  return [
    { label: '今日', value: [now.startOf('day'), now.endOf('day')] },
    { label: '本周', value: [now.startOf('week'), now.endOf('day')] },
    { label: '本月', value: [now.startOf('month'), now.endOf('day')] },
    { label: '上一月', value: [now.add(-1, 'month').startOf('month'), now.add(-1, 'month').endOf('month')] },
  ];
}

export function todayRange(): [Dayjs, Dayjs] {
  const now = dayjs();
  return [now.startOf('day'), now.endOf('day')];
}

export function monthRange(): [Dayjs, Dayjs] {
  const now = dayjs();
  return [now.startOf('month'), now.endOf('day')];
}

export function lastDaysRange(days: number): [Dayjs, Dayjs] {
  const now = dayjs();
  return [now.add(-(days - 1), 'day').startOf('day'), now.endOf('day')];
}

/** 读取地址栏参数（汇总页钻取到明细页时带过来），用于页面首次加载初始化筛选 */
export function readUrlParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

export function urlText(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key);
  return value && value.trim() ? value.trim() : undefined;
}

export function urlNumber(params: URLSearchParams, key: string): number | undefined {
  const value = params.get(key);
  if (!value) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export function urlRange(params: URLSearchParams): [Dayjs, Dayjs] | null {
  const begin = params.get('beginTime');
  const end = params.get('endTime');
  if (!begin && !end) return null;
  const bgn = begin ? dayjs(begin) : dayjs().startOf('day');
  const ed = end ? dayjs(end) : dayjs().endOf('day');
  if (!bgn.isValid() || !ed.isValid()) return null;
  return [bgn, ed];
}

/** 日期范围转查询串时间：日期控件只给到日期时，结束时间补到当天 23:59:59 */
export function rangeStrings(range: [Dayjs, Dayjs] | null): { beginTime?: string; endTime?: string } {
  if (!range) return {};
  return {
    beginTime: range[0].format('YYYY-MM-DD HH:mm:ss'),
    endTime: range[1].format('YYYY-MM-DD HH:mm:ss'),
  };
}

/* ---------------- 导出：同步下载 / 异步任务轮询 ---------------- */

type JobState = ConsumeReportJobInfo & { estimatedRows?: number };

/**
 * 报表导出统一钩子：
 *   const { exporting, runExport, jobModal } = useReportExport();
 *   await runExport(() => exportNormalReport(query));
 * 同步返回时服务层已触发浏览器下载；异步返回 jobNo 后每 1.5 秒轮询，
 * 生成完成自动下载一次，同时保留弹窗供手动重下（文件保留 2 小时）。
 */
export function useReportExport() {
  const { message } = App.useApp();
  const [exporting, setExporting] = useState(false);
  const [job, setJob] = useState<JobState | null>(null);
  const autoDownloaded = useRef<string | null>(null);

  const runExport = useCallback(
    async (task: () => Promise<ConsumeExportResult>): Promise<ConsumeExportResult | null> => {
      setExporting(true);
      try {
        const result = await task();
        if (result.asyncJob) {
          autoDownloaded.current = null;
          setJob({ jobNo: result.jobNo, status: 0, statusText: '排队', estimatedRows: result.estimatedRows });
          message.info(
            `数据量较大${result.estimatedRows ? `（约 ${result.estimatedRows} 行）` : ''}，已转入后台导出任务 ${result.jobNo}`,
          );
        } else {
          message.success('导出完成，已开始下载');
        }
        return result;
      } catch (error) {
        message.error((error as Error).message || '导出失败，请稍后重试');
        return null;
      } finally {
        setExporting(false);
      }
    },
    [message],
  );

  useEffect(() => {
    if (!job) return;
    if (job.status === 2 || job.status === 3 || job.status === 4 || job.status === -1) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const info = await fetchReportJob(job.jobNo);
        if (cancelled) return;
        setJob((prev) => (prev ? { ...prev, ...info, estimatedRows: prev.estimatedRows } : prev));
        if (info.status === 2 && autoDownloaded.current !== job.jobNo) {
          autoDownloaded.current = job.jobNo;
          try {
            await downloadReportJob(job.jobNo, info.fileName || '报表导出.csv');
            message.success('后台导出完成，已开始下载');
          } catch (error) {
            message.error((error as Error).message || '导出文件下载失败，请稍后重试或检查文件是否已过期');
          }
        } else if (info.status === 3) {
          message.error(info.errorMsg || '后台导出失败，请缩小查询范围后重试');
        }
      } catch (error) {
        if (!cancelled) {
          setJob((prev) => (prev ? { ...prev, status: -1, errorMsg: (error as Error).message || '任务状态查询失败' } : prev));
        }
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [job, message]);

  const retryDownload = useCallback(async () => {
    if (!job) return;
    try {
      await downloadReportJob(job.jobNo, job.fileName || '报表导出.csv');
    } catch (error) {
      message.error((error as Error).message || '下载失败');
    }
  }, [job, message]);

  const statusLabel = job
    ? job.status === 0 ? (job.statusText || '排队中')
      : job.status === 1 ? (job.statusText || '生成中')
        : job.status === 2 ? '生成成功'
          : job.status === 3 ? '生成失败'
            : job.status === 4 ? '已取消'
              : '查询异常'
    : '';

  const jobModal = job ? (
    <Modal
      open
      title="后台导出任务"
      width={460}
      maskClosable={false}
      onCancel={() => setJob(null)}
      footer={
        <Space>
          {job.status === 2 ? (
            <Button type="primary" onClick={() => void retryDownload()}>
              下载文件
            </Button>
          ) : null}
          <Button onClick={() => setJob(null)}>关闭</Button>
        </Space>
      }
    >
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <div>任务号：<Typography.Text copyable>{job.jobNo}</Typography.Text></div>
        <div>当前状态：<Tag color={job.status === 2 ? 'green' : job.status === 3 || job.status === -1 ? 'red' : 'processing'}>{statusLabel}</Tag></div>
        <div>预计行数：{job.estimatedRows ?? job.rowCount ?? '-'}</div>
        {job.fileName ? <div>文件名称：{job.fileName}</div> : null}
        {job.expireTime ? <div>下载有效期至：{String(job.expireTime).replace('T', ' ').slice(0, 19)}（2 小时内有效）</div> : null}
        {job.errorMsg ? (
          <Typography.Text type="danger">失败原因：{job.errorMsg}</Typography.Text>
        ) : (
          <Typography.Text type="secondary">
            {job.status === 2 ? '文件已生成并开始下载，若未弹出请点击“下载文件”。' : '任务在后台生成，可关闭弹窗继续操作，完成后会自动下载。'}
          </Typography.Text>
        )}
      </Space>
    </Modal>
  ) : null;

  return { exporting, runExport, jobModal, job, closeJob: () => setJob(null) };
}

/* ---------------- 列显隐配置（个人偏好存 localStorage） ---------------- */

export interface ColumnOption {
  key: string;
  label: string;
}

function readHidden(storageKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    /* 损坏的本地配置按默认全部显示 */
  }
  return [];
}

export function useColumnVisibility(storageKey: string) {
  const [hidden, setHiddenState] = useState<string[]>(() => readHidden(storageKey));
  const setHidden = useCallback(
    (next: string[]) => {
      setHiddenState(next);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* 隐私模式下存不了只影响持久化 */
      }
    },
    [storageKey],
  );
  const toggle = useCallback(
    (key: string, visible: boolean) => {
      setHidden(visible ? hidden.filter((item) => item !== key) : Array.from(new Set([...hidden, key])));
    },
    [hidden, setHidden],
  );
  const reset = useCallback(() => setHidden([]), [setHidden]);
  return { hidden, setHidden, toggle, reset, isHidden: (key: string) => hidden.includes(key) };
}

export function ColumnSetting({
  options,
  hidden,
  onChange,
  onReset,
}: {
  options: ColumnOption[];
  hidden: string[];
  onChange: (key: string, visible: boolean) => void;
  onReset?: () => void;
}) {
  const content = (
    <div style={{ maxHeight: 340, overflowY: 'auto', minWidth: 190 }}>
      <Space direction="vertical" size={4} style={{ width: '100%' }}>
        {options.map((option) => (
          <Checkbox
            key={option.key}
            checked={!hidden.includes(option.key)}
            onChange={(event) => onChange(option.key, event.target.checked)}
          >
            {option.label}
          </Checkbox>
        ))}
        {onReset ? (
          <Button size="small" type="link" style={{ padding: 0 }} onClick={onReset}>
            恢复默认
          </Button>
        ) : null}
      </Space>
    </div>
  );
  return (
    <Popover trigger="click" placement="bottomRight" title="列设置" content={content}>
      <Button icon={<SettingOutlined />}>列设置</Button>
    </Popover>
  );
}

/* ---------------- 浏览器打印 ---------------- */

export interface PrintColumn {
  title: string;
  align?: 'left' | 'right' | 'center';
  width?: number;
}

export interface PrintReportOptions {
  title: string;
  subtitle?: string;
  printedBy?: string;
  columns: PrintColumn[];
  rows: string[][];
  summaryRow?: string[];
  note?: string;
  landscape?: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 新窗口打印：不请求后端，用当前页面数据渲染，页眉含报表名、统计区间、打印人与打印时间。
 * 返回 false 表示浏览器拦截了新窗口（页面应提示允许弹窗）。
 */
export function printReport(options: PrintReportOptions): boolean {
  const win = window.open('', '_blank', 'width=1180,height=820');
  if (!win) return false;
  const printedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const align = (index: number) => {
    const value = options.columns[index]?.align;
    return value === 'right' || value === 'center' ? value : 'left';
  };
  const headCells = options.columns
    .map((col, index) => `<th class="${align(index)}"${col.width ? ` style="width:${col.width}px"` : ''}>${escapeHtml(col.title)}</th>`)
    .join('');
  const bodyRows = options.rows
    .map((row) => `<tr>${row.map((cell, index) => `<td class="${align(index)}">${escapeHtml(String(cell ?? ''))}</td>`).join('')}</tr>`)
    .join('');
  const summary = options.summaryRow
    ? `<tfoot><tr>${options.summaryRow.map((cell, index) => `<td class="${align(index)}">${escapeHtml(String(cell ?? ''))}</td>`).join('')}</tr></tfoot>`
    : '';
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(options.title)}</title>
<style>
  @page { size: A4 ${options.landscape ? 'landscape' : 'portrait'}; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft YaHei", "PingFang SC", Arial, sans-serif; color: #1f1f1f; margin: 0; padding: 16px 20px; }
  h1 { font-size: 18px; margin: 0 0 4px; text-align: center; }
  .meta { display: flex; justify-content: space-between; font-size: 12px; color: #555; margin: 6px 0 10px; gap: 16px; flex-wrap: wrap; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 0.6px solid #8c8c8c; padding: 4px 6px; word-break: break-all; }
  th { background: #f0f0f0; font-weight: 600; }
  td.right, th.right { text-align: right; font-variant-numeric: tabular-nums; }
  td.center, th.center { text-align: center; }
  tfoot td { font-weight: 600; background: #fafafa; }
  .foot { margin-top: 10px; font-size: 11px; color: #666; display: flex; justify-content: space-between; gap: 16px; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <h1>${escapeHtml(options.title)}</h1>
  <div class="meta">
    <span>${escapeHtml(options.subtitle || '')}</span>
    <span>打印人：${escapeHtml(options.printedBy || '-')}　打印时间：${printedAt}</span>
  </div>
  <table>
    <thead><tr>${headCells}</tr></thead>
    <tbody>${bodyRows || `<tr><td class="center" colspan="${options.columns.length}">无数据</td></tr>`}</tbody>
    ${summary}
  </table>
  <div class="foot">
    <span>${escapeHtml(options.note || '本报表为系统输出，不作为原始凭证')}</span>
    <span>共 ${options.rows.length} 行</span>
  </div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  window.setTimeout(() => {
    try {
      win.print();
    } catch {
      /* 用户关闭窗口后 print 可能抛错，忽略 */
    }
  }, 400);
  return true;
}

/** 页面通用卡片标题：统一左标题右动作（导出/打印/列设置） */
export function ReportToolbar({ title, extra }: { title?: string; extra?: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      {title ? <Typography.Text strong>{title}</Typography.Text> : <span />}
      <Space wrap>{extra}</Space>
    </div>
  );
}

/** 表格空态文案统一 */
export function emptyText(text: string) {
  return (
    <Typography.Text type="secondary" style={{ display: 'block', padding: '18px 0' }}>
      {text}
    </Typography.Text>
  );
}

/** 便于在列头上给“说明”小问号 */
export function HintLabel({ text, hint }: { text: string; hint: string }) {
  return (
    <Tooltip title={hint}>
      <span style={{ cursor: 'help' }}>{text}</span>
    </Tooltip>
  );
}

/** 顶部汇总条（复用 .consume-summary 样式）：每项为 标题 + 值 + 可选说明 */
export function ReportStatBar({ items }: { items: Array<{ label: string; value: ReactNode; hint?: string }> }) {
  const nodes = useMemo(
    () =>
      items.map((item) => (
        <div key={item.label} style={{ minWidth: 96 }}>
          <div style={{ fontSize: 12, color: 'var(--ant-color-text-secondary, #8c8c8c)', marginBottom: 2 }}>
            {item.hint ? <HintLabel text={item.label} hint={item.hint} /> : item.label}
          </div>
          <div style={{ fontSize: 18, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{item.value}</div>
        </div>
      )),
    [items],
  );
  return <div className="consume-summary">{nodes}</div>;
}
