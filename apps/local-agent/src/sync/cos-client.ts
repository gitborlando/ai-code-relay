import { AppError } from '@code/contracts'
import { createHash, createHmac } from 'node:crypto'

// COS 对象上传使用的媒体类型和条件头。
type PutOptions = {
  contentType: string
  ifMatch?: string
  ifNoneMatch?: string
  forbidOverwrite?: boolean
  signal?: AbortSignal
}

// 读取本机环境并校验存储桶域名和对象前缀。
function readConfig(env: NodeJS.ProcessEnv) {
  const secretId = env.COS_SECRET_ID?.trim()
  const secretKey = env.COS_SECRET_KEY?.trim()
  const bucket = env.COS_BUCKET?.trim()
  const region = env.COS_REGION?.trim()
  if (!secretId || !secretKey || !bucket || !region)
    throw new AppError('INTERNAL_ERROR', '未配置腾讯云 COS 环境变量', undefined, 503)
  const prefix = (env.COS_PREFIX ?? 'code-relay/').trim().replace(/\/+$/, '')
  if (
    !/^[a-z0-9-]+-\d+$/i.test(bucket) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(region) ||
    !/^[a-z0-9_-]+$/i.test(secretId) ||
    /[\\\u0000-\u001f\u007f]/.test(prefix) ||
    (prefix &&
      prefix.split('/').some((part) => !part || part === '.' || part === '..'))
  )
    throw new AppError('VALIDATION_ERROR', '腾讯云 COS 配置格式无效', undefined, 503)
  return {
    secretId,
    secretKey,
    host: bucket + '.cos.' + region + '.myqcloud.com',
    prefix: prefix ? prefix + '/' : '',
  }
}

// 使用 COS 签名约定的 UTF-8 百分号编码。
function encode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  )
}

// 计算 COS V5 签名规定的小写十六进制 HMAC。
function hmac(key: string, value: string) {
  return createHmac('sha1', key).update(value).digest('hex')
}

// 将方法、对象路径和请求头绑定到短期 V5 签名。
function authorization(
  config: ReturnType<typeof readConfig>,
  method: string,
  pathname: string,
  headers: Headers,
) {
  const now = Math.floor(Date.now() / 1000)
  const keyTime = `${now - 30};${now + 300}`
  const names = [...headers.keys()].sort()
  const values = names.map(
    (name) => `${encode(name)}=${encode(headers.get(name) ?? '')}`,
  )
  const httpString = `${method.toLowerCase()}\n${pathname}\n\n${values.join('&')}\n`
  const hash = createHash('sha1').update(httpString).digest('hex')
  const signature = hmac(
    hmac(config.secretKey, keyTime),
    `sha1\n${keyTime}\n${hash}\n`,
  )
  return [
    'q-sign-algorithm=sha1',
    'q-ak=' + config.secretId,
    'q-sign-time=' + keyTime,
    'q-key-time=' + keyTime,
    'q-header-list=' + names.join(';'),
    'q-url-param-list=',
    'q-signature=' + signature,
  ].join('&')
}

// 使用 Node 原生请求访问私有 COS 对象并保留 ETag 与响应流。
export class CosClient {
  // 连接配置仅保存在本机代理进程中。
  private readonly config = readConfig(process.env)

  // 读取对象内容及其元数据。
  getObject(key: string, signal?: AbortSignal) {
    return this.request('GET', key, new Headers(), signal)
  }

  // 读取对象元数据以判断是否存在或获取当前版本。
  headObject(key: string, signal?: AbortSignal) {
    return this.request('HEAD', key, new Headers(), signal)
  }

  // 上传原始字节并传递调用者提供的写入前置条件。
  putObject(key: string, body: Uint8Array<ArrayBuffer>, options: PutOptions) {
    const headers = new Headers({ 'Content-Type': options.contentType })
    if (options.ifMatch) headers.set('If-Match', options.ifMatch)
    if (options.ifNoneMatch) headers.set('If-None-Match', options.ifNoneMatch)
    if (options.forbidOverwrite) headers.set('x-cos-forbid-overwrite', 'true')
    return this.request('PUT', key, headers, options.signal, body)
  }

  // 请求固定的 COS 域名，避免将签名发往重定向地址。
  private async request(
    method: 'GET' | 'HEAD' | 'PUT',
    key: string,
    headers: Headers,
    signal?: AbortSignal,
    body?: Uint8Array<ArrayBuffer>,
  ) {
    const { host, prefix } = this.config
    const pathname = '/' + prefix + key
    const url = `https://${host}${pathname.split('/').map(encode).join('/')}`
    headers.set('Host', host)
    headers.set(
      'Authorization',
      authorization(this.config, method, pathname, headers),
    )
    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers,
        signal,
        body,
        redirect: 'error',
      })
    } catch {
      if (signal?.aborted) throw new AppError('ABORTED', 'COS 请求已取消')
      throw new AppError('INTERNAL_ERROR', '无法连接腾讯云 COS', undefined, 502)
    }
    if (response.ok) return response

    // 云端错误响应不包含在返回浏览器的错误详情中。
    void response.body?.cancel().catch(() => {})
    const { status } = response
    if (status === 404) throw new AppError('NOT_FOUND', 'COS 对象不存在')
    if (status === 412 || (status === 409 && headers.has('x-cos-forbid-overwrite')))
      throw new AppError('SYNC_CONFLICT', 'COS 对象版本已变化', undefined, 412)
    throw new AppError('INTERNAL_ERROR', '腾讯云 COS 请求失败', { status }, 502)
  }
}
