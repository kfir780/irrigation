/** All text the user sees, in Hebrew. Button texts are verbs. */
export const strings = {
  appTitle: 'השקיית הגינה',

  water: 'להשקות',
  stop: 'לעצור',

  tapClosed: 'סגור',
  tapOpening: 'פותח…',
  tapClosing: 'סוגר…',
  /** `time` is HH:mm; `minutesLeft` is a whole number, at least 1. */
  wateringUntil: (time: string, minutesLeft: number): string => {
    const left = minutesLeft === 1 ? 'נותרה דקה אחת' : `נותרו ${String(minutesLeft)} דקות`;
    return `משקה עד ${time} (${left})`;
  },

  deviceOffline: 'אין קשר עם בקר ההשקיה',
  systemInactive: 'מערכת ההשקיה כבויה',
} as const;
