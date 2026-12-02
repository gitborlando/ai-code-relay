// 根目录只保存在本机，不进入云端数据。
export interface LocalRoot {
  id: string
  label: string
  absolutePath: string
}

// 文件操作始终通过工作区和根目录限定范围。
export interface FileLocation {
  workspaceId: string
  rootId: string
  relativePath: string
}

// 读取文件时可指定行号范围。
export interface FileReadRequest extends FileLocation {
  startLine?: number
  endLine?: number
}
