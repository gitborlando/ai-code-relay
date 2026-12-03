import { css } from '@emotion/react'
import { AppError, type LocalRoot } from '@code/contracts'
import { FolderOpen } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useContainer } from '../../app/context'
import { Button, Card, Dialog, Input } from '../../ui'
import { actionIconStyle } from '../../ui/button'

// 按工作区打开根目录编辑器，关闭时释放本次编辑草稿。
export const RootsEditor = observer(function RootsEditor({
  workspaceId,
}: {
  workspaceId: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type='button'
        css={actionIconStyle}
        aria-label='工作区文件夹'
        title='工作区文件夹'
        aria-haspopup='dialog'
        onClick={() => setOpen(true)}>
        <FolderOpen size={17} aria-hidden='true' />
      </button>
      {open && (
        <RootsDialog workspaceId={workspaceId} onClose={() => setOpen(false)} />
      )}
    </>
  )
})

// 只使用本机代理读取、保存和导入根目录，以代理返回值刷新草稿。
const RootsDialog = observer(function RootsDialog({
  workspaceId,
  onClose,
}: {
  workspaceId: string
  onClose(): void
}) {
  const { commands, runs, connections } = useContainer()
  const { agentUrl, agentToken } = connections.values
  const [roots, setRoots] = useState<LocalRoot[]>()
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<'pick' | 'save'>()
  const [manualEntry, setManualEntry] = useState(false)
  const pickerRequest = useRef<AbortController | undefined>(undefined)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const running = runs.isWorkspaceRunning(workspaceId)

  // 切换代理或关闭窗口会取消读取，避免把旧地址的结果当作新地址的草稿。
  useEffect(() => {
    const request = new AbortController()
    setRoots(undefined)
    setDirty(false)
    setLoadFailed(false)
    setManualEntry(false)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
    void commands
      .perform(() => commands.roots(workspaceId, signal))
      .then((result) => {
        if (request.signal.aborted) return
        setRoots(result)
        setLoadFailed(result === undefined)
      })
    return () => {
      request.abort()
      pickerRequest.current?.abort()
    }
  }, [agentUrl, agentToken, attempt, commands, workspaceId])

  // 编辑期间保留代理分配的根目录 ID，新项在加入草稿时生成 ID。
  function edit(next: LocalRoot[]) {
    setRoots(next)
    setDirty(true)
  }

  // 选择结果只加入草稿，取消选择时不更新列表。
  async function chooseFolders() {
    if (pickerRequest.current || !roots) return
    const request = new AbortController()
    pickerRequest.current = request
    setBusy('pick')
    try {
      const selected = await commands.perform(async () => {
        try {
          return await commands.pickFolders(workspaceId, request.signal)
        } catch (error) {
          if (request.signal.aborted) return
          if (
            AppError.isAppError(error) &&
            error.code === 'DIRECTORY_PICKER_UNAVAILABLE'
          ) {
            setManualEntry(true)
          }
          throw error
        }
      })
      if (request.signal.aborted || !selected?.length) return
      const existing = new Set(roots.map(({ absolutePath }) => absolutePath))
      const additions = selected.filter(
        ({ absolutePath }) => !existing.has(absolutePath),
      )
      if (additions.length) edit([...roots, ...additions])
    } finally {
      pickerRequest.current = undefined
      setBusy(undefined)
    }
  }

  // 持久化后以代理的规范化结果替换草稿，失败时保留当前编辑内容。
  async function update(job: () => Promise<LocalRoot[]>) {
    setBusy('save')
    try {
      const result = await commands.perform(job)
      if (!result) return
      setRoots(result)
      setDirty(false)
    } finally {
      setBusy(undefined)
    }
  }

  const canSave =
    roots !== undefined &&
    dirty &&
    !busy &&
    !running &&
    roots.every((root) => root.absolutePath.trim())

  // 允许保存空列表以解除最后一个目录绑定。
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || !roots) return
    void update(() =>
      commands.saveRoots(
        workspaceId,
        roots.map((root) => ({
          ...root,
          label: root.label.trim(),
          absolutePath: root.absolutePath.trim(),
        })),
      ),
    )
  }

  return (
    <Dialog
      title='工作区文件夹'
      description='可以添加多个文件夹，保存后当前工作区可访问这些文件夹中的文件。'
      open
      wide
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}>
      {roots === undefined ? (
        loadFailed ? (
          <div css={loadErrorStyle}>
            <span role='alert'>无法读取文件夹，请检查本机代理连接。</span>
            <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : (
          <p role='status'>正在读取文件夹…</p>
        )
      ) : (
        <form onSubmit={save} css={rootsFormStyle}>
          {running && (
            <p role='status' css={statusStyle}>
              工作区正在运行，结束后可修改目录。
            </p>
          )}
          {roots.length === 0 && <p css={statusStyle}>尚未添加文件夹。</p>}
          {roots.map((root, index) => (
            <Card key={root.id} css={rootCardStyle}>
              <label>
                目录 {index + 1} 的名称
                <Input
                  value={root.label}
                  disabled={Boolean(busy) || running}
                  onChange={(event) =>
                    edit(
                      roots.map((item) =>
                        item.id === root.id
                          ? { ...item, label: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              {manualEntry ? (
                <label>
                  文件夹路径
                  <Input
                    value={root.absolutePath}
                    required
                    disabled={Boolean(busy) || running}
                    onChange={(event) =>
                      edit(
                        roots.map((item) =>
                          item.id === root.id
                            ? { ...item, absolutePath: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
              ) : (
                <span css={pathStyle}>{root.absolutePath}</span>
              )}
              <Button
                variant='danger'
                css={removeButtonStyle}
                aria-label={'移除目录 ' + (index + 1)}
                disabled={Boolean(busy) || running}
                onClick={() => edit(roots.filter((item) => item.id !== root.id))}>
                移除
              </Button>
            </Card>
          ))}
          <div css={fileActionsStyle}>
            <Button
              disabled={Boolean(busy) || running}
              onClick={() => void chooseFolders()}>
              选择文件夹…
            </Button>
            {manualEntry && (
              <Button
                disabled={Boolean(busy) || running}
                onClick={() =>
                  edit([
                    ...roots,
                    { id: crypto.randomUUID(), label: '', absolutePath: '' },
                  ])
                }>
                手动添加
              </Button>
            )}
            <Button
              disabled={dirty || Boolean(busy) || running}
              title={dirty ? '保存当前修改后可导入旧版目录' : undefined}
              onClick={() =>
                void update(() => commands.importLegacyRoots(workspaceId))
              }>
              导入旧版目录
            </Button>
            <Button type='submit' variant='primary' disabled={!canSave}>
              保存文件夹
            </Button>
          </div>
          {busy && (
            <p role='status' css={statusStyle}>
              {busy === 'pick' ? '请在系统弹窗中选择文件夹…' : '正在保存文件夹…'}
            </p>
          )}
        </form>
      )}
    </Dialog>
  )
})

const loadErrorStyle = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
`

const rootsFormStyle = css`
  display: grid;
  gap: 12px;
`

const statusStyle = css`
  margin: 0;
`

const rootCardStyle = css`
  display: grid;
  gap: 8px;
`

const pathStyle = css`
  overflow-wrap: anywhere;
`

const removeButtonStyle = css`
  justify-self: start;
`

const fileActionsStyle = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`
