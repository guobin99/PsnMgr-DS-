import { APP_SUBTITLE, APP_TITLE } from '@/config/app'

export function BrandLogo({ collapsed }: { collapsed: boolean }) {
  return (
    <div className={`app-brand${collapsed ? ' app-brand--collapsed' : ''}`}>
      <div className="app-brand__mark">脸</div>
      {!collapsed && (
        <div className="app-brand__text">
          <div className="app-brand__title">{APP_TITLE}</div>
          <div className="app-brand__subtitle">{APP_SUBTITLE}</div>
        </div>
      )}
    </div>
  )
}
