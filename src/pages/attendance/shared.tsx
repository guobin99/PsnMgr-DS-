import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, Empty, Select, Spin, Tag, Typography, message } from 'antd';
import { ArrowRightOutlined, DatabaseOutlined, ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/store/auth';
import { attendanceApi, getKqAccount, KQ_ACCOUNT_EVENT, setKqAccount } from '@/services/attendance';
import './attendance.css';

export interface KqAccountInfo {
  idKey: number;
  accountCode: string;
  accountName: string;
  accountDate?: string | null;
  dateBgn?: string | null;
  dateEnd?: string | null;
  accountFlag: number;
  flagText: string;
  status?: string;
  remark?: string | null;
  userNo?: string | null;
  updateDate?: string | null;
}

export function errText(error: unknown, fallback = '操作失败，请稍后重试'): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function flagColor(flag?: number): string {
  return flag === 0 ? 'green' : flag === 1 ? 'default' : flag === 2 ? 'orange' : 'default';
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '-';
  return String(value).replace('T', ' ').slice(0, 19);
}

export function weekdayName(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(`${date}T00:00:00`) : date;
  return `周${'日一二三四五六'[d.getDay()]}`;
}

export function toDateText(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function AttendancePageHeader({
  title,
  description,
  extra,
}: {
  title: string;
  description: string;
  extra?: ReactNode;
}) {
  const lines = description.split('\n').filter(Boolean);
  return (
    <div className="att-header">
      <div className="att-header-main">
        <Typography.Title level={4}>{title}</Typography.Title>
        {lines.map((line) => (
          <Typography.Text key={line} className="att-header-desc">
            {line}
          </Typography.Text>
        ))}
      </div>
      {extra ? <div className="att-header-extra">{extra}</div> : null}
    </div>
  );
}

/** 账套切换条：切换后由 AttendanceGuard 通过 key 重新挂载页面，清空查询条件并重新取数 */
export function KqAccountBar({
  accounts,
  value,
  onChange,
  compact = false,
}: {
  accounts: KqAccountInfo[];
  value?: string;
  onChange?: (code: string) => void;
  compact?: boolean;
}) {
  const current = accounts.find((a) => a.accountCode === value);
  return (
    <div className="att-account-bar">
      <span className="att-account-current">
        <DatabaseOutlined />
        <span>当前账套</span>
        {current ? (
          <>
            <span className="att-code">{current.accountCode}</span>
            <span>{current.accountName}</span>
            <Tag color={flagColor(current.accountFlag)}>{current.accountFlag === 0 ? '当前' : current.flagText}</Tag>
          </>
        ) : (
          <Tag color="orange">未选择</Tag>
        )}
      </span>
      {current ? (
        <span className="att-account-meta">
          区间 {current.dateBgn || '-'} ~ {current.accountFlag === 0 ? '未结转' : current.dateEnd || '-'}
        </span>
      ) : null}
      {!compact && accounts.length > 0 ? (
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span className="att-account-meta">切换账套（历史账套只读）</span>
          <Select
            value={value && accounts.some((a) => a.accountCode === value) ? value : undefined}
            placeholder="请选择账套"
            style={{ width: 300 }}
            options={accounts.map((a) => ({
              value: a.accountCode,
              label: `${a.accountCode} ${a.accountName}（${a.flagText}）`,
            }))}
            onChange={(code) => onChange?.(code)}
          />
        </span>
      ) : null}
    </div>
  );
}

export function useKqAccounts() {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState<KqAccountInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await attendanceApi.accounts.list();
      setAccounts((res.items || []) as KqAccountInfo[]);
    } catch (e) {
      setError(errText(e, '加载账套列表失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, user?.userId]);

  return { accounts, loading, error, reload };
}

/**
 * 进入考勤管理强制守卫：未选择账套或账套已不存在时，只渲染账套选择页，不渲染任何业务内容。
 * 选择成功后渲染账套切换条与业务页面；切换账套时通过 key 重挂载，等价于“清空条件并重新拉取”。
 */
export function AttendanceGuard({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { accounts, loading, error, reload } = useKqAccounts();
  const [selected, setSelected] = useState<string>(() => getKqAccount());
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    const handler = (event: Event) => {
      const code = (event as CustomEvent<string>).detail || getKqAccount();
      setSelected(code);
    };
    window.addEventListener(KQ_ACCOUNT_EVENT, handler);
    return () => window.removeEventListener(KQ_ACCOUNT_EVENT, handler);
  }, []);

  useEffect(() => {
    // 不自动代替用户选择：未选择或账套已不存在时停留在账套选择页；用户点击卡片后才写入域级选择
    if (loading || picking) return;
    if (selected && accounts.some((a) => a.accountCode === selected)) return;
    if (selected) setKqAccount('');
    setSelected('');
  }, [accounts, loading, selected, picking]);

  const choose = (code: string) => {
    setKqAccount(code);
    setSelected(code);
    setPicking(false);
  };

  const current = useMemo(
    () => accounts.find((a) => a.accountCode === selected),
    [accounts, selected],
  );

  if (loading && accounts.length === 0) {
    return (
      <div className="att-page">
        <AttendancePageHeader title="考勤管理" description="正在加载账套列表，请稍候…" />
        <div className="att-card" style={{ textAlign: 'center', padding: 60 }}>
          <Spin size="large" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="att-page">
        <AttendancePageHeader title="考勤管理" description="进入考勤管理前必须先确认账套。" />
        <Alert
          type="error"
          showIcon
          message="账套列表加载失败"
          description={error}
          action={<Button icon={<ReloadOutlined />} onClick={() => void reload()}>重试</Button>}
        />
      </div>
    );
  }

  if (!current || picking) {
    const active = accounts.find((a) => a.accountFlag === 0);
    return (
      <div className="att-page">
        <AttendancePageHeader
          title="选择账套"
          description={'进入考勤管理前，必须先选择账套。\n当前账套用于限定考勤档案的读写范围；已结转/已转入账套仅可只读查看。'}
          extra={
            <Button type="primary" icon={<DatabaseOutlined />} onClick={() => navigate('/attendance/account')}>
              账套管理
            </Button>
          }
        />
        <div className="att-card att-account-pick">
          {accounts.length === 0 ? (
            <Empty description="尚未创建账套，请先在“账套管理”中新建账套，再进入考勤管理。">
              <Button type="primary" icon={<DatabaseOutlined />} onClick={() => navigate('/attendance/account')}>
                去新建账套
              </Button>
            </Empty>
          ) : (
            <>
              <Alert
                type={active ? 'info' : 'warning'}
                showIcon
                message={
                  active
                    ? `请选择要进入的账套：${current ? '当前未选择，点击下方账套卡片即可进入。' : '点击下方账套卡片即可进入。'}`
                    : '当前无活动账套（Account_Flag=0），可只读查看历史账套，或在“账套管理”中转入/新建账套。'
                }
              />
              <div className="att-account-cards">
                {accounts.map((a) => (
                  <div
                    key={a.accountCode}
                    className={`att-account-card ${a.accountFlag === 0 ? '' : 'is-disabled'} ${selected === a.accountCode ? 'is-active' : ''}`}
                    onClick={() => choose(a.accountCode)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') choose(a.accountCode);
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span className="att-code" style={{ fontSize: 13 }}>{a.accountCode}</span>
                      <Tag color={flagColor(a.accountFlag)}>{a.accountFlag === 0 ? '当前活动账套' : a.flagText}</Tag>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>{a.accountName}</div>
                    <div className="att-hint">
                      区间：{a.dateBgn || '-'} ~ {a.accountFlag === 0 ? '未结转' : a.dateEnd || '-'}
                      <br />
                      建账时间：{formatDateTime(a.accountDate)}
                    </div>
                    <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="att-hint">{a.accountFlag === 0 ? '可读写档案' : '只读查看'}</span>
                      <Button type="link" size="small" icon={<ArrowRightOutlined />} style={{ padding: 0 }}>
                        进入
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const handleBarChange = (code: string) => {
    setKqAccount(code);
    setSelected(code);
  };

  return (
    <>
      <KqAccountBar accounts={accounts} value={current.accountCode} onChange={handleBarChange} />
      <div key={`${user?.userId || ''}-${current.accountCode}`}>{children}</div>
    </>
  );
}

/** 页面内使用的只读标记：当前账套是否只读（历史账套） */
export function useSelectedAccount(): KqAccountInfo | undefined {
  const [selected, setSelected] = useState(getKqAccount());
  const [accounts, setAccounts] = useState<KqAccountInfo[]>([]);
  useEffect(() => {
    let alive = true;
    attendanceApi.accounts
      .list()
      .then((res) => {
        if (alive) setAccounts((res.items || []) as KqAccountInfo[]);
      })
      .catch(() => undefined);
    const handler = (event: Event) => setSelected((event as CustomEvent<string>).detail || getKqAccount());
    window.addEventListener(KQ_ACCOUNT_EVENT, handler);
    return () => {
      alive = false;
      window.removeEventListener(KQ_ACCOUNT_EVENT, handler);
    };
  }, []);
  return accounts.find((a) => a.accountCode === selected);
}

export const MOC_TYPE_OPTIONS = [
  { value: 1, label: '刷卡(IC/ID) · IP', identify: 0, comm: 0 },
  { value: 2, label: '刷卡(IC/ID) · COM', identify: 0, comm: 1 },
  { value: 3, label: '刷卡(IC/ID) · U盘', identify: 0, comm: 2 },
  { value: 4, label: '指纹/掌纹 · IP', identify: 1, comm: 0 },
  { value: 5, label: '指纹/掌纹 · COM', identify: 1, comm: 1 },
  { value: 6, label: '指纹/掌纹 · U盘', identify: 1, comm: 2 },
  { value: 7, label: '人脸 · IP', identify: 2, comm: 0 },
  { value: 8, label: '人脸 · COM', identify: 2, comm: 1 },
  { value: 9, label: '人脸 · U盘', identify: 2, comm: 2 },
];

export const USE_TYPE_OPTIONS = [
  { value: 10, label: '10 上班或下班考勤' },
  { value: 11, label: '11 上班考勤' },
  { value: 12, label: '12 下班考勤' },
];

/** 考勤机型号（BS 补充字段）；序列号必填仅针对下列型号，其余型号序列号可填可不填 */
export const MOC_MODEL_OPTIONS = ['F8812', 'F8813', 'F8815', 'P8826'];
export const MOC_SN_REQUIRED_MODELS = ['F8815', 'P8826'];
export const identifyTextOf = (id: number) => id === 2 ? '人脸' : id === 1 ? '指纹/掌纹' : '刷卡(IC/ID)';

export const SHIFT_TYPES = [
  { key: 'A', label: '正常班次', color: 'blue' },
  { key: 'B', label: '规律班次', color: 'purple' },
  { key: 'C', label: '灵活班次', color: 'cyan' },
  { key: 'D', label: '自定义班次', color: 'orange' },
];

export { message };
