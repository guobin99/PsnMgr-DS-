import type { ReactNode } from 'react'
import { Button, Result } from 'antd'
import { useNavigate } from 'react-router-dom'
import { DASHBOARD_PATH, getModuleLabel } from '@/config/menu'
import { useModules } from '@/store/modules'

interface ModuleGateProps {
  moduleKey?: string
  children: ReactNode
}

/** 模块级路由守卫：模块停用时直接给出明确提示，而不是 404 或空白页 */
export function ModuleGate({ moduleKey, children }: ModuleGateProps) {
  const { isEnabled } = useModules()
  const navigate = useNavigate()

  if (isEnabled(moduleKey)) return <>{children}</>

  const label = getModuleLabel(moduleKey) ?? '该模块'
  return (
    <Result
      status="warning"
      title={`${label}未启用`}
      subTitle="当前系统未启用该模块，如需使用请联系系统管理员。停用不会删除已有业务数据，重新启用后可继续使用。"
      extra={
        <Button type="primary" onClick={() => navigate(DASHBOARD_PATH)}>
          返回工作台
        </Button>
      }
    />
  )
}
