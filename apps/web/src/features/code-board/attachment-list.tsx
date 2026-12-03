import { css } from '@emotion/react'
import { Download, FileText, Folder, Image as ImageIcon } from 'lucide-react'
import { AppError, type Message } from '@code/contracts'
import { useEffect, useState } from 'react'
import { useContainer } from '../../app/context'
import { readLocalAttachment } from '../../infra/persistence/local-attachments'
import { Dialog } from '../../ui'
type Attachment = NonNullable<Message['attachments']>[number]

export function ImagePreview({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const current = URL.createObjectURL(blob)
    setUrl(current)
    return () => URL.revokeObjectURL(current)
  }, [blob])
  return url ? (
    <img className='relay-attachment__image' src={url} alt={name} />
  ) : (
    <ImageIcon size={20} />
  )
}

function AttachmentCard({ attachment }: { attachment: Attachment }) {
  const { commands } = useContainer()
  const [preview, setPreview] = useState<Blob>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (attachment.type !== 'attachment') return
    const { hash, mime } = attachment
    const request = new AbortController()
    void commands
      .readImage(hash, request.signal)
      .then((blob) => {
        if (!request.signal.aborted) setPreview(blob.slice(0, blob.size, mime))
      })
      .catch(() => {})
    return () => request.abort()
  }, [attachment, commands])

  async function download(hash: string, name: string) {
    await commands.perform(async () => {
      const blob = await readLocalAttachment(hash)
      if (!blob) throw new AppError('BLOB_NOT_FOUND', '当前设备没有附件副本')
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name.split('/').at(-1) ?? name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 5_000)
    })
  }

  const Icon =
    attachment.type === 'folder'
      ? Folder
      : attachment.type === 'attachment'
        ? ImageIcon
        : FileText
  const label =
    attachment.type === 'folder'
      ? `${attachment.files.length} 个文件`
      : attachment.type === 'attachment'
        ? '图片'
        : '文件'
  return (
    <li>
      <button
        className='relay-attachment__card'
        type='button'
        onClick={() => {
          if (attachment.type === 'file')
            void download(attachment.hash, attachment.name)
          else setOpen(true)
        }}
        title={attachment.name}>
        {preview ? (
          <ImagePreview blob={preview} name='' />
        ) : (
          <span className='relay-attachment__icon'>
            <Icon size={19} />
          </span>
        )}
        <span className='relay-attachment__meta'>
          <strong>{attachment.name}</strong>
          <small>{label}</small>
        </span>
      </button>
      {open && (
        <Dialog title={attachment.name} open={open} onOpenChange={setOpen} wide>
          {attachment.type === 'folder' && (
            <ul css={filesStyles}>
              {attachment.files.map((file) => (
                <li key={file.name}>
                  <button
                    type='button'
                    onClick={() => void download(file.hash, file.name)}>
                    <Download size={15} />
                    {file.name}
                  </button>
                </li>
              ))}
              {!attachment.files.length && <li>空文件夹</li>}
            </ul>
          )}
          {attachment.type === 'attachment' &&
            (preview ? (
              <div css={previewStyles}>
                <ImagePreview blob={preview} name={attachment.name} />
              </div>
            ) : (
              <p>当前设备无法读取这张图片。</p>
            ))}
        </Dialog>
      )}
    </li>
  )
}

export function AttachmentList({
  attachments,
}: {
  attachments: Message['attachments']
}) {
  if (!attachments?.length) return null
  return (
    <ul className='relay-attachment' css={attachmentStyles} aria-label='消息附件'>
      {attachments.map((attachment, index) => (
        <AttachmentCard
          key={`${attachment.type}:${attachment.name}:${index}`}
          attachment={attachment}
        />
      ))}
    </ul>
  )
}

const previewStyles = css`
  img {
    width: 100%;
    height: auto;
    max-height: 70vh;
    object-fit: contain;
  }
`
const filesStyles = css`
  list-style: none;
  padding: 0;

  button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;

    &:hover {
      background: #f4f4f4;
    }
  }
`

const attachmentStyles = css`
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin: 0 0 8px;
  padding: 0;
  list-style: none;

  .relay-attachment__card {
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 240px;
    padding: 7px 10px 7px 7px;
    border: 1px solid #ebebeb;
    border-radius: 14px;
    background: #fff;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;

    &:hover {
      background: #f9f9f9;
    }
  }

  .relay-attachment__image,
  .relay-attachment__icon {
    width: 36px;
    height: 36px;
    flex: 0 0 auto;
    border-radius: 8px;
  }
  .relay-attachment__image {
    display: block;
    object-fit: cover;
  }
  .relay-attachment__icon {
    display: grid;
    place-items: center;
    color: #5d5d5d;
    background: #f0f0f0;
  }
  .relay-attachment__meta {
    min-width: 0;
  }
  strong {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.88em;
  }
  small {
    display: block;
    color: #5d5d5d;
  }
`
