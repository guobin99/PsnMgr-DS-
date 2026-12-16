import { useCallback, useState } from 'react';
import { Alert, App, Button, Checkbox, Collapse, Descriptions, Form, Input, InputNumber, Modal, Switch } from 'antd';
import { ReloadOutlined, WalletOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import {
  fetchRechargeContext,
  fetchRechargeRecord,
  fetchRechargeRecords,
  submitRecharge,
} from '@/services/cardFund';
import type { CardRechargeContext, CardRechargeResult } from '@/types/cardFund';
import type { IcCardInfo } from '@/services/cardReader';
import { newRequestNo as makeRequestNo, cardStateText } from './accountShared';
import {
  FundAccountPanel,
  FundBalanceCards,
  FundBlockedAlert,
  FundEmptyWorkspace,
  FundPersonAside,
  FundQuickAmounts,
  FundRecordSection,
  FundVoucherPanel,
  fundDisplayAmounts,
  amountRule,
  toMoneyText,
  type VoucherData,
} from './fundShared';

interface RechargeFormValues {
  Amount?: number;
  SmallAmount?: number;
  TransferToSmall?: boolean;
  ClearSubsidy?: boolean;
  CardWritten?: boolean;
  Remark?: string;
}

/**
 * 充值存款：左查询右表单。
 * 主账户只增加「充值额减小账户额」，勾选转小账户时另写 ST_TransferAccount，
 * 且不更新 ST_Card.Card_SmallBalance（与 CS 一致，避免与终端回传双计）。
 */
export default function RechargePage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [form] = Form.useForm<RechargeFormValues>();

  const [cardNo, setCardNo] = useState('');
  const [personId, setPersonId] = useState<number | undefined>();
  const [detail, setDetail] = useState<CardRechargeContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [voucher, setVoucher] = useState<VoucherData | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [requestNo, setRequestNo] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState<RechargeFormValues | null>(null);
  const [tailInput, setTailInput] = useState('');
  const [scannedCard, setScannedCard] = useState<IcCardInfo | null>(null);

  const amount = Form.useWatch('Amount', form);
  const smallAmount = Form.useWatch('SmallAmount', form);
  const transferToSmall = Form.useWatch('TransferToSmall', form);

  const context = detail?.context;
  const limits = detail?.limits;
  const amounts = fundDisplayAmounts(context, scannedCard);
  const dbBefore = context?.balance ?? 0;
  const before = amounts.balance;
  const smallBefore = amounts.smallBalance;
  const smallMax = limits?.smallAccountMax ?? 0;
  const netAmount = (Number(amount) || 0) - (transferToSmall ? Number(smallAmount) || 0 : 0);
  const afterBalance = before + netAmount;

  /** 卡状态与人员状态不允许记账时，提交按钮置灰并给出原因 */
  const blockedReason = !context
    ? '请先读取账户'
    : context.personIsDel
      ? '人员已注销，不能办理充值'
      : context.cardState !== 0
        ? `卡状态为${cardStateText(context.cardState)}，不能充值`
        : null;

  const loadContext = useCallback(
    async (params: { personId?: number; cardNo?: string }, options?: { keepVoucher?: boolean }) => {
      setLoading(true);
      try {
        const result = await fetchRechargeContext(params);
        setDetail(result);
        setPersonId(result.context.personId);
        setCardNo(result.context.cardNo ?? '');
        if (!options?.keepVoucher) setVoucher(null);
        form.resetFields();
        form.setFieldsValue({
          ClearSubsidy: true,
          CardWritten: false,
          TransferToSmall: false,
          Remark: result.limits.defaultRemark ?? '窗口充值',
        });
      } catch (error) {
        setDetail(null);
        message.error(error instanceof Error ? error.message : '读取账户失败');
      } finally {
        setLoading(false);
      }
    },
    [form, message],
  );

  const handleReadCard = (value?: string) => {
    setScannedCard(null);
    const text = (value ?? cardNo).trim();
    if (!text && !personId) {
      message.warning('请输入卡号或从左侧选择人员');
      return;
    }
    loadContext(text ? { cardNo: text } : { personId });
  };

  /** 清空当前账户，回到未读取状态 */
  const handleReset = () => {
    setDetail(null);
    setScannedCard(null);
    setPersonId(undefined);
    setCardNo('');
    setVoucher(null);
    form.resetFields();
  };

  const openConfirm = async () => {
    if (!context) return;
    const values = await form.validateFields();
    const paid = Number(values.Amount) || 0;
    const small = values.TransferToSmall ? Number(values.SmallAmount) || 0 : 0;
    if (small > paid) {
      message.error('转账金额不能大于本次充值金额');
      return;
    }
    if (small > 0 && smallMax <= 0) {
      message.error('卡务参数未设置小账户上限，不允许转入小账户，请先在账户信息设置中配置');
      return;
    }
    if (small > 0 && smallBefore + small > smallMax) {
      message.error(`超出小账户上限：上限 ${smallMax.toFixed(2)} 元，当前占用 ${smallBefore.toFixed(2)} 元`);
      return;
    }
    if (limits?.requireCardWritten && !values.CardWritten) {
      message.error('写卡未完成，不允许记账，请重新读卡写卡');
      return;
    }
    setPending(values);
    setTailInput('');
    setRequestNo(makeRequestNo());
    setConfirmOpen(true);
  };

  const submit = async () => {
    if (!context || !pending) return;
    setSubmitting(true);
    try {
      const result: CardRechargeResult = await submitRecharge({
        PersonId: context.personId,
        CardNo: context.cardNo ?? undefined,
        Amount: toMoneyText(pending.Amount),
        SmallAmount: pending.TransferToSmall ? toMoneyText(pending.SmallAmount) : undefined,
        BeforeBalance: toMoneyText(dbBefore),
        CardBalance: amounts.source === 'card' ? toMoneyText(amounts.balance) : undefined,
        ClearSubsidy: pending.ClearSubsidy !== false,
        Remark: pending.Remark?.trim() || undefined,
        RequestNo: requestNo,
        CardWritten: pending.CardWritten === true,
      });
      const nextMainBalance = result.cardAfterBalance ?? afterBalance;
      setVoucher({
        title: '充值凭证',
        voucherNo: result.voucherNo,
        cardNo: result.cardNo,
        amount: result.amount,
        beforeBalance: result.cardBeforeBalance ?? result.beforeBalance,
        afterBalance: result.cardAfterBalance ?? result.afterBalance,
        opUser: result.opUser,
        opTime: result.opTime,
        extra: [
          ['转入小账户', `¥${toMoneyText(result.smallTransfer)}`],
          ['补贴处理', result.subsidyCleared ? '已按帐户类别规则清空' : '未清空'],
        ],
      });
      if (result.duplicate) message.warning('重复提交，已返回首次充值结果');
      else message.success(`充值成功，凭证号 ${result.voucherNo ?? '-'}`);
      setRequestNo('');
      setConfirmOpen(false);
      setPending(null);
      // 交易成功后不丢弃卡片口径：把读卡快照更新为本次写卡后的新余额
      setScannedCard((prev) =>
        prev && typeof prev.mainBalance === 'number'
          ? {
              ...prev,
              mainBalance: nextMainBalance,
              smallBalance: smallBefore + (transferToSmall ? Number(smallAmount) || 0 : 0),
            }
          : prev,
      );
      setRefreshToken((prev) => prev + 1);
      await loadContext({ personId: context.personId }, { keepVoucher: true });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '充值失败');
    } finally {
      setSubmitting(false);
    }
  };

  const tailMatched = /^\d{4}$/.test(tailInput) && tailInput === (context?.cardNo ?? '').slice(-4);

  return (
    <div className="system-page fund-page">
      <aside>
        <FundPersonAside
          onReadCard={handleReadCard}
          loading={loading}
          activePersonId={personId}
          onSelectPerson={(id) => {
            setScannedCard(null);
            loadContext({ personId: id });
          }}
          hint="读卡成功后人员选择被锁定，防止读卡与人员错配"
          onScanCard={(card) => {
            if (!card.cardNo) {
              message.warning('这是一张空白卡，卡内还没有卡号');
              return;
            }
            setCardNo(card.cardNo);
            setScannedCard(card);
            loadContext({ cardNo: card.cardNo });
          }}
        />
      </aside>

      <section className="system-workspace">
        <div className="system-toolbar fund-page-toolbar">
          <div className="fund-page-heading">
            <span className="card-toolbar-label">充值存款</span>
            <small>主账户充值，可按需转入小账户</small>
          </div>
          <div className="fund-page-actions">
            <Button icon={<ReloadOutlined />} onClick={() => handleReadCard()} loading={loading}>
              重新读取
            </Button>
            <Button onClick={handleReset} disabled={!detail}>
              清空
            </Button>
          </div>
        </div>

        {blockedReason && detail ? <FundBlockedAlert message={blockedReason} /> : null}
        {!detail ? (
          <FundEmptyWorkspace
            title="读取账户后即可办理充值"
            description="先核对持卡人身份和当前余额，再录入本次充值金额。"
            steps={['读取卡号或检索并选择人员', '核对账户状态、余额与本次金额', '确认卡号末四位，完成记账']}
            tips={['人员和卡状态正常时才允许充值', 'IC 卡按系统要求先写卡后记账', '转入小账户的金额从本次充值中扣除']}
          />
        ) : (
          <div className="fund-detail-layout">
            <div className="fund-info-column">
              <FundAccountPanel context={detail.context} />
              <FundBalanceCards context={detail.context} amounts={amounts} />

              {voucher ? <FundVoucherPanel voucher={voucher} onClose={() => setVoucher(null)} /> : null}

              <FundRecordSection
                title="充值记录"
                amountLabel="充值金额"
                personId={personId}
                query={fetchRechargeRecords}
                detail={fetchRechargeRecord}
                refreshToken={refreshToken}
              />
            </div>

            <section className="fund-action-panel">
              <div className="fund-action-heading">
                <div>
                  <strong>充值办理</strong>
                  <span>金额单位：人民币元</span>
                </div>
                <WalletOutlined />
              </div>

              {limits?.isIcCard && limits.requireCardWritten ? (
                <Alert className="fund-compact-alert" type="info" showIcon message="IC 卡需先写卡，再确认充值" />
              ) : null}

              <Form form={form} layout="vertical" disabled={Boolean(blockedReason)}>
                <Form.Item
                  name="Amount"
                  label="充值金额"
                  className="fund-amount-field"
                  rules={[amountRule({ max: limits?.maxAmount })]}
                  extra={limits?.maxAmount ? `单笔上限 ¥${toMoneyText(limits.maxAmount)}` : '单笔不限'}
                >
                  <InputNumber size="large" prefix="¥" controls={false} min={0} precision={2} placeholder="0.00" />
                </Form.Item>
                <FundQuickAmounts
                  values={[50, 100, 200, 500]}
                  disabled={Boolean(blockedReason)}
                  onSelect={(value) => form.setFieldsValue({ Amount: value })}
                />

                <div className="fund-result-preview">
                  <div>
                    <span>充值后主账户</span>
                    <strong>¥{toMoneyText(afterBalance)}</strong>
                  </div>
                  <small>本次主账户增加 ¥{toMoneyText(netAmount)}</small>
                </div>

                <div className="fund-option-block">
                  <Form.Item name="TransferToSmall" label="转入小账户" valuePropName="checked">
                    <Switch checkedChildren="转入" unCheckedChildren="不转" />
                  </Form.Item>
                  <span>从本次充值金额中划转，不额外收取现金</span>
                  {transferToSmall ? (
                    <Form.Item
                      name="SmallAmount"
                      label="转账金额"
                      rules={[amountRule({ max: limits?.maxAmount, allowZero: true, label: '转账金额' })]}
                      extra={`小账户当前 ¥${toMoneyText(smallBefore)}，上限 ¥${toMoneyText(smallMax)}`}
                    >
                      <InputNumber style={{ width: '100%' }} min={0} precision={2} placeholder="0.00" />
                    </Form.Item>
                  ) : null}
                </div>

                <Form.Item name="CardWritten" valuePropName="checked" className="fund-write-check">
                  <Checkbox disabled={!limits?.isIcCard}>已通过读卡器写入卡内</Checkbox>
                </Form.Item>

                {limits?.isIcCard && context ? (
                  <div style={{ marginBottom: 12 }}>
                    <WriteCardButton
                      block
                      size="small"
                      scene="RECHARGE"
                      personId={context.personId}
                      expectCardNo={context.cardNo ?? undefined}
                      text={`写入卡内余额 ¥${toMoneyText(afterBalance)}`}
                      tooltip="把充值后的主账户金额写入卡片（12/2 与 13/2 备份块），成功后自动勾选上方「已写入卡内」"
                      disabled={Boolean(blockedReason) || !(Number(amount) > 0) || submitting}
                      payload={() => ({
                        mainBalance: afterBalance,
                        smallBalance:
                          transferToSmall && Number(smallAmount) > 0 ? smallBefore + (Number(smallAmount) || 0) : undefined,
                      })}
                      onWritten={() => form.setFieldsValue({ CardWritten: true })}
                    />
                  </div>
                ) : null}

                <Collapse
                  ghost
                  className="fund-advanced-options"
                  items={[
                    {
                      key: 'advanced',
                      label: '备注与补贴处理',
                      children: (
                        <>
                          <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '不超过 50 个字' }]}>
                            <Input maxLength={50} placeholder="窗口充值" />
                          </Form.Item>
                          <Form.Item name="ClearSubsidy" valuePropName="checked">
                            <Checkbox>按账户类别规则清空补贴余额</Checkbox>
                          </Form.Item>
                        </>
                      ),
                    },
                  ]}
                />

                <div className="fund-submit-summary">
                  <span>应收现金</span>
                  <strong>¥{toMoneyText(amount)}</strong>
                </div>
                <Button
                  type="primary"
                  size="large"
                  block
                  icon={<WalletOutlined />}
                  loading={submitting}
                  disabled={Boolean(blockedReason) || !has('card:recharge:deposit')}
                  onClick={openConfirm}
                >
                  确认充值{Number(amount) > 0 ? ` ¥${toMoneyText(amount)}` : ''}
                </Button>
                <Button type="text" block onClick={() => form.resetFields()} disabled={submitting}>
                  重置表单
                </Button>
                {!has('card:recharge:deposit') ? <span className="fund-permission-hint">当前账号无充值办理权限</span> : null}
              </Form>
            </section>
          </div>
        )}
      </section>

      <Modal
        title="确认充值"
        open={confirmOpen}
        onOk={submit}
        confirmLoading={submitting}
        okText={`确认充值 ¥${toMoneyText(pending?.Amount)}`}
        okButtonProps={{ disabled: !tailMatched }}
        onCancel={() => {
          setConfirmOpen(false);
          setPending(null);
        }}
        destroyOnClose
      >
        <div className="fund-confirm-amount">
          <span>本次充值</span>
          <strong>¥{toMoneyText(pending?.Amount)}</strong>
          <small>
            {context?.personName || '-'} · {context?.cardNo || '-'}
          </small>
        </div>
        <Descriptions size="small" column={1}>
          <Descriptions.Item label="人员">
            {context?.personName || '-'}（{context?.personNo || '-'}）
          </Descriptions.Item>
          <Descriptions.Item label="转账金额">
            {pending?.TransferToSmall ? `¥${toMoneyText(pending?.SmallAmount)}` : '不转小账户'}
          </Descriptions.Item>
          <Descriptions.Item label="充值后余额">¥{toMoneyText(afterBalance)}</Descriptions.Item>
          <Descriptions.Item label="应收现金">¥{toMoneyText(pending?.Amount)}</Descriptions.Item>
        </Descriptions>
        <Alert
          style={{ margin: '12px 0' }}
          type="warning"
          showIcon
          message="请核对卡号末四位"
          description="输入卡号后四位后才可提交，避免读卡与人员错配。"
        />
        <Input
          size="large"
          className="fund-tail-input"
          value={tailInput}
          maxLength={4}
          placeholder="卡号末四位"
          onChange={(event) => setTailInput(event.target.value.replace(/\D/g, ''))}
        />
      </Modal>
    </div>
  );
}
