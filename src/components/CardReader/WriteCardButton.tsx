import { useState } from 'react';
import { App, Button, Tooltip } from 'antd';
import { CreditCardOutlined } from '@ant-design/icons';
import { useCardReader } from '@/hooks/useCardReader';
import { CardReaderError, type CardWriteRequest, type CardWriteResult } from '@/services/cardReader';
import { reportCardWrite, type CardWriteScene } from '@/services/cardReaderApi';

export interface WriteCardButtonProps {
  /** 惰性取写卡数据：点击时才计算，避免表单每次输入都重算 */
  payload: () => CardWriteRequest | null;
  /** 期望卡号：卡内卡号不一致直接拒绝，防止拿错卡 */
  expectCardNo?: string;
  scene: CardWriteScene;
  personId?: number;
  requestNo?: string;
  text?: string;
  disabled?: boolean;
  block?: boolean;
  size?: 'small' | 'middle' | 'large';
  type?: 'default' | 'primary' | 'dashed' | 'link' | 'text';
  tooltip?: string;
  onWritten?: (result: CardWriteResult) => void;
}

/**
 * 「写入卡内」按钮：把业务数据写进操作员手里这张卡，并回填「已写卡」标记。
 *
 * 与 CS 的差异只有一点：CS 直接把内存里的数据写卡，BS 是先由后端算好应收应付、
 * 操作员确认后再写卡，因此写卡前的卡号校验（expectCardNo）是必须的防错环节。
 */
export default function WriteCardButton({
  payload,
  expectCardNo,
  scene,
  personId,
  requestNo,
  text = '写入卡内',
  disabled,
  block,
  size = 'middle',
  type = 'default',
  tooltip,
  onWritten,
}: WriteCardButtonProps) {
  const { message } = App.useApp();
  const { reader } = useCardReader();
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    const data = payload();
    if (!data) {
      message.warning('请先填写完整的业务数据');
      return;
    }
    setLoading(true);
    try {
      if (!reader.isReady) await reader.requestDevice();
      const result = await reader.writeCard(data, { expectCardNo });
      message.success('卡内数据已写入并回读校验通过');
      reportCardWrite({
        cardNo: result.card?.cardNo ?? data.cardNo,
        personId,
        uid: result.uid,
        scene,
        success: true,
        steps: result.steps,
        card: result.card,
        requestNo,
      }).catch(() => undefined);
      onWritten?.(result);
    } catch (error) {
      const text2 = error instanceof CardReaderError ? error.message : error instanceof Error ? error.message : '写卡失败';
      message.error(text2);
      reportCardWrite({
        cardNo: expectCardNo ?? data.cardNo,
        personId,
        scene,
        success: false,
        steps: error instanceof CardReaderError && error.detail ? [{ step: '写卡', ok: false, detail: error.detail }] : [{ step: '写卡', ok: false, detail: text2 }],
        requestNo,
      }).catch(() => undefined);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Tooltip title={tooltip}>
      <Button
        icon={<CreditCardOutlined />}
        loading={loading}
        disabled={disabled}
        block={block}
        size={size}
        type={type}
        onClick={handleClick}
      >
        {text}
      </Button>
    </Tooltip>
  );
}
