import type { Day, ErrorCode, RejectionReason } from '@irrigation/contract';
import type { CommandAction } from '../commands/command.ts';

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

/** A command was refused. Followed by the reason. */
const failed: Record<CommandAction, string> = {
  open: 'שגיאה בעת הפעלת הברז:',
  close: 'שגיאה בעת סגירת הברז:',
  activate: 'שגיאה בעת הפעלת המערכת:',
  deactivate: 'שגיאה בעת כיבוי המערכת:',
};

/** The same when we cannot know: the command may still have worked. Followed by the reason. */
const mayHaveFailed: Record<CommandAction, string> = {
  open: 'ייתכן שהברז לא נפתח:',
  close: 'ייתכן שהברז לא נסגר:',
  activate: 'ייתכן שהמערכת לא הופעלה:',
  deactivate: 'ייתכן שהמערכת לא כובתה:',
};

const shortDays: Record<Day, string> = {
  SUN: 'א׳',
  MON: 'ב׳',
  TUE: 'ג׳',
  WED: 'ד׳',
  THU: 'ה׳',
  FRI: 'ו׳',
  SAT: 'ש׳',
};

function formatMinutes(minutes: number): string {
  return minutes === 1 ? 'דקה אחת' : `${String(minutes)} דקות`;
}

/** All text the user sees, in Hebrew. Button texts are verbs. */
export const strings = {
  appTitle: 'השקייה משפחת פליישר',

  water: 'להשקות',
  stop: 'לעצור',
  startWatering: 'להתחיל',
  cancel: 'לבטל',
  hide: 'להסתיר',

  /** Before watering it is followed by the tap's name. */
  howLong: 'כמה זמן להשקות?',
  minutes: 'דקות',
  minutesRange: (max: number): string => `מספר שלם, מ-1 עד ${String(max)}`,
  cannotWaterNow: 'אי אפשר להשקות כרגע',

  tap: 'ברז',
  schedules: 'תזמונים',
  toSchedules: 'לתזמונים',
  back: 'לחזור',
  tryAgain: 'לנסות שוב',
  loading: 'טוען…',
  schedulesNotLoaded: 'לא ניתן לטעון את התזמונים',
  noSchedules: 'אין עדיין תזמונים לברז הזה',
  scheduleDisabled: 'מושבת',
  rename: 'לשנות שם',
  renameTitle: 'איך לקרוא לברז?',
  tapName: 'שם הברז',
  nameLength: (max: number): string => `עד ${String(max)} תווים`,
  save: 'לשמור',
  saving: 'שומר…',
  /** An edit was refused. Followed by the reason. */
  notSaved: 'השינוי לא נשמר:',
  /** The same when we cannot know. Followed by the reason. */
  mayNotBeSaved: 'ייתכן שהשינוי לא נשמר:',
  addSchedule: 'להוסיף תזמון',
  newScheduleTitle: 'תזמון חדש',
  edit: 'לערוך',
  editScheduleTitle: 'עריכת תזמון',
  chooseDays: 'באילו ימים להשקות?',
  chooseAllDays: 'לבחור הכול',
  /** `day` is a short day name. */
  dayName: (day: string): string => `יום ${day}`,
  startTime: 'באיזו שעה להתחיל?',
  hour: 'שעה',
  minute: 'דקה',
  /** The time and duration of another schedule, and its days. */
  overlaps: (start: string, days: string): string => `חופף לתזמון קיים: ${start} (${days})`,
  delete: 'למחוק',
  deleting: 'מוחק…',
  deleteScheduleTitle: 'למחוק את התזמון?',
  deleteScheduleWarning: 'אם הברז משקה עכשיו לפי התזמון הזה, ההשקיה לא תיעצר.',
  everyDay: 'כל יום',
  shortDays,
  today: 'היום',
  tomorrow: 'מחר',
  startAndDuration: (startTime: string, minutes: number): string =>
    `${startTime}, למשך ${formatMinutes(minutes)}`,
  /** `when` is a day and a time. */
  nextTime: (when: string): string => `הפעם הבאה: ${when}`,
  nextRun: (when: string, minutes: number): string =>
    `השקיה הבאה: ${when}, למשך ${formatMinutes(minutes)}`,

  system: 'מערכת ההשקיה',
  systemOn: 'פעילה',
  systemOff: 'כבויה',
  systemActivating: 'מפעיל…',
  systemDeactivating: 'מכבה…',
  deactivate: 'לכבות',
  deactivateTitle: 'לכבות את מערכת ההשקיה?',
  deactivateWarning: 'כל הברזים ייסגרו עכשיו, והתזמונים לא יפעלו עד שהמערכת תופעל שוב.',

  failed,
  mayHaveFailed,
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
