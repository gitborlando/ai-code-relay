import type { Dispatch, SetStateAction } from 'react'
import type { Task, Workspace } from '../models/types'
import type { WorkbenchModel } from '../models/workbench-model'
import type { WorkflowService } from '../services/workflow'
type Props = {
  task: Task
  workspace: Workspace
  data: WorkbenchModel
  busy: boolean
  setTaskId: Dispatch<SetStateAction<string>>
  run: (action: () => Promise<void>) => Promise<void>
  workflow: WorkflowService
  instruction: string
  setInstruction: Dispatch<SetStateAction<string>>
}
export const TaskActions = ({
  task,
  workspace,
  data,
  busy,
  setTaskId,
  run,
  workflow,
  instruction,
  setInstruction,
}: Props) => {
  return (
    <section className='panel stack'>
      <div className='row between'>
        <div>
          <h3>{task.name}</h3>
          <p className='muted'>{task.requirement}</p>
          {(task.attachments ?? []).map((image) => (
            <div key={image.hash}>
              <img
                src={'/api/sync/blob?hash=' + encodeURIComponent(image.hash)}
                alt={image.name}
                style={{ maxWidth: 200, maxHeight: 160 }}
              />
              <div>{image.name}</div>
            </div>
          ))}
        </div>
        <button
          className='danger'
          disabled={busy}
          onClick={() => {
            if (window.confirm('删除此任务及其记录？')) {
              data.removeTask(workspace.id, task.id)
              setTaskId('')
            }
          }}>
          删除任务
        </button>
      </div>
      <div className='row'>
        <button
          className='primary'
          disabled={busy}
          onClick={() => run(() => workflow.propose(workspace.id, task.id))}>
          生成 A / B 方案
        </button>
        <button
          disabled={busy}
          onClick={() => run(() => workflow.crossReview(workspace.id, task.id))}>
          交叉互审
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.retryProposal(workspace.id, task.id, 'A'))
          }>
          重试方案 A
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.retryProposal(workspace.id, task.id, 'B'))
          }>
          重试方案 B
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.crossReview(workspace.id, task.id, 'A'))
          }>
          重试互审 A
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.crossReview(workspace.id, task.id, 'B'))
          }>
          重试互审 B
        </button>
        <button
          disabled={busy}
          onClick={() => run(() => workflow.merge(workspace.id, task.id))}>
          融合方案
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.execute(workspace.id, task.id, instruction))
          }>
          执行 / 返工
        </button>
        <button
          disabled={busy}
          onClick={() => run(() => workflow.review(workspace.id, task.id))}>
          复查改动
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(() => workflow.rework(workspace.id, task.id, instruction))
          }>
          按复查意见返工
        </button>
      </div>
      <input
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder='执行或返工补充要求'
      />
    </section>
  )
}
