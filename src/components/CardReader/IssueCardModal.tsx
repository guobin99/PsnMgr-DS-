import { useEffect, useState } from 'react';
import { Alert, App, Checkbox, Form, Input, Modal, Typography } from 'antd';
import { useCardReader } from '@/hooks/useCardReader';
import { checkCardAvailable, fetchAccount, issueCard } from '@/services/cardAccount';
import { reportCardWrite } from '@/services/cardReaderApi';
import { toCardTypeNo } from '@/services/cardReader';
import type { CardAccountRow, CardOpenOptions } from '@/types/cardAccount';
import { money, newRequestNo } from '@/pages/card/accountShared';
import ReadCardButton from './ReadCardButton';

/** 开卡弹窗的目标人员：已开户（有帐户类别）但未填卡号的虚拟账户 */
export interface IssueCardTarget {
  personId: number;
  personName?: string | null;
  personNo?: string | null;
  cardTypeNo?: string | null;
  cardTypeName?: string | null;
}

export interface IssueCardModalProps {
  open: boolean;
  target: IssueCardTarget | null;
  options: CardOpenOptions | null;
  onClose: () => void;
  onSuccess: () => void;
}

interface IssueFormValues {
  CardNo: string;
  CardSn?: string;
  Password?: string;
  Remark?: string;
  ConfirmBlacklist: boolean;
}

/**
 * 开卡弹窗：为「已开户但未填卡号」的虚拟账户绑定实体卡号。
 * 开户时卡号为空即未开卡，操作员通过本弹窗读卡/填卡号完成开卡。
 * IC 卡在写入卡片并回读校验通过后才落库；ID 卡/虚拟卡直接落库。
 * 只回写人员卡号，不动余额与流水（开户时已建立）。
 */
export default function IssueCardModal({ open, target, options, onClose, onSuccess }: IssueCardModalProps) {
  const { message, modal } = App.useApp();
  const { reader, config: readerConfig } = useCardReader();
  const [form] = Form.useForm<IssueFormValues>();
  const [saving, setSaving] = useState(false);
  const [cardCheck, setCardCheck] = useState('');
  // 开卡时要把库里的余额写进卡片（IC 卡金额以卡内为准），所以先取一次账户详情
  const [account, setAccount] = useState<CardAccountRow | null>(null);

  const isIcCard = options?.isIcCard === true;

  useEffect(() => {
    if (open && target) {
      setAccount(null);
      void fetchAccount(target.personId)
        .then(setAccount)
        .catch(() => setAccount(null));
    }
  }, [open, target?.personId]);

  useEffect(() => {
    if (open && target) {
      form.resetFields();
      form.setFieldsValue({
        CardNo: '',
        CardSn: '',
        Password: '1111',
        Remark: '',
        ConfirmBlacklist: false,
      });
      setCardCheck('');
    }
  }, [open, target, form]);

  const verifyCardNo = async (cardNo: string, personId: number) => {
    if (!cardNo.trim()) {
      setCardCheck('');
      return;
    }
    try {
      const check = await checkCardAvailable(cardNo, personId);
      if (check.available) {
        setCardCheck(check.blacklisted ? '卡号可用（该卡号在黑名单中，需勾选确认）' : '卡号可用');
      } else {
        setCardCheck(`不可用：${check.reason ?? '已被占用'}`);
      }
    } catch (error) {
      setCardCheck('卡号校验失败：' + (error instanceof Error ? error.message : '未知错误'));
    }
  };

  const submit = async () => {
    if (!target) return;
    const values = await form.validateFields();
    const cardNo = values.CardNo?.trim() || '';
    if (!cardNo) {
      message.error('请填写卡号');
      return;
    }
    if (cardCheck.startsWith('不可用')) {
      message.error('卡号不可用，请先更换卡号');
      return;
    }
    if (cardNo.length > 12) {
      message.error('卡号长度不能超过 12 位');
      return;
    }

    const current = target;
    const personName = String(current.personName ?? '').trim();
    const canWriteName =
      readerConfig.writePersonName && personName.length > 0 && Array.from(personName).length <= 4;
    const password = values.Password?.trim() || undefined;
    const cardPassword =
      password && /^\d{1,5}$/.test(password) && Number(password) <= 65535
        ? password.padStart(4, '0')
        : undefined;

    /** 落库。resolvedCardSn 是写卡时从卡片读到的物理序列号，操作员没手输时用它登记 */
    const saveToDb = async (resolvedCardSn?: string) => {
      const cardSn = isIcCard ? String(resolvedCardSn ?? values.CardSn ?? '').trim() : '';
      await issueCard(current.personId, {
        CardNo: cardNo,
        CardSn: cardSn || undefined,
        Password: password,
        ConfirmBlacklist: values.ConfirmBlacklist === true,
        Remark: values.Remark?.trim() || undefined,
        RequestNo: newRequestNo(),
      });
      message.success('开卡完成');
      onSuccess();
    };

    // 非 IC 卡：没有可写扇区，直接落库
    if (!isIcCard) {
      setSaving(true);
      try {
        await saveToDb();
      } catch (error) {
        message.error(error instanceof Error ? error.message : '开卡失败');
      } finally {
        setSaving(false);
      }
      return;
    }

    // IC 卡：先复核卡号 → 写卡并回读 → 成功才落库
    modal.confirm({
      title: '请把新卡放到读卡器上',
      width: 480,
      content: (
        <ul style={{ paddingLeft: 18, lineHeight: 1.9, margin: 0 }}>
          <li>卡号：{cardNo}</li>
          <li>
            卡序列号：
            {values.CardSn?.trim() ? (
              values.CardSn.trim()
            ) : (
              <span style={{ color: '#1677ff' }}>未填，写入时自动从卡片读取并登记</span>
            )}
          </li>
          <li>人员：{personName || current.personNo || `#${current.personId}`}</li>
          {current.cardTypeName ? <li>帐户类别：{current.cardTypeName}</li> : null}
          <li>
            卡内金额：主账户 ¥{money(account?.balance ?? 0)}
            {(account?.smallBalance ?? 0) > 0 ? `，小账户 ¥${money(account?.smallBalance ?? 0)}` : ''}
          </li>
          {cardPassword ? <li>帐户密码：{cardPassword}</li> : <li>帐户密码：不写入卡片（需为 1~5 位数字）</li>}
          {canWriteName ? <li>姓名：{personName}</li> : null}
          <li style={{ color: '#8c8c8c' }}>
            写入约需 2 秒，写后自动回读校验；<b>写卡成功后才会绑定卡号</b>
          </li>
        </ul>
      ),
      okText: '写入卡片并开卡',
      cancelText: '取消',
      onOk: async () => {
        setSaving(true);
        let cardWritten = false;
        let needFixForm = false;
        try {
          const check = await checkCardAvailable(cardNo, current.personId);
          if (!check.available) {
            needFixForm = true;
            throw new Error(`卡号 ${cardNo} 不可用：${check.reason ?? '已被占用'}。未写卡，也未开卡`);
          }
          if (check.blacklisted && values.ConfirmBlacklist !== true) {
            needFixForm = true;
            throw new Error(
              `卡号 ${cardNo} 在 ${check.blackDate ?? ''} 进入黑名单，请先勾选「确认该卡号在黑名单中仍要开卡」。未写卡，也未开卡`,
            );
          }

          if (!reader.isReady) await reader.requestDevice();
          const result = await reader.writeCard(
            {
              cardNo,
              cardTypeNo: toCardTypeNo(current.cardTypeNo ?? ''),
              password: cardPassword,
              compCode: readerConfig.compCode || undefined,
              mainBalance: account?.balance ?? 0,
              smallBalance: (account?.smallBalance ?? 0) > 0 ? account?.smallBalance ?? undefined : undefined,
              personName: canWriteName ? personName : undefined,
            },
            { expectCardNo: cardNo },
          );
          cardWritten = true;

          // 卡序列号：没手输就用写卡时读到的卡片物理序列号；手输与卡片不一致时按卡片更正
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
            cardNo,
            personId: current.personId,
            uid: result.uid,
            scene: 'ISSUE',
            success: true,
            steps: result.steps,
            card: result.card,
          }).catch(() => undefined);

          await saveToDb(resolvedCardSn);
          modal.success({
            title: '开卡完成，卡片已写入',
            content: `卡号 ${result.card?.cardNo ?? cardNo}${
              resolvedCardSn ? `，卡序列号 ${resolvedCardSn}` : ''
            }，已回读校验；人员卡号已绑定。`,
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : '操作失败';
          if (!cardWritten) {
            message.error(`未写卡，也未开卡：${text}`);
            if (needFixForm) return;
            throw error instanceof Error ? error : new Error(text);
          }
          modal.error({
            title: '卡片已写入，但卡号未绑定',
            width: 520,
            content: (
              <div style={{ lineHeight: 1.9 }}>
                <Typography.Paragraph style={{ marginBottom: 8 }}>{text}</Typography.Paragraph>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                  卡片已经写好（卡内卡号 {cardNo}），但系统里还没有绑定卡号。
                  排除原因后重新点「开卡」即可，卡号保持不变；同一张卡重复写入是安全的。
                </Typography.Paragraph>
              </div>
            ),
          });
        } finally {
          setSaving(false);
        }
      },
    });
  };

  return (
    <Modal
      title="开卡"
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText="开卡"
      cancelText="取消"
      confirmLoading={saving}
      destroyOnClose
      width={520}
    >
      {target ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`为 ${target.personName || target.personNo || `#${target.personId}`} 绑定卡号`}
          description={
            isIcCard
              ? '该人员已开户但未填卡号。IC 卡的金额写在卡片上，开卡会把库内余额写入卡片并回读校验；不改动帐户余额与流水。'
              : '该人员已开户但未填卡号（虚拟账户），开卡仅绑定卡号，不改动帐户余额与流水。'
          }
        />
      ) : null}
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item
          label="卡号"
          name="CardNo"
          rules={[{ required: true, message: '请填写或读取卡号' }, { max: 12, message: '卡号最长 12 位' }]}
          extra={cardCheck || (isIcCard ? '可读 IC 卡或手工输入' : '读 ID 卡序列号或手工输入')}
        >
          <Input
            maxLength={12}
            placeholder={isIcCard ? '最长 12 位' : 'ID 卡序列号，最长 12 位'}
            addonAfter={
              <ReadCardButton
                variant="icon"
                size="small"
                text={isIcCard ? '读卡' : '读序列号'}
                onCardNoRead={(result) => {
                  if (!result.cardNo) {
                    message.warning(isIcCard ? '这是一张空白卡，卡内还没有卡号，可手工输入卡号后开卡' : '没有读到序列号，请重新贴卡或手工输入');
                    return;
                  }
                  form.setFieldValue('CardNo', result.cardNo);
                  if (isIcCard) form.setFieldValue('CardSn', result.serial);
                  void verifyCardNo(result.cardNo, target?.personId ?? 0);
                }}
              />
            }
            onChange={(e) => {
              const value = e.target.value?.trim() || '';
              if (value) void verifyCardNo(value, target?.personId ?? 0);
              else setCardCheck('');
            }}
          />
        </Form.Item>
        {isIcCard ? (
          <Form.Item label="卡序列号" name="CardSn" extra="仅 IC 卡启用，读卡时自动回填；留空则写卡时自动从卡片读取并登记">
            <Input maxLength={12} placeholder="留空则写卡时自动读取" />
          </Form.Item>
        ) : null}
        <Form.Item label="帐户密码" name="Password" extra="可选；开卡时留空则不修改帐户密码；写入卡片需为 1~5 位数字">
          <Input maxLength={12} placeholder="默认 1111" />
        </Form.Item>
        <Form.Item label="备注" name="Remark">
          <Input.TextArea rows={2} maxLength={200} placeholder="可选" />
        </Form.Item>
        <Form.Item name="ConfirmBlacklist" valuePropName="checked">
          <Checkbox>确认该卡号在黑名单中仍要开卡</Checkbox>
        </Form.Item>
      </Form>
    </Modal>
  );
}
