/**
 * 前端品牌配置读取入口。
 *
 * 配置来源：public/app-config.js（部署后可直接修改 dist/app-config.js，无需重新构建）。
 * 若配置文件未加载或字段为空，则回退到下方内置默认值。
 */
export interface AppBrandConfig {
  /** 主标题：Logo 第一行、登录页与页脚品牌名 */
  title: string;
  /** 副标题：Logo 第二行 */
  subtitle: string;
  /** 浏览器标签页标题，可选；不配置时自动按「主标题 · 副标题」生成 */
  pageTitle?: string;
}

declare global {
  interface Window {
    __APP_CONFIG__?: Partial<AppBrandConfig>;
  }
}

const DEFAULT_CONFIG: AppBrandConfig = {
  title: '人脸通',
  subtitle: '一体化管理平台',
};

const runtimeConfig = typeof window === 'undefined' ? {} : window.__APP_CONFIG__ ?? {};
const pickText = (value: string | undefined, fallback: string) => value?.trim() || fallback;

/** 主标题 */
export const APP_TITLE = pickText(runtimeConfig.title, DEFAULT_CONFIG.title);
/** 副标题 */
export const APP_SUBTITLE = pickText(runtimeConfig.subtitle, DEFAULT_CONFIG.subtitle);
/** 标题 + 副标题（空格连接），用于描述性文案 */
export const APP_FULL_NAME = `${APP_TITLE} ${APP_SUBTITLE}`;
/** 标题 + 副标题（间隔号连接），用于品牌署名 */
export const APP_BRAND_NAME = `${APP_TITLE} · ${APP_SUBTITLE}`;
/** 浏览器标签页标题 */
export const APP_PAGE_TITLE = pickText(runtimeConfig.pageTitle, APP_BRAND_NAME);
