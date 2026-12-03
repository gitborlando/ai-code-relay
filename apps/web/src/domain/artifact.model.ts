import type { Artifact } from '@code/contracts'
import { Model, model, prop } from 'mobx-keystone'

// 保存单个阶段产物及其 DAG 依赖。
@model('code/Artifact')
export class ArtifactModel extends Model({
  // 产物标识。
  id: prop<Artifact['id']>(),
  // 阶段产物类别。
  kind: prop<Artifact['kind']>(),
  // 同类别的递增版本。
  version: prop<Artifact['version']>(),
  // 模型输出的完整文本。
  content: prop<Artifact['content']>(),
  // 产出时间。
  createdAt: prop<Artifact['createdAt']>(),
  // 直接依赖的父产物。
  parentIds: prop<Artifact['parentIds']>(),
  // 交叉复查的轮次。
  roundId: prop<Artifact['roundId']>(),
  // 本次执行的标识。
  runId: prop<Artifact['runId']>(),
  // 本次执行修改的文件。
  files: prop<Artifact['files']>(),
  // 可恢复执行前状态的检查点。
  checkpointRef: prop<Artifact['checkpointRef']>(),
}) {}
