import {
  CURRENT_SCHEMA_VERSION,
  type Settings,
  type Task,
  type WorkbenchSnapshot,
  type Workspace,
} from '@code/contracts'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

// 把工作区元数据和任务正文分表存放。
export type WorkspaceRow = Omit<Workspace, 'tasks'> & { taskIds: string[] }

// 描述本次刷盘需要新增、更新或删除的聚合。
export interface StorageChanges {
  schemaVersion?: number
  settings?: Settings
  workspaces: Map<string, WorkspaceRow | null>
  tasks: Map<string, Task | null>
}

// 定义可替换的持久化接口。
export interface StorageAdapter {
  load(): Promise<unknown>
  write(changes: StorageChanges): Promise<void>
  getMeta(key: string): Promise<unknown>
  setMeta(key: string, value: unknown): Promise<void>
}

// IndexedDB 中各表的键与值。
interface WorkbenchDatabase extends DBSchema {
  meta: { key: string; value: unknown }
  settings: { key: 'global'; value: Settings }
  workspaces: { key: string; value: WorkspaceRow }
  tasks: { key: string; value: Task }
}

// 将同一浏览器来源下的旧数据库复制到新名称，保留旧库和同步基准。
async function migrateLegacyDatabase(database: IDBPDatabase<WorkbenchDatabase>) {
  if ((await database.get('meta', 'schemaVersion')) !== undefined) return

  let missing = false
  const legacy = await openDB<WorkbenchDatabase>('council-workbench-db', undefined, {
    upgrade(_database, _oldVersion, _newVersion, transaction) {
      missing = true
      void transaction.done.catch(() => {})
      transaction.abort()
    },
  }).catch((error: unknown) => {
    if (!missing) throw error
  })
  if (!legacy) return

  const stores = ['meta', 'settings', 'workspaces', 'tasks'] as const
  try {
    const source = legacy.transaction(stores, 'readonly')
    const entries = await Promise.all(
      stores.map(async (name) => {
        const store = source.objectStore(name)
        const [keys, values] = await Promise.all([
          store.getAllKeys(),
          store.getAll(),
        ])
        return { name, keys, values }
      }),
    )
    await source.done

    const target = database.transaction(stores, 'readwrite')
    // 再检查一次目标，避免两个标签页同时启动时覆盖数据。
    if ((await target.objectStore('meta').get('schemaVersion')) === undefined) {
      const writes = entries.flatMap(({ name, keys, values }) => {
        const store = target.objectStore(name)
        return keys.map((key, index) => store.put(values[index], key))
      })
      await Promise.all([...writes, target.done])
    } else await target.done
  } finally {
    legacy.close()
  }
}

// 按聚合读取和写入 IndexedDB。
export class IdbStore implements StorageAdapter {
  // 建立四个对象表并等待同源旧库迁移。
  private readonly database = openDB<WorkbenchDatabase>('code-workbench-db', 1, {
    upgrade(db) {
      db.createObjectStore('meta')
      db.createObjectStore('settings')
      db.createObjectStore('workspaces')
      db.createObjectStore('tasks')
    },
  }).then(async (database) => {
    await migrateLegacyDatabase(database)
    return database
  })

  // 从同一个读取事务还原快照所有聚合。
  async load() {
    const db = await this.database
    const tx = db.transaction(
      ['meta', 'settings', 'workspaces', 'tasks'],
      'readonly',
    )
    const [schemaVersion, settings, workspaces, tasks] = await Promise.all([
      tx.objectStore('meta').get('schemaVersion'),
      tx.objectStore('settings').get('global'),
      tx.objectStore('workspaces').getAll(),
      tx.objectStore('tasks').getAll(),
    ])
    await tx.done
    if (
      schemaVersion === undefined &&
      settings === undefined &&
      !workspaces.length &&
      !tasks.length
    )
      return undefined
    const taskById = new Map(tasks.map((task) => [task.id, task]))
    return {
      schemaVersion,
      settings,
      workspaces: workspaces.map(({ taskIds, ...workspace }) => ({
        ...workspace,
        // 已丢失的任务记录不阻断工作区水合。
        tasks: taskIds
          .map((id) => taskById.get(id))
          .filter((task) => task !== undefined),
      })),
    }
  }

  // 在同一个事务提交本批脏聚合。
  async write(changes: StorageChanges) {
    const db = await this.database
    const tx = db.transaction(
      ['meta', 'settings', 'workspaces', 'tasks'],
      'readwrite',
    )
    const writes: Promise<unknown>[] = []
    if (changes.schemaVersion !== undefined)
      writes.push(tx.objectStore('meta').put(changes.schemaVersion, 'schemaVersion'))
    if (changes.settings)
      writes.push(tx.objectStore('settings').put(changes.settings, 'global'))
    const workspaces = tx.objectStore('workspaces')
    for (const [id, row] of changes.workspaces)
      writes.push(row ? workspaces.put(row, id) : workspaces.delete(id))
    const tasks = tx.objectStore('tasks')
    for (const [id, row] of changes.tasks)
      writes.push(row ? tasks.put(row, id) : tasks.delete(id))
    await Promise.all([...writes, tx.done])
  }

  // 读取一条同步元数据。
  async getMeta(key: string) {
    return (await this.database).get('meta', key)
  }

  // 保存一条同步元数据。
  async setMeta(key: string, value: unknown) {
    await (await this.database).put('meta', value, key)
  }
}

// 为首次初始化或迁移构建完整的单事务写操作。
export function initializeStorage(snapshot: WorkbenchSnapshot): StorageChanges {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings: snapshot.settings,
    workspaces: new Map(
      snapshot.workspaces.map(({ tasks, ...workspace }) => [
        workspace.id,
        { ...workspace, taskIds: tasks.map(({ id }) => id) },
      ]),
    ),
    tasks: new Map(
      snapshot.workspaces.flatMap(({ tasks }) =>
        tasks.map((task) => [task.id, task]),
      ),
    ),
  }
}
