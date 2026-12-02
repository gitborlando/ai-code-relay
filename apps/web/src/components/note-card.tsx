import type { Dispatch, SetStateAction } from 'react'
import type { Column, Task, Workspace, Note } from '../models/types'
import type { WorkbenchModel } from '../models/workbench-model'
import type { WorkflowService } from '../services/workflow'
type Props = {
  n: Note
  task: Task
  workspace: Workspace
  data: WorkbenchModel
  workflow: WorkflowService
  run: (action: () => Promise<void>) => Promise<void>
  busy: boolean
  noteId: string
  setNoteId: Dispatch<SetStateAction<string>>
  question: string
  setQuestion: Dispatch<SetStateAction<string>>
  setDrafts: Dispatch<SetStateAction<Partial<Record<Column, string>>>>
  column: { key: Column; title: string }
}
export const NoteCard = ({
  n,
  task,
  workspace,
  data,
  workflow,
  run,
  busy,
  noteId,
  setNoteId,
  question,
  setQuestion,
  setDrafts,
  column,
}: Props) => {
  return (
    <div className='note' key={n.id}>
      <div className='muted'>旁注 · {n.selection.model || '未设置模型'}</div>
      {n.messages.map((m) => (
        <div key={m.id}>
          <strong>{m.role === 'user' ? '问：' : '答：'}</strong>
          {m.content}
        </div>
      ))}
      {noteId === n.id && (
        <div className='stack'>
          <label>
            模型
            <input
              list='available-models'
              value={n.selection.model}
              onChange={(e) =>
                data.setNoteSelection(task, n, {
                  ...n.selection,
                  model: e.target.value,
                })
              }
            />
          </label>
          <label>
            思考档
            <select
              value={n.selection.thinkingEffort}
              onChange={(e) =>
                data.setNoteSelection(task, n, {
                  ...n.selection,
                  thinkingEffort: e.target.value,
                })
              }>
              <option value=''>模型默认</option>
              <option value='low'>low</option>
              <option value='medium'>medium</option>
              <option value='high'>high</option>
            </select>
          </label>
          <textarea
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder='问一个问题'
          />
          <div className='row'>
            <button
              disabled={busy || !question.trim()}
              onClick={() =>
                run(async () => {
                  await workflow.note(workspace.id, task.id, n.id, question)
                  setQuestion('')
                })
              }>
              提问
            </button>
            <button onClick={() => setNoteId('')}>收起</button>
          </div>
        </div>
      )}
      {noteId !== n.id && <button onClick={() => setNoteId(n.id)}>继续提问</button>}
      {n.messages.some((m) => m.role === 'assistant') && (
        <button
          onClick={() => {
            const content = n.messages
              .map((m) => (m.role === 'user' ? '问：' : '答：') + m.content)
              .join('\n')
            setDrafts((current) => ({
              ...current,
              [column.key]: [current[column.key], '采纳旁注：\n' + content]
                .filter(Boolean)
                .join('\n\n'),
            }))
          }}>
          加入主流程
        </button>
      )}
    </div>
  )
}
