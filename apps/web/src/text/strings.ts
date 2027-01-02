import type {
  CloseSource,
  Day,
  ErrorCode,
  RejectionReason,
  SkipReason,
  TapSource,
} from '@irrigation/contract';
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

/** In the history: why a tap closed. */
const closedBy: Record<CloseSource, string> = {
  timeout: 'נסגר בסוף הזמן',
  manual: 'נעצר ידנית',
  system: 'נסגר כי מערכת ההשקיה כובתה',
  boot: 'נסגר כי בקר ההשקיה הופעל מחדש',
};

/** In the history: why a scheduled run did not happen. */
const skipped: Record<SkipReason, string> = {
  INACTIVE: 'מערכת ההשקיה הייתה כבויה',
  OFFLINE: 'לא היה אפשר לפתוח את הברז בזמן התזמון',
  NOT_RUNNING: 'השרת היה כבוי או עוד לא היה מוכן',
  RESTARTED: 'בקר ההשקיה הופעל מחדש בזמן הפתיחה',
};

/** In the history: who sent a command that the ESP32 refused. */
const requestedBy: Record<TapSource, string> = {
  manual: 'פקודה ידנית',
  schedule: 'פקודה לפי תזמון',
};

/** In the history: why the ESP32 refused it. */
const pastRejections: Record<RejectionReason, string> = {
  SYSTEM_INACTIVE: 'מערכת ההשקיה הייתה כבויה',
  DURATION_TOO_LONG: 'משך ההשקיה היה ארוך מדי',
  UNKNOWN_TAP: 'הבקר לא מכיר את הברז הזה',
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
  yesterday: 'אתמול',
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

  history: 'היסטוריה',
  toHistory: 'להיסטוריה',
  showOlder: 'להציג ימים קודמים',
  historyNotLoaded: 'לא ניתן לטעון את ההיסטוריה',
  noHistory: 'אין עדיין היסטוריה',
  noRunsInTheseDays: 'לא היו השקיות בימים האלה',
  noOlderDays: 'אין ימים קודמים',
  /** If the tap's name is not known. */
  tapNumber: (id: number): string => `ברז ${String(id)}`,
  /** Times are HH:mm. */
  run: (from: string, to: string, minutes: number, nextDay: boolean): string =>
    `${from} עד ${to}${nextDay ? ' למחרת' : ''} (${formatMinutes(minutes)})`,
  shortRun: (from: string): string => `${from} (פחות מדקה)`,
  stillOpen: (from: string): string => `נפתח ב-${from}, עדיין פתוח`,
  /** There is no contact with the ESP32 now. */
  maybeOpen: (from: string): string => `נפתח ב-${from}, לא ידוע אם נסגר`,
  closeTimeUnknown: (from: string): string => `נפתח ב-${from}, שעת הסגירה לא ידועה`,
  /** Follows how the tap was opened. `another`: it was already opened by a schedule. */
  schedulesJoined: (times: readonly string[], another: boolean): string => {
    const when = times.map((time) => `וב-${time}`).join(' ');
    return times.length === 1
      ? `${when} התחיל גם תזמון${another ? ' נוסף' : ''}`
      : `${when} התחילו גם תזמונים${another ? ' נוספים' : ''}`;
  },
  closedBy,
  didNotRunAt: (time: string): string => `ההשקיה של ${time} לא התקיימה`,
  didNotRun: 'השקיה לפי תזמון לא התקיימה',
  plannedTimeUnknown: 'השעה המתוכננת לא נשמרה',
  skipped,
  commandRejected: (time: string): string => `${time}, בקר ההשקיה לא ביצע את הפקודה`,
  requestedBy,
  pastRejections,

  connecting: 'מתחבר…',
  reconnecting: 'החיבור התנתק, מתחבר מחדש…',
  deviceOffline,
  checkingTaps: 'בודק את מצב הברזים…',
  systemInactive,
  clockNotSynced,
  mayBeOutdated: 'ייתכן שהמצב המוצג אינו מעודכן',
} as const;
