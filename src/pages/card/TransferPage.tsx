import { useCallback, useState } from 'react';
import { Alert, App, Button, Checkbox, Collapse, Descriptions, Form, Input, InputNumber, Modal } from 'antd';
import { ReloadOutlined, SwapOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import { fetchTransferContext, fetchTransferRecord, fetchTransferRecords, submitTransfer } from '@/services/cardFund';
import type { CardTransferContext, CardTransferResult } from '@/types/cardFund';
import type { IcCardInfo } from '@/services/cardReader';
import { cardStateText, money, newRequestNo as makeRequestNo } from './accountShared';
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

interface TransferFormValues {
  Amount?: number;
  Password?: string;
  Remark?: string;
  CardWritten?: boolean;
}

/**
 * 小金额转账：把主账户的一部分划入卡内小账户，仅 IC 卡可用。
 * 转账不扣帐户类别保底余额，也不更新 ST_Card.Card_SmallBalance（与 CS 一致，避免与终端回传双计）。
 */
export default function TransferPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [form] = Form.useForm<TransferFormValues>();

  const [cardNo, setCardNo] = useState('');
  const [personId, setPersonId] = useState<number | undefined>();
  const [detail, setDetail] = useState<CardTransferContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [voucher, setVoucher] = useState<VoucherData | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [requestNo, setRequestNo] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [tailInput, setTailInput] = useState('');
  const [scannedCard, setScannedCard] = useState<IcCardInfo | null>(null);

  const amount = Form.useWatch('Amount', form);
  const context = detail?.context;
  const limits = detail?.limits;
  const amounts = fundDisplayAmounts(context, scannedCard);
  const dbBefore = context?.balance ?? 0;
  const before = amounts.balance;
  const smallBefore = amounts.smallBalance;
  const smallMax = limits?.smallAccountMax ?? 0;
  // 界面额度按卡片实读余额计算；服务端仍按库内余额校验
  const transferable = Math.max(0, before);
  const smallAvailable = Math.max(0, smallMax - smallBefore);
  const numericAmount = Number(amount) || 0;
  const afterBalance = before - numericAmount;
  const afterSmall = smallBefore + numericAmount;
  const overSmallMax = (limits?.checkSmallMax ?? false) && numericAmount > 0 && numericAmount > smallAvailable;

  const blockedReason = !context
    ? '请先读取账户'
    : context.personIsDel
      ? '人员已注销，不能办理转账'
      : !limits?.isIcCard
        ? '该卡不是 IC 卡，不支持小账户转账'
        : context.cardState !== 0
          ? `卡状态为${cardStateText(context.cardState)}，不能转账`
          : null;

  const loadContext = useCallback(
    async (params: { personId?: number; cardNo?: string }, options?: { keepVoucher?: boolean }) => {
      setLoading(true);
      try {
        const result = await fetchTransferContext(params);
        setDetail(result);
        setPersonId(result.context.personId);
        setCardNo(result.context.cardNo ?? '');
        if (!options?.keepVoucher) setVoucher(null);
        form.resetFields();
        form.setFieldsValue({
          CardWritten: false,
          Remark: result.limits.defaultRemark ?? '窗口转账',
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
    if (paid > transferable) {
      message.error(`超出可转账额：可转 ${transferable.toFixed(2)} 元`);
      return;
    }
    if (overSmallMax) {
      message.error(`超出小账户上限，可转入 ${smallAvailable.toFixed(2)} 元`);
      return;
    }
    if (limits?.requireCardWritten && !values.CardWritten) {
      message.error('写卡未完成，不允许记账，请重新读卡写卡');
      return;
    }
    setTailInput('');
    setRequestNo(makeRequestNo());
    setConfirmOpen(true);
  };

  const submit = async () => {
    if (!context) return;
    const values = form.getFieldsValue();
    setSubmitting(true);
    try {
      const result: CardTransferResult = await submitTransfer({
        PersonId: context.personId,
        CardNo: context.cardNo ?? undefined,
        Amount: toMoneyText(values.Amount),
        BeforeBalance: toMoneyText(dbBefore),
        CardBalance: amounts.source === 'card' ? toMoneyText(amounts.balance) : undefined,
        Password: values.Password,
        Remark: values.Remark?.trim() || undefined,
        RequestNo: requestNo,
        CardWritten: values.CardWritten === true,
      });
      const nextMainBalance = result.cardAfterBalance ?? afterBalance;
      setVoucher({
        title: '转账凭证',
        voucherNo: result.voucherNo,
        cardNo: result.cardNo,
        amount: result.amount,
        beforeBalance: result.cardBeforeBalance ?? result.beforeBalance,
        afterBalance: result.cardAfterBalance ?? result.afterBalance,
        opUser: result.opUser,
        opTime: result.opTime,
        extra: [
          ['转账后小账户（库内）', `¥${toMoneyText(result.smallBalanceAfter)}`],
          ['补贴处理', result.subsidyCleared ? '已按帐户类别规则清空' : '未清空'],
        ],
      });
      if (result.duplicate) message.warning('重复提交，已返回首次转账结果');
      else message.success(`转账成功，凭证号 ${result.voucherNo ?? '-'}`);
      setRequestNo('');
      setConfirmOpen(false);
      // 交易成功后保留卡片口径：主账户/小账户更新为写卡后的新余额
      setScannedCard((prev) =>
        prev && typeof prev.mainBalance === 'number'
          ? { ...prev, mainBalance: nextMainBalance, smallBalance: afterSmall }
          : prev,
      );
      setRefreshToken((prev) => prev + 1);
      await loadContext({ personId: context.personId }, { keepVoucher: true });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '转账失败');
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
          hint="只有 IC 卡可以办理小账户转账"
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
            <span className="card-toolbar-label">小金额转账</span>
            <small>将主账户资金转入 IC 卡小账户</small>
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

        {blockedReason && detail ? (
          <FundBlockedAlert
            message={blockedReason}
            description={limits?.isIcCard === false ? '请更换 IC 卡后再办理小金额转账。' : undefined}
          />
        ) : null}

        {!detail ? (
          <FundEmptyWorkspace
            title="读取 IC 卡账户后即可转账"
            description="从主账户向小账户划转资金，转账前后余额会实时试算。"
            steps={['读取 IC 卡或检索并选择人员', '核对可转账额和小账户剩余额度', '确认写卡、卡号末四位并完成记账']}
            tips={['仅 IC 卡支持小金额转账', '转账金额不能超过主账户余额和小账户剩余额度', '小账户库内余额可能滞后，以终端回传为准']}
          />
        ) : (
          <div className="fund-detail-layout">
            <div className="fund-info-column">
              <FundAccountPanel context={detail.context} />
              <FundBalanceCards context={detail.context} amounts={amounts} />

              {voucher ? <FundVoucherPanel voucher={voucher} onClose={() => setVoucher(null)} /> : null}

              <FundRecordSection
                title="转账记录"
                amountLabel="转账金额"
                personId={personId}
                query={fetchTransferRecords}
                detail={fetchTransferRecord}
                refreshToken={refreshToken}
              />
            </div>

            <section className="fund-action-panel">
              <div className="fund-action-heading">
                <div>
                  <strong>转账办理</strong>
                  <span>主账户 → 小账户</span>
                </div>
                <SwapOutlined />
              </div>

              <div className="fund-limit-banner">
                <span>本次可转账</span>
                <strong>¥{money(transferable)}</strong>
                <small>
                  小账户上限 ¥{money(smallMax)} · 还可转入 ¥{money(smallAvailable)}
                </small>
                {!limits?.checkSmallMax ? <em>小账户上限校验未开启</em> : null}
              </div>

              <Form form={form} layout="vertical" disabled={Boolean(blockedReason)}>
                <Form.Item
                  name="Amount"
                  label="转账金额"
                  className="fund-amount-field"
                  validateStatus={overSmallMax ? 'error' : undefined}
                  help={overSmallMax ? '超出小账户剩余额度，请调整金额' : undefined}
                  rules={[amountRule({ max: limits?.maxAmount })]}
                  extra={limits?.maxAmount ? `单笔上限 ¥${toMoneyText(limits.maxAmount)}` : '单笔不限'}
                >
                  <InputNumber size="large" prefix="¥" controls={false} min={0} precision={2} placeholder="0.00" />
                </Form.Item>
                <FundQuickAmounts
                  values={[50, 100, 200, { label: '可转账额', value: transferable }]}
                  disabled={Boolean(blockedReason)}
                  onSelect={(value) => form.setFieldsValue({ Amount: value })}
                />

                <div className="fund-result-preview fund-result-preview-dual">
                  <div>
                    <span>转账后主账户</span>
                    <strong>¥{toMoneyText(afterBalance)}</strong>
                  </div>
                  <div>
                    <span>转账后小账户</span>
                    <strong>¥{toMoneyText(afterSmall)}</strong>
                  </div>
                  <small>小账户为库内试算值，以终端回传为准</small>
                </div>

                <Form.Item
                  name="Password"
                  label="帐户密码"
                  rules={[{ required: true, message: '请输入帐户密码' }]}
                  extra="密码仅用于校验，不落库、不写日志"
                >
                  <Input.Password size="large" maxLength={20} autoComplete="new-password" placeholder="输入帐户密码" />
                </Form.Item>

                <Form.Item name="CardWritten" valuePropName="checked" className="fund-write-check">
                  <Checkbox>已通过读卡器写入卡内</Checkbox>
                </Form.Item>

                {context ? (
                  <div style={{ marginBottom: 12 }}>
                    <WriteCardButton
                      block
                      size="small"
                      scene="TRANSFER"
                      personId={context.personId}
                      expectCardNo={context.cardNo ?? undefined}
                      text={`写入卡内余额（主 ${toMoneyText(before - numericAmount)} / 小 ${toMoneyText(smallBefore + numericAmount)}）`}
                      tooltip="转账后主账户减少、小账户增加，需同时写入 12/2、11/0 及其备份块"
                      disabled={Boolean(blockedReason) || !(numericAmount > 0) || submitting}
                      payload={() => ({
                        mainBalance: before - numericAmount,
                        smallBalance: smallBefore + numericAmount,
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
                      label: '备注信息',
                      children: (
                        <Form.Item name="Remark" label="备注" rules={[{ max: 50, message: '不超过 50 个字' }]}>
                          <Input maxLength={50} placeholder="窗口转账" />
                        </Form.Item>
                      ),
                    },
                  ]}
                />

                <div className="fund-submit-summary">
                  <span>本次转账</span>
                  <strong>¥{toMoneyText(numericAmount)}</strong>
                </div>
                <Button
                  type="primary"
                  size="large"
                  block
                  icon={<SwapOutlined />}
                  loading={submitting}
                  disabled={Boolean(blockedReason) || overSmallMax || !has('card:transfer:transfer')}
                  onClick={openConfirm}
                >
                  确认转账{numericAmount > 0 ? ` ¥${toMoneyText(numericAmount)}` : ''}
                </Button>
                <Button type="text" block onClick={() => form.resetFields()} disabled={submitting}>
                  重置表单
                </Button>
                {!has('card:transfer:transfer') ? <span className="fund-permission-hint">当前账号无转账办理权限</span> : null}
              </Form>
            </section>
          </div>
        )}
      </section>

      <Modal
        title="确认转账"
        open={confirmOpen}
        onOk={submit}
        confirmLoading={submitting}
        okText={`确认转账 ¥${toMoneyText(numericAmount)}`}
        okButtonProps={{ disabled: !tailMatched }}
        onCancel={() => setConfirmOpen(false)}
        destroyOnClose
      >
        <div className="fund-confirm-amount">
          <span>本次转账</span>
          <strong>¥{toMoneyText(numericAmount)}</strong>
          <small>
            {context?.personName || '-'} · {context?.cardNo || '-'}
          </small>
        </div>
        <Descriptions size="small" column={1}>
          <Descriptions.Item label="人员">
            {context?.personName || '-'}（{context?.personNo || '-'}）
          </Descriptions.Item>
          <Descriptions.Item label="转账前主账户">¥{money(before)}</Descriptions.Item>
          <Descriptions.Item label="转账后主账户">¥{toMoneyText(afterBalance)}</Descriptions.Item>
          <Descriptions.Item label="转账后小账户">¥{toMoneyText(afterSmall)}</Descriptions.Item>
          <Descriptions.Item label="写卡结果">
            {form.getFieldValue('CardWritten') ? '已写卡' : '未写卡'}
          </Descriptions.Item>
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
