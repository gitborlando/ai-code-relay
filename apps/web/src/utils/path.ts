// 从 VS Code 的 File: 引用中提取工作区内路径和可选行列号。
export const parseFileReference = (
  input: string,
  root = '',
): { path: string; line?: number; column?: number } => {
  let value = input
    .trim()
    .replace(/^File:\s*/i, '')
    .trim()
    .replace(/^["']|["']$/g, '')
  const location = value.match(/:(\d+)(?::(\d+))?$/)
  if (location) value = value.slice(0, location.index)
  value = value.replace(/\\/g, '/')
  const base = root.replace(/\\/g, '/').replace(/\/$/, '')
  if (/^(?:[A-Za-z]:\/|\/)/.test(value)) {
    if (
      !base ||
      (value.toLowerCase() !== base.toLowerCase() &&
        !value.toLowerCase().startsWith(base.toLowerCase() + '/'))
    )
      throw new Error('路径不在当前工作区')
    value = value.slice(base.length).replace(/^\//, '')
  }
  const parts = value.split('/').filter((part) => part && part !== '.')
  if (!parts.length || parts.includes('..') || value.includes('\0'))
    throw new Error('无效文件路径')
  return {
    path: parts.join('/'),
    ...(location
      ? {
          line: Number(location[1]),
          ...(location[2] ? { column: Number(location[2]) } : {}),
        }
      : {}),
  }
}
