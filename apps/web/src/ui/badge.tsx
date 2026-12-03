import { css } from '@emotion/react'
import type { ComponentProps } from 'react'

// 低干扰的简短状态标志。
export function Badge({
  tone = 'muted',
  ...props
}: ComponentProps<'span'> & { tone?: 'muted' | 'success' | 'danger' | 'warning' }) {
  const badgeStyle = css`
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 999px;
    align-items: center;
    padding: 2px 7px;
    font-size: 0.9em;
    white-space: nowrap;
    color: var(--text-muted);
    &[data-tone='success'] {
      color: var(--success);
    }
    &[data-tone='danger'] {
      color: var(--danger);
    }
    &[data-tone='warning'] {
      color: var(--warning);
    }
  `

  return <span css={badgeStyle} data-tone={tone} {...props} />
}
