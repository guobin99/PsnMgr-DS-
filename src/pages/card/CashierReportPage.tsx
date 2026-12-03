import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Row,
  Space,
  Statistic,
  Switch,
  Typography,
} from 'antd';
import { DownloadOutlined, FileTextOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { exportCashierReport, fetchCashierReport, fetchCashierVoucherText } from '@/services/report';
import type { CashierReport } from '@/types/report';
import { DeptScopeSelect, ReportTable, checkRangeDays, joinDeptNos } from './reportShared';

/**
 * 会计出纳报表：统计口径复用 CS 的 st_pd_AccountRep 与 st_pd_CardForegiftCharge。
 * 期初余额 = 当前卡余额合计 − 本期净额，避免与 CS 期末结转产生二次口径。
 */
export default function CashierReportPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();
  const canExport = hasAny(['card:report:cashier:export']);

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [deptNos, setDeptNos] = useState<string[]>([]);
  const [subsidyAsCash, setSubsidyAsCash] = useState(false);
  const [includeDeleted, setIncludeDeleted] = useState(false);

  const [data, setData] = useState<CashierReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherText, setVoucherText] = useState('');
  const [voucherLoading, setVoucherLoading] = useState(false);

  const buildParams = useCallback(
    () => ({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      deptNos: joinDeptNos(deptNos),
      subsidyAsCash,
      includeDeleted,
    }),
    [range, deptNos, subsidyAsCash, includeDeleted],
  );

  const load = useCallback(async () => {
    const invalid = checkRangeDays(range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD'));
    if (invalid) {
      message.warning(invalid);
      return;
    }
    setLoading(true);
    try {
      setData(await fetchCashierReport(buildParams()));
    } catch (error) {
      setData(null);
      message.error(error instanceof Error ? error.message : '读取会计出纳报表失败');
    } finally {
      setLoading(false);
    }
  }, [buildParams, message, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const openVoucher = async () => {
    setVoucherOpen(true);
    setVoucherLoading(true);
    try {
      const result = await fetchCashierVoucherText({
        from: range[0].format('YYYY-MM-DD'),
        to: range[1].format('YYYY-MM-DD'),
        subsidyAsCash,
      });
      setVoucherText(result.text);
    } catch (error) {
      setVoucherText('');
      message.error(error instanceof Error ? error.message : '生成凭证摘要失败');
    } finally {
      setVoucherLoading(false);
    }
  };

  const copyVoucher = async () => {
    if (!voucherText) return;
    try {
      await navigator.clipboard.writeText(voucherText);
      message.success('凭证摘要已复制');
    } catch {
      message.warning('浏览器不允许自动复制，请手动选中复制');
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      await exportCashierReport(buildParams());
      message.success('导出已开始');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const cards = data?.cards;

  return (
    <div className="system-workspace system-page-single">
      <Card size="small" className="filter-card">
        <Space wrap size={10}>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            onChange={(values) => {
              if (values?.[0] && values[1]) setRange([values[0], values[1]]);
            }}
          />
          <DeptScopeSelect value={deptNos} onChange={setDeptNos} />
          <Space size={6}>
            <Typography.Text type="secondary">补贴计入现金</Typography.Text>
            <Switch checked={subsidyAsCash} onChange={setSubsidyAsCash} size="small" />
          </Space>
          <Checkbox checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)}>
            含已注销人员
          </Checkbox>
          <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={load}>
            刷新
          </Button>
          <Button icon={<FileTextOutlined />} onClick={openVoucher}>
            凭证摘要
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} disabled={!canExport} onClick={doExport}>
            导出
          </Button>
        </Space>
      </Card>

      <Row gutter={12} style={{ marginBottom: 12 }}>
        <Col span={5}>
          <Card size="small">
            <Statistic title="期初余额" value={cards?.opening ?? '0.00'} prefix="¥" />
          </Card>
        </Col>
        <Col span={5}>
          <Card size="small">
            <Statistic title="本期收入" value={cards?.income ?? '0.00'} prefix="¥" valueStyle={{ color: '#cf1322' }} />
          </Card>
        </Col>
        <Col span={5}>
          <Card size="small">
            <Statistic title="本期支出" value={cards?.expense ?? '0.00'} prefix="¥" valueStyle={{ color: '#389e0d' }} />
          </Card>
        </Col>
        <Col span={5}>
          <Card size="small">
            <Statistic title="现金净额" value={cards?.net ?? '0.00'} prefix="¥" />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="期末余额" value={cards?.closing ?? '0.00'} prefix="¥" />
          </Card>
        </Col>
      </Row>

      {data?.scope && !data.scope.all ? (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message={`当前仅统计已授权的 ${data.scope.deptCount} 个部门`}
          description="数据范围由「部门权限」决定（ST_DeptRight.Check_State = 0）。需要全公司口径请由管理员在部门权限中补齐授权。"
        />
      ) : null}

      <Card
        size="small"
        title="收支汇总"
        extra={
          <Typography.Text type="secondary">
            期间 {data?.from ?? '-'} 至 {data?.to ?? '-'}
            {data?.subsidyAsCash ? '，补贴已计入现金收入' : '，补贴不计入现金'}
          </Typography.Text>
        }
        style={{ marginBottom: 12 }}
      >
        <ReportTable result={data?.table ?? null} loading={loading} pageSize={0} emptyText="所选期间没有收支业务" />
      </Card>

      <Card
        size="small"
        title="押金与卡费（按帐户类别）"
        extra={<Typography.Text type="secondary">应收取帐户类别参数，实收取本期间的开卡收费流水</Typography.Text>}
      >
        <ReportTable result={data?.foregift ?? null} loading={loading} pageSize={0} emptyText="没有帐户类别收费参数" />
      </Card>

      <Drawer
        title="会计凭证摘要"
        width={560}
        open={voucherOpen}
        onClose={() => setVoucherOpen(false)}
        extra={
          <Button size="small" type="primary" onClick={copyVoucher} disabled={!voucherText}>
            复制
          </Button>
        }
      >
        <Descriptions size="small" column={1} style={{ marginBottom: 12 }}>
          <Descriptions.Item label="记账期间">
            {range[0].format('YYYY-MM-DD')} 至 {range[1].format('YYYY-MM-DD')}
          </Descriptions.Item>
          <Descriptions.Item label="补贴口径">{subsidyAsCash ? '计入现金收入' : '不计入现金'}</Descriptions.Item>
        </Descriptions>
        <Card size="small" loading={voucherLoading} bordered={false}>
          <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
            {voucherText || '暂无摘要'}
          </Typography.Paragraph>
        </Card>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          摘要文本由后端按 st_pd_AccountRep 口径拼装，复制后可直接粘贴到财务系统凭证正文。
        </Typography.Text>
      </Drawer>
    </div>
  );
}
