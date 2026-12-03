import {
  AppError,
  TaskSchema,
  type Artifact,
  type ArtifactKind,
  type Column,
  type Task,
} from '@code/contracts'
import { computed } from 'mobx'
import { getSnapshot, Model, model, modelAction, prop } from 'mobx-keystone'
import { ArtifactModel } from './artifact.model'
import { ColumnModel } from './column.model'
import { NoteModel } from './note.model'

// 一个操作的可用状态及其禁用原因。
interface Capability {
  enabled: boolean
  reason?: string
}

// 构造阶段检查结果。
function capability(value: unknown, reason: string): Capability {
  return value ? { enabled: true } : { enabled: false, reason }
}

// 判断产物是否精确依赖给出的父节点。
function fromParents(artifact: ArtifactModel, parentIds: string[]) {
  return (
    artifact.parentIds.length === parentIds.length &&
    parentIds.every((id) => artifact.parentIds.includes(id))
  )
}

// 负责单任务的会话、旁注和阶段产物 DAG。
@model('code/Task')
export class TaskModel extends Model({
  // 任务标识。
  id: prop<Task['id']>(),
  // 工作区显示的任务名称。
  name: prop<Task['name']>(),
  // 所有阶段共享的原始需求。
  requirement: prop<Task['requirement']>(),
  // 原始需求的图片附件。
  attachments: prop<Task['attachments']>(),
  // 五个主栏会话。
  columns: prop<Record<Column, ColumnModel>>(),
  // 附着在主栏消息上的旁注。
  notes: prop<NoteModel[]>(() => []),
  // 按添加顺序保存的产物节点。
  artifacts: prop<ArtifactModel[]>(() => []),
  // 最近业务变更时间。
  updatedAt: prop<Task['updatedAt']>(),
}) {
  // 按版本查找指定类别的最近产物。
  latestArtifact(kind: ArtifactKind) {
    return this.artifacts.reduce<ArtifactModel | undefined>(
      (latest, item) =>
        item.kind === kind && (!latest || item.version >= latest.version)
          ? item
          : latest,
      undefined,
    )
  }

  // 最新 A 方案。
  @computed get latestProposalA() {
    return this.latestArtifact('proposalA')
  }
  // 最新 B 方案。
  @computed get latestProposalB() {
    return this.latestArtifact('proposalB')
  }

  // 只采纳针对当前 A/B 方案的最近一轮交叉复查。
  @computed get currentReviewRound() {
    const a = this.latestProposalA
    const b = this.latestProposalB
    if (!a || !b) return undefined
    const parentIds = [a.id, b.id]
    const reviews = [...this.artifacts]
      .reverse()
      .filter(
        (item) =>
          item.roundId &&
          (item.kind === 'reviewA' || item.kind === 'reviewB') &&
          fromParents(item, parentIds),
      )
    const roundId = reviews[0]?.roundId
    if (!roundId) return undefined
    return {
      roundId,
      reviewA: reviews.find(
        (item) => item.roundId === roundId && item.kind === 'reviewA',
      ),
      reviewB: reviews.find(
        (item) => item.roundId === roundId && item.kind === 'reviewB',
      ),
    }
  }

  // 当前合并优先使用完整复查对，否则使用原方案对。
  @computed get mergeInputs() {
    const round = this.currentReviewRound
    if (round?.reviewA && round.reviewB)
      return { mode: 'reviews', left: round.reviewA, right: round.reviewB }
    if (this.latestProposalA && this.latestProposalB)
      return {
        mode: 'proposals',
        left: this.latestProposalA,
        right: this.latestProposalB,
      }
    return undefined
  }

  // 取最近执行清单，血缘过期时不进入执行。
  @computed get latestExecutionPlan() {
    return this.latestArtifact('executionPlan')
  }
  // 取最近一次产生的变更集。
  @computed get latestChangeSet() {
    return this.latestArtifact('changeSet')
  }
  // 取最近一次产生的复查报告。
  @computed get latestReviewReport() {
    return this.latestArtifact('reviewReport')
  }

  // 汇总阶段的前置条件与不可用原因。
  @computed get stageCapabilities() {
    const inputs = this.mergeInputs
    const plan = this.latestExecutionPlan
    const change = this.latestChangeSet
    const review = this.latestReviewReport
    // 旧快照的后续产物没有血缘，保留其可操作性。
    const validPlan =
      plan &&
      (!plan.parentIds.length ||
        (inputs && fromParents(plan, [inputs.left.id, inputs.right.id])))
    const validChange =
      validPlan &&
      change &&
      (!change.parentIds.length || fromParents(change, [plan?.id ?? '']))
    const validReview =
      validChange &&
      review &&
      (!review.parentIds.length || fromParents(review, [change?.id ?? '']))
    return {
      canPropose: capability(this.requirement.trim(), '请先输入任务要求'),
      canCrossReview: capability(
        this.latestProposalA && this.latestProposalB,
        '请先生成 A/B 方案',
      ),
      canMerge: capability(inputs, '请先生成 A/B 方案'),
      canExecute: capability(validPlan, '请先生成当前方案的执行清单'),
      canReview: capability(validChange, '请先执行当前清单'),
      canRework: capability(validReview, '请先复查当前改动'),
    }
  }

  // 添加一个新产物，只能依赖已经存在的节点。
  @modelAction addArtifact(
    kind: ArtifactKind,
    content: string,
    extra: Partial<
      Pick<Artifact, 'parentIds' | 'roundId' | 'runId' | 'files' | 'checkpointRef'>
    > = {},
  ) {
    const parentIds = [...new Set(extra.parentIds ?? [])]
    if (parentIds.some((id) => !this.artifacts.some((item) => item.id === id)))
      throw new AppError('STAGE_PRECONDITION_FAILED', '找不到产物依赖')
    const now = Date.now()
    const artifact = new ArtifactModel({
      ...structuredClone(extra),
      id: crypto.randomUUID(),
      kind,
      version: (this.latestArtifact(kind)?.version ?? 0) + 1,
      content,
      createdAt: now,
      parentIds,
    })
    this.artifacts.push(artifact)
    this.updatedAt = now
    return artifact
  }

  // 在已有的主栏消息旁创建独立会话。
  @modelAction createNote(column: Column, messageId: string) {
    if (!this.columns[column].messages.some((item) => item.id === messageId))
      throw new AppError('NOT_FOUND', '找不到主栏消息')
    const note = new NoteModel({
      id: crypto.randomUUID(),
      column,
      messageId,
      selection: { ...this.columns[column].selection },
    })
    this.notes.push(note)
    this.touch()
    return note
  }

  // 删除单条旁注。
  @modelAction removeNote(noteId: string) {
    const index = this.notes.findIndex((item) => item.id === noteId)
    if (index < 0) return
    this.notes.splice(index, 1)
    this.touch()
  }

  // 查找与单条主栏消息关联的所有旁注。
  notesForMessage(messageId: string) {
    return this.notes.filter((note) => note.messageId === messageId)
  }

  // 标记会话等子模型发生了业务变更。
  @modelAction touch() {
    this.updatedAt = Date.now()
  }

  // 输出跨层使用的干净任务快照。
  toDomainSnapshot(): Task {
    return TaskSchema.parse(getSnapshot(this))
  }

  // 从已校验的任务快照恢复所有独立子模型。
  static fromDomain({ columns, notes, artifacts, ...task }: Task) {
    return new TaskModel({
      ...task,
      columns: {
        proposalA: ColumnModel.fromDomain('proposalA', columns.proposalA),
        proposalB: ColumnModel.fromDomain('proposalB', columns.proposalB),
        merge: ColumnModel.fromDomain('merge', columns.merge),
        execution: ColumnModel.fromDomain('execution', columns.execution),
        review: ColumnModel.fromDomain('review', columns.review),
      },
      notes: notes.map(NoteModel.fromDomain),
      artifacts: artifacts.map((artifact) => new ArtifactModel(artifact)),
    })
  }

  // 创建仅包含原始需求的空任务。
  static create(
    name: string,
    requirement: string,
    attachments: Task['attachments'],
  ) {
    // 每栏持有独立的选择与历史。
    const emptyColumn = (key: Column) =>
      new ColumnModel({ key, selection: { model: '', thinkingEffort: '' } })
    return new TaskModel({
      id: crypto.randomUUID(),
      name,
      requirement,
      attachments: structuredClone(attachments),
      updatedAt: Date.now(),
      columns: {
        proposalA: emptyColumn('proposalA'),
        proposalB: emptyColumn('proposalB'),
        merge: emptyColumn('merge'),
        execution: emptyColumn('execution'),
        review: emptyColumn('review'),
      },
    })
  }
}
