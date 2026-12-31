import { useLeaveWarning } from '../../shared/forms/leave-warning'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Entry } from '../../../domain/core/model'
import { activeDialog, requestDialogClose } from '../../shared/core/screen-history'
import type { EditorStep } from '../../shared/core/screen-history'
import type { FormRequest } from '../../shared/core/types'
import type { useNavigation } from '../navigation/use-navigation'

interface EditorVisit {
  id: number
  step: EditorStep
  saving: boolean
}
export function useEditor(
  navigation: ReturnType<typeof useNavigation>,
  refreshCalendar: () => string,
  closeMenu: () => void,
  reportSaved: (text?: string) => void,
) {
  const { screenHistory, view, changeView } = navigation
  const [form, setForm] = useState<{ id: number; request: FormRequest }>(),
    [selected, setSelected] = useState<{ id: number; entry: Entry }>()
  const [failedFormId, setFailedFormId] = useState<number>()
  const [savingEditorId, setSavingEditorId] = useState<number>()
  const editorIndex = useRef(0)
  const discardGuard = useRef<(() => boolean) | undefined>(undefined),
    editor = useRef<EditorVisit | undefined>(undefined)
  const pendingEditorBack = useRef<(() => void) | undefined>(undefined)
  const [discard, setDiscard] = useState<(() => void) | null>(null)
  // Claim synchronously, before React renders the busy button or a file read
  // starts. All close paths consult the same editor visit, not the button.
  const beginSave = (id: number) => {
    const visit = editor.current
    if (visit?.id !== id || visit.saving) return
    visit.saving = true
    setSavingEditorId(id)
    setDiscard(null)
    return () => {
      visit.saving = false
      if (editor.current === visit) setSavingEditorId(undefined)
    }
  }
  const beforeExit = (next: () => void) => {
    const visit = editor.current
    if (visit?.saving) return
    if (visit?.step === 'form' && discardGuard.current?.()) {
      setDiscard(() => () => {
        if (editor.current === visit && !visit.saving) next()
      })
    } else next()
  }
  const onScreen = (next: () => void) => {
    if (!screenHistory.current) return
    if (pendingEditorBack.current) pendingEditorBack.current = next
    else next()
  }
  const clearEditor = () => {
    editor.current = undefined
    setForm(undefined)
    setSelected(undefined)
    setDiscard(null)
    setSavingEditorId(undefined)
  }
  const dismissEditor = (next?: () => void) => {
    if (!editor.current) {
      if (next) onScreen(next)
      return
    }
    clearEditor()
    if (screenHistory.current?.editor) {
      pendingEditorBack.current = () => next?.()
      history.back()
    } else next?.()
  }
  useLeaveWarning(() => !!editor.current?.saving)
  const back = (event: PopStateEvent) => {
    const destination = screenHistory.follow(event.state)
    const completeClose = pendingEditorBack.current
    if (completeClose) {
      pendingEditorBack.current = undefined
      if (!destination) screenHistory.ignoreUnknown(view)
      completeClose()
      return
    }
    const activeEditor = editor.current
    const dialog = activeDialog()
    if (activeEditor) {
      if (activeEditor.saving) {
        screenHistory.rearm(view, activeEditor.step, destination)
        return
      }
      if (discard || dialog?.parentElement?.closest('dialog:modal')) {
        screenHistory.rearm(view, activeEditor.step, destination)
        if (discard) setDiscard(null)
        else if (dialog) requestDialogClose(dialog)
        return
      }
      if (activeEditor.step === 'form' && discardGuard.current?.()) {
        screenHistory.rearm(view, 'form', destination)
        setDiscard(() => () => {
          if (editor.current === activeEditor && !activeEditor.saving) dismissEditor()
        })
        return
      }
      clearEditor()
    } else if (dialog && destination?.frame !== view) {
      // A screen-owned statement dialog can have an unsaved draft too.
      // Let its existing close guard decide before leaving this screen.
      screenHistory.rearm(view, undefined, destination)
      requestDialogClose(dialog)
      return
    }
    if (!destination) {
      screenHistory.ignoreUnknown(view)
      return
    }
    if (destination.editor) screenHistory.dropEditor(destination.frame)
    changeView(destination.frame)
  }
  useEditorHistory(screenHistory, editor, pendingEditorBack, back)
  const open = (request: FormRequest) =>
    beforeExit(() =>
      onScreen(() => {
        refreshCalendar()
        setSelected(undefined)
        closeMenu()
        screenHistory.openEditor(view, 'form')
        const id = ++editorIndex.current
        editor.current = { id, step: 'form', saving: false }
        setForm({ id, request })
      }),
    )
  const inspect = (entry: Entry) =>
    beforeExit(() =>
      onScreen(() => {
        setForm(undefined)
        closeMenu()
        screenHistory.openEditor(view, 'detail')
        const id = ++editorIndex.current
        editor.current = { id, step: 'detail', saving: false }
        setSelected({ id, entry })
      }),
    )
  const finishEditor = (id: number, text?: string) => {
    if (editor.current?.id === id) dismissEditor()
    reportSaved(text)
  }
  const closeEditor = () => beforeExit(dismissEditor)

  return {
    form,
    selected,
    failedFormId,
    setFailedFormId,
    savingEditorId,
    discardGuard,
    discard,
    setDiscard,
    beginSave,
    beforeExit,
    dismissEditor,
    open,
    inspect,
    finishEditor,
    closeEditor,
  }
}

function useEditorHistory(
  screenHistory: ReturnType<typeof useNavigation>['screenHistory'],
  editor: React.RefObject<EditorVisit | undefined>,
  pendingEditorBack: React.RefObject<(() => void) | undefined>,
  back: (event: PopStateEvent) => void,
) {
  useLayoutEffect(() => {
    const stopHistory = screenHistory.start()
    return () => {
      editor.current = undefined
      pendingEditorBack.current = undefined
      stopHistory()
    }
  }, [screenHistory, editor, pendingEditorBack])
  const latestBack = useRef(back)
  useLayoutEffect(() => {
    latestBack.current = back
  }, [back])
  useLayoutEffect(() => {
    const onBack = (event: PopStateEvent) => latestBack.current(event)
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
}
