/**
 * The panel header's right corner: the update, notice and quick-start doors, and the settings gear.
 * Each door's own state and write live with the shell; this component only stands them in order.
 */
import * as React from 'react'
import { UpdateDoor } from './update-door.tsx'
import { NoticeDoor } from './notice.tsx'
import { GuideDoor } from './guide.tsx'
import { SettingsDoor } from './tab-row.tsx'
import type { PluginUpdateNotice } from '../seams/plugin-update.ts'

export interface PanelDoorsProps {
  readonly updateNotice: PluginUpdateNotice
  readonly updateOpen: boolean
  readonly onToggleUpdate: () => void
  readonly onCloseUpdate: () => void
  readonly onDismissUpdate: (version: string) => void
  readonly onOpenPlugins: () => void
  readonly noticeOpen: boolean
  readonly onToggleNotice: () => void
  /** Whether the quick-start door stands at all: a read-only seat teaches no moves, so it has no door. */
  readonly showGuide?: boolean | undefined
  readonly guideOpen: boolean
  readonly onToggleGuide: () => void
  readonly showSettings: boolean
  readonly settingsActive: boolean
  readonly onPressSettings: () => void
}

export function PanelDoors(props: PanelDoorsProps): React.ReactElement {
  return (
    <>
      <UpdateDoor
        notice={props.updateNotice}
        open={props.updateOpen}
        onToggle={props.onToggleUpdate}
        onClose={props.onCloseUpdate}
        onDismiss={props.onDismissUpdate}
        onOpenPlugins={props.onOpenPlugins}
      />
      <NoticeDoor
        active={props.noticeOpen}
        onPress={props.onToggleNotice}
      />
      {props.showGuide !== false ? (
        <GuideDoor
          active={props.guideOpen}
          onPress={props.onToggleGuide}
        />
      ) : null}
      {props.showSettings ? (
        <SettingsDoor active={props.settingsActive} onPress={props.onPressSettings} />
      ) : null}
    </>
  )
}
