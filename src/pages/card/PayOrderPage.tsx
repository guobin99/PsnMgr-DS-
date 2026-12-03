import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import {
  addPayOrderNote,
  exportPayOrders,
  fetchPayOrder,
  fetchPayOrderSummary,
  fetchPayOrders,
} from '@/services/cardFund';
import type {
  CardPayOrderDetail,
  CardPayOrderQuery,
  CardPayOrderRow,
  CardPayOrderSummary,
} from '@/types/cardFund';
import { formatDateTime } from './shared';
import { money } from './accountShared';
import { PAY_STATE_OPTIONS, noteTypeTag, payStateTag } from './fundShared';
import ReadCardButton from '@/components/CardReader/ReadCardButton';

/** 查询跨度上限，与后端参数 Card.PayOrder.RangeDays 默认值一致 */
const MAX_RANGE_DAYS = 31;

/**
 * 支付订单与日志：只读 XF_PayRecord 与 XF_PayRecordTemp（UNION ALL 后按订单号去重，正式表优先）。
 * BS 不改写 Pay_state；人工对账结果追加写入 BS_PayOrderNote，同一订单可多次标记，以最新一条为准。
 */
export default function PayOrderPage() {
  const { message } = App.useApp();
  const { has } = usePermission();

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs(), dayjs()]);
  const [cardNo, setCardNo] = useState('');
  const [orderId, setOrderId] = useState('');
  const [keyword, setKeyword] = useState('');
  const [payState, setPayState] = useState<number | undefined>();
  const [payType, setPayType] = useState('');

  const [rows, setRows] = useState<CardPayOrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [summary, setSummary] = useState<CardPayOrderSummary | null>(null);
  const [exporting, setExporting] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<CardPayOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  const buildQuery = useCallback(
    (): CardPayOrderQuery => ({
      dateFrom: range[0].format('YYYY-MM-DD'),
      dateTo: range[1].format('YYYY-MM-DD'),
      cardNo: cardNo.trim() || undefined,
      orderId: orderId.trim() || undefined,
      keyword: keyword.trim() || undefined,
      payState,
      payType: payType.trim() || undefined,
    }),
    [range, cardNo, orderId, keyword, payState, payType],
  );

  const load = useCallback(() => {
    setLoading(true);
    fetchPayOrders({ ...buildQuery(), page, pageSize })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
      })
      .catch((error) => {
        setRows([]);
        setTotal(0);
        message.error(error instanceof Error ? error.message : '读取订单失败');
      })
      .finally(() => setLoading(false));
  }, [buildQuery, page, pageSize, message]);

  const loadSummary = useCallback(() => {
    fetchPayOrderSummary({ dateFrom: range[0].format('YYYY-MM-DD'), dateTo: range[1].format('YYYY-MM-DD') })
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleRangeChange = (values: [Dayjs | null, Dayjs | null] | null) => {
    if (!values || !values[0] || !values[1]) return;
    const days = values[1].startOf('day').diff(values[0].startOf('day'), 'day') + 1;
    if (days > MAX_RANGE_DAYS) {
      message.warning(`查询时间跨度不能超过 ${MAX_RANGE_DAYS} 天`);
      return;
    }
    setPage(1);
    setRange([values[0], values[1]]);
  };

  const openDetail = async (record: CardPayOrderRow) => {
    setDetailOpen(true);
    setDetail(null);
    setNoteText('');
    setDetailLoading(true);
    try {
      setDetail(await fetchPayOrder(record.idKey, record.source));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取订单详情失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detail) return;
    const current = detail.order;
    try {
      setDetail(await fetchPayOrder(current.idKey, current.source));
    } catch {
      /* 保持原详情 */
    }
  };

  const submitNote = async (noteType: string) => {
    if (!detail) return;
    setNoteSaving(true);
    try {
      await addPayOrderNote(
        detail.order.idKey,
        { NoteType: noteType, NoteText: noteText.trim() || undefined },
        detail.order.source,
      );
      message.success('对账标记已追加');
      setNoteText('');
      await refreshDetail();
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '标记失败');
    } finally {
      setNoteSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportPayOrders(buildQuery());
      message.success('已开始导出');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  /** 人工标记规则：0 不标记；1 只能已核对；2 不能已补记；3 三种都允许 */
  const noteAllowed = (type: string): boolean => {
    const state = detail?.order.payState ?? 0;
    if (state === 0) return false;
    if (state === 1) return type === 'CHECKED';
    if (state === 2) return type !== 'REPOSTED';
    return true;
  };

  const columns: ColumnsType<CardPayOrderRow> = [
    {
      title: '订单号',
      dataIndex: 'orderId',
      key: 'orderId',
      width: 200,
      render: (value: string | null) => value || '-',
    },
    { title: '卡号', dataIndex: 'cardNo', key: 'cardNo', width: 130, render: (value: string | null) => value || '-' },
    {
      title: '人员',
      key: 'person',
      width: 140,
      render: (_, record) => (record.personName ? `${record.personName}（${record.personNo ?? '-'}）` : '-'),
    },
    {
      title: '金额',
      dataIndex: 'consumeFund',
      key: 'consumeFund',
      width: 110,
      align: 'right',
      render: (value: number | null) => `¥${money(value)}`,
    },
    {
      title: '补贴抵扣',
      dataIndex: 'subsidyFund',
      key: 'subsidyFund',
      width: 110,
      align: 'right',
      render: (value: number | null) => `¥${money(value)}`,
    },
    { title: '支付类型', dataIndex: 'payType', key: 'payType', width: 110, render: (value: string | null) => value || '-' },
    { title: '状态', dataIndex: 'payState', key: 'payState', width: 100, render: (value: number | null) => payStateTag(value) },
    {
      title: '消费时间',
      dataIndex: 'consumeTime',
      key: 'consumeTime',
      width: 150,
      render: (value: string | null) => formatDateTime(value),
    },
    { title: '机台', dataIndex: 'mocNo', key: 'mocNo', width: 110, render: (value: string | null) => value || '-' },
    {
      title: '对账标记',
      key: 'note',
      width: 150,
      render: (_, record) =>
        record.noteType ? (
          <Space size={4}>
            {noteTypeTag(record.noteType)}
            <span className="card-muted">{record.noteUser || ''}</span>
          </Space>
        ) : (
          <span className="card-muted">未标记</span>
        ),
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 90,
      render: (value: string | null) =>
        value === 'TEMP' ? (
          <Tooltip title="尚未落入正式表的在途订单">
            <Tag color="blue">临时</Tag>
          </Tooltip>
        ) : (
          <Tag>正式</Tag>
        ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 80,
      fixed: 'right',
      render: (_, record) => (
        <Button type="link" size="small" onClick={() => openDetail(record)}>
          详情
        </Button>
      ),
    },
  ];

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar">
          <span className="card-toolbar-label">支付订单与日志</span>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            onChange={handleRangeChange}
            disabledDate={(current) =>
              Boolean(current && current.startOf('day').diff(range[0].startOf('day'), 'day') > MAX_RANGE_DAYS - 1)
            }
          />
          <Input
            allowClear
            style={{ width: 140 }}
            placeholder="卡号"
            suffix={
              <ReadCardButton
                variant="icon"
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡"
                title="刷卡带入卡号"
                onCardNoRead={(result) => {
                  if (!result.cardNo) return;
                  setPage(1);
                  setCardNo(result.cardNo);
                }}
              />
            }
            value={cardNo}
            onChange={(event) => {
              setPage(1);
              setCardNo(event.target.value);
            }}
          />
          <Input
            allowClear
            style={{ width: 180 }}
            placeholder="订单号"
            value={orderId}
            onChange={(event) => {
              setPage(1);
              setOrderId(event.target.value);
            }}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 200 }}
            placeholder="人员编号/姓名/卡号"
            value={keyword}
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
                  setPage(1);
                  setKeyword(result.cardNo);
                }}
              />
            }
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
          />
          <Select
            allowClear
            style={{ width: 120 }}
            placeholder="全部状态"
            value={payState}
            options={PAY_STATE_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setPayState(value);
            }}
          />
          <Input
            allowClear
            style={{ width: 130 }}
            placeholder="支付类型"
            value={payType}
            onChange={(event) => {
              setPage(1);
              setPayType(event.target.value);
            }}
          />
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={!has('card:payOrder:export')}
            onClick={handleExport}
          >
            导出
          </Button>
        </div>

        <Row gutter={12} style={{ marginBottom: 12 }}>
          <Col span={6}>
            <Card size="small" hoverable onClick={() => {
              setPage(1);
              setPayState(undefined);
            }}>
              <span className="fund-stat-label">订单数</span>
              <strong className="fund-stat-value">{summary?.orderCount ?? 0}</strong>
              <span className="fund-stat-hint">
                {summary ? `${summary.dateFrom} ~ ${summary.dateTo}` : '—'}
              </span>
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" hoverable onClick={() => {
              setPage(1);
              setPayState(1);
            }}>
              <span className="fund-stat-label">成功金额</span>
              <strong className="fund-stat-value">¥{money(summary?.successAmount)}</strong>
              <span className="fund-stat-hint">点击只看成功订单</span>
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" hoverable onClick={() => {
              setPage(1);
              setPayState(2);
            }}>
              <span className="fund-stat-label">失败笔数</span>
              <strong className="fund-stat-value">{summary?.failCount ?? 0}</strong>
              <span className="fund-stat-hint">点击只看失败订单</span>
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" hoverable onClick={() => {
              setPage(1);
              setPayState(3);
            }}>
              <span className="fund-stat-label">待对账笔数</span>
              <strong className="fund-stat-value">{summary?.timeoutCount ?? 0}</strong>
              <span className="fund-stat-hint">点击只看待对账订单</span>
            </Card>
          </Col>
        </Row>

        {summary && summary.timeoutCount > 0 ? (
          <Alert
            style={{ marginBottom: 12 }}
            type="warning"
            showIcon
            message={`当前区间有 ${summary.timeoutCount} 笔订单待对账`}
            description="状态 3 表示请求已发出但支付平台未返回，需逐笔在商户后台核查后标记「已核对」「已补记」或「疑似丢单」。"
          />
        ) : null}

        <Table
          rowKey={(record) => `${record.source ?? 'REC'}-${record.idKey}`}
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 1600 }}
          rowClassName={(record) => (record.payState === 3 ? 'fund-row-timeout' : '')}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100],
            showTotal: (count) => `共 ${count} 笔订单`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </section>

      <Drawer
        title={detail ? `订单 ${detail.order.orderId ?? '-'}` : '订单详情'}
        width={860}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        destroyOnClose
      >
        {detailLoading || !detail ? (
          <Card loading bordered={false} />
        ) : (
          <>
            <Descriptions size="small" bordered column={3} title="订单">
              <Descriptions.Item label="订单号" span={2}>
                {detail.order.orderId || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="状态">{payStateTag(detail.order.payState)}</Descriptions.Item>
              <Descriptions.Item label="卡号">{detail.order.cardNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="人员">
                {detail.order.personName
                  ? `${detail.order.personName}（${detail.order.personNo ?? '-'}）`
                  : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="来源">
                {detail.order.source === 'TEMP' ? '临时表（在途）' : '正式表'}
              </Descriptions.Item>
              <Descriptions.Item label="消费金额">¥{money(detail.order.consumeFund)}</Descriptions.Item>
              <Descriptions.Item label="补贴抵扣">¥{money(detail.order.subsidyFund)}</Descriptions.Item>
              <Descriptions.Item label="消费前余额">¥{money(detail.order.beforeFund)}</Descriptions.Item>
              <Descriptions.Item label="支付类型">{detail.order.payType || '-'}</Descriptions.Item>
              <Descriptions.Item label="消费时间">{formatDateTime(detail.order.consumeTime)}</Descriptions.Item>
              <Descriptions.Item label="机台">{detail.order.mocNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="子系统">{detail.order.systemNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="消费模式">{detail.order.consumeMode ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="餐别">{detail.order.repastNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="商品">{detail.order.wareId || '-'}</Descriptions.Item>
            </Descriptions>

            <Card size="small" title="回执原文" style={{ marginTop: 12 }}>
              {detail.order.recvInfo ? (
                <pre className="fund-receipt">{detail.order.recvInfo}</pre>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无回执" />
              )}
            </Card>

            <Card size="small" title="人工对账标记" style={{ marginTop: 12 }}>
              {detail.order.payState === 0 ? (
                <Alert
                  type="info"
                  showIcon
                  message="待提交支付平台的订单无需对账标记"
                  description="该订单尚未提交支付平台，状态由支付服务与终端写入，BS 不改写。"
                />
              ) : (
                <>
                  <Space style={{ marginBottom: 8 }}>
                    <Button
                      size="small"
                      type="primary"
                      loading={noteSaving}
                      disabled={!noteAllowed('CHECKED') || !has('card:payOrder:note')}
                      onClick={() => submitNote('CHECKED')}
                    >
                      已核对
                    </Button>
                    <Button
                      size="small"
                      loading={noteSaving}
                      disabled={!noteAllowed('REPOSTED') || !has('card:payOrder:note')}
                      onClick={() => submitNote('REPOSTED')}
                    >
                      已补记
                    </Button>
                    <Button
                      size="small"
                      danger
                      loading={noteSaving}
                      disabled={!noteAllowed('SUSPECT') || !has('card:payOrder:note')}
                      onClick={() => submitNote('SUSPECT')}
                    >
                      疑似丢单
                    </Button>
                    {!has('card:payOrder:note') ? (
                      <span className="card-muted">无标记权限（card:payOrder:note）</span>
                    ) : null}
                  </Space>
                  <Input.TextArea
                    rows={2}
                    maxLength={200}
                    placeholder="备注，例如平台交易号 4200001234202611301234567890"
                    value={noteText}
                    onChange={(event) => setNoteText(event.target.value)}
                  />
                  <div className="card-muted" style={{ marginTop: 4 }}>
                    成功订单只能标记「已核对」；失败订单不能标记「已补记」；标记只追加不删除，以最新一条为准。
                  </div>
                </>
              )}

              <Table
                style={{ marginTop: 12 }}
                rowKey="idKey"
                size="small"
                dataSource={detail.notes}
                pagination={false}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无标记记录" /> }}
                columns={[
                  { title: '类型', dataIndex: 'noteType', key: 'noteType', width: 110, render: (v: string | null) => noteTypeTag(v) },
                  { title: '备注', dataIndex: 'noteText', key: 'noteText', render: (v: string | null) => v || '-' },
                  { title: '状态快照', dataIndex: 'payStateSnapshot', key: 'payStateSnapshot', width: 100, render: (v: number) => payStateTag(v) },
                  { title: '操作员', dataIndex: 'opUser', key: 'opUser', width: 100, render: (v: string | null) => v || '-' },
                  { title: '时间', dataIndex: 'opTime', key: 'opTime', width: 150, render: (v: string | null) => formatDateTime(v) },
                ]}
              />
            </Card>
          </>
        )}
      </Drawer>
    </div>
  );
}
