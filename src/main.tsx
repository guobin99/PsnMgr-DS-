import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { APP_PAGE_TITLE } from '@/config/app'
import '@/styles/global.css'

// 浏览器标题跟随运行时品牌配置
document.title = APP_PAGE_TITLE

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
