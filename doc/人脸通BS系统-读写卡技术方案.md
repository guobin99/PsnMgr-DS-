# 人脸通 BS 系统 · 前端读写卡技术方案（USB HID · 免插件）

> 结论先行：**可以实现**。用浏览器原生 **WebHID** 直接驱动读卡器，前端不加载任何动态库、不装控件、不起本地服务；
> 卡内数据结构与 CS 的 `uReadWriteCard.pas` 完全一致，BS 写出的卡 CS 终端可直接识别，反之亦然。

| 项目 | 内容 |
| --- | --- |
| 适用范围 | IC 卡（MIFARE 1K，扇区 11/12/13/14）读写、ID 卡（125kHz）序列号读取 |
| 不支持 | COM 口读卡、CPU 卡读写（按要求裁剪） |
| 硬件 | 舒特 MIFARE 读头 v3，USB HID，VID `0x0483` / PID `0x5790` |
| 浏览器 | Chrome / Edge 88+，**HTTPS 或 localhost** |
| 涉及工程 | 前端 `PsnMgr`（主端）、`PsnMgr(DS)`（DS 端）同源同步；后端 `PsnMgrService(NetCore)`、`PsnMgrService(Net)` 同源同步 |

---

## 1. 为什么不需要动态库

CS 端读写卡的调用链是：

```
uReadWriteCard.pas ──► MFRC500.dll ──► uHIDMFRC.pas ──► JvHidController（USB HID 读写）
                                              │
                                        uHIDRW.pas（报表编解码）
```

`MFRC500.dll` 在 HID 模式下做的事只有一件：**把业务参数拼成 5~21 字节的串口式命令帧，再塞进 64 字节的 HID 报表发出去**。
帧格式在 `E:\MFRC500\MIFARE 读卡器v3接口文档.doc` 里有完整定义，浏览器用 `navigator.hid.sendReport()` /
`inputreport` 事件可以做到同样的事，因此**整条链上唯一不可替代的只有"谁去发这个报表"**，而这一步浏览器原生就能做。

```
浏览器 React 页面 ──► WebHID(系统 HID 栈) ──► 读卡器（VID 0483 / PID 5790）
        │
        └─ protocol.ts 负责组帧/拆帧，等价 uPublic.fnGetCheckCode + fnCheckBuf
```

---

## 2. 通讯协议（与 CS 逐字节一致）

### 2.1 帧结构（以真实设备抓帧为准）

> 2026-12-01 用 pywinusb 直接从 `SUITYOU Electronics / IC READER 2233S`（VID 0483 / PID 5790，
> Usage Page 0x8C，Windows 输入/输出报表 65 字节 = Report ID 1 字节 + 数据 64 字节）抓帧，
> 发现**接口文档对上送帧的描述不准确**，以下按实测结果实现，并与 Delphi `Src/uPublic.pas::fnCheckBuf` 相互印证。

```
下发：SOH(0x01) + LEN + (255-LEN) + COMMAND + D0..DN + CHECKSUM
      LEN 含 COMMAND，整帧 = LEN + 4
      例：读序列号          01 01 FE 02 02
      例：设置读位置(12/0)  01 05 FA 01 0C 00 00 10 <CHK>

上送：SOH(0x01) + LEN + (255-LEN) + COMMAND 回显 + D0..DN + CHECKSUM
      LEN **不含 COMMAND**（只数数据字节），整帧 = LEN + 5，数据段共 LEN+1 字节
      例：读序列号应答      01 04 FB 80 7C F3 34 54 77   （LEN=4）
      例：读 16 字节块应答  01 10 EF 81 <16 字节数据> <CHK>（LEN=16）

确认：真实固件 ACK = 01 00 FF 06 06 / NAK = 01 00 FF 15 15（LEN=0）
      文档/COM 写法 ACK = 01 01 FE 06 06（LEN=1，含 COMMAND），解析器两种都兼容
```

- `CHECKSUM` 为 COMMAND 回显 + D0..DN 逐字节累加取低 8 位（等价 `uPublic.fnGetCheckCode`）；
- Delphi 佐证：`fnCheckBuf()` 中 HID 型 `k := WRArray[1] + 5`，COM 型仅 ACK/NAK 用 `+4`、其余也是 `+5`；
- 读卡器上送可能被拆包/粘包，`FrameParser` 按 SOH + LEN 循环切帧并校验，校验失败只丢 1 字节重同步；
- `parseFrame` 先按 `LEN+5`（实测固件）验，失败再按 `LEN+4`（文档写法）验；`LEN=0` 的 ACK/NAK 是合法帧，不能丢弃；
- **`LEN=1` 的文档式 ACK 只有 `LEN+4` 字节**：流式解析在恰好收满 `LEN+4` 且第 3 字节是 ACK/NAK 时立即成帧，
  否则继续等第 `LEN+5` 个字节，避免把分包的真实长帧误切短。

> ⚠️ 这是本轮"BS 报读卡器无响应、但 RWCardDemo 正常"的**真实根因**：
> 旧版 `parseFrame` 一律按 `LEN+4` 拆帧，把上送帧最后一个数据字节当成校验位，
> 导致所有回帧校验失败被静默丢弃，页面只能报"无应答"。详见 §16。

### 2.2 命令表

| 命令 | 名称 | 下发数据 | 上送 |
| --- | --- | --- | --- |
| `0x00` | 设置密钥 | KEYMODE + K0..K5 | ACK / NAK |
| `0x01` | 设置读写位置 | SECTOR + BLOCK + ADDR + LEN | ACK / NAK |
| `0x02` | 读序列号 | 无 | `SOH+04+FB+80+SN0..SN3+CHK`（实测 LEN=4 不含 COMMAND） |
| `0x03` | 读卡 | 无 | `SOH+LEN+..+81+D0..DN+CHK`（实测 LEN=数据字节数，整帧 LEN+5） |
| `0x04` | 写卡 | 16 字节数据 | ACK / NAK |
| `0x05` | 写金额 | 4 字节金额（高位在前） | ACK / NAK |
| `0x06` | 修改扇区密钥 | NEWKA0..5 + K0..K3 + NEWKB0..5 | ACK / NAK（**HID v3 中此命令不是订餐**） |
| `0x07` | 蜂鸣器 | 响几声 + LED(0/1) | ACK / NAK |

> **订餐注意**：旧版 COM 口用命令 `6` 写订餐；HID v3 里命令 `6` 是改密钥，订餐数据改由
> **命令 4 直接写 12 扇区 1 块**（含第 15 字节校验反）实现，本方案即按此处理，见 `layout.applyDcOrder`。

### 2.3 与 Delphi 源文件的对应

| CS（Delphi） | BS（TypeScript） | 文件 |
| --- | --- | --- |
| `_SETKEY` | `Mfrc500Transport.setKey` | `mfrc500.ts` |
| `_SETREAD` | `Mfrc500Transport.setRead` | 同上 |
| `_READSN` / `fnReadSN` | `readSerial` | 同上 |
| `_READCARD` / `fnReadIC` | `readBlock` / `readAt` | 同上 |
| `_WRCARD` / `fnWriteIC` | `writeBlock` | 同上 |
| `_WRVALUE` / `fnReadFund` | `writeValue` / `decodeAmountBlock` | `mfrc500.ts`、`layout.ts` |
| `_SETSUCCESSBEEP` | `beep` | `mfrc500.ts` |
| `fnGetCheckCode` / `fnCheckBuf` | `checksum` / `FrameParser` | `protocol.ts` |
| `fnRCard` / `fnWCard` | `readIcCard` / `writeCard` | `cardService.ts` |
| `fnRWCard_DC` | `writeDcOrder` | `cardService.ts` |
| `fnGetHID`（VID/PID 拆合） | 直接由 WebHID 过滤器指定 VID/PID | `drivers.ts` |
| `gIsWritePersonName` / `gIsNoUseSmall` | `Card.Reader.WritePersonName` / `UseSmallAccount` | 服务端参数 |

---

## 3. 卡内结构（兼容性核心）

| 位置 | 内容 |
| --- | --- |
| 12 扇区 0 块 | `[0]` 卡类编号（0~255）<br>`[1..2]` 卡密码（大端，0~65535，读出补足 4 位）<br>`[3..4]` 校验反 = `65535 - sum([0][1][2][5..15])`（大端）<br>`[5..8]` 卡号（大端 4 字节，≤ 4294967295）<br>`[9..12]` 公司代码（大端 4 字节）<br>`[13..15]` 保留 |
| 12 扇区 1 块 | `[12]`、`[13]` 两个订餐标记（5bit 日期 + 3bit 餐次）；`[15]` 校验反 = `256 - sum([0..14])` |
| 12 扇区 2 块 | 主账户金额（金额块） |
| 13 扇区 0 块 | 12/0 的备份；`[0..7]` 为人员姓名（GBK，不足 0xFF 填充，最多 4 个汉字） |
| 13 扇区 1 块 | 12/1 的备份 |
| 13 扇区 2 块 | 12/2 金额备份 |
| 11 扇区 0 块 | 小账户金额（金额块） |
| 14 扇区 0 块 | 11/0 金额备份 |

**金额块的两种写法**：读头按 MIFARE 值块格式写整块（值 4 字节小端 + 取反 + 重复 + 地址），
现场也有「4 字节高位在前 + 取反」的固件。`decodeAmountBlock` 会按
「MIFARE 值块 → 高位在前+取反 → 高位在前」的顺序识别，并回报命中的格式，写卡后立即回读校验，
校验不一致直接报错并给出原始 16 进制，不会出现"写进去但金额不对"却无人发现的情况。

**发卡写入顺序**（与 CS `fnWCard` 一致）：

```
12/0(卡信息) → 13/0(备份，未启用写姓名时) → 12/1、13/1(清空，仅在写卡号时)
→ 12/2(主金额) → 13/2 → 11/0(小账户) → 14/0 → 13/0(姓名) → 全量回读校验
```

---

## 4. 代码结构与集成点

### 4.1 新增文件（主端与 DS 端完全一致）

```
src/services/cardReader/
  types.ts        类型、参数默认值、CardReaderError（错误码）
  idCard.ts       ID 卡号换算（等价 CS fnTranCardID）+ 卡类型判定
  protocol.ts     SOH/LEN/CHK、组帧拆帧、命令常量、帧描述
  drivers.ts      驱动接口 + WebHidDriver（真实设备）+ MockDriver（演示内存卡）
  mfrc500.ts      命令封装：setKey/setRead/readSerial/readBlock/writeBlock/writeValue/beep/waitCard
  layout.ts       一卡通卡结构编解码：卡信息块/金额块/姓名/订餐/校验反
  gbk.ts          GBK 编码（用 TextDecoder 反查全表，首次使用构建）
  cardService.ts  单例业务服务：readIcCard / writeCard / writeBalance / writeDcOrder / 连接管理
  index.ts        对外导出
  webhid.d.ts     WebHID 类型声明（TS lib.dom 尚未内置）

src/services/cardReaderApi.ts        后端交互：取参数、写卡前校验、写卡审计（含启动引导）
src/hooks/useCardReader.ts           订阅设备与参数状态（useSyncExternalStore）
src/components/CardReader/
  ReadCardButton.tsx                 读卡按钮（首次弹授权、失败给排查引导）
  WriteCardButton.tsx                写卡按钮（写后回填「已写卡」并上报审计）
  CardReaderDiagnostics.tsx          诊断面板（设备信息、原始帧日志、命令自测）
  index.ts
scripts/card-reader-selftest.ts      无硬件自测脚本（协议 + 真实帧回放 + ID 卡换算 + 业务链路，56 项断言）
```

### 4.2 已接入的业务位置

**读卡按钮统一走 `ReadCardButton` 的 `mode='auto'`**：由后端下发的 `isIcCard` 决定读 IC 卡（读 12/0 卡号 + 余额）
还是只读 ID 卡序列号（再按 `idCardLen` 换算成卡号）。因此同一个按钮在 IC 卡环境与 ID 卡环境下行为自动切换，页面无需判断。

**两种视觉形态（`variant`）**，按所在位置选用：

| 形态 | 用法 | 适用位置 | 原因 |
| --- | --- | --- | --- |
| `variant="button"`（默认） | `<Input addonAfter={<ReadCardButton />}>` | 开户/换卡的「卡号」字段（`Form.Item` 整行宽） | 宽度充足，且「读卡 / 读序列号」的文案本身有提示价值 |
| `variant="icon"` | `<Input suffix={<ReadCardButton variant="icon" />}>` | 所有工具栏/筛选框（固定 140~240px） | `addonAfter` 自带 11px×2 内边距 + 1px 左边框，把输入区的可用文字宽度**压掉约 60px**，placeholder 被截断；`suffix` 只占 24px 的图标位 |

> 这个细节不是洁癖：人员档案页 `width: 220` 时，`addonAfter` 方案下输入区仅剩 115px，
> 而「搜索编号 / 姓名 / 卡号」需要 136px，实际显示成「搜索编号 / 姓▌」——操作员看不到「卡号」两个字，
> 也就不知道这里能刷卡。改 `suffix` 后可用宽度回升到 156px，提示完整显示。
> 剩下的长文案（如「搜索编号 / 姓名 / 卡号 / 证件号」）同时压成「编号/姓名/卡号/证件号」，并用 `title` 保留完整说明。

资金类页面（充值/取款/转账）：

| 页面 | 读卡 | 写卡 |
| --- | --- | --- |
| 充值存款 `RechargePage` | 侧栏「读卡器读卡」自动带出卡号并载入账户 | 「写入卡内余额」写 12/2+13/2（含转小账户时写 11/0+14/0），成功后自动勾选「已写入卡内」 |
| 用户取款 `WithdrawPage` | 同上 | 「写入卡内余额」写取款后的余额 |
| 小金额转账 `TransferPage` | 同上 | 「写入卡内余额」主账户减、小账户加 |

卡务页面（写卡仅在 IC 卡时出现）：

| 页面 | 读卡 | 写卡 |
| --- | --- | --- |
| 开户销户 `AccountOpenPage` | 卡号框「读卡」/「读序列号」（按卡类型切文案），回填卡号；IC 卡同时回填卡序列号 | **先写卡、写成功才落库**：点确认后写 12/0、12/2、13/0 并回读校验，通过后才调开户接口（**ID 卡与虚拟账户不写卡**） |
| 换卡补卡 `CardChangePage` | 新卡号框同上 | **先写新卡、写成功才落库**：写新卡号/卡类/结转余额/小账户清零并回读校验，通过后才提交换卡（**ID 卡不写卡**） |
| 挂失解挂 `CardLossPage` | 工具条「读卡定位」，按卡号过滤列表 | — |
| 支付订单 `PayOrderPage` | 卡号筛选框内置「读卡」/「读序列号」 | — |
| 补贴发放 `SubsidyPage` | 人员远程搜索框旁「读卡」，按卡号定位人员 | — |
| 补贴/现金授权 `CashierAuthPage` | 卡号筛选框内置「读卡」 | — |

管理页面（按卡号查询处均补读卡按钮，共 19 个接入点）：

| 页面 | 说明 |
| --- | --- |
| 人员管理 `PersonPage` | 卡号筛选框内置读卡 |
| 个人账户 `PersonalAccountPage` | 卡号筛选框内置读卡 |
| 人脸下发 `FacePage` | 卡号筛选框内置读卡 |
| 冻结解冻 `FreezePage` | 卡号筛选框内置读卡 |
| 身份证导入 `IdCardImportPage` | 卡号比对框内置读卡 |
| 卡导入导出 `ImportPage` | 导出条件「卡号关键字」内置读卡 |
| 系统-黑名单 `system/BlacklistPage` | 列表筛选「卡号」+ 登记表单「卡号」两处 |
| 系统-现金授权 `system/CashierAuthPage` | 卡号筛选框内置读卡 |
| 人员侧栏 `fundShared.tsx` | `FundPersonAside` 的 `onScanCard`，充值/取款/转账共用 |
| 任意页面 | 读卡按钮旁的齿轮 → 读卡器诊断 |

> 例外：`RechargePage` / `TransferPage` / `WithdrawPage` 的「卡号末四位」是**防错二次确认**输入框（校验操作员手里的卡与业务卡一致），
> 刻意不提供读卡按钮，否则等于取消这道校验。

资金类页面（充值/取款/转账）写卡前都会带上 `expectCardNo`：**卡内卡号与业务卡号不一致时直接拒绝写卡**，
避免"拿了别人的卡把钱写进去"这类事故。

---

## 5. 后端与数据库

### 5.1 接口（NetCore 与 Net 两套同路径、同结构）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/card/reader/options` | 下发读卡器参数（登录即可）：HID VID/PID、超时、公司代码、是否写姓名、是否用小账户、是否要求校验反，以及 **`cardType` / `isIcCard` / `idCardLen`** |
| POST | `/api/card/reader/verify` | 写卡前校验卡号：是否在册、卡状态、是否 IC 卡、库内余额 |
| POST | `/api/card/reader/audit` | 写卡审计（成功/失败都记） |
| GET | `/api/card/reader/audits` | 写卡审计查询（按卡号 + 分页） |

`cardType` / `isIcCard` / `idCardLen` 三个字段是本轮为「IC 卡与 ID 卡分流」新增的，取值口径与 CS 完全一致：

- `cardType` 取 `ST_CardInfo.Card_Type`（单记录表，字面量 `IC卡` / `ID卡`）；
- `isIcCard` 由 `CardBiz.IsIcCardType(cardType)` 判定（含 `IC` 子串、忽略大小写），是前端唯一的读卡口径开关；
- `idCardLen` 取系统参数 `IDCardLen`（默认 10，可选 6 / 8 / 10），决定 ID 卡序列号换算成卡号的公式。

⚠️ 注意区分三层「卡类型」，三者不能混用：

| 概念 | 来源 | 用途 |
| --- | --- | --- |
| `ST_CardInfo.Card_Type` | 全局单记录，`IC卡` / `ID卡` | **决定读卡方式与是否写卡**（本方案用的就是它） |
| `ST_CardType.Type_No` | 卡类表，形如 `01`、`02` | 业务分类（学生卡/员工卡…），与读写卡方式无关 |
| 卡内卡类字节 | 写卡时由 `toCardTypeNo()` 转 0~255 | 写进 12/0 块，供 CS 终端识别卡类 |

新增文件：`Services/CardReaderSupport.cs`、`Controllers/Card/CardReaderController.cs`（NetCore）/
`Controllers/Card/BsCardReaderController.cs`（Net，已加入 csproj 的 `<Compile>` 列表）。

### 5.2 数据库（只增不删）

`App_Data/update.sql` 追加第 17 节，两个后端各一份，幂等可重复执行：

- 新表 `BS_CardReaderOp`：场景、卡号、人员、卡序列号、成功标记、步骤 JSON、写后卡内快照、操作员、IP、时间；两个索引；
- `BS_SysConfig` 新增参数：`Card.Reader.Enabled / VendorId / ProductId / CompCode / WritePersonName / UseSmallAccount / AckTimeoutMs / CardTimeoutMs`；
- `ST_Dictionary` 登记新表（存在才写）。

未改动任何 CS 既有表、视图、存储过程。

---

## 6. 部署与使用条件（务必落实）

1. **HTTPS 或 localhost**：WebHID 属于强安全上下文特性。当前 `.env.production` 指向 `http://localhost:5187/api`，
   本机访问没问题；若部署到局域网 IP（如 `http://192.168.0.10`），读卡会直接不可用 —— 需要给站点配 HTTPS（推荐）
   或让操作员用本机 `localhost` 打开。
2. **浏览器**：Chrome / Edge 88+。Firefox、Safari 不支持 WebHID，需走"本地代理"兜底方案（见 §8）。
3. **首次授权**：点击读卡按钮 → 浏览器弹设备选择框 → 选择 `HID 读卡器 0483:5790` → 允许。
   授权按「浏览器 + 站点」记住，之后进入页面会静默重连。
4. **设备独占**：同一台读卡器同一时间只能被一个程序打开。若 CS 客户端、厂商测试工具正占用，浏览器会报"打开失败/被占用"，
   关掉即可。诊断面板会显示打开失败的原始原因。
5. **读卡器接在操作员电脑上**，不是服务器；BS 服务端不接触硬件。

---

## 7. 现场排障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 点读卡没反应/提示浏览器不支持 | Firefox/Safari 或 Chrome < 88 | 换 Chrome/Edge；或用本地代理方案 |
| 提示"不是安全上下文" | 站点是 http 且非 localhost | 配 HTTPS |
| 弹窗里找不到设备 | 读卡器没插好 / 非 0483:5790 / 被过滤 | 看设备管理器；必要时把 `Card.Reader.VendorId/ProductId` 改成实际值 |
| 提示"设备被占用" | CS 客户端或厂商工具占用 | 关闭占用程序后重新点读卡 |
| 一直提示"请放卡" | 卡片未放好 / 非 13.56M 卡 / 天线距离 | 换卡试；ID 卡需用支持 125k 的读头 |
| 读到了序列号但读不到卡号 | 空白卡（未发卡） | 正常：用开户发卡流程写入 |
| 写金额报"校验失败" | 该卡金额块格式与预期不同 | 诊断面板看原始 16 进制；`decodeAmountBlock` 已兼容三种格式，若仍失败把原始值反馈研发 |
| 卡内姓名为空 | `Card.Reader.WritePersonName=0` 或姓名超过 4 个汉字 | 打开参数；姓名只支持 8 字节 GBK |
| ID 卡点读卡后一直"请放卡" | 系统配置成 ID 卡、但读卡器是 13.56M 读头（或反过来） | 账户信息设置里的卡类型必须与实际介质一致；ID 卡需 125k 读头 |
| ID 卡读出的卡号与 CS 不一致 | `IDCardLen` 与 CS 端设置不同（6 / 8 / 10），换算公式不同 | 两端 `IDCardLen` 必须一致；诊断面板可看到原始序列号，按 §17.3 手算核对 |
| IC 卡环境提示"账户信息登记的卡类型不是 IC 卡" | 系统配置成了 ID 卡，却在开户时填了卡序列号 | 改账户信息设置的卡类型，或清空卡序列号（ID 卡 `Card_SN` 本就应留空） |

诊断面板（读卡按钮右侧齿轮）能看到**每一条下发/上送帧的十六进制**，是现场定位最快的手段。

---

## 8. 边界与后续可选项

- **COM 口读卡**：按需求不实现。若现场有 COM 口读头，需要本地代理转发串口，浏览器无法直接打开串口设备。
- **CPU 卡**：按需求不实现（CS 里这部分依赖厂商 CPU 卡库）。
- **订餐命令差异**：见 §2.2，已按 HID v3 用命令 4 写块实现；若现场固件是旧版 HID，需要改回命令 6，改动点集中在 `layout.applyDcOrder` + `mfrc500.ts`。
- **Firefox/Safari 兜底**：可加一个 20 行的本地 WebSocket 代理（用 `MFRC500.dll` 或直接 WinUSB），
  协议层完全复用本方案的 `protocol.ts`，前端只需把 `WebHidDriver` 换成 `WsDriver`，业务代码零改动。
- **免授权弹窗**：浏览器策略要求首次必须点击授权，无法绕过。若要求"零交互"，只能走本地代理方案。

---

## 9. 验收清单（建议按此逐条过）

1. 未连接时点「读卡」→ 弹设备选择框 → 选择设备后读到卡号与余额；
2. 刷新页面后再点「读卡」→ 不再弹框，直接读到（授权已记住）；
3. 空白卡开户 → 弹窗「写入卡片」→ 诊断面板中 12/0、12/2、13/0 有值且校验自洽；
4. 把这张卡拿到 CS 终端刷 → 卡号、余额、姓名显示与 BS 一致（**兼容性关键验收**）；
5. CS 发一张卡 → BS 读卡 → 卡号、余额、姓名一致；
6. 充值 100 → 点「写入卡内余额」→ 卡内余额=库内余额 → 提交记账；
7. 换卡：新卡读到空白卡号 → 完成换卡 → 写新卡 → 卡内余额与库内一致；
8. 拿 A 的卡办 B 的业务 → 提示"卡片不符"，不允许写入；
9. 换卡/发卡中途把卡拿开 → 明确报错且不留下半写状态（步骤明细会指出失败在一步）；
10. 断开读卡器再操作 → 提示重新连接，页面不崩。

---

## 10. 改动清单（按文件）

两个前端工程（`PsnMgr` 主端、`PsnMgr(DS)` DS 端）的 `src/services/cardReader/`、`src/components/CardReader/`、
`src/services/cardReaderApi.ts`、`src/hooks/useCardReader.ts`、`scripts/card-reader-selftest.ts` 逐字节一致；
页面文件内容一致，仅 DS 端差异文件（如 `system/BlacklistPage.tsx` 用 `DepartmentTreePanel`）按语义打补丁。
若另有 `PsnMgrDemo` 演示副本，用主端这两个目录与文件整份覆盖即可（演示模式靠 `VITE_DEMO_MODE=true` 切内存卡）。

**新增**

```
src/services/cardReader/{types,idCard,protocol,drivers,mfrc500,layout,gbk,cardService,index}.ts
src/services/cardReader/webhid.d.ts
src/services/cardReaderApi.ts
src/hooks/useCardReader.ts
src/components/CardReader/{ReadCardButton,WriteCardButton,CardReaderDiagnostics,index}.tsx
scripts/card-reader-selftest.ts
```

**修改**

| 文件 | 改动 |
| --- | --- |
| `src/services/cardReader/types.ts` | 新增 `cardType / isIcCard / idCardLen` 三个配置字段与默认值 |
| `src/services/cardReader/idCard.ts` | **新增**：ID 卡序列号→卡号换算（CS `fnTranCardID`）、卡类型判定 |
| `src/components/CardReader/ReadCardButton.tsx` | 新增 `mode='auto'`（默认）与统一回调 `onCardNoRead`，按 `isIcCard` 自动切换「读 IC 卡 / 只读序列号」 |
| `src/services/cardReaderApi.ts` | `options` 响应新增三字段并写入读卡器配置 |
| `src/pages/card/fundShared.tsx` | `FundPersonAside` 增加 `onScanCard`，侧栏增加「读卡器读卡」按钮；卡号搜索框内置读卡 |
| `src/pages/card/RechargePage.tsx` | 读卡载入账户；新增「写入卡内余额」 |
| `src/pages/card/TransferPage.tsx` | 读卡载入；写卡（主账户减、小账户加） |
| `src/pages/card/WithdrawPage.tsx` | 读卡载入；写卡（取款后余额）；新增 IC 卡判定 |
| `src/pages/card/AccountOpenPage.tsx` | 卡号框按钮按卡类型切文案、走 `onCardNoRead` 回填；IC 卡回填 `Card_SN`、开户后发卡写卡；列表筛选补读卡 |
| `src/pages/card/CardChangePage.tsx` | 新卡号框同上；换卡成功后写新卡；两处卡号筛选补读卡 |
| `src/pages/card/CardLossPage.tsx` | 工具条「读卡定位」 |
| `src/pages/card/PayOrderPage.tsx` | 卡号筛选内置「读卡」（两处） |
| `src/pages/card/PersonPage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/card/PersonalAccountPage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/card/FacePage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/card/FreezePage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/card/IdCardImportPage.tsx` | 卡号比对框内置读卡 |
| `src/pages/card/ImportPage.tsx` | 导出条件「卡号关键字」内置读卡 |
| `src/pages/card/SubsidyPage.tsx` | 两处人员远程搜索框旁「读卡」，按卡号反查人员 |
| `src/pages/card/CashierAuthPage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/system/CashierAuthPage.tsx` | 卡号筛选框内置读卡 |
| `src/pages/system/BlacklistPage.tsx` | 列表筛选 + 登记表单两处补读卡 |
| `src/vite-env.d.ts` | 补 `VITE_DEMO_MODE` 声明 |
| `src/demo/adapter.ts`（仅演示副本） | 补 `/card/reader/*` 演示路由 |

两个后端：

**新增**：`Services/CardReaderSupport.cs`、`Controllers/Card/CardReaderController.cs`（NetCore）/
`Controllers/Card/BsCardReaderController.cs`（Net，已加入 csproj）；`App_Data/update.sql` 第 17 节。

**未改动**：所有 CS 既有表结构与业务接口（`Card/` 下其余控制器、`ST_*` 表）均保持原样，符合"只增不删"。

---

## 11. 与现有业务流程的衔接注意

1. **写卡在前、记账在后**：这是全系统的统一口径，资金页面、开户、换卡/补卡都遵循。
   - **开户**：点「确认开户」→ 先在弹窗里确认写入内容 → **写卡并回读校验** → 写卡成功才调 `/card/accounts/open` 落库。
     这样不会出现「库里有账户、卡里是空白卡」的半开状态（这种状态后续每次刷卡都对不上，只能人工补卡）。
     ID 卡与不填卡号的虚拟账户没有可写扇区，直接落库。
   - **换卡/补卡**：点「确认换卡」→ 确认写入内容 → **写新卡并回读校验** → 写卡成功才调 `/card/cards/{id}/change` 落库。
     顺序不能反：换卡一旦落库，旧卡立即进黑名单、新卡号立即绑定，此时若写新卡失败，客户手上两张卡都不能用
     （旧卡已废、新卡空白），业务直接中断。先写卡则最坏情况只是「没换成」，旧卡照常可用。
     ID 卡直接落库。
   - **资金页面**（充值/取款/转账）：「先写卡，勾选已写入卡内，再提交记账」。
     若写卡成功但提交记账失败（网络/权限/余额校验），卡内余额会暂时高于库内，
     处理方式与 CS 相同：重新读卡核对，按差额补记账或重新写卡，不要直接再次充值。
2. **写卡前置预检**：为了避免「卡写好了、账户存不进去」，写卡前会先挡掉后端必然拒绝的情况 ——
   - 开户：卡号已被占用/已禁用/已作为出纳卡、黑名单卡未勾选确认、小账户金额超过 `ST_CardInfo.SmallAccount_Max`（或参数未设置）；
   - 换卡：新卡号已被占用/已禁用/黑名单（`/card/cards/new-card-check`，已排除旧卡号自身）。

   这些失败**不会写卡**，卡片保持原样，操作员改完表单重来即可。

   > ⚠️ 小账户上限这条预检有个必须注意的前提：**`smallAccountMax` 必须真的从 `/card/accounts/open-options` 传下来**。
   > SQL 里 `SELECT ci.SmallAccount_Max AS smallAccountMax` 只是取了别名，如果后端的 `CardTypeRow` 模型类里
   > 没有声明这个属性，Dapper 会把它丢掉，接口返回的 `items[]` 里就没有这个字段，前端读到 `undefined`。
   > 所以：① 两版后端 `CardTypeRow` 都已显式声明 `foregift / charge / smallAccountMax`；
   > ② 前端做了兜底 —— 值为 `undefined / null` 时**跳过该预检**，交给后端在保存时判断，
   > 避免「前端拿不到参数」被误判成「系统没配上限」而挡掉本来能办的业务；只有值明确为 `0` 时才拦。
3. **写卡成功但落库失败的中间态**：会明确弹窗告知并给恢复路径。
   - 开户：弹「卡片已写入，但账户未保存」，说明「重新点开户即可，卡号保持不变、不需要换卡」。
   - 换卡：弹「新卡已写入，但换卡未保存」，说明「**旧卡照常可用、新卡暂时刷不出账户**（库里还绑着旧卡号），
     先不要把新卡发给持卡人，排除原因后重新提交即可」。
   - 两种都成立的前提是**重复写同一张卡是幂等的**（12/0、12/2、13/0 全量覆盖 + 写后回读校验），重试不会写坏卡。
4. **换卡的密码校验无法前移**：后端在保存时校验「原卡密码 / 授权码」，且校验失败会累加失败次数、可能锁卡，
   前端不能为了预检而调用一次。因此写卡确认框里会对「原卡密码与授权码都没填」给出橙色提示
   （原卡没设密码时该项校验会直接放行，所以只提示、不阻断）。
5. **卡号唯一性由后端把关**：写卡只校验「卡内卡号 == 业务卡号」（卡内卡号为空时跳过，所以空白新卡不会被误拒），
   卡号是否被他人占用仍由开户/换卡接口判断。
6. **卡类编号范围**：写卡只接受 0~255 的卡类编号（CS 卡内 1 字节）。卡类编号若为字母或超过 255，写卡时自动跳过卡类字段，不影响其他字段写入。
7. **姓名**：最多 4 个汉字（8 字节 GBK），超长自动不写姓名并在弹窗中说明，不阻断发卡。
8. **卡密码**：只有 1~5 位纯数字（≤65535）才会写入卡内，与 CS 卡内 2 字节密码一致；BS 账户密码仍走原有 DES 加密存库，两者互不影响。
9. **换卡结转口径**：写新卡时主账户用换卡上下文的 `balance` 结转、**小账户写 0**（与后端落库的「IC 卡换卡清零小账户」一致），
   避免卡内小账户余额与库内对不上。

---

## 12. 现场实测读数的判定方法（重要）

现场报告的一组读数：IC 卡序列号 `1412756348`、卡号 `3090007716`、卡内余额 `9996.00`。
把它们换算回卡内字节如下：

| 读数 | 十进制 | 十六进制 | 卡内位置与字节 |
| --- | --- | --- | --- |
| IC 卡序列号 | 1412756348 | `0x5434F37C` | 读序列号命令返回的 4 字节，小端解释为 `7C F3 34 54` |
| 卡号 | 3090007716 | `0xB82DC6A4` | 12 扇区 0 块第 5~8 字节，大端为 `B8 2D C6 A4` |
| 卡内余额 | 9996.00 元 | 999600 分 = `0x000F40B0` | 12 扇区 2 块，MIFARE 值块前 4 字节为 `B0 40 0F 00` |

**这三个数在舒特一卡通结构里都成立**，也就是说读卡链路是通的、解析没有错位。
唯一能判定"读数是否可信"的客观依据是 **12 扇区 0 块第 3~4 字节的校验反**：

```
校验反 = 65535 − (第 0、1、2、5、6、7、8、9、10、11、12、13、14、15 字节之和)
```

- **校验自洽（自洽 = 读数可信）**：卡号 `3090007716` 与余额 `9996.00` 就是卡内真实值。
  此时若与库内/CS 显示不一致，属于 **卡内与库内不同步**（业务问题，需按差额处理），不是读卡程序错。
- **校验不自洽**：卡不是本系统格式，或读卡器固件的读写位置定义不同，卡号与金额都不可信。

判定入口：任意读卡按钮右侧齿轮 →「读整卡」→ 看 `12/0 校验反` 一栏，并对照下方的
「主金额块三种解释」与 CS 终端显示值。需要研发介入时，把面板里 5 个块的十六进制发过来即可精确定位。

---

## 13. 本轮修正记录（对应现场反馈）

| # | 问题 | 修正 |
| --- | --- | --- |
| 1 | HID 报表长度可能算错：一个设备有多个输出报表时，旧逻辑按「报表 ID 为 0」挑，可能选中 8 字节小报表；且对非 0 报表 ID 多减了 1 字节 | 改为取**最长**输出报表；不再减 1（WebHID 的 items 不含 Report ID）；发送时按「主报表 → 其它候选 → 64 字节标准长度」**自适应重试**，成功即记住 |
| 2 | 校验反不自洽的卡，旧逻辑仍然把卡号当真实卡号去查账户 | 读卡新增校验闸门：不自洽直接抛 `CHECKSUM_ERROR` 并回传 12/0 原始 16 字节；可用参数 `Card.Reader.RequireChecksum=0` 临时关闭（诊断面板始终忽略校验，便于排查） |
| 3 | 金额块无法确认格式时，旧逻辑按「高位在前」硬解，会解出 9996.00 这类看似合理的假金额 | 只采信有取反佐证的格式；三种解释都超上限时按 0 处理并保留原始值；诊断面板同时列出三种解释供比对 |
| 4 | 读卡后不与库内对账，卡内与库内不一致时不提示 | 读卡成功后调 `/card/reader/verify`：卡号未登记、或卡内余额≠库内余额（>0.01）立即告警 |
| 5 | 蜂鸣等待 1500ms，读卡后可能白等 1.5 秒 | 蜂鸣超时降到 600ms，且失败静默 |
| 6 | 写卡密码未校验范围，非数字会被写成 0 | 密码必须 1~5 位数字且 ≤65535，否则拒绝写入 |
| 7 | 诊断信息不足，现场无法自证 | 面板新增：序列号字节与反序、卡号十六进制、12/0 校验结论、金额块三种解释对比、报表长度自适应记录 |
| 8 | **上送帧 LEN 定义理解错，导致所有回帧被丢弃、页面报「无应答」** | 真实抓帧确认上送 LEN 不含 COMMAND、整帧 `LEN+5`；`parseFrame` / `FrameParser` 改为 `LEN+5` 优先并兼容 `LEN+4` 与 `LEN=0` 的 ACK；`MockDriver` 改用 `buildResponseFrame`。详见 §16 |
| 9 | **写金额不生效，回读仍是旧值**（现场：应为 1982.00、读回 9996.00，原始字节与写卡前完全一致） | 写金额（0x05）前的位置长度误设成 `4`（照抄了读金额的参数），固件按 4 字节处理、**命令照样回 ACK 但数据不落盘**。改为整块 `BLOCK_SIZE`(16)；并加写块兜底路径。详见 §18 |

配套：`Card.Reader.RequireChecksum`（默认 1）已加入 `App_Data/update.sql` 第 17 节与两套后端 `/options` 返回值。

---

## 14. "读卡器无应答"的排查顺序（CS 能读写、浏览器不能时）

现象：设备管理正常、RWCardDemo 能读写，但 BS 点读卡报「读卡器无响应，请确认卡片已放置或重新插拔读卡器」。

> **本轮结论（2026-12-01）**：现场这一例的真实根因不是设备占用，而是**上送帧 LEN 定义理解错**
> （旧版按 `LEN+4` 拆帧，回帧全部校验失败被丢弃），已修复并用真实抓帧回放验证，见 §16。
> 下表保留作为「修好协议之后仍然无应答」时的排查清单。

| 顺序 | 原因 | 判断方法 | 处理 |
| --- | --- | --- | --- |
| 1 | **读卡器正被别的程序占用**（CS 客户端、RWCardDemo、厂商工具、串口调试助手） | 关闭这些程序后立刻恢复 | HID 的输入报表是**队列式**的：谁先打开谁读走。CS 的读取线程会把应答读掉，浏览器永远收不到。**同一支读卡器同一时间只能有一个程序在用** |
| 2 | **上送帧解析长度不对**（历史问题，已修复） | 诊断面板能看到 `RX ... 输入报表 65 字节`，但日志里没有解析出的帧 | 确认 `protocol.ts` 是 `LEN+5` 优先、`LEN+4` 兼容的版本；用 `scripts/card-reader-selftest.ts` 跑真实帧回放 |
| 3 | 卡片未放稳 / 距离过远 / 卡类型不符 | 读序列号也失败、其它卡试也失败 | 贴卡重试；ID 卡需要支持 125k 的读头 |
| 4 | 站点不是 HTTPS/localhost | 诊断面板顶部红色提示 | 配 HTTPS |
| 5 | 浏览器把设备当"受保护接口"拒绝 | 打开时即报错（不是无应答） | 换用厂商无键盘功能的读卡器，或走本地代理 |

**一键自证**：诊断面板 →「原始帧测试」→ 发送 `02`（读序列号）。

- 收到类似 `01 04 FB 80 xx xx xx xx <CHK>` → 通路完全正常，问题在业务参数（卡号/校验），不是通讯；
  （若收到 `01 05 FA 80 ...`，是文档式 LEN 写法的固件，解析器同样兼容）
- 一直无应答 → 就是上表 1 或 2，先关掉占用程序，再点「重新探测报表」。

## 15. 本轮修正（对应"CS 能读写、BS 无应答"）

| # | 改动 | 说明 |
| --- | --- | --- |
| 1 | 报表长度改为**按应答探测** | 旧逻辑"只要 `sendReport` 不报错就用这个长度"，但固件对长度不对的报文往往不报错、直接丢弃 → 一次失败就再也不会重试。现在未锁定策略时会把候选长度依次发送，**谁先回帧就锁定谁**（最多 4 种，每种等 400ms） |
| 2 | 探测前静默 50ms 并清缓冲 | 避免把上一条命令的迟到应答应到新策略上 |
| 3 | 超时错误带完整证据 | 错误详情包含「已尝试的报表长度 + 最近 6 条收发 + HID 描述符」，截图即可定位 |
| 4 | 新增「原始帧测试」 | 诊断面板可直接发任意十六进制并显示应答，用于判定"通路通不通" |
| 5 | 新增「重新探测报表」 | 换读卡器/固件后无需重启浏览器 |
| 6 | 超时提示改为可操作指引 | 明确指出"可能被 CS/RWCardDemo 占用"，并给出一键打开诊断 |
| 7 | 轮询对超时也继续 | 原来只有 NAK/无卡才继续轮询，超时直接失败；现在超时会继续轮询到总超时，放卡慢也能读到 |
| 8 | 无应答时不再一律报"没放卡" | 保留真实原因（无卡 / 无应答 / 应答异常） |

> 兼容性提醒：`Card.Reader.AckTimeoutMs`（默认 1500ms）会影响探测等待；若现场读卡器响应很慢，可调到 2500ms。

---

## 16. 真实设备抓帧与「无应答」根因（2026-12-01 实测）

### 16.1 设备与报文

用 `pywinusb` 枚举到 `SUITYOU Electronics / IC READER 2233S`，VID `0483`、PID `5790`，
Usage Page `0x8C`；Windows `Caps.InputReportByteLength` / `OutputReportByteLength` 均为 **65 字节**
（1 字节 Report ID + 64 字节数据）。

| 方向 | 原始字节 | 说明 |
| --- | --- | --- |
| TX 读序列号 | `01 01 FE 02 02` | 下发帧 LEN=1，含 COMMAND |
| RX 原始报表 | `00 01 04 FB 80 7C F3 34 54 77 ...`（尾部 0 填充至 65 字节） | 首字节 `00` 是 Report ID，帧体 `01 04 FB 80 7C F3 34 54 77` |
| RX 帧体 | `01 04 FB 80 7C F3 34 54 77` | **LEN=4 不含 COMMAND**，整帧 = LEN+5 = 9 字节；数据段 `80 7C F3 34 54`，校验 `77` |
| RX 真实 ACK | `01 00 FF 06 06` | LEN=0，整帧 5 字节；不是文档里的 `01 01 FE 06 06` |
| RX 读 12/0 | `01 10 EF 81 01 04 57 FB DC B8 2D C6 A4 42 3A 35 C7 00 00 00 7B` | 卡号 `B8 2D C6 A4`=3090007716，校验反 `FB DC` 自洽，密码 `04 57`=1111，公司代码 `423A35C7` |
| RX 读 12/2 | `B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD` | 标准 MIFARE 值块，`999600` 分 = **9996.00 元**（地址 `0x32` = 12×4+2） |
| RX 读 11/0 | 全 0 值块 | 小账户余额 0 |

用户现场报的三个读数全部得到印证：

| 读数 | 现场值 | 抓帧还原 |
| --- | --- | --- |
| IC 卡序列号 | `1412756348` | `7C F3 34 54` 小端 = `0x5434F37C` = 1412756348 |
| 卡号 | `3090007716` | `B8 2D C6 A4` 大端 = 3090007716 |
| 卡内余额 | `9996.00` | `B0 40 0F 00` 小端 = 999600 分 |

### 16.2 根因

旧版 `parseFrame` 按下发帧的口径认为「LEN 含 COMMAND、整帧 = LEN+4」，
于是对 `01 04 FB 80 7C F3 34 54 77` 取前 8 字节、把最后一个数据字节 `54` 当校验位，
与真实校验 `77` 不等 → 整帧丢弃。`FrameParser.take()` 又因为等不到"下一帧"而一直返回 null，
最终超时报「读卡器无响应」。

**`sendReport` 是成功的、输入报表也确实回来了，只是所有回帧都被解析器丢掉了。**
这也解释了为什么 RWCardDemo 正常、诊断面板里能看到 RX 字节却始终读不出卡号。

### 16.3 修正内容

| # | 文件 | 改动 |
| --- | --- | --- |
| 1 | `protocol.ts` | `parseFrame` 改为 `LEN+5` 优先（数据段含 COMMAND 共 LEN+1 字节），失败再兼容 `LEN+4`；允许 `LEN=0` 的 ACK/NAK |
| 2 | `protocol.ts` | `FrameParser.take()` 等待 `LEN+5`；对 `LEN=1` 的文档式 ACK/NAK，恰好收满 `LEN+4` 时立即成帧，避免流末尾永远取不出第二帧 |
| 3 | `protocol.ts` | 新增 `buildResponseFrame`（上送帧 LEN = payload.length − 1），供 MockDriver 与自测生成与真实固件一致的帧 |
| 4 | `drivers.ts` | `MockDriver` 全部应答改用 `buildResponseFrame`，模拟卡行为与真实设备一致 |
| 5 | `cardReader/index.ts` | 导出 `buildResponseFrame` |
| 6 | `scripts/card-reader-selftest.ts` | 新增真实帧回放：读序列号、真实 ACK、12/0 卡信息、12/2 金额块、文档式帧兼容、65 字节报表尾部 0 填充 + 两帧粘连 |

### 16.4 验证

`scripts/card-reader-selftest.ts` 共 **56 项断言全部通过**（`PsnMgr` 与 `PsnMgr(DS)` 各跑一遍，均 0 FAIL），覆盖：

- 组帧/拆帧、噪声、粘包、拆包；
- 真实设备 6 组抓帧逐字节回放（含序列号 1412756348、卡号 3090007716、余额 9996.00）；
- 文档式帧与真实固件帧双向兼容；
- HID 描述符解析与报表发送策略；
- 金额块三种解释、乱码块拦截、12/0 校验闸门；
- ID 卡序列号换算（`IDCardLen` = 6 / 8 / 10 三组）、卡类型判定（`IC卡` / `ic` / `ID卡` / 空值）；
- `MockDriver` 全链路读/写/回读、`readIcCard` / `writeCard` / `writeBalance` / `writeDcOrder` / `CHECKSUM_ERROR` / `CARD_NO_MISMATCH` / `NO_CARD`。

两前端 `PsnMgr`、`PsnMgr(DS)` 的 `cardReader/`、`components/CardReader/`、`cardReaderApi.ts`、`useCardReader.ts`、
`scripts/card-reader-selftest.ts` 已逐字节比对一致（`diff -q` 全 SAME），页面集成点按同一份改动同步。

> 现场复验建议：修好协议后重新点「读卡器读卡」，应能直接读出卡号 `3090007716` 与余额 `9996.00`；
> 再用诊断面板「读整卡」确认 `12/0 校验反` 自洽。若仍有异常，按 §14 的清单继续排查。

---

## 17. IC 卡 / ID 卡分流（2026-12-01 本轮需求）

### 17.1 需求

| # | 需求 | 落地方式 |
| --- | --- | --- |
| 1 | 帐户登记属于 **IC 卡** 时要读写卡；属于 **ID 卡** 时只读序列号、不写卡 | `ReadCardButton mode='auto'` 按 `isIcCard` 自动分流；开户/换卡的写卡弹窗只在 IC 卡出现 |
| 2 | 所有「按卡号查询」的地方都要能读卡号 | 19 个接入点全部加读卡按钮（清单见 §4.2），IC 卡读卡号、ID 卡读序列号后换算 |
| 3 | IC 卡：`ST_Person.Card_No` 存卡号、`Card_SN` 存序列号；ID 卡：`Card_No` 存序列号 | 开户/换卡回填时按 `isIcCard` 决定是否写 `Card_SN`（ID 卡留空），`Card_No` 一律存换算后的卡号 |

### 17.2 判定口径（三层卡类型不能混用）

后端 `/card/reader/options` 下发 `cardType` / `isIcCard` / `idCardLen` 三个字段，前端只认 `isIcCard`：

```
ST_CardInfo.Card_Type  →  CardBiz.IsIcCardType()  →  isIcCard: boolean  →  前端读卡方式
        'IC卡'/'ID卡'          含 'IC' 子串               true/false
```

| 层 | 物理含义 | 是否决定读写方式 |
| --- | --- | --- |
| `ST_CardInfo.Card_Type` | 系统级配置：这套系统用的是 IC 卡还是 ID 卡 | **是** |
| `ST_CardType.Type_No` | 卡类编号（学生卡/员工卡…），与介质无关 | 否 |
| 卡内 12/0 卡类字节 | 写卡时写进去的分类，供 CS 终端识别 | 否 |

`cardType` 为空或读取失败时 `isIcCard` 默认 **true**，即保持原有读 IC 卡行为，不会因为配置缺失把 IC 卡当 ID 卡读空。

### 17.3 ID 卡号换算（等价 CS `uReadWriteCard.pas::fnTranCardID`）

ID 卡（125kHz）没有扇区，读卡器只能返回 4 字节序列号。CS 按系统参数 `IDCardLen` 换算成十进制卡号入库：

```delphi
cardArray[0] := aCardID and $FF;
cardArray[1] := (aCardID shr 8) and $FF;
cardArray[2] := (aCardID shr 16) and $FF;
case IDCardLen of
  6: Result := cardArray[0] + cardArray[1] * 256;
  8: Result := cardArray[0] + cardArray[1] * 256 + 100000 * cardArray[2];
  else Result := aCardID;            // 默认 10 位，原值
end;
```

TS 实现对 `src/services/cardReader/idCard.ts::convertIdSerialToCardNo`，与上式逐字节一致，
用现场序列号 `1412756348`（`0x5434F37C`，字节 `7C F3 34 54`）验算：

| `IDCardLen` | 计算 | 卡号 |
| --- | --- | --- |
| 10（默认） | 原值 | `1412756348` |
| 6 | `0x7C + 0xF3*256` = 124 + 62208 | `62332` |
| 8 | `62332 + 100000*0x34` = 62332 + 5200000 | `5262332` |

> **BS 必须按同一公式换算**，否则 BS 发的 ID 卡号在 CS 终端刷同一张卡会对不上账。

### 17.4 数据落库口径（`ST_Person`）

| 卡类型 | `Card_No` | `Card_SN` | 写卡 |
| --- | --- | --- | --- |
| IC 卡 | 卡内 12/0 第 5~8 字节的卡号（如 `3090007716`） | 读卡器返回的序列号（如 `1412756348`） | 开户/换卡后写 12/0、12/2、13/0 |
| ID 卡 | 序列号按 `IDCardLen` 换算后的卡号（如 `1412756348`） | **留空**（卡号本身就是序列号，重复存会让「按卡号/按序列号查人」查出两条） | **不写卡** |

开户页对应代码（`AccountOpenPage.tsx`）：

```tsx
onCardNoRead={(result) => {
  openForm.setFieldValue('CardNo', result.cardNo);
  // IC 卡：序列号写入 ST_Person.Card_SN；ID 卡：卡号即序列号，Card_SN 留空
  openForm.setFieldValue('CardSn', options?.isIcCard ? result.serial : undefined);
  if (openTarget) void verifyCardNo(result.cardNo, openTarget.personId);
}}
```

后端 `verify` 接口同时兼容两种存法：`Card_No` 或 `Card_SN` 命中任意一个都算在册——
ID 卡没有 `Card_SN`、IC 卡两者都有，用 `OR` 判断可避免「ID 卡查不到人」。

### 17.5 本轮修掉的隐患

| # | 隐患 | 处理 |
| --- | --- | --- |
| 1 | 原读卡按钮固定 `mode='ic'`，ID 卡环境点读卡必然失败（读 12/0 无应答） | 默认改为 `mode='auto'`，按 `isIcCard` 分流 |
| 2 | ID 卡开户只能人工敲卡号，且敲的是序列号原文，与 CS 换算结果不一致 | 读序列号后按 `IDCardLen` 换算再回填 |
| 3 | `/card/reader/verify` 的 SQL 引用了不存在的列 `ST_Card.Card_No`、`ST_CardInfo.Type_No`，轻则 SQL 报错、重则所有卡被判「非 IC 卡」 | 改为从 `ST_Person` 取 `Card_No`/`Card_SN`，`OUTER APPLY` 取 `ST_CardInfo.Card_Type` |
| 4 | 按卡号查询的 14 处页面没有读卡按钮，操作员只能手输 | 全部补齐，含远程搜索框（`SubsidyPage` 用 `extra` 挂按钮 + 按卡号反查人员） |
| 5 | DS 端自测脚本漏同步 ID 卡断言 | 用主端脚本整份覆盖，两端各 56 项断言全通过 |

### 17.6 验证结论（本轮）

| 项目 | 结果 |
| --- | --- |
| 协议 + 业务自测 | `PsnMgr` 56 项 ok / 0 FAIL；`PsnMgr(DS)` 56 项 ok / 0 FAIL |
| `tsc --noEmit` | 主端 0、DS 端 0 |
| `vite build` | 主端 `✓ built in 13.68s`；DS 端 `✓ built in 12.39s`（用 `--emptyOutDir=false`，普通构建会被沙箱批量删除保护拦住清空 `dist/assets`，非代码问题） |
| NetCore `dotnet build` | 0 个错误，171 个警告（全部是既有的 CA1416 平台警告，与本次改动无关） |
| 两前端文件一致性 | `cardReader/`、`components/CardReader/`、`cardReaderApi.ts`、`useCardReader.ts`、`card-reader-selftest.ts` 全部 `diff` 相同 |

---

## 18. 写金额不生效的根因（2026-12-01 现场）

### 18.1 现象

开户写卡时报：

```
未写卡，账户也未建立：金额写入校验失败（扇区 12 块 2）：应为 1982.00，读回 9996.00
（格式 mf1，原始 B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD）
```

关键判读：**读回的 16 字节与写卡前完全一致**（这张卡原本就是 9996.00 元）。
不是「写错了值」，而是**一个字节都没写进去**。而且写 12/0 卡信息块是成功的
（否则会先在校验卡号那一步就报错），说明卡和密钥都没问题，问题只出在写金额这一步。

### 18.2 根因

`cardService.writeAmount()` 里写金额前设置读写位置时，长度参数照抄了「读金额」的写法：

```ts
// 错误
await transport.setRead(targetSector, targetBlock, 0, 4);
await transport.writeValue(cents);
```

接口文档对 0x05 的原文是「**整个扇区按金额格式写入该块**」——写的是**整块 16 字节**。
位置长度给 4，固件按 4 字节处理，命令仍然回 ACK（`ensureAck` 通过），但数据没有落盘。

> 这类「命令回 ACK 但实际没做事」的坑和 §16 的 LEN 问题同源：
> **读卡器的 ACK 只表示「命令收到了」，不表示「动作成功了」**。所以每一步写操作都必须靠回读校验兜底，
> 而校验失败时要能区分「值写错了」和「根本没写」—— 原始字节与写前完全一致，就是后者。

### 18.3 修正

| # | 文件 | 改动 |
| --- | --- | --- |
| 1 | `cardService.ts` | 写金额前的位置长度由 `4` 改为 `BLOCK_SIZE`(16) |
| 2 | `layout.ts` | 新增 `encodeValueBlock(cents, addr)`：按标准 MIFARE 值块格式编码 16 字节 |
| 3 | `cardService.ts` | 加**写块兜底路径**：0x05 命令不生效时，用写块命令（0x04）直接覆盖值块；12/0 一直用写块命令，真机已验证可用 |
| 4 | `cardService.ts` | 每块最多 2 轮、每轮两条路径；失败时把每轮的读回值都带进错误信息，便于现场判断 |
| 5 | `card-reader-selftest.ts` | 新增 3 项断言：值块编码与现场抓帧逐字节一致、可解回、11/0 地址字节正确 |

值块格式（`encodeValueBlock` 的实现依据，与抓帧完全吻合）：

```
value(4, 小端) + ~value(4) + value(4) + addr + ~addr + addr + ~addr
addr = 扇区号 × 4 + 块号        // MIFARE 1K 绝对块地址
```

验算：12/2 写 9996.00 元 → `B0 40 0F 00 4F BF F0 FF B0 40 0F 00 32 CD 32 CD`
（`0x000F40B0` = 999600 分，`addr` = 12×4+2 = 50 = `0x32`，反码 `0xCD`），与 §16.1 的现场抓帧逐字节一致。

### 18.4 为什么保留两条路径

- **0x05 写金额命令**是 CS 用的方式（`fnWriteFund` → `_WRVALUE`），正常固件下更直接，应当优先；
- **写块命令**在同一张卡的 12/0 上已经验证可用，而且不依赖固件对「金额格式」的理解，
  作为兜底能覆盖「固件对 0x05 的长度/地址参数挑剔」的情况；
- 两条路径都做过**写后回读校验**，只有读回值等于目标值才算成功，不会出现「以为写了其实没写」。

> 现场复验：重新开户写卡，应能看到「开户完成，卡片已写入」；
> 若仍失败，错误信息里会列出两条路径各自的读回值，把这段文字和诊断面板的原始帧一起发回来即可定位。
> 另外建议用同一张卡在 CS 客户端试写一次金额，确认这张卡本身没有写保护。
