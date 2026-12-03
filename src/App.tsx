import { App as AntdApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { AuthProvider } from '@/store/auth'
import { ModulesProvider } from '@/store/modules'
import { TabsProvider } from '@/store/tabs'
import { AppRouter } from '@/router'
import { antdTheme } from '@/styles/theme'

/**
 * Provider 装配顺序：主题与中文 locale → 全局 message/modal → 会话 → 模块开关 → 多页签 → 路由。
 * 会话必须早于路由（登录守卫要读登录态），模块开关依赖会话，多页签依赖模块过滤。
 */
export default function App() {
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme} componentSize="middle">
      <AntdApp>
        <AuthProvider>
          <ModulesProvider>
            <TabsProvider>
              <AppRouter />
            </TabsProvider>
          </ModulesProvider>
        </AuthProvider>
      </AntdApp>
    </ConfigProvider>
  )
}
