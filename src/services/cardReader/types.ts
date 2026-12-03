/**
 * 读卡器（MIFARE 一卡通读头 · USB HID）类型定义。
 *
 * 设计约束（与 CS 人脸通一致）：
 * 1. 浏览器只通过 WebHID 访问本地读卡器，不加载任何动态库；
 * 2. 卡内结构与 CS 的 uReadWriteCard.pas 完全一致，保证 CS 终端与 BS 读写同一张卡；
 * 3. 只实现 HID 口（VID 0x0483 / PID 0x5790）的 IC 卡读写与 ID 卡序列号读取，不实现 COM 口与 CPU 卡。
 */

/** 驱动类型：webhid 为真实读卡器，mock 为演示/联调用的内存卡 */
export type ReaderDriverKind = 'webhid' | 'mock';

/** 读卡器运行状态 */
export type ReaderStatus = 'unsupported' | 'idle' | 'connecting' | 'connected' | 'busy' | 'error';

/** 已授权的设备信息 */
export interface ReaderDeviceInfo {
  kind: ReaderDriverKind;
  vendorId: number;
  productId: number;
  productName: string;
  /** WebHID 输出报表标识，诊断用（无报表 ID 时为 0） */
  reportId?: number;
  /** WebHID 输出报表数据段长度（字节），诊断用 */
  reportSize?: number;
  /** HID 描述符摘要，诊断用 */
  descriptor?: string;
}

/** 读卡器业务参数，由服务端下发（BS_SysConfig），缺省值即 CS 的默认行为 */
export interface CardReaderConfig {
  /** 是否启用读卡器 */
  enabled: boolean;
  vendorId: number;
  productId: number;
  /** 一卡通公司代码，写卡时写入 12 扇区 0 块第 9~12 字节 */
  compCode: number;
  /** 对应 CS 的 gIsWritePersonName：发卡时是否把姓名写入 13 扇区 0 块 */
  writePersonName: boolean;
  /** 对应 CS 的 gIsNoUseSmall 取反：是否启用小账户（11 扇区 / 14 扇区备份） */
  useSmallAccount: boolean;
  /** 帐户密码是否随库同步（Card.Pwd.SyncCard），同步时改密需写卡 */
  syncCardPassword: boolean;
  /** 资金业务是否必须先写卡后记账（Card.Fund.RequireCardWritten） */
  requireCardWritten: boolean;
  /**
   * 读卡时是否要求 12 扇区 0 块校验反自洽（Card.Reader.RequireChecksum）。
   * 默认开启：挡住「非本系统卡/读错位置」的脏数据；现场若全是老版本卡可临时关闭。
   */
  requireChecksum: boolean;
  /** 单条命令等待 ACK 的超时（毫秒） */
  ackTimeoutMs: number;
  /** 寻卡（读卡号/读块）整体超时（毫秒），对应 CS 的 20×200ms 轮询 */
  cardTimeoutMs: number;
  /**
   * 账户信息设置登记的卡类型（ST_CardInfo.Card_Type，'IC卡' / 'ID卡'）。
   * 决定读卡口径：IC 卡读 12 扇区取逻辑卡号；ID 卡只读序列号，序列号即卡号。
   */
  cardType: string;
  /** 是否 IC 卡（由服务端按 cardType 判定后下发，前端不自行猜） */
  isIcCard: boolean;
  /**
   * ID 卡号长度（CS 的 IDCardLen 参数：6 / 8 / 10）。
   * ID 卡读到的 4 字节序列号按 CS fnTranCardID 换算成卡号后才是 ST_Person.Card_No 的值。
   */
  idCardLen: number;
}

export const DEFAULT_READER_CONFIG: CardReaderConfig = {
  enabled: true,
  vendorId: 0x0483,
  productId: 0x5790,
  compCode: 0,
  writePersonName: true,
  useSmallAccount: true,
  syncCardPassword: true,
  requireCardWritten: true,
  requireChecksum: true,
  ackTimeoutMs: 1500,
  cardTimeoutMs: 4000,
  cardType: 'IC卡',
  isIcCard: true,
  idCardLen: 10,
};

/** 订餐标记（12 扇区 1 块第 12、13 字节，5bit 日期 + 3bit 餐次） */
export interface DcOrderMark {
  /** 日期，1~31 */
  date: number;
  /** 餐次，0 起（0 表示第 1 餐） */
  meal: number;
  /** 展示文本，形如 04002 */
  text: string;
}

/** 卡内金额块解析结果 */
export interface CardAmountValue {
  /** 金额（元，两位小数） */
  amount: number;
  /** 金额（分） */
  cents: number;
  /** 命中的存储格式：mf1 = MIFARE 值块，be = 4 字节高位在前，le = 4 字节低位在前 */
  format: 'mf1' | 'be' | 'le';
  /** 原始 16 进制 */
  raw: string;
}

/** 一张 IC 卡读出的全部业务数据 */
export interface IcCardInfo {
  /** 卡序列号（十进制，与 CS fnReadSN 一致） */
  uid: string;
  /** 卡序列号原始 4 字节（HEX） */
  uidHex: string;
  /** 逻辑卡号（12 扇区 0 块第 5~8 字节），空白卡为空 */
  cardNo?: string;
  /** 帐户类别编号（12 扇区 0 块第 0 字节） */
  cardTypeNo?: number;
  /** 帐户密码（4 位，12 扇区 0 块第 1~2 字节） */
  password?: string;
  /** 公司代码（12 扇区 0 块第 9~12 字节） */
  compCode?: number;
  /** 主账户金额（12 扇区 2 块） */
  mainBalance?: number;
  /** 小账户金额（11 扇区 0 块） */
  smallBalance?: number;
  /** 人员姓名（13 扇区 0 块第 0~7 字节，GBK） */
  personName?: string;
  /** 12 扇区 0 块校验反是否自洽 */
  checksumOk: boolean;
  /** 订餐标记 */
  dcOrders: DcOrderMark[];
  /** 各块原始数据，键名形如 s12b0、s12b2、s11b0 */
  raw: Record<string, string>;
  /** 读取耗时（毫秒） */
  elapsedMs: number;
  readAt: number;
}

/** 写卡请求：字段缺省表示不改动该部分 */
export interface CardWriteRequest {
  /** 逻辑卡号；写入时会同步清空 12/1、13/1 块（与 CS 一致） */
  cardNo?: string;
  /** 帐户类别编号，0~255 */
  cardTypeNo?: number;
  /** 帐户密码，4 位数字 */
  password?: string;
  /** 公司代码 */
  compCode?: number;
  /** 主账户金额（元） */
  mainBalance?: number;
  /** 小账户金额（元） */
  smallBalance?: number;
  /** 人员姓名，最多 4 个汉字（8 字节 GBK） */
  personName?: string;
}

/** 写卡单步结果 */
export interface CardWriteStep {
  step: string;
  ok: boolean;
  detail?: string;
}

/** 写卡结果 */
export interface CardWriteResult {
  ok: boolean;
  steps: CardWriteStep[];
  /** 写后回读校验得到的卡数据 */
  card?: IcCardInfo;
  uid?: string;
}

/** 通讯日志（诊断面板与问题定位使用） */
export interface ReaderTrace {
  at: number;
  /** 方向：tx 下发、rx 上报、info 说明 */
  dir: 'tx' | 'rx' | 'info';
  /** 十六进制字节串 */
  bytes: string;
  /** 说明文字 */
  text?: string;
}

/** 读卡器异常码 */
export type CardReaderErrorCode =
  | 'UNSUPPORTED'
  | 'NO_PERMISSION'
  | 'NOT_CONNECTED'
  | 'NO_CARD'
  | 'TIMEOUT'
  | 'NAK'
  | 'BAD_FRAME'
  | 'CARD_NOT_BLANK'
  | 'CARD_NO_MISMATCH'
  | 'COMP_CODE_MISMATCH'
  | 'CHECKSUM_ERROR'
  | 'VERIFY_FAILED'
  | 'BUSY'
  | 'CONFIG_DISABLED'
  | 'UNKNOWN';

/** 读卡器异常：code 供业务层区分处理，message 直接面向操作员 */
export class CardReaderError extends Error {
  code: CardReaderErrorCode;

  detail?: string;

  constructor(code: CardReaderErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'CardReaderError';
    this.code = code;
    this.detail = detail;
  }
}

/** 读卡器对外状态快照（React 通过 useSyncExternalStore 订阅） */
export interface ReaderSnapshot {
  status: ReaderStatus;
  supported: boolean;
  device: ReaderDeviceInfo | null;
  config: CardReaderConfig;
  /** 最近一次错误 */
  error: string | null;
}
