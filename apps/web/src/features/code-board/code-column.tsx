import { css } from '@emotion/react'
import type { Column } from '@code/contracts'
import { MessageCirclePlus, RotateCw, ScanText } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useContainer } from '../../app/context'
import type { MessageModel, TaskModel } from '../../domain'
import { Composer, type DraftAttachment } from './composer'
import {
  conversationActionsStyle,
  ConversationFold,
  conversationIconButtonStyle,
  ConversationMessage,
  generatedInput,
  ModelControls,
  RunOutput,
} from './conversation-parts'
import { NoteCard } from './note-card'

// 栏位只订阅自己的对话和运行，阶段布局通过插槽提供局部操作。
export const CodeColumn = observer(function CodeColumn({
  workspaceId,
  task,
  column,
  title,
  children,
}: {
  workspaceId: string
  task: TaskModel
  column: Column
  title: string
  children?: ReactNode
}) {
  const { runs, commands } = useContainer()
  const { workflow } = commands
  const conversation = task.columns[column]
  const { messages } = conversation
  const session = runs.activeSessionFor(task.id, column)
  const busy = runs.isTaskRunning(task.id)
  const headingId = useId()
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const [sending, setSending] = useState(false)
  const sendLock = useRef(false)
  const side =
    column === 'proposalA' ? 'A' : column === 'proposalB' ? 'B' : undefined
  const modelReason = !conversation.selection.model.trim()
    ? '请先选择模型'
    : undefined
  const busyReason = busy || sending ? '任务正在运行' : undefined
  const proposalReason =
    busyReason ?? modelReason ?? task.stageCapabilities.canPropose.reason
  const reviewReason =
    busyReason ?? modelReason ?? task.stageCapabilities.canCrossReview.reason

  // 采用旁注后补充当前栏草稿，留给用户确认发送。
  function adoptNote(noteId: string) {
    setDraft((current) => commands.adoptNoteToDraft(task, column, noteId, current))
  }

  // 附件准备和运行一起处理，失败时保留可重试的草稿。
  async function send() {
    const prompt = draft.trim()
    if (sendLock.current || busy || modelReason || (!prompt && !attachments.length))
      return

    sendLock.current = true
    setSending(true)
    try {
      const result = await commands.perform(async () => {
        const prepared = attachments.length
          ? await commands.prepareAttachments(attachments)
          : undefined
        return workflow.chat(workspaceId, task.id, column, prompt, prepared)
      })
      if (result === undefined) return
      setDraft((current) => (current === draft ? '' : current))
      setAttachments((current) => (current === attachments ? [] : current))
    } finally {
      sendLock.current = false
      setSending(false)
    }
  }

  function renderMessage(message: MessageModel, generated = false) {
    return (
      <ConversationMessage key={message.id} message={message} generated={generated}>
        {message.role === 'assistant' && (
          <div css={conversationActionsStyle}>
            <button
              type='button'
              css={conversationIconButtonStyle}
              aria-label='添加旁注提问'
              title={busyReason ?? '添加旁注提问'}
              disabled={!!busyReason}
              onClick={() =>
                void commands.perform(() => task.createNote(column, message.id))
              }>
              <MessageCirclePlus size={16} aria-hidden />
            </button>
          </div>
        )}
        {task.notesForMessage(message.id).map((note) => (
          <NoteCard
            key={note.id}
            workspaceId={workspaceId}
            task={task}
            note={note}
            onAdopt={adoptNote}
          />
        ))}
      </ConversationMessage>
    )
  }

  // 互审与方案共用一列历史。只将互审提示和紧接的回答放进同一个折叠区。
  const history: ReactNode[] = []
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    const input = generatedInput(message, column)
    const next = messages[index + 1]
    if (input === 'crossReview' && next?.role === 'assistant') {
      history.push(
        <ConversationFold
          key={message.id}
          label={`交叉互审 · ${side === 'A' ? 'A 审 B' : 'B 审 A'}`}>
          {renderMessage(message, true)}
          {renderMessage(next)}
        </ConversationFold>,
      )
      index++
    } else {
      history.push(renderMessage(message, input !== undefined))
    }
  }

  return (
    <section aria-labelledby={headingId} css={codeColumnStyle}>
      <header className='code-column__header'>
        <h3 id={headingId} className='code-column__title'>
          {title}
        </h3>
        <ModelControls
          conversation={conversation}
          task={task}
          disabled={!!busyReason}
        />
        {side && (
          <div className='code-column__retry-actions'>
            <button
              type='button'
              css={conversationIconButtonStyle}
              aria-label={`重试方案 ${side}`}
              title={proposalReason ?? `重试方案 ${side}`}
              disabled={!!proposalReason}
              onClick={() =>
                void commands.perform(() =>
                  workflow.retryProposal(workspaceId, task.id, side),
                )
              }>
              <RotateCw size={15} aria-hidden />
            </button>
            <button
              type='button'
              css={conversationIconButtonStyle}
              aria-label={`重试互审 ${side}`}
              title={reviewReason ?? `重试互审 ${side}`}
              disabled={!!reviewReason}
              onClick={() =>
                void commands.perform(() =>
                  workflow.crossReview(workspaceId, task.id, side),
                )
              }>
              <ScanText size={15} aria-hidden />
            </button>
          </div>
        )}
      </header>
      {children && <div className='code-column__local-actions'>{children}</div>}
      <div className='code-column__history'>
        {history}
        <RunOutput key={session?.runId} session={session} />
      </div>
      <div className='code-column__composer'>
        <Composer
          value={draft}
          onChange={setDraft}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          placeholder={`追问${title}…`}
          label={`${title}追问`}
          disabled={busy || !!modelReason}
          busy={sending}
          submitLabel='发送追问'
          onSubmit={() => void send()}
        />
      </div>
    </section>
  )
})

const codeColumnStyle = css`
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;

  & .code-column__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    flex: none;
    min-width: 0;
    min-height: 42px;
    padding-inline: 16px;
    border-bottom: 1px solid var(--border, #ebebeb);
  }

  & .code-column__title {
    margin: 0;
    margin-inline-end: auto;
    font-size: 1em;
    font-weight: 600;
  }

  & .code-column__retry-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  & .code-column__local-actions {
    flex: none;
    padding: 8px 16px 0;
  }

  & .code-column__history {
    display: grid;
    align-content: start;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    gap: 24px;
    padding: 16px 16px 24px;
    overflow-y: auto;
  }

  & .code-column__composer {
    flex: none;
    padding: 0 16px 16px;
  }
`
