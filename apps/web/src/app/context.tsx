import { createContext, useContext, type ReactNode } from 'react'
import { AppError } from '@code/contracts'
import type { AppContainer } from './container'

// 应用唯一的领域和基础设施容器引用。
const containerContext = createContext<AppContainer | null>(null)

// 注入完成 hydration 的应用依赖。
export function AppProvider({
  container,
  children,
}: {
  container: AppContainer
  children: ReactNode
}) {
  return (
    <containerContext.Provider value={container}>
      {children}
    </containerContext.Provider>
  )
}

// 读取应用容器。
export function useContainer() {
  const value = useContext(containerContext)
  if (!value) throw new AppError('INTERNAL_ERROR', '工作台应用容器未启动')
  return value
}

// 读取应用命令。
export function useCommands() {
  return useContainer().commands
}
// 读取工作台领域根。
export function useWorkbenchModel() {
  return useContainer().workbench
}
// 读取与视图生命周期无关的运行态。
export function useRunStore() {
  return useContainer().runs
}
