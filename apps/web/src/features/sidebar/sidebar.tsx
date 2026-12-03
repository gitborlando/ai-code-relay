import { css } from '@emotion/react'
import { Menu } from '@ark-ui/react/menu'
import { Portal } from '@ark-ui/react/portal'
import { ChevronDown, PanelLeftClose, Plus, Settings, Workflow } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useEffect, useId, useState } from 'react'
import { useContainer } from '../../app/context'
import type { TaskModel, WorkspaceModel } from '../../domain'
import { AgentHealth } from './agent-health'
import {
  actionIconStyle,
  menuPositionerStyle,
  menuContentStyle,
  menuItemStyle,
} from '../../ui/button'

interface SidebarProps {
  workspaceId?: string
  taskId?: string
  onSelect(workspaceId: string, taskId?: string): void
  onCreateTask(workspaceId: string): void
  onCollapse(): void
  onCreateWorkspace(): void
  onRemoveWorkspace(workspace: WorkspaceModel): void
  onRemoveTask(workspace: WorkspaceModel, task: TaskModel): void
  onSettings(): void
}

export const Sidebar = observer(function Sidebar({
  workspaceId,
  taskId,
  onSelect,
  onCreateTask,
  onCollapse,
  onCreateWorkspace,
  onRemoveWorkspace,
  onRemoveTask,
  onSettings,
}: SidebarProps) {
  const { workbench } = useContainer()

  return (
    <aside id='workspace-sidebar' css={sidebarStyle}>
      <div css={headerStyle}>
        <div css={brandStyle}>
          <span css={brandMarkStyle}>
            <Workflow size={13} aria-hidden='true' />
          </span>
          Code Relay
        </div>
        <div css={headerActionsStyle}>
          <button
            type='button'
            css={actionIconStyle}
            aria-label='新建工作区'
            title='新建工作区'
            aria-haspopup='dialog'
            onClick={onCreateWorkspace}>
            <Plus size={16} aria-hidden='true' />
          </button>
          <button
            type='button'
            css={actionIconStyle}
            aria-label='折叠侧栏'
            title='折叠侧栏'
            aria-expanded='true'
            aria-controls='workspace-sidebar'
            onClick={onCollapse}>
            <PanelLeftClose size={16} aria-hidden='true' />
          </button>
        </div>
      </div>
      <nav css={navStyle} aria-label='工作区与任务'>
        <div css={sectionLabelStyle}>工作区</div>
        {workbench.workspaces.map((workspace) => (
          <WorkspaceGroup
            key={workspace.id}
            workspace={workspace}
            selected={workspace.id === workspaceId}
            taskId={workspace.id === workspaceId ? taskId : undefined}
            onSelect={onSelect}
            onCreateTask={onCreateTask}
            onRemoveWorkspace={onRemoveWorkspace}
            onRemoveTask={onRemoveTask}
          />
        ))}
      </nav>
      <div css={footerStyle}>
        <AgentHealth onSettings={onSettings} />
        <button
          type='button'
          css={actionIconStyle}
          aria-label='设置'
          title='设置'
          aria-haspopup='dialog'
          onClick={onSettings}>
          <Settings size={16} aria-hidden='true' />
        </button>
      </div>
    </aside>
  )
})

const WorkspaceGroup = observer(function WorkspaceGroup({
  workspace,
  selected,
  taskId,
  onSelect,
  onCreateTask,
  onRemoveWorkspace,
  onRemoveTask,
}: Pick<
  SidebarProps,
  'taskId' | 'onSelect' | 'onCreateTask' | 'onRemoveWorkspace' | 'onRemoveTask'
> & { workspace: WorkspaceModel; selected: boolean }) {
  const { runs } = useContainer()
  const taskListId = useId()
  const [expanded, setExpanded] = useState(selected)
  const running = runs.isWorkspaceRunning(workspace.id)

  useEffect(() => {
    if (selected) setExpanded(true)
  }, [selected, taskId])

  function createTask() {
    setExpanded(true)
    onCreateTask(workspace.id)
  }

  return (
    <div css={groupStyle}>
      <Menu.Root lazyMount unmountOnExit>
        <div
          css={workspaceRowStyle}
          data-active={selected && !taskId ? '' : undefined}>
          <button
            type='button'
            css={expandStyle}
            aria-label={expanded ? `折叠${workspace.name}` : `展开${workspace.name}`}
            aria-expanded={expanded}
            aria-controls={taskListId}
            onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={14} aria-hidden='true' />
          </button>
          <Menu.ContextTrigger asChild>
            <button
              type='button'
              css={workspaceTitleStyle}
              title={workspace.name}
              aria-current={selected && !taskId ? 'page' : undefined}
              onClick={() => {
                setExpanded(true)
                onSelect(workspace.id)
              }}>
              {workspace.name}
            </button>
          </Menu.ContextTrigger>
          <button
            type='button'
            css={addTaskStyle}
            data-add-task=''
            aria-label={`在${workspace.name}中新建任务`}
            title='新建任务'
            onClick={createTask}>
            <Plus size={14} aria-hidden='true' />
          </button>
        </div>
        <Portal>
          <Menu.Positioner css={menuPositionerStyle}>
            <Menu.Content css={menuContentStyle}>
              <Menu.Item css={menuItemStyle} value='create' onSelect={createTask}>
                新建任务
              </Menu.Item>
              <Menu.Item
                css={menuItemStyle}
                data-danger=''
                value='delete'
                disabled={running}
                title={running ? '请先中止此工作区的运行' : undefined}
                onSelect={() => onRemoveWorkspace(workspace)}>
                删除工作区
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      <ul hidden={!expanded} id={taskListId} css={taskListStyle}>
        {expanded &&
          workspace.tasks.map((task) => {
            const taskRunning = runs.isTaskRunning(task.id)
            return (
              <li key={task.id}>
                <Menu.Root lazyMount unmountOnExit>
                  <Menu.ContextTrigger asChild>
                    <button
                      type='button'
                      css={taskRowStyle}
                      title={task.name}
                      aria-current={taskId === task.id ? 'page' : undefined}
                      onClick={() => onSelect(workspace.id, task.id)}>
                      <span css={taskTitleStyle}>{task.name}</span>
                    </button>
                  </Menu.ContextTrigger>
                  <Portal>
                    <Menu.Positioner css={menuPositionerStyle}>
                      <Menu.Content css={menuContentStyle}>
                        <Menu.Item
                          css={menuItemStyle}
                          value='open'
                          onSelect={() => onSelect(workspace.id, task.id)}>
                          打开任务
                        </Menu.Item>
                        <Menu.Item
                          css={menuItemStyle}
                          data-danger=''
                          value='delete'
                          disabled={taskRunning}
                          title={taskRunning ? '请先中止任务运行' : undefined}
                          onSelect={() => onRemoveTask(workspace, task)}>
                          删除任务
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Positioner>
                  </Portal>
                </Menu.Root>
              </li>
            )
          })}
      </ul>
    </div>
  )
})

const sidebarStyle = css`
  flex: 0 0 260px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-sidebar);
  border-inline-end: 1px solid var(--border);
  @media (max-width: 800px) {
    position: absolute;
    z-index: calc(var(--layer-menu) - 1);
    inset: 0 auto 0 0;
    width: min(260px, 85vw);
    box-shadow: var(--shadow-popover);
  }
`

const headerStyle = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 52px;
  padding-inline: var(--space-md);
  gap: var(--space-sm);
`

const brandStyle = css`
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  font-weight: 650;
`

const brandMarkStyle = css`
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
  background: var(--accent);
  color: var(--text-inverse);
`

const headerActionsStyle = css`
  display: flex;
  gap: 2px;
`

const navStyle = css`
  flex: 1;
  overflow-y: auto;
  padding: 0 var(--space-sm) var(--space-lg);
`

const sectionLabelStyle = css`
  padding: 6px 8px 4px;
  font-size: var(--font-xs);
  color: var(--text-muted);
  font-weight: 600;
`

const footerStyle = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-sm);
  border-top: 1px solid var(--border);
`

const groupStyle = css`
  margin-block-end: 4px;
`

const workspaceRowStyle = css`
  display: flex;
  align-items: center;
  gap: 2px;
  padding-inline: 4px;
  border-radius: var(--radius-sm);
  &:hover,
  &:focus-within {
    background: var(--bg-hover);
    & [data-add-task] {
      opacity: 1;
    }
  }
  &[data-active] {
    background: var(--bg-active);
  }
`

const expandStyle = css`
  ${actionIconStyle};
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  &[aria-expanded='false'] svg {
    transform: rotate(-90deg);
  }
`

const workspaceTitleStyle = css`
  flex: 1;
  min-width: 0;
  text-align: start;
  border: 0;
  background: none;
  color: var(--text-primary);
  font-size: 0.93em;
  font-weight: 550;
  cursor: pointer;
  padding: 7px 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`

const addTaskStyle = css`
  ${actionIconStyle};
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  opacity: 0;
  &:focus-visible {
    opacity: 1;
  }
  @media (hover: none) {
    opacity: 1;
  }
`

const taskListStyle = css`
  list-style: none;
  padding-inline-start: 15px;
  margin: 2px 0 0;
`

const taskRowStyle = css`
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  width: 100%;
  min-width: 0;
  padding: 6px 10px;
  background: none;
  color: var(--text-secondary);
  border: 0;
  border-radius: var(--radius-sm);
  text-align: start;
  font-size: 0.93em;
  cursor: pointer;
  &:hover {
    background: var(--bg-hover);
  }
  &[aria-current] {
    background: var(--bg-active);
    color: var(--text-primary);
    font-weight: 550;
  }
`

const taskTitleStyle = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`
