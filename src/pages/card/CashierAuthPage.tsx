import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import { fetchCashierAuth, fetchCashierAuths, fetchCashierDevices, saveCashierAuth } from '@/services/system';
import type { CashierAuth, Device } from '@/types/system';
import ReadCardButton from '@/components/CardReader/ReadCardButton';

interface CashierForm {
  isCashier: boolean;
  cardNo: string;
  mocNos: string[];
  remark: string;
}

/**
 * 卡务中心 - 出纳授权：复用系统管理的 cashier-auths 接口。
 * 前端只用 card 域权限码，后端在两个权限码上任一命中即放行，
 * 因此不改动既有系统管理页面的授权配置。
 */
export default function CardCashierAuthPage() {
  const { message } = App.useApp();
  const { hasAny } = usePermission();

  const [rows, setRows] = useState<CashierAuth[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [onlyCashier, setOnlyCashier] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editUserNo, setEditUserNo] = useState('');
  const [editUserName, setEditUserName] = useState('');
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceSystem, setDeviceSystem] = useState<string | undefined>();
  const [form, setForm] = useState<CashierForm>({ isCashier: false, cardNo: '', mocNos: [], remark: '' });
  const [saving, setSaving] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');

  const canAssign = hasAny(['card:cashierAuth:assign', 'system:cashierAuth:assign']);

  const loadList = useCallback(() => {
    setLoading(true);
    fetchCashierAuths({ keyword: keyword.trim() || undefined, onlyCashier, page, pageSize })
      .then((result) => {
        setRows(result.items);
        setTotal(result.total);
      })
      .catch((error) => {
        setRows([]);
        setTotal(0);
        message.error(error instanceof Error ? error.message : '读取操作员列表失败');
      })
      .finally(() => setLoading(false));
  }, [keyword, onlyCashier, page, pageSize, message]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openDrawer = async (record: CashierAuth) => {
    setEditUserNo(record.userNo);
    setEditUserName(record.userName);
    setDrawerOpen(true);
    setForm({ isCashier: record.isCashier, cardNo: record.cardNo ?? '', mocNos: [], remark: '' });
    setDeviceLoading(true);
    try {
      const [detail, deviceList] = await Promise.all([fetchCashierAuth(record.userNo), fetchCashierDevices()]);
      setDevices(deviceList);
      setForm({
        isCashier: detail.isCashier,
        cardNo: detail.cardNo ?? '',
        mocNos: detail.mocNos ?? [],
        remark: detail.remark ?? '',
      });
    } catch (error) {
      setDevices([]);
      message.error(error instanceof Error ? error.message : '读取授权详情失败');
    } finally {
      setDeviceLoading(false);
    }
  };

  const systemOptions = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((device) => {
      if (device.systemNo) set.add(device.systemNo);
    });
    return Array.from(set).map((value) => ({ value, label: `${value} 子系统` }));
  }, [devices]);

  const visibleDevices = useMemo(
    () => (deviceSystem ? devices.filter((device) => device.systemNo === deviceSystem) : devices),
    [devices, deviceSystem],
  );

  const toggleAllDevices = (checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      mocNos: checked ? visibleDevices.map((device) => device.mocNo) : [],
    }));
  };

  const handleSave = async (overrideRemark?: string) => {
    if (form.isCashier) {
      if (!form.cardNo) {
        message.warning('出纳必须填写出纳卡号');
        return;
      }
      if (!/^\d{1,12}$/.test(form.cardNo)) {
        message.warning('出纳卡号必须是 1-12 位数字');
        return;
      }
      if (form.mocNos.length === 0) {
        message.warning('出纳员至少需授权一台出纳机');
        return;
      }
    }
    setSaving(true);
    try {
      await saveCashierAuth(editUserNo, {
        Is_Cashier: form.isCashier,
        Card_No: form.isCashier ? form.cardNo : '',
        Moc_Nos: form.isCashier ? form.mocNos : [],
        Remark: (overrideRemark ?? form.remark).trim() || undefined,
      });
      message.success(form.isCashier ? '出纳授权已保存' : '已取消出纳身份');
      setDrawerOpen(false);
      setReasonOpen(false);
      setReason('');
      loadList();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  /** 取消出纳属于高影响操作，要求二次确认并填写原因 */
  const handleToggleCashier = (checked: boolean) => {
    if (checked) {
      setForm((prev) => ({ ...prev, isCashier: true }));
      return;
    }
    setReason('');
    setReasonOpen(true);
  };

  const columns: ColumnsType<CashierAuth> = [
    { title: '操作员编号', dataIndex: 'userNo', key: 'userNo', width: 130 },
    { title: '姓名', dataIndex: 'userName', key: 'userName', width: 120 },
    {
      title: '是否出纳',
      dataIndex: 'isCashier',
      key: 'isCashier',
      width: 100,
      render: (value: boolean) => (value ? <Tag color="gold">出纳员</Tag> : <Tag>普通</Tag>),
    },
    { title: '出纳卡号', dataIndex: 'cardNo', key: 'cardNo', width: 150, render: (value: string | null) => value || '-' },
    { title: '授权机台数', dataIndex: 'mocCount', key: 'mocCount', width: 110, align: 'right' },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => (value === 'deleted' ? <Tag color="default">已注销</Tag> : <Tag color="green">正常</Tag>),
    },
    {
      title: '操作',
      key: 'actions',
      width: 110,
      fixed: 'right',
      render: (_, record) =>
        canAssign && record.status !== 'deleted' ? (
          <Button type="link" size="small" onClick={() => openDrawer(record)}>
            配置授权
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="system-page system-page-single">
      <section className="system-workspace">
        <div className="system-toolbar">
          <span className="card-toolbar-label">出纳授权</span>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            style={{ width: 220 }}
            placeholder="搜索编号 / 姓名"
            value={keyword}
            onChange={(event) => {
              setPage(1);
              setKeyword(event.target.value);
            }}
          />
          <Space>
            <span>仅看出纳员</span>
            <Switch
              checked={onlyCashier}
              onChange={(checked) => {
                setPage(1);
                setOnlyCashier(checked);
              }}
            />
          </Space>
          <Button icon={<ReloadOutlined />} onClick={loadList}>
            刷新
          </Button>
        </div>

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="授权对象为操作员档案（ST_UserInfo）"
          description="出纳身份写入 User_Type = 2 并绑定出纳卡与可用机台；BS 只维护授权数据，卡片下发由 CS 端完成。"
        />

        <Table
          rowKey="userNo"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 900 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100],
            showTotal: (count) => `共 ${count} 名操作员`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </section>

      <Drawer
        title={`出纳授权：${editUserName}（${editUserNo}）`}
        width={640}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} disabled={!canAssign} onClick={() => handleSave()}>
              保存
            </Button>
          </Space>
        }
      >
        <Descriptions size="small" bordered column={2}>
          <Descriptions.Item label="操作员编号">{editUserNo || '-'}</Descriptions.Item>
          <Descriptions.Item label="姓名">{editUserName || '-'}</Descriptions.Item>
          <Descriptions.Item label="当前身份">
            {form.isCashier ? <Tag color="gold">出纳员</Tag> : <Tag>普通操作员</Tag>}
          </Descriptions.Item>
          <Descriptions.Item label="授权机台数">{form.mocNos.length}</Descriptions.Item>
        </Descriptions>

        <div className="system-toolbar" style={{ marginTop: 16 }}>
          <span className="card-toolbar-label">出纳身份</span>
          <Switch checked={form.isCashier} onChange={handleToggleCashier} disabled={!canAssign} />
          <span className="card-muted">取消出纳会同时清空出纳卡号与授权机台</span>
        </div>

        <div style={{ marginTop: 8 }}>
          <span className="card-muted">出纳卡号（1-12 位数字）</span>
          <Input
            style={{ width: 240, marginTop: 4 }}
            maxLength={12}
            disabled={!form.isCashier || !canAssign}
            value={form.cardNo}
            placeholder="刷卡或输入卡号"
            onChange={(event) => setForm((prev) => ({ ...prev, cardNo: event.target.value.replace(/\D/g, '') }))}
            suffix={
              <ReadCardButton
                variant="icon"
                size="small"
                type="text"
                withDiagnostics={false}
                text="读卡"
                title="用本机读卡器读出纳卡号"
                onCardNoRead={(result) => {
                  if (!result.cardNo) return;
                  setForm((prev) => ({ ...prev, cardNo: result.cardNo }));
                }}
              />
            }
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <Space style={{ marginBottom: 8 }}>
            <span className="card-muted">授权出纳机</span>
            <Select
              allowClear
              size="small"
              style={{ width: 140 }}
              placeholder="按子系统筛选"
              value={deviceSystem}
              onChange={setDeviceSystem}
              options={systemOptions}
            />
            <Button
              size="small"
              disabled={!form.isCashier || !canAssign || visibleDevices.length === 0}
              onClick={() => toggleAllDevices(form.mocNos.length !== visibleDevices.length)}
            >
              {form.mocNos.length === visibleDevices.length && visibleDevices.length > 0 ? '取消全选' : '全选'}
            </Button>
          </Space>
          {deviceLoading ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="机台清单加载中" />
          ) : visibleDevices.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可授权的出纳机" />
          ) : (
            <div className="system-scope-card" style={{ maxHeight: 260, overflowY: 'auto' }}>
              <Checkbox.Group
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                value={form.mocNos}
                disabled={!form.isCashier || !canAssign}
                onChange={(values) =>
                  setForm((prev) => ({ ...prev, mocNos: values.map((item) => String(item)) }))
                }
                options={visibleDevices.map((device) => ({
                  value: device.mocNo,
                  label: `${device.mocNo} - ${device.mocName}（${device.systemNo}）`,
                }))}
              />
            </div>
          )}
        </div>

        <div style={{ marginTop: 12 }}>
          <span className="card-muted">备注（写入 ST_UserInfo.Remark）</span>
          <Input
            style={{ marginTop: 4 }}
            maxLength={50}
            disabled={!canAssign}
            value={form.remark}
            placeholder="可空"
            onChange={(event) => setForm((prev) => ({ ...prev, remark: event.target.value }))}
          />
        </div>

        <Alert
          style={{ marginTop: 16 }}
          type="warning"
          showIcon
          message="保存前会校验卡号唯一性与机台有效性"
          description="出纳卡号不能与其他出纳重复（校验排除自身），也不能使用已禁用卡。"
        />
      </Drawer>

      <Modal
        title="取消出纳身份"
        open={reasonOpen}
        onOk={() => handleSave(`取消出纳：${reason.trim() || '未填写原因'}`)}
        confirmLoading={saving}
        okText="确认取消"
        okButtonProps={{ danger: true }}
        onCancel={() => setReasonOpen(false)}
        destroyOnClose
      >
        <Alert
          type="error"
          showIcon
          message={`将取消 ${editUserName}（${editUserNo}）的出纳身份`}
          description="取消后出纳卡号与授权机台会被清空。该出纳若存在未结算的资金流水，请先核对后再取消。"
        />
        <Input.TextArea
          style={{ marginTop: 12 }}
          rows={3}
          maxLength={50}
          placeholder="取消原因（写入备注与审计）"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Modal>
    </div>
  );
}
