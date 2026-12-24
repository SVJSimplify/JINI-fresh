import type { Model, Part, PartIn } from './workshop.js';

/** Models that come with Jini. They show what the workshop can do before anybody has asked for anything. */
type P = PartIn;
const make = (name: string, about: string, parts: P[]): Model => ({ name, about, parts: parts.map((p) => ({ at: [0, 0, 0], material: 'plastic', ...p, ...(p.ring ? { ring: { radius: 0, axis: 'y', ...p.ring } } : {}) }) as Part) });
type V = [number, number, number];
/** Around x: what stands up along y then looks towards the front, +z. */
const FRONT: V = [90, 0, 0];
const C = { dark: '#24272c', steel: '#9aa3ad', light: '#d9dde2', blade: '#aeb7c2', hot: '#ff7a3c', brass: '#d9a441' };

const Y = 3.1;
const engine = make('Jet engine', 'A turbofan, cut open. Air goes in at the front, is pressed together, burned with fuel, and pushed out at the back.', [
  { name: 'fan', note: 'Pulls in the air. Most of it goes around the core and makes most of the push', shape: 'extrude', points: [[-0.1, 0], [-0.17, 0.5], [-0.3, 1.1], [-0.34, 1.55], [0.2, 1.62], [0.26, 1.1], [0.2, 0.5], [0.12, 0]], smooth: true, h: 0.05, ring: { count: 22, radius: 0.52, axis: 'z' }, turn: [0, 38, -90], at: [0, Y, 2.7], material: 'brushed', color: '#5b6470', spin: [0, 0, 14] },
  { name: 'spinner', note: 'Leads the air smoothly to the fan', shape: 'lathe', points: [[0.62, 0], [0.6, 0.12], [0.52, 0.42], [0.36, 0.74], [0.18, 0.95], [0, 1.02]], smooth: true, at: [0, Y, 2.62], turn: FRONT, material: 'paint', color: '#20242a', spin: [0, 0, 14] },
  { name: 'spiral', note: 'Shows people on the ground that the engine is turning', shape: 'pipe', path: [[0.5, Y, 3.09], [0.28, Y + 0.36, 3.24], [-0.16, Y + 0.38, 3.38], [-0.34, Y + 0.02, 3.47], [-0.12, Y - 0.22, 3.57], [0.06, Y - 0.08, 3.63]], r: 0.03, material: 'paint', color: '#f4f4f0', pivot: [0, Y, 3.2], spin: [0, 0, 14] },
  { name: 'nacelle', note: 'The outer shell. It is quiet and keeps the air on its way', shape: 'lathe', points: [[2.2, -1.2], [2.42, -0.6], [2.56, 0.4], [2.6, 1.4], [2.52, 2.4], [2.36, 3.0], [2.24, 3.16], [2.14, 3.06], [2.18, 2.7], [2.24, 2.2], [2.26, 1.2], [2.24, 0.2], [2.1, -1.2]], smooth: true, arc: 250, at: [0, Y, 0.6], turn: [90, 0, 305], material: 'paint', color: '#e9ecef', pull: [1.5, -0.9, 0] },
  { name: 'lip', note: 'Heated, so that no ice can grow on it', shape: 'torus', r: 2.25, r2: 0.09, at: [0, Y, 3.72], turn: FRONT, material: 'chrome', color: '#dfe4ea', pull: [0, 0, 1.6] },
  { name: 'guide vanes', note: 'Turn the swirling air straight again', shape: 'box', size: [0.05, 1.12, 0.5], ring: { count: 28, radius: 1.62, axis: 'z' }, turn: [0, 0, -90], at: [0, Y, 1.35], material: 'metal', color: C.steel },
  { name: 'core case', note: 'Holds the hot part together', shape: 'lathe', points: [[1.0, -3.0], [1.1, -2.2], [1.14, -1.2], [1.02, -0.4], [0.98, 0.3], [1.05, 0.9], [0.98, 0.94], [0.9, 0.3], [0.94, -0.4], [1.06, -1.2], [1.02, -2.2], [0.92, -3.0]], smooth: true, arc: 230, at: [0, Y, 0.7], turn: [90, 0, 295], material: 'brushed', color: '#7d858f', pull: [1.0, -0.6, 0] },
  ...[0, 1, 2, 3, 4, 5].map((i): P => ({ name: `compressor ${i + 1}`, ...(i === 0 ? { note: 'Six wheels press the air to a small part of its size' } : {}), shape: 'box', size: [0.05, 0.46 - i * 0.045, 0.13], ring: { count: 26 + i * 4, radius: 0.66 - i * 0.012, axis: 'z' }, turn: [0, 30, -90], at: [0, Y, 1.2 - i * 0.26], material: 'metal', color: C.blade, spin: [0, 0, 22], group: `stage ${i}` })),
  ...[0, 1, 2, 3, 4, 5].map((i): P => ({ name: `disc ${i + 1}`, shape: 'cylinder', r: 0.46, h: 0.12, hole: 0.16, at: [0, Y, 1.2 - i * 0.26], turn: FRONT, material: 'brushed', color: '#59616b', spin: [0, 0, 22], group: `stage ${i}` })),
  { name: 'combustion chamber', note: 'Fuel burns here at about 1,500 degrees', shape: 'torus', r: 0.68, r2: 0.2, at: [0, Y, -0.75], turn: FRONT, material: 'copper', color: '#a8623d' },
  { name: 'flame', note: 'It never goes out while the engine runs', shape: 'torus', r: 0.68, r2: 0.12, at: [0, Y, -0.98], turn: FRONT, material: 'glow', color: C.hot },
  { name: 'fuel nozzles', shape: 'cylinder', r: 0.045, h: 0.34, ring: { count: 16, radius: 0.88, axis: 'z' }, turn: [0, 0, -90], at: [0, Y, -0.62], material: 'gold', color: C.brass },
  { name: 'turbine', note: 'The hot gas turns it, and it turns everything in front', shape: 'box', size: [0.06, 0.48, 0.2], ring: { count: 34, radius: 0.66, axis: 'z' }, turn: [0, -32, -90], at: [0, Y, -1.45], material: 'metal', color: '#c08a62', spin: [0, 0, 22] },
  { name: 'turbine disc', shape: 'cylinder', r: 0.47, h: 0.16, at: [0, Y, -1.45], turn: FRONT, material: 'brushed', color: '#6b5a4e', spin: [0, 0, 22] },
  { name: 'low turbine', shape: 'box', size: [0.06, 0.52, 0.2], ring: { count: 30, radius: 0.68, axis: 'z' }, turn: [0, 32, -90], at: [0, Y, -1.85], material: 'metal', color: '#a99583', spin: [0, 0, 14] },
  { name: 'shaft', note: 'Joins the turbine to the fan', shape: 'cylinder', r: 0.12, h: 4.9, at: [0, Y, 0.3], turn: FRONT, material: 'chrome', color: '#c3cad2', spin: [0, 0, 14], pull: [0, -0.5, 0] },
  { name: 'nozzle', note: 'Lets the gas out fast. That pushes the plane forward', shape: 'lathe', points: [[0.98, 0], [0.94, -0.5], [0.8, -1.05], [0.75, -1.05], [0.88, -0.5], [0.92, 0]], smooth: true, at: [0, Y, -2.3], turn: FRONT, material: 'metal', color: '#6f665f', pull: [0, 0, -1.5] },
  { name: 'tail cone', shape: 'lathe', points: [[0.42, 0], [0.4, -0.3], [0.24, -0.95], [0.04, -1.4], [0, -1.42]], smooth: true, at: [0, Y, -2.05], turn: FRONT, material: 'metal', color: '#4e4a47', pull: [0, 0, -2.1] },
  { name: 'stand', shape: 'extrude', points: [[-1.5, 0], [1.5, 0], [1.42, 0.12], [0.5, 0.3], [0.34, 1.2], [-0.34, 1.2], [-0.5, 0.3], [-1.42, 0.12]], h: 0.24, row: { count: 2, step: [0, 0, -2.2] }, at: [0, 0, 1.3], material: 'paint', color: C.dark, pull: [0, -0.6, 0] }
]);

const drone = make('Quadcopter', 'A camera drone. Four rotors carry it, and it steers by turning some of them faster than others.', [
  { name: 'body', note: 'Holds the computer that keeps it level, 400 times a second', shape: 'lathe', points: [[0, -0.34], [0.5, -0.32], [0.95, -0.2], [1.12, 0.02], [1.02, 0.24], [0.66, 0.4], [0.2, 0.46], [0, 0.46]], smooth: true, at: [0, 2, 0], scale: [0.92, 1, 1.35], material: 'paint', color: '#e8eaed' },
  { name: 'top shell', shape: 'lathe', points: [[0, 0.5], [0.3, 0.49], [0.62, 0.42], [0.72, 0.36], [0.5, 0.34], [0, 0.36]], smooth: true, at: [0, 2, -0.1], scale: [0.85, 1, 1.45], material: 'carbon', color: '#2a2d31', pull: [0, 0.9, 0] },
  { name: 'arms', note: 'Carbon, light and stiff', shape: 'pipe', path: [[0.62, 2.08, 0.66], [1.4, 2.2, 1.24], [2.35, 2.24, 1.95]], r: 0.15, r2: 0.1, ring: { count: 1 + 1, axis: 'y' }, mirror: 'x', material: 'carbon', color: '#33373c' },
  { name: 'motors', note: 'One for each rotor, without brushes, so nothing wears out', shape: 'cylinder', r: 0.24, h: 0.34, at: [2.35, 2.36, 1.95], mirror: 'x', row: { count: 2, step: [0, 0, -3.9] }, material: 'brushed', color: '#8e969f' },
  { name: 'motor caps', shape: 'lathe', points: [[0, 0.1], [0.1, 0.09], [0.15, 0.04], [0.16, 0], [0, 0]], smooth: true, at: [2.35, 2.58, 1.95], mirror: 'x', row: { count: 2, step: [0, 0, -3.9] }, material: 'paint', color: C.hot },
  ...([[1, 1, 26], [-1, 1, -26], [1, -1, -26], [-1, -1, 26]] as const).map(([x, z, s], i): P => ({ name: `rotor ${i + 1}`, ...(i === 0 ? { note: 'Two turn left and two turn right, or the whole drone would spin' } : {}), shape: 'extrude', points: [[0, -0.06], [0.3, -0.13], [0.9, -0.12], [1.32, -0.04], [1.36, 0.02], [1.2, 0.05], [0.6, 0.06], [0, 0.06]], smooth: true, h: 0.025, ring: { count: 2, axis: 'y' }, turn: [84, 0, 0], at: [2.35 * x, 2.62, 1.95 * z], material: 'plastic', color: '#3b3f45', spin: [0, s, 0], pull: [0.5 * x, 1.2, 0.4 * z] })),
  { name: 'gimbal arm', note: 'Holds the camera still while the drone shakes', shape: 'pipe', path: [[0, 1.72, 1.1], [0.3, 1.6, 1.28], [0.34, 1.34, 1.34], [0.2, 1.24, 1.36]], r: 0.05, material: 'metal', color: '#a7aeb6' },
  { name: 'camera', shape: 'box', size: [0.46, 0.42, 0.4], round: 0.12, at: [0, 1.32, 1.36], material: 'paint', color: C.dark, group: 'eye', swing: { axis: 'x', degrees: 12, seconds: 5 } },
  { name: 'lens', shape: 'lathe', points: [[0, 0], [0.17, 0], [0.18, 0.05], [0.16, 0.12], [0.13, 0.13], [0.12, 0.08], [0, 0.1]], at: [0, 1.32, 1.55], turn: FRONT, material: 'glass', color: '#5f7dff', group: 'eye', pivot: [0, 1.32, 1.36], swing: { axis: 'x', degrees: 12, seconds: 5 } },
  { name: 'front lights', shape: 'capsule', r: 0.05, h: 0.26, at: [0.52, 2.02, 1.22], turn: [0, 28, 90], mirror: 'x', material: 'glow', color: '#bfe3ff' },
  { name: 'tail light', shape: 'capsule', r: 0.04, h: 0.5, at: [0, 2.02, -1.52], turn: [0, 0, 90], material: 'glow', color: '#ff4a3d' },
  { name: 'battery', note: 'About half an hour in the air', shape: 'box', size: [0.86, 0.32, 1.1], at: [0, 2.12, -0.85], material: 'rubber', color: '#2f3338', pull: [0, 0.3, -1.6] },
  { name: 'charge lights', shape: 'sphere', r: 0.025, at: [-0.12, 2.3, -1.1], row: { count: 4, step: [0.08, 0, 0] }, material: 'glow', color: '#7dff9a', pull: [0, 0.35, -1.6] },
  { name: 'legs', shape: 'pipe', path: [[0.7, 1.86, 0.6], [1.05, 1.1, 0.75], [1.1, 0.72, 0.78]], r: 0.06, mirror: 'x', row: { count: 2, step: [0, 0, -1.5] }, material: 'plastic', color: '#3b3f45', pull: [0, -0.8, 0] },
  { name: 'feet', shape: 'capsule', r: 0.09, h: 1.9, at: [1.1, 0.7, 0.03], turn: [90, 0, 0], mirror: 'x', material: 'rubber', color: '#1d1f22', pull: [0, -1.1, 0] }
]);

const PLANETS: [string, number, number, string, Part['material'], number, string][] = [
  ['Mercury', 0.11, 1.35, '#9c8f86', 'stone', 9.5, 'The smallest one. A year there takes 88 days'],
  ['Venus', 0.19, 1.85, '#e2b877', 'ceramic', 6.4, 'The hottest one, 465 degrees under thick clouds'],
  ['Earth', 0.2, 2.45, '#3f86d6', 'ceramic', 4.8, 'The only one we know with somebody on it'],
  ['Mars', 0.15, 3.05, '#c65f3b', 'stone', 3.8, 'Red from rust'],
  ['Jupiter', 0.5, 4.1, '#d8ab82', 'ceramic', 2.4, 'Heavier than all the others together'],
  ['Saturn', 0.42, 5.35, '#e6cf9b', 'ceramic', 1.7, 'Its rings are ice and rock, mostly thinner than a house is high'],
  ['Uranus', 0.3, 6.4, '#8fdbe0', 'ceramic', 1.1, 'It lies on its side'],
  ['Neptune', 0.29, 7.3, '#4a6df0', 'ceramic', 0.8, 'Winds of 2,000 km an hour']
];
const O: V = [0, 2.2, 0];
const solar = make('Solar system', 'The sun and its eight planets. Sizes and distances are squeezed, or the planets would be too small to see.', [
  { name: 'Sun', note: 'A million Earths would fit inside', shape: 'sphere', r: 0.85, at: O, material: 'glow', color: '#ffb347', spin: [0, 2, 0] },
  ...PLANETS.flatMap(([name, r, d, color, material, s, note], i): P[] => {
    const a = i * 2.4;
    const at: V = [Math.cos(a) * d, 2.2, Math.sin(a) * d];
    return [
      { name: `${name}'s path`, shape: 'torus', r: d, r2: 0.008, at: O, material: 'glow', color: '#4f6a5c' },
      { name, note, shape: 'sphere', r, at, pivot: O, spin: [0, s, 0], material, color },
      ...(name === 'Saturn' ? [{ name: 'Rings of Saturn', shape: 'cylinder', r: 0.86, hole: 0.55, h: 0.012, at, turn: [22, 0, 8], pivot: O, spin: [0, s, 0], material: 'stone', color: '#cbb58a' } as P] : []),
      ...(name === 'Earth' ? [{ name: 'Moon', note: 'It always shows us the same side', shape: 'sphere', r: 0.055, at: [at[0] + 0.33, 2.24, at[2]] as V, pivot: O, spin: [0, s, 0], material: 'stone', color: '#c9c9c6' } as P] : [])
    ];
  })
]);

const lamp = make('Genie’s lamp', 'Where Jini lives when nobody calls.', [
  { name: 'bowl', note: 'Holds more than one would think', shape: 'lathe', points: [[0, 0.62], [0.5, 0.64], [1.1, 0.78], [1.62, 1.12], [1.78, 1.5], [1.6, 1.84], [1.1, 2.06], [0.62, 2.16], [0.6, 2.1], [0, 2.0]], smooth: true, material: 'gold', color: '#e0a83a' },
  { name: 'belt', shape: 'torus', r: 1.76, r2: 0.05, at: [0, 1.5, 0], material: 'gold', color: '#b97d1e' },
  { name: 'pearls', shape: 'sphere', r: 0.055, ring: { count: 48, radius: 1.56 }, at: [0, 1.88, 0], scale: [1, 1, 1], material: 'ceramic', color: '#fff3d6' },
  { name: 'stones', note: 'Three for each wish', shape: 'sphere', r: 0.15, ring: { count: 9, radius: 1.68, start: 20 }, at: [0, 1.24, 0], material: 'glass', color: '#2fe08a' },
  { name: 'spout', shape: 'pipe', path: [[1.5, 1.4, 0], [2.1, 1.42, 0], [2.65, 1.72, 0], [3.05, 2.2, 0], [3.4, 2.42, 0]], r: 0.42, r2: 0.16, material: 'gold', color: '#e0a83a' },
  { name: 'mouth', shape: 'torus', r: 0.17, r2: 0.045, at: [3.42, 2.43, 0], turn: [0, 0, -58], material: 'gold', color: '#b97d1e' },
  { name: 'handle', shape: 'pipe', path: [[-1.62, 1.72, 0], [-2.3, 2.3, 0], [-2.95, 2.2, 0], [-3.05, 1.5, 0], [-2.55, 1.05, 0], [-1.7, 1.12, 0]], r: 0.13, r2: 0.1, material: 'gold', color: '#c98f2b' },
  { name: 'handle curl', shape: 'pipe', path: [[-2.95, 2.18, 0], [-3.25, 2.5, 0], [-3.12, 2.8, 0], [-2.86, 2.72, 0], [-2.9, 2.54, 0]], r: 0.08, r2: 0.04, material: 'gold', color: '#c98f2b' },
  { name: 'lid', shape: 'lathe', points: [[0.72, 2.12], [0.74, 2.2], [0.66, 2.3], [0.44, 2.52], [0.2, 2.68], [0.1, 2.78], [0, 2.78]], smooth: true, material: 'gold', color: '#e0a83a', pull: [0, 1.2, 0] },
  { name: 'lid ring', shape: 'torus', r: 0.7, r2: 0.045, at: [0, 2.18, 0], material: 'gold', color: '#b97d1e', pull: [0, 0.9, 0] },
  { name: 'knob', shape: 'lathe', points: [[0.08, 0], [0.06, 0.08], [0.19, 0.2], [0.21, 0.32], [0.12, 0.46], [0.03, 0.62], [0, 0.64]], smooth: true, at: [0, 2.76, 0], material: 'gold', color: '#f0c25a', pull: [0, 1.7, 0] },
  { name: 'stem', shape: 'lathe', points: [[0, 0], [0.96, 0], [1.0, 0.06], [0.92, 0.15], [0.5, 0.26], [0.3, 0.4], [0.34, 0.54], [0.66, 0.68], [0, 0.7]], smooth: true, material: 'gold', color: '#c98f2b', pull: [0, -0.8, 0] },
  { name: 'flame', note: 'He is in', shape: 'lathe', points: [[0, 0], [0.13, 0.1], [0.17, 0.24], [0.1, 0.44], [0.03, 0.62], [0, 0.68]], smooth: true, at: [3.5, 2.46, 0], turn: [0, 0, -10], material: 'glow', color: '#5fe37a', swing: { axis: 'z', degrees: 7, seconds: 1.7 } }
]);

const gear = (name: string, teeth: number, at: V, rpm: number, color: string, material: Part['material'], start = 0, note?: string): P[] => {
  const r = teeth * 0.055;
  return [
    { name, note, shape: 'gear', r, teeth, h: 0.24, hole: r * 0.72, at, turn: [90, 0, start], material, color, spin: [0, 0, rpm] },
    { name: `spokes of ${name}`, shape: 'box', size: [0.13, r * 0.72, 0.12], ring: { count: 5, radius: r * 0.38, axis: 'z' }, turn: [0, 0, -90], at, material, color, spin: [0, 0, rpm] },
    { name: `hub of ${name}`, shape: 'cylinder', r: r * 0.2 + 0.06, h: 0.34, at, turn: FRONT, material: 'brushed', color: '#d7dade', spin: [0, 0, rpm] },
    { name: `jewel of ${name}`, shape: 'sphere', r: 0.075, at: [at[0], at[1], at[2] + 0.18], scale: [1, 1, 0.6], material: 'glass', color: '#ff2d55' }
  ];
};
const clock = make('Clockwork', 'The inside of a watch. A spring turns the first wheel, and each wheel turns the next one faster.', [
  { name: 'back plate', note: 'Everything turns in it', shape: 'cylinder', r: 3.3, h: 0.2, at: [0, 3.4, -0.5], turn: FRONT, material: 'brushed', color: '#8d949c', pull: [0, 0, -1.6] },
  { name: 'rim', shape: 'torus', r: 3.3, r2: 0.13, at: [0, 3.4, -0.42], turn: FRONT, material: 'gold', color: C.brass, pull: [0, 0, -1.6] },
  { name: 'screws', shape: 'lathe', points: [[0, 0.1], [0.08, 0.1], [0.13, 0.05], [0.14, 0], [0, 0]], ring: { count: 8, radius: 3.0, axis: 'z' }, turn: FRONT, at: [0, 3.4, -0.4], material: 'chrome', color: '#5a7fd6', pull: [0, 0, -1.4] },
  ...gear('barrel wheel', 26, [-1.05, 2.5, 0], 3, C.brass, 'gold', 0, 'The spring sits inside and gives the power'),
  ...gear('centre wheel', 14, [1.1, 2.9, 0], -5.571, '#c9ced4', 'brushed', 6, 'Carries the minute hand'),
  ...gear('third wheel', 20, [0.42, 4.68, 0], 3.9, C.brass, 'gold', 4),
  ...gear('seconds wheel', 12, [-1.24, 5.12, 0], -6.5, '#c9ced4', 'brushed', 9, 'Once around in a minute, in a real watch'),
  { name: 'mainspring', shape: 'pipe', path: Array.from({ length: 60 }, (_, i): V => [-1.05 + Math.cos(i * 0.42) * (0.22 + i * 0.0125), 2.5 + Math.sin(i * 0.42) * (0.22 + i * 0.0125), 0.2]), r: 0.028, material: 'metal', color: '#5a7fd6', pull: [0, 0, 1.5] },
  { name: 'balance wheel', note: 'Swings back and forth and makes it tick', shape: 'torus', r: 0.78, r2: 0.07, at: [1.9, 4.75 - 0.3, 0.55], turn: FRONT, material: 'gold', color: '#e6b65a', swing: { axis: 'z', degrees: 80, seconds: 0.9 }, pull: [0.6, 0.3, 1.8] },
  { name: 'balance arm', shape: 'box', size: [1.5, 0.1, 0.07], at: [1.9, 4.45, 0.55], material: 'gold', color: '#e6b65a', swing: { axis: 'z', degrees: 80, seconds: 0.9 }, pull: [0.6, 0.3, 1.8] },
  { name: 'hairspring', shape: 'pipe', path: Array.from({ length: 50 }, (_, i): V => [1.9 + Math.cos(i * 0.5) * (0.07 + i * 0.0095), 4.45 + Math.sin(i * 0.5) * (0.07 + i * 0.0095), 0.68]), r: 0.014, material: 'metal', color: '#7fa0ff', pull: [0.6, 0.3, 2.3] },
  { name: 'bridge', note: 'Holds the balance wheel from above', shape: 'extrude', points: [[-0.3, -0.2], [0.35, -0.24], [1.3, 0.1], [1.45, 0.45], [1.2, 0.72], [0.8, 0.6], [0.2, 0.24], [-0.24, 0.24]], smooth: true, h: 0.12, scale: [0.82, 0.82, 1], turn: [0, 0, 78], at: [1.9, 4.45, 0.9], material: 'brushed', color: '#b9bfc6', pull: [0.6, 0.3, 3.1] },
  { name: 'bridge post', shape: 'cylinder', r: 0.13, h: 1.3, at: [1.62, 5.42, 0.22], turn: FRONT, material: 'gold', color: C.brass, pull: [0.6, 0.3, 2.6] },
  { name: 'staff', shape: 'cylinder', r: 0.05, h: 1.4, at: [1.9, 4.45, 0.22], turn: FRONT, material: 'chrome', color: '#c9ced4', pull: [0.6, 0.3, 1.8] },
  { name: 'bridge jewel', shape: 'sphere', r: 0.1, at: [1.9, 4.45, 0.95], scale: [1, 1, 0.5], material: 'glass', color: '#ff2d55', pull: [0.6, 0.3, 3.4] },
  { name: 'foot', shape: 'box', size: [2.6, 0.24, 1.6], round: 0.1, at: [0, 0.12, -0.3], material: 'wood', color: '#6b3f24', pull: [0, -0.8, 0] }
]);

const TURN = 0.62;
const dna = make('DNA', 'The plan of every living thing, written with four letters.', [
  ...([0, Math.PI * 0.8] as const).map((o, i): P => ({ name: i ? 'second strand' : 'first strand', note: i ? 'Runs the other way round' : 'Sugar and phosphate, the sides of the ladder', shape: 'pipe', path: Array.from({ length: 48 }, (_, k): V => [Math.cos(k * 0.27 + o) * 1.25, 0.3 + k * 0.155, Math.sin(k * 0.27 + o) * 1.25]), r: 0.17, material: 'ceramic', color: i ? '#ff8a5c' : '#3aa0ff', pull: [i ? 1 : -1, 0, 0] })),
  ...Array.from({ length: 19 }, (_, k): P[] => {
    const a = k * TURN + 0.3;
    const y = 0.3 + (a / 0.27) * 0.155;
    const [p, q]: [V, V] = [[Math.cos(a) * 1.2, y, Math.sin(a) * 1.2], [Math.cos(a + Math.PI * 0.8) * 1.2, y, Math.sin(a + Math.PI * 0.8) * 1.2]];
    const m: V = [(p[0] + q[0]) / 2, y, (p[2] + q[2]) / 2];
    const at = k % 2;
    return [
      { name: `${at ? 'A' : 'G'} ${k + 1}`, ...(k < 2 ? { note: at ? 'Adenine. It only fits with T' : 'Guanine. It only fits with C' } : {}), shape: 'pipe', path: [p, m], r: 0.095, material: 'plastic', color: at ? '#5fe37a' : '#ffd24a', pull: [-0.6, 0, 0] },
      { name: `${at ? 'T' : 'C'} ${k + 1}`, shape: 'pipe', path: [q, m], r: 0.095, material: 'plastic', color: at ? '#e85d8f' : '#9b7bff', pull: [0.6, 0, 0] }
    ];
  }).flat()
]);

export const STARTERS: { id: string; model: Model }[] = [
  { id: 'jet-engine', model: engine },
  { id: 'clockwork', model: clock },
  { id: 'quadcopter', model: drone },
  { id: 'solar-system', model: solar },
  { id: 'genies-lamp', model: lamp },
  { id: 'dna', model: dna }
];
