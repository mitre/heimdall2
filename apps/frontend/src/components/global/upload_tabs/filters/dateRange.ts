/*
  Calendar dates are displayed unchanged; query boundaries use browser-local days.
*/
export type IDateRangeFilter = {
  endDate: string;
  startDate: string;
};

const ISO_CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/v;

/*
  Format a valid ISO calendar date as MM-DD-YYYY without timezone conversion.
*/
export function formatDateForDisplay(value: string): string {
  if (!isCalendarDate(value)) {
    return '';
  }

  const [year, month, day] = value.split('-', 3);
  return `${month}-${day}-${year}`;
}

/*
  Convert inclusive local calendar dates to a half-open UTC timestamp range.
  Match the local timezone used by the Uploaded column. Advance the calendar
  day (not 24 hours) to accommodate daylight-saving transitions.
 */
export function getDateRangeQueryBounds(
  startDate: string,
  endDate: string,
): { createdAtBefore: string; createdAtFrom: string } {
  const validation = getDateRangeValidationMessage(startDate, endDate);
  if (validation) {
    throw new Error(validation);
  }
  const from = new Date(startDate + 'T00:00:00');
  // Construct the next calendar date before converting to local time.
  // This also handles a midnight skipped by a timezone transition.
  const next = new Date(endDate + 'T00:00:00.000Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const before = new Date(next.toISOString().split('T', 1)[0] + 'T00:00:00');
  if (from >= before) {
    throw new Error('The selected date range does not exist in your local timezone.');
  }
  return {
    createdAtBefore: before.toISOString(),
    createdAtFrom: from.toISOString(),
  };
}

/*
  Both endpoints are required; a same-day selection is valid.
*/
export function getDateRangeValidationMessage(
  startDate: string,
  endDate: string,
): string {
  if (!startDate || !endDate) {
    return 'Select both Start Date and End Date.';
  }

  if (!isCalendarDate(startDate) || !isCalendarDate(endDate)) {
    return 'Select valid calendar dates.';
  }

  if (startDate > endDate) {
    return 'Start Date must be earlier than or equal to End Date.';
  }

  return '';
}

/*
  Validate a real calendar day in the YYYY-MM-DD format used by Vuetify.
*/
export function isCalendarDate(value: string): boolean {
  if (!ISO_CALENDAR_DATE_REGEX.test(value) || value.startsWith('0000')) {
    return false;
  }

  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
