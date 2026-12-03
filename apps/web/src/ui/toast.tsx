import { css } from '@emotion/react'
import { createToaster, Toast, Toaster } from '@ark-ui/react/toast'
import { Portal } from '@ark-ui/react/portal'
import { Button } from './button'

// 应用共享的短时通知队列。
export const toaster = createToaster({
  placement: 'bottom-end',
  overlap: false,
  gap: 10,
})

// 渲染状态通知并保持工作台交互。
export function ToastHost() {
  return (
    <Portal>
      <Toaster toaster={toaster} css={toasterStyle}>
        {(toast) => (
          <Toast.Root css={toastStyle}>
            <div>
              <Toast.Title css={titleStyle}>{toast.title}</Toast.Title>
              <Toast.Description>{toast.description}</Toast.Description>
            </div>
            <Toast.CloseTrigger asChild>
              <Button variant='quiet' aria-label='关闭通知'>
                ×
              </Button>
            </Toast.CloseTrigger>
          </Toast.Root>
        )}
      </Toaster>
    </Portal>
  )
}

const toasterStyle = css`
  z-index: var(--layer-toast);
`

const toastStyle = css`
  max-width: min(420px, 92vw);
  min-width: 240px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-strong);
  background: var(--bg-main);
  box-shadow: 0 4px 24px #0002;
  color: var(--text-primary);
  padding: var(--space-md);
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
`

const titleStyle = css`
  font-weight: 650;
`
