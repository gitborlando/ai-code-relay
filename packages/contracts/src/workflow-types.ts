// 各栏的角色权限在工具调用时单独校验。
export type Role = 'proposer' | 'merger' | 'executor' | 'reviewer'
export type MainSlot = 'proposalA' | 'proposalB' | 'merge' | 'execute' | 'review'
export type ArtifactKind =
  | 'proposal'
  | 'crossReview'
  | 'executionPlan'
  | 'changeSet'
  | 'review'

// 阶段之间只交接明确版本的产物。
export interface Artifact {
  id: string
  kind: ArtifactKind
  sourceSlot: MainSlot
  content: string
  createdAt: number
  roundId?: string
  runId?: string
}
