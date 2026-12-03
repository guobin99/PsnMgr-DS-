import { request } from '@/services/http'

/** 模块开关：与后端 BS_Module 接口字段保持一致 */
export interface ModuleItem {
  moduleKey: string
  moduleName: string
  csSystemNo?: string | null
  enabled: boolean
  isCore: boolean
  sortNo: number
  remark?: string
  updateUser?: string | null
  updateTime?: string | null
}

export interface ModuleListResult {
  version: number
  items: ModuleItem[]
}

export interface EnabledModulesResult {
  version: number
  modules: string[]
}

/** 管理页：全部模块及启用状态 */
export function fetchModules(): Promise<ModuleListResult> {
  return request<ModuleListResult>({ url: '/system/modules', method: 'get' })
}

/** 登录后拉取启用清单，供菜单、路由、页签、搜索统一过滤 */
export function fetchEnabledModules(): Promise<EnabledModulesResult> {
  return request<EnabledModulesResult>({ url: '/system/modules/enabled', method: 'get' })
}

/** 批量保存开关；后端会校验核心模块并递增模块版本 */
export function saveModules(
  items: Array<{ moduleKey: string; enabled: boolean }>,
): Promise<EnabledModulesResult> {
  return request<EnabledModulesResult>({
    url: '/system/modules',
    method: 'put',
    data: { items },
  })
}
