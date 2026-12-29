/**
 * Malaysia Standard Time (MYT - Asia/Kuala_Lumpur, permanently UTC+08:00, no DST)
 * Ensures consistent transaction dates, order numbers, iPay88 TranDate parsing,
 * and daily/monthly reporting regardless of whether the server or developer is in
 * UTC (cloud hosting), IST (India, UTC+05:30), or MYT (Malaysia, UTC+08:00).
 */

const MALAYSIA_TIMEZONE = 'Asia/Kuala_Lumpur';
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000; // UTC+08:00

/**
 * Shift a UTC Date into a synthetic Date whose UTC getters represent Malaysia wall-clock time
 */
function toMalaysiaShiftedUtc(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return new Date(d.getTime() + MYT_OFFSET_MS);
}

/**
 * Format Date as compact YYYYMMDD in Malaysia Time (for orderNumber CSP-YYYYMMDD-XXXX)
 */
function getMalaysiaDateCompact(date = new Date()) {
  const shifted = toMalaysiaShiftedUtc(date);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * Format Date as readable Malaysia Standard Time ISO-like string: "YYYY-MM-DD HH:mm:ss MYT (+08:00)"
 */
function formatMalaysiaDateTime(date = new Date()) {
  const shifted = toMalaysiaShiftedUtc(date);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss} MYT (+08:00)`;
}

/**
 * Parse iPay88 TranDate string (reported by iPay88 servers in Malaysia Time, UTC+08:00)
 * into a UTC Date object for MongoDB storage. Falls back to fallbackDate if absent or date-only.
 */
function parseIPay88TranDate(tranDateStr, fallbackDate = new Date()) {
  const raw = String(tranDateStr || '').trim();
  if (!raw) return fallbackDate;

  // Case 1: "YYYY-MM-DD HH:mm:ss" or "YYYY-MM-DDTHH:mm:ss" (with time component, no timezone offset)
  const isoDateTimeMatch = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/
  );
  if (isoDateTimeMatch) {
    const [, y, mo, da, hh, mi, ss = '00'] = isoDateTimeMatch;
    const parsed = new Date(
      `${y}-${mo}-${da}T${String(hh).padStart(2, '0')}:${mi}:${ss}+08:00`
    );
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  // Case 2: "DD-MM-YYYY HH:mm:ss" or "DD/MM/YYYY HH:mm:ss"
  const dmyTimeMatch = raw.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?$/i
  );
  if (dmyTimeMatch) {
    let [, first, second, y, hh, mi, ss = '00', ampm] = dmyTimeMatch;
    let hour = parseInt(hh, 10);
    if (ampm) {
      const upper = ampm.toUpperCase();
      if (upper === 'PM' && hour < 12) hour += 12;
      if (upper === 'AM' && hour === 12) hour = 0;
    }
    // If first > 12 it is definitely DD/MM/YYYY; iPay88 MY uses DD/MM/YYYY or M/D/YYYY with AM/PM
    const isMonthFirst = Boolean(ampm) && parseInt(first, 10) <= 12 && parseInt(second, 10) > 12;
    const mo = String(isMonthFirst ? first : second).padStart(2, '0');
    const da = String(isMonthFirst ? second : first).padStart(2, '0');
    const parsed = new Date(
      `${y}-${mo}-${da}T${String(hour).padStart(2, '0')}:${mi}:${ss}+08:00`
    );
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  // Date-only (e.g. "2026-12-25") lacks exact time of day; preserve exact server receipt instant
  return fallbackDate;
}

/**
 * Compute start-of-day, start-of-week (last 7 days), start-of-month, and start-of-year
 * anchored strictly to Malaysia Standard Time (UTC+08:00).
 */
function getMalaysiaCalendarBounds(now = new Date()) {
  const shifted = toMalaysiaShiftedUtc(now);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth(); // 0-indexed
  const d = shifted.getUTCDate();

  const startOfToday = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - MYT_OFFSET_MS);
  const startOfWeek = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
  const startOfMonth = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - MYT_OFFSET_MS);
  const startOfYear = new Date(Date.UTC(y, 0, 1, 0, 0, 0, 0) - MYT_OFFSET_MS);

  return {
    startOfToday,
    startOfWeek,
    startOfMonth,
    startOfYear
  };
}

/**
 * Parse a YYYY-MM-DD filter string as start (00:00:00.000) or end (23:59:59.999) of day in Malaysia Time
 */
function parseMalaysiaDayStart(dateStr) {
  const clean = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return new Date(`${clean}T00:00:00.000+08:00`);
  }
  return new Date(clean);
}

function parseMalaysiaDayEnd(dateStr) {
  const clean = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return new Date(`${clean}T23:59:59.999+08:00`);
  }
  const d = new Date(clean);
  d.setHours(23, 59, 59, 999);
  return d;
}

module.exports = {
  MALAYSIA_TIMEZONE,
  getMalaysiaDateCompact,
  formatMalaysiaDateTime,
  parseIPay88TranDate,
  getMalaysiaCalendarBounds,
  parseMalaysiaDayStart,
  parseMalaysiaDayEnd
};
