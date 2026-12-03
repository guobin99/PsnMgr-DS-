/**
 * 读写卡能力对外入口。
 *
 * 用法（页面内）：
 *   const reader = useCardReader();
 *   const card = await reader.readIcCard({ expectCardNo: cardNo });
 *
 * 注意：
 *   - 首次连接必须由用户点击触发（浏览器安全要求），之后浏览器会记住授权，可静默重连；
 *   - 仅 Chrome / Edge 88+ 支持 WebHID，且页面必须是 HTTPS 或 localhost。
 */

export { cardReader } from './cardService';
export type { ReadIcCardOptions } from './cardService';
export { buildStrategies, describeDevice, MockDriver, WebHidDriver } from './drivers';
export type { CardReaderDriver, HidDescriptorSummary, HidReportSummary } from './drivers';
export { Mfrc500Transport, sleep } from './mfrc500';
export {
  applyDcOrder,
  assertCardNo,
  buildIcCardInfo,
  cardInfoChecksum,
  decodeAmountBlock,
  decodeCardInfoBlock,
  decodeDcOrders,
  decodePersonName,
  encodeCardInfoBlock,
  encodePersonName,
  encodeValueBlock,
  encodeValueCents,
  MAX_CENTS,
  probeAmountFormats,
  toCardTypeNo,
  yuanToCents,
} from './layout';
export type { AmountProbe } from './layout';
export { decodeGbk, encodeGbk } from './gbk';
export { convertIdSerialToCardNo, isIcCardType } from './idCard';
export {
  buildFrame,
  buildResponseFrame,
  checksum,
  CMD,
  describeCommand,
  FrameParser,
  fromHex,
  parseFrame,
  RESP,
  SECTOR,
  toHex,
} from './protocol';
export { CardReaderError, DEFAULT_READER_CONFIG } from './types';
export type {
  CardAmountValue,
  CardReaderConfig,
  CardReaderErrorCode,
  CardWriteRequest,
  CardWriteResult,
  CardWriteStep,
  DcOrderMark,
  IcCardInfo,
  ReaderDeviceInfo,
  ReaderSnapshot,
  ReaderStatus,
  ReaderTrace,
} from './types';
