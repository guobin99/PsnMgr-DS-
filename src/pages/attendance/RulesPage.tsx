import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  InfoCircleOutlined,
  LockOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { attendanceApi } from '@/services/attendance';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';

type RuleItem = {
  paramCode: string;
  displayName: string;
  paramName?: string;
  paramGroup: string;
  groupLabel?: string;
  valueType: number;
  valueTypeText?: string;
  minValue?: number | null;
  maxValue?: number | null;
  options?: string | null;
  optionItems?: Array<{ value: string; label: string }>;
  defaultValue?: string | null;
  value?: string | null;
  paramId?: number;
  isVisible?: boolean;
  isReadonly?: boolean;
  sortNo?: number;
  helpText?: string | null;
};

const GROUP_ORDER = ['late_early', 'convert', 'leave_overtime', 'machine', 'system'];
const GROUP_TITLE: Record<string, string> = {
  late_early: '迟到与早退',
  convert: '换算基准',
  leave_overtime: '请假与加班',
  machine: '外进外出',
  system: '系统',
};
const GROUP_DESC: Record<string, string> = {
  late_early: '迟到/早退各 3 段的起止分钟与全勤扣减；同一组内分段应首尾衔接，重叠只提示不阻断。',
  convert: '按“刷卡去重 → 卡号位数 → 分钟转小时 → 小时转天”的顺序配置；所有阈值均可设置，开关切换后请同步核对对应阈值。',
  leave_overtime: '请假基准与加班基准决定请假/加班时长以哪边为准；两组参数均可根据实际口径设置。',
  machine: '外进/外出的机号判定下界；LastMonthlyDate 由月报处理写入，Is_SaturdayOrSunday 由日历排班写入，均只读。',
  system: '系统维护参数（由月报/排班写入，只读展示）。',
};
const PERCENT_CODES = new Set(['OneDay', 'HalfDay', 'Absent_OneDay', 'Absent_HalfDay']);
const SEGMENT_PREFIX = ['Late', 'Early'];
const SUBGROUPS: Record<string, Array<{ key: string; title: string; desc?: string; codes: string[] }>> = {
  late_early: [
    { key: 'late', title: '迟到分段', desc: '按分钟区间分 3 段，超出末段按最重档计', codes: ['Late1S', 'Late1E', 'Late2S', 'Late2E', 'Late3S', 'Late3E'] },
    { key: 'early', title: '早退分段', desc: '按分钟区间分 3 段，超出末段按最重档计', codes: ['Early1S', 'Early1E', 'Early2S', 'Early2E', 'Early3S', 'Early3E'] },
    { key: 'deduct', title: '扣减规则', codes: ['IS_Deducte', 'IsDeductLE'] },
  ],
  convert: [
    { key: 'card', title: '刷卡去重与卡号', codes: ['Brush_Time', 'KQ_Card'] },
    { key: 'm2h', title: '分钟 → 小时', codes: ['MinToHour', 'OneHour', 'HalfHour', 'Decimal'] },
    { key: 'h2d', title: '小时 → 天', codes: ['HourToDay', 'OneDay', 'HalfDay', 'Absent_OneDay', 'Absent_HalfDay'] },
  ],
  leave_overtime: [
    { key: 'leave', title: '请假计算', codes: ['Leave_Standard'] },
    { key: 'overtime', title: '加班计算', codes: ['Overtime_Standard', 'OverTimeBig', 'OverTimeDay'] },
    { key: 'audit', title: '审核流程', codes: ['Is_Auditing'] },
  ],
  machine: [{ key: 'inout', title: '外进外出判定', codes: ['KQ_OutIn', 'KQ_OutLeave'] }],
  system: [{ key: 'readonly', title: '系统写入（只读）', codes: ['LastMonthlyDate', 'Is_SaturdayOrSunday'] }],
};

const SWITCH_LABELS: Record<string, [string, string]> = {
  MinToHour: ['精确', '取整'],
  HourToDay: ['小数天', '比率天'],
  Leave_Standard: ['按请假条', '按应出勤'],
  Overtime_Standard: ['按加班条', '按班段'],
  IS_Deducte: ['扣全勤', '不扣'],
  IsDeductLE: ['抵扣', '不抵扣'],
};

function validateRuleValues(items: RuleItem[], values: Record<string, string>): { errors: Record<string, string>; warnings: string[] } {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];
  const map = new Map(items.map((i) => [i.paramCode, i]));
  const intOf = (code: string): number | null => {
    const raw = values[code];
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) ? n : null;
  };

  for (const item of items) {
    const code = item.paramCode;
    const raw = String(values[code] ?? '').trim();
    const name = item.displayName || code;
    if (item.valueType === 1) {
      if (raw === '') {
        errors[code] = `${name} 不能为空`;
        continue;
      }
      const n = Number(raw);
      if (!Number.isInteger(n)) {
        errors[code] = `${name} 必须为整数`;
      } else if (item.minValue != null && n < item.minValue) {
        errors[code] = `${name} 不能小于 ${item.minValue}`;
      } else if (item.maxValue != null && n > item.maxValue) {
        errors[code] = `${name} 不能大于 ${item.maxValue}`;
      }
    } else if (item.valueType === 2) {
      if (raw !== '0' && raw !== '1') errors[code] = `${name} 只能为 0 或 1（开/关）`;
    } else if (item.valueType === 3) {
      const allowed = (item.optionItems || []).map((o) => String(o.value));
      if (allowed.length > 0 && !allowed.includes(raw)) errors[code] = `${name} 取值不在允许范围（${allowed.join(' / ')}）`;
    }
  }

  SEGMENT_PREFIX.forEach((prefix) => {
    const label = prefix === 'Late' ? '迟到' : '早退';
    for (let i = 1; i <= 3; i += 1) {
      const s = intOf(`${prefix}${i}S`);
      const e = intOf(`${prefix}${i}E`);
      if (s !== null && e !== null) {
        if (e < s) errors[`${prefix}${i}E`] = `${label}第 ${i} 段结束分钟(${e})不能小于开始分钟(${s})`;
        if (i < 3) {
          const nextS = intOf(`${prefix}${i + 1}S`);
          if (nextS !== null && nextS < e) {
            warnings.push(`${label}第 ${i} 段结束(${e})晚于第 ${i + 1} 段开始(${nextS})，存在分段重叠（仅提示，不会自动改写）`);
          }
        }
      }
    }
  });

  // 所有阈值参数均可设置，交叉校验始终执行，不随 MinToHour / HourToDay 取值跳过
  const oneDay = intOf('OneDay');
  const halfDay = intOf('HalfDay');
  if (oneDay !== null && halfDay !== null && oneDay < halfDay) errors.OneDay = `折算 1 天阈值(${oneDay}%)不得小于折算半天阈值(${halfDay}%)`;
  const absOne = intOf('Absent_OneDay');
  const absHalf = intOf('Absent_HalfDay');
  if (absOne !== null && absHalf !== null && absOne < absHalf) errors.Absent_OneDay = `旷工折算 1 天阈值(${absOne}%)不得小于半天阈值(${absHalf}%)`;

  const halfHour = intOf('HalfHour');
  const oneHour = intOf('OneHour');
  const overDay = intOf('OverTimeDay');
  if (halfHour !== null && oneHour !== null && overDay !== null && !(halfHour < oneHour && oneHour < overDay * 60)) {
    errors.OneHour = `应满足：折算半小时(${halfHour}) < 折算 1 小时(${oneHour}) < 加班 1 天折算分钟数(${overDay * 60})`;
  }
  const outLeave = intOf('KQ_OutLeave');
  const outIn = intOf('KQ_OutIn');
  if (outLeave !== null && outIn !== null && !(outLeave < outIn)) errors.KQ_OutIn = `外出判定下界(${outLeave})必须小于外进判定下界(${outIn})`;

  // 仅在元数据中存在该参数时提示（防止未来参数扩展误报）
  Object.keys(errors).forEach((code) => {
    if (!map.has(code)) delete errors[code];
  });
  return { errors, warnings };
}

function RulesContent() {
  const { message, modal } = App.useApp();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<RuleItem[]>([]);
  const [groups, setGroups] = useState<Array<{ key: string; label: string }>>([]);
  const [initial, setInitial] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<any[]>([]);
  const [serverWarnings, setServerWarnings] = useState<string[]>([]);
  const [systemNotes, setSystemNotes] = useState<string[]>([]);
  const [version, setVersion] = useState<Array<{ paramCode: string; paramId: number }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await attendanceApi.rules.get();
      const list: RuleItem[] = res.items || [];
      setItems(list);
      setGroups(res.groups || []);
      setDuplicates(res.duplicates || []);
      setServerWarnings(res.warnings || []);
      setSystemNotes(res.systemNotes || []);
      setVersion(res.version || []);
      const init: Record<string, string> = {};
      list.forEach((item) => {
        init[item.paramCode] = item.value == null ? '' : String(item.value);
      });
      setInitial(init);
      setValues({ ...init });
    } catch (e) {
      message.error(errText(e, '加载考勤规则失败'));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const changedCodes = useMemo(
    () => items.filter((i) => String(values[i.paramCode] ?? '') !== String(initial[i.paramCode] ?? '')).map((i) => i.paramCode),
    [items, values, initial],
  );
  const { errors, warnings } = useMemo(() => validateRuleValues(items, values), [items, values]);
  const blockingErrors = useMemo(
    () => changedCodes.filter((code) => errors[code]).map((code) => ({ code, message: errors[code] })),
    [changedCodes, errors],
  );
  const combinedWarnings = useMemo(() => Array.from(new Set([...serverWarnings, ...warnings])), [serverWarnings, warnings]);

  const visibleItems = useMemo(() => items.filter((i) => i.isVisible !== false), [items]);
  const groupKeys = useMemo(() => {
    const keys = GROUP_ORDER.filter((k) => visibleItems.some((i) => i.paramGroup === k));
    visibleItems.forEach((i) => {
      if (!keys.includes(i.paramGroup)) keys.push(i.paramGroup);
    });
    return keys;
  }, [visibleItems]);

  const groupItems = (key: string) => visibleItems.filter((i) => i.paramGroup === key).sort((a, b) => (a.sortNo ?? 0) - (b.sortNo ?? 0));
  const groupTitle = (key: string) => groups.find((g) => g.key === key)?.label || GROUP_TITLE[key] || key;

  const setValue = (code: string, value: string) => setValues((prev) => ({ ...prev, [code]: value }));

  const resetGroup = (key: string) => {
    const list = groupItems(key).filter((i) => !i.isReadonly);
    if (list.length === 0) return;
    modal.confirm({
      title: `恢复“${groupTitle(key)}”默认值`,
      content: `将把本组 ${list.length} 项参数恢复为 CS 初始默认值（仅修改当前页面，点击“保存规则”后才写入数据库）。`,
      okText: '恢复默认',
      onOk: () => {
        setValues((prev) => {
          const next = { ...prev };
          list.forEach((i) => {
            next[i.paramCode] = i.defaultValue == null ? '' : String(i.defaultValue);
          });
          return next;
        });
        message.info('已恢复本组默认值，请检查后保存');
      },
    });
  };

  const restoreAll = () => {
    modal.confirm({
      title: '恢复全部参数为 CS 默认值',
      content: '所有可编辑参数将恢复为元数据中的初始默认值（只读项不变），仍可取消后再保存。',
      okText: '恢复全部',
      onOk: () => {
        const next = { ...values };
        items.forEach((i) => {
          if (!i.isReadonly && i.defaultValue != null) next[i.paramCode] = String(i.defaultValue);
        });
        setValues(next);
      },
    });
  };

  const save = () => {
    if (changedCodes.length === 0) {
      message.info('没有需要保存的变更');
      return;
    }
    if (blockingErrors.length > 0) {
      message.error(`有 ${blockingErrors.length} 项校验未通过：${blockingErrors[0].message}`);
      return;
    }
    const rows = changedCodes.map((code) => {
      const item = items.find((i) => i.paramCode === code)!;
      return { code, name: item.displayName, oldValue: initial[code], newValue: values[code], unit: PERCENT_CODES.has(code) ? '%' : '' };
    });
    modal.confirm({
      title: `确认保存 ${rows.length} 项考勤规则变更？`,
      width: 640,
      okText: '确认保存',
      onOk: async () => {
        setSaving(true);
        try {
          const res = await attendanceApi.rules.save(
            changedCodes.map((code) => ({ paramCode: code, value: String(values[code] ?? '') })),
            version,
          );
          message.success(res.message || `已保存 ${res.updated} 项变更`);
          await load();
        } catch (e) {
          message.error(errText(e, '保存考勤规则失败'));
          throw e;
        } finally {
          setSaving(false);
        }
      },
      content: (
        <div>
          <Table
            size="small"
            rowKey="code"
            pagination={false}
            dataSource={rows}
            columns={[
              { title: '参数', dataIndex: 'name', width: 190 },
              { title: '编码', dataIndex: 'code', width: 130, render: (v) => <span className="att-code">{v}</span> },
              { title: '原值', dataIndex: 'oldValue', width: 100, render: (v, r) => `${v === '' ? '（空）' : v}${r.unit}` },
              { title: '新值', dataIndex: 'newValue', render: (v, r) => <b>{v === '' ? '（空）' : v}{r.unit}</b> },
            ]}
          />
          <div className="att-hint" style={{ marginTop: 8 }}>仅提交有变化的参数；保存后在下次考勤计算生效，不影响已生成的每日/月度结果。</div>
        </div>
      ),
    });
  };

  const renderControl = (item: RuleItem) => {
    const raw = values[item.paramCode] ?? '';
    if (item.isReadonly || item.valueType === 5) {
      return <Input size="small" disabled value={raw === '' ? '（空）' : raw} style={{ width: 150 }} />;
    }
    if (item.valueType === 2) {
      const labels = SWITCH_LABELS[item.paramCode] || ['开', '关'];
      return (
        <Space size={6}>
          <Switch
            size="small"
            checked={raw === '1'}
            checkedChildren={labels[0]}
            unCheckedChildren={labels[1]}
            onChange={(checked) => setValue(item.paramCode, checked ? '1' : '0')}
          />
          <span className="att-hint">{raw === '1' ? '1' : '0'}</span>
        </Space>
      );
    }
    if (item.valueType === 3 && item.optionItems && item.optionItems.length > 0) {
      return (
        <Select
          size="small"
          value={raw}
          style={{ width: 150 }}
          options={item.optionItems.map((o) => ({ value: String(o.value), label: `${o.value} · ${o.label}` }))}
          onChange={(v) => setValue(item.paramCode, v)}
        />
      );
    }
    if (item.valueType === 1) {
      return (
        <InputNumber
          size="small"
          style={{ width: 140 }}
          value={raw === '' ? null : Number(raw)}
          min={item.minValue ?? undefined}
          max={item.maxValue ?? undefined}
          precision={0}
          suffix={PERCENT_CODES.has(item.paramCode) ? '%' : undefined}
          onChange={(v) => setValue(item.paramCode, v === null || v === undefined ? '' : String(v))}
        />
      );
    }
    return <Input size="small" value={raw} style={{ width: 180 }} onChange={(e) => setValue(item.paramCode, e.target.value)} />;
  };

  const renderItem = (item: RuleItem) => {
    const raw = values[item.paramCode] ?? '';
    const changed = raw !== (initial[item.paramCode] ?? '');
    const err = errors[item.paramCode];
    return (
      <div key={item.paramCode} className={`att-rule-item ${err ? 'is-error' : ''}`}>
        <div style={{ minWidth: 0 }}>
          <div className="att-rule-label">
            <span>{item.displayName}</span>
            {item.isReadonly ? <Tooltip title="只读参数：由月报/排班写入"><LockOutlined style={{ color: '#999' }} /></Tooltip> : null}
            {changed ? <Tag color="blue" style={{ marginInlineEnd: 0 }}>已改</Tag> : null}
            {item.helpText ? (
              <Tooltip title={item.helpText}>
                <InfoCircleOutlined style={{ color: '#8c8c8c' }} />
              </Tooltip>
            ) : null}
          </div>
          <span className="att-rule-code">{item.paramCode}</span>
          {err ? <div className="att-rule-error">{err}</div> : null}
        </div>
        <div className="att-rule-control">{renderControl(item)}</div>
      </div>
    );
  };

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="考勤规则"
        description={'全部规则参数保存在 KQ_SysParam，由元数据驱动渲染；修改只影响后续考勤计算，不重算历史结果。\n参数编码按 CS 原样保留；新增参数只需在 BS_KqParamMeta 中补充元数据即可出现在本页。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
            <Button icon={<UndoOutlined />} onClick={restoreAll} disabled={loading || items.length === 0}>恢复全部默认</Button>
          </Space>
        }
      />

      <div className="att-flow-bar">
        <span className="att-flow-node">刷卡分钟</span>
        <span className="att-flow-arrow">→</span>
        <span className="att-flow-node">MinToHour 决定取整方式</span>
        <span className="att-flow-arrow">→</span>
        <span className="att-flow-node">工时（小时）</span>
        <span className="att-flow-arrow">→</span>
        <span className="att-flow-node">HourToDay 决定折算方式</span>
        <span className="att-flow-arrow">→</span>
        <span className="att-flow-node">出勤天数</span>
      </div>

      {duplicates.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          message={`检测到 KQ_SysParam 存在 ${duplicates.length} 个参数编码有多行重复记录`}
          description={
            <div>
              系统按“Param_ID 最大者为有效值”读取（CS 原逻辑为无序 TOP 1，结果不确定）。本页保存只更新有效行，不会自动删除重复行；请由管理员核对现场数据后再决定是否清理。
              <div style={{ marginTop: 6 }}>
                {duplicates.map((d) => (
                  <Tag key={d.paramCode} color="orange">
                    {d.paramCode} × {d.count}
                  </Tag>
                ))}
              </div>
            </div>
          }
        />
      ) : null}
      {systemNotes.length > 0 ? <Alert type="info" showIcon message="系统提示" description={<ul style={{ margin: 0, paddingLeft: 18 }}>{systemNotes.map((n) => <li key={n}>{n}</li>)}</ul>} /> : null}
      {combinedWarnings.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          message="参数体检提示（仅提示，不阻断保存）"
          description={
            <div>
              {combinedWarnings.map((w) => (
                <div key={w}>· {w}</div>
              ))}
              <div className="att-hint" style={{ marginTop: 4 }}>默认值中迟到第 5/10 分钟、早退 10–30 分钟存在重叠，这是 CS 历史默认口径；如现场计算稳定，可保持不改。</div>
            </div>
          }
        />
      ) : null}

      {loading && items.length === 0 ? (
        <div className="att-card" style={{ textAlign: 'center', padding: 50 }}><Spin /></div>
      ) : (
        groupKeys.map((key) => {
          const list = groupItems(key);
          const readonlyGroup = list.every((i) => i.isReadonly);
          return (
            <Card
              key={key}
              size="small"
              title={
                <span className="att-rule-group-title" style={{ marginBottom: 0 }}>
                  {groupTitle(key)}
                  <Tag>{list.length} 项</Tag>
                  {readonlyGroup ? <Tag icon={<LockOutlined />} color="default">只读</Tag> : null}
                </span>
              }
              extra={!readonlyGroup ? <Button type="link" size="small" onClick={() => resetGroup(key)}>恢复本组默认</Button> : null}
            >
              <div className="att-hint" style={{ marginBottom: 8 }}>{GROUP_DESC[key] || ''}</div>
              {(SUBGROUPS[key] || []).map((sub) => {
                const subItems = list.filter((i) => sub.codes.includes(i.paramCode)).sort((a, b) => (a.sortNo ?? 0) - (b.sortNo ?? 0));
                if (subItems.length === 0) return null;
                return (
                  <div key={sub.key} className="att-subgroup">
                    <div className="att-subgroup-title">
                      {sub.title}
                      {sub.desc ? <span className="att-hint" style={{ marginInlineStart: 8, fontWeight: 400 }}>{sub.desc}</span> : null}
                    </div>
                    <div className="att-rule-grid">{subItems.map(renderItem)}</div>
                  </div>
                );
              })}
              {(() => {
                const covered = new Set((SUBGROUPS[key] || []).flatMap((s) => s.codes));
                const rest = list.filter((i) => !covered.has(i.paramCode));
                if (rest.length === 0) return null;
                return (
                  <div className="att-subgroup">
                    <div className="att-subgroup-title">其他参数</div>
                    <div className="att-rule-grid">{rest.map(renderItem)}</div>
                  </div>
                );
              })()}
            </Card>
          );
        })
      )}

      <div className="att-rule-footer">
        <Space wrap size={14}>
          <Typography.Text>
            已修改 <b style={{ color: changedCodes.length ? '#2f6fed' : undefined }}>{changedCodes.length}</b> 项
          </Typography.Text>
          <Typography.Text type={blockingErrors.length ? 'danger' : 'secondary'}>
            校验错误 <b>{blockingErrors.length}</b> 项
          </Typography.Text>
          {blockingErrors.length > 0 ? <Typography.Text type="danger">{blockingErrors[0].message}</Typography.Text> : <Typography.Text type="secondary"><CheckCircleOutlined style={{ color: '#16a34a' }} /> 变更项校验通过</Typography.Text>}
        </Space>
        <Space>
          <Button icon={<RollbackOutlined />} disabled={changedCodes.length === 0 || saving} onClick={() => { setValues({ ...initial }); message.info('已放弃未保存的修改'); }}>
            取消修改
          </Button>
          <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={changedCodes.length === 0 || blockingErrors.length > 0} onClick={save}>
            保存规则
          </Button>
        </Space>
      </div>
    </div>
  );
}

export default function RulesPage() {
  return (
    <AttendanceGuard>
      <RulesContent />
    </AttendanceGuard>
  );
}
