import { Check } from 'lucide-react'
import { css } from '@emotion/react'
import { Button } from '../../ui'
import { taskStages, type TaskStage } from '../code-board/code-board'

export interface NextTaskAction {
  stage: TaskStage
  label: string
  reason?: string
  run(): void
}

// 阶段切换只浏览内容，主按钮始终指向当前工作流的下一步。
export function TaskActionBar({
  stage,
  panelId,
  onStageChange,
  next,
  onAbort,
}: {
  stage: TaskStage
  panelId: string
  onStageChange(stage: TaskStage): void
  next?: NextTaskAction
  onAbort?: () => void
}) {
  const nextIndex = next
    ? taskStages.findIndex(({ id }) => id === next.stage)
    : taskStages.length

  return (
    <div className='task-action-bar' css={actionBarStyle}>
      <nav aria-label='流程阶段' className='task-action-bar__stages'>
        {taskStages.map(({ id, title }, index) => (
          <Button
            key={id}
            variant='quiet'
            className='task-action-bar__stage'
            aria-label={index < nextIndex ? title + '，已完成' : undefined}
            aria-pressed={stage === id}
            aria-controls={panelId + '-' + id}
            onClick={() => onStageChange(id)}>
            <span className='task-action-bar__number' aria-hidden='true'>
              {index < nextIndex ? <Check size={12} /> : index + 1}
            </span>
            {title}
          </Button>
        ))}
      </nav>
      <div className='task-action-bar__next'>
        {onAbort ? (
          <>
            <span role='status' className='task-action-bar__status'>
              运行中
            </span>
            <Button variant='danger' onClick={onAbort}>
              中止运行
            </Button>
          </>
        ) : next ? (
          <>
            {next.reason && (
              <small className='task-action-bar__status'>{next.reason}</small>
            )}
            <Button
              variant='primary'
              disabled={!!next.reason}
              title={next.reason}
              onClick={next.run}>
              {next.label}
            </Button>
          </>
        ) : (
          <span role='status' className='task-action-bar__status'>
            已完成复查
          </span>
        )}
      </div>
    </div>
  )
}

const actionBarStyle = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px clamp(8px, 2vw, 18px);
  border-block-end: 1px solid var(--border, #ededed);

  & .task-action-bar__stages {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 20px;
    background: var(--bg-bubble, #f4f4f4);
  }

  & .task-action-bar__stage {
    min-height: 30px;
    padding: 3px clamp(5px, 1vw, 12px);
    gap: 5px;
    border-radius: 16px;
    color: var(--text-secondary, #555);
    font-size: 0.92em;
    white-space: nowrap;

    &[aria-pressed='true'] {
      background: var(--bg-main, #fff);
      color: var(--text-primary, #171717);
      box-shadow: 0 1px 3px #00000014;

      & .task-action-bar__number {
        background: var(--accent, #171717);
        color: var(--text-inverse, #fff);
      }
    }
  }

  & .task-action-bar__number {
    display: inline-grid;
    place-items: center;
    width: 17px;
    height: 17px;
    flex-shrink: 0;
    border-radius: 50%;
    background: var(--border, #e2e2e2);
    color: var(--text-secondary, #555);
    font-size: 11px;
  }

  & .task-action-bar__next {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-inline-start: auto;
  }

  & .task-action-bar__status {
    color: var(--text-muted, #6b6b6b);
    font-size: 0.92em;
  }
`
