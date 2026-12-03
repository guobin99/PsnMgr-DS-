import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Descriptions, Divider, Empty, Input, Modal, Space, Tag, Typography } from 'antd';
import { DisconnectOutlined, LinkOutlined, SoundOutlined } from '@ant-design/icons';
import { useCardReader } from '@/hooks/useCardReader';
import {
  CardReaderError,
  decodeAmountBlock,
  decodeCardInfoBlock,
  probeAmountFormats,
  SECTOR,
  toHex,
  type IcCardInfo,
  type ReaderTrace,
} from '@/services/cardReader';

export interface CardReaderDiagnosticsProps {
  open: boolean;
  onClose: () => void;
}

function formatTime(at: number): string {
  const date = new Date(at);
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

const DIR_COLOR: Record<ReaderTrace['dir'], string> = {
  tx: '#1677ff',
  rx: '#389e0d',
  info: '#8c8c8c',
};

/**
 * 读卡器诊断面板。
 *
 * 现场部署最常遇到的三类问题都能在这里一眼定位：
 *   1. 设备没连上 / 被占用 —— 看状态与打开日志；
 *   2. 帧对不上（固件差异）—— 看原始十六进制收发；
 *   3. 卡内数据看不懂 —— 直接读 12/0、12/2、11/0 并按一卡通结构解析。
 */
export default function CardReaderDiagnostics({ open, onClose }: CardReaderDiagnosticsProps) {
  const { message } = App.useApp();
  const { reader, status, device, supported, config } = useCardReader();
  const [traces, setTraces] = useState<ReaderTrace[]>([]);
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<IcCardInfo | null>(null);
  const [cardInfo, setCardInfo] = useState<{ cardTypeNo: number; checksumOk: boolean; cardNo: string; password: string; compCode: number } | null>(null);
  const [amountProbe, setAmountProbe] = useState<Array<{ label: string; cents: number; confident: boolean }>>([]);
  const [rawBlocks, setRawBlocks] = useState<Array<{ label: string; hex: string; note: string }>>([]);
  const [rawInput, setRawInput] = useState('02');
  const [rawResult, setRawResult] = useState<{ sent: string; received: string; data: string } | null>(null);

  const secure = useMemo(() => {
    if (typeof window === 'undefined') return true;
    const { protocol, hostname } = window.location;
    return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  }, []);

  const refresh = useCallback(() => {
    setTraces(reader.getTrace());
  }, [reader]);

  useEffect(() => {
    if (!open) return undefined;
    refresh();
    const timer = window.setInterval(refresh, 600);
    return () => window.clearInterval(timer);
  }, [open, refresh]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      if (!reader.isReady) await reader.requestDevice();
      await action();
    } catch (error) {
      message.error(error instanceof CardReaderError ? error.message : error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const readSerial = () =>
    run(async () => {
      const result = await reader.readSerial();
      message.success(`序列号 ${result.serial}（${result.hex}）`);
    });

  const readCard = () =>
    run(async () => {
      const result = await reader.readIcCard({ requireChecksum: false });
      setCard(result);
      setCardInfo(result.raw.s12b0 ? decodeCardInfoBlock(new Uint8Array(result.raw.s12b0.split(' ').map((v) => parseInt(v, 16)))) : null);
      if (result.raw.s12b2) {
        const mainBlock = new Uint8Array(result.raw.s12b2.split(' ').map((v) => parseInt(v, 16)));
        setAmountProbe(
          probeAmountFormats(mainBlock).map((probe) => ({
            label: `${probe.format.toUpperCase()}｜${probe.note}`,
            cents: probe.cents,
            confident: probe.confident,
          })),
        );
      } else {
        setAmountProbe([]);
      }
      setRawBlocks([
        { label: '12 扇区 0 块（卡信息）', hex: result.raw.s12b0 ?? '', note: '帐户类别/密码/校验/卡号/公司代码' },
        { label: '13 扇区 0 块（备份+姓名）', hex: result.raw.s13b0 ?? '', note: '前 8 字节为姓名（GBK）' },
        { label: '12 扇区 1 块（订餐/扩展）', hex: result.raw.s12b1 ?? '', note: '第 12、13 字节为订餐标记' },
        { label: '12 扇区 2 块（主金额）', hex: result.raw.s12b2 ?? '', note: '金额块' },
        { label: '11 扇区 0 块（小账户）', hex: result.raw.s11b0 ?? '', note: '金额块' },
      ]);
      message.success(`已读取：${result.cardNo || '空白卡'}，卡内余额 ¥${(result.mainBalance ?? 0).toFixed(2)}`);
    });

  const readBalance = () =>
    run(async () => {
      const block = await reader.readRaw(SECTOR.MAIN, 2, 0, 16);
      const value = decodeAmountBlock(block);
      message.success(`主账户金额块：${value.amount.toFixed(2)} 元（格式 ${value.format}，${value.raw}）`);
    });

  const beep = () =>
    run(async () => {
      await reader.beep(2, true);
      message.success('已发送蜂鸣指令');
    });

  const disconnect = async () => {
    await reader.disconnect();
    refresh();
  };

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={880} title="读卡器诊断" destroyOnClose>
      {!supported ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="当前浏览器不支持 WebHID"
          description="请使用 Chrome / Edge 88 及以上版本；Firefox、Safari 暂不支持，可改用带读卡器代理的专用客户端。"
        />
      ) : null}
      {supported && !secure ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="当前不是安全上下文"
          description="WebHID 要求 HTTPS 或 localhost。请通过 https 地址访问，或在本机用 localhost 打开。"
        />
      ) : null}

      <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="状态">
          <Tag color={status === 'connected' ? 'green' : status === 'error' ? 'red' : 'orange'}>{status}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="浏览器支持">{supported ? '支持 WebHID' : '不支持'}</Descriptions.Item>
        <Descriptions.Item label="设备">{device?.productName ?? '-'}</Descriptions.Item>
        <Descriptions.Item label="VID:PID">
          {device ? `${device.vendorId.toString(16).padStart(4, '0')}:${device.productId.toString(16).padStart(4, '0')}` : '-'}
        </Descriptions.Item>
        <Descriptions.Item label="输出报表">
          {device?.reportSize ? `ID=${device.reportId} 长度=${device.reportSize}` : '-'}
        </Descriptions.Item>
        <Descriptions.Item label="HID 描述符" span={2}>
          <Typography.Text style={{ fontSize: 12, fontFamily: 'Consolas, monospace' }} copyable>
            {device?.descriptor ?? '-'}
          </Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label="系统参数">
          公司代码 {config.compCode || '未设置'}，姓名写卡 {config.writePersonName ? '开' : '关'}，小账户{' '}
          {config.useSmallAccount ? '开' : '关'}
        </Descriptions.Item>
      </Descriptions>

      <Space wrap style={{ marginBottom: 12 }}>
        <Button
          icon={<LinkOutlined />}
          loading={busy}
          onClick={() => run(async () => undefined)}
          disabled={reader.isReady}
        >
          连接读卡器
        </Button>
        <Button icon={<DisconnectOutlined />} onClick={disconnect} disabled={!reader.isReady}>
          断开
        </Button>
        <Button onClick={readSerial} disabled={busy}>
          读序列号
        </Button>
        <Button onClick={readCard} disabled={busy}>
          读整卡
        </Button>
        <Button onClick={readBalance} disabled={busy}>
          读主金额块
        </Button>
        <Button icon={<SoundOutlined />} onClick={beep} disabled={busy}>
          蜂鸣
        </Button>
        <Button
          onClick={() => {
            reader.resetStrategy();
            message.success('已清空报表长度锁定，下一条命令会重新探测');
          }}
          disabled={!reader.isReady}
        >
          重新探测报表
        </Button>
      </Space>

      {card ? (
        <>
          <Divider orientation="left" plain style={{ margin: '4px 0 8px' }}>
            卡内数据
          </Divider>
          <Descriptions size="small" bordered column={2} style={{ marginBottom: 8 }}>
            <Descriptions.Item label="序列号（十进制）">{card.uid}</Descriptions.Item>
            <Descriptions.Item label="序列号（字节）">
              {card.uidHex}（反序 {card.uidHex.split(' ').reverse().join(' ')}）
            </Descriptions.Item>
            <Descriptions.Item label="卡号">{card.cardNo || '(空白卡)'}</Descriptions.Item>
            <Descriptions.Item label="卡号（十六进制）">
              {card.raw.s12b0 ? toHex(new Uint8Array(card.raw.s12b0.split(' ').map((v) => parseInt(v, 16))).subarray(5, 9)) : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="帐户类别">{cardInfo?.cardTypeNo ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="密码">{cardInfo?.password ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="公司代码">{cardInfo?.compCode ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="12/0 校验反">
              {cardInfo?.checksumOk ? <Tag color="green">自洽</Tag> : <Tag color="red">不自洽（非本系统卡或读错位置）</Tag>}
            </Descriptions.Item>
            <Descriptions.Item label="主账户">¥{(card.mainBalance ?? 0).toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="小账户">¥{(card.smallBalance ?? 0).toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="姓名" span={2}>{card.personName || '-'}</Descriptions.Item>
          </Descriptions>
          {amountProbe.length > 0 ? (
            <div style={{ marginBottom: 8 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                主金额块三种解释（可用于和 CS 终端显示的余额比对）：
              </Typography.Text>
              <Space direction="vertical" size={0} style={{ display: 'flex' }}>
                {amountProbe.map((probe) => (
                  <Typography.Text key={probe.label} style={{ fontSize: 12 }}>
                    <Tag color={probe.confident ? 'green' : 'default'}>{probe.confident ? '有佐证' : '无佐证'}</Tag>
                    {probe.label} → {probe.cents} 分 = ¥{(probe.cents / 100).toFixed(2)}
                  </Typography.Text>
                ))}
              </Space>
            </div>
          ) : null}
          <Space direction="vertical" style={{ width: '100%', marginBottom: 8 }} size={2}>
            {rawBlocks.map((item) => (
              <Typography.Text key={item.label} style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>
                <b>{item.label}</b>：{item.hex || '-'}
                <span style={{ color: '#8c8c8c' }}>（{item.note}）</span>
              </Typography.Text>
            ))}
          </Space>
        </>
      ) : null}

      <Divider orientation="left" plain style={{ margin: '4px 0 8px' }}>
        原始帧测试
      </Divider>
      <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
        <Input
          value={rawInput}
          onChange={(event) => setRawInput(event.target.value)}
          placeholder="十六进制，如 02（读序列号）、03（读卡）、00 00 FFFFFFFFFFFF（设密钥）"
          style={{ fontFamily: 'Consolas, monospace' }}
        />
        <Button
          type="primary"
          loading={busy}
          onClick={() =>
            run(async () => {
              const result = await reader.rawExchange(rawInput);
              setRawResult(result);
              message.success(`收到 ${result.received.split(' ').length} 字节`);
            })
          }
        >
          发送
        </Button>
      </Space.Compact>
      {rawResult ? (
        <div
          style={{
            marginBottom: 8,
            padding: 8,
            background: 'rgba(0,0,0,0.03)',
            borderRadius: 4,
            fontFamily: 'Consolas, monospace',
            fontSize: 12,
            lineHeight: 1.8,
            wordBreak: 'break-all',
          }}
        >
          <div>下发：{rawResult.sent}</div>
          <div>应答：{rawResult.received}</div>
          <div style={{ color: '#8c8c8c' }}>数据段：{rawResult.data}</div>
        </div>
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
          直接发一帧给读卡器：能收到应答说明发送参数正确；一直无应答说明报表长度/报表 ID 与固件不符，
          点「重新探测报表」让它把所有候选长度再试一遍。
        </Typography.Text>
      )}

      <Divider orientation="left" plain style={{ margin: '4px 0 8px' }}>
        通讯日志（最近 {traces.length} 条）
      </Divider>
      <div
        style={{
          height: 200,
          overflow: 'auto',
          background: 'rgba(0,0,0,0.03)',
          border: '1px solid #f0f0f0',
          borderRadius: 4,
          padding: 8,
          fontFamily: 'Consolas, monospace',
          fontSize: 12,
          lineHeight: 1.7,
        }}
      >
        {traces.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有通讯记录，先连接读卡器并读一次卡" />
        ) : (
          traces.map((trace, index) => (
            <div key={`${trace.at}-${index}`} style={{ color: DIR_COLOR[trace.dir] }}>
              {formatTime(trace.at)} {trace.dir.toUpperCase()} {trace.bytes || trace.text}
              {trace.bytes && trace.text ? <span style={{ color: '#8c8c8c' }}> {trace.text}</span> : null}
            </div>
          ))
        )}
      </div>
      <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 12 }}>
        SOH=01，ACK=06，NAK=15；下发帧结构 SOH+LEN+(255-LEN)+命令+数据+校验，校验为命令起逐字节累加。
        若日志里能看到下发但没有上报，通常是卡片未放好或读卡器已被其他程序占用。
      </div>
    </Modal>
  );
}
