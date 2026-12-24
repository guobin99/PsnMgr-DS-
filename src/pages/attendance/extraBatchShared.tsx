import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  App,
  AutoComplete,
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Space,
  TimePicker,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { attendanceApi } from '@/services/attendance';
import {
  BatchJobModal,
  FILL_CLASS_OPTIONS,
  PersonSelect,
  PreviewLine,
  SUPPLY_CLASS_OPTIONS,
  SUPPLY_REASON_OPTIONS,
  dayText,
  defaultRange,
  disabledByAccount,
  type Row,
} from './exceptionShared';
import { errText } from './shared';

const { RangePicker } = DatePicker;

export type ExtraBatchKind = 'overtime' | 'supply' | 'fill';

const META: Record<ExtraBatchKind, {
  title: string;
  hint: string;
  api: (payload: Row) => Promise<Row>;
  apiPreview: (payload: Row) => Promise<Row>;
}> = {
  overtime: {
    title: '批量加班登记',
    hint: '按 CS 批量口径：所选人员 × 起止日期逐日登记，同人同日已存在加班记录时跳过；已审核记录同样跳过。',
    api: (p) => attendanceApi.exceptions.overtimes.batch(p),
    apiPreview: (p) => attendanceApi.exceptions.overtimes.batchPreview(p),
  },
  supply: {
    title: '批量增补刷卡',
    hint: '按 CS 批量口径：所选人员 × 起止日期在同一时刻逐日登记，同人同日同时刻已存在补卡时跳过；真实刷卡/微信申请冲突仅在预演中提示，不阻断。',
    api: (p) => attendanceApi.exceptions.supplies.batch(p),
    apiPreview: (p) => attendanceApi.exceptions.supplies.batchPreview(p),
  },
  fill: {
    title: '批量补出勤补加班',
    hint: '按 CS 批量口径：所选人员 × 起止日期逐日登记，同人同日同类别已存在记录时跳过；已审核记录同样跳过。',
    api: (p) => attendanceApi.exceptions.fills.batch(p),
    apiPreview: (p) => attendanceApi.exceptions.fills.batchPreview(p),
  },
};

export function ExtraBatchModal({
  kind,
  open,
  onClose,
  meta,
  deptId,
  range,
  onFinished,
}: {
  kind: ExtraBatchKind;
  open: boolean;
  onClose: () => void;
  meta: Row;
  deptId?: number;
  range?: [Dayjs, Dayjs] | null;
  onFinished: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [preview, setPreview] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [jobOpen, setJobOpen] = useState(false);
  const cfg = META[kind];
  const account = meta?.account || null;

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    form.resetFields();
    const defaults: Row = {
      Range: range ? [range[0], range[1]] : defaultRange(account),
      PersonIds: [],
      Remark: '',
    };
    if (kind === 'overtime') defaults.OverHour = 2;
    else if (kind === 'supply') {
      defaults.SupplyTime = dayjs('2000-01-01 08:30');
      defaults.SupplyClass = 0;
      defaults.SupplyReason = '忘带卡';
    } else {
      defaults.FillClass = 0;
      defaults.FillHour = 2;
    }
    form.setFieldsValue(defaults);
  }, [open, kind, range, account, form]);

  const payload = (): Row => {
    const v = form.getFieldsValue();
    const base: Row = {
      DateBgn: v.Range ? dayText(v.Range[0]) : '',
      DateEnd: v.Range ? dayText(v.Range[1]) : '',
      PersonIds: (v.PersonIds || []).map((x: any) => Number(x)),
      Remark: v.Remark || '',
    };
    if (kind === 'overtime') base.OverHour = Number(v.OverHour);
    else if (kind === 'supply') {
      base.SupplyTime = v.SupplyTime ? dayjs(v.SupplyTime).format('HH:mm') : '';
      base.SupplyClass = Number(v.SupplyClass);
      base.SupplyReason = String(v.SupplyReason || '').trim();
    } else {
      base.FillClass = Number(v.FillClass);
      base.FillHour = Number(v.FillHour);
    }
    return base;
  };

  const runPreview = async () => {
    try {
      await form.validateFields();
      if (!form.getFieldValue('Range')) {
        message.warning('请选择起止日期');
        return;
      }
      if (!(form.getFieldValue('PersonIds') || []).length) {
        message.warning('请至少选择一名人员');
        return;
      }
      setBusy(true);
      const res = await cfg.apiPreview(payload());
      setPreview(res);
    } catch (e) {
      if ((e as { errorFields?: unknown }).errorFields) return;
      message.error(errText(e, '批量预演失败'));
    } finally {
      setBusy(false);
    }
  };

  const runBatch = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const res = await cfg.api({ ...payload(), RequestHash: preview.requestHash });
      message.success({ content: res.warning ? `${res.message}。${res.warning}` : res.message || `${cfg.title}完成`, duration: 5 });
      onClose();
      if (res.jobId) {
        setJobId(Number(res.jobId));
        setJobOpen(true);
      }
      onFinished();
    } catch (e) {
      message.error(errText(e, `${cfg.title}执行失败`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        title={cfg.title}
        width={720}
        onCancel={onClose}
        destroyOnClose
        footer={
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button loading={busy} onClick={() => void runPreview()}>预演</Button>
            <Button type="primary" loading={busy} disabled={!preview} onClick={() => void runBatch()}>
              确认执行{preview ? `（将写入 ${preview.willInsert} 条）` : ''}
            </Button>
          </Space>
        }
      >
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message={cfg.hint} />
        <Form form={form} layout="vertical" onValuesChange={() => setPreview(null)}>
          <div className="exc-form-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 140px' }}>
            <Form.Item label="起止日期" name="Range" rules={[{ required: true, message: '请选择起止日期' }]}>
              <RangePicker style={{ width: '100%' }} disabledDate={disabledByAccount(account, kind === 'supply')} />
            </Form.Item>
            {kind === 'overtime' ? (
              <Form.Item label="加班时长（小时）" name="OverHour" rules={[{ required: true, message: '请输入加班时长' }]}>
                <InputNumber min={0.5} max={24} step={0.5} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            ) : kind === 'fill' ? (
              <Form.Item label="补时时长（小时）" name="FillHour" rules={[{ required: true, message: '请输入补时时长' }]}>
                <InputNumber min={0.5} max={24} step={0.5} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            ) : (
              <Form.Item label="补卡时刻" name="SupplyTime" rules={[{ required: true, message: '请选择补卡时刻' }]}>
                <TimePicker format="HH:mm" minuteStep={1} allowClear={false} style={{ width: '100%' }} />
              </Form.Item>
            )}
          </div>
          {kind === 'supply' ? (
            <div className="exc-form-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
              <Form.Item label="补卡类别" name="SupplyClass" rules={[{ required: true }]}>
                <Radio.Group options={SUPPLY_CLASS_OPTIONS} optionType="button" buttonStyle="solid" />
              </Form.Item>
              <Form.Item label="补卡原因" name="SupplyReason" extra="可选填，不超过 40 字节">
                <AutoComplete allowClear options={SUPPLY_REASON_OPTIONS.map((s) => ({ value: s }))} placeholder="选择或输入补卡原因" />
              </Form.Item>
            </div>
          ) : null}
          {kind === 'fill' ? (
            <Form.Item label="补时类别" name="FillClass" rules={[{ required: true }]}>
              <Radio.Group options={FILL_CLASS_OPTIONS} optionType="button" buttonStyle="solid" />
            </Form.Item>
          ) : null}
          <Form.Item label="人员（部门树 + 多选）" name="PersonIds" rules={[{ required: true, message: '请至少选择一名人员' }]}>
            <PersonSelect multiple departments={meta.departments || []} persons={meta.persons || []} deptId={deptId} placeholder="点击选择人员（可按部门整批勾选）" />
          </Form.Item>
          <Form.Item label="备注" name="Remark" rules={[{ max: 100, message: '备注不能超过 100 个字符' }]}>
            <Input maxLength={100} placeholder="批量登记备注（不超过 100 字节）" />
          </Form.Item>
        </Form>
        {preview ? (
          <>
            <PreviewLine items={[
              ['有效人员', preview.validPersons],
              ['计划条数', preview.totalSlots],
              ['将写入', preview.willInsert],
              ['跳过已存在', preview.skipExisting],
              ['跳过已审核', preview.skipAudited],
              ...(kind === 'supply' ? ([['潜在冲突', preview.potentialConflicts ?? 0]] as Array<[string, ReactNode]>) : []),
              ['无效人员', preview.invalidPersons],
            ]} />
            {preview.warning ? <Alert type="warning" showIcon style={{ marginTop: 8 }} message={preview.warning} /> : null}
            {preview.estimatedAsync ? <Alert type="info" showIcon style={{ marginTop: 8 }} message="预计新增较多，将转后台作业分片执行，提交后可在作业进度中查看逐条结果。" /> : null}
          </>
        ) : null}
      </Modal>
      <BatchJobModal jobId={jobId} open={jobOpen} onClose={() => setJobOpen(false)} onFinished={onFinished} />
    </>
  );
}
