import type { Column } from '@code/contracts'
import { css } from '@emotion/react'
import type { ReactNode } from 'react'
import type { TaskModel } from '../../domain'
import { CodeColumn } from './code-column'

export const taskStages = [
  { id: 'plan', title: '方案与互审' },
  { id: 'merge', title: '融合方案' },
  { id: 'delivery', title: '执行与复查' },
] as const

export type TaskStage = (typeof taskStages)[number]['id']

const stageColumns: Record<TaskStage, { column: Column; title: string }[]> = {
  plan: [
    { column: 'proposalA', title: '方案 A' },
    { column: 'proposalB', title: '方案 B' },
  ],
  merge: [{ column: 'merge', title: '融合方案' }],
  delivery: [
    { column: 'execution', title: '执行' },
    { column: 'review', title: '复查' },
  ],
}

// 切换阶段时保留各栏的追问草稿。
export function CodeBoard({
  workspaceId,
  task,
  stage,
  panelId,
  localActions,
}: {
  workspaceId: string
  task: TaskModel
  stage: TaskStage
  panelId: string
  localActions: Partial<Record<Column, ReactNode>>
}) {
  return (
    <div className='code-board' css={boardStyle}>
      {taskStages.map(({ id, title }) => (
        <section
          key={id}
          id={panelId + '-' + id}
          aria-label={title}
          hidden={stage !== id}
          className={
            id === 'merge'
              ? 'code-board__panel code-board__panel--single'
              : 'code-board__panel'
          }>
          {stageColumns[id].map(({ column, title }) => (
            <div key={column} className='code-board__pane'>
              <CodeColumn {...{ workspaceId, task, column, title }}>
                {localActions[column]}
              </CodeColumn>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

const boardStyle = css`
  min-width: 0;
  min-height: 0;
  overflow: auto;
  container: code-board / inline-size;

  & > .code-board__panel {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: minmax(0, 1fr);
    min-width: 0;
    height: 100%;

    &[hidden] {
      display: none;
    }

    &.code-board__panel--single {
      grid-template-columns: minmax(0, 1fr);
      max-width: 820px;
      margin-inline: auto;
    }

    @container code-board (max-width: 43rem) {
      &:not(.code-board__panel--single) {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto;
        height: auto;
        min-height: 100%;
      }
    }
  }

  & .code-board__pane {
    min-width: 0;
    min-height: 0;

    & + .code-board__pane {
      border-inline-start: 1px solid var(--border, #ededed);

      @container code-board (max-width: 43rem) {
        border-inline-start: 0;
        border-block-start: 1px solid var(--border, #ededed);
      }
    }
  }
`
