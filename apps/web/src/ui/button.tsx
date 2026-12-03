import { css } from '@emotion/react'
import type { ComponentProps } from 'react'

interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'default' | 'primary' | 'quiet' | 'danger'
}

// 用变体保留表单按钮和危险操作之间的视觉区别。
export function Button({
  variant = 'default',
  type = 'button',
  ...props
}: ButtonProps) {
  return <button type={type} data-variant={variant} css={buttonStyle} {...props} />
}

const buttonStyle = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-xs);
  min-height: 34px;
  padding: 5px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--bg-main);
  color: var(--text-primary);
  font-weight: 550;
  cursor: pointer;
  &:hover:not(:disabled) {
    background: var(--bg-hover);
  }
  &[data-variant='quiet'] {
    background: transparent;
    border-color: transparent;
    &:hover:not(:disabled) {
      background: var(--bg-hover);
    }
  }
  &[data-variant='primary'] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--text-inverse);
    &:hover:not(:disabled) {
      filter: brightness(0.88);
    }
  }
  &[data-variant='danger'] {
    color: var(--danger);
  }
  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`

export const actionIconStyle = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  &:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
`

export const menuPositionerStyle = css`
  z-index: var(--layer-menu);
`

export const menuContentStyle = css`
  min-width: 150px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--bg-main);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-popover);
`

export const menuItemStyle = css`
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  &[data-highlighted] {
    background: var(--bg-hover);
  }
  &[data-danger] {
    color: var(--danger);
  }
  &[data-disabled] {
    opacity: 0.5;
    cursor: not-allowed;
  }
`
