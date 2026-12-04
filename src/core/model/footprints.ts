/**
 * Through-hole footprints as DATA (mm). Nothing about a footprint's shape
 * lives in drawing code. Dimensions follow common KiCad library footprints.
 *
 * Coordinates are relative to the footprint origin (centre of the pad
 * pattern), y pointing down, like the schematic symbols. Pad 1 is square
 * (the usual PCB marking for pin 1); the rest are round.
 */
import type { ComponentKind } from './types';

export interface PadDef {
  num: string; // pad number printed in datasheets: "1", "2", ...
  x: number;
  y: number;
  dia: number; // copper diameter (or side of the square pad 1)
  drill: number; // hole diameter
}

export interface FootprintDef {
  name: string; // KiCad-style library name, for the report
  pads: PadDef[];
  /** Keep-out box (centred on the origin): no other part's courtyard may overlap it. */
  courtyard: { w: number; h: number };
  /** Body outline printed on the silkscreen. */
  body: { shape: 'rect' | 'circle'; w: number; h: number };
  /** Schematic pin id -> pad number. */
  pinToPad: Record<string, string>;
}

const twoPads = (pitch: number, dia: number, drill: number): PadDef[] => [
  { num: '1', x: -pitch / 2, y: 0, dia, drill },
  { num: '2', x: pitch / 2, y: 0, dia, drill },
];
const PIN_1_2 = { '1': '1', '2': '2' };

/** Ground symbols have no footprint: they only join their pin to the ground net. */
export const FOOTPRINTS: Partial<Record<ComponentKind, FootprintDef>> = {
  resistor: {
    name: 'R_Axial_DIN0207_P10.16mm',
    pads: twoPads(10.16, 1.6, 0.8),
    courtyard: { w: 12.4, h: 3.0 },
    body: { shape: 'rect', w: 6.3, h: 2.5 },
    pinToPad: PIN_1_2,
  },
  capacitor: {
    name: 'C_Disc_D5.0mm_P5.08mm',
    pads: twoPads(5.08, 1.6, 0.8),
    courtyard: { w: 7.0, h: 3.0 },
    body: { shape: 'rect', w: 5.0, h: 2.5 },
    pinToPad: PIN_1_2,
  },
  inductor: {
    name: 'L_Axial_L9.0mm_P12.70mm',
    pads: twoPads(12.7, 1.8, 0.9),
    courtyard: { w: 15.0, h: 4.0 },
    body: { shape: 'rect', w: 9.0, h: 3.5 },
    pinToPad: PIN_1_2,
  },
  diode: {
    name: 'D_DO-41_P10.16mm',
    pads: twoPads(10.16, 2.0, 1.0),
    courtyard: { w: 12.8, h: 3.2 },
    body: { shape: 'rect', w: 5.2, h: 2.7 },
    pinToPad: { K: '1', A: '2' }, // KiCad convention: pad 1 = cathode
  },
  led: {
    name: 'LED_D5.0mm',
    pads: twoPads(2.54, 1.8, 0.9),
    courtyard: { w: 6.4, h: 6.4 },
    body: { shape: 'circle', w: 5.8, h: 5.8 },
    pinToPad: { K: '1', A: '2' },
  },
  battery: {
    name: 'TerminalBlock_1x02_P5.08mm',
    pads: twoPads(5.08, 2.4, 1.2),
    courtyard: { w: 10.6, h: 8.4 },
    body: { shape: 'rect', w: 10.2, h: 8.0 },
    pinToPad: { '+': '1', '-': '2' },
  },
  'ac-source': {
    name: 'TerminalBlock_1x02_P5.08mm',
    pads: twoPads(5.08, 2.4, 1.2),
    courtyard: { w: 10.6, h: 8.4 },
    body: { shape: 'rect', w: 10.2, h: 8.0 },
    pinToPad: PIN_1_2,
  },
  switch: {
    name: 'SW_Slide_1x02_P5.08mm',
    pads: twoPads(5.08, 2.0, 1.0),
    courtyard: { w: 8.0, h: 4.6 },
    body: { shape: 'rect', w: 7.0, h: 4.0 },
    pinToPad: PIN_1_2,
  },
  bjt: {
    name: 'TO-92_Inline_Wide',
    pads: [
      { num: '1', x: -2.54, y: 0, dia: 1.5, drill: 0.8 },
      { num: '2', x: 0, y: 0, dia: 1.5, drill: 0.8 },
      { num: '3', x: 2.54, y: 0, dia: 1.5, drill: 0.8 },
    ],
    courtyard: { w: 6.6, h: 5.2 },
    body: { shape: 'rect', w: 5.2, h: 4.8 },
    pinToPad: { E: '1', B: '2', C: '3' }, // 2N3904-style E-B-C order
  },
};

export const hasFootprint = (kind: ComponentKind): boolean => FOOTPRINTS[kind] !== undefined;
