import { expect } from 'vitest';
import type { DoctorReport } from '../../src/doctor';

/**
 * The one assertion of "the cells doctor names, in the order it names them": the three plugin-face
 * cells, the three record-face cells, then whatever migration cells this state earned, then the
 * merge-driver cell. The full order is pinned here and nowhere else — a case passes only the
 * migration cells it cares about (each sits between `cycles` and `merge-driver`, in the order
 * given), and reads the same all-or-nothing answer the literal arrays used to spell.
 */
export function expectDoctorChecks(report: DoctorReport, ...migrationCells: string[]): void {
  expect(report.checks.map((check) => check.name)).toEqual([
    'plugins', 'knobs', 'commands', 'records', 'graph', 'cycles', ...migrationCells, 'merge-driver',
  ]);
}
