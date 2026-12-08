import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Input, Modal, Space, Switch, Tooltip } from 'antd';
import { PrinterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import { exportRoster, fetchRoster, fetchRosterQrImage } from '@/services/cardReport';
import type { ReportResult, ReportRow } from '@/types/cardReport';
import { ColumnSettingButton, useColumnSetting } from '@/components/ColumnSetting';
import {
  DeptScopeSelect,
  ExportButton,
  QueryButton,
  ReportMetaBar,
  ReportNotes,
  ReportTable,
  useReportExport,
} from './reportShared';
import { useAuth } from '@/store/auth';

/** 附加列白名单，与后端 viewColumns 一致 */
const OPTIONAL_COLUMNS = [
  { key: 'cert', title: '证件号码' },
  { key: 'mobile', title: '手机号' },
  { key: 'state', title: '卡状态' },
  { key: 'openDate', title: '开户日期' },
  { key: 'validDate', title: '有效期' },
];

/** 默认显示卡状态与开户日期（文档 8.3 的默认八列），证件号与手机号默认隐藏（Q09） */
const DEFAULT_HIDDEN = ['cert', 'mobile', 'validDate'];

const PAGE_SIZE = 50;
const PRINT_ROWS_PER_PAGE = 40;

/**
 * 人员花名册（/card/report/roster，菜单 910405）。
 * 用 LEFT JOIN 保证「有人员无卡」的人也能出现（卡号为空），这是存档场景的必要条件。
 * 本报表只读：不提供「批量生成二维码」写操作（CS 有），落点是卡务中心的人员照片模块。
 */
export default function RosterReportPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const { user } = useAuth();

  const [deptNos, setDeptNos] = useState<string | undefined>();
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [onlyWithCard, setOnlyWithCard] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<{ personId: number; name: string; url: string } | null>(null);

  const optional = useColumnSetting('card.report.roster.columns', DEFAULT_HIDDEN);
  const exportAction = useReportExport();

  const visibleExtras = useMemo(
    () => OPTIONAL_COLUMNS.filter((item) => !optional.hiddenKeys.includes(item.key)).map((item) => item.key),
    [optional.hiddenKeys],
  );

  const query = useMemo(
    () => ({
      deptNos,
      includeDeleted,
      onlyWithCard,
      keyword: keyword.trim() || undefined,
      viewColumns: visibleExtras.join(','),
    }),
    [deptNos, includeDeleted, onlyWithCard, keyword, visibleExtras],
  );

  const load = useCallback(() => {
    setLoading(true);
    fetchRoster({ ...query, page, pageSize: PAGE_SIZE })
      .then(setResult)
      .catch((error) => {
        setResult(null);
        message.error(error instanceof Error ? error.message : '读取花名册失败');
      })
      .finally(() => setLoading(false));
  }, [query, page, message]);

  useEffect(() => {
    load();
  }, [load]);

  const total = result?.paging?.total ?? 0;
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const renderers = useMemo(
    () => ({
      qr: (row: ReportRow) => <QrThumb row={row} onPreview={setPreview} />,
      isDel: (row: ReportRow) =>
        Number(row.isDel ?? 0) === 1 ? <span className="report-del-tag">已注销</span> : <span className="card-muted">在册</span>,
    }),
    [],
  );

  /** 打印：按部门成套、A4 纵向、每页 40 行（文档 8.3 / 8.5） */
  const print = async () => {
    if (!result || result.rows.length === 0) {
      message.warning('没有可打印的数据');
      return;
    }
    try {
      const extras = result.columns.filter((column) => !['qr', 'isDel'].includes(column.key));
      const groups = new Map<string, ReportRow[]>();
      result.rows.forEach((row) => {
        const key = `${row.deptNo ?? ''}|${row.deptName ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), row]);
      });

      const pages: string[] = [];
      groups.forEach((rows, key) => {
        const [deptNo, deptName] = key.split('|');
        for (let start = 0; start < rows.length; start += PRINT_ROWS_PER_PAGE) {
          const chunk = rows.slice(start, start + PRINT_ROWS_PER_PAGE);
          pages.push(`
            <section class="page">
              <header>
                <div class="org">${escapeHtml(user?.deptName ?? '')}</div>
                <h1>人员花名册</h1>
                <div class="meta">部门：${escapeHtml(deptName || deptNo)}　生成时间：${escapeHtml(
                  result.generatedAt,
                )}　第 ${start / PRINT_ROWS_PER_PAGE + 1} 页</div>
              </header>
              <table>
                <thead>
                  <tr>${extras.map((column) => `<th>${escapeHtml(column.title)}</th>`).join('')}</tr>
                </thead>
                <tbody>
                  ${chunk
                    .map(
                      (row) =>
                        `<tr>${extras
                          .map((column) => `<td>${escapeHtml(String(row[column.key] ?? ''))}</td>`)
                          .join('')}</tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
              <footer>操作员打印，仅限内部存档使用</footer>
            </section>`);
        }
      });

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>人员花名册</title>
        <style>
          body { font-family: "Microsoft YaHei", "SimSun", sans-serif; margin: 0; }
          .page { padding: 16mm 12mm; page-break-after: always; }
          h1 { font-size: 18px; text-align: center; margin: 6px 0; }
          .org { text-align: center; font-size: 13px; color: #444; }
          .meta { font-size: 11px; color: #555; margin-bottom: 8px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th, td { border: 1px solid #888; padding: 3px 4px; text-align: left; }
          th { background: #f0f2f5; }
          footer { margin-top: 8px; font-size: 10px; color: #777; }
          @page { size: A4 portrait; margin: 8mm; }
        </style></head><body>${pages.join('')}</body></html>`;

      const win = window.open('', '_blank', 'width=900,height=700');
      if (!win) {
        message.warning('浏览器拦截了打印窗口，请允许弹出窗口后重试');
        return;
      }
      win.document.write(html);
      win.document.close();
      win.focus();
      window.setTimeout(() => win.print(), 300);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '生成打印版式失败');
    }
  };

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar report-toolbar">
          <span className="card-toolbar-label">人员花名册</span>
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} placeholder="全部权限部门" />
          <Tooltip title="默认排除 ST_Person.Is_Del = 1 的注销人员">
            <span className="report-switch">
              <Switch size="small" checked={includeDeleted} onChange={(value) => {
                setPage(1);
                setIncludeDeleted(value);
              }} />
              含注销
            </span>
          </Tooltip>
          <Tooltip title="只看已发卡人员；关闭时「有人员无卡」的人也会出现，卡号为空">
            <span className="report-switch">
              <Switch size="small" checked={onlyWithCard} onChange={(value) => {
                setPage(1);
                setOnlyWithCard(value);
              }} />
              仅有卡人员
            </span>
          </Tooltip>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 200 }}
            placeholder="编号 / 姓名 / 卡号"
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
          <QueryButton loading={loading} onClick={load} />
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button icon={<PrinterOutlined />} onClick={print} disabled={!result || result.rows.length === 0}>
            打印
          </Button>
          <ExportButton
            allowed={has('card:report:roster:export')}
            exporting={exportAction.state.exporting}
            progress={exportAction.state.progress}
            onClick={() => exportAction.run(() => exportRoster(query), '人员花名册')}
          />
          <span className="report-sensitive">含敏感信息，请勿外传</span>
        </div>

        <ReportNotes
          notes={[
            '默认列与排序（Dept_No、Person_No）与 CS 一致；证件号与手机号需在列设置中显式打开。',
            ...(result?.notes ?? []),
          ]}
        />

        {result ? (
          <ReportMetaBar
            generatedAt={result.generatedAt}
            extra={<span className="card-muted">共 {total} 人，本页 {result.rows.length} 人</span>}
          />
        ) : null}

        <ReportTable
          columns={result?.columns ?? []}
          rows={result?.rows ?? []}
          loading={loading}
          renderers={renderers}
          rowKey={(row, index) => String(row.personId ?? row.personNo ?? index)}
          rowClassName={(row) => (Number(row.isDel ?? 0) === 1 ? 'report-row-deleted' : '')}
          footer={
            total > PAGE_SIZE ? (
              <div className="report-pager">
                <span className="card-muted">
                  每页 {PAGE_SIZE} 人，共 {total} 人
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
                </Space>
              </div>
            ) : null
          }
        />

        {result && result.rows.length === 0 && !loading ? (
          <Alert type="info" showIcon message="没有符合条件的人员" style={{ marginTop: 12 }} />
        ) : null}
      </section>

      <Modal
        open={Boolean(preview)}
        title={preview ? `${preview.name || ''} 的照片二维码` : '照片二维码'}
        footer={null}
        onCancel={() => setPreview(null)}
        width={360}
      >
        {preview ? <img src={preview.url} alt="照片二维码" style={{ width: '100%' }} /> : null}
        <p className="card-muted" style={{ marginBottom: 0 }}>
          二维码存 ST_PersonPhoto.img_qr_code；本报表只读，不提供补生成（见设计文档 Q10）。
        </p>
      </Modal>
    </div>
  );
}

/* ---------------- 二维码缩略图 ---------------- */

const qrCache = new Map<number, string>();

function QrThumb({
  row,
  onPreview,
}: {
  row: ReportRow;
  onPreview: (value: { personId: number; name: string; url: string }) => void;
}) {
  const personId = Number(row.personId ?? 0);
  const hasQr = Number(row.hasQr ?? 0) === 1;
  const [url, setUrl] = useState<string | undefined>(() => qrCache.get(personId));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!hasQr || !personId) {
      setUrl(undefined);
      return;
    }
    const cached = qrCache.get(personId);
    if (cached) {
      setUrl(cached);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchRosterQrImage(personId)
      .then((value) => {
        qrCache.set(personId, value);
        if (!cancelled) setUrl(value);
      })
      .catch(() => {
        if (!cancelled) setUrl(undefined);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasQr, personId]);

  if (!hasQr || !personId) return <span className="report-qr-empty">未生成</span>;
  if (loading && !url) return <span className="report-qr-empty">加载中…</span>;
  if (!url) return <span className="report-qr-empty">未生成</span>;
  return (
    <img
      className="report-qr-thumb"
      src={url}
      alt="照片二维码"
      onClick={() => onPreview({ personId, name: String(row.personName ?? ''), url })}
    />
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
