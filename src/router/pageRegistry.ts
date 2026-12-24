import { lazy, type ComponentType } from 'react'

/**
 * 业务真实页面注册表：路径 → 懒加载组件。
 * 未注册的路径在路由中回退到通用 ModulePage 占位组件，因此新增页面只需在此登记。
 */
const registry: Record<string, ComponentType> = {
  '/system/operator': lazy(() => import('@/pages/system/OperatorPage')),
  '/system/role': lazy(() => import('@/pages/system/RolePage')),
  '/system/permission': lazy(() => import('@/pages/system/PermissionPage')),
  '/system/dept-right': lazy(() => import('@/pages/system/DeptRightPage')),
  '/system/device-right': lazy(() => import('@/pages/system/DeviceRightPage')),
  '/system/subsystem-right': lazy(() => import('@/pages/system/SubsystemRightPage')),
  '/system/cashier-auth': lazy(() => import('@/pages/system/CashierAuthPage')),

  // 系统配置
  '/system/param': lazy(() => import('@/pages/system/ParamPage')),
  '/system/dict': lazy(() => import('@/pages/system/DictPage')),
  '/system/module': lazy(() => import('@/pages/system/ModuleSwitchPage')),
  '/system/integration': lazy(() => import('@/pages/system/IntegrationPage')),
  '/system/maintain': lazy(() => import('@/pages/system/MaintainPage')),
  '/system/blacklist': lazy(() => import('@/pages/system/BlacklistPage')),

  // 安全审计
  '/system/log/system': lazy(() => import('@/pages/system/SystemLogPage')),
  '/system/log/login': lazy(() => import('@/pages/system/LoginLogPage')),
  '/system/log/oper': lazy(() => import('@/pages/system/OperLogPage')),
  '/system/log/sync': lazy(() => import('@/pages/system/SyncLogPage')),

  // 卡务中心-人员与组织
  '/card/person': lazy(() => import('@/pages/card/PersonPage')),
  '/card/dept': lazy(() => import('@/pages/card/DeptPage')),
  '/card/code': lazy(() => import('@/pages/card/CodePage')),
  '/card/face': lazy(() => import('@/pages/card/FacePage')),
  '/card/import': lazy(() => import('@/pages/card/ImportPage')),

  // 卡务中心-账户与卡
  '/card/account': lazy(() => import('@/pages/card/AccountInfoPage')),
  '/card/account-type': lazy(() => import('@/pages/card/AccountTypePage')),
  '/card/account-open': lazy(() => import('@/pages/card/AccountOpenPage')),
  '/card/freeze': lazy(() => import('@/pages/card/FreezePage')),
  '/card/card-change': lazy(() => import('@/pages/card/CardChangePage')),
  '/card/card-loss': lazy(() => import('@/pages/card/CardLossPage')),
  '/card/card-import': lazy(() => import('@/pages/card/IdCardImportPage')),
  '/card/personal': lazy(() => import('@/pages/card/PersonalAccountPage')),

  // 卡务中心-资金业务
  '/card/recharge': lazy(() => import('@/pages/card/RechargePage')),
  '/card/withdraw': lazy(() => import('@/pages/card/WithdrawPage')),
  '/card/transfer': lazy(() => import('@/pages/card/TransferPage')),
  '/card/subsidy': lazy(() => import('@/pages/card/SubsidyPage')),
  '/card/cashier-auth': lazy(() => import('@/pages/card/CashierAuthPage')),
  '/card/pay-order': lazy(() => import('@/pages/card/PayOrderPage')),
  '/card/balance-adjust': lazy(() => import('@/pages/card/BalanceAdjustPage')),

  // 卡务中心-结算与报表
  '/card/report/cashier': lazy(() => import('@/pages/card/report/CashierReportPage')),
  '/card/report/balance': lazy(() => import('@/pages/card/report/BalanceReportPage')),
  '/card/report/card-state': lazy(() => import('@/pages/card/report/CardStateReportPage')),
  '/card/report/fund-detail': lazy(() => import('@/pages/card/report/FundDetailReportPage')),
  '/card/report/roster': lazy(() => import('@/pages/card/report/RosterReportPage')),

  // 卡务中心-日志与维护
  '/card/log': lazy(() => import('@/pages/card/maint/SystemLogPage')),
  '/card/backup': lazy(() => import('@/pages/card/maint/BackupPage')),
  '/card/clean': lazy(() => import('@/pages/card/maint/CleanPage')),
  '/card/blacklist': lazy(() => import('@/pages/card/maint/BlacklistPage')),
  '/card/settlement': lazy(() => import('@/pages/card/maint/SettlementPage')),

  // 考勤管理-基础设置（8 页）
  '/attendance/account': lazy(() => import('@/pages/attendance/AccountsPage')),
  '/attendance/rule': lazy(() => import('@/pages/attendance/RulesPage')),
  '/attendance/leave-type': lazy(() => import('@/pages/attendance/LeaveTypesPage')),
  '/attendance/holiday': lazy(() => import('@/pages/attendance/HolidaysPage')),
  '/attendance/terminal': lazy(() => import('@/pages/attendance/TerminalsPage')),
  '/attendance/person': lazy(() => import('@/pages/attendance/PersonsPage')),
  '/attendance/shift': lazy(() => import('@/pages/attendance/ShiftsPage')),
  '/attendance/schedule': lazy(() => import('@/pages/attendance/SchedulePage')),

  // 考勤管理-异常处理（6 页）
  '/attendance/leave': lazy(() => import('@/pages/attendance/LeavePage')),
  '/attendance/adjust': lazy(() => import('@/pages/attendance/ClassAdjustPage')),
  '/attendance/makeup': lazy(() => import('@/pages/attendance/RestAdjustPage')),
  '/attendance/overtime': lazy(() => import('@/pages/attendance/OvertimePage')),
  '/attendance/makeup-card': lazy(() => import('@/pages/attendance/SupplyPage')),
  '/attendance/supplement': lazy(() => import('@/pages/attendance/FillPage')),

  // 消费管理 - 基础资料
  '/consume/area': lazy(() => import('@/pages/consume/AreaPage')),
  '/consume/repast': lazy(() => import('@/pages/consume/RepastPage')),
  '/consume/menu': lazy(() => import('@/pages/consume/MenuPage')),
  '/consume/daily-dish': lazy(() => import('@/pages/consume/DailyDishPage')),
  '/consume/ware': lazy(() => import('@/pages/consume/WarePage')),
  '/consume/discount': lazy(() => import('@/pages/consume/DiscountPage')),
  '/consume/mode': lazy(() => import('@/pages/consume/ModePage')),
  '/consume/terminal': lazy(() => import('@/pages/consume/TerminalPage')),
  '/consume/keyvalue': lazy(() => import('@/pages/consume/KeyValuePage')),
  '/consume/biometric': lazy(() => import('@/pages/consume/BiometricPage')),
  '/consume/terminal-state': lazy(() => import('@/pages/consume/TerminalStatePage')),

  // 消费管理-业务处理
  '/consume/records': lazy(() => import('@/pages/consume/biz/RecordsPage')),
  '/consume/correction': lazy(() => import('@/pages/consume/biz/CorrectionPage')),
  '/consume/manual': lazy(() => import('@/pages/consume/biz/ManualPage')),
  '/consume/import': lazy(() => import('@/pages/consume/biz/ImportPage')),
  '/consume/reversal': lazy(() => import('@/pages/consume/biz/ReversalPage')),

  // 消费管理-明细报表
  '/consume/report/normal': lazy(() => import('@/pages/consume/report/NormalDetailPage')),
  '/consume/report/correction': lazy(() => import('@/pages/consume/report/CorrectionDetailPage')),
  '/consume/report/abnormal': lazy(() => import('@/pages/consume/report/AbnormalDetailPage')),
  '/consume/report/time': lazy(() => import('@/pages/consume/report/TimeDetailPage')),
  '/consume/report/qrcode-log': lazy(() => import('@/pages/consume/report/QrcodeLogPage')),

  // 消费管理-汇总报表
  '/consume/summary/dept': lazy(() => import('@/pages/consume/report/DeptSummaryPage')),
  '/consume/summary/person': lazy(() => import('@/pages/consume/report/PersonSummaryPage')),
  '/consume/summary/repast': lazy(() => import('@/pages/consume/report/RepastSummaryPage')),
  '/consume/summary/moc': lazy(() => import('@/pages/consume/report/MocSummaryPage')),
  '/consume/summary/ware': lazy(() => import('@/pages/consume/report/WareSummaryPage')),
  '/consume/summary/qrcode': lazy(() => import('@/pages/consume/report/QrcodeSummaryPage')),
}

/** 查找路径对应的真实页面；未注册返回 null，由调用方回退占位组件 */
export function resolvePage(path?: string): ComponentType | null {
  if (!path) return null
  return registry[path] ?? null
}
