import type { ToolDefinition } from '../models/types'

export interface LocalRoot {
  id: string
  label: string
  absolutePath: string
}

export class LocalAgent {
  constructor(
    private baseUrl = 'http://127.0.0.1:3721',
    private fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
    private workspaceId = '',
  ) {}

  private request = async (
    method: string,
    endpoint: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const fetcher = this.fetcher
    const response = await fetcher(this.baseUrl.replace(/\/$/, '') + endpoint, {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
      signal,
    })
    if (!response.ok)
      throw new Error(
        '本机代理请求失败：' + response.status + ' ' + (await response.text()),
      )
    return response.json()
  }

  forWorkspace = (workspaceId: string): LocalAgent =>
    new LocalAgent(this.baseUrl, this.fetcher, workspaceId)
  getRoots = async (
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<LocalRoot[]> => {
    const result = (await this.request(
      'GET',
      '/roots?workspaceId=' + encodeURIComponent(workspaceId),
      undefined,
      signal,
    )) as { roots: LocalRoot[] }
    return result.roots
  }
  putRoots = async (
    workspaceId: string,
    roots: LocalRoot[],
    signal?: AbortSignal,
  ): Promise<LocalRoot[]> => {
    const result = (await this.request(
      'PUT',
      '/roots',
      { workspaceId, roots },
      signal,
    )) as { roots: LocalRoot[] }
    return result.roots
  }
  diff = async (rootId: string, signal?: AbortSignal): Promise<string> => {
    if (!this.workspaceId) throw new Error('未指定工作区')
    const result = (await this.request(
      'POST',
      '/fs/task-diff',
      { workspaceId: this.workspaceId, rootId, relativePath: '.' },
      signal,
    )) as { diff: string }
    return result.diff
  }
  call = async (
    name: string,
    args: Record<string, unknown>,
    writable: boolean,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    if (!this.workspaceId || typeof args.rootId !== 'string' || !args.rootId)
      throw new Error('请指定工作区根目录')
    const body = {
      workspaceId: this.workspaceId,
      rootId: args.rootId,
      relativePath: args.relativePath || '.',
    }
    if (name === 'list_dir')
      return this.request('POST', '/fs/list_dir', body, signal)
    if (name === 'read_file')
      return this.request('POST', '/fs/read_file', body, signal)
    if (name === 'search_text')
      return this.request(
        'POST',
        '/fs/search_text',
        { ...body, query: args.query },
        signal,
      )
    if (name === 'write_file' && writable) {
      // 写入前重新读取磁盘；404 表示新建文件。
      try {
        await this.request('POST', '/fs/read_file', body, signal)
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('失败：404 '))
          throw error
      }
      return this.request(
        'POST',
        '/fs/write_file',
        { ...body, content: args.content },
        signal,
      )
    }
    throw new Error('该角色无权调用工具：' + name)
  }
}
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
export const toolsFor = (writable: boolean): ToolDefinition[] => {
  const text = { type: 'string' }
  const path = { rootId: text, relativePath: text }
  const tools: ToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'list_dir',
        description: '列出指定根目录下的目录',
        parameters: object(path, ['rootId']),
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: '读取指定根目录下的文件',
        parameters: object(path, ['rootId', 'relativePath']),
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_text',
        description: '搜索指定根目录下的文件',
        parameters: object({ ...path, query: text }, ['rootId', 'query']),
      },
    },
  ]
  if (writable)
    tools.push({
      type: 'function',
      function: {
        name: 'write_file',
        description: '写入指定根目录下的文件',
        parameters: object({ ...path, content: text }, [
          'rootId',
          'relativePath',
          'content',
        ]),
      },
    })
  return tools
}
