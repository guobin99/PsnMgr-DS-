/**
 * ID 卡号换算（与 CS `uReadWriteCard.pas::fnTranCardID` 逐字节一致）。
 *
 * CS 在 ID 卡模式下不写卡、不读 12 扇区，只调用 fnReadSN 拿到 4 字节序列号，
 * 再按系统参数 IDCardLen 换算成十进制卡号，存入 ST_Person.Card_No：
 *
 *   cardArray[0] = aCardID and $FF
 *   cardArray[1] = (aCardID shr 8) and $FF
 *   cardArray[2] = (aCardID shr 16) and $FF
 *   IDCardLen=6  -> cardArray[0] + cardArray[1] * 256
 *   IDCardLen=8  -> cardArray[0] + cardArray[1] * 256 + 100000 * cardArray[2]
 *   其它(默认10) -> aCardID 原值
 *
 * BS 必须按同一公式换算，否则 BS 发的 ID 卡号在 CS 终端刷卡时对不上。
 */
export function convertIdSerialToCardNo(serial: number | string, idCardLen = 10): string {
  const value = Number(serial);
  if (!Number.isFinite(value) || value < 0) return '';
  // Delphi 用 Int64 承载，WebHID 的读序列号应答只有 4 字节，按无符号 32 位处理
  const uid = value >>> 0;
  const b0 = uid & 0xff;
  const b1 = (uid >>> 8) & 0xff;
  const b2 = (uid >>> 16) & 0xff;

  let cardNo: number;
  if (idCardLen === 6) cardNo = b0 + b1 * 256;
  else if (idCardLen === 8) cardNo = b0 + b1 * 256 + 100000 * b2;
  else cardNo = uid;
  return String(cardNo);
}

/** 卡类型判定（与两版后端 CardBiz.IsIcCardType 一致：含 IC 子串，忽略大小写） */
export function isIcCardType(cardType: string | null | undefined): boolean {
  return Boolean(cardType) && /ic/i.test(String(cardType));
}
