import { NoteCard } from './note-card'
import type { Dispatch, SetStateAction } from 'react'
import type { Column, Task, Workspace } from '../models/types'
import type { WorkbenchModel } from '../models/workbench-model'
import type { WorkflowService } from '../services/workflow'

const columns: { key: Column; title: string }[] = [
  { key: 'proposalA', title: '方案 A' },
  { key: 'proposalB', title: '方案 B' },
  { key: 'merge', title: '融合方案' },
  { key: 'execution', title: '执行' },
  { key: 'review', title: '复查' },
]

type Props = {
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
  activity: Partial<Record<Column, { read: string[]; write: string[] }>>
  stream: Partial<Record<Column, string>>
  drafts: Partial<Record<Column, string>>
  setDrafts: Dispatch<SetStateAction<Partial<Record<Column, string>>>>
}

export const ConversationBoard = ({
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
  stream,
  activity,
  drafts,
  setDrafts,
}: Props) => {
  return (
    <div className='board'>
      {columns.map((column) => {
        const conversation = task.columns[column.key]
        return (
          <section className='panel column' key={column.key}>
            <h3>{column.title}</h3>
            <div className='muted' aria-live='polite'>
              已读 {activity[column.key]?.read.length ?? 0} 个文件 · 已写{' '}
              {activity[column.key]?.write.length ?? 0} 个文件
            </div>
            <label>
              模型
              <input
                list='available-models'
                value={conversation.selection.model}
                onChange={(e) =>
                  data.setSelection(task, column.key, {
                    ...conversation.selection,
                    model: e.target.value,
                  })
                }
                placeholder='模型名称'
              />
            </label>
            <label>
              思考档
              <select
                value={conversation.selection.thinkingEffort}
                onChange={(e) =>
                  data.setSelection(task, column.key, {
                    ...conversation.selection,
                    thinkingEffort: e.target.value,
                  })
                }>
                <option value=''>模型默认</option>
                <option value='low'>low</option>
                <option value='medium'>medium</option>
                <option value='high'>high</option>
              </select>
            </label>
            {conversation.messages.map((message) => (
              <div key={message.id} className={'message ' + message.role}>
                <div className='muted'>
                  {message.role === 'user'
                    ? '需求 / 指令'
                    : message.role === 'assistant'
                      ? 'AI'
                      : '工具'}
                </div>
                {message.content}
                {message.role === 'assistant' && (
                  <div>
                    <button
                      onClick={() => {
                        const n = data.createNote(task, column.key, message.id)
                        setNoteId(n.id)
                        setQuestion('')
                      }}>
                      ＋ 旁注提问
                    </button>
                  </div>
                )}
                {task.notes
                  .filter((n) => n.messageId === message.id)
                  .map((n) => (
                    <NoteCard
                      key={n.id}
                      {...{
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
                      }}
                    />
                  ))}
              </div>
            ))}
            {stream[column.key] && (
              <div className='message'>{stream[column.key]} ▍</div>
            )}
            <textarea
              value={drafts[column.key] || ''}
              onChange={(e) =>
                setDrafts((current) => ({
                  ...current,
                  [column.key]: e.target.value,
                }))
              }
              placeholder='追问当前栏'
            />
            <button
              disabled={busy || !drafts[column.key]?.trim()}
              onClick={() =>
                run(async () => {
                  await workflow.chat(
                    workspace.id,
                    task.id,
                    column.key,
                    drafts[column.key] || '',
                  )
                  setDrafts((current) => ({ ...current, [column.key]: '' }))
                })
              }>
              发送追问
            </button>
          </section>
        )
      })}
    </div>
  )
}
