import { useCallback, useEffect, useMemo, useState } from 'react';
import { App, Button, Card, DatePicker, Descriptions, Drawer, Input, InputNumber, Select, Space, Statistic, Table, Tabs, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ProfileOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import ReadCardButton from '@/components/CardReader/ReadCardButton';
import type { ConsumeFlowDetailRow, ConsumeFlowRow, ConsumeFlowSummary, ConsumeTraceRow } from '@/types/consume-biz';
import {
  exportConsumeRecords,
  fetchConsumeDetail,
  fetchConsumeRecords,
  fetchConsumeSummary,
  fetchConsumeTraces,
} from '@/services/consume-biz';
import { fetchConsumeModeOptions } from '@/services/consume';
import {
  CONSUME_MODE_LABEL,
  ConsumeDeptSelect,
  ConsumeEmpty,
  ConsumePageHeader,
  formatTime,
  intText,
  money,
  consumeModeText,
} from '../shared';

/**
 * 900221 消费流水。
 *
 * 全程只读：任何更正都走纠错（900222）或冲正（900225），本页不出现写操作。
 * 汇总条由后端按同一 where 计算，保证与列表口径一致；流水的“来源”看 BS_Biz_Type，
 * Data_Type 按 CS 权威语义（uSession.pas / uCorrectConsume.pas / uSFConsumeRpt.pas）：
 * 0正常消费 / 1手工补消费 / 2硬件纠错 / 3软件纠错 / 4纠错后消费 / 5假写卡 / 7未结算时长。
 * 业务来源（纠错冲销/补录/导入/冲正）单独看 BS_Biz_Type 的“来源”列，不与 Data_Type 混用。
 */
const DATA_TYPE_LABEL: Record<number, string> = {
  0: '正常消费',
  1: '手工补消费',
  2: '硬件纠错',
  3: '软件纠错',
  4: '纠错后消费',
  5: '假写卡',
  7: '未结算时长',
};

const BIZ_TYPE_LABEL: Record<number, string> = {
  1: '纠错冲销',
  2: '补录',
  3: '导入',
  4: '冲正',
};

function dataTypeTag(value?: number | null) {
  const code = value ?? 0;
  // 纠错类(2硬件/3软件)红、补消费类(1手工补/4纠错后)蓝、假写卡(5)橙、未结算时长(7)紫、正常(0)灰
  const color = code === 0 ? 'default'
    : code === 2 || code === 3 ? 'red'
    : code === 1 || code === 4 ? 'blue'
    : code === 5 ? 'orange'
    : code === 7 ? 'purple'
    : 'orange';
  return <Tag color={color}>{DATA_TYPE_LABEL[code] ?? `类型${code}`}</Tag>;
}

function bizTypeTag(value?: number | null) {
  if (value === null || value === undefined) return <Tag>终端写入</Tag>;
  return <Tag color="purple">{BIZ_TYPE_LABEL[value] ?? `来源${value}`}</Tag>;
}

type Filters = {
  range: [Dayjs, Dayjs] | null;
  timeMode: 'consume' | 'download';
  keyword: string;
  deptId: number | null;
  deptNo: string | undefined;
  mocNo: string;
  repastNo: string;
  consumeMode?: number;
  dataType?: number;
  bizType?: number;
  fundFrom?: number;
  fundTo?: number;
};

function defaultFilters(): Filters {
  return {
    range: [dayjs().startOf('day'), dayjs().endOf('day')],
    timeMode: 'consume',
    keyword: '',
    deptId: null,
    deptNo: undefined,
    mocNo: '',
    repastNo: '',
  };
}

export default function ConsumeRecordsPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const canExport = has('consume:record:export');

  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [rows, setRows] = useState<ConsumeFlowRow[]>([]);
  const [summary, setSummary] = useState<ConsumeFlowSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  // 消费模式选项与文案取自系统参数 MODE_SF
  const [modeOptions, setModeOptions] = useState<Array<{ value: number; label: string }>>([]);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<ConsumeFlowRow | null>(null);
  const [details, setDetails] = useState<ConsumeFlowDetailRow[]>([]);
  const [traces, setTraces] = useState<ConsumeTraceRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const query = useMemo(
    () => ({
      beginTime: filters.range?.[0]?.format('YYYY-MM-DD HH:mm:ss'),
      endTime: filters.range?.[1]?.format('YYYY-MM-DD HH:mm:ss'),
      timeMode: filters.timeMode,
      keyword: filters.keyword.trim() || undefined,
      deptNo: filters.deptNo,
      mocNo: filters.mocNo.trim() || undefined,
      repastNo: filters.repastNo.trim() || undefined,
      consumeMode: filters.consumeMode,
      dataType: filters.dataType,
      bizType: filters.bizType,
      fundFrom: filters.fundFrom,
      fundTo: filters.fundTo,
    }),
    [filters],
  );

  const load = useCallback(
    async (nextPage = page, nextSize = pageSize) => {
      if (!query.beginTime || !query.endTime) {
        message.warning('请先选择时间范围');
        return;
      }
      setLoading(true);
      try {
        const [list, sum] = await Promise.all([
          fetchConsumeRecords({ ...query, page: nextPage, pageSize: nextSize }),
          fetchConsumeSummary(query),
        ]);
        setRows(list.items ?? []);
        setTotal(list.total ?? 0);
        setSummary(sum);
        setPage(list.page ?? nextPage);
        setPageSize(list.pageSize ?? nextSize);
      } catch (error) {
        message.error((error as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [message, page, pageSize, query],
  );

  useEffect(() => {
    void load(1, pageSize);
    // 首次进入与筛选条件变化时回到第一页
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    fetchConsumeModeOptions()
      .then((result) => setModeOptions(result.options ?? []))
      .catch(() => setModeOptions([]));
  }, []);

  const modeLabel = useCallback(
    (value?: number | null) => modeOptions.find((item) => item.value === Number(value))?.label ?? consumeModeText(value),
    [modeOptions],
  );

  const openDetail = async (row: ConsumeFlowRow) => {
    setDetailRow(row);
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const [head, traceResult] = await Promise.all([fetchConsumeDetail(row.idKey), fetchConsumeTraces(row.idKey)]);
      setDetails(head.details ?? []);
      setTraces(traceResult.items ?? []);
    } catch (error) {
      message.error((error as Error).message);
      setDetails([]);
      setTraces([]);
    } finally {
      setDetailLoading(false);
    }
  };

  const onExport = async () => {
    setExporting(true);
    try {
      await exportConsumeRecords(query);
      message.success('导出完成，已开始下载');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const columns: ColumnsType<ConsumeFlowRow> = [
    { title: '流水号', dataIndex: 'idKey', width: 100, fixed: 'left' },
    {
      title: '消费时间',
      dataIndex: 'consumeTime',
      width: 160,
      render: (value: string) => formatTime(value),
    },
    {
      title: '人员',
      width: 160,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <span>{row.personName ?? '-'}</span>
          <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>
            {row.personNo ?? '-'} / {row.deptName ?? '未分配部门'}
          </span>
        </Space>
      ),
    },
    { title: '机号', dataIndex: 'mocNo', width: 100 },
    {
      title: '餐别',
      width: 110,
      render: (_, row) => row.repastName ?? row.repastNo ?? '-',
    },
    {
      title: '模式',
      width: 80,
      render: (_, row) => <Tag>{modeLabel(row.consumeMode)}</Tag>,
    },
    {
      title: '金额',
      dataIndex: 'consumeFund',
      width: 110,
      align: 'right',
      render: (value: number) => (
        <span style={{ color: value < 0 ? '#cf1322' : value > 0 ? '#3f8600' : undefined }}>{money(value)}</span>
      ),
    },
    {
      title: '卡余额',
      dataIndex: 'cardBalance',
      width: 110,
      align: 'right',
      render: (value: number) => money(value),
    },
    { title: '类型', dataIndex: 'dataType', width: 110, render: (value: number) => dataTypeTag(value) },
    { title: '来源', dataIndex: 'bizType', width: 100, render: (value: number | null) => bizTypeTag(value) },
    { title: '操作员', dataIndex: 'opUser', width: 100, render: (value?: string | null) => value || '-' },
    {
      title: '操作',
      width: 90,
      fixed: 'right',
      render: (_, row) => (
        <Button type="link" size="small" icon={<ProfileOutlined />} onClick={() => void openDetail(row)}>
          明细
        </Button>
      ),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <ConsumePageHeader
        title="消费流水"
        description={
          '查询终端与 BS 写入的全部消费流水：按时间、人员、机号、餐别、金额与类型过滤\n' +
          '流水只读；“类型”列为 CS 权威语义（1手工补消费/2硬件纠错/3软件纠错/4纠错后消费/5假写卡/7未结算时长），“来源”列区分 BS 业务（补录/导入/冲正），终端写入的来源为空'
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              disabled={!canExport}
              loading={exporting}
              onClick={() => void onExport()}
            >
              导出
            </Button>
          </Space>
        }
      />

      <Card className="filter-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={10}>
          <DatePicker.RangePicker
            showTime
            allowClear={false}
            style={{ width: 360 }}
            value={filters.range}
            onChange={(value) => setFilters((prev) => ({ ...prev, range: value as [Dayjs, Dayjs] | null }))}
          />
          <Select
            style={{ width: 130 }}
            value={filters.timeMode}
            onChange={(value) => setFilters((prev) => ({ ...prev, timeMode: value }))}
            options={[
              { value: 'consume', label: '按消费时间' },
              { value: 'download', label: '按上传时间' },
            ]}
          />
          <Input
            allowClear
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder="工号 / 姓名 / 卡号"
            value={filters.keyword}
            onChange={(event) => setFilters((prev) => ({ ...prev, keyword: event.target.value }))}
            onPressEnter={() => void load(1)}
            suffix={
              <ReadCardButton
                variant="icon"
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡"
                title="用本机读卡器读取卡号后自动填入查询条件"
                onCardNoRead={(result) => {
                  if (!result.cardNo) return;
                  // 只改关键词：下面的 useEffect([query]) 会自动按新卡号重新查询，避免旧闭包重复请求
                  setFilters((prev) => ({ ...prev, keyword: result.cardNo }));
                }}
              />
            }
          />
          <ConsumeDeptSelect
            value={filters.deptId}
            onChange={(deptId, deptNo) => setFilters((prev) => ({ ...prev, deptId, deptNo }))}
          />
          <Input
            allowClear
            style={{ width: 120 }}
            placeholder="机号"
            value={filters.mocNo}
            onChange={(event) => setFilters((prev) => ({ ...prev, mocNo: event.target.value }))}
          />
          <Input
            allowClear
            style={{ width: 120 }}
            placeholder="餐别编号"
            value={filters.repastNo}
            onChange={(event) => setFilters((prev) => ({ ...prev, repastNo: event.target.value }))}
          />
          <Select
            allowClear
            style={{ width: 110 }}
            placeholder="消费模式"
            value={filters.consumeMode}
            onChange={(value) => setFilters((prev) => ({ ...prev, consumeMode: value }))}
            options={modeOptions.length > 0
              ? modeOptions
              : Object.entries(CONSUME_MODE_LABEL).map(([value, label]) => ({ value: Number(value), label }))}
          />
          <Select
            allowClear
            style={{ width: 130 }}
            placeholder="数据类型"
            value={filters.dataType}
            onChange={(value) => setFilters((prev) => ({ ...prev, dataType: value }))}
            options={Object.entries(DATA_TYPE_LABEL).map(([value, label]) => ({ value: Number(value), label }))}
          />
          <Select
            allowClear
            style={{ width: 120 }}
            placeholder="来源"
            value={filters.bizType}
            onChange={(value) => setFilters((prev) => ({ ...prev, bizType: value }))}
            options={Object.entries(BIZ_TYPE_LABEL).map(([value, label]) => ({ value: Number(value), label }))}
          />
          <InputNumber
            style={{ width: 100 }}
            placeholder="金额≥"
            min={0}
            value={filters.fundFrom}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundFrom: value ?? undefined }))}
          />
          <InputNumber
            style={{ width: 100 }}
            placeholder="金额≤"
            min={0}
            value={filters.fundTo}
            onChange={(value) => setFilters((prev) => ({ ...prev, fundTo: value ?? undefined }))}
          />
          <Button type="primary" icon={<SearchOutlined />} onClick={() => void load(1)} loading={loading}>
            查询
          </Button>
          <Button onClick={() => setFilters(defaultFilters())}>重置</Button>
        </Space>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <div className="consume-summary">
          <Statistic title="笔数" value={summary?.total ?? 0} />
          <Statistic title="正数合计" value={money(summary?.positiveFund ?? 0)} />
          <Statistic title="负数合计" value={money(summary?.negativeFund ?? 0)} />
          <Statistic title="净额" value={money(summary?.netFund ?? 0)} />
          <Statistic title="涉及人数" value={intText(summary?.personCount ?? 0)} />
        </div>
        <Table<ConsumeFlowRow>
          rowKey="idKey"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 1500 }}
          locale={{ emptyText: <ConsumeEmpty text="没有符合条件的流水" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [50, 100, 200],
            showTotal: (value) => `共 ${value} 笔`,
            onChange: (nextPage, nextSize) => void load(nextPage, nextSize),
          }}
        />
      </Card>

      <Drawer
        open={detailOpen}
        width={860}
        title={detailRow ? `流水 ${detailRow.idKey} · ${detailRow.personName ?? '-'}` : '流水明细'}
        onClose={() => setDetailOpen(false)}
        destroyOnHidden
      >
        {detailRow ? (
          <>
            <Descriptions size="small" column={3} bordered>
              <Descriptions.Item label="消费时间">{formatTime(detailRow.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="机号">{detailRow.mocNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="餐别">{detailRow.repastName ?? detailRow.repastNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="消费金额">{money(detailRow.consumeFund)}</Descriptions.Item>
              <Descriptions.Item label="卡余额">{money(detailRow.cardBalance)}</Descriptions.Item>
              <Descriptions.Item label="小账户">{money(detailRow.smallAccount ?? 0)}</Descriptions.Item>
              <Descriptions.Item label="消费模式">{modeLabel(detailRow.consumeMode)}</Descriptions.Item>
              <Descriptions.Item label="份数/时长">
                {detailRow.consumeCopy ?? '-'} / {detailRow.consumeTimeLen ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="类型">{dataTypeTag(detailRow.dataType)}</Descriptions.Item>
              <Descriptions.Item label="来源">{bizTypeTag(detailRow.bizType)}</Descriptions.Item>
              <Descriptions.Item label="批次号">{detailRow.batchNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="操作员">{detailRow.opUser ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="备注" span={3}>
                {detailRow.remark ?? '-'}
              </Descriptions.Item>
            </Descriptions>
            <Tabs
              style={{ marginTop: 12 }}
              items={[
                {
                  key: 'details',
                  label: `消费明细（${details.length}）`,
                  children: (
                    <Table<ConsumeFlowDetailRow>
                      rowKey="detailId"
                      size="small"
                      loading={detailLoading}
                      dataSource={details}
                      pagination={false}
                      locale={{ emptyText: <ConsumeEmpty text="该笔流水没有菜品消费（主表无菜品且无子表明细）" /> }}
                      columns={[
                        { title: '商品编号', dataIndex: 'wareNo', width: 120 },
                        { title: '名称', dataIndex: 'wareName' },
                        { title: '份数', dataIndex: 'wareCopies', width: 80, align: 'right' },
                        { title: '单价', dataIndex: 'warePrice', width: 100, align: 'right', render: (v: number) => money(v) },
                        { title: '金额', dataIndex: 'wareFunds', width: 100, align: 'right', render: (v: number) => money(v) },
                        {
                          title: '来源',
                          dataIndex: 'rowType',
                          width: 100,
                          render: (v?: number | null) => <Tag>{v === 2 ? 'BS 补录' : v === -1 ? '主表菜品' : '终端'}</Tag>,
                        },
                      ]}
                    />
                  ),
                },
                {
                  key: 'traces',
                  label: `处理留痕（${traces.length}）`,
                  children: traces.length === 0 ? (
                    <ConsumeEmpty text="该笔流水没有 BS 处理记录（终端原始流水）" />
                  ) : (
                    <Table<ConsumeTraceRow>
                      rowKey="logId"
                      size="small"
                      loading={detailLoading}
                      dataSource={traces}
                      pagination={false}
                      columns={[
                        { title: '时间', dataIndex: 'opTime', width: 160, render: (v: string) => formatTime(v) },
                        { title: '动作', dataIndex: 'remark', width: 160 },
                        { title: '操作员', dataIndex: 'operatorNo', width: 100 },
                        { title: 'Trace', dataIndex: 'traceId', width: 140 },
                        {
                          title: '余额变动',
                          dataIndex: 'fundDelta',
                          width: 110,
                          align: 'right',
                          render: (v?: number | null) => (v === null || v === undefined ? '-' : money(v)),
                        },
                        {
                          title: '结果',
                          dataIndex: 'result',
                          width: 90,
                          render: (v: number) => (v === 1 ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>),
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </>
        ) : null}
      </Drawer>
    </div>
  );
}
