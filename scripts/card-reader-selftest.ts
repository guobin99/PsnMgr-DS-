/**
 * 读写卡协议自测（不需要硬件）。
 *
 * 用 MockDriver 在内存里模拟一张一卡通卡片，覆盖：组帧/拆帧、粘包与噪声、ACK/NAK、
 * 金额块解码、卡信息块校验反、GBK 姓名、订餐标记，以及页面实际调用的
 * cardReader.readIcCard / writeCard / writeBalance / writeDcOrder。
 *
 * 运行（在项目根目录）：
 *   npx esbuild scripts/card-reader-selftest.ts --bundle --platform=node --format=cjs --outfile=.selftest.cjs --log-level=error
 *   node .selftest.cjs
 */
// @ts-nocheck
globalThis.window = globalThis as any;
import { MockDriver, describeDevice, buildStrategies } from '../src/services/cardReader/drivers';
import { Mfrc500Transport } from '../src/services/cardReader/mfrc500';
import { buildFrame, buildResponseFrame, parseFrame, FrameParser, toHex, fromHex, SECTOR } from '../src/services/cardReader/protocol';
import { decodeAmountBlock, encodePersonName, decodePersonName, decodeCardInfoBlock, cardInfoChecksum, applyDcOrder, decodeDcOrders, probeAmountFormats, encodeValueBlock } from '../src/services/cardReader/layout';
import { decodeGbk, encodeGbk } from '../src/services/cardReader/gbk';
import { convertIdSerialToCardNo, isIcCardType } from '../src/services/cardReader/idCard';
import { DEFAULT_READER_CONFIG } from '../src/services/cardReader/types';

function assert(cond: any, msg: string) {
  if (!cond) { console.error('FAIL: ' + msg); process.exitCode = 1; } else { console.log('ok  ' + msg); }
}

async function main() {
  // 1. 组帧 / 拆帧
  const frame = buildFrame([0x02]);
  assert(toHex(frame) === '01 01 FE 02 02', '读序列号帧 ' + toHex(frame));
  const ack = buildFrame([0x06]);
  assert(toHex(ack) === '01 01 FE 06 06', 'ACK 帧与文档一致 1+1+254+6+6');
  const parsed = parseFrame(frame);
  assert(parsed && parsed.ok && parsed.data.length === 1, '单帧解析');

  // 2. 粘包 + 噪声
  const parser = new FrameParser();
  const merged = new Uint8Array([0x00, 0x01, ...frame, ...ack]);
  parser.push(merged);
  const f1 = parser.take();
  const f2 = parser.take();
  assert(f1 && toHex(f1.data) === '02', '噪声后仍能取出第一帧');
  assert(f2 && toHex(f2.data) === '06', '粘包取出第二帧');

  // 3. 金额块：MIFARE 值块
  const block = new Uint8Array(16);
  const cents = 12345;
  block[0] = cents & 0xff; block[1] = (cents >> 8) & 0xff; block[2] = (cents >> 16) & 0xff; block[3] = (cents >> 24) & 0xff;
  for (let i = 0; i < 4; i++) block[4 + i] = ~block[i] & 0xff;
  for (let i = 0; i < 4; i++) block[8 + i] = block[i];
  const decoded = decodeAmountBlock(block);
  assert(decoded.cents === 12345 && decoded.format === 'mf1', '金额块解码 ' + decoded.amount);

  // 4. 卡信息块校验反
  const info = new Uint8Array(16);
  info[0] = 1; info[1] = 0x04; info[2] = 0xd2; // 卡类 1，密码 1234
  const sum = cardInfoChecksum(info);
  info[3] = sum >> 8; info[4] = sum & 0xff;
  const parsedInfo = decodeCardInfoBlock(info);
  assert(parsedInfo.checksumOk && parsedInfo.password === '1234', '卡信息块校验反自洽，密码 ' + parsedInfo.password);

  // 5. GBK 姓名
  const nameBytes = encodePersonName('张伟');
  assert(toHex(nameBytes.subarray(0, 4)) === 'D5 C5 CE B0', 'GBK 姓名编码');
  assert(decodePersonName(nameBytes) === '张伟', 'GBK 姓名解码');

  // 6. 订餐标记
  let dc = applyDcOrder(new Uint8Array(16), 4, 1, 'add');
  assert(decodeDcOrders(dc).length === 1 && decodeDcOrders(dc)[0].text === '04002', '订餐标记 04|002');
  dc = applyDcOrder(dc, 4, 1, 'remove');
  assert(dc[12] === 0x01, '订餐标记删除后置 1');

  // 7. 走完整 Mock 链路：读序列号 → 读卡信息 → 读金额 → 写金额 → 回头校验
  const driver = new MockDriver({ cardNo: '10000001', mainBalance: 100, smallBalance: 20 });
  const transport = new Mfrc500Transport(driver, { ...DEFAULT_READER_CONFIG });
  const sn = await transport.readSerial();
  assert(sn.value > 0, '读序列号 ' + sn.value + ' / ' + sn.hex);
  const cardInfo = await transport.readAt(SECTOR.MAIN, 0, 0, 16);
  const ci = decodeCardInfoBlock(cardInfo);
  assert(ci.cardNo === '10000001' && ci.checksumOk, '读卡信息块卡号 ' + ci.cardNo);
  const money = decodeAmountBlock(await transport.readAt(SECTOR.MAIN, 2, 0, 16));
  assert(money.cents === 10000, '读主金额 ' + money.amount);

  await transport.setRead(SECTOR.MAIN, 2, 0, 4);
  await transport.writeValue(25050);
  const after = decodeAmountBlock(await transport.readAt(SECTOR.MAIN, 2, 0, 16));
  assert(after.cents === 25050, '写金额后回读 ' + after.amount);

  // 8. 无卡时应报 NO_CARD
  driver.setCardPresent(false);
  let errorCaught = '';
  try { await transport.readSerial(); } catch (e: any) { errorCaught = e.code; }
  assert(errorCaught === 'NO_CARD', '无卡时报 NO_CARD');

  console.log('\n协议自测完成');
}

main().catch((e) => { console.error(e); process.exit(1); });

// 8.3 真实设备帧回放（2026-12-01 用 pywinusb 直接从 SUITYOU IC READER 2233S 抓到的字节）
function realFrameTest() {
  const real = (hex: string) => new Uint8Array(fromHex(hex));

  // 读序列号：LEN=4 不含命令，CHK = 80+7C+F3+34+54 = 0x77
  const snFrame = real('01 04 FB 80 7C F3 34 54 77');
  const sn = parseFrame(snFrame);
  assert(sn && sn.ok, '真实读序列号帧可解析（LEN 不含命令）');
  assert(sn && toHex(sn.data) === '80 7C F3 34 54', '序列号数据段 = 80 7C F3 34 54');
  const snBytes = sn.data.subarray(1, 5);
  const uid = (snBytes[0] | snBytes[1]<<8 | snBytes[2]<<16 | snBytes[3]<<24) >>> 0;
  assert(uid === 1412756348, '序列号 = ' + uid + '（现场值 1412756348）');

  // ACK：LEN = 0，不能被当成无效帧
  const ack = parseFrame(real('01 00 FF 06 06'));
  assert(ack && ack.ok && ack.data.length === 1 && ack.data[0] === 0x06, 'ACK 帧 01 00 FF 06 06 可解析');

  // 读卡：LEN = 16，数据段 = 81 + 16 字节
  const card = parseFrame(real('01 10 EF 81 01 04 57 FB DC B8 2D C6 A4 42 3A 35 C7 00 00 00 7B'));
  assert(card && card.ok, '真实读卡帧可解析');
  const info = decodeCardInfoBlock(card.data.subarray(1));
  assert(info.cardNo === '3090007716' && info.checksumOk, '卡号 3090007716 且校验自洽');
  // 12/0 的 [1..2] 是 2 字节大端整数：04 57 = 1111，CS 用 IntToStr(Info.vPassword) 显示十进制
  assert(info.password === '1111', '卡密码 = ' + info.password + '（现场 04 57 = 1111）');
  assert(info.compCode === 0x423a35c7, '公司代码 = 0x' + info.compCode.toString(16));

  // 金额块：999600 分 = 9996.00 元，标准 MIFARE 值块（地址 0x32 = 12*4+2）
  const money = real('B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD');
  const moneyValue = decodeAmountBlock(money);
  assert(moneyValue.cents === 999600 && moneyValue.format === 'mf1', '卡内余额 = ' + moneyValue.amount.toFixed(2) + ' 元（现场值 9996.00）');

  // 文档写法的帧（LEN 含命令）也必须兼容
  const docAck = parseFrame(real('01 01 FE 06 06'));
  assert(docAck && docAck.ok, '文档式 ACK 01 01 FE 06 06 同样兼容');
  const docSn = parseFrame(real('01 05 FA 80 7C F3 34 54 77'));
  assert(docSn && docSn.ok, '文档式读序列号帧（LEN 含命令）同样兼容');

  // 报表尾部 0 填充 + 两帧粘连（真实 64 字节输入报表的形态）
  const padded = new Uint8Array(65);
  padded.set(snFrame, 0);
  padded.set(ackFrameBytes(), 9);
  const parser2 = new FrameParser();
  parser2.push(padded);
  const first = parser2.take();
  const second = parser2.take();
  assert(first && first.ok && toHex(first.data) === '80 7C F3 34 54', '粘连帧中的第一帧可解析');
  assert(second && second.ok && second.data[0] === 0x06, '粘连帧中的第二帧可解析');
}
function ackFrameBytes() { return new Uint8Array(fromHex('01 00 FF 06 06')); }

// 8.4 HID 描述符解析与发送策略（决定「指令发得对不对」，直接对应现场"无应答"故障）
function descriptorTest() {
  // 典型无报表 ID 的读卡器：一个 64 字节输入 + 一个 64 字节输出
  const single = {
    vendorId: 0x0483,
    productId: 0x5790,
    collections: [
      {
        usagePage: 0xff00,
        usage: 1,
        inputReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 64 }] }],
        outputReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 64 }] }],
      },
    ],
  } as any;
  const singleDesc = describeDevice(single);
  assert(singleDesc.outputs.length === 1 && singleDesc.outputs[0].size === 64, '单报表设备：输出报表 64 字节');
  const singleStrategies = buildStrategies(singleDesc);
  assert(singleStrategies[0].size === 64 && singleStrategies[0].reportId === 0, '策略首选 ID0/64B');

  // 多报表设备：ID0 的 8 字节小报表 + ID1 的 64 字节大报表，必须选大报表（旧逻辑会选错）
  const multi = {
    collections: [
      {
        usagePage: 0x0001,
        usage: 0x0006,
        outputReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 8 }] }],
        inputReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 8 }] }],
      },
      {
        usagePage: 0xff00,
        usage: 1,
        outputReports: [{ reportId: 1, items: [{ reportSize: 8, reportCount: 64 }] }],
        inputReports: [{ reportId: 1, items: [{ reportSize: 8, reportCount: 64 }] }],
      },
    ],
  } as any;
  const multiDesc = describeDevice(multi);
  const multiStrategies = buildStrategies(multiDesc);
  assert(multiStrategies[0].size === 64 && multiStrategies[0].reportId === 1, '多报表设备：首选声明最长的 ID1/64B');
  assert(multiStrategies.length <= 4, '策略数量受限于 4 个，避免长时间探测');

  // 描述符完全缺失时仍能给出可用候选
  const emptyDesc = describeDevice({ collections: [] } as any);
  const emptyStrategies = buildStrategies(emptyDesc);
  assert(emptyStrategies.length > 0 && emptyStrategies.some((item) => item.size === 64), '描述符缺失时回退 64 字节候选');
}

// 8.5 现场实测数据还原：假设卡是标准舒特格式，验证读出值是否自洽
function fieldDataTest() {
  // 卡号 3090007716 = 0xB82DC6A4
  const info = new Uint8Array(16);
  info[0] = 1;            // 卡类
  info[1] = 0x12; info[2] = 0x34; // 密码 4660
  info[5] = 0xb8; info[6] = 0x2d; info[7] = 0xc6; info[8] = 0xa4; // 卡号
  info[9] = 0; info[10] = 0; info[11] = 0; info[12] = 1;          // 公司代码 1
  const sum = cardInfoChecksum(info);
  info[3] = sum >> 8; info[4] = sum & 0xff;
  const parsed = decodeCardInfoBlock(info);
  assert(parsed.cardNo === '3090007716', '卡号 0xB82DC6A4 大端解析 = ' + parsed.cardNo);
  assert(parsed.checksumOk, '按舒特公式补校验反后自洽');
  assert(toHex(info.subarray(5, 9)) === 'B8 2D C6 A4', '卡号在 12/0 的 [5..8]');

  // 余额 9996.00 元 = 999600 分 = 0x000F40B0，按 MIFARE 值块写法
  const money = new Uint8Array(16);
  const cents = 999600;
  money[0] = cents & 0xff; money[1] = (cents >> 8) & 0xff; money[2] = (cents >> 16) & 0xff; money[3] = (cents >> 24) & 0xff;
  for (let i = 0; i < 4; i++) money[4 + i] = ~money[i] & 0xff;
  for (let i = 0; i < 4; i++) money[8 + i] = money[i];
  money[12] = 2; money[13] = 0xfd; money[14] = 2; money[15] = 0xfd;
  const decodedMoney = decodeAmountBlock(money);
  assert(decodedMoney.cents === 999600 && decodedMoney.format === 'mf1', '余额 999600 分 = ' + decodedMoney.amount.toFixed(2) + ' 元（' + decodedMoney.format + '）');

  const probes = probeAmountFormats(money);
  assert(probes.length === 3 && probes[0].confident && probes[0].format === 'mf1', '金额块三种解释，MF1 有取反佐证');

  // 乱码块不应再解出离谱金额
  const garbage = new Uint8Array(16).fill(0xa5);
  const bad = decodeAmountBlock(garbage);
  assert(bad.cents === 0, '无法确认格式的块按 0 处理（得到 ' + bad.cents + '）');

  // 值块编码必须与现场抓帧逐字节一致：
  // 12/2 = 9996.00 元 → B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD（addr = 12×4+2 = 0x32）
  const valueBlock = encodeValueBlock(999600, 12 * 4 + 2);
  assert(
    toHex(valueBlock) === 'B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD',
    '写值块兜底：12/2 编码与抓帧一致（' + toHex(valueBlock) + '）',
  );
  const valueBlockBack = decodeAmountBlock(valueBlock);
  assert(valueBlockBack.cents === 999600 && valueBlockBack.format === 'mf1', '写值块兜底：编码后可解回 9996.00（mf1）');
  // 11/0 小账户：addr = 11×4+0 = 0x2C
  const smallBlock = encodeValueBlock(0, 11 * 4 + 0);
  assert(toHex(smallBlock).slice(36) === '2C D3 2C D3', '写值块兜底：11/0 地址字节为 2C D3 2C D3');
}
realFrameTest();
descriptorTest();
fieldDataTest();
idCardTest();

// 8.7 ID 卡：只读序列号、序列号按 IDCardLen 换算成卡号（与 CS fnTranCardID 一致）
function idCardTest() {
  // 现场抓到的序列号 1412756348 = 0x5434F37C，字节 7C F3 34 54
  const uid = 1412756348;

  // IDCardLen=10（默认）：原值
  assert(convertIdSerialToCardNo(uid, 10) === '1412756348', 'ID 卡 10 位：原值 1412756348');
  // IDCardLen=6：b0 + b1*256 = 0x7C + 0xF3*256 = 124 + 62208 = 62332
  assert(convertIdSerialToCardNo(uid, 6) === '62332', 'ID 卡 6 位：62332（CS fnTranCardID）');
  // IDCardLen=8：+ 100000*b2 = 62332 + 100000*0x34(52) = 5262332
  assert(convertIdSerialToCardNo(uid, 8) === '5262332', 'ID 卡 8 位：5262332（CS fnTranCardID）');

  // 卡类型判定与两版后端 IsIcCardType 一致
  assert(isIcCardType('IC卡') && isIcCardType('ic') && isIcCardType('M1-IC卡'), 'IC 卡类型判定');
  assert(!isIcCardType('ID卡') && !isIcCardType('') && !isIcCardType(null), 'ID 卡/空值判定为非 IC');

  // 默认配置应是 IC 卡、10 位，避免未接后端时把 IC 卡当 ID 卡读
  assert(DEFAULT_READER_CONFIG.isIcCard === true && DEFAULT_READER_CONFIG.idCardLen === 10, '默认配置：IC 卡 / 10 位');
}

async function checksumGateTest() {
  await cardReader.useMockCard({ cardNo: '3090007716', mainBalance: 9996, corruptChecksum: true });
  let code = '';
  try { await cardReader.readIcCard(); } catch (e: any) { code = e.code; }
  assert(code === 'CHECKSUM_ERROR', '校验不自洽时拒绝读卡（' + code + '）');

  const relaxed = await cardReader.readIcCard({ requireChecksum: false });
  assert(relaxed.cardNo === '3090007716', '诊断模式可忽略校验读取（卡号 ' + relaxed.cardNo + '）');
}

// 9. 完整业务链路（页面实际调用的 API）
import { cardReader } from '../src/services/cardReader/cardService';

async function serviceTest() {
  await cardReader.useMockCard();
  const card = await cardReader.readIcCard();
  assert(card.cardNo === '100002000', 'readIcCard 卡号 ' + card.cardNo);
  assert(typeof card.mainBalance === 'number', 'readIcCard 主账户 ' + card.mainBalance);

  // 换一张空白卡测发卡
  await cardReader.useMockCard({ cardNo: '', mainBalance: 0, smallBalance: 0 });
  const writeResult = await cardReader.writeCard({ cardNo: '10000002', cardTypeNo: 2, password: '8888', compCode: 7, mainBalance: 66.6, personName: 'AB' }, { expectCardNo: undefined });
  assert(writeResult.ok && writeResult.card?.cardNo === '10000002', 'writeCard 发卡后回读卡号 ' + writeResult.card?.cardNo);
  assert(writeResult.card?.mainBalance === 66.6, 'writeCard 金额回读 ' + writeResult.card?.mainBalance);
  assert(writeResult.card?.password === '8888', 'writeCard 密码回读 ' + writeResult.card?.password);

  // 卡号不符必须拒绝
  let mismatch = '';
  try { await cardReader.writeCard({ mainBalance: 1 }, { expectCardNo: '99999999' }); } catch (e: any) { mismatch = e.code; }
  assert(mismatch === 'CARD_NO_MISMATCH', '卡号不符拒绝写卡 ' + mismatch);

  const balanceResult = await cardReader.writeBalance({ main: 88.88 }, { expectCardNo: '10000002' });
  assert(balanceResult.card?.mainBalance === 88.88, 'writeBalance 回读 ' + balanceResult.card?.mainBalance);

  const dc = await cardReader.writeDcOrder(5, 0, 'add', { expectCardNo: '10000002' });
  assert(dc.ok, 'writeDcOrder 成功');
  console.log('\n业务链路自测完成');
}

checksumGateTest()
  .then(serviceTest)
  .catch((e) => { console.error('FAIL 业务链路:', e); process.exit(1); });
