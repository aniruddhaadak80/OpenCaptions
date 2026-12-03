import { useEffect } from 'react'
import '../captions/fonts'
import '@fontsource-variable/geist-mono'
import { Editor } from '../components/Editor'
import { Landing } from '../components/Landing'
import { PwaToast } from '../components/PwaToast'
import { startAutosave } from '../state/persist'
import { useHasProject } from '../state/store'

export function App() {
  const hasProject = useHasProject()
  useEffect(() => startAutosave(), [])
  return (
    <>
      {hasProject ? <Editor /> : <Landing />}
      <PwaToast />
    </>
  )
}
