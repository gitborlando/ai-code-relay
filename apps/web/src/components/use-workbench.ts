import { applySnapshot, getSnapshot } from 'mobx-keystone'
import { useEffect, useMemo, useState } from 'react'
import type { Column, ImageAttachment } from '../models/types'
import { uploadImage } from '../services/image-service'
import { WorkbenchService } from '../services/workbench-service'
import { LocalAgent, type LocalRoot } from '../services/local-agent'
import { WorkflowService } from '../services/workflow'
import { SyncService } from '../services/sync'
import { pullWorkbench } from '../services/workbench-sync'
const stateKey = 'council-workbench-v2'
const rootsKey = 'council-local-roots'
const createService = () => {
  const service = new WorkbenchService()
  try {
    const snapshot = localStorage.getItem(stateKey)
    if (snapshot) applySnapshot(service.data, JSON.parse(snapshot))
    const roots = JSON.parse(localStorage.getItem(rootsKey) || '{}') as Record<
      string,
      LocalRoot[] | string
    >
    for (const w of service.data.workspaces) {
      const value = roots[w.id]
      if (typeof value === 'string')
        service.setRoots(w.id, [
          {
            id: crypto.randomUUID(),
            label: value.split(/[\\/]/).filter(Boolean).pop() || value,
            absolutePath: value,
          },
        ])
      else if (Array.isArray(value)) service.setRoots(w.id, value)
    }
  } catch {
    /* 本地数据损坏时仍可打开工作台。 */
  }
  return service
}
export const useWorkbench = () => {
  const [service] = useState(createService)
  const data = service.data
  const [, refresh] = useState(0)
  const [workspaceId, setWorkspaceId] = useState(() => data.workspaces[0]?.id || '')
  const workspace = data.workspaces.find((w) => w.id === workspaceId)
  const [taskId, setTaskId] = useState('')
  const task = workspace?.tasks.find((t) => t.id === taskId)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [name, setName] = useState('')
  const [root, setRoot] = useState('')
  const [requirement, setRequirement] = useState('')
  const [taskName, setTaskName] = useState('')
  const [instruction, setInstruction] = useState('')
  const [reference, setReference] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [models, setModels] = useState<string[]>([])
  const [modelError, setModelError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/ai/models', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('模型列表请求失败：' + response.status)
        const result = (await response.json()) as { data?: { id?: unknown }[] }
        if (!Array.isArray(result.data)) throw new Error('模型列表格式错误')
        setModels(
          result.data.flatMap((item) =>
            typeof item.id === 'string' ? [item.id] : [],
          ),
        )
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setModelError(e instanceof Error ? e.message : String(e))
      })
    return () => controller.abort()
  }, [])
  const [activity, setActivity] = useState<
    Record<string, Partial<Record<Column, { read: string[]; write: string[] }>>>
  >({})
  const [stream, setStream] = useState<Partial<Record<Column, string>>>({})
  const [drafts, setDrafts] = useState<Partial<Record<Column, string>>>({})
  const [noteId, setNoteId] = useState('')
  const [question, setQuestion] = useState('')
  useEffect(
    () =>
      service.subscribe(() => {
        localStorage.setItem(stateKey, JSON.stringify(getSnapshot(data)))
        refresh((value) => value + 1)
      }),
    [service, data],
  )
  const agent = useMemo(() => new LocalAgent(), [])
  const sync = useMemo(() => new SyncService(), [])
  useEffect(() => {
    if (localStorage.getItem(stateKey)) return
    let live = true
    pullWorkbench(data, sync)
      .then((found) => {
        if (live && found) {
          localStorage.setItem(stateKey, JSON.stringify(getSnapshot(data)))
          setWorkspaceId(data.workspaces[0]?.id || '')
          refresh((value) => value + 1)
        }
      })
      .catch((e) => {
        if (live)
          setError('启动恢复失败：' + (e instanceof Error ? e.message : String(e)))
      })
    return () => {
      live = false
    }
  }, [data, sync])
  const workflow = useMemo(
    () =>
      new WorkflowService(service, {
        agent,
        onToolActivity: (id, column, name, args) => {
          if (
            (name !== 'read_file' && name !== 'write_file') ||
            typeof args.rootId !== 'string' ||
            typeof args.relativePath !== 'string'
          )
            return

          const kind = name === 'read_file' ? 'read' : 'write'
          const path = JSON.stringify([args.rootId, args.relativePath])
          setActivity((current) => {
            const columns = current[id] ?? {}
            const files = columns[column] ?? { read: [], write: [] }
            if (files[kind].includes(path)) return current

            return {
              ...current,
              [id]: {
                ...columns,
                [column]: { ...files, [kind]: [...files[kind], path] },
              },
            }
          })
        },
        onText: (id, column, text) => {
          if (id === taskId)
            setStream((current) => ({
              ...current,
              [column]: (current[column] || '') + text,
            }))
        },
      }),
    [service, agent, taskId],
  )
  const run = async (action: () => Promise<void>) => {
    if (busy) return

    setBusy(true)
    setError('')
    setStream({})
    setActivity((current) => ({ ...current, [taskId]: {} }))
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setStream({})
    }
  }
  const uploadImages = async (files: File[]) => {
    await run(async () => {
      for (const file of files) {
        const image = await uploadImage(file, sync)
        setImages((current) => [...current, image])
      }
    })
  }
  const saveRoots = (workspaceId: string, roots: LocalRoot[]) => {
    service.setRoots(workspaceId, roots)
    const saved = JSON.parse(localStorage.getItem(rootsKey) || '{}') as Record<
      string,
      LocalRoot[] | string
    >
    saved[workspaceId] = roots
    localStorage.setItem(rootsKey, JSON.stringify(saved))
    refresh((v) => v + 1)
  }
  const bind = () => {
    if (!workspace || !root.trim()) {
      setError('请填写本机根目录')
      return
    }
    const path = root.trim()
    const roots = service.roots(workspace.id)
    if (roots.some((item) => item.absolutePath === path)) {
      setError('该目录已绑定')
      return
    }
    saveRoots(workspace.id, [
      ...roots,
      {
        id: crypto.randomUUID(),
        label: path.split(/[\\/]/).filter(Boolean).pop() || path,
        absolutePath: path,
      },
    ])
    setRoot('')
    setError('')
  }
  const localRoot = () => {
    if (!workspace) return ''

    return (
      service
        .roots(workspace.id)
        .map((item) => item.absolutePath)
        .join('、') || '未绑定本机目录'
    )
  }
  return {
    service,
    data,
    workspaceId,
    setWorkspaceId,
    workspace,
    taskId,
    setTaskId,
    task,
    settingsOpen,
    setSettingsOpen,
    name,
    setName,
    root,
    setRoot,
    requirement,
    setRequirement,
    taskName,
    setTaskName,
    instruction,
    setInstruction,
    reference,
    setReference,
    images,
    setImages,
    models,
    modelError,
    busy,
    error,
    setError,
    stream,
    activity,
    drafts,
    setDrafts,
    noteId,
    setNoteId,
    question,
    setQuestion,
    agent,
    sync,
    workflow,
    run,
    uploadImages,
    saveRoots,
    bind,
    localRoot,
  }
}
