import { css, Global, ThemeProvider } from '@emotion/react'
import { observer } from 'mobx-react-lite'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GlobalStyles, ToastHost, lightTheme } from '../ui'
import { App } from './app'
import { createAppContainer, type AppContainer } from './container'
import { AppProvider } from './context'

// 将浏览器保存的主题绑定到已完成启动的应用。
const Root = observer(function Root({ container }: { container: AppContainer }) {
  const { fontSize } = container.connections.values
  const fontStyles = css`
    :root {
      font-size: ${fontSize}px;
    }
  `
  return (
    <ThemeProvider theme={lightTheme}>
      <GlobalStyles />
      <Global styles={fontStyles} />
      <AppProvider container={container}>
        <App />
      </AppProvider>
      <ToastHost />
    </ThemeProvider>
  )
})

// 轻量启动屏在读取 IndexedDB 时先提供可见反馈。
function Startup({ error }: { error?: string }) {
  return (
    <ThemeProvider theme={lightTheme}>
      <GlobalStyles />
      <main css={startupStyles} aria-live='polite'>
        <h1>Code Relay</h1>
        <p>{error ?? '正在加载本机工作区…'}</p>
        {error && (
          <button type='button' onClick={() => location.reload()}>
            重新加载
          </button>
        )}
      </main>
    </ThemeProvider>
  )
}

const startupStyles = css`
  max-width: 540px;
  margin: 80px auto;
  padding: 24px;
`

// 水合结束后再让任务和同步操作进入交互状态。
async function start() {
  const element = document.getElementById('root')
  if (!element) throw new Error('找不到工作台页面入口')
  const root = createRoot(element)
  root.render(<Startup />)
  try {
    const container = await createAppContainer()
    root.render(
      <StrictMode>
        <Root container={container} />
      </StrictMode>,
    )
  } catch (error) {
    root.render(
      <Startup error={error instanceof Error ? error.message : '工作台无法加载'} />,
    )
  }
}

void start()
