/**
 * Delete confirmation modal: the instruction's original words verbatim, and the second click
 * required to act. The shell decides whether to act; this only renders the two buttons.
 */
import * as React from 'react'
import type { InstructionReading } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import { ModalShell } from '../shared/widgets.tsx'

export function DeleteConfirm(props: {
  readonly instruction: InstructionReading
  readonly said: string
  readonly onCancel: () => void
  readonly onConfirm: () => void
}): React.ReactElement {
  const t = useT()
  return (
    <ModalShell labelId="ins-del-name" name={t('notes.delete.name')} onClose={props.onCancel}>
      <blockquote className="superworker-del-said">{props.said}</blockquote>
      <div className="superworker-del-warn">
        <p>{t('notes.delete.warning')}</p>
      </div>
      <div className="superworker-modal-acts">
        <button type="button" className="superworker-btn" onClick={props.onCancel}>{t('common.cancel')}</button>
        <button type="button" className="superworker-btn" onClick={props.onConfirm}>{t('common.delete')}</button>
      </div>
    </ModalShell>
  )
}
