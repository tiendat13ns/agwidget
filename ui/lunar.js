// Vietnamese lunar calendar (UTC+7), after Ho Ngoc Duc's algorithm: https://www.informatik.uni-leipzig.de/~duc/amlich/
const Lunar = (() => {
  const { floor, sin, PI } = Math, ZONE = 7 / 24;
  // days since the Julian epoch, for a Gregorian date
  const julian = (d, m, y) => Math.round(Date.UTC(y, m - 1, d) / 864e5) + 2440588;

  // day of the k-th new moon since 1900-01-01
  function newMoon(k) {
    const T = k / 1236.85, T2 = T * T, T3 = T2 * T, dr = PI / 180;
    const M = 359.2242 + 29.10535608 * k - .0000333 * T2 - .00000347 * T3;
    const N = 306.0253 + 385.81691806 * k + .0107306 * T2 + .00001236 * T3;
    const F = 21.2964 + 390.67050646 * k - .0016528 * T2 - .00000239 * T3;
    const s = a => sin(a * dr);
    const mean = 2415020.75933 + 29.53058868 * k + .0001178 * T2 - .000000155 * T3 + .00033 * s(166.56 + 132.87 * T - .009173 * T2);
    const c = (.1734 - .000393 * T) * s(M) + .0021 * s(2 * M) - .4068 * s(N) + .0161 * s(2 * N) - .0004 * s(3 * N) + .0104 * s(2 * F)
      - .0051 * s(M + N) - .0074 * s(M - N) + .0004 * s(2 * F + M) - .0004 * s(2 * F - M) - .0006 * s(2 * F + N) + .001 * s(2 * F - N) + .0005 * s(2 * N + M);
    const delta = T < -11 ? .001 + .000839 * T + .0002261 * T2 - .00000845 * T3 - .000000081 * T * T3 : -.000278 + .000265 * T + .000262 * T2;
    return floor(mean + c - delta + .5 + ZONE);
  }
  // which twelfth of its yearly path the sun is in at the start of a day (0-11)
  function sun(day) {
    const T = (day - .5 - ZONE - 2451545) / 36525, T2 = T * T, dr = PI / 180;
    const M = 357.5291 + 35999.0503 * T - .0001559 * T2 - .00000048 * T * T2;
    const L = 280.46645 + 36000.76983 * T + .0003032 * T2
      + (1.9146 - .004817 * T - .000014 * T2) * sin(dr * M) + (.019993 - .000101 * T) * sin(2 * dr * M) + .00029 * sin(3 * dr * M);
    return floor((((L % 360) + 360) % 360) / 30);
  }
  // start of the 11th lunar month, the one with the winter solstice
  function month11(y) {
    const k = floor((julian(31, 12, y) - 2415021) / 29.530588853), start = newMoon(k);
    return sun(start) >= 9 ? newMoon(k - 1) : start;
  }
  // a year of 13 months repeats the first month in which the sun does not change its twelfth
  function leapOffset(a11) {
    const k = floor((a11 - 2415021.076998695) / 29.530588853 + .5);
    let i = 1, last, arc = sun(newMoon(k + 1));
    do { last = arc; i++; arc = sun(newMoon(k + i)); } while (arc !== last && i < 14);
    return i - 1;
  }

  // Date -> { day, month, leap }
  return date => {
    const [d, m, y] = [date.getDate(), date.getMonth() + 1, date.getFullYear()];
    const today = julian(d, m, y), k = floor((today - 2415021.076998695) / 29.530588853);
    let start = newMoon(k + 1);
    if (start > today) start = newMoon(k);
    let a11 = month11(y), b11 = a11;
    if (a11 >= start) a11 = month11(y - 1); else b11 = month11(y + 1);
    const diff = floor((start - a11) / 29);
    let month = diff + 11, leap = false;
    if (b11 - a11 > 365) {
      const off = leapOffset(a11);
      if (diff >= off) { month = diff + 10; leap = diff === off; }
    }
    return { day: today - start + 1, month: (month - 1) % 12 + 1, leap };
  };
})();
