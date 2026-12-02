import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../components/app'

const root = document.getElementById('root')
if (!root) throw new Error('找不到页面入口')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
