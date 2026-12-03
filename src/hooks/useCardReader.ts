import { useEffect, useSyncExternalStore } from 'react';
import { cardReader } from '@/services/cardReader';
import { bootstrapCardReader } from '@/services/cardReaderApi';

/**
 * 订阅读卡器状态。
 * 返回值直接带上单例引用，页面里可以 `const { reader, status } = useCardReader()`。
 *
 * 首次使用会自动拉取服务端参数并尝试静默重连（不弹窗），
 * 需要用户点击才能申请的授权由 ReadCardButton 负责触发。
 */
export function useCardReader() {
  const snapshot = useSyncExternalStore(cardReader.subscribe, cardReader.getSnapshot, cardReader.getSnapshot);

  useEffect(() => {
    void bootstrapCardReader();
  }, []);

  return { ...snapshot, reader: cardReader };
}

export default useCardReader;
