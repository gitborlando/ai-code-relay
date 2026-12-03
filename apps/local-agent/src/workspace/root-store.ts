import {
  AppError,
  PutRootsRequestSchema,
  type GetRootsResponse,
  type LocalRoot,
  type PutRootsRequest,
} from '@code/contracts'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { WriteQueue } from '../fs/write-queue.js'
import { PathGuard, systemCode } from '../security/path-guard.js'

// 集中定义默认本机配置目录。
export const configDirectory = path.join(homedir(), '.code-relay')

// 首次启动时迁移已有的本机令牌和目录绑定。
export async function migrateConfigDirectory(directory = configDirectory) {
  const legacy = path.join(path.dirname(directory), '.council-relay')
  const stat = (file: string) =>
    lstat(file).catch((error: unknown) => {
      if (systemCode(error) !== 'ENOENT') throw error
    })
  if (await stat(directory)) return
  const previous = await stat(legacy)
  if (!previous) return
  if (!previous.isDirectory())
    throw new AppError('VALIDATION_ERROR', '旧版代理配置路径必须是普通目录')
  await rename(legacy, directory).catch(async (error: unknown) => {
    if (!(await stat(directory))?.isDirectory()) throw error
  })
}

// 通过共享根目录契约验证磁盘格式。
const storedRoots = z.array(PutRootsRequestSchema)

// 管理跨进程重启的根目录绑定，并原子持久化更新。
export class RootStore {
  // 以工作区标识索引本机目录绑定。
  private workspaces = new Map<string, LocalRoot[]>()

  // 串行保存整个文件，避免并行更新覆盖其他工作区。
  private readonly saves = new WriteQueue()

  // 支持在启动时注入配置文件位置。
  constructor(private readonly file = path.join(configDirectory, 'roots.json')) {}

  // 加载配置，不存在时从空的根目录集合开始。
  async load(): Promise<void> {
    const text = await readFile(this.file, 'utf8').catch((error: unknown) => {
      if (systemCode(error) === 'ENOENT') return undefined
      throw error
    })
    if (text === undefined) return
    const loaded = storedRoots.safeParse(JSON.parse(text))
    if (!loaded.success) throw new AppError('VALIDATION_ERROR', '根目录配置文件无效')
    this.workspaces = new Map(
      loaded.data.map(({ workspaceId, roots }) => [workspaceId, roots]),
    )
  }

  // 返回指定工作区或全部工作区的绑定。
  getRoots(workspaceId?: string): GetRootsResponse {
    if (workspaceId !== undefined)
      return { workspaceId, roots: this.workspaces.get(workspaceId) ?? [] }
    return {
      workspaces: Array.from(this.workspaces, ([id, roots]) => ({
        workspaceId: id,
        roots,
      })),
    }
  }

  // 在已绑定的工作区内取得根路径守卫。
  guard(workspaceId: string, rootId: string): PathGuard {
    const root = this.workspaces.get(workspaceId)?.find(({ id }) => id === rootId)
    if (!root) throw new AppError('ROOT_NOT_FOUND', '工作区中不存在该根目录绑定')
    return new PathGuard(root.absolutePath)
  }

  // 验证并持久化绑定，磁盘更新成功后再发布内存状态。
  async setRoots({ workspaceId, roots }: PutRootsRequest): Promise<PutRootsRequest> {
    return this.saves.run('roots', async () => {
      if (new Set(roots.map(({ id }) => id)).size !== roots.length) {
        throw new AppError('VALIDATION_ERROR', '根目录标识重复')
      }
      const normalized: LocalRoot[] = []
      for (const root of roots)
        normalized.push({
          ...root,
          absolutePath: await PathGuard.validateRoot(root.absolutePath),
        })
      const next = new Map(this.workspaces).set(workspaceId, normalized)
      const dir = path.dirname(this.file)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const temporary = path.join(dir, '.tmp-' + randomUUID())
      try {
        await writeFile(
          temporary,
          JSON.stringify(
            Array.from(next, ([id, roots]) => ({ workspaceId: id, roots })),
          ),
          { flag: 'wx', mode: 0o600 },
        )
        await rename(temporary, this.file)
      } finally {
        await unlink(temporary).catch((error: unknown) => {
          if (systemCode(error) !== 'ENOENT') throw error
        })
      }
      this.workspaces = next
      return { workspaceId, roots: normalized }
    })
  }
}
