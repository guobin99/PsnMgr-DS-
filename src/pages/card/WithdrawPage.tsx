import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Collapse,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Tag,
} from 'antd';
import { KeyOutlined, ReloadOutlined, WalletOutlined } from '@ant-design/icons';
import { usePermission } from '@/hooks/usePermission';
import WriteCardButton from '@/components/CardReader/WriteCardButton';
import {
  fetchWithdrawContext,
  fetchWithdrawRecord,
  fetchWithdrawRecords,
  submitWithdraw,
  verifyWithdrawPassword,
} from '@/services/cardFund';
import type { CardWithdrawContext, CardWithdrawResult } from '@/types/cardFund';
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

interface WithdrawFormValues {
  Amount?: number;
  Password?: string;
  Remark?: string;
}

/** 密码连续错误后的本地冷却秒数，与后端锁定阈值互补 */
const PWD_COOLDOWN_SECONDS = 30;
const PWD_COOLDOWN_AFTER = 3;

/**
 * 用户取款：必须校验帐户密码，可取款额 = 主账户余额 - 帐户类别最低余额。
 * 「取全部」由参数 IsShowTakeAll 控制，语义为清空主账户与补贴，备注固定 Clear To 0。
 */
export default function WithdrawPage() {
  const { message } = App.useApp();
  const { has } = usePermission();
  const [form] = Form.useForm<WithdrawFormValues>();

  const [cardNo, setCardNo] = useState('');
  const [personId, setPersonId] = useState<number | undefined>();
  const [detail, setDetail] = useState<CardWithdrawContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [voucher, setVoucher] = useState<VoucherData | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [requestNo, setRequestNo] = useState('');
  const [takeAll, setTakeAll] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [tailInput, setTailInput] = useState('');
  const [pwdFailCount, setPwdFailCount] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [scannedCard, setScannedCard] = useState<IcCardInfo | null>(null);

  const amount = Form.useWatch('Amount', form);
  const context = detail?.context;
  const limits = detail?.limits;
  const amounts = fundDisplayAmounts(context, scannedCard);
  const dbBefore = context?.balance ?? 0;
  const before = amounts.balance;
  // 界面可取款额按卡片实读余额计算；服务端仍按库内余额校验
  const withdrawable = Math.max(0, before - Number(limits?.minBalance ?? 0));
  const subsidy = amounts.subsidyFund;
  const finalAmount = takeAll ? before : Number(amount) || 0;
  const afterBalance = before - finalAmount;
  /** IC 卡判定与后端一致：帐户类别编号或账户信息的卡类型包含 IC */
  const isIcCard = `${context?.typeNo ?? ''}${context?.infoCardType ?? ''}`.toUpperCase().includes('IC');
  const showTakeAllButton = (limits?.showTakeAll ?? 0) === 1;

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setInterval(() => setCooldown((prev) => (prev > 0 ? prev - 1 : 0)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const blockedReason = !context
    ? '请先读取账户'
    : context.personIsDel
      ? '人员已注销，不能办理取款'
      : context.cardState !== 0
        ? `卡状态为${cardStateText(context.cardState)}，不能取款`
        : null;

  const loadContext = useCallback(
    async (params: { personId?: number; cardNo?: string }, options?: { keepVoucher?: boolean }) => {
      setLoading(true);
      try {
        const result = await fetchWithdrawContext(params);
        setDetail(result);
        setPersonId(result.context.personId);
        setCardNo(result.context.cardNo ?? '');
        setTakeAll(false);
        setPwdFailCount(0);
        if (!options?.keepVoucher) setVoucher(null);
        form.resetFields();
        form.setFieldsValue({ Remark: result.limits.defaultRemark ?? '窗口取款' });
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
    setTakeAll(false);
    form.resetFields();
  };

  /** 单独校验帐户密码，失败提示剩余次数并启动本地冷却 */
  const handleVerifyPassword = async () => {
    if (!context) return;
    const password = form.getFieldValue('Password') as string | undefined;
    if (!password) {
      message.warning('请输入帐户密码');
      return;
    }
    setVerifying(true);
    try {
      const result = await verifyWithdrawPassword({ PersonId: context.personId, Password: password });
      setPwdFailCount(0);
      message.success(`帐户密码校验通过，还可尝试 ${result.remaining} 次`);
    } catch (error) {
      const next = pwdFailCount + 1;
      setPwdFailCount(next);
      if (next >= PWD_COOLDOWN_AFTER) setCooldown(PWD_COOLDOWN_SECONDS);
      message.error(error instanceof Error ? error.message : '帐户密码错误');
    } finally {
      setVerifying(false);
    }
  };

  const openConfirm = async () => {
    if (!context) return;
    const values = await form.validateFields();
    if (!takeAll) {
      const paid = Number(values.Amount) || 0;
      if (paid > withdrawable) {
        message.error(`超出可取款额：可取 ${withdrawable.toFixed(2)} 元`);
        return;
      }
    }
    if (!values.Password) {
      message.error('请输入帐户密码');
      return;
    }
    if (cooldown > 0) {
      message.warning(`密码错误次数过多，请 ${cooldown} 秒后再试`);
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
      const result: CardWithdrawResult = await submitWithdraw({
        PersonId: context.personId,
        CardNo: context.cardNo ?? undefined,
        Amount: takeAll ? undefined : toMoneyText(values.Amount),
        BeforeBalance: toMoneyText(dbBefore),
        CardBalance: amounts.source === 'card' ? toMoneyText(amounts.balance) : undefined,
        Password: values.Password,
        TakeAll: takeAll,
        Remark: takeAll ? undefined : values.Remark?.trim() || undefined,
        RequestNo: requestNo,
      });
      const nextMainBalance = result.cardAfterBalance ?? afterBalance;
      setVoucher({
        title: takeAll ? '取款凭证（取全部）' : '取款凭证',
        voucherNo: result.voucherNo,
        cardNo: result.cardNo,
        amount: result.amount,
        beforeBalance: result.cardBeforeBalance ?? result.beforeBalance,
        afterBalance: result.cardAfterBalance ?? result.afterBalance,
        opUser: result.opUser,
        opTime: result.opTime,
        extra: [
          ['取款方式', result.takeAll ? '取全部（Clear To 0）' : '按金额取款'],
          ['取款后余额', `¥${toMoneyText(result.cardAfterBalance ?? result.afterBalance)}`],
          ['补贴处理', result.subsidyCleared ? '已按帐户类别规则清空' : '未清空'],
        ],
      });
      if (result.duplicate) message.warning('重复提交，已返回首次取款结果');
      else message.success(`取款成功，凭证号 ${result.voucherNo ?? '-'}`);
      setPwdFailCount(0);
      setRequestNo('');
      setConfirmOpen(false);
      // 交易成功后保留卡片口径：主账户更新为写卡后的新余额
      setScannedCard((prev) =>
        prev && typeof prev.mainBalance === 'number'
          ? { ...prev, mainBalance: nextMainBalance, smallBalance: prev.smallBalance }
          : prev,
      );
      setRefreshToken((prev) => prev + 1);
      await loadContext({ personId: context.personId }, { keepVoucher: true });
    } catch (error) {
      const next = pwdFailCount + 1;
      setPwdFailCount(next);
      if (next >= PWD_COOLDOWN_AFTER) setCooldown(PWD_COOLDOWN_SECONDS);
      message.error(error instanceof Error ? error.message : '取款失败');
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
          hint="取款必须校验帐户密码，密码只用于比较，不落库、不写日志"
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
            <span className="card-toolbar-label">用户取款</span>
            <small>核验帐户密码后，从主账户支取现金</small>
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
            title="读取账户后即可办理取款"
            description="系统会自动计算可取款额，密码核验通过后再支付现金。"
            steps={['读取卡号或检索并选择人员', '核对可取款额并校验帐户密码', '确认卡号末四位，支付现金并记账']}
            tips={['取款后仍需保留账户类别要求的保底余额', '帐户密码仅用于核验，不保存、不写入日志', '取全部会清空主账户，请谨慎操作']}
          />
        ) : (
          <div className="fund-detail-layout">
            <div className="fund-info-column">
              <FundAccountPanel context={detail.context} />
              <FundBalanceCards context={detail.context} amounts={amounts} />

              {subsidy > 0 && limits?.subsidyWillClear ? (
                <Alert
                  type="warning"
                  showIcon
                  message={`该账户补贴余额 ¥${money(subsidy)}，取款后将按账户类别规则处理`}
                />
              ) : null}

              {voucher ? <FundVoucherPanel voucher={voucher} onClose={() => setVoucher(null)} /> : null}

              <FundRecordSection
                title="取款记录"
                amountLabel="取款金额"
                personId={personId}
                query={fetchWithdrawRecords}
                detail={fetchWithdrawRecord}
                refreshToken={refreshToken}
              />
            </div>

            <section className="fund-action-panel">
              <div className="fund-action-heading">
                <div>
                  <strong>取款办理</strong>
                  <span>金额单位：人民币元</span>
                </div>
                <WalletOutlined />
              </div>

              <div className="fund-limit-banner">
                <span>本次可取款</span>
                <strong>¥{money(withdrawable)}</strong>
                <small>
                  主账户 ¥{money(before)} · 保底 ¥{money(limits?.minBalance)}
                </small>
                <div>
                  {!limits?.pwdConfigured ? <Tag color="red">未设置帐户密码</Tag> : null}
                  {limits?.lockUntil ? <Tag color="red">密码锁定至 {limits.lockUntil.slice(11, 16)}</Tag> : null}
                </div>
              </div>

              {takeAll ? <Alert className="fund-compact-alert" type="warning" showIcon message="取全部将清空当前主账户" /> : null}

              <Form form={form} layout="vertical" disabled={Boolean(blockedReason)}>
                <Form.Item
                  name="Amount"
                  label="取款金额"
                  className="fund-amount-field"
                  rules={takeAll ? [] : [amountRule({ max: limits?.maxAmount })]}
                  extra={takeAll ? '按当前主账户余额全部取出' : `单笔上限 ¥${toMoneyText(limits?.maxAmount)}`}
                >
                  <InputNumber
                    size="large"
                    prefix="¥"
                    controls={false}
                    min={0}
                    precision={2}
                    placeholder="0.00"
                    disabled={takeAll}
                  />
                </Form.Item>
                <FundQuickAmounts
                  values={[50, 100, 200, { label: '可取款额', value: withdrawable }]}
                  disabled={Boolean(blockedReason) || takeAll}
                  onSelect={(value) => form.setFieldsValue({ Amount: value })}
                />

                <div className="fund-result-preview">
                  <div>
                    <span>取款后主账户</span>
                    <strong>¥{toMoneyText(afterBalance)}</strong>
                  </div>
                  <small>本次取款 ¥{toMoneyText(finalAmount)}</small>
                </div>

                <Form.Item
                  name="Password"
                  label="帐户密码"
                  rules={[{ required: true, message: '请输入帐户密码' }]}
                  extra="密码仅用于校验，不落库、不写日志"
                >
                  <Input.Password size="large" maxLength={20} autoComplete="new-password" placeholder="输入帐户密码" />
                </Form.Item>
                <Button icon={<KeyOutlined />} loading={verifying} onClick={handleVerifyPassword} block>
                  校验帐户密码
                </Button>

                {context && isIcCard ? (
                  <div style={{ marginTop: 8 }}>
                    <WriteCardButton
                      block
                      size="small"
                      scene="WITHDRAW"
                      personId={context.personId}
                      expectCardNo={context.cardNo ?? undefined}
                      text={`写入卡内余额 ¥${toMoneyText(afterBalance)}`}
                      tooltip="取款后卡内主账户余额同步下调，写的仍是 12/2 与 13/2"
                      disabled={Boolean(blockedReason) || !(finalAmount > 0) || submitting}
                      payload={() => ({ mainBalance: afterBalance })}
                      onWritten={() => message.success('卡内余额已更新，可以提交取款')}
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
                          <Input maxLength={50} placeholder="窗口取款" disabled={takeAll} />
                        </Form.Item>
                      ),
                    },
                  ]}
                />

                <div className="fund-submit-summary">
                  <span>应付现金</span>
                  <strong>¥{toMoneyText(finalAmount)}</strong>
                </div>
                <Button
                  type="primary"
                  size="large"
                  block
                  icon={<WalletOutlined />}
                  loading={submitting}
                  disabled={Boolean(blockedReason) || cooldown > 0 || !has('card:withdraw:withdraw')}
                  onClick={openConfirm}
                >
                  确认取款{finalAmount > 0 ? ` ¥${toMoneyText(finalAmount)}` : ''}
                </Button>
                <div className="fund-secondary-actions">
                  {showTakeAllButton && before > 0 ? (
                    <Button
                      danger
                      type="text"
                      onClick={() => {
                        setTakeAll(!takeAll);
                        form.setFieldsValue({ Amount: undefined });
                      }}
                    >
                      {takeAll ? '取消取全部' : '取全部'}
                    </Button>
                  ) : null}
                  <Button type="text" onClick={() => form.resetFields()} disabled={submitting}>
                    重置表单
                  </Button>
                </div>
                {cooldown > 0 ? <span className="fund-error-hint">密码错误次数过多，请 {cooldown} 秒后再试</span> : null}
                {!has('card:withdraw:withdraw') ? <span className="fund-permission-hint">当前账号无取款办理权限</span> : null}
              </Form>
            </section>
          </div>
        )}
      </section>

      <Modal
        title={takeAll ? '确认取全部' : '确认取款'}
        open={confirmOpen}
        onOk={submit}
        confirmLoading={submitting}
        okText={`确认取款 ¥${toMoneyText(finalAmount)}`}
        okButtonProps={{ disabled: !tailMatched }}
        onCancel={() => setConfirmOpen(false)}
        destroyOnClose
      >
        <div className="fund-confirm-amount">
          <span>{takeAll ? '取全部金额' : '本次取款'}</span>
          <strong>¥{toMoneyText(finalAmount)}</strong>
          <small>
            {context?.personName || '-'} · {context?.cardNo || '-'}
          </small>
        </div>
        <Descriptions size="small" column={1}>
          <Descriptions.Item label="人员">
            {context?.personName || '-'}（{context?.personNo || '-'}）
          </Descriptions.Item>
          <Descriptions.Item label="取款方式">{takeAll ? '取全部' : '按金额取款'}</Descriptions.Item>
          <Descriptions.Item label="取款后余额">¥{toMoneyText(afterBalance)}</Descriptions.Item>
          <Descriptions.Item label="补贴处理">
            {subsidy > 0 && (takeAll || limits?.subsidyWillClear)
              ? `补贴 ¥${money(subsidy)} 将按规则处理`
              : '补贴不变'}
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
