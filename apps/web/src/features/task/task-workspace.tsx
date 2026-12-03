import { AppError, type Column } from '@code/contracts'
import { css } from '@emotion/react'
import { observer } from 'mobx-react-lite'
import { useId, useState } from 'react'
import { useContainer } from '../../app/context'
import type { TaskModel } from '../../domain/task.model'
import type { WorkspaceModel } from '../../domain/workspace.model'
import { Button, Input, useConfirmation } from '../../ui'
import { CodeBoard, type TaskStage } from '../code-board/code-board'
import { TaskActionBar, type NextTaskAction } from './task-action-bar'

interface TaskWorkspaceProps {
  workspace: WorkspaceModel
  task: TaskModel
}

// 切到另一个任务时重置阶段浏览和执行补充要求。
export function TaskWorkspace(props: TaskWorkspaceProps) {
  return <TaskView key={props.task.id} {...props} />
}

const TaskView = observer(function TaskView({
  workspace,
  task,
}: TaskWorkspaceProps) {
  const { runs, commands, workbench } = useContainer()
  const { workflow } = commands
  const [viewedStage, setViewedStage] = useState<TaskStage>()
  const [instruction, setInstruction] = useState('')
  const { confirm, confirmation } = useConfirmation()
  const panelId = useId()
  const workspaceId = workspace.id
  const taskId = task.id
  const busy = runs.isTaskRunning(taskId)
  const { canPropose, canCrossReview, canMerge, canExecute, canReview, canRework } =
    task.stageCapabilities
  const round = task.currentReviewRound
  const checkpoint = task.latestChangeSet
  const changeSetId = checkpoint?.id
  const checkpointRef = checkpoint?.checkpointRef

  function action(
    stage: TaskStage,
    label: string,
    capability: typeof canPropose,
    columns: Column[],
    run: () => Promise<unknown>,
  ): NextTaskAction {
    const reason =
      capability.reason ??
      (columns.some((column) => !task.columns[column].selection.model.trim())
        ? '请先为该步骤选择模型'
        : undefined)
    return {
      stage,
      label,
      reason,
      run: () => {
        if (busy || reason) return
        setViewedStage(stage)
        void commands.perform(run)
      },
    }
  }

  const merge = action('merge', '融合方案', canMerge, ['merge'], () =>
    workflow.merge(workspaceId, taskId),
  )
  const execute = action('delivery', '执行清单', canExecute, ['execution'], () =>
    workflow.execute(workspaceId, taskId, instruction),
  )
  const review = action('delivery', '复查改动', canReview, ['review'], () =>
    workflow.review(workspaceId, taskId),
  )
  const rework = action('delivery', '按复查意见返工', canRework, ['execution'], () =>
    workflow.rework(workspaceId, taskId, instruction),
  )

  // 按领域模型校验过的产物选下一步，过期的变更不会跳过重新执行。
  let next: NextTaskAction | undefined
  if (!canRework.enabled) {
    if (canReview.enabled) next = review
    else if (canExecute.enabled) next = execute
    else if (canMerge.enabled && round?.reviewA && round.reviewB) next = merge
    else if (canCrossReview.enabled)
      next = action(
        'plan',
        '交叉互审',
        canCrossReview,
        ['proposalA', 'proposalB'],
        () => workflow.crossReview(workspaceId, taskId),
      )
    else
      next = action(
        'plan',
        '生成 A/B 方案',
        canPropose,
        ['proposalA', 'proposalB'],
        () => workflow.propose(workspaceId, taskId),
      )
  }
  const stage = viewedStage ?? next?.stage ?? 'delivery'
  const hasPlan = !!task.latestExecutionPlan
  // 互审未齐时仍可按领域规则从 A/B 方案直接融合。
  const showLocalMerge = hasPlan || (canMerge.enabled && next !== merge)

  async function rollback() {
    if (!checkpointRef || busy) return
    if (
      !(await confirm({
        title: '回滚此次改动',
        description:
          '将本机文件恢复到此次执行前的检查点，这可能覆盖之后的本机改动。',
        confirmLabel: '回滚此次改动',
      }))
    )
      return

    await commands.perform(() => {
      if (runs.isTaskRunning(taskId))
        throw new AppError('TASK_ALREADY_RUNNING', '任务正在运行')
      // 确认期间同步可能替换任务，回滚前重新核对变更集和检查点。
      const current = workbench.requireWorkspace(workspaceId).requireTask(taskId)
      const changeSet = current.latestChangeSet
      if (
        changeSet?.id !== changeSetId ||
        changeSet?.checkpointRef !== checkpointRef
      )
        throw new AppError(
          'STAGE_PRECONDITION_FAILED',
          '变更集已更新，请重新确认回滚',
        )
      return commands.rollbackExecution(workspaceId, current)
    })
  }

  return (
    <div css={workspaceStyle}>
      <TaskActionBar
        {...{ stage, panelId, next }}
        onStageChange={setViewedStage}
        onAbort={busy ? () => runs.abortTask(taskId) : undefined}
      />
      <CodeBoard
        {...{ workspaceId, task, stage, panelId }}
        localActions={{
          merge: showLocalMerge && (
            <LocalAction
              action={merge}
              busy={busy}
              label={hasPlan ? '重新融合' : '生成融合方案'}
            />
          ),
          execution: (
            <div className='task-workspace__execution'>
              <div className='task-workspace__actions'>
                <LocalAction {...{ action: execute, busy }} />
                {checkpointRef && (
                  <Button
                    variant='quiet'
                    disabled={busy}
                    onClick={() => void rollback()}>
                    回滚此次改动
                  </Button>
                )}
              </div>
              <Input
                aria-label='执行或返工补充要求'
                placeholder='执行或返工补充要求（可选）'
                value={instruction}
                disabled={busy}
                onChange={(event) => setInstruction(event.currentTarget.value)}
              />
            </div>
          ),
          review: (
            <div className='task-workspace__actions'>
              <LocalAction {...{ action: review, busy }} />
              <LocalAction {...{ action: rework, busy }} />
            </div>
          ),
        }}
      />
      {confirmation}
    </div>
  )
})

function LocalAction({
  action,
  busy,
  label = action.label,
}: {
  action: NextTaskAction
  busy: boolean
  label?: string
}) {
  const reason = busy ? '任务正在运行' : action.reason
  const targetStyle = css`
    display: inline-flex;

    & > :disabled {
      pointer-events: none;
    }
  `
  return (
    <span css={targetStyle} title={reason}>
      <Button variant='quiet' disabled={!!reason} onClick={action.run}>
        {label}
      </Button>
    </span>
  )
}

const workspaceStyle = css`
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  height: 100%;

  & > .task-action-bar {
    flex: none;
  }
  & > .code-board {
    flex: 1;
  }

  & .task-workspace__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  & .task-workspace__execution {
    display: grid;
    gap: 6px;
    width: 100%;
  }
`
