import { css } from '@emotion/react'
import { observer } from 'mobx-react-lite'
import { useState, type FormEvent } from 'react'
import type { TaskModel, WorkspaceModel } from '../domain'
import { SettingsDialog } from '../features/settings/settings-dialog'
import { Sidebar } from '../features/sidebar/sidebar'
import { TaskCreateForm } from '../features/task/task-create-form'
import { TaskWorkspace } from '../features/task/task-workspace'
import { WorkspaceHeader } from '../features/workspace/workspace-header'
import { Button, Dialog, Input, useConfirmation } from '../ui'
import { useContainer } from './context'

// 将工作区和任务选择集中在外壳，内容区独立管理各自的草稿。
export const App = observer(function App() {
  const { workbench, runs, commands } = useContainer()
  const [selection, setSelection] = useState<{
    workspaceId: string
    taskId?: string
  }>()
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !matchMedia('(max-width: 800px)').matches,
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
  const [taskDialogWorkspaceId, setTaskDialogWorkspaceId] = useState<string>()
  const { confirm, confirmation } = useConfirmation()
  const workspace =
    (selection && workbench.findWorkspace(selection.workspaceId)) ??
    workbench.workspaces[0]
  const task =
    workspace && workspace.id === selection?.workspaceId && selection.taskId
      ? workspace.findTask(selection.taskId)
      : undefined

  function select(workspaceId: string, taskId?: string) {
    setSelection({ workspaceId, taskId })
    if (matchMedia('(max-width: 800px)').matches) setSidebarOpen(false)
  }

  function createTask(workspaceId: string) {
    if (task || workspace?.id !== workspaceId) setTaskDialogWorkspaceId(workspaceId)
    else select(workspaceId)
  }

  function taskCreated(taskId: string, workspaceId?: string) {
    const id = workspaceId ?? workspace?.id
    if (id) select(id, taskId)
  }

  // 记录发起删除时的目标，命令在确认后重新检查运行状态。
  async function removeWorkspace(target: WorkspaceModel) {
    if (runs.isWorkspaceRunning(target.id)) return
    if (
      !(await confirm({
        title: '删除工作区',
        description: `将删除「${target.name}」及其任务。此删除会在同步时应用到云端。`,
        confirmLabel: '删除工作区',
      }))
    )
      return
    await commands.perform(() => commands.removeWorkspace(target.id))
  }

  async function removeTask(target: WorkspaceModel, item: TaskModel) {
    if (runs.isTaskRunning(item.id)) return
    if (
      !(await confirm({
        title: '删除任务',
        description: `确定删除「${item.name}」及其协作记录？此操作无法撤销。`,
        confirmLabel: '删除任务',
      }))
    )
      return
    await commands.perform(() => commands.removeTask(target.id, item.id))
  }

  return (
    <div css={shellStyle}>
      {sidebarOpen && (
        <Sidebar
          workspaceId={workspace?.id}
          taskId={task?.id}
          onSelect={select}
          onCreateTask={createTask}
          onCollapse={() => setSidebarOpen(false)}
          onCreateWorkspace={() => setCreateWorkspaceOpen(true)}
          onRemoveWorkspace={removeWorkspace}
          onRemoveTask={removeTask}
          onSettings={() => setSettingsOpen(true)}
        />
      )}
      <div css={workbenchStyle}>
        <WorkspaceHeader
          workspace={workspace}
          task={task}
          sidebarOpen={sidebarOpen}
          onExpandSidebar={() => setSidebarOpen(true)}
          onCreateWorkspace={() => setCreateWorkspaceOpen(true)}
          onSelectWorkspace={select}
          onCreateTask={createTask}
          onRemoveWorkspace={removeWorkspace}
          onRemoveTask={removeTask}
          onSettings={() => setSettingsOpen(true)}
        />
        <main css={taskAreaStyle}>
          {workspace && task ? (
            <TaskWorkspace
              key={`${workspace.id}/${task.id}`}
              workspace={workspace}
              task={task}
            />
          ) : (
            <TaskCreateForm
              key={workspace?.id}
              workspaceId={workspace?.id}
              onCreated={taskCreated}
            />
          )}
        </main>
      </div>
      {createWorkspaceOpen && (
        <CreateWorkspaceDialog
          onClose={() => setCreateWorkspaceOpen(false)}
          onCreated={select}
        />
      )}
      {taskDialogWorkspaceId && workbench.findWorkspace(taskDialogWorkspaceId) && (
        <TaskCreateForm
          key={taskDialogWorkspaceId}
          workspaceId={taskDialogWorkspaceId}
          onCreated={taskCreated}
          open
          onOpenChange={(open) => {
            if (!open) setTaskDialogWorkspaceId(undefined)
          }}
        />
      )}
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      {confirmation}
    </div>
  )
})

function CreateWorkspaceDialog({
  onClose,
  onCreated,
}: {
  onClose(): void
  onCreated(id: string): void
}) {
  const { commands } = useContainer()
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim() || pending) return
    setPending(true)
    const workspace = await commands.perform(() => commands.createWorkspace(name))
    if (workspace) {
      onCreated(workspace.id)
      onClose()
    } else {
      setPending(false)
    }
  }

  return (
    <Dialog
      title='新建工作区'
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}>
      <form css={createWorkspaceFormStyle} onSubmit={create}>
        <label htmlFor='workspace-name'>工作区名称</label>
        <Input
          id='workspace-name'
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div css={createWorkspaceActionsStyle}>
          <Button variant='quiet' disabled={pending} onClick={onClose}>
            取消
          </Button>
          <Button variant='primary' type='submit' disabled={!name.trim() || pending}>
            新建
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const shellStyle = css`
  display: flex;
  height: 100dvh;
  position: relative;
  overflow: hidden;
  background: var(--bg-main);
`

const workbenchStyle = css`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
`

const taskAreaStyle = css`
  min-height: 0;
  flex: 1;
  overflow: auto;
  padding: var(--space-lg);
  @media (max-width: 640px) {
    padding: var(--space-sm);
  }
`

const createWorkspaceFormStyle = css`
  display: grid;
  gap: 8px;
`

const createWorkspaceActionsStyle = css`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
`
