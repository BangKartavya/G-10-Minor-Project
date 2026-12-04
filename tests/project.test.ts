import { describe, expect, it } from 'vitest';
import { hasUnexportedChanges, newProject, parseProject, SCHEMA_VERSION, serializeProject } from '../src/core/io/project';
import { SAMPLES } from '../src/ui/samples';
import seriesLed from '../samples/series-led.json';

/** Just the parts of a parsed project file these tests mutate. */
type RawProject = { pcb: { placements: unknown[]; board: { width: number }; rules: { viaDrill: number } } };

const T0 = '2026-11-17T10:00:00.000Z';
const T1 = '2026-11-17T10:05:00.000Z';

describe('project file', () => {
  it('export -> import is lossless, for an empty project and every sample', () => {
    const projects = [newProject('p0', 'Empty', T0), ...SAMPLES.map((s, i) => newProject(`p${i + 1}`, s.name, T0, s.schematic))];
    for (const p of projects) {
      p.settings.snap = 5;
      expect(parseProject(serializeProject(p))).toEqual(p);
    }
  });

  it('accepts an already-parsed object as well as text', () => {
    const p = newProject('p', 'X', T0);
    expect(parseProject(JSON.parse(serializeProject(p)))).toEqual(p);
  });

  it.each([
    ['not JSON', '{ nope', /not valid JSON/],
    ['a number', '42', /does not contain a project/],
    ['some other JSON', '{"hello": 1}', /not a RouteViz project/],
    ['a newer version', JSON.stringify({ format: 'pcb-studio', schemaVersion: SCHEMA_VERSION + 1 }), /newer version/],
    ['missing meta', JSON.stringify({ format: 'pcb-studio', schemaVersion: 1, schematic: { components: [], wires: [] } }), /"meta"/],
    // Claims to be a project but is malformed: must be rejected, not silently treated as a bare schematic.
    ['a string schemaVersion', JSON.stringify({ format: 'pcb-studio', schemaVersion: '1', schematic: { components: [], wires: [] } }), /invalid "schemaVersion"/],
    ['a wrong format name', JSON.stringify({ format: 'kicad', schematic: { components: [], wires: [] } }), /not a RouteViz project/],
  ])('rejects %s with a readable message', (_name, text, msg) => {
    expect(() => parseProject(text)).toThrow(msg);
  });

  it('rejects an invalid schematic inside a project, saying where', () => {
    const p = JSON.parse(serializeProject(newProject('p', 'X', T0)));
    p.schematic.wires.push({ id: 'w', a: { kind: 'pin', compId: 'R9', pinId: '1' }, b: { kind: 'point', x: 0, y: 0 }, vertices: [] });
    expect(() => parseProject(p)).toThrow(/wire w: attached to missing component "R9"/);
  });

  it('rejects an invalid grid snap setting', () => {
    const p = JSON.parse(serializeProject(newProject('p', 'X', T0)));
    p.settings.snap = 3;
    expect(() => parseProject(p)).toThrow(/grid snap 3/);
  });

  it('upgrades version 0 (a bare sample or schematic file) to a project', () => {
    const fromSample = parseProject(JSON.stringify(seriesLed));
    expect(fromSample.schemaVersion).toBe(SCHEMA_VERSION);
    expect(fromSample.meta.name).toBe('Series LED');
    expect(fromSample.schematic).toEqual(seriesLed.schematic);

    const fromSchematic = parseProject(JSON.stringify(seriesLed.schematic));
    expect(fromSchematic.meta.name).toBe('Imported schematic');
    expect(fromSchematic.settings.snap).toBe(1);
  });
});

describe('version 2 (M4): PCB', () => {
  it('upgrades a version-1 project (from M3) by adding a default board, rules and no placements', () => {
    const v1 = { format: 'pcb-studio', schemaVersion: 1, meta: { id: 'a', name: 'Old', created: T0, modified: T0, exportedAt: null }, schematic: seriesLed.schematic, settings: { snap: 1 } };
    const p = parseProject(JSON.stringify(v1));
    expect(p.schemaVersion).toBe(SCHEMA_VERSION); // upgraded all the way (v1 -> v2 -> v3)
    expect(p.pcb.traces).toEqual([]);
    expect(p.pcb.board).toEqual({ width: 50, height: 30 });
    expect(p.pcb.placements).toEqual([]);
    expect(p.meta.name).toBe('Old');
  });

  it.each([
    ['a placement for a missing part', (p: RawProject) => p.pcb.placements.push({ compId: 'nope', x: 0, y: 0, rot: 0, frozen: false }), /missing component "nope"/],
    ['a placement for a ground symbol', (p: RawProject) => p.pcb.placements.push({ compId: 'GND1', x: 0, y: 0, rot: 0, frozen: false }), /no footprint/],
    ['a part placed twice', (p: RawProject) => p.pcb.placements.push({ compId: 'R1', x: 0, y: 0, rot: 0, frozen: false }, { compId: 'R1', x: 1, y: 0, rot: 0, frozen: false }), /placed twice/],
    ['a zero-width board', (p: RawProject) => (p.pcb.board.width = 0), /"width" must be greater than 0/],
    ['a negative via drill', (p: RawProject) => (p.pcb.rules.viaDrill = -1), /"viaDrill" must be greater than 0/],
    ['a non-boolean frozen flag', (p: RawProject) => p.pcb.placements.push({ compId: 'R1', x: 0, y: 0, rot: 0, frozen: 'yes' }), /"frozen"/],
  ])('rejects %s', (_name, mutate, msg) => {
    const p = JSON.parse(serializeProject(newProject('p', 'X', T0, seriesLed.schematic as never)));
    mutate(p);
    expect(() => parseProject(p)).toThrow(msg);
  });

  it('still opens a project whose rules/board break the CURRENT limits (shown in the panels, not rejected)', () => {
    const p = JSON.parse(serializeProject(newProject('p', 'X', T0, seriesLed.schematic as never)));
    p.pcb.board.width = 2; // below today's 10 mm minimum
    p.pcb.rules.viaDrill = 5; // larger than the via itself
    const parsed = parseProject(p);
    expect(parsed.pcb.board.width).toBe(2);
    expect(parsed.pcb.rules.viaDrill).toBe(5);
  });

  it('keeps placements and the frozen flag through export -> import', () => {
    const p = newProject('p', 'X', T0, seriesLed.schematic as never);
    p.pcb.placements = [{ compId: 'R1', x: 12.7, y: 7.62, rot: 3, frozen: true }];
    p.pcb.board = { width: 60, height: 40 };
    expect(parseProject(serializeProject(p))).toEqual(p);
  });
});

describe('hasUnexportedChanges', () => {
  const base = newProject('p', 'X', T0);
  const withPart = { ...base.schematic, components: [{ id: 'r', kind: 'resistor' as const, ref: 'R1', value: '1k', x: 0, y: 0, rot: 0 as const }] };

  it('an empty, never-exported project has nothing to lose', () => {
    expect(hasUnexportedChanges(base)).toBe(false);
  });
  it('content that was never exported is unexported', () => {
    expect(hasUnexportedChanges({ ...base, schematic: withPart })).toBe(true);
  });
  it('compares the export time with the last change', () => {
    const exported = { ...base, schematic: withPart, meta: { ...base.meta, modified: T1, exportedAt: T1 } };
    expect(hasUnexportedChanges(exported)).toBe(false);
    expect(hasUnexportedChanges({ ...exported, meta: { ...exported.meta, modified: '2026-11-17T10:06:00.000Z' } })).toBe(true);
  });
});
