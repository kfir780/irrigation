import type { ErrorCode, RejectionReason } from '@irrigation/contract';

const deviceOffline = 'אין קשר עם בקר ההשקיה';
const systemInactive = 'מערכת ההשקיה כבויה';
const clockNotSynced = 'ה-Pi עדיין לא מחובר לשעון, התזמונים מושהים';

/** Why the backend refused something. Every code of the contract needs a text. */
const errors: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'הנתונים שהוזנו אינם תקינים',
  UNKNOWN_TAP: 'הברז לא נמצא',
  NOT_FOUND: 'הפעולה אינה נתמכת, כדאי לרענן את הדף',
  SCHEDULE_NOT_FOUND: 'התזמון לא נמצא',
  SCHEDULE_OVERLAP: 'התזמון חופף לתזמון אחר של אותו ברז',
  SYSTEM_INACTIVE: systemInactive,
  TAP_RUNNING_FROM_SCHEDULE: 'הברז כבר פתוח לפי תזמון',
  DEVICE_OFFLINE: deviceOffline,
  TAP_STATE_UNKNOWN: 'המצב מתעדכן, אפשר לנסות שוב בעוד רגע',
  CLOCK_NOT_SYNCED: clockNotSynced,
  INTERNAL_ERROR: 'משהו השתבש, אפשר לנסות שוב',
};

/** Why the ESP32 refused a command. */
const rejections: Record<RejectionReason, string> = {
  SYSTEM_INACTIVE: systemInactive,
  DURATION_TOO_LONG: 'משך ההשקיה ארוך מדי',
  UNKNOWN_TAP: 'הבקר אינו מכיר את הברז הזה',
};

/** All text the user sees, in Hebrew. Button texts are verbs. */
export const strings = {
  appTitle: 'השקיית הגינה',

  water: 'להשקות',
  stop: 'לעצור',
  startWatering: 'להתחיל',
  cancel: 'לבטל',
  hide: 'להסתיר',

  /** Followed by the tap's name. */
  howLong: 'כמה זמן להשקות?',
  minutes: 'דקות',
  minutesRange: (max: number): string => `מספר שלם, מ-1 עד ${String(max)}`,
  cannotWaterNow: 'אי אפשר להשקות כרגע',

  /** Followed by the reason. */
  failed: (action: 'open' | 'close'): string =>
    action === 'open' ? 'שגיאה בעת הפעלת הברז:' : 'שגיאה בעת סגירת הברז:',
  /** The same when we cannot know: the command may still have worked. Followed by the reason. */
  mayHaveFailed: (action: 'open' | 'close'): string =>
    action === 'open' ? 'ייתכן שהברז לא נפתח:' : 'ייתכן שהברז לא נסגר:',
  errors,
  rejections,
  noAnswer: 'לא התקבלה תשובה מהשרת',
  notConfirmed: 'לא התקבל אישור מבקר ההשקיה',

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
  deviceOffline,
  checkingTaps: 'בודק את מצב הברזים…',
  systemInactive,
  clockNotSynced,
  mayBeOutdated: 'ייתכן שהמצב המוצג אינו מעודכן',
} as const;
