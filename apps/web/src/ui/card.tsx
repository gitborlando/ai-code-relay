import { css } from '@emotion/react'
import type { ComponentProps } from 'react'

// 统一面板边框与背景。
export function Card({ ...props }: ComponentProps<'div'>) {
  const cardStyle = css`
    min-width: 0;
    padding: var(--space-lg);
    background: var(--bg-main);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
  `

  return <div css={cardStyle} {...props} />
}
