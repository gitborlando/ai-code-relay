import { Popover } from '@ark-ui/react/popover'
import { Portal } from '@ark-ui/react/portal'
import { css } from '@emotion/react'
import { EffortLevelSchema, type Column, type ToolTraceEntry } from '@code/contracts'
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type ReactNode } from 'react'
import { useContainer } from '../../app/context'
import type { ColumnModel, MessageModel, NoteModel, TaskModel } from '../../domain'
import type { RunSession } from '../../engine/types'
import { Badge, Button } from '../../ui'
import { AttachmentList } from './attachment-list'
import { Markdown } from './markdown'

const efforts = [
  { value: '', label: '模型默认' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
]

// 栏位和旁注分别保存模型与档位。既有选择仍可使用，下拉只列出设置中的常用模型。
export const ModelControls = observer(function ModelControls({
  conversation,
  task,
  disabled,
}: {
  conversation: ColumnModel | NoteModel
  task: TaskModel
  disabled: boolean
}) {
  const { connections, workbench, commands } = useContainer()
  const [open, setOpen] = useState(false)
  const { model, thinkingEffort } = conversation.selection
  const preferredModels = connections.values.preferredModels
  const capability = workbench.settings.capabilityFor(model)
  const effort = EffortLevelSchema.safeParse(thinkingEffort)
  const noEffort = capability?.effortParameter === 'none'
  const activeEffort = !noEffort && effort.success ? effort.data : ''
  const effortLabel = efforts.find(({ value }) => value === activeEffort)?.label
  const budget =
    capability?.effortParameter === 'thinking_budget' && effort.success
      ? capability.budgets[effort.data]
      : undefined
  const triggerLabel = `${model || '选择模型'} · ${effortLabel}`

  function changeSelection(patch: Partial<ColumnModel['selection']>) {
    void commands.perform(() => {
      conversation.setSelection({ ...conversation.selection, ...patch })
      task.touch()
    })
  }

  return (
    <Popover.Root
      open={open && !disabled}
      onOpenChange={({ open: next }) => setOpen(next)}
      positioning={{ placement: 'bottom-end' }}
      lazyMount
      unmountOnExit>
      <Popover.Trigger
        disabled={disabled}
        title={triggerLabel}
        css={modelTriggerStyle}>
        <span className='conversation-model__label'>{triggerLabel}</span>
        <ChevronDown size={14} aria-hidden />
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner css={modelPositionerStyle}>
          <Popover.Content className='conversation-model__popup'>
            <Popover.Title className='conversation-model__heading'>
              选择模型
            </Popover.Title>
            <div role='group' aria-label='常用模型'>
              {preferredModels.length ? (
                preferredModels.map((name) => (
                  <button
                    key={name}
                    type='button'
                    aria-pressed={name === model}
                    className='conversation-model__option'
                    onClick={() => changeSelection({ model: name })}>
                    {name}
                    {name === model && <Check size={14} aria-hidden />}
                  </button>
                ))
              ) : (
                <div className='conversation-model__hint'>
                  请先在设置中选择常用模型
                </div>
              )}
            </div>
            <div className='conversation-model__heading conversation-model__heading--effort'>
              思考档位
            </div>
            <div role='group' aria-label='思考档位'>
              {efforts.map(({ value, label }) => (
                <button
                  key={value}
                  type='button'
                  aria-pressed={value === activeEffort}
                  disabled={!model || noEffort}
                  className='conversation-model__option'
                  onClick={() => changeSelection({ thinkingEffort: value })}>
                  {label}
                  {value === activeEffort && <Check size={14} aria-hidden />}
                </button>
              ))}
            </div>
            {noEffort && (
              <div className='conversation-model__hint'>该模型不支持思考档</div>
            )}
            {budget !== undefined && (
              <div className='conversation-model__hint'>
                思考预算 {budget} tokens
              </div>
            )}
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
})

const modelTriggerStyle = css`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  min-height: 30px;
  padding-inline: 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary, #525252);
  font-size: 0.875em;
  cursor: pointer;

  &:hover:not(:disabled),
  &[data-state='open'] {
    background: var(--bg-hover, #efefef);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  & svg {
    flex-shrink: 0;
  }

  & .conversation-model__label {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
`

const modelPositionerStyle = css`
  z-index: var(--layer-menu);

  & .conversation-model__popup {
    width: min(260px, calc(100vw - 24px));
    max-height: min(420px, var(--available-height, 80vh));
    overflow: auto;
    padding: 4px;
    color: var(--text-primary, #171717);
    background: var(--bg-main, #fff);
    border: 1px solid var(--border, #ebebeb);
    border-radius: 12px;
    box-shadow: var(--shadow-popover);
    font-size: 0.875em;
  }

  & .conversation-model__heading,
  & .conversation-model__hint {
    padding: 4px 8px;
    color: var(--text-muted, #666);
  }

  & .conversation-model__heading--effort {
    border-top: 1px solid var(--border, #ebebeb);
    margin-top: 4px;
    padding-top: 8px;
  }

  & .conversation-model__option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    min-height: 30px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    overflow-wrap: anywhere;
    text-align: start;
    cursor: pointer;

    &:hover:not(:disabled),
    &[aria-pressed='true'] {
      background: var(--bg-hover, #efefef);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    svg {
      flex-shrink: 0;
    }
  }
`

// 旧快照没有 generated 字段，按各阶段保存的提示词结构识别上下文。
export function generatedInput(
  message: MessageModel,
  column: Column,
): 'context' | 'crossReview' | undefined {
  if (message.role !== 'user' || message.generated === false) return

  const { content } = message
  const proposal = column === 'proposalA' || column === 'proposalB'
  if (
    proposal &&
    content.startsWith('原始需求：\n') &&
    content.includes('\n\n你的方案：\n') &&
    content.includes('\n\n对方方案：\n')
  ) {
    return 'crossReview'
  }
  if (message.generated) return 'context'
  if (
    column === 'merge' &&
    content.startsWith('原始需求：\n') &&
    content.includes('\n\nA 侧：\n') &&
    content.includes('\n\nB 侧：\n')
  ) {
    return 'context'
  }
  if (
    column === 'execution' &&
    content.startsWith('原始需求：\n') &&
    content.includes('\n\n执行清单：\n') &&
    content.includes('\n\n用户要求：\n')
  ) {
    return 'context'
  }
  if (
    column === 'review' &&
    content.startsWith('需求：\n') &&
    content.includes('\n\n执行清单：\n')
  ) {
    return 'context'
  }
}

// 原生折叠保留键盘操作，重载默认收起。
export function ConversationFold({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <details css={conversationFoldStyle}>
      <summary className='conversation-fold__summary'>
        <ChevronRight size={14} aria-hidden />
        {label}
      </summary>
      <div className='conversation-fold__content'>{children}</div>
    </details>
  )
}

const conversationFoldStyle = css`
  min-width: 0;

  &[open] > summary > svg {
    transform: rotate(90deg);
  }

  & > .conversation-fold__summary {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 4px 8px;
    border: 1px solid var(--border, #ebebeb);
    border-radius: 6px;
    background: var(--bg-sidebar, #f9f9f9);
    color: var(--text-muted, #666);
    font-size: 0.875em;
    list-style: none;
    cursor: pointer;

    &:hover {
      color: var(--text-primary, #171717);
    }

    &::-webkit-details-marker {
      display: none;
    }

    svg {
      flex-shrink: 0;
    }
  }

  & > .conversation-fold__content {
    display: grid;
    gap: 12px;
    min-width: 0;
    margin-top: 8px;
  }
`

// 运行中与历史消息共用同一条可展开的工具时间线。
const ToolTimeline = observer(function ToolTimeline({
  entries = [],
  active,
}: {
  entries?: readonly ToolTraceEntry[]
  active?: RunSession['activeTool']
}) {
  if (!entries.length && !active) return null

  const timelineStyle = css`
    margin-block: 0;
    padding-inline-start: 24px;
    overflow-wrap: anywhere;

    li + li {
      margin-top: 8px;
    }
  `

  return (
    <ConversationFold
      label={`工具轨迹（${entries.length}${active ? '，调用中' : ''}）`}>
      <ol css={timelineStyle}>
        {entries.map((entry, index) => (
          <li key={index}>
            <code>{entry.name}</code>{' '}
            <Badge tone={entry.ok ? 'success' : 'danger'}>
              {entry.ok
                ? '成功'
                : entry.errorCode === 'TOOL_BUDGET_EXCEEDED'
                  ? '工具预算已耗尽'
                  : '失败：' + entry.errorCode}
              {' · '}
              {Math.round(entry.durationMs)} ms
            </Badge>
            {entry.argsSummary && <div>{entry.argsSummary}</div>}
          </li>
        ))}
        {active && (
          <li>
            <code>{active.name}</code> <Badge>调用中</Badge>
            {active.argsSummary && <div>{active.argsSummary}</div>}
          </li>
        )}
      </ol>
    </ConversationFold>
  )
})

// 已完成的正文和工具轨迹由保存的消息呈现，实时输出保留中止及错误状态。
export const RunOutput = observer(function RunOutput({
  session,
}: {
  session: RunSession | undefined
}) {
  const { runs } = useContainer()
  const [bodyOpen, setBodyOpen] = useState(true)
  if (!session) return null

  const { status, reasoningText, streamText } = session
  if (status === 'completed' && !reasoningText) return null

  return (
    <section aria-label='最近运行' css={runOutputStyle}>
      {status === 'running' && (
        <div css={conversationActionsStyle}>
          <Badge role='status'>运行中</Badge>
          <Button variant='quiet' onClick={() => runs.abortRun(session.runId)}>
            中止此运行
          </Button>
        </div>
      )}
      {status === 'aborted' && (
        <Badge role='status' tone='warning'>
          已中止
        </Badge>
      )}
      {status === 'failed' && (
        <>
          <Badge role='status' tone='danger'>
            {session.error?.code === 'TOOL_BUDGET_EXCEEDED'
              ? '工具预算已耗尽'
              : '运行失败'}
          </Badge>
          {session.error && <div css={plainTextStyle}>{session.error.message}</div>}
        </>
      )}
      {reasoningText && (
        <ConversationFold
          label={status === 'completed' ? '上次运行的思考过程' : '思考过程'}>
          <div css={plainTextStyle}>{reasoningText}</div>
        </ConversationFold>
      )}
      {status !== 'completed' && (
        <>
          <details
            css={conversationFoldStyle}
            open={bodyOpen}
            onToggle={(event) => setBodyOpen(event.currentTarget.open)}>
            <summary className='conversation-fold__summary'>
              <ChevronRight size={14} aria-hidden />
              流式正文
            </summary>
            <div className='conversation-fold__content'>
              {streamText ? (
                <Markdown text={streamText} />
              ) : (
                <div className='conversation-run__hint'>
                  {status === 'running' ? '等待输出…' : '无正文输出'}
                </div>
              )}
            </div>
          </details>
          <ToolTimeline entries={session.toolTrace} active={session.activeTool} />
        </>
      )}
    </section>
  )
})

const runOutputStyle = css`
  display: grid;
  gap: 8px;
  min-width: 0;

  & > .cr-badge {
    justify-self: start;
  }

  & .conversation-run__hint {
    color: var(--text-muted, #666);
  }
`

const plainTextStyle = css`
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.65;
`

export const conversationActionsStyle = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
`

export const conversationIconButtonStyle = css`
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #666);
  cursor: pointer;

  &:hover:not(:disabled) {
    background: var(--bg-hover, #efefef);
    color: var(--text-primary, #171717);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`

// 复制原始消息文本，保留用户输入的换行和链接。
function CopyMessage({ text }: { text: string }) {
  const { commands } = useContainer()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy() {
    const result = await commands.perform(async () => {
      await navigator.clipboard.writeText(text)
      return true
    })
    if (result) setCopied(true)
  }

  const label = copied ? '已复制消息' : '复制消息'
  const Icon = copied ? Check : Copy

  return (
    <button
      type='button'
      css={conversationIconButtonStyle}
      aria-label={label}
      title={label}
      onClick={() => void copy()}>
      <Icon size={15} aria-hidden />
    </button>
  )
}

// 用户消息显示为气泡，AI 回复、附件与工具轨迹直接排在对话流里。
export const ConversationMessage = observer(function ConversationMessage({
  message,
  generated = message.generated,
  children,
}: {
  message: MessageModel
  generated?: boolean
  children?: ReactNode
}) {
  const { content, role, attachments, toolTrace } = message
  if (role === 'user') {
    if (generated) {
      return (
        <ConversationFold
          label={
            content.includes('真实 Git 差异（truncated 标记表示内容已截断）：')
              ? `查看本次改动 Diff（${content.length} 字）`
              : `已附带上下文（${content.length} 字）`
          }>
          {content && <div css={generatedContextStyle}>{content}</div>}
          {attachments?.length ? <AttachmentList attachments={attachments} /> : null}
        </ConversationFold>
      )
    }

    return (
      <article aria-label='用户消息' css={messageStyle} data-role='user'>
        {attachments?.length ? <AttachmentList attachments={attachments} /> : null}
        {content && (
          <>
            <div className='conversation-message__bubble'>{content}</div>
            <CopyMessage text={content} />
          </>
        )}
      </article>
    )
  }

  return (
    <article
      aria-label={role === 'assistant' ? 'AI 回复' : '工具消息'}
      css={messageStyle}>
      {content &&
        (role === 'assistant' ? (
          <Markdown text={content} />
        ) : (
          <div css={plainTextStyle}>{content}</div>
        ))}
      {attachments?.length ? <AttachmentList attachments={attachments} /> : null}
      <ToolTimeline entries={toolTrace} />
      {children}
    </article>
  )
})

const messageStyle = css`
  display: grid;
  gap: 8px;
  min-width: 0;

  &[data-role='user'] {
    justify-self: end;
    justify-items: end;
    gap: 4px;
    max-width: 88%;
  }

  & > .conversation-message__bubble {
    ${plainTextStyle};
    max-width: 100%;
    padding: 8px 16px;
    border-radius: 18px;
    background: var(--bg-bubble, #f4f4f4);
  }
`

const generatedContextStyle = css`
  ${plainTextStyle};
  padding: 12px;
  border-radius: 9px;
  background: var(--bg-sidebar, #f9f9f9);
  color: var(--text-secondary, #525252);
  font-size: 0.9em;
`
