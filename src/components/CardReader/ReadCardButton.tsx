import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Modal, Space, Tooltip, Typography } from 'antd';
import { ApiOutlined, CreditCardOutlined, SettingOutlined } from '@ant-design/icons';
import { useCardReader } from '@/hooks/useCardReader';
import { CardReaderError, convertIdSerialToCardNo, type IcCardInfo } from '@/services/cardReader';
import { verifyCardForWrite } from '@/services/cardReaderApi';
import CardReaderDiagnostics from './CardReaderDiagnostics';

/** 一次「读卡号」的结果：IC 卡取卡内逻辑卡号，ID 卡取序列号换算后的卡号 */
export interface CardNoReadResult {
  /** 用于查询/登记的卡号（ID 卡即序列号按 IDCardLen 换算后的值） */
  cardNo: string;
  /** 卡片物理序列号（十进制）；ID 卡时它就是卡号来源 */
  serial: string;
  /** 序列号原始 4 字节 HEX */
  serialHex: string;
  /** 当前系统是否 IC 卡 */
  isIcCard: boolean;
  /** IC 卡时的完整卡信息（含余额、帐户类别、姓名等），ID 卡时为 undefined */
  card?: IcCardInfo;
}

export interface ReadCardButtonProps {
  /** 读 IC 卡成功；auto 模式下 ID 卡会收到一个仅含卡号/序列号的合成对象 */
  onCardRead?: (card: IcCardInfo) => void;
  /** 只读序列号成功（mode='serial'） */
  onSerialRead?: (serial: string, hex: string) => void;
  /**
   * 统一的「读到卡号」回调：所有按卡号查询/登记的位置都用它。
   * auto 模式下无论 IC / ID 卡都会触发，且卡号口径已按系统卡类型处理完毕。
   */
  onCardNoRead?: (result: CardNoReadResult) => void;
  /**
   * auto = 按服务端下发的卡类型自动选择（IC 读整卡取卡内卡号 / ID 只读序列号取换算卡号）；
   * ic = 强制读完整 IC 卡信息；serial = 强制只读序列号。
   * 默认 auto，保证 ID 卡系统里所有「读卡」按钮都不会去读 12 扇区。
   */
  mode?: 'auto' | 'ic' | 'serial';
  /** 期望卡号，与卡内不一致时直接报错，防止拿错卡 */
  expectCardNo?: string;
  /** 显示诊断入口 */
  withDiagnostics?: boolean;
  /**
   * button = 带文字的常规按钮（表单字段、工具条上空间充足时用）；
   * icon = 只有一个图标的紧凑形态，用于 Input 的 suffix ——
   *        挂 addonAfter 会占掉 22px 内边距 + 1px 边框，把输入框里的提示文字挤断，suffix 不占这些。
   */
  variant?: 'button' | 'icon';
  text?: string;
  disabled?: boolean;
  block?: boolean;
  size?: 'small' | 'middle' | 'large';
  type?: 'default' | 'primary' | 'link' | 'text' | 'dashed';
  title?: string;
  /** 仅在余额校准页显示“卡内与库内余额不一致”弹窗；默认不显示 */
  checkBalanceMismatch?: boolean;
}

const GUIDE_KEY = 'psnmgr.cardReader.guide.dismissed';

/**
 * 读卡按钮：一次点击完成「连接读卡器 + 读卡 + 回填」。
 *
 * 首次点击会弹出浏览器的设备选择框（WebHID 安全要求），之后浏览器记住授权，
 * 再次进入页面会静默重连，操作员只需要点一次。
 */
export default function ReadCardButton({
  onCardRead,
  onSerialRead,
  onCardNoRead,
  mode = 'auto',
  expectCardNo,
  withDiagnostics = true,
  variant = 'button',
  text,
  disabled,
  block,
  size = 'middle',
  type = 'default',
  title,
  checkBalanceMismatch = false,
}: ReadCardButtonProps) {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const { reader, status, device, supported, config } = useCardReader();
  const [loading, setLoading] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  const showGuide = (reason: string, detail?: string) => {
    modal.info({
      title: '无法读取卡片',
      width: 520,
      content: (
        <div style={{ lineHeight: 1.9 }}>
          <Typography.Paragraph style={{ marginBottom: 8 }}>{reason}</Typography.Paragraph>
          {detail ? (
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8, fontSize: 12 }}>
              {detail}
            </Typography.Paragraph>
          ) : null}
          <Typography.Paragraph style={{ marginBottom: 0 }}>
            排查建议：
            <br />
            1. 使用 Chrome / Edge 88 及以上版本，并通过 <b>https</b> 或 <b>localhost</b> 访问系统；
            <br />
            2. 读卡器插在<b>本机 USB 口</b>（不是服务器），指示灯常亮；
            <br />
            3. 关闭占用读卡器的程序（CS 客户端、厂商测试工具），同一台设备同一时间只能被一个程序打开；
            <br />
            4. 点击按钮后在弹窗中选择「HID 读卡器 0483:5790」，并允许访问。
          </Typography.Paragraph>
        </div>
      ),
    });
  };

  const handleError = (error: unknown) => {
    if (error instanceof CardReaderError) {
      if (error.code === 'CHECKSUM_ERROR') {
        modal.confirm({
          title: '卡片数据校验不通过',
          width: 560,
          okText: '打开诊断面板',
          cancelText: '关闭',
          onOk: () => setDiagnosticsOpen(true),
          content: (
            <div style={{ lineHeight: 1.9 }}>
              <Typography.Paragraph style={{ marginBottom: 8 }}>{error.message}</Typography.Paragraph>
              {error.detail ? (
                <Typography.Paragraph style={{ marginBottom: 8, fontFamily: 'Consolas, monospace', fontSize: 12, wordBreak: 'break-all' }}>
                  12 扇区 0 块：{error.detail}
                </Typography.Paragraph>
              ) : null}
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                一卡通卡的 12 扇区 0 块第 3~4 字节应为「65535 − 其余 14 字节之和」的反码。
                校验对不上通常是：这张卡不是本系统发的卡、卡被别的系统改写过，或读卡器固件的读写位置定义不同。
                若确认是本系统的卡，请把诊断面板里的原始十六进制发给研发比对。
              </Typography.Paragraph>
            </div>
          ),
        });
        return;
      }
      if (error.code === 'TIMEOUT') {
        modal.confirm({
          title: '读卡器无应答',
          width: 580,
          okText: '打开诊断面板',
          cancelText: '关闭',
          onOk: () => setDiagnosticsOpen(true),
          content: (
            <div style={{ lineHeight: 1.9 }}>
              <Typography.Paragraph style={{ marginBottom: 8 }}>
                指令已经发给读卡器，但一个字节都没有收到。按可能性从高到低排查：
              </Typography.Paragraph>
              <Typography.Paragraph style={{ marginBottom: 8 }}>
                1. <b>读卡器正被别的程序占用</b>（CS 客户端、RWCardDemo、厂商测试工具）。HID 的应答是队列式的，
                被先打开的程序读走后，浏览器就永远收不到 —— 关掉这些程序再试；
                <br />
                2. 卡片没放稳或离天线太远，读卡器没检测到卡（ID 卡需支持 125k 的读头）；
                <br />
                3. 读卡器固件的报表长度与描述符不一致，可在诊断面板点「重新探测报表」。
              </Typography.Paragraph>
              {error.detail ? (
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12, wordBreak: 'break-all' }}>
                  {error.detail}
                </Typography.Paragraph>
              ) : null}
            </div>
          ),
        });
        return;
      }
      if (error.code === 'UNSUPPORTED') {
        showGuide('当前浏览器不支持 WebHID 接口，无法直接操作读卡器。', error.message);
        return;
      }
      if (error.code === 'NO_PERMISSION' || error.code === 'NOT_CONNECTED') {
        showGuide(error.message, error.detail);
        return;
      }
      message.error(error.message);
      return;
    }
    message.error(error instanceof Error ? error.message : '读卡失败');
  };

  /**
   * 读卡后与库内数据对账：卡号是否存在、卡内余额是否等于库内余额。
   * 一卡通系统里「读卡有问题」九成是卡内与库内不一致，这里直接点出来，省得人工翻系统核对。
   */
  const compareWithServer = async (card: IcCardInfo) => {
    if (!card.cardNo) return;
    let info;
    try {
      info = await verifyCardForWrite({ cardNo: card.cardNo, scene: 'READ' });
    } catch {
      return; // 后端不可用（演示/离线）时跳过对账，不影响读卡
    }
    if (!info) return;
    if (!info.personId) {
      message.warning(`卡内卡号 ${card.cardNo} 在系统中没有登记（可能是空白卡或未发卡的卡）`);
      return;
    }
    // 该弹窗只在余额校准页出现；其他资金业务页读卡不再打断操作
    if (!checkBalanceMismatch) return;
    const dbBalance = Number(info.balance ?? 0);
    const icBalance = Number(card.mainBalance ?? 0);
    const arrears = Number(info.arrearsFund ?? 0);
    // 挂账豁免：存在未结清挂账且「卡内 + 挂账 == 库内」时视为已校准，不告警
    const alreadyAdjusted = arrears > 0 && Math.abs(icBalance + arrears - dbBalance) <= 0.01;
    if (info.isIcCard && Math.abs(dbBalance - icBalance) > 0.009 && !alreadyAdjusted) {
      modal.confirm({
        title: '卡内与库内余额不一致',
        content: (
          <div style={{ lineHeight: 1.9 }}>
            <div>卡内余额 ¥{icBalance.toFixed(2)} 与库内余额 ¥{dbBalance.toFixed(2)} 不一致，请先核对再办理业务。</div>
            {arrears > 0 ? (
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                该卡有未结清挂账 ¥{arrears.toFixed(2)}，如为校准后的挂账态可忽略本提示。
              </Typography.Paragraph>
            ) : null}
          </div>
        ),
        okText: '去余额校准',
        cancelText: '稍后处理',
        onOk: () => navigate('/card/balance-adjust'),
      });
    }
  };

  /** ID 卡只读序列号，构造一个仅含卡号的合成对象，让现有 onCardRead 调用方无需改代码 */
  const buildIdCardInfo = (cardNo: string, serial: string, serialHex: string): IcCardInfo => ({
    uid: serial,
    uidHex: serialHex,
    cardNo,
    checksumOk: false,
    dcOrders: [],
    raw: {},
    elapsedMs: 0,
    readAt: Date.now(),
  });

  const handleClick = async () => {
    setLoading(true);
    try {
      if (!reader.isReady) {
        if (!supported) {
          showGuide('当前浏览器不支持 WebHID 接口，无法直接操作读卡器。');
          return;
        }
        await reader.requestDevice();
      }
      // auto：IC 卡读整卡取卡内逻辑卡号；ID 卡只读序列号并按 IDCardLen 换算成卡号
      const effectiveMode = mode === 'auto' ? (config.isIcCard ? 'ic' : 'serial') : mode;
      if (effectiveMode === 'serial') {
        const result = await reader.readSerial();
        const cardNo = convertIdSerialToCardNo(result.serial, config.idCardLen);
        onSerialRead?.(result.serial, result.hex);
        onCardNoRead?.({ cardNo, serial: result.serial, serialHex: result.hex, isIcCard: false });
        onCardRead?.(buildIdCardInfo(cardNo, result.serial, result.hex));
        message.success(config.isIcCard ? `读到卡序列号 ${result.serial}` : `读到卡号 ${cardNo}（序列号 ${result.serial}）`);
        if (!config.isIcCard && cardNo) await compareWithServer(buildIdCardInfo(cardNo, result.serial, result.hex));
      } else {
        const card = await reader.readIcCard({ expectCardNo });
        onCardRead?.(card);
        onCardNoRead?.({
          cardNo: card.cardNo ?? '',
          serial: card.uid,
          serialHex: card.uidHex,
          isIcCard: true,
          card,
        });
        const balance = typeof card.mainBalance === 'number' ? `卡内余额 ¥${card.mainBalance.toFixed(2)}` : '未读金额';
        message.success(
          `读到卡号 ${card.cardNo || '（空白卡）'}，帐户类别 ${card.cardTypeNo ?? '-'}，${balance}，序列号 ${card.uid}`,
        );
        await compareWithServer(card);
      }
    } catch (error) {
      handleError(error);
    } finally {
      setLoading(false);
    }
  };

  const connected = status === 'connected' || reader.isReady;
  const buttonText = text ?? '读卡';
  const defaultTitle = connected
    ? `已连接：${device?.productName ?? '读卡器'}`
    : config.isIcCard
      ? '点击连接本地读卡器并读取 IC 卡卡号'
      : '点击连接本地读卡器并读取 ID 卡序列号（即卡号）';

  // 图标形态：塞在 Input 的 suffix 里，不额外占位，也不画边框
  if (variant === 'icon') {
    return (
      <>
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
          onClick={(event) => event.stopPropagation()}
        >
          <Tooltip title={title ?? `${buttonText}：${defaultTitle}`}>
            <Button
              type={type === 'default' ? 'text' : type}
              size="small"
              icon={<CreditCardOutlined />}
              loading={loading}
              disabled={disabled}
              onClick={handleClick}
              aria-label={buttonText}
              style={{ width: 24, minWidth: 24, height: 24, padding: 0 }}
            />
          </Tooltip>
          {withDiagnostics ? (
            <Tooltip title="读卡器诊断">
              <Button
                type="text"
                size="small"
                icon={<SettingOutlined />}
                onClick={() => setDiagnosticsOpen(true)}
                aria-label="读卡器诊断"
                style={{ width: 20, minWidth: 20, height: 20, padding: 0, opacity: 0.55 }}
              />
            </Tooltip>
          ) : null}
        </span>
        {withDiagnostics ? (
          <CardReaderDiagnostics open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
        ) : null}
      </>
    );
  }

  return (
    <Space.Compact>
      <Tooltip title={title ?? defaultTitle}>
        <Button
          icon={<CreditCardOutlined />}
          loading={loading}
          disabled={disabled}
          block={block}
          size={size}
          type={type}
          onClick={handleClick}
        >
          {buttonText}
        </Button>
      </Tooltip>
      {withDiagnostics ? (
        <Tooltip title="读卡器诊断">
          <Button
            size={size}
            icon={<SettingOutlined />}
            onClick={() => setDiagnosticsOpen(true)}
            aria-label="读卡器诊断"
          />
        </Tooltip>
      ) : null}
      {withDiagnostics ? (
        <CardReaderDiagnostics open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
      ) : null}
    </Space.Compact>
  );
}

/** 卡片状态徽标：连接状态 + 设备名，放在页面工具条上 */
export function CardReaderStatusTag() {
  const { status, device, supported } = useCardReader();
  const [guideOpen, setGuideOpen] = useState(false);
  const color = !supported ? 'default' : status === 'connected' ? 'green' : status === 'error' ? 'red' : 'orange';
  const text = !supported
    ? '浏览器不支持读卡'
    : status === 'connected'
      ? device?.kind === 'mock'
        ? '演示读卡器'
        : device?.productName ?? '读卡器已连接'
      : status === 'connecting'
        ? '正在连接读卡器'
        : status === 'busy'
          ? '读写卡中'
          : '读卡器未连接';

  return (
    <>
      <Tooltip title={device ? `${device.productName}（${device.vendorId.toString(16)}:${device.productId.toString(16)}）` : '点击查看连接说明'}>
        <Button size="small" type="text" icon={<ApiOutlined style={{ color }} />} onClick={() => setGuideOpen(true)}>
          <span style={{ color }}>{text}</span>
        </Button>
      </Tooltip>
      <Modal
        open={guideOpen}
        onCancel={() => setGuideOpen(false)}
        footer={null}
        title="读卡器连接说明"
        width={520}
        destroyOnClose
      >
        <Typography.Paragraph>
          读卡器通过 <b>USB HID</b> 直接连接操作员电脑，浏览器使用 WebHID 直接收发指令，
          <b>不加载任何动态库</b>，因此不需要在客户端安装控件。
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          首次使用需在弹窗中选择设备（VID 0483 / PID 5790）并允许；授权按浏览器 + 站点保存，
          换浏览器、换电脑或无痕窗口需要重新授权。若提示「设备被占用」，请先关闭 CS 客户端。
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
          系统参数 <code>Card.Reader.Enabled / VendorId / ProductId</code> 可整体开关或改型号；
          现场排障请打开「读卡器诊断」，可直接看原始帧日志。
        </Typography.Paragraph>
      </Modal>
    </>
  );
}

/** 一次会话内只提示一次引导 */
export function shouldShowReaderGuide(): boolean {
  try {
    return localStorage.getItem(GUIDE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function markReaderGuideShown(): void {
  try {
    localStorage.setItem(GUIDE_KEY, '1');
  } catch {
    /* 忽略隐私模式下的存储异常 */
  }
}
