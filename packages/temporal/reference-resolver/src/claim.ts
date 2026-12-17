export interface ParsedClaim {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number | null;
  readonly second: number | null;
  readonly fraction: string;
  readonly anchor: string | null;
  readonly context: string | null;
}

export function parseClaim(claim: string): ParsedClaim | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})(?::(\d{2})?)?(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?(?:&(.+))?$/.exec(claim);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = match[5] === undefined || match[5] === '' ? null : Number(match[5]);
  const second = match[6] === undefined ? null : Number(match[6]);
  const anchor = match[8] ?? null;
  if (!validDate(year, month, day) || hour > 23 || (minute !== null && minute > 59) || (second !== null && second > 60)) return null;
  if (anchor !== null && anchor !== 'Z' && (Number(anchor.slice(1, 3)) > 23 || Number(anchor.slice(4, 6)) > 59)) return null;
  return { year, month, day, hour, minute, second, fraction: match[7] ?? '', anchor, context: match[9] ?? null };
}

export function gregorianEpochSecond(year: number, month: number, day: number, hour: number, minute: number, second: number): bigint {
  return (dateOrdinal(year, month, day) - dateOrdinal(1970, 1, 1)) * 86_400n
    + BigInt(hour * 3_600 + minute * 60 + second);
}

function dateOrdinal(year: number, month: number, day: number): bigint {
  const priorYear = BigInt(year - 1);
  const priorDays = priorYear * 365n + priorYear / 4n - priorYear / 100n + priorYear / 400n;
  const monthDays = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return priorDays + BigInt(monthDays[month - 1]! + (month > 2 && isLeapYear(year) ? 1 : 0) + day - 1);
}

export function validDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999 || month < 1 || month > 12) return false;
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1]!;
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
