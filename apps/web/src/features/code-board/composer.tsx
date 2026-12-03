import { css } from '@emotion/react'
import { ArrowUp, FileText, Folder, Image, Plus, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { AppError } from '@code/contracts'
import {
  MAX_IMPORTED_FILES,
  type DraftAttachment,
} from '../../infra/persistence/local-attachments'
import { toaster } from '../../ui'
import { ImagePreview } from './attachment-list'

export type { DraftAttachment } from '../../infra/persistence/local-attachments'

interface ComposerProps {
  value: string
  onChange(value: string): void
  attachments: DraftAttachment[]
  onAttachmentsChange(attachments: DraftAttachment[]): void
  placeholder: string
  label: string
  minRows?: number
  disabled?: boolean
  busy?: boolean
  submitLabel?: string
  onSubmit(): void
}

const draftFile = (file: File): DraftAttachment => ({
  id: crypto.randomUUID(),
  kind: 'file',
  file,
})

// Chrome 选择文件夹时返回带根名称的相对路径。
function fromFolderInput(files: File[]) {
  const folders = new Map<string, Extract<DraftAttachment, { kind: 'folder' }>>()
  for (const file of files) {
    const [folder, ...parts] = file.webkitRelativePath.split('/')
    if (!folder || !parts.length) continue
    let draft = folders.get(folder)
    if (!draft) {
      draft = { id: crypto.randomUUID(), kind: 'folder', name: folder, files: [] }
      folders.set(folder, draft)
    }
    draft.files.push({ file, name: parts.join('/') })
  }
  return [...folders.values()]
}

function entryFile(entry: FileSystemFileEntry) {
  return new Promise<File>((resolve, reject) => entry.file(resolve, reject))
}

// 分批读取拖入的目录，保留层级并在达到条数上限时结束。
async function fromDrop(transfer: DataTransfer) {
  const entries = [...transfer.items]
    .filter((item) => item.kind === 'file')
    .map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }))
  if (!entries.length) return [...transfer.files].map(draftFile)
  const drafts: DraftAttachment[] = []
  let count = 0
  const countFile = () => {
    if (++count > MAX_IMPORTED_FILES)
      throw new AppError('FILE_TOO_LARGE', '每条消息最多导入 100 个文件')
  }
  async function read(
    entry: FileSystemEntry,
    name: string,
    files: { file: File; name: string }[],
    depth = 0,
  ) {
    if (depth > 32) throw new AppError('FILE_TOO_LARGE', '目录嵌套超过 32 层')
    if (entry.isFile) {
      countFile()
      files.push({ file: await entryFile(entry as FileSystemFileEntry), name })
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        )
        if (!batch.length) break
        for (const child of batch)
          await read(
            child,
            name ? name + '/' + child.name : child.name,
            files,
            depth + 1,
          )
      }
    }
  }
  for (const { entry, file } of entries) {
    if (entry?.isDirectory) {
      const files: { file: File; name: string }[] = []
      await read(entry, '', files)
      drafts.push({
        id: crypto.randomUUID(),
        kind: 'folder',
        name: entry.name,
        files,
      })
    } else if (entry?.isFile || file) {
      countFile()
      drafts.push(draftFile(file ?? (await entryFile(entry as FileSystemFileEntry))))
    }
  }
  return drafts
}

export function Composer({
  value,
  onChange,
  attachments,
  onAttachmentsChange,
  placeholder,
  label,
  minRows = 1,
  disabled,
  busy,
  submitLabel = '发送',
  onSubmit,
}: ComposerProps) {
  const [attachOpen, setAttachOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const folders = useRef<HTMLInputElement>(null)
  const draftRef = useRef(attachments)
  const dragDepth = useRef(0)
  useLayoutEffect(() => {
    draftRef.current = attachments
  }, [attachments])
  useLayoutEffect(() => {
    const field = textarea.current
    if (field) field.rows = minRows
    if (!field || CSS.supports('field-sizing', 'content')) return
    const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight) || 24
    for (
      let rows = minRows;
      rows < 10 && field.scrollHeight > field.clientHeight + lineHeight / 2;
      rows++
    )
      field.rows = rows + 1
  }, [minRows, value])

  function append(next: DraftAttachment[]) {
    if (!next.length) return
    const all = [...draftRef.current, ...next]
    if (
      all.reduce(
        (count, item) =>
          count + (item.kind === 'folder' ? Math.max(1, item.files.length) : 1),
        0,
      ) > MAX_IMPORTED_FILES
    ) {
      toaster.create({ title: '每条消息最多导入 100 个文件', type: 'error' })
      return
    }
    draftRef.current = all
    onAttachmentsChange(all)
  }

  async function drop(event: DragEvent<HTMLFormElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (disabled || busy || importing) return
    setImporting(true)
    try {
      append(await fromDrop(event.dataTransfer))
    } catch (error) {
      toaster.create({
        title: '无法导入附件',
        description: error instanceof Error ? error.message : undefined,
        type: 'error',
      })
    } finally {
      setImporting(false)
    }
  }

  const locked = disabled || busy || importing
  const canSend = !locked && (!!value.trim() || !!attachments.length)
  return (
    <form
      css={composerStyles}
      className='relay-composer'
      data-dragging={dragging || undefined}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSubmit()
      }}
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          ++dragDepth.current
          setDragging(true)
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDragLeave={() => {
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0
          setDragging(false)
        }
      }}
      onDrop={(event) => void drop(event)}>
      {!!attachments.length && (
        <ul className='relay-composer__attached' aria-label='待发送附件'>
          {attachments.map((draft) => (
            <DraftCard
              key={draft.id}
              draft={draft}
              disabled={locked}
              onRemove={() =>
                onAttachmentsChange(
                  attachments.filter((item) => item.id !== draft.id),
                )
              }
            />
          ))}
        </ul>
      )}
      <textarea
        ref={textarea}
        className='relay-composer__input'
        rows={minRows}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        disabled={disabled || busy}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const items = [...event.clipboardData.files]
          if (!locked && items.length) {
            if (!event.clipboardData.getData('text/plain')) event.preventDefault()
            append(items.map(draftFile))
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return
          event.preventDefault()
          if (canSend) onSubmit()
        }}
      />
      <div className='relay-composer__toolbar'>
        <div
          className='relay-composer__attach-group'
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setAttachOpen(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setAttachOpen(false)
              event.currentTarget.querySelector('button')?.focus()
            }
          }}>
          <button
            type='button'
            className='relay-composer__round'
            aria-label='添加附件'
            title='添加附件'
            aria-expanded={attachOpen}
            disabled={locked}
            onClick={() => setAttachOpen(!attachOpen)}>
            <Plus size={19} />
          </button>
          {attachOpen && (
            <div className='relay-composer__popover'>
              <button
                type='button'
                onClick={() => {
                  setAttachOpen(false)
                  files.current?.click()
                }}>
                <Image size={15} /> 添加图片或文件
              </button>
              <button
                type='button'
                onClick={() => {
                  setAttachOpen(false)
                  folders.current?.click()
                }}>
                <Folder size={15} /> 添加文件夹
              </button>
            </div>
          )}
        </div>
        <input
          ref={files}
          type='file'
          multiple
          hidden
          aria-label='选择图片或文件'
          onChange={(event) => {
            append([...(event.target.files ?? [])].map(draftFile))
            event.target.value = ''
          }}
        />
        <input
          ref={folders}
          type='file'
          multiple
          webkitdirectory=''
          hidden
          aria-label='选择附件文件夹'
          onChange={(event) => {
            append(fromFolderInput([...(event.target.files ?? [])]))
            event.target.value = ''
          }}
        />
        {(importing || dragging || busy) && (
          <span className='relay-composer__status' role='status'>
            {importing ? '正在读取附件…' : dragging ? '释放以添加附件' : '正在发送…'}
          </span>
        )}
        <button
          type='submit'
          className='relay-composer__round relay-composer__send'
          title={submitLabel}
          aria-label={submitLabel}
          disabled={!canSend}>
          <ArrowUp size={17} strokeWidth={2.4} />
        </button>
      </div>
    </form>
  )
}

function DraftCard({
  draft,
  disabled,
  onRemove,
}: {
  draft: DraftAttachment
  disabled?: boolean
  onRemove(): void
}) {
  const folder = draft.kind === 'folder'
  const name = folder ? draft.name : draft.file.name
  const preview =
    !folder && /^(?:image\/(?:png|jpeg|webp|gif))$/i.test(draft.file.type)
  return (
    <li className='relay-composer__card' title={name}>
      {preview ? (
        <ImagePreview blob={draft.file} name={name} />
      ) : folder ? (
        <Folder size={19} />
      ) : (
        <FileText size={19} />
      )}
      <div>
        <strong>{name}</strong>
        <small>
          {folder ? `${draft.files.length} 个文件` : preview ? '图片' : '文件'}
        </small>
      </div>
      <button
        type='button'
        className='relay-composer__round'
        disabled={disabled}
        onClick={onRemove}
        aria-label={'移除 ' + name}>
        <X size={15} />
      </button>
    </li>
  )
}

const composerStyles = css`
  position: relative;
  min-width: 0;
  padding: 10px 12px 8px;
  border: 1px solid #e3e3e3;
  border-radius: 24px;
  background: #fff;
  box-shadow: 0 3px 12px #0000000a;

  &[data-dragging] {
    border-color: #171717;
    outline: 2px dashed #a0a0a0;
    outline-offset: 2px;
  }

  .relay-composer__input {
    display: block;
    width: 100%;
    min-height: 1.6lh;
    max-height: 10lh;
    field-sizing: content;
    overflow-y: auto;
    border: 0;
    outline: 0;
    resize: none;
    padding: 4px 5px;
    font: inherit;
    line-height: 1.55;
    background: transparent;
    color: inherit;

    &::placeholder {
      color: #737373;
    }
  }

  .relay-composer__toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 4px;
  }
  .relay-composer__attach-group {
    position: relative;
  }

  .relay-composer__round {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;

    &:hover:not(:disabled) {
      background: #efefef;
    }
    &:disabled {
      opacity: 0.45;
      cursor: default;
    }
  }

  .relay-composer__send {
    margin-inline-start: auto;
    background: #171717;
    color: #fff;

    &:hover:not(:disabled) {
      background: #333;
    }
  }

  .relay-composer__popover {
    position: absolute;
    z-index: 31;
    bottom: 40px;
    left: 0;
    min-width: 165px;
    padding: 4px;
    border: 1px solid #ebebeb;
    border-radius: 12px;
    background: #fff;
    box-shadow: 0 8px 28px #0000001a;

    button {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 8px 10px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      text-align: start;
      font: inherit;
      white-space: nowrap;
      cursor: pointer;

      &:hover {
        background: #efefef;
      }
    }
  }

  .relay-composer__attached {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 0;
    margin: 0 0 7px;
    list-style: none;
  }
  .relay-composer__status {
    color: #5d5d5d;
    font-size: 0.85em;
  }

  .relay-composer__card {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 220px;
    min-width: 0;
    padding: 6px;
    border: 1px solid #ebebeb;
    border-radius: 12px;
    background: #fff;

    div {
      min-width: 0;
    }
    .relay-attachment__image {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      object-fit: cover;
    }
    strong {
      display: block;
      font-size: 0.85em;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    small {
      color: #5d5d5d;
    }
  }
`
