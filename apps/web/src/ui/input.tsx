import { css } from '@emotion/react'
import type { ComponentProps } from 'react'

// 渲染单行文字输入。
export function Input({ ...props }: ComponentProps<'input'>) {
  return <input css={inputStyle} {...props} />
}

// 渲染多行正文输入。
export function Textarea({ ...props }: ComponentProps<'textarea'>) {
  return <textarea css={textareaStyle} {...props} />
}

const inputStyle = css`
  width: 100%;
  min-width: 0;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-main);
  color: var(--text-primary);
  padding: 8px 10px;
  &::placeholder {
    color: var(--text-muted);
  }
`

const textareaStyle = css`
  ${inputStyle};
  resize: vertical;
  display: block;
  line-height: 1.55;
`
