import axios, { AxiosError, type AxiosInstance, type AxiosRequestConfig } from 'axios'
import type { ApiResult } from '@/types/navigation'
import { readString, STORAGE_KEYS } from '@/utils/storage'

/** 会话失效的全局事件名；由会话上下文统一监听，保证只清理一次 */
export const UNAUTHORIZED_EVENT = 'psnmgr:unauthorized'

/** 模块被停用事件：接口返回 40303 时派发，由模块上下文刷新启用清单 */
export const MODULE_DISABLED_EVENT = 'psnmgr:module-disabled'

export type ApiErrorKind = 'auth' | 'forbidden' | 'network' | 'server'

/** 归一化后的接口错误，页面只需读 message 与 kind */
export class ApiError extends Error {
  readonly code?: string | number
  readonly status?: number
  readonly kind: ApiErrorKind

  constructor(message: string, options: { code?: string | number; status?: number; kind: ApiErrorKind }) {
    super(message)
    this.name = 'ApiError'
    this.code = options.code
    this.status = options.status
    this.kind = options.kind
  }
}

/** 兼容后端不同风格的成功码 */
const SUCCESS_CODES = new Set<string | number>(['0', 0, '200', 200, 'SUCCESS', 'OK', 'success', 'ok'])

/** 从后端错误体提取可读信息：兼容 Api 信封(message)、Web API 2(Message/MessageDetail)、ValidationProblemDetails(errors/title/detail) */
function extractServerMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback
  const data = body as {
    message?: unknown
    Message?: unknown
    MessageDetail?: unknown
    title?: unknown
    detail?: unknown
    errors?: Record<string, string[] | string>
  }
  if (typeof data.message === 'string' && data.message.trim()) return data.message
  // .NET Framework(Web API 2) 的框架级错误体是 PascalCase 的 Message / MessageDetail
  if (typeof data.Message === 'string' && data.Message.trim()) {
    const message = data.Message.trim()
    const detail = typeof data.MessageDetail === 'string' ? data.MessageDetail.trim() : ''
    return detail ? `${message}（${detail}）` : message
  }
  if (data.errors && typeof data.errors === 'object') {
    for (const value of Object.values(data.errors)) {
      if (Array.isArray(value) && value.length && typeof value[0] === 'string' && value[0].trim()) return value[0]
      if (typeof value === 'string' && value.trim()) return value
    }
  }
  if (typeof data.detail === 'string' && data.detail.trim()) return data.detail
  if (typeof data.title === 'string' && data.title.trim()) return data.title
  return fallback
}

const instance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? '/api',
  timeout: 20000,
  headers: { 'Content-Type': 'application/json' },
})

/** 批量登记/作业查询可能逐条写库，放宽超时避免被全局 20 秒误判为“网络异常” */
const LONG_TIMEOUT_PATH = /\/batch(?:\/|$)|\/batch-jobs(?:\/|$)/i
const LONG_TIMEOUT_MS = 180000

instance.interceptors.request.use((config) => {
  const token = readString(STORAGE_KEYS.token)
  if (token) config.headers.Authorization = `Bearer ${token}`
  config.headers['X-Client'] = 'psnmgr-bs'
  if (LONG_TIMEOUT_PATH.test(config.url || '')) config.timeout = LONG_TIMEOUT_MS
  return config
})

instance.interceptors.response.use(
  (response) => {
    const body = response.data
    if (body && typeof body === 'object' && 'code' in (body as Record<string, unknown>)) {
      const result = body as ApiResult<unknown>
      if (!SUCCESS_CODES.has(result.code)) {
        throw new ApiError(extractServerMessage(body, '服务返回异常，请稍后重试'), {
          code: result.code,
          kind: 'server',
          status: response.status,
        })
      }
      return result.data
    }
    return body
  },
  (error: AxiosError<Record<string, unknown>>) => {
    const status = error.response?.status
    const body = error.response?.data
    const serverMessage = extractServerMessage(body, '') || undefined
    const isLoginRequest = (error.config?.url ?? '').includes('/auth/login')

    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      throw new ApiError('请求超时，服务端可能仍在执行或已完成写入，请刷新列表确认结果后再试', { code: 'CLIENT_TIMEOUT', kind: 'network', status })
    }
    if (!error.response) {
      throw new ApiError('网络异常或服务不可用', { kind: 'network' })
    }
    // 开发代理在后端未启动时返回 5xx 且响应体不是统一返回体，按“服务未启动”处理
    const structured = Boolean(body) && typeof body === 'object'
    if (status !== undefined && status >= 500 && !structured) {
      throw new ApiError('网络异常或服务不可用（后端未启动）', { kind: 'network', status })
    }
    if (status === 401) {
      if (!isLoginRequest) {
        window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT))
        throw new ApiError('登录状态已失效，请重新登录', { kind: 'auth', status })
      }
      throw new ApiError(serverMessage || '账号或密码错误，请重试', { kind: 'auth', status })
    }
    if (status === 403) {
      // 模块停用属于配置态，不应提示成“无权限”；同时刷新模块清单让菜单立即收敛
      if (String(body?.code) === '40303') {
        window.dispatchEvent(new CustomEvent(MODULE_DISABLED_EVENT))
        throw new ApiError(serverMessage || '模块未启用', { code: '40303', kind: 'forbidden', status })
      }
      throw new ApiError(serverMessage || '无权限访问该资源', { kind: 'forbidden', status })
    }
    throw new ApiError(serverMessage || `服务返回异常（${status}）`, { kind: 'server', status })
  },
)

const client = instance as unknown as AxiosInstance

/** 统一请求入口：响应拦截器已解包为数据部分 */
export const api = {
  get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
    return client.request({ url, method: 'GET', params }) as unknown as Promise<T>
  },
  post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    return client.request({ url, method: 'POST', data, ...config }) as unknown as Promise<T>
  },
  put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
    return client.request({ url, method: 'PUT', data, ...config }) as unknown as Promise<T>
  },
  del<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    return client.request({ url, method: 'DELETE', ...config }) as unknown as Promise<T>
  },
}

/**
 * 兼容主前端卡务页面的调用签名：传入 axios 配置，直接返回拦截器解包后的数据。
 * 卡务 service 大量使用 `request<T>({ url, method, params/data })` 形式，保留同一写法便于双端同步。
 */
export async function request<T>(config: AxiosRequestConfig): Promise<T> {
  return (await instance.request(config)) as unknown as T
}

/**
 * 二进制通道：导出下载需要读 Content-Disposition 响应头，照片流需要原始 Blob，
 * 统一解包拦截器会丢掉响应头，因此单独维护一份实例。
 */
export const blobClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? '/api',
  timeout: 120000,
})

blobClient.interceptors.request.use((config) => {
  const token = readString(STORAGE_KEYS.token)
  if (token) config.headers.Authorization = `Bearer ${token}`
  config.headers['X-Client'] = 'psnmgr-bs'
  return config
})

// 后端在导出失败时仍返回统一 JSON（此时响应被转为 Blob），这里还原成可读错误
blobClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const payload = error.response?.data
    if (payload instanceof Blob) {
      try {
        const text = await payload.text()
        const body = JSON.parse(text) as { message?: string; Message?: string; MessageDetail?: string }
        throw new ApiError(body?.message || body?.Message || body?.MessageDetail || '文件读取失败，请稍后重试', {
          status: error.response?.status,
          kind: 'server',
        })
      } catch (parseError) {
        if (parseError instanceof ApiError) throw parseError
      }
    }
    throw new ApiError(error.message || '网络异常或服务不可用', {
      status: error.response?.status,
      kind: error.response ? 'server' : 'network',
    })
  },
)
