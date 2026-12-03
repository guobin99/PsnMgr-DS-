import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Drawer,
  Input,
  Radio,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DownloadOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import { exportRoster, fetchRoster, fetchRosterPrint } from '@/services/report';
import type { ReportResult, RosterReport } from '@/types/report';
import { DeptScopeSelect, ReportTable, joinDeptNos } from './reportShared';

/** 打印 HTML 转义，人员姓名/部门名可能含 & < > */
function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 把后端下发的表格拼成独立打印页，避免直接 window.print 打出整个后台界面 */
function printTable(result: ReportResult, title: string) {
  const head = result.columns.map((column) => `<th>${escapeHtml(column.title)}</th>`).join('');
  const body = result.rows
    .map(
      (row) =>
        `<tr>${result.columns
          .map((column) => {
            const value = row[column.key];
            const text = value === null || value === undefined ? '' : String(value);
            const money = column.type === 'money' ? `¥${Number(text || 0).toFixed(2)}` : text;
            return `<td${column.type === 'money' || column.type === 'int' ? ' class="num"' : ''}>${escapeHtml(
              column.type === 'money' ? money : text,
            )}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');

  const win = window.open('', '_blank', 'width=1100,height=800');
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: "Microsoft YaHei", Arial, sans-serif; margin: 16px; color: #000; }
  h2 { font-size: 16px; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #333; padding: 3px 4px; text-align: left; }
  th { background: #eee; }
  td.num { text-align: right; }
  .foot { margin-top: 8px; font-size: 12px; color: #333; }
</style></head><body><h2>${escapeHtml(title)}</h2>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
<div class="foot">共 ${result.paging.total} 人 · 打印时间 ${new Date().toLocaleString('zh-CN')}</div>
</body></html>`);
  win.document.close();
  win.focus();
  win.print();
}

/**
 * 人员花名册：按部门分组的人员清单。
 * 证件号默认脱敏，勾选「显示完整证件号」需要 card:report:roster:privacy 权限，后端会二次校验。
 */
export default function RosterReportPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['card:report:roster:export']);
  const canPrivacy = hasAny(['card:report:roster:privacy']);

  const [deptNos, setDeptNos] = useState<string[]>([]);
  const [scopeMode, setScopeMode] = useState<'dept' | 'all'>('dept');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [fullCert, setFullCert] = useState(false);

  const [data, setData] = useState<RosterReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(200);

  const [printOpen, setPrintOpen] = useState(false);
  const [printData, setPrintData] = useState<RosterReport | null>(null);
  const [printLoading, setPrintLoading] = useState(false);

  const buildQuery = useCallback(
    () => ({
      deptNos: joinDeptNos(deptNos),
      includeDeleted,
      keyword: keyword.trim() || undefined,
      scopeMode,
      page,
      pageSize,
    }),
    [deptNos, includeDeleted, keyword, scopeMode, page, pageSize],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchRoster(buildQuery()));
    } catch (error) {
      setData(null);
      message.error(error instanceof Error ? error.message : '读取人员花名册失败');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, message]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPrint = async () => {
    setPrintOpen(true);
    setPrintLoading(true);
    try {
      setPrintData(
        await fetchRosterPrint({
          deptNos: joinDeptNos(deptNos),
          includeDeleted,
          keyword: keyword.trim() || undefined,
          scopeMode,
        }),
      );
    } catch (error) {
      setPrintData(null);
      message.error(error instanceof Error ? error.message : '读取打印数据失败');
    } finally {
      setPrintLoading(false);
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      await exportRoster({ ...buildQuery(), fullCert: fullCert && canPrivacy });
      message.success('导出已开始');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const groups = useMemo(() => data?.groups ?? [], [data]);

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" className="filter-card">
        <Space wrap size={10}>
          <Radio.Group
            value={scopeMode}
            optionType="button"
            buttonStyle="solid"
            onChange={(event) => {
              setPage(1);
              setScopeMode(event.target.value as 'dept' | 'all');
            }}
            options={[
              { value: 'dept', label: '按已选部门' },
              { value: 'all', label: '全部授权范围' },
            ]}
          />
          <DeptScopeSelect
            value={deptNos}
            onChange={(next) => {
              setPage(1);
              setDeptNos(next);
            }}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 210 }}
            placeholder="人员编号/姓名/卡号"
            value={keyword}
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
            onPressEnter={() => {
              setPage(1);
              void load();
            }}
          />
          <Checkbox checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)}>
            含已注销人员
          </Checkbox>
          <Checkbox checked={fullCert && canPrivacy} disabled={!canPrivacy} onChange={(event) => setFullCert(event.target.checked)}>
            导出完整证件号
          </Checkbox>
          <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={load}>
            刷新
          </Button>
          <Button icon={<PrinterOutlined />} onClick={openPrint}>
            打印
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={doExport}>
            导出
          </Button>
        </Space>
      </Card>

      {!canPrivacy ? (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="证件号码默认脱敏展示（保留前 6 位与后 4 位）"
          description="需要完整证件号请由管理员授予「人员花名册-隐私查看」（card:report:roster:privacy）权限。"
        />
      ) : null}

      <Card
        size="small"
        title="部门分布"
        extra={<Typography.Text type="secondary">共 {data?.table.paging.total ?? 0} 人</Typography.Text>}
        style={{ marginBottom: 12 }}
      >
        <Table
          rowKey={(row) => `${row.deptNo ?? ''}-${row.deptName ?? ''}`}
          size="small"
          dataSource={groups}
          pagination={false}
          locale={{ emptyText: '没有匹配的部门' }}
          columns={[
            { title: '部门编号', dataIndex: 'deptNo', width: 140, render: (value: string | null) => value || '-' },
            { title: '部门名称', dataIndex: 'deptName', render: (value: string | null) => value || '-' },
            { title: '人数', dataIndex: 'personCount', width: 110, align: 'right' },
            {
              title: '已开卡',
              dataIndex: 'openCount',
              width: 110,
              align: 'right',
              render: (value: number, row) => (
                <Space size={4}>
                  <span>{value}</span>
                  {value < row.personCount ? <Tag color="orange">未开卡 {row.personCount - value}</Tag> : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Card size="small" title="人员清单">
        <ReportTable
          result={data?.table ?? null}
          loading={loading}
          emptyText="没有符合条件的人员"
          pagination={{
            current: page,
            pageSize,
            total: data?.table.paging.total ?? 0,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      <Drawer
        title="花名册打印预览"
        width={1080}
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        extra={
          <Space>
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              disabled={!printData}
              onClick={() => {
                if (printData) printTable(printData.table, '人员花名册');
              }}
            >
              打印
            </Button>
          </Space>
        }
      >
        {printLoading ? (
          <Card loading bordered={false} />
        ) : printData ? (
          <>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
              预览为打印版式，最多 2000 行；超出请按部门分批打印。
            </Typography.Text>
            <div className="report-print-area">
              <ReportTable result={printData.table} pageSize={0} emptyText="没有可打印的人员" />
            </div>
          </>
        ) : (
          <Typography.Text type="secondary">打印数据加载失败，请重试</Typography.Text>
        )}
      </Drawer>
    </div>
  );
}
