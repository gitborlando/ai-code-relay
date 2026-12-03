import { css } from '@emotion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from './button'
import { Dialog } from './dialog'

// 需要用户确认的操作文案。
interface ConfirmOptions {
  title: string
  description: string
  confirmLabel?: string
}

// 提供可 await 的确认操作及其局部对话框。
export function useConfirmation() {
  const [request, setRequest] = useState<ConfirmOptions>()
  const resolver = useRef<(result: boolean) => void>(undefined)
  useEffect(
    () => () => {
      resolver.current?.(false)
    },
    [],
  )
  // 每次打开时替换此前未完成的确认。
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false)
        resolver.current = resolve
        setRequest(options)
      }),
    [],
  )
  // 关闭窗口时完成等待中的调用。
  const settle = (answer: boolean) => {
    resolver.current?.(answer)
    resolver.current = undefined
    setRequest(undefined)
  }
  const confirmationActionsStyle = css`
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  `

  return {
    confirm,
    confirmation: request && (
      <Dialog
        title={request.title}
        description={request.description}
        open
        onOpenChange={(open) => {
          if (!open) settle(false)
        }}>
        <div css={confirmationActionsStyle}>
          <Button autoFocus onClick={() => settle(false)}>
            取消
          </Button>
          <Button variant='danger' onClick={() => settle(true)}>
            {request.confirmLabel ?? '确认'}
          </Button>
        </div>
      </Dialog>
    ),
  }
}
