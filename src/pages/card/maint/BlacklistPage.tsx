import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DeleteOutlined, DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import type { BlacklistItem, CardLookup } from '@/types/systemConfig';
import {
  addBlacklist,
  exportBlacklist,
  fetchBlacklist,
  importBlacklist,
  lookupCard,
  releaseBlacklist,
} from '@/services/systemConfig';
import { saveExport } from '@/services/cardMaint';
import { DomainTip, MaintPageHeader, formatTime, intText } from './maintShared';

/** 导入预览行：先全量校验再提交，重复行跳过而不覆盖（文档 7.3） */
interface ImportRow {
  cardNo: string;
  personId?: number;
  reason?: string;
  status: 'ok' | 'duplicate' | 'error';
  message?: string;
}

const COMMON_REASONS = ['欠费停用', '违规使用', '挂失补卡', '离职未销户', '安全排查', '其它（手工填写）'];

export default function CardBlacklistPage() {
  const { message, modal } = App.useApp();
  const { has } = usePermission();
  const canEdit = has('card:blacklist:edit');

  const [rows, setRows] = useState<BlacklistItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [stateFilter, setStateFilter] = useState<'all' | 'pending' | 'synced'>('all');

  const [cardNo, setCardNo] = useState('');
  const [personName, setPersonName] = useState('');
  const [reasonFilter, setReasonFilter] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [addForm] = Form.useForm();
  const [lookup, setLookup] = useState<CardLookup | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<ImportRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [detail, setDetail] = useState<BlacklistItem | null>(null);

  const query = useMemo(() => {
    const params: Record<string, unknown> = { page, pageSize };
    if (cardNo.trim()) params.cardNo = cardNo.trim();
    if (personName.trim()) params.personName = personName.trim();
    if (stateFilter === 'synced') params.source = 'system';
    return params;
  }, [page, pageSize, cardNo, personName, stateFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBlacklist(query);
      let items = result.items;
      // 未下发：Del_Sign=0；已下发：Del_Sign=1（文档 Q03 的默认语义）
      if (stateFilter === 'pending') items = items.filter((item) => !item.delSign);
      if (stateFilter === 'synced') items = items.filter((item) => item.delSign);
      if (reasonFilter.trim()) items = items.filter((item) => (item.remark ?? '').includes(reasonFilter.trim()));
      setRows(items);
      setTotal(stateFilter === 'all' && !reasonFilter.trim() ? result.total : items.length);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载黑名单失败');
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [query, stateFilter, reasonFilter, message]);

  useEffect(() => {
    void load();
  }, [load]);

  const doLookup = async (value: string) => {
    const no = value.trim();
    if (!no) {
      setLookup(null);
      return;
    }
    setLookupLoading(true);
    try {
      setLookup(await lookupCard(no));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '查询卡号失败');
    } finally {
      setLookupLoading(false);
    }
  };

  const submitAdd = async () => {
    const values = await addForm.validateFields();
    setSaving(true);
    try {
      const result = await addBlacklist({
        Card_No: values.Card_No.trim(),
        Person_ID: lookup?.personId ?? undefined,
        Reason: values.Reason,
        SyncNow: values.SyncNow !== false,
        Del_Sign: values.SyncNow !== false,
      });
      message.success(
        result.syncTaskCreated
          ? '已加入黑名单，并已提交名单下发'
          : '已加入黑名单（未下发，终端可能尚未拦截）',
      );
      setAddOpen(false);
      addForm.resetFields();
      setLookup(null);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加入黑名单失败');
    } finally {
      setSaving(false);
    }
  };

  const doRelease = (row: BlacklistItem) => {
    modal.confirm({
      title: '释放黑名单记录',
      width: 520,
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <div>卡号：<b>{row.cardNo}</b>{row.personName ? `（${row.personName}）` : ''}</div>
          <div>删除后该卡恢复可用，需下发终端才实际生效；未下发时终端仍会拦截。</div>
          {!row.releaseable ? (
            <div style={{ color: '#cf1322' }}>
              该记录为人工加入且保留期未到（可释放时间 {formatTime(row.releaseableTime)}），服务端会拒绝释放。
            </div>
          ) : null}
        </div>
      ),
      okText: '确认释放',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await releaseBlacklist(row.id, '卡务中心-黑名单页释放');
          message.success('已删除记录并提交释放下发');
          await load();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '释放失败');
        }
      },
    });
  };

  const doExport = async () => {
    try {
      const result = await exportBlacklist({
        cardNo: cardNo.trim() || undefined,
        personName: personName.trim() || undefined,
      });
      const count = saveExport(result, `blacklist-${dayjs().format('YYYYMMDDHHmmss')}.csv`);
      message.success(`已导出 ${intText(count)} 条（导出行为已写审计）`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    }
  };

  /** 导入：解析三列文本（卡号、人员编号、原因），全量校验后预览 */
  const parseImport = (text: string) => {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length > 5000) {
      message.error('单次导入上限 5000 行，请分批');
      return;
    }
    const parsed: ImportRow[] = [];
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      if (index === 0 && /卡号/.test(line)) return; // 跳过表头
      const [rawCard, rawPerson, rawReason] = line.split(/[,\t;]/).map((cell) => (cell ?? '').trim());
      const no = rawCard ?? '';
      if (!no) {
        parsed.push({ cardNo: no, reason: rawReason, status: 'error', message: '卡号为空' });
        return;
      }
      if (!/^[0-9A-Za-z]{4,12}$/.test(no)) {
        parsed.push({ cardNo: no, reason: rawReason, status: 'error', message: '卡号格式不合法（4–12 位数字或字母数字）' });
        return;
      }
      if (seen.has(no)) {
        parsed.push({ cardNo: no, reason: rawReason, status: 'duplicate', message: '文件内重复' });
        return;
      }
      seen.add(no);
      const exist = rows.find((item) => (item.cardNo ?? '').trim() === no);
      if (exist) {
        parsed.push({
          cardNo: no,
          reason: rawReason,
          status: 'duplicate',
          message: `已在黑名单，列入时间 ${formatTime(exist.delDate)}`,
        });
        return;
      }
      parsed.push({
        cardNo: no,
        personId: rawPerson && /^\d+$/.test(rawPerson) ? Number(rawPerson) : undefined,
        reason: rawReason || '批量导入',
        status: 'ok',
      });
    });
    setImportRows(parsed);
  };

  const submitImport = async () => {
    const valid = importRows.filter((item) => item.status === 'ok');
    if (valid.length === 0) {
      message.warning('没有可导入的行');
      return;
    }
    setImporting(true);
    try {
      const result = await importBlacklist(valid.map((item) => ({ cardNo: item.cardNo, reason: item.reason })));
      message.success(`新增 ${result.added} 条，跳过 ${result.skipped} 条（重复行不覆盖原有记录）`);
      setImportOpen(false);
      setImportRows([]);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const columns: ColumnsType<BlacklistItem> = [
    { title: '卡号', dataIndex: 'cardNo', width: 140, fixed: 'left' },
    { title: '人员编号', dataIndex: 'personNo', width: 120 },
    { title: '姓名', dataIndex: 'personName', width: 110 },
    { title: '部门', dataIndex: 'deptName', width: 160, ellipsis: true },
    {
      title: (
        <Tooltip title="CS 列名为 Del_Date，实为「列入黑名单的时间」，不是删除日期">
          <span>列入时间</span>
        </Tooltip>
      ),
      dataIndex: 'delDate',
      width: 160,
      render: (value?: string | null) => formatTime(value),
    },
    {
      title: (
        <Tooltip title="CS 列名为 Del_Sign，实为「是否已下发终端」：0 未下发、1 已下发（Q03 推断）">
          <span>下发状态</span>
        </Tooltip>
      ),
      dataIndex: 'delSign',
      width: 120,
      render: (value: boolean, row) => {
        if (value) return <Tag color="green">已下发</Tag>;
        const hours = row.delDate ? dayjs().diff(dayjs(row.delDate), 'hour') : 0;
        return hours >= 24 ? (
          <Tooltip title="列入超过 24 小时仍未下发，终端可能未拦截">
            <Tag color="orange" className="maint-warn-tag">
              未下发（{hours}h）
            </Tag>
          </Tooltip>
        ) : (
          <Tag>未下发</Tag>
        );
      },
    },
    { title: '原因', dataIndex: 'remark', ellipsis: true },
    {
      title: '来源',
      dataIndex: 'source',
      width: 100,
      render: (value: string) => (
        <Tag color={value === 'system' ? 'blue' : value === 'cs' ? 'default' : 'cyan'}>
          {value === 'system' ? '系统下发' : value === 'cs' ? 'CS 写入' : '人工加入'}
        </Tag>
      ),
    },
    {
      title: '操作',
      width: 160,
      fixed: 'right',
      render: (_value, row) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => setDetail(row)}>
            查看
          </Button>
          <Button size="small" type="link" danger disabled={!canEdit} onClick={() => doRelease(row)}>
            释放
          </Button>
        </Space>
      ),
    },
  ];

  const importColumns: ColumnsType<ImportRow> = [
    { title: '卡号', dataIndex: 'cardNo', width: 150 },
    {
      title: '校验',
      dataIndex: 'status',
      width: 110,
      render: (value: ImportRow['status']) =>
        value === 'ok' ? <Tag color="green">可导入</Tag> : value === 'duplicate' ? <Tag color="orange">重复跳过</Tag> : <Tag color="red">错误</Tag>,
    },
    { title: '说明', dataIndex: 'message', ellipsis: true },
    { title: '原因', dataIndex: 'reason', width: 160, ellipsis: true },
  ];

  const okCount = importRows.filter((item) => item.status === 'ok').length;
  const dupCount = importRows.filter((item) => item.status === 'duplicate').length;
  const errCount = importRows.filter((item) => item.status === 'error').length;

  return (
    <div className="maint-page">
      <MaintPageHeader
        title="黑名单管理"
        description={
          '维护卡号/人员黑名单，用于禁止消费或通行；数据落 CS 的 ST_BlackPerson，语义与 CS 完全一致。\n删除即释放：删除记录后必须下发终端，否则终端本地仍会拦截该卡。'
        }
        extra={
          <Space>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
              刷新
            </Button>
            <Button size="small" icon={<DownloadOutlined />} onClick={doExport}>
              导出
            </Button>
            <Button size="small" icon={<UploadOutlined />} disabled={!canEdit} onClick={() => setImportOpen(true)}>
              批量导入
            </Button>
            <Button size="small" type="primary" icon={<PlusOutlined />} disabled={!canEdit} onClick={() => setAddOpen(true)}>
              新增
            </Button>
          </Space>
        }
      />
      <DomainTip text="当前为卡务范围：下发状态由 BS 的下发动作维护，CS 侧操作不会更新该标记；未下发超过 24 小时的记录会标黄提示「终端可能未拦截」。" />

      <Card size="small">
        <div className="maint-toolbar">
          <Space wrap size={12}>
            <Segmented
              value={stateFilter}
              onChange={(value) => { setStateFilter(value as 'all' | 'pending' | 'synced'); setPage(1); }}
              options={[
                { value: 'all', label: '全部' },
                { value: 'pending', label: '未下发' },
                { value: 'synced', label: '已下发' },
              ]}
            />
            <Input
              allowClear
              style={{ width: 160 }}
              placeholder="卡号"
              value={cardNo}
              onChange={(event) => setCardNo(event.target.value)}
              onPressEnter={() => { setPage(1); void load(); }}
            />
            <Input
              allowClear
              style={{ width: 140 }}
              placeholder="姓名"
              value={personName}
              onChange={(event) => setPersonName(event.target.value)}
              onPressEnter={() => { setPage(1); void load(); }}
            />
            <Input
              allowClear
              style={{ width: 160 }}
              placeholder="原因关键字"
              value={reasonFilter}
              onChange={(event) => setReasonFilter(event.target.value)}
            />
            <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => { setPage(1); void load(); }}>
              查询
            </Button>
          </Space>
        </div>

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1200 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (value) => `共 ${intText(value)} 条`,
            onChange: (nextPage, nextSize) => { setPage(nextPage); setPageSize(nextSize); },
          }}
          locale={{ emptyText: <Empty description="当前条件下没有黑名单记录" /> }}
        />
      </Card>

      {/* 新增抽屉：卡号支持扫码枪录入，关联人员按卡号自动带出 */}
      <Drawer
        width={520}
        open={addOpen}
        title="加入黑名单"
        onClose={() => { setAddOpen(false); setLookup(null); }}
        extra={
          <Space>
            <Button onClick={() => { setAddOpen(false); setLookup(null); }}>取消</Button>
            <Button type="primary" loading={saving} onClick={submitAdd}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={addForm} layout="vertical" initialValues={{ SyncNow: true }}>
          <Form.Item
            name="Card_No"
            label="卡号"
            rules={[
              { required: true, message: '请输入卡号' },
              { pattern: /^[0-9A-Za-z]{4,12}$/, message: '卡号需为 4–12 位数字或字母数字' },
            ]}
            extra="支持扫码枪直接录入；允许录入未发卡的卡号"
          >
            <Input
              placeholder="扫码或手输卡号"
              onBlur={(event) => void doLookup(event.target.value)}
              onPressEnter={(event) => void doLookup((event.target as HTMLInputElement).value)}
            />
          </Form.Item>

          {lookupLoading ? <Typography.Text type="secondary">正在查询卡号…</Typography.Text> : null}
          {lookup && !lookupLoading ? (
            lookup.exists ? (
              <Alert
                type={lookup.inBlacklist ? 'warning' : 'success'}
                showIcon
                style={{ marginBottom: 16 }}
                message={
                  lookup.inBlacklist
                    ? '该卡号已在黑名单中，请勿重复加入'
                    : `已关联人员：${lookup.personName ?? ''}（${lookup.personNo ?? ''}）${lookup.deptName ? ' · ' + lookup.deptName : ''}`
                }
                description={
                  lookup.inBlacklist
                    ? '如需修改原因或重新下发，请先在列表中释放后重新加入。'
                    : `当前卡状态：${lookup.cardState ?? '-'}；有效期至 ${formatTime(lookup.validDate)}`
                }
              />
            ) : (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="该卡号未登记人员"
                description="仍可加入黑名单（仅按卡号拦截），不会联动卡状态。"
              />
            )
          ) : null}

          <Form.Item name="Reason" label="原因" rules={[{ required: true, message: '请填写加入原因' }]}>
            <Select
              showSearch
              allowClear
              placeholder="选择常用原因或直接输入"
              options={COMMON_REASONS.map((item) => ({ value: item, label: item }))}
              filterOption={(input, option) => String(option?.label ?? '').includes(input)}
            />
          </Form.Item>

          <Form.Item
            name="SyncNow"
            label="立即下发终端"
            valuePropName="checked"
            extra="不下发时终端不会拦截该卡；下发失败会保持「未下发」并在列表标黄"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Drawer>

      {/* 导入：全量校验 → 预览 → 提交 */}
      <Modal
        open={importOpen}
        title="批量导入黑名单"
        width={780}
        onCancel={() => { setImportOpen(false); setImportRows([]); }}
        footer={[
          <Button key="cancel" onClick={() => { setImportOpen(false); setImportRows([]); }}>
            取消
          </Button>,
          <Button key="submit" type="primary" loading={importing} disabled={okCount === 0} onClick={submitImport}>
            提交 {okCount} 行
          </Button>,
        ]}
      >
        {importRows.length === 0 ? (
          <>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="模板三列：卡号、人员编号（可空）、原因；支持逗号、制表符或分号分隔，单次上限 5000 行"
              description="提交时跳过重复行而不是覆盖，避免改写已有记录的列入时间。"
            />
            <Upload.Dragger
              accept=".csv,.txt"
              showUploadList={false}
              beforeUpload={(file) => {
                const reader = new FileReader();
                reader.onload = () => parseImport(String(reader.result ?? ''));
                reader.readAsText(file, 'utf-8');
                return false;
              }}
            >
              <p className="ant-upload-drag-icon">
                <UploadOutlined />
              </p>
              <p className="ant-upload-text">点击或拖拽 CSV/TXT 文件到此处</p>
              <p className="ant-upload-hint">也可以在下方直接粘贴内容</p>
            </Upload.Dragger>
            <Input.TextArea
              rows={6}
              style={{ marginTop: 12 }}
              placeholder={'卡号,人员编号,原因\n10000001,1001,欠费停用'}
              onChange={(event) => parseImport(event.target.value)}
            />
          </>
        ) : (
          <>
            <Space size={20} style={{ marginBottom: 12 }}>
              <Tag color="green">可导入 {okCount}</Tag>
              <Tag color="orange">重复跳过 {dupCount}</Tag>
              <Tag color="red">错误 {errCount}</Tag>
              <Button size="small" onClick={() => setImportRows([])}>
                重新选择文件
              </Button>
            </Space>
            <Table
              rowKey={(row) => `${row.cardNo}-${row.status}-${row.message ?? ''}`}
              size="small"
              dataSource={importRows}
              columns={importColumns}
              pagination={{ pageSize: 8 }}
              scroll={{ y: 280 }}
            />
          </>
        )}
      </Modal>

      {/* 详情抽屉 */}
      <Drawer width={460} open={Boolean(detail)} title="黑名单详情" onClose={() => setDetail(null)}>
        {detail ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Card size="small">
              <Typography.Paragraph style={{ marginBottom: 4 }}>
                <b>{detail.cardNo}</b> {detail.personName ? `（${detail.personName}）` : ''}
              </Typography.Paragraph>
              <Typography.Text type="secondary">
                人员编号：{detail.personNo || '-'} · 部门：{detail.deptName || '-'}
              </Typography.Text>
            </Card>
            <Card size="small" title="语义说明">
              <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                <code>Del_Date</code> 是「列入黑名单的时间」，不是删除日期；
                <code>Del_Sign</code> 是「是否已下发终端」（0 未下发、1 已下发），列名都带 Del，容易误读。
              </Typography.Paragraph>
              <Typography.Text>列入时间：{formatTime(detail.delDate)}</Typography.Text>
              <br />
              <Typography.Text>下发状态：{detail.delSign ? '已下发' : '未下发'}</Typography.Text>
              <br />
              <Typography.Text>可释放时间：{formatTime(detail.releaseableTime)}</Typography.Text>
            </Card>
            <Card size="small" title="操作">
              <Space>
                <Popconfirm title="确认删除并提交释放下发？" onConfirm={() => { setDetail(null); doRelease(detail); }}>
                  <Button danger icon={<DeleteOutlined />} disabled={!canEdit}>
                    释放该卡
                  </Button>
                </Popconfirm>
                <Button onClick={() => setDetail(null)}>关闭</Button>
              </Space>
            </Card>
          </Space>
        ) : null}
      </Drawer>
    </div>
  );
}
