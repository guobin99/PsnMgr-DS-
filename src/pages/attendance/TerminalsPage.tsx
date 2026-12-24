import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  AutoComplete,
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ApiOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  WifiOutlined,
} from '@ant-design/icons';
import { attendanceApi } from '@/services/attendance';
import {
  AttendanceGuard,
  AttendancePageHeader,
  errText,
  formatDateTime,
  identifyTextOf,
  MOC_MODEL_OPTIONS,
  MOC_SN_REQUIRED_MODELS,
  MOC_TYPE_OPTIONS,
  USE_TYPE_OPTIONS,
} from './shared';

type Terminal = {
  mocNo: string;
  mocName: string;
  areaNo?: string;
  kqMocType: number;
  identifyType: number;
  commType: number;
  mocTypeText: string;
  kqUseType: number;
  useTypeText: string;
  ipAddr?: string;
  addr485?: string;
  comNo?: string;
  telphone?: string;
  useKqServer: boolean;
  useKqServerText: string;
  mocModel?: string;
  mocSn?: string;
  isSpecialModel: boolean;
  limitDeal: number;
  commStatus?: number | null;
  onlineStatus: 'online' | 'offline' | 'unknown';
  onlineStatusText: string;
  commContent?: string;
  lastCommTime?: string;
  downloadTime?: string;
  remark?: string;
};

function statusTag(row: Terminal) {
  const color = row.onlineStatus === 'online' ? 'green' : row.onlineStatus === 'offline' ? 'default' : 'gold';
  return (
    <Tooltip title={row.commContent ? `最近通讯内容：${row.commContent}` : '由硬件通讯服务写入，BS 只读'}>
      <Tag color={color}>{row.onlineStatusText}</Tag>
    </Tooltip>
  );
}

function TerminalsContent() {
  const { message, modal } = App.useApp();
  const [rows, setRows] = useState<Terminal[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [mocTypeFilter, setMocTypeFilter] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [onlineSummary, setOnlineSummary] = useState({ online: 0, offline: 0 });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Terminal | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [usageOpen, setUsageOpen] = useState(false);
  const [usageData, setUsageData] = useState<any>(null);

  const identifyType = Form.useWatch('IdentifyType', form);
  const commType = Form.useWatch('CommType', form);
  const model = Form.useWatch('MocModel', form);
  const snRequired = MOC_SN_REQUIRED_MODELS.includes(String(model || '').trim().toUpperCase());

  const load = useCallback(async (nextPage = page, nextSize = pageSize) => {
    setLoading(true);
    try {
      const res = await attendanceApi.terminals.list({
        keyword: keyword.trim() || undefined,
        mocType: mocTypeFilter,
        page: nextPage,
        pageSize: nextSize,
      });
      setRows((res.items || []) as Terminal[]);
      setTotal(res.total || 0);
      setOnlineSummary({ online: res.onlineCount || 0, offline: res.offlineCount || 0 });
    } catch (e) {
      message.error(errText(e, '加载考勤机列表失败'));
    } finally {
      setLoading(false);
    }
  }, [keyword, message, mocTypeFilter, page, pageSize]);

  useEffect(() => {
    void load(page, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, mocTypeFilter]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      MocName: '',
      IdentifyType: 0,
      CommType: 0,
      IpAddr: '',
      KqUseType: 10,
      MocModel: '',
      MocSn: '',
      AreaNo: '',
      Remark: '',
    });
    setDrawerOpen(true);
  };

  const openEdit = (row: Terminal) => {
    setEditing(row);
    form.setFieldsValue({
      MocName: row.mocName,
      IdentifyType: row.identifyType,
      CommType: row.commType,
      IpAddr: row.ipAddr || '',
      Addr485: row.addr485 || '',
      ComNo: row.comNo || '',
      Telphone: row.telphone || '',
      KqUseType: row.kqUseType ?? 10,
      MocModel: row.mocModel || '',
      MocSn: row.mocSn || '',
      AreaNo: row.areaNo || '',
      Remark: row.remark || '',
    });
    setDrawerOpen(true);
  };

  const submit = async () => {
    const v = await form.validateFields();
    const id = Number(v.IdentifyType ?? 0);
    const comm = Number(v.CommType ?? 0);
    if (comm === 2 && id === 0 && !String(v.IpAddr || '').trim() && !String(v.Telphone || '').trim()) {
      message.warning('U盘通讯方式必须填写 Telphone 或 IP 地址（至少一个）');
      return;
    }
    const payload = {
      MocName: String(v.MocName || '').trim(),
      IdentifyType: id,
      CommType: comm,
      KqMocType: id * 3 + comm + 1,
      AreaNo: v.AreaNo || '',
      KqUseType: v.KqUseType ?? 10,
      IpAddr: v.IpAddr || '',
      Addr485: v.Addr485 || '',
      ComNo: v.ComNo || '',
      Telphone: v.Telphone || '',
      MocModel: v.MocModel || '',
      MocSn: v.MocSn || '',
      Remark: v.Remark || '',
    };
    setSaving(true);
    try {
      if (editing) {
        const res = await attendanceApi.terminals.update(editing.mocNo, payload);
        message.success(`考勤机 ${editing.mocNo} 已保存${res.pendingTaskCount ? '（存在未完成下发任务，变更将在下次下发生效）' : ''}`);
      } else {
        const res = await attendanceApi.terminals.create(payload);
        message.success(res.message || `考勤机已新增，机号 ${res.mocNo}`);
      }
      setDrawerOpen(false);
      await load(page, pageSize);
    } catch (e) {
      message.error(errText(e, '保存考勤机失败'));
    } finally {
      setSaving(false);
    }
  };

  const showUsage = async (row: Terminal) => {
    try {
      const res = await attendanceApi.terminals.usage(row.mocNo);
      setUsageData({ ...res, row });
      setUsageOpen(true);
      return res;
    } catch (e) {
      message.error(errText(e, '占用检查失败'));
      return null;
    }
  };

  const askDelete = async (row: Terminal) => {
    const usage = await showUsage(row);
    if (!usage) return;
    setUsageOpen(false);
    if (!usage.canDelete) {
      modal.warning({
        title: `考勤机 ${row.mocNo} 存在占用，不能删除`,
        width: 560,
        content: (
          <div>
            <p>{usage.message}</p>
            <p className="att-hint">如不再使用：请清空 IP 地址并在名称前加“停用-”后保存，避免硬件服务继续采集；不要直接删除采集记录。</p>
          </div>
        ),
        okText: '知道了',
      });
      return;
    }
    modal.confirm({
      title: `删除考勤机 ${row.mocNo} ${row.mocName}？`,
      content: '占用检查已通过（无采集记录、无刷卡记录、无未完成任务），删除后不可恢复。',
      okText: '确认删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await attendanceApi.terminals.remove(row.mocNo);
          message.success(`考勤机 ${row.mocNo} 已删除`);
          await load(page, pageSize);
        } catch (e) {
          message.error(errText(e, '删除考勤机失败'));
        }
      },
    });
  };

  const runTest = async (row: Terminal) => {
    if (row.kqMocType !== 1 && row.kqMocType !== 4) {
      message.warning('仅 IP 通讯方式的考勤机支持联通测试');
      return;
    }
    try {
      const res = await attendanceApi.terminals.test(row.mocNo);
      message.success(`联通测试成功：往返时延 ${res.latencyMs ?? '-'} ms，设备时间 ${res.deviceTime || '-'}`);
    } catch (e) {
      modal.error({
        title: '联通测试失败',
        content: (
          <div>
            <p>{errText(e, '联通测试失败')}</p>
            <p className="att-hint">失败分类可能为：未配置通讯服务 / 网络不可达 / 端口拒绝 / 协议错误。档案模块不直连终端，因此不会伪造成功结果。</p>
          </div>
        ),
        okText: '知道了',
      });
    }
  };

  const columns: ColumnsType<Terminal> = [
    { title: '机号', dataIndex: 'mocNo', width: 86, fixed: 'left', render: (v) => <span className="att-code">{v}</span> },
    { title: '名称', dataIndex: 'mocName', width: 150, ellipsis: true },
    {
      title: '机型 / 序列号',
      key: 'model',
      width: 180,
      render: (_, r) => (
        <div>
          <div>{r.mocModel || <span className="att-hint">未登记</span>}</div>
          <div className="att-hint">{r.mocSn ? `SN: ${r.mocSn}` : r.isSpecialModel ? '缺少序列号' : '—'}</div>
        </div>
      ),
    },
    {
      title: '识别 / 通讯',
      dataIndex: 'mocTypeText',
      width: 120,
      render: (_, r) => (
        <Space size={4}>
          <Tag color={r.identifyType === 2 ? 'gold' : r.identifyType === 1 ? 'purple' : 'blue'}>{identifyTextOf(Number(r.identifyType))}</Tag>
          <Tag>{['IP', 'COM', 'U盘'][r.commType] || '-'}</Tag>
        </Space>
      ),
    },
    {
      title: '地址 / 串口 / 机号',
      key: 'addr',
      width: 190,
      render: (_, r) => (
        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
          {r.ipAddr ? <div>IP：{r.ipAddr}</div> : null}
          {r.comNo || r.addr485 ? <div>串口：{r.comNo || '-'} / 机号：{r.addr485 || '-'}</div> : null}
          {r.telphone ? <div>号码：{r.telphone}</div> : null}
          {!r.ipAddr && !r.comNo && !r.addr485 && !r.telphone ? <span className="att-hint">—</span> : null}
        </div>
      ),
    },
    { title: '用途', dataIndex: 'kqUseType', width: 130, render: (v, r) => <Tag color="geekblue">{r.useTypeText || v}</Tag> },
    { title: '在线状态', dataIndex: 'onlineStatusText', width: 96, render: (_, r) => statusTag(r) },
    { title: '最近通讯', key: 'last', width: 156, render: (_, r) => <span className="att-hint">{formatDateTime(r.lastCommTime || r.downloadTime)}</span> },
    { title: '区域', dataIndex: 'areaNo', width: 90, render: (v) => v || '-' },
    {
      title: '操作',
      key: 'op',
      fixed: 'right',
      width: 228,
      render: (_, row) => (
        <Space size={0}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>编辑</Button>
          {row.kqMocType === 1 || row.kqMocType === 4 ? (
            <Tooltip title="通过硬件通讯服务测试，本模块不直连终端">
              <Button type="link" size="small" icon={<ApiOutlined />} onClick={() => void runTest(row)}>测试</Button>
            </Tooltip>
          ) : null}
          <Button type="link" size="small" icon={<WifiOutlined />} onClick={() => void showUsage(row)}>占用</Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => void askDelete(row)}>删除</Button>
        </Space>
      ),
    },
  ];

  const fieldsHint = useMemo(() => {
    const id = Number(identifyType ?? 0);
    const comm = Number(commType ?? 0);
    if (comm === 0) return 'IP 方式：IP 地址必填，在同一 KQ_MocType 内不得重复。';
    if (comm === 1) return 'COM 方式：串口（如 COM1）与机号必填，机号在同一机型内不得重复。';
    if (id === 1 || id === 2) return '指纹掌纹 / 人脸 U 盘方式：必须填写机号（按 CS 校验口径）。';
    return 'U 盘方式：Telphone 与 IP 地址至少填写一个；IP 非空时按 4 段格式校验并查重。';
  }, [identifyType, commType]);

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="考勤机设置"
        description={'维护考勤终端档案（ST_MOC，System_No 固定为 KQ，不触碰消费/门禁等其他子系统设备）。\n在线状态由硬件通讯服务写入，本页只读展示；打开页面不会写库、不会清零在线状态。下发名单/参数/校时不在本页。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load(page, pageSize)} loading={loading}>刷新在线状态</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新增考勤机</Button>
          </Space>
        }
      />

      <div className="att-card">
        <div className="att-toolbar" style={{ marginBottom: 12 }}>
          <div className="att-toolbar-left">
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索机号 / 名称 / IP / 机型"
              style={{ width: 260 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onPressEnter={() => { setPage(1); void load(1, pageSize); }}
            />
            <Select
              allowClear
              placeholder="全部机型"
              style={{ width: 160 }}
              value={mocTypeFilter}
              options={MOC_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              onChange={(v) => { setPage(1); setMocTypeFilter(v); }}
            />
            <Button type="primary" icon={<SearchOutlined />} onClick={() => { setPage(1); void load(1, pageSize); }}>查询</Button>
          </div>
          <Space size={12}>
            <span className="att-hint">共 {total} 台</span>
            <Tag color="green">在线 {onlineSummary.online}</Tag>
            <Tag>离线 {onlineSummary.offline}</Tag>
          </Space>
        </div>
        <Table<Terminal>
          rowKey="mocNo"
          size="middle"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1580 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 台考勤机`,
            onChange: (p, s) => { setPage(p); setPageSize(s); },
          }}
          locale={{ emptyText: '尚未登记考勤机，点击“新增考勤机”创建第一台（机号由后端按 KQ0001 起顺序生成）' }}
        />
      </div>

      <Drawer
        title={editing ? `编辑考勤机 · ${editing.mocNo}` : '新增考勤机'}
        width={660}
        open={drawerOpen}
        onClose={() => !saving && setDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setDrawerOpen(false)} disabled={saving}>取消</Button>
            <Button type="primary" loading={saving} onClick={() => void submit()}>保存</Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message={editing ? `机号 ${editing.mocNo} 固定不变；保存档案不会自动下发到终端。` : '机号由后端在事务内按 KQ + 4 位序号自动生成（KQ0001 起），无需填写。'}
          description="System_No 固定为 KQ；KQ_MocType = 考勤机类别 × 3 + 通讯方式 + 1（类别 0 刷卡/1 指纹掌纹/2 人脸）。序列号所有机型均可输入，F8815 / P8826 必须填写。"
        />
        <Form form={form} layout="vertical" requiredMark>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Form.Item name="MocName" label="机器名称" rules={[{ required: true, whitespace: true, message: '请输入机器名称' }, { max: 10, message: '最多 10 个汉字（varchar(20) 字节长度）' }]}>
              <Input maxLength={10} placeholder="如 一号楼大厅考勤机" />
            </Form.Item>
            <Form.Item name="KqUseType" label="用途类别" rules={[{ required: true, message: '请选择用途类别' }]}>
              <Select options={USE_TYPE_OPTIONS} />
            </Form.Item>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Form.Item name="IdentifyType" label="考勤机类别" rules={[{ required: true }]}>
              <Radio.Group optionType="button" buttonStyle="solid" options={[{ value: 0, label: '刷卡(IC/ID卡)' }, { value: 1, label: '指纹/掌纹' }, { value: 2, label: '人脸' }]} />
            </Form.Item>
            <Form.Item name="CommType" label="通讯方式" rules={[{ required: true }]}>
              <Radio.Group optionType="button" buttonStyle="solid" options={[{ value: 0, label: 'IP' }, { value: 1, label: 'COM' }, { value: 2, label: 'U盘' }]} />
            </Form.Item>
          </div>
          <Alert type="info" showIcon style={{ marginBottom: 14 }} message={fieldsHint} />

          {(commType === 0 || (commType === 2 && identifyType === 0) || commType === undefined) ? (
            <Form.Item
              name="IpAddr"
              label={`IP 地址${commType === 0 ? '' : '（可选，与 Telphone 至少填一个）'}`}
              rules={[
                ...(commType === 0 ? [{ required: true, message: 'IP 通讯方式必须填写 IP 地址' }] : []),
                {
                  validator: (_, v) => {
                    const s = String(v || '').trim();
                    if (!s) return Promise.resolve();
                    const parts = s.split('.');
                    const ok = parts.length === 4 && parts.every((p, i) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && !(i === 0 && Number(p) === 0));
                    return ok ? Promise.resolve() : Promise.reject(new Error('IP 地址格式非法：4 段 0–255，首段不能为 0'));
                  },
                },
              ]}
            >
              <Input placeholder="如 192.168.1.10" maxLength={15} />
            </Form.Item>
          ) : null}

          {commType === 1 ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Form.Item name="ComNo" label="串口" rules={[{ required: true, whitespace: true, message: 'COM 方式必须填写串口，如 COM1' }]}>
                <Input placeholder="COM1" maxLength={6} />
              </Form.Item>
              <Form.Item name="Addr485" label="机号" rules={[{ required: true, whitespace: true, message: 'COM 方式必须填写机号' }, { max: 3, message: '最长 3 个字符' }]}>
                <Input placeholder="1–3 位，如 1" maxLength={3} />
              </Form.Item>
            </div>
          ) : null}
          {identifyType === 1 && commType !== 1 ? (
            <Form.Item name="Addr485" label="机号" rules={[{ required: true, whitespace: true, message: '指纹考勤机必须填写机号' }, { max: 3, message: '最长 3 个字符' }]}>
              <Input placeholder="1–3 位，如 1" maxLength={3} />
            </Form.Item>
          ) : null}
          {commType === 2 && identifyType === 0 ? (
            <Form.Item name="Telphone" label="Telphone / 号码（U 盘方式，与 IP 至少填一个）" rules={[{ max: 35, message: '最长 35 个字符' }]}>
              <Input placeholder="如 13800000000 或设备编号" maxLength={35} />
            </Form.Item>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Form.Item name="MocModel" label="型号" extra="可选型号：F8812 / F8813 / F8815 / P8826（F8815、P8826 必须填写序列号）">
              <AutoComplete
                allowClear
                options={MOC_MODEL_OPTIONS.map((v) => ({ value: v }))}
                placeholder="选择或输入型号"
                filterOption={(input, option) => String(option?.value || '').toLowerCase().includes(input.toLowerCase())}
              />
            </Form.Item>
            <Form.Item name="MocSn" label="设备序列号" rules={snRequired ? [{ required: true, whitespace: true, message: 'F8815 / P8826 必须填写序列号' }] : []}>
              <Input maxLength={72} placeholder={snRequired ? '必填' : '可选，所有型号均可输入'} />
            </Form.Item>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Form.Item name="AreaNo" label="区域编号" rules={[{ max: 12, message: '最长 12 个字符' }]}>
              <Input maxLength={12} placeholder="可选" />
            </Form.Item>
          </div>
          <Form.Item name="Remark" label="备注" rules={[{ max: 25, message: '最多 25 个汉字（varchar(50) 字节长度）' }]}>
            <Input.TextArea rows={2} maxLength={25} showCount />
          </Form.Item>
        </Form>
      </Drawer>

      <Modal
        title={`占用检查 · ${usageData?.row?.mocNo || ''} ${usageData?.row?.mocName || ''}`}
        open={usageOpen}
        width={560}
        onCancel={() => setUsageOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setUsageOpen(false)}>关闭</Button>
            <Button danger icon={<DeleteOutlined />} disabled={!usageData?.canDelete} onClick={() => { if (usageData?.row) { const row = usageData.row as Terminal; setUsageOpen(false); void askDelete(row); } }}>
              继续删除
            </Button>
          </Space>
        }
      >
        {usageData ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert type={usageData.canDelete ? 'success' : 'warning'} showIcon message={usageData.canDelete ? '无占用，可以删除' : '存在占用，不能删除'} description={usageData.message} />
            <Table
              size="small"
              rowKey="k"
              pagination={false}
              dataSource={[
                { k: 'download', label: '当前采集记录（KQ_Download）', count: usageData.downloadCount },
                { k: 'history', label: '历史采集记录（KQ_DownloadHistory）', count: usageData.downloadHistoryCount },
                { k: 'brush', label: '刷卡记录（KQ_BrushCard，无机器列按 0 计）', count: usageData.brushCardCount },
                { k: 'task', label: '未完成终端任务 / 维护作业', count: usageData.pendingTaskCount },
              ]}
              columns={[
                { title: '占用来源', dataIndex: 'label' },
                { title: '数量', dataIndex: 'count', width: 90, align: 'right', render: (v) => Number(v || 0).toLocaleString() },
              ]}
              footer={() => <b>合计占用：{Number(usageData.totalUsage || 0).toLocaleString()}</b>}
            />
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}

export default function TerminalsPage() {
  return (
    <AttendanceGuard>
      <TerminalsContent />
    </AttendanceGuard>
  );
}
