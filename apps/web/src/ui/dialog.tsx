import { css } from '@emotion/react'
import { Dialog as ArkDialog } from '@ark-ui/react/dialog'
import { Portal } from '@ark-ui/react/portal'
import type { ReactNode } from 'react'
import { Button } from './button'

interface DialogProps {
  title: string
  description?: string
  open: boolean
  onOpenChange(open: boolean): void
  children: ReactNode
  wide?: boolean
}

// 通过 Ark 管理弹窗焦点、关闭和可访问标签。
export function Dialog({
  title,
  description,
  open,
  onOpenChange,
  children,
  wide,
}: DialogProps) {
  return (
    <ArkDialog.Root
      open={open}
      onOpenChange={(event) => onOpenChange(event.open)}
      lazyMount
      unmountOnExit>
      <Portal>
        <ArkDialog.Backdrop css={backdropStyle} />
        <ArkDialog.Positioner css={positionerStyle}>
          <ArkDialog.Content css={contentStyle} data-wide={wide ? '' : undefined}>
            <div css={headingStyle}>
              <ArkDialog.Title css={titleStyle}>{title}</ArkDialog.Title>
              <ArkDialog.CloseTrigger asChild>
                <Button variant='quiet' aria-label='关闭'>
                  ×
                </Button>
              </ArkDialog.CloseTrigger>
            </div>
            {description && (
              <ArkDialog.Description css={descriptionStyle}>
                {description}
              </ArkDialog.Description>
            )}
            <div css={bodyStyle}>{children}</div>
          </ArkDialog.Content>
        </ArkDialog.Positioner>
      </Portal>
    </ArkDialog.Root>
  )
}

const backdropStyle = css`
  position: fixed;
  inset: 0;
  background: #10181f66;
  z-index: var(--layer-dialog);
`

const positionerStyle = css`
  position: fixed;
  inset: 0;
  z-index: calc(var(--layer-dialog) + 1);
  display: grid;
  place-items: center;
  padding: var(--space-lg);
`

const contentStyle = css`
  width: min(100%, 530px);
  max-height: 90dvh;
  overflow: auto;
  background: var(--bg-main);
  color: var(--text-primary);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-strong);
  padding: var(--space-xl);
  box-shadow: var(--shadow-popover);
  &[data-wide] {
    width: min(100%, 850px);
  }
`

const headingStyle = css`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
`

const titleStyle = css`
  margin: 0;
  font-size: 20px;
`

const descriptionStyle = css`
  color: var(--text-secondary);
`

const bodyStyle = css`
  margin-top: 16px;
`
