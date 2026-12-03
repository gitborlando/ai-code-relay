import { css } from '@emotion/react'
import { Menu } from '@ark-ui/react/menu'
import { Portal } from '@ark-ui/react/portal'
import { Ellipsis, PanelLeftOpen } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useContainer } from '../../app/context'
import type { TaskModel, WorkspaceModel } from '../../domain'
import { RootsEditor } from './roots-editor'
import { SyncControls } from './sync-controls'
import {
  actionIconStyle,
  menuPositionerStyle,
  menuContentStyle,
  menuItemStyle,
} from '../../ui/button'

interface WorkspaceHeaderProps {
  workspace?: WorkspaceModel
  task?: TaskModel
  sidebarOpen: boolean
  onExpandSidebar(): void
  onCreateWorkspace(): void
  onSelectWorkspace(workspaceId: string): void
  onCreateTask(workspaceId: string): void
  onRemoveWorkspace(workspace: WorkspaceModel): void
  onRemoveTask(workspace: WorkspaceModel, task: TaskModel): void
  onSettings(): void
}

// 顶栏始终保留设置和同步，选中工作区后再显示该工作区的操作。
export const WorkspaceHeader = observer(function WorkspaceHeader({
  workspace,
  task,
  sidebarOpen,
  onExpandSidebar,
  onCreateWorkspace,
  onSelectWorkspace,
  onCreateTask,
  onRemoveWorkspace,
  onRemoveTask,
  onSettings,
}: WorkspaceHeaderProps) {
  const { runs } = useContainer()
  const workspaceRunning = workspace && runs.isWorkspaceRunning(workspace.id)
  const taskRunning = task && runs.isTaskRunning(task.id)

  return (
    <header css={headerStyle}>
      <div css={leadingStyle}>
        {!sidebarOpen && (
          <button
            type='button'
            css={actionIconStyle}
            aria-label='展开侧栏'
            title='展开侧栏'
            aria-expanded='false'
            onClick={onExpandSidebar}>
            <PanelLeftOpen size={16} aria-hidden='true' />
          </button>
        )}
        <nav css={breadcrumbsStyle} aria-label='当前位置'>
          {workspace ? (
            <button
              type='button'
              css={workspaceCrumbStyle}
              title={workspace.name}
              aria-current={task ? undefined : 'page'}
              onClick={() => onSelectWorkspace(workspace.id)}>
              {workspace.name}
            </button>
          ) : (
            <span css={crumbStyle}>Code Relay</span>
          )}
          {task && (
            <>
              <span css={separatorStyle} aria-hidden='true'>
                /
              </span>
              <span css={taskCrumbStyle} aria-current='page' title={task.name}>
                {task.name}
              </span>
            </>
          )}
        </nav>
      </div>
      <div css={actionsStyle}>
        {workspace && <RootsEditor key={workspace.id} workspaceId={workspace.id} />}
        <SyncControls />
        <Menu.Root lazyMount unmountOnExit>
          <Menu.Trigger asChild>
            <button
              type='button'
              css={actionIconStyle}
              aria-label='更多操作'
              title='更多操作'>
              <Ellipsis size={18} aria-hidden='true' />
            </button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner css={menuPositionerStyle}>
              <Menu.Content css={menuContentStyle}>
                {workspace && (
                  <Menu.Item
                    css={menuItemStyle}
                    value='create-task'
                    onSelect={() => onCreateTask(workspace.id)}>
                    新建任务
                  </Menu.Item>
                )}
                <Menu.Item
                  css={menuItemStyle}
                  value='create-workspace'
                  onSelect={onCreateWorkspace}>
                  新建工作区
                </Menu.Item>
                <Menu.Item
                  css={menuItemStyle}
                  value='settings'
                  onSelect={onSettings}>
                  设置
                </Menu.Item>
                {workspace && (
                  <>
                    <Menu.Separator css={menuSeparatorStyle} />
                    {task && (
                      <Menu.Item
                        css={menuItemStyle}
                        value='delete-task'
                        data-danger=''
                        disabled={taskRunning}
                        title={taskRunning ? '请先中止任务运行' : undefined}
                        onSelect={() => onRemoveTask(workspace, task)}>
                        删除任务
                      </Menu.Item>
                    )}
                    <Menu.Item
                      css={menuItemStyle}
                      value='delete-workspace'
                      data-danger=''
                      disabled={workspaceRunning}
                      title={workspaceRunning ? '请先中止此工作区的运行' : undefined}
                      onSelect={() => onRemoveWorkspace(workspace)}>
                      删除工作区
                    </Menu.Item>
                  </>
                )}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </div>
    </header>
  )
})

const headerStyle = css`
  min-height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding-inline: var(--space-lg);
  gap: var(--space-sm);
  border-bottom: 1px solid var(--border);
  background: var(--bg-main);
  @media (max-width: 640px) {
    padding-inline: var(--space-sm);
  }
`

const leadingStyle = css`
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
`

const breadcrumbsStyle = css`
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
`

const workspaceCrumbStyle = css`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40vw;
  flex-shrink: 2;
  border: 0;
  background: none;
  cursor: pointer;
  color: var(--text-secondary);
  padding: 4px 0;
  &:hover,
  &[aria-current] {
    color: var(--text-primary);
  }
`

const crumbStyle = css`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const separatorStyle = css`
  color: var(--text-muted);
`

const taskCrumbStyle = css`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 550;
`

const actionsStyle = css`
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
`

const menuSeparatorStyle = css`
  border-top: 1px solid var(--border);
  margin-block: 4px;
`
