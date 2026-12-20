/**
 * Colour tokens (UI.md). Every colour means something on the road.
 * Mirrored in tokens.css; tokens.test.ts checks WCAG contrast of the pairs we use for text.
 */
export const color = {
  fogNight: '#232B30', // base background: blue-grey night through fog
  fogVeil: '#5E6B70', // surfaces, rules, distant objects. NOT for text (2.6:1 on fogNight)
  fogVeilText: '#8E9A9E', // muted text on fogNight (passes AA)
  mist: '#D3DAD7', // primary text on dark, fog haze in 3D
  sodium: '#F0A23B', // ambient light, active state, focus rings (dark theme)
  signGreen: '#0B6E4F', // highway sign board, "road clear"
  reflectorRed: '#E03A2F', // brake lights, hazards, DANGER. Only ever for danger
  studWhite: '#F5F7F2', // text on sign, studs, lane markings
  dayPaper: '#E9ECEA', // day theme background (Landing, Control Room)
  dayInk: '#1E2528', // day theme text
  dayInkMuted: '#4F5B60', // day theme muted text
  sodiumDay: '#8A5A12', // focus rings / highlights on dayPaper (sodium itself is 1.8:1 there)
} as const;

export type ColorToken = keyof typeof color;
