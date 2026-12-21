// The classification codes LAS files use, with a name and a default colour each, for a point cloud coloured by
// class. Codes past the named ones keep a neutral grey until a project colours them.

/** How many class codes a Point Cloud node colours and hides on its own (codes above share the last entry). */
export const CLASS_SLOTS = 32;

/** The named codes. */
export const CLASS_NAMES: Readonly<Record<number, string>> = {
    0: 'Never classified',
    1: 'Unclassified',
    2: 'Ground',
    3: 'Low vegetation',
    4: 'Medium vegetation',
    5: 'High vegetation',
    6: 'Building',
    7: 'Low point (noise)',
    8: 'Key point',
    9: 'Water',
    10: 'Rail',
    11: 'Road surface',
    12: 'Overlap',
    13: 'Wire guard',
    14: 'Wire conductor',
    15: 'Transmission tower',
    16: 'Wire connector',
    17: 'Bridge deck',
    18: 'High noise',
};

/** Default colours by code, sRGB hex. */
const DEFAULT_HEX: Readonly<Record<number, string>> = {
    0: '#9a9a9a', 1: '#c8c8c8', 2: '#a0784a', 3: '#9fd36b', 4: '#5fb34a', 5: '#2f7d32', 6: '#e0503c',
    7: '#ff00ff', 8: '#ffd400', 9: '#3d8ee0', 10: '#7a5230', 11: '#5a5a5a', 12: '#ffb0d0', 13: '#e8e870',
    14: '#f0c020', 15: '#c09060', 16: '#d0a030', 17: '#8090b0', 18: '#ff40ff',
};

/** A class's name: its own, or "Class n". */
export function className(code: number): string {
    return CLASS_NAMES[code] ?? `Class ${code}`;
}

/** The default colour of class `code`, sRGB hex. */
export function defaultClassColor(code: number): string {
    return DEFAULT_HEX[code] ?? '#b4b4b4';
}

/** The slot a class code is drawn with. */
export function classSlot(code: number): number {
    return code < CLASS_SLOTS ? code : CLASS_SLOTS - 1;
}
