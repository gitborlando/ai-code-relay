import type { useWorkbench } from './use-workbench'
import { resolveReference } from './resolve-reference'
type Context = ReturnType<typeof useWorkbench>
export const TaskForm = ({ ctx }: { ctx: Context }) => {
  const {
    workspace,
    taskId,
    setTaskId,
    setError,
    taskName,
    setTaskName,
    reference,
    setReference,
    requirement,
    setRequirement,
    uploadImages,
    busy,
    images,
    setImages,
    run,
    agent,
    service,
    data,
  } = ctx
  if (!workspace) return null
  return (
    <section className='panel stack'>
      <div className='row between'>
        <h3>任务</h3>
      </div>
      <div className='row'>
        {workspace.tasks.map((t) => (
          <button
            className={t.id === taskId ? 'active' : ''}
            key={t.id}
            onClick={() => {
              setTaskId(t.id)
              setError('')
            }}>
            {t.name}
          </button>
        ))}
      </div>
      <div className='grid'>
        <input
          value={taskName}
          onChange={(e) => setTaskName(e.target.value)}
          placeholder='新任务名称'
        />
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder='VS Code 引用：路径、行号或代码'
        />
      </div>
      <textarea
        value={requirement}
        onChange={(e) => setRequirement(e.target.value)}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files).filter((file) =>
            file.type.startsWith('image/'),
          )
          if (files.length) {
            e.preventDefault()
            void uploadImages(files)
          }
        }}
        rows={3}
        placeholder='描述需求，可粘贴图片…'
      />
      <label>
        上传图片
        <input
          type='file'
          accept='image/*'
          multiple
          disabled={busy}
          onChange={(e) => {
            const files = Array.from(e.target.files || [])
            e.target.value = ''
            if (files.length) void uploadImages(files)
          }}
        />
      </label>
      {images.map((image) => (
        <div key={image.hash}>
          {image.name}：已上传 Blob{' '}
          <button
            onClick={() =>
              setImages((current) =>
                current.filter((item) => item.hash !== image.hash),
              )
            }>
            移除
          </button>
        </div>
      ))}
      <div className='row'>
        <button
          className='primary'
          disabled={busy || (!requirement.trim() && !images.length)}
          onClick={() =>
            run(async () => {
              const resolvedRequirement = /File:/.test(requirement)
                ? await resolveReference(
                    agent,
                    workspace.id,
                    service.roots(workspace.id),
                    requirement,
                    true,
                  )
                : { text: requirement, warning: '' }
              const resolved = reference.trim()
                ? await resolveReference(
                    agent,
                    workspace.id,
                    service.roots(workspace.id),
                    reference,
                  )
                : { text: '', warning: '' }
              const t = data.createTask(
                workspace.id,
                taskName.trim() || requirement.trim().slice(0, 30) || '图片任务',
                resolvedRequirement.text +
                  (resolved.text ? '\n\n' + resolved.text : ''),
                images,
              )
              setTaskId(t.id)
              setTaskName('')
              setRequirement('')
              setReference('')
              setImages([])
              const warning = [resolvedRequirement.warning, resolved.warning]
                .filter(Boolean)
                .join('；')
              if (warning) setError(warning)
            })
          }>
          新建任务
        </button>
      </div>
    </section>
  )
}
