import { AppError } from '@code/contracts'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'

// 从系统错误中提取稳定的错误码。
export function systemCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

// 按系统路径语义比较规范路径。
export function samePath(left: string, right: string): boolean {
  return path.relative(left, right) === ''
}

// 对根目录、相对路径以及沿途的每一级文件系统节点实施沙箱规则。
export class PathGuard {
  // 绑定已经注册的规范根路径。
  constructor(readonly root: string) {}

  // 拦截版本库、依赖目录、配对数据、凭据和内部临时文件。
  static isSensitivePath(value: string): boolean {
    return value
      .split(/[\\/]/)
      .some(
        (part) =>
          /^(?:node_modules|\.git|\.(?:code|council)-relay|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519)$/i.test(
            part,
          ) ||
          /^(?:\.env|credentials|secret|\.tmp-)/i.test(part) ||
          /\.(?:pem|key|p12|pfx)$/i.test(part),
      )
  }

  // 排除会被 Windows 重解释的名称和跨平台不明确的表示。
  static checkSegment(segment: string): void {
    if (
      segment === '..' ||
      /[:\u0000-\u001f<>"|?*]/.test(segment) ||
      /[. ]$/.test(segment) ||
      /~\d/i.test(segment) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(
        segment,
      )
    ) {
      throw new AppError('PATH_OUTSIDE_ROOT', '路径包含不安全的名称')
    }
    if (PathGuard.isSensitivePath(segment)) {
      throw new AppError('SENSITIVE_PATH_FORBIDDEN', '禁止访问敏感路径')
    }
  }

  // 校验根目录及其所有祖先，拒绝重解析为其他位置的根路径。
  static async validateRoot(value: string): Promise<string> {
    if (
      !path.isAbsolute(value) ||
      value.includes('\u0000') ||
      /^[/\\]{2}[?.][/\\]/.test(value)
    ) {
      throw new AppError('PATH_OUTSIDE_ROOT', '根目录必须是有效的本机绝对路径')
    }
    const { root } = path.parse(value)
    const parts = value
      .slice(root.length)
      .split(path.sep === '\\' ? /[\\/]/ : /\//)
      .filter(Boolean)
    if (!parts.length) throw new AppError('PATH_OUTSIDE_ROOT', '不能绑定整个磁盘')
    let current = root
    for (const part of parts) {
      PathGuard.checkSegment(part)
      current = path.join(current, part)
      const stat = await lstat(current).catch((error: unknown) => {
        // 将失效的根绑定转换为稳定的错误码。
        if (systemCode(error) === 'ENOENT' || systemCode(error) === 'ENOTDIR') {
          throw new AppError('ROOT_NOT_FOUND', '工作区根目录不存在')
        }
        throw error
      })
      if (stat.isSymbolicLink())
        throw new AppError('SYMLINK_FORBIDDEN', '禁止绑定符号链接')
      if (!stat.isDirectory())
        throw new AppError('ROOT_NOT_FOUND', '工作区根路径必须是目录')
    }
    const canonical = await realpath(current)
    if (!samePath(canonical, current))
      throw new AppError('PATH_OUTSIDE_ROOT', '根目录解析到了其他路径')
    return canonical
  }

  // 规范化相对路径并阻止绝对路径和上级穿越。
  relative(value = '.'): string {
    if (/^[/\\]|^[a-z]:/i.test(value) || value.includes('\u0000')) {
      throw new AppError('PATH_OUTSIDE_ROOT', '只允许根目录内的相对路径')
    }
    const parts = value.split(/[\\/]/).filter((part) => part !== '' && part !== '.')
    for (const part of parts) PathGuard.checkSegment(part)
    return parts.join('/') || '.'
  }

  // 逐级检查路径，可在安全位置创建缺失的父目录。
  async resolve(
    value?: string,
    options: { missing?: boolean; parents?: boolean } = {},
  ) {
    const relative = this.relative(value)
    const canonical = await PathGuard.validateRoot(this.root)
    let absolute = this.root
    if (!samePath(canonical, absolute))
      throw new AppError('PATH_OUTSIDE_ROOT', '根目录位置已变化')
    if (relative === '.') return { relative, absolute, stat: await lstat(absolute) }
    const parts = relative.split('/')
    let stat
    for (const [index, part] of parts.entries()) {
      absolute = path.join(absolute, part)
      const last = index === parts.length - 1
      stat = await lstat(absolute).catch((error: unknown) => {
        // 只有明确不存在的节点才允许进入创建分支。
        if (systemCode(error) === 'ENOENT') return undefined
        throw error
      })
      if (!stat && !last && options.parents) {
        // 逐层建目录后重新检查，处理另一个进程同时创建节点的情况。
        await mkdir(absolute).catch((error: unknown) => {
          if (systemCode(error) !== 'EEXIST') throw error
        })
        stat = await lstat(absolute)
      }
      if (!stat) {
        if (options.missing)
          return {
            relative,
            absolute: path.join(this.root, relative),
            stat: undefined,
          }
        throw new AppError('NOT_FOUND', '路径不存在')
      }
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink !== 1)) {
        throw new AppError('SYMLINK_FORBIDDEN', '禁止访问符号链接或硬链接文件')
      }
      if (
        (!last && !stat.isDirectory()) ||
        (!stat.isDirectory() && !stat.isFile())
      ) {
        throw new AppError(
          'PATH_OUTSIDE_ROOT',
          '路径包含非普通文件系统节点或无效的父目录',
        )
      }
      if (!samePath(await realpath(absolute), absolute)) {
        throw new AppError('PATH_OUTSIDE_ROOT', '路径解析到了其他位置')
      }
    }
    return { relative, absolute, stat }
  }
}

// 判断目录遍历中可安全跳过的节点错误。
export function isBlockedPath(error: unknown): boolean {
  return (
    AppError.isAppError(error) &&
    (error.code === 'PATH_OUTSIDE_ROOT' ||
      error.code === 'SYMLINK_FORBIDDEN' ||
      error.code === 'SENSITIVE_PATH_FORBIDDEN' ||
      error.code === 'NOT_FOUND')
  )
}
