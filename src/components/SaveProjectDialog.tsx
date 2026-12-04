import { useState } from 'react'
import { FileArchive } from 'lucide-react'
import { downloadCurrentProject, EMBED_DEFAULT_LIMIT } from '../app/project-file'
import { toast } from '../app/toast'
import { useT } from '../i18n'
import { formatBytes, safeFileName } from '../lib/media'
import { getMedia } from '../state/media'
import { setUi, useProject, useUi } from '../state/store'
import { Button, Dialog, Toggle } from './ui'

/** Editor → "Save project file": download the open project as one .ocproj file. */
export function SaveProjectDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'project')
  const name = useProject((p) => p.name)
  const mediaSize = useProject((p) => p.media?.size ?? 0)
  const big = mediaSize > EMBED_DEFAULT_LIMIT
  const [include, setInclude] = useState<boolean | null>(null)
  const includeMedia = include ?? !big
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    if (progress != null) return
    setError(null)
    setUi({ dialog: null })
  }

  const save = async () => {
    setError(null)
    setProgress(0)
    try {
      await downloadCurrentProject({ includeMedia: includeMedia && !!getMedia(), onProgress: (p) => setProgress(p) })
      toast(t('projfile.saved', { name: safeFileName(name) }), { kind: 'success' })
      setUi({ dialog: null })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setProgress(null)
    }
  }

  return (
    <Dialog open={open} onClose={close} title={t('projfile.save')}>
      <div className="space-y-4" data-testid="save-project-dialog">
        <p className="text-sm text-muted">{t('projfile.save.lede')}</p>
        <Toggle
          label={t('projfile.includeVideo')}
          checked={includeMedia}
          onChange={setInclude}
          hint={big ? t('projfile.includeVideo.big', { size: formatBytes(mediaSize) }) : t('projfile.includeVideo.d', { size: formatBytes(mediaSize) })}
        />
        {error && (
          <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
            {error}
          </p>
        )}
        <Button variant="primary" size="lg" className="w-full" onClick={save} disabled={progress != null} data-testid="save-project-download">
          <FileArchive className="size-4" />
          <span aria-live="polite">{progress != null ? t('projfile.packing', { pct: Math.round(progress * 100) }) : t('projfile.download')}</span>
        </Button>
      </div>
    </Dialog>
  )
}
