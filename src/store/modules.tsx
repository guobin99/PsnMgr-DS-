import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { MODULE_DISABLED_EVENT } from '@/services/http'
import { fetchEnabledModules } from '@/services/modules'
import { useAuth } from '@/store/auth'

/** 与导航树业务域一一对应；后端不可达时默认全开，避免前端被误锁死 */
export const ALL_MODULE_KEYS = [
  'card',
  'consume',
  'attendance',
  'access',
  'meal',
  'visitor',
  'utility',
  'report',
  'system',
]

interface ModulesContextValue {
  /** 已启用的模块键 */
  enabled: string[]
  /** 模块配置版本，保存后递增 */
  version: number
  loading: boolean
  /** 未声明模块的节点（工作台）视为启用 */
  isEnabled: (moduleKey?: string) => boolean
  refresh: () => Promise<void>
}

const ModulesContext = createContext<ModulesContextValue | undefined>(undefined)

/** 模块开关上下文：登录后拉取启用清单，供菜单、路由、页签、搜索统一使用 */
export function ModulesProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth()
  const [enabled, setEnabled] = useState<string[]>(ALL_MODULE_KEYS)
  const [version, setVersion] = useState(0)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    if (!isAuthenticated) return
    setLoading(true)
    try {
      const result = await fetchEnabledModules()
      setEnabled(Array.isArray(result.modules) ? result.modules : ALL_MODULE_KEYS)
      setVersion(result.version ?? 0)
    } catch {
      // 后端未升级或接口异常时保持全开，保证业务页面可用
      setEnabled(ALL_MODULE_KEYS)
    } finally {
      setLoading(false)
    }
  }, [isAuthenticated])

  useEffect(() => {
    if (!isAuthenticated) {
      setEnabled(ALL_MODULE_KEYS)
      setVersion(0)
      return
    }
    void refresh()
  }, [isAuthenticated, refresh])

  // 接口返回 40303 时立即刷新清单，让菜单、搜索、页签与后端状态收敛
  useEffect(() => {
    const onDisabled = () => {
      void refresh()
    }
    window.addEventListener(MODULE_DISABLED_EVENT, onDisabled)
    return () => window.removeEventListener(MODULE_DISABLED_EVENT, onDisabled)
  }, [refresh])

  const enabledSet = useMemo(() => new Set(enabled), [enabled])

  const value = useMemo<ModulesContextValue>(
    () => ({
      enabled,
      version,
      loading,
      isEnabled: (moduleKey?: string) => !moduleKey || enabledSet.has(moduleKey),
      refresh,
    }),
    [enabled, version, loading, enabledSet, refresh],
  )

  return <ModulesContext.Provider value={value}>{children}</ModulesContext.Provider>
}

export function useModules(): ModulesContextValue {
  const context = useContext(ModulesContext)
  if (!context) throw new Error('useModules 必须在 ModulesProvider 内使用')
  return context
}
