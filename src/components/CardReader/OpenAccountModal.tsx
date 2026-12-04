import { useEffect, useState } from 'react';
import { Alert, App, Checkbox, DatePicker, Form, Input, InputNumber, Modal, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCardReader } from '@/hooks/useCardReader';
import { checkCardAvailable, fetchOpenOptions, openAccount } from '@/services/cardAccount';
import { reportCardWrite } from '@/services/cardReaderApi';
import { toCardTypeNo } from '@/services/cardReader';
import type { CardOpenOptions } from '@/types/cardAccount';
import { money, newRequestNo } from '@/pages/card/accountShared';
import ReadCardButton from './ReadCardButton';

/** 开户目标人员 */
export interface OpenAccountTarget {
  personId: number;
  personName?: string | null;
  personNo?: string | null;
}

export interface OpenAccountModalProps {
  open: boolean;
  target: OpenAccountTarget | null;
  onClose: () => void;
  onSuccess: () => void;
  /** 写入开户流水/日志的备注，用于区分入口来源 */
  defaultRemark?: string;
  /** 密码默认值：人员档案入口默认 1111 */
  defaultPassword?: string;
  /** 外部已加载的开户选项，传了就复用，避免重复请求 */
  options?: CardOpenOptions | null;
  /** 组件内部加载到选项后回传给父级缓存 */
  onOptionsLoaded?: (value: CardOpenOptions) => void;
}

interface OpenFormValues {
  TypeNo: string;
  CardNo?: string;
  CardSn?: string;
  Password?: string;
  ValidDate?: Dayjs | null;
  MainFund?: number | null;
  SmallFund?: number | null;
  Remark?: string;
  ConfirmBlacklist?: boolean;
}

/**
 * 开户弹窗（全系统统一入口）。
 *
 * 「开户与销户」与「人员档案」两处共用本组件，保证两边的开户表单与功能完全一致：
 * 帐户类别、卡号（读卡/手输）、卡序列号、帐户密码、有效期、开户充值、小账户、备注、黑名单确认。
 *
 * IC 卡的开户金额写在卡片上，所以 IC 卡必须同时开卡（卡号必填，先写卡成功才落库）；
 * ID 卡与不填卡号的虚拟账户直接落库。
 */
export default function OpenAccountModal({
  open,
  target,
  onClose,
  onSuccess,
  defaultRemark,
  defaultPassword,
  options,
  onOptionsLoaded,
}: OpenAccountModalProps) {
  const { message, modal } = App.useApp();
  const { reader, config: readerConfig } = useCardReader();
  const [form] = Form.useForm<OpenFormValues>();
  const [saving, setSaving] = useState(false);
  const [cardCheck, setCardCheck] = useState('');
  const [localOptions, setLocalOptions] = useState<CardOpenOptions | null>(null);

  const current = options ?? localOptions;
  const cardTypes = current?.items ?? [];
  const isIcCard = current?.isIcCard === true;

  // 打开时按需加载开户选项并初始化表单
  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    const init = async () => {
      let loaded = options ?? null;
      if (!loaded) {
        try {
          loaded = await fetchOpenOptions();
          if (cancelled) return;
          setLocalOptions(loaded);
          onOptionsLoaded?.(loaded);
        } catch (error) {
          if (!cancelled) message.error(error instanceof Error ? error.message : '读取开户选项失败');
          return;
        }
      }
      const first = loaded.items[0];
      const cardNo = loaded.isPersonNoAsCardNo === 1 ? target.personNo ?? '' : '';
      form.resetFields();
      form.setFieldsValue({
        TypeNo: first?.typeNo ?? '',
        CardNo: cardNo,
        CardSn: '',
        Password: defaultPassword ?? '',
        ValidDate: first ? dayjs().add(first.validity ?? 365, 'day') : null,
        MainFund: 0,
        SmallFund: 0,
        Remark: '',
        ConfirmBlacklist: false,
      });
      setCardCheck('');
      if (cardNo) void verifyCardNo(cardNo, target.personId);
    };
    void init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.personId]);

  const verifyCardNo = async (cardNo: string, personId: number) => {
    if (!cardNo.trim()) {
      setCardCheck('');
      return;
    }
    try {
      const result = await checkCardAvailable(cardNo.trim(), personId);
      setCardCheck(
        result.available
          ? result.blacklisted
            ? '卡号可用（该卡号在黑名单中，需勾选确认）'
            : result.reason
              ? `可用（${result.reason}）`
              : '卡号可用'
          : `不可用：${result.reason ?? ''}`,
      );
    } catch {
      setCardCheck('');
    }
  };

  const submit = async () => {
    if (!target) return;
    let values: OpenFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (cardCheck.startsWith('不可用')) {
      message.error('卡号不可用，请先更换卡号');
      return;
    }

    const currentTarget = target;
    const issuedCardNo = values.CardNo?.trim() || '';
    // IC 卡必须开卡：金额写在卡片上，没有卡号就没有可写的地方
    if (isIcCard && !issuedCardNo) {
      message.error('账户信息登记的卡类型为 IC 卡，开户必须同时读取或输入卡号（金额写在卡片上）');
      return;
    }
    // 只有 IC 卡且填了卡号才需要写卡：ID 卡没有扇区，虚拟账户没有物理卡
    const needWriteCard = Boolean(issuedCardNo) && isIcCard;

    const pwdText = String(values.Password ?? '').trim();
    const cardPassword =
      /^\d{1,5}$/.test(pwdText) && Number(pwdText) <= 65535 ? pwdText.padStart(4, '0') : undefined;
    const personName = String(currentTarget.personName ?? '').trim();
    const canWriteName = readerConfig.writePersonName && personName.length > 0 && Array.from(personName).length <= 4;

    /**
     * 落库。只在「写卡成功」或「无需写卡」之后调用，保证库里不会出现卡内没有数据的账户。
     * resolvedCardSn 是写卡时从卡片读到的物理序列号：操作员没手输卡序列号时用它登记。
     */
    const saveToDb = async (resolvedCardSn?: string) => {
      const cardSn = isIcCard ? String(resolvedCardSn ?? values.CardSn ?? '').trim() : '';
      await openAccount({
        PersonId: currentTarget.personId,
        TypeNo: values.TypeNo,
        CardNo: issuedCardNo || undefined,
        CardSn: cardSn || undefined,
        Password: values.Password?.trim() || undefined,
        ValidDate: values.ValidDate ? values.ValidDate.format('YYYY-MM-DD') : undefined,
        MainFund: values.MainFund ?? 0,
        SmallFund: isIcCard ? values.SmallFund ?? 0 : 0,
        ConfirmBlacklist: values.ConfirmBlacklist === true,
        Remark: values.Remark?.trim() || defaultRemark,
        RequestNo: newRequestNo(),
      });
      message.success('开户完成');
      onSuccess();
      onClose();
    };

    // ID 卡 / 虚拟账户：没有可写的扇区，直接落库
    if (!needWriteCard) {
      setSaving(true);
      try {
        await saveToDb();
      } catch (error) {
        message.error(error instanceof Error ? error.message : '开户失败');
      } finally {
        setSaving(false);
      }
      return;
    }

    // IC 卡：先写卡，写成功后才落库 —— 否则一旦写卡失败，库里会留下一个卡内是空白卡的账户
    modal.confirm({
      title: '请把新卡放到读卡器上',
      width: 480,
      content: (
        <ul style={{ paddingLeft: 18, lineHeight: 1.9, margin: 0 }}>
          <li>卡号：{issuedCardNo}</li>
          <li>
            卡序列号：
            {values.CardSn?.trim() ? (
              values.CardSn.trim()
            ) : (
              <span style={{ color: '#1677ff' }}>未填，写入时自动从卡片读取并登记</span>
            )}
          </li>
          <li>帐户类别：{values.TypeNo}</li>
          <li>主账户：¥{money(values.MainFund ?? 0)}</li>
          {Number(values.SmallFund) > 0 ? <li>小账户：¥{money(values.SmallFund ?? 0)}</li> : null}
          {cardPassword ? <li>帐户密码：{cardPassword}</li> : <li>帐户密码：不写入（帐户密码需为 1~5 位数字）</li>}
          {canWriteName ? <li>姓名：{personName}</li> : null}
          <li style={{ color: '#8c8c8c' }}>
            写入约需 2 秒，写后自动回读校验；<b>写卡成功后才会建立账户</b>，写卡失败不会在系统里留下半开的账户
          </li>
        </ul>
      ),
      okText: '写入卡片并开户',
      cancelText: '取消',
      onOk: async () => {
        setSaving(true);
        let cardWritten = false;
        let needFixForm = false;
        try {
          // 1. 写卡前把「后端一定会在保存时拒绝」的情况先挡掉
          const check = await checkCardAvailable(issuedCardNo, currentTarget.personId);
          if (!check.available) {
            needFixForm = true;
            throw new Error(`卡号 ${issuedCardNo} 不可用：${check.reason ?? '已被占用'}。未写卡，也未开户`);
          }
          if (check.blacklisted && values.ConfirmBlacklist !== true) {
            needFixForm = true;
            throw new Error(
              `卡号 ${issuedCardNo} 在 ${check.blackDate ?? ''} 进入黑名单，请先勾选「确认该卡号在黑名单中仍要开户」。未写卡，也未开户`,
            );
          }
          const smallFund = Number(values.SmallFund ?? 0);
          if (smallFund > 0) {
            const rawMax = cardTypes.find((item) => item.typeNo === values.TypeNo)?.smallAccountMax;
            if (rawMax !== undefined && rawMax !== null) {
              const smallMax = Number(rawMax);
              if (smallMax <= 0) {
                needFixForm = true;
                throw new Error(
                  '「账户信息设置」里的小账户上限为 0，系统不允许转入小账户。' +
                    '请把小账户金额改为 0，或先到「卡务 → 账户信息设置」填写小账户上限后重试。未写卡，也未开户',
                );
              }
              if (smallFund > smallMax) {
                needFixForm = true;
                throw new Error(`小账户金额 ¥${money(smallFund)} 超过上限 ¥${money(smallMax)}。未写卡，也未开户`);
              }
            }
          }

          // 2. 写卡
          if (!reader.isReady) await reader.requestDevice();
          const result = await reader.writeCard(
            {
              cardNo: issuedCardNo,
              cardTypeNo: toCardTypeNo(values.TypeNo),
              password: cardPassword,
              compCode: readerConfig.compCode || undefined,
              mainBalance: values.MainFund ?? 0,
              smallBalance: Number(values.SmallFund ?? 0) > 0 ? values.SmallFund ?? undefined : undefined,
              personName: canWriteName ? personName : undefined,
            },
            { expectCardNo: issuedCardNo },
          );
          cardWritten = true;

          // 卡序列号：操作员没输入就用写卡时读到的卡片物理序列号（IC 卡以卡为准）。
          // 手输值与实物卡不一致时按卡片更正 —— CS 端写卡会拿 ST_Person.Card_SN 复用复核卡片，
          // 库里存错序列号会让这张卡在 CS 侧永远写不进去。
          const typedCardSn = String(values.CardSn ?? '').trim();
          const actualCardSn = String(result.uid ?? '').trim();
          const resolvedCardSn = actualCardSn || typedCardSn;
          if (actualCardSn && typedCardSn !== actualCardSn) {
            form.setFieldValue('CardSn', actualCardSn);
            if (typedCardSn) {
              message.warning(`输入的卡序列号 ${typedCardSn} 与卡片实际序列号 ${actualCardSn} 不一致，已按卡片实际序列号登记`);
            } else {
              message.info(`未填卡序列号，已从卡片读取 ${actualCardSn} 并登记`);
            }
          }

          reportCardWrite({
            cardNo: issuedCardNo,
            personId: currentTarget.personId,
            uid: result.uid,
            scene: 'ISSUE',
            success: true,
            steps: result.steps,
            card: result.card,
          }).catch(() => undefined);

          // 3. 写卡成功才落库
          await saveToDb(resolvedCardSn);
          modal.success({
            title: '开户完成，卡片已写入',
            content: `卡号 ${result.card?.cardNo ?? issuedCardNo}${
              resolvedCardSn ? `，卡序列号 ${resolvedCardSn}` : ''
            }，卡内余额 ¥${money(result.card?.mainBalance ?? 0)}，已回读校验；账户已建立。`,
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : '操作失败';
          if (!cardWritten) {
            message.error(`未写卡，账户也未建立：${text}`);
            if (needFixForm) return;
            throw error instanceof Error ? error : new Error(text);
          }
          modal.error({
            title: '卡片已写入，但账户未保存',
            width: 520,
            content: `卡片已经写好（卡内卡号 ${issuedCardNo}、余额 ¥${money(
              values.MainFund ?? 0,
            )}），但系统里还没有建立账户。排除原因后重新点「开户」即可，卡号保持不变、不需要换卡；同一张卡重复写入是安全的。\n\n${text}`,
          });
        } finally {
          setSaving(false);
        }
      },
    });
  };

  return (
    <Modal
      title={target ? `开户：${target.personName ?? ''}（${target.personNo ?? ''}）` : '开户'}
      open={open}
      onOk={() => void submit()}
      confirmLoading={saving}
      onCancel={onClose}
      okText="确认开户"
      width={720}
      forceRender
      maskClosable={false}
    >
      {isIcCard ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="IC 卡开户：必须同时开卡（金额写在卡片上）"
          description="账户信息登记的卡类型为 IC 卡，开户金额写在卡片里，因此卡号必填。点「确认开户」后先把卡号、帐户类别、金额写进卡片并回读校验，写卡成功才在系统里建立账户；写卡失败不会留下「库里有账户、卡里是空白卡」的半开状态。卡序列号没手工录入时，写卡会一并从卡片读取并登记。"
        />
      ) : (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`当前卡类型为「${current?.cardType || '未设置'}」，可不开卡开户`}
          description="卡号留空即建立虚拟账户（不开卡），后续可在「已开户账户」或人员档案中用「开卡」绑定实体卡。"
        />
      )}
      <Form form={form} layout="vertical">
        <div className="card-form-grid">
          <Form.Item name="TypeNo" label="帐户类别" rules={[{ required: true, message: '请选择帐户类别' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={cardTypes.map((item) => ({
                value: item.typeNo,
                label: `${item.typeNo} ${item.typeName ?? ''}（有效期 ${item.validity ?? 0} 天）`,
              }))}
              onChange={(value) => {
                const type = cardTypes.find((item) => item.typeNo === value);
                if (type) form.setFieldValue('ValidDate', dayjs().add(type.validity ?? 365, 'day'));
              }}
            />
          </Form.Item>
          <Form.Item
            name="CardNo"
            label="卡号"
            rules={
              isIcCard
                ? [{ required: true, message: 'IC 卡金额写在卡片上，开户必须同时读取或输入卡号' }]
                : undefined
            }
            extra={
              cardCheck ||
              (isIcCard
                ? 'IC 卡必须开卡：点「读卡」读取卡片，或手工输入卡号'
                : 'ID 卡：卡号即卡片序列号，点「读序列号」自动带入；留空表示不绑定卡片')
            }
            validateStatus={cardCheck.startsWith('不可用') ? 'error' : undefined}
          >
            <Input
              maxLength={12}
              placeholder={isIcCard ? '最长 12 位' : 'ID 卡序列号，最长 12 位'}
              addonAfter={
                <ReadCardButton
                  size="small"
                  type="text"
                  withDiagnostics={false}
                  text={isIcCard ? '读卡' : '读序列号'}
                  title={
                    isIcCard ? '用本机读卡器读取 IC 卡卡号与卡序列号' : '用本机读卡器读取 ID 卡序列号，序列号即卡号'
                  }
                  onCardNoRead={(result) => {
                    if (!result.cardNo) {
                      message.warning(
                        isIcCard
                          ? '这是一张空白卡，卡内还没有卡号，可手工输入卡号后发卡'
                          : '没有读到 ID 卡序列号，请重新贴卡或手工输入卡号',
                      );
                      return;
                    }
                    form.setFieldValue('CardNo', result.cardNo);
                    form.setFieldValue('CardSn', isIcCard ? result.serial : undefined);
                    if (target) void verifyCardNo(result.cardNo, target.personId);
                  }}
                />
              }
              onBlur={(event) => {
                if (target) void verifyCardNo(event.target.value, target.personId);
              }}
            />
          </Form.Item>
          <Form.Item
            name="CardSn"
            label="卡序列号"
            extra={
              isIcCard
                ? '仅 IC 卡需要录入，最长 12 位，写入 ST_Person.Card_SN；留空则在写卡时自动从卡片读取并登记'
                : `账户信息登记的卡类型为「${current?.cardType || '未设置'}」，不是 IC 卡，不启用卡序列号（卡号已存序列号）`
            }
          >
            <Input maxLength={12} disabled={!isIcCard} placeholder={isIcCard ? '留空则写卡时自动读取' : '仅 IC 卡可填'} />
          </Form.Item>
          <Form.Item name="Password" label="帐户密码" extra="留空表示开户后不设密码；按 CS EncryptStr 加密存入 Card_Password">
            <Input.Password maxLength={20} autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="ValidDate" label="有效期" extra="默认取帐户类别的有效天数，可手工调整">
            <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item
            name="MainFund"
            label="开户充值（主账户）"
            extra={isIcCard ? 'IC 卡开户会把这笔金额写入卡片主账户' : '充值流水 ST_SupplyFund.Card_Balance 记充值前余额（开户时为 0）'}
          >
            <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="SmallFund"
            label="小账户初始金额"
            extra={
              isIcCard
                ? '仅 IC 卡可转入小账户（电子钱包）'
                : `账户信息登记的卡类型为「${current?.cardType || '未设置'}」，不是 IC 卡，不支持小账户`
            }
          >
            <InputNumber min={0} max={99999999} precision={2} style={{ width: '100%' }} disabled={!isIcCard} />
          </Form.Item>
          <Form.Item name="Remark" label="备注">
            <Input maxLength={50} />
          </Form.Item>
        </div>
        {cardCheck ? (
          <Alert
            style={{ marginBottom: 12 }}
            type={cardCheck.startsWith('不可用') ? 'error' : 'info'}
            showIcon
            message={cardCheck}
          />
        ) : null}
        <Form.Item name="ConfirmBlacklist" valuePropName="checked">
          <Checkbox>卡号曾进入黑名单，已核实可以继续开户</Checkbox>
        </Form.Item>
      </Form>
    </Modal>
  );
}
