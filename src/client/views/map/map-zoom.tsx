import * as React from 'react'
import type { Translate } from '../../seams/locale.ts'
import { canZoom, zoomPercentOf } from '../map-layout.ts'
import type { Mode } from './map-shared.ts'

/**
 * The zoom control, at the field's own foot-right corner: the camera's scale, said and held in one
 * strip — the two hands step it, the reading itself restores it, and the fit hand at the end is
 * the one way back to the overview or to the focus, named for whichever of the two it leads to.
 * The hands and the reading take their turn before the fit hand, so the camera's own numbers and
 * the camera's two named places read as one object with a joint. It is the field's own layer: a
 * press or a wheel on it never reaches the page under it, and a press here is never a pan, a hold
 * or a ground's let-go.
 */
export function MapZoom(props: {
  readonly s: number
  readonly mode: Mode
  readonly t: Translate
  readonly onMode: (mode: Mode) => void
  readonly onZoomBy: (direction: 1 | -1) => void
  readonly onZoomTo: (s: number) => void
}): React.ReactElement {
  const { s, mode, t } = props
  return (
        <div className="superworker-mapzoom" role="group" aria-label={t('map.zoom.group.aria')}>
          <button
            type="button"
            id="map-zoom-out"
            aria-label={t('map.zoom.out.aria')}
            title={t('map.zoom.out.aria')}
            disabled={!canZoom(s, -1)}
            onClick={() => props.onZoomBy(-1)}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M3.1 7.5h8.8" />
            </svg>
          </button>
          <button
            type="button"
            id="map-zoom-scale"
            className="superworker-mapzoom-scale"
            aria-label={t('map.zoom.reset.aria')}
            title={t('map.zoom.reset.aria')}
            onClick={() => props.onZoomTo(1)}
          >
            {`${String(zoomPercentOf(s))}%`}
          </button>
          <button
            type="button"
            id="map-zoom-in"
            aria-label={t('map.zoom.in.aria')}
            title={t('map.zoom.in.aria')}
            disabled={!canZoom(s, 1)}
            onClick={() => props.onZoomBy(1)}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M3.1 7.5h8.8M7.5 3.1v8.8" />
            </svg>
          </button>
          <span className="superworker-mapzoom-sep" aria-hidden="true" />
          <button
            type="button"
            id="map-zoom-fit"
            className={mode === 'fit' ? 'is-on' : undefined}
            aria-label={mode === 'fit' ? t('map.zoom.refocus.aria') : t('map.zoom.fit.aria')}
            title={mode === 'fit' ? t('map.zoom.refocus.aria') : t('map.zoom.fit.aria')}
            onClick={() => props.onMode(mode === 'fit' ? 'focus' : 'fit')}
          >
            {mode === 'fit' ? (
              <svg viewBox="0 0 15 15" aria-hidden="true">
                <circle cx="7.5" cy="7.5" r="4.4" />
                <path d="M7.5 1.1v2.2M7.5 11.7v2.2M1.1 7.5h2.2M11.7 7.5h2.2" />
              </svg>
            ) : (
              <svg viewBox="0 0 15 15" aria-hidden="true">
                <path d="M2.5 5.6V2.5h3.1m3.8 0h3.1v3.1m0 3.8v3.1h-3.1m-3.8 0H2.5v-3.1" />
              </svg>
            )}
          </button>
        </div>
  )
}
