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
  /** Open, but the end time is not known yet. */
  wateringUpdating: 'משקה, מעדכן את שעת הסיום…',
  /** Open when we last heard from the device; the end time is not known. */
  watering: 'משקה',
  openedBySchedule: 'לפי תזמון',
  openedManually: 'הופעל ידנית',

  connecting: 'מתחבר…',
  reconnecting: 'החיבור התנתק, מתחבר מחדש…',
  deviceOffline: 'אין קשר עם בקר ההשקיה',
  checkingTaps: 'בודק את מצב הברזים…',
  systemInactive: 'מערכת ההשקיה כבויה',
  clockNotSynced: 'ה-Pi עדיין לא מחובר לשעון, התזמונים מושהים',
  mayBeOutdated: 'ייתכן שהמצב המוצג אינו מעודכן',
} as const;
