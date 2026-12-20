'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

// ============================================================
// Curated Themes (synced with index.html)
// ============================================================
const THEMES = {
  obsidian: { base: '#000000', mesh: ['#111827', '#064e3b', '#18181b'], meshDefault: 0, past: '#f4f4f5', accent: '#10b981' },
  aurora: { base: '#060913', mesh: ['#1e1b4b', '#0f3460', '#0c4a6e'], meshDefault: 72, past: '#e2e8f0', accent: '#38bdf8' },
  matcha: { base: '#070d0a', mesh: ['#0f291e', '#1a3a2a', '#14532d'], meshDefault: 68, past: '#d1fae5', accent: '#34d399' },
  ember: { base: '#0c0806', mesh: ['#2e150b', '#451a03', '#7c2d12'], meshDefault: 65, past: '#ffedd5', accent: '#fb923c' },
  cyber: { base: '#080510', mesh: ['#2e1065', '#4c0519', '#3b0764'], meshDefault: 74, past: '#f3e8ff', accent: '#c084fc' },
  titanium: { base: '#121316', mesh: ['#27272a', '#18181b', '#3f3f46'], meshDefault: 58, past: '#e4e4e7', accent: '#f43f5e' },
  nordic: { base: '#f1f5f9', mesh: ['#e0e7ff', '#bae6fd', '#dbeafe'], meshDefault: 75, past: '#0f172a', accent: '#2563eb' },
  sandstone: { base: '#f5f0e6', mesh: ['#e7dec8', '#efe5d5', '#e4d5b7'], meshDefault: 70, past: '#1c1917', accent: '#d97706' }
};

const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// ============================================================
// Font Resolution (@resvg/resvg-js Node NAPI uses fontFiles[])
// ============================================================
const BUNDLED_FONT_FILES = [
  'Inter-Medium.ttf',
  'Inter-Bold.ttf',
  'JetBrainsMono-SemiBold.ttf',
  'SpaceGrotesk-Bold.ttf',
  'InstrumentSerif-Regular.ttf',
  'InstrumentSerif-Italic.ttf'
];
let cachedFontFiles = null;
let lastFontAttemptTs = 0;

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveFontFilesOnce() {
  if (cachedFontFiles && cachedFontFiles.length > 0) return cachedFontFiles;

  // 1. Primary: Bundled TTF files in api/fonts/
  const candidateDirs = [
    path.join(__dirname, 'fonts'),
    path.join(process.cwd(), 'api', 'fonts')
  ];
  for (const dir of candidateDirs) {
    const found = [];
    for (const fname of BUNDLED_FONT_FILES) {
      const fp = path.join(dir, fname);
      try {
        if (fs.existsSync(fp)) found.push(fp);
      } catch {
        // Ignore stat error
      }
    }
    if (found.length > 0) {
      cachedFontFiles = found;
      return cachedFontFiles;
    }
  }

  // 2. Fallback: Fetch raw TTF URLs from Google Fonts into /tmp
  const now = Date.now();
  if (now - lastFontAttemptTs < 30000 && cachedFontFiles !== null) {
    return cachedFontFiles;
  }
  lastFontAttemptTs = now;

  const ua = 'curl/7.68.0';
  const cssUrl = 'https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@500;700&family=JetBrains+Mono:wght@600&family=Space+Grotesk:wght@700&display=swap';

  try {
    const cssRes = await fetchWithTimeout(cssUrl, { headers: { 'User-Agent': ua } }, 3500);
    if (!cssRes.ok) {
      cachedFontFiles = [];
      return [];
    }
    const cssText = await cssRes.text();
    const matches = [...cssText.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/g)];
    const uniqueUrls = [...new Set(matches.map(m => m[1]))].slice(0, 8);
    if (!uniqueUrls.length) {
      cachedFontFiles = [];
      return [];
    }

    const tmpDir = path.join(os.tmpdir(), 'lockgrid-fonts');
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch {}

    const results = await Promise.allSettled(
      uniqueUrls.map(async (u, idx) => {
        const dest = path.join(tmpDir, `lg-font-${idx}.ttf`);
        if (fs.existsSync(dest)) return dest;
        const r = await fetchWithTimeout(u, {}, 3500);
        if (!r.ok) return null;
        fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
        return dest;
      })
    );
    const loaded = results
      .filter(x => x.status === 'fulfilled' && x.value)
      .map(x => x.value);
    cachedFontFiles = loaded;
    return cachedFontFiles;
  } catch {
    cachedFontFiles = [];
    return [];
  }
}

// ============================================================
// Safe Utilities
// ============================================================
function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeHex(val, fallback) {
  if (!val || typeof val !== 'string') return fallback;
  const clean = val.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean.split('').map(c => c + c).join('').toLowerCase()}`;
  }
  return fallback;
}

function hexToRgb(hex) {
  const clean = safeHex(hex, '#10b981').replace('#', '');
  const n = parseInt(clean, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function isLightColor(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function num(n) {
  return Math.round(n * 100) / 100;
}

// ============================================================
// Timezone-Safe Date Math
// ============================================================
function getSafeTimezone(tz) {
  const candidate = typeof tz === 'string' && tz.trim() ? tz.trim() : 'UTC';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

function getTodayInTimezone(tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = Number(parts.find(p => p.type === 'year').value);
  const m = Number(parts.find(p => p.type === 'month').value);
  const d = Number(parts.find(p => p.type === 'day').value);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function getSecondsUntilMidnightInTimezone(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const h = Number(parts.find(p => p.type === 'hour').value) % 24;
    const m = Number(parts.find(p => p.type === 'minute').value);
    const s = Number(parts.find(p => p.type === 'second').value);
    return Math.max(1, 86400 - (h * 3600 + m * 60 + s));
  } catch {
    return 60;
  }
}

function parseDateLocal(iso, fallback) {
  if (!iso || typeof iso !== 'string') return fallback;
  const p = iso.split('-').map(Number);
  if (p.length !== 3 || p.some(x => !Number.isFinite(x))) return fallback;
  return new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
}

function diffDays(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function addDays(d, days) {
  const c = new Date(d.getTime());
  c.setDate(c.getDate() + days);
  return c;
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

function daysInYear(y) {
  return isLeapYear(y) ? 366 : 365;
}

function dayOfYear(d) {
  return diffDays(new Date(d.getFullYear(), 0, 1, 12, 0, 0), d) + 1;
}

function countWeekdaysBetween(startDate, endDate, targetDays) {
  let count = 0;
  const cur = new Date(startDate.getTime());
  cur.setDate(cur.getDate() + 1);
  let guard = 0;
  while (cur <= endDate && guard < 1500) {
    if (targetDays.includes(cur.getDay())) count++;
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return count;
}

// ============================================================
// Mode Metrics & Smart English Time Perspectives
// ============================================================
function computeModeData(cfg, today) {
  if (cfg.mode === 'year') {
    const year = cfg.year || today.getFullYear();
    const total = daysInYear(year);
    const current = year === today.getFullYear()
      ? Math.max(1, Math.min(total, dayOfYear(today)))
      : (year < today.getFullYear() ? total : 1);
    const left = total - current;
    const pct = (current / total) * 100;
    return {
      title: String(year),
      kicker: `${year} PROGRESS`,
      total,
      currentIndex: current - 1,
      passedCount: current,
      leftCount: left,
      pct,
      unitShort: 'D',
      unitWord: 'DAYS',
      year,
      activeDate: addDays(new Date(year, 0, 1, 12, 0, 0), current - 1),
      endDate: new Date(year, 11, 31, 12, 0, 0)
    };
  }

  if (cfg.mode === 'countdown') {
    const start = parseDateLocal(cfg.cdStart, addDays(today, -15));
    const target = parseDateLocal(cfg.cdTarget, addDays(today, 75));
    const total = Math.max(1, diffDays(start, target));
    const passed = Math.max(0, Math.min(total, diffDays(start, today)));
    const left = Math.max(0, total - passed);
    const pct = (passed / total) * 100;
    const title = (cfg.goalTitle || 'TARGET').trim().toUpperCase().slice(0, 28);
    return {
      title,
      kicker: title,
      total,
      currentIndex: passed === 0 ? 0 : Math.min(total - 1, passed - 1),
      passedCount: passed,
      leftCount: left,
      pct,
      unitShort: 'D',
      unitWord: 'DAYS',
      activeDate: today,
      endDate: target
    };
  }

  // Life in Weeks
  const birth = parseDateLocal(cfg.birthDate, new Date(2000, 5, 15, 12, 0, 0));
  const totalYears = cfg.lifeExpectancy;
  const totalWeeks = totalYears * 52;
  const livedDays = Math.max(0, diffDays(birth, today));
  const livedWeeks = Math.max(0, Math.min(totalWeeks, Math.floor(livedDays / 7)));
  const leftWeeks = Math.max(0, totalWeeks - livedWeeks);
  const pct = (livedWeeks / totalWeeks) * 100;
  return {
    title: 'LIFE IN WEEKS',
    kicker: 'MEMENTO MORI',
    total: totalWeeks,
    totalYears,
    currentIndex: Math.max(0, Math.min(totalWeeks - 1, livedWeeks - 1)),
    passedCount: livedWeeks,
    leftCount: leftWeeks,
    pct,
    unitShort: 'W',
    unitWord: 'WEEKS',
    livedDays
  };
}

function generateTimeInsights(cfg, data) {
  const list = [];
  if (cfg.mode === 'life') {
    const leftW = data.leftCount;
    const summersLeft = Math.max(1, Math.round(leftW / 52));
    const moonsLeft = Math.max(1, Math.round((leftW * 7) / 29.53));
    const booksLeft = summersLeft * 12;
    list.push(`Roughly ${summersLeft} summers left to feel the sun on your face.`);
    list.push(`${leftW.toLocaleString('en-US')} Saturday mornings remain. Protect your peace.`);
    list.push(`About ${moonsLeft.toLocaleString('en-US')} full moons remain in your sky.`);
    list.push(`You have already lived ${data.livedDays.toLocaleString('en-US')} days — write a bold chapter.`);
    list.push(`At 12 books a year, you have ~${booksLeft.toLocaleString('en-US')} books left to choose wisely.`);
    list.push(`${(100 - data.pct).toFixed(1)}% of your timeline is still completely unwritten.`);
    return list;
  }

  const left = data.leftCount;
  const endLabel = cfg.mode === 'year' ? String(data.year + 1) : (cfg.goalTitle || 'your goal');
  const wakingHours = (left * 16).toLocaleString('en-US');
  const focusHours = Math.max(1, Math.round(left * 1.5)).toLocaleString('en-US');
  const weekendsLeft = countWeekdaysBetween(data.activeDate, data.endDate, [6]);
  const mondaysLeft = countWeekdaysBetween(data.activeDate, data.endDate, [1]);
  const moons = left / 29.53;

  if (left === 0) {
    list.push('Final day. Leave nothing unfinished.');
    list.push('Zero days remaining — finish proud.');
  } else if (left === 1) {
    list.push('24 hours left. Make the last page memorable.');
    list.push('One sunrise remains before the next chapter.');
  } else if (left <= 7) {
    list.push(`Final lap — just ${left * 24} hours on the clock.`);
    list.push(`Only ${weekendsLeft} weekend${weekendsLeft === 1 ? '' : 's'} left before ${endLabel}.`);
  } else if (left === 100) {
    list.push('100 days out. Tomorrow drops into double digits.');
  } else if (left < 14) {
    list.push(`Only ${weekendsLeft} weekend${weekendsLeft === 1 ? '' : 's'} stand between you and ${endLabel}.`);
  }

  list.push(`${wakingHours} waking hours left — spend them intentionally.`);
  list.push(`${focusHours} hours of 90-min deep focus are still on the table.`);
  if (mondaysLeft > 0) {
    list.push(`${mondaysLeft} fresh-start Monday${mondaysLeft === 1 ? '' : 's'} left before ${endLabel}.`);
  }
  if (left >= 14) {
    list.push(moons < 1
      ? 'Less than one full lunar cycle remains.'
      : `Roughly ${moons.toFixed(1)} full moons until your finish line.`);
  }
  list.push(`${data.pct.toFixed(1)}% behind you. Let the rest count twice.`);
  return list;
}

// ============================================================
// Single-Path Batched SVG Shape Helpers
// ============================================================
function shapePath(cx, cy, size, shape) {
  const r = size / 2;
  if (shape === 'circle') {
    const x1 = num(cx - r);
    const rr = num(r);
    const d2 = num(r * 2);
    return `M${x1},${num(cy)}a${rr},${rr} 0 1,0 ${d2},0a${rr},${rr} 0 1,0 -${d2},0Z`;
  }
  if (shape === 'squircle') {
    return roundedRectPath(cx - r, cy - r, size, size, size * 0.28);
  }
  if (shape === 'pill') {
    const w = size * 1.16;
    const h = size * 0.62;
    return roundedRectPath(cx - w / 2, cy - h / 2, w, h, h / 2);
  }
  // diamond
  const dr = r * 1.08;
  return `M${num(cx)},${num(cy - dr)}L${num(cx + dr)},${num(cy)}L${num(cx)},${num(cy + dr)}L${num(cx - dr)},${num(cy)}Z`;
}

function roundedRectPath(x, y, w, h, rx) {
  const r = Math.min(rx, w / 2, h / 2);
  const x0 = num(x);
  const y0 = num(y);
  const ww = num(w);
  const hh = num(h);
  const rr = num(r);
  const innerW = num(w - 2 * r);
  const innerH = num(h - 2 * r);
  return `M${num(x0 + rr)},${y0}h${innerW}a${rr},${rr} 0 0 1 ${rr},${rr}v${innerH}a${rr},${rr} 0 0 1 -${rr},${rr}h-${innerW}a${rr},${rr} 0 0 1 -${rr},-${rr}v-${innerH}a${rr},${rr} 0 0 1 ${rr},-${rr}Z`;
}

function wrapLines(text, maxChars) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (test.length > maxChars && current) {
      lines.push(current);
      current = w;
      if (lines.length === 1) break;
    } else {
      current = test;
    }
  }
  if (lines.length < 2 && current) {
    const usedCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
    lines.push(words.slice(usedCount).join(' ') || current);
  }
  return lines;
}

function svgFontName(fontFamily) {
  if (fontFamily === 'Instrument Serif') return 'Instrument Serif, Georgia, serif';
  if (fontFamily === 'JetBrains Mono') return 'JetBrains Mono, monospace';
  if (fontFamily === 'Space Grotesk') return 'Space Grotesk, Inter, sans-serif';
  return 'Inter, sans-serif';
}

// ============================================================
// Concept SVG Builders
// ============================================================
function buildMatrixSvg(W, H, cfg, data, centerY, gridAreaW, gridLeft, palette) {
  const isLandscape = W > H;
  const S = Math.min(W, H);
  const positions = [];
  let cols = 15, rows = 25, cellW = 0, cellH = 0, dotSize = 0, totalGridH = 0;
  let startX = gridLeft, startY = centerY;
  let showMonthHeaders = false;
  let ageLabels = null;

  if (cfg.mode === 'year' && cfg.yearLayout === 'months') {
    showMonthHeaders = true;
    cols = 12; rows = 31;
    const usableW = isLandscape ? Math.min(gridAreaW, H * 0.95) : gridAreaW;
    const uLeft = (W - usableW) / 2;
    cellW = usableW / cols;
    cellH = Math.min(cellW * (isLandscape ? 0.42 : 0.72), (H * (isLandscape ? 0.56 : 0.48)) / rows);
    dotSize = Math.min(cellW, cellH) * 0.56;
    totalGridH = (rows - 1) * cellH;
    startY = centerY - totalGridH / 2 + cellH * 0.4;
    startX = uLeft + cellW / 2;
    let idx = 0;
    for (let m = 0; m < 12; m++) {
      const dim = new Date(data.year, m + 1, 0).getDate();
      for (let d = 0; d < dim; d++) positions.push({ index: idx++, x: startX + m * cellW, y: startY + d * cellH });
    }
  } else if (cfg.mode === 'life') {
    cols = 52; rows = data.totalYears;
    const axisPad = cfg.showAgeLabels ? S * 0.045 : 0;
    const rawUsableW = gridAreaW - axisPad;
    const usableW = isLandscape ? Math.min(rawUsableW, H * 0.72) : rawUsableW;
    const blockLeft = (W - (usableW + axisPad)) / 2;
    cellW = usableW / cols;
    cellH = Math.min(cellW * 1.18, (H * (isLandscape ? 0.62 : 0.52)) / rows);
    dotSize = Math.min(cellW, cellH) * 0.66;
    totalGridH = (rows - 1) * cellH;
    startY = centerY - totalGridH / 2;
    startX = blockLeft + axisPad + cellW / 2;
    if (cfg.showAgeLabels) {
      ageLabels = { x: blockLeft + axisPad * 0.4, startY, cellH, totalYears: rows };
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      positions.push({ index: r * cols + c, x: startX + c * cellW, y: startY + r * cellH });
    }
  } else {
    const n = data.total;
    if (isLandscape) {
      cols = cfg.mode === 'countdown'
        ? (n <= 28 ? 7 : n <= 60 ? 12 : n <= 120 ? 15 : n <= 240 ? 20 : 25)
        : 25;
    } else {
      cols = cfg.mode === 'countdown' ? (n <= 31 ? 7 : n <= 100 ? 10 : n <= 200 ? 14 : 15) : 15;
    }
    rows = Math.ceil(n / cols);
    const usableW = isLandscape ? Math.min(gridAreaW, H * 1.15) : gridAreaW;
    cellW = usableW / cols;
    cellH = Math.min(cellW * 0.98, (H * (isLandscape ? 0.52 : 0.45)) / rows);
    startX = (W - (cols - 1) * cellW) / 2;
    dotSize = Math.min(cellW, cellH) * (n <= 35 ? 0.56 : n <= 100 ? 0.5 : 0.46);
    totalGridH = (rows - 1) * cellH;
    startY = centerY - totalGridH / 2;
    for (let i = 0; i < n; i++) {
      positions.push({ index: i, x: startX + (i % cols) * cellW, y: startY + Math.floor(i / cols) * cellH });
    }
  }

  const gridTopY = startY - dotSize / 2;
  const gridBottomY = startY + totalGridH + dotSize / 2;
  const todayIdx = data.currentIndex;
  const hasToday = data.passedCount > 0 && todayIdx >= 0;

  let pastD = '';
  let futureD = '';
  for (const p of positions) {
    if (p.index < todayIdx || (data.leftCount === 0 && p.index <= todayIdx && cfg.mode === 'countdown' && hasToday)) {
      pastD += shapePath(p.x, p.y, dotSize, cfg.dotShape);
    } else if (p.index > todayIdx || !hasToday) {
      futureD += shapePath(p.x, p.y, dotSize, cfg.dotShape);
    }
  }

  const els = [];
  const fName = svgFontName(cfg.fontFamily);

  if (cfg.mode === 'countdown' && data.title) {
    const ts = Math.round(S * 0.028);
    els.push(`<text x="${num(W / 2)}" y="${num(gridTopY - H * 0.026)}" text-anchor="middle" fill="${palette.textPrimary}" font-family="${fName}" font-weight="600" font-size="${ts}" letter-spacing="${num(ts * 0.16)}">${escapeXml(data.title)}</text>`);
  }
  if (showMonthHeaders) {
    const ms = Math.round(Math.max(12, Math.min(cellW * 0.24, S * 0.022)));
    for (let m = 0; m < 12; m++) {
      els.push(`<text x="${num(startX + m * cellW)}" y="${num(gridTopY - H * 0.012)}" text-anchor="middle" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${ms}">${MONTH_LETTERS[m]}</text>`);
    }
  }
  if (ageLabels) {
    const as = Math.round(Math.max(10, S * 0.013));
    for (let age = 10; age < ageLabels.totalYears; age += 10) {
      els.push(`<text x="${num(ageLabels.x)}" y="${num(ageLabels.startY + (age - 1) * ageLabels.cellH + as * 0.35)}" text-anchor="end" fill="${palette.textMuted}" font-family="${fName}" font-weight="500" font-size="${as}">${age}</text>`);
    }
  }

  if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
  if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);

  if (hasToday && todayIdx < positions.length) {
    const tp = positions[todayIdx];
    const glowR = num(dotSize * 2.5);
    els.push(`<circle cx="${num(tp.x)}" cy="${num(tp.y)}" r="${glowR}" fill="url(#todayGlow)"/>`);
    if (cfg.mode !== 'life') {
      els.push(`<path d="${shapePath(tp.x, tp.y, dotSize * 1.48, cfg.dotShape)}" fill="none" stroke="${cfg.accent}" stroke-opacity="0.58" stroke-width="${num(Math.max(2, dotSize * 0.11))}"/>`);
    }
    els.push(`<path d="${shapePath(tp.x, tp.y, dotSize * 1.06, cfg.dotShape)}" fill="${cfg.accent}"/>`);
  }

  return { svg: els.join(''), bottomY: gridBottomY };
}

function buildTallySvg(W, H, cfg, data, centerY, gridAreaW, palette) {
  const isLandscape = W > H;
  const S = Math.min(W, H);
  const n = data.total;
  const cols = cfg.mode === 'life'
    ? 52
    : (isLandscape
      ? (n <= 40 ? 14 : n <= 120 ? 20 : 37)
      : (n <= 40 ? 10 : n <= 120 ? 15 : 25));
  const rows = Math.ceil(n / cols);
  const usableW = isLandscape ? Math.min(gridAreaW, H * 1.25) : gridAreaW;
  const cellW = usableW / cols;
  const maxH = H * (cfg.mode === 'life' ? (isLandscape ? 0.60 : 0.50) : (isLandscape ? 0.52 : 0.42));
  const rowH = Math.min(cellW * (cfg.mode === 'life' ? 1.45 : 2.1), maxH / rows);
  const barW = Math.max(2.5, cellW * (cfg.mode === 'life' ? 0.36 : 0.34));
  const startX = (W - (cols - 1) * cellW) / 2;
  const totalH = (rows - 1) * rowH;
  const startY = centerY - totalH / 2;
  const todayIdx = data.currentIndex;
  const pastH = rowH * 0.62;
  const futureH = rowH * 0.3;

  let pastD = '';
  let futureD = '';
  for (let i = 0; i < Math.min(todayIdx, n); i++) {
    pastD += roundedRectPath(startX + (i % cols) * cellW - barW / 2, startY + Math.floor(i / cols) * rowH - pastH / 2, barW, pastH, barW / 2);
  }
  for (let i = data.passedCount > 0 ? todayIdx + 1 : 0; i < n; i++) {
    futureD += roundedRectPath(startX + (i % cols) * cellW - barW / 2, startY + Math.floor(i / cols) * rowH - futureH / 2, barW, futureH, barW / 2);
  }

  const els = [];
  const fName = svgFontName(cfg.fontFamily);
  if (cfg.mode !== 'life') {
    const ks = Math.round(S * 0.022);
    els.push(`<text x="${num(W / 2)}" y="${num(startY - rowH * 0.72)}" text-anchor="middle" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${ks}" letter-spacing="${num(ks * 0.2)}">${escapeXml(data.kicker)}</text>`);
  }
  if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
  if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);

  if (data.passedCount > 0 && todayIdx >= 0 && todayIdx < n) {
    const cx = startX + (todayIdx % cols) * cellW;
    const cy = startY + Math.floor(todayIdx / cols) * rowH;
    const beamH = rowH * 0.84;
    const bw = barW * 1.45;
    els.push(`<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(beamH * 0.9)}" fill="url(#todayGlow)"/>`);
    els.push(`<path d="${roundedRectPath(cx - bw / 2, cy - beamH / 2, bw, beamH, bw / 2)}" fill="${cfg.accent}"/>`);
  }
  return { svg: els.join(''), bottomY: startY + totalH + rowH * 0.45 };
}

function buildPosterSvg(W, H, cfg, data, centerY, gridAreaW, palette) {
  const isLandscape = W > H;
  const S = Math.min(W, H);
  const barW = isLandscape ? Math.min(gridAreaW, H * 1.05) : gridAreaW;
  const leftX = (W - barW) / 2;
  const fName = svgFontName(cfg.fontFamily);
  const heroStr = data.leftCount.toLocaleString('en-US');
  const heroScale = heroStr.length >= 4 ? 0.175 : heroStr.length === 3 ? 0.215 : 0.265;
  const heroSize = Math.round(S * heroScale);
  const kickSize = Math.round(S * 0.025);
  const subSize = Math.round(S * 0.026);
  const metaSize = Math.round(S * 0.021);
  const segs = 40;
  const barY = centerY + (isLandscape ? S * 0.18 : H * 0.115);
  const barH = Math.max(10, Math.round(S * 0.016));
  const gap = Math.max(4, barW * 0.0085);
  const segW = (barW - gap * (segs - 1)) / segs;
  const filledSegs = Math.round((data.pct / 100) * segs);
  const activeSeg = Math.max(0, Math.min(segs - 1, filledSegs - 1));

  let pastD = '';
  let futureD = '';
  let activeD = '';
  for (let i = 0; i < segs; i++) {
    const sx = leftX + i * (segW + gap);
    if (i === activeSeg && data.passedCount > 0) activeD += roundedRectPath(sx, barY, segW, barH * 1.45, 3);
    else if (i < filledSegs) pastD += roundedRectPath(sx, barY, segW, barH, 3);
    else futureD += roundedRectPath(sx, barY, segW, barH, 3);
  }

  const els = [
    `<text x="${num(W / 2)}" y="${num(centerY - (isLandscape ? S * 0.22 : H * 0.13))}" text-anchor="middle" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${kickSize}" letter-spacing="${num(kickSize * 0.28)}">${escapeXml(data.kicker)}</text>`,
    `<text x="${num(W / 2)}" y="${num(centerY - (isLandscape ? S * 0.04 : H * 0.032) + heroSize * 0.34)}" text-anchor="middle" fill="${palette.textPrimary}" font-family="${fName}" font-weight="${cfg.fontFamily === 'Instrument Serif' ? '400' : '700'}" font-size="${heroSize}">${escapeXml(heroStr)}</text>`,
    `<text x="${num(W / 2)}" y="${num(centerY + (isLandscape ? S * 0.11 : H * 0.068))}" text-anchor="middle" fill="${cfg.accent}" font-family="${fName}" font-weight="600" font-size="${subSize}" letter-spacing="${num(subSize * 0.24)}">${escapeXml(data.unitWord)} REMAINING</text>`
  ];
  if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
  if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);
  if (activeD) els.push(`<path d="${activeD}" fill="${cfg.accent}"/>`);
  els.push(
    `<text x="${num(leftX)}" y="${num(barY + barH + S * 0.04)}" text-anchor="start" fill="${palette.textMuted}" font-family="${fName}" font-weight="500" font-size="${metaSize}" letter-spacing="${num(metaSize * 0.09)}">PASSED: ${data.passedCount.toLocaleString('en-US')}</text>`,
    `<text x="${num(leftX + barW)}" y="${num(barY + barH + S * 0.04)}" text-anchor="end" fill="${palette.textMuted}" font-family="${fName}" font-weight="500" font-size="${metaSize}" letter-spacing="${num(metaSize * 0.09)}">${data.pct.toFixed(1)}% ELAPSED</text>`
  );

  return { svg: els.join(''), bottomY: barY + barH + S * 0.068 };
}

function buildRingSvg(W, H, cfg, data, centerY, gridAreaW, palette) {
  const S = Math.min(W, H);
  const radius = Math.min(gridAreaW * 0.38, S * 0.24);
  const ticks = cfg.mode === 'countdown' && data.total <= 120 ? Math.max(24, data.total) : 72;
  const activeTick = Math.min(ticks - 1, Math.floor((data.pct / 100) * ticks));
  const innerR = radius * 0.84;
  const cx = W / 2;
  const fName = svgFontName(cfg.fontFamily);

  const els = [
    `<circle cx="${num(cx)}" cy="${num(centerY)}" r="${num(radius * 0.75)}" fill="none" stroke="${palette.future}" stroke-width="${num(Math.max(1.5, S * 0.002))}"/>`
  ];

  let pastD = '';
  let futureD = '';
  let currentLine = '';

  for (let i = 0; i < ticks; i++) {
    const angle = -Math.PI / 2 + (i / ticks) * Math.PI * 2;
    const isCurrent = data.passedCount > 0 && i === activeTick;
    const isPassed = i < activeTick;
    const r2 = isCurrent ? radius * 1.12 : (isPassed ? radius * 1.01 : radius * 0.96);
    const x1 = num(cx + Math.cos(angle) * innerR);
    const y1 = num(centerY + Math.sin(angle) * innerR);
    const x2 = num(cx + Math.cos(angle) * r2);
    const y2 = num(centerY + Math.sin(angle) * r2);

    if (isCurrent) {
      currentLine = `<circle cx="${x2}" cy="${y2}" r="${num(radius * 0.18)}" fill="url(#todayGlow)"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${cfg.accent}" stroke-width="${num(Math.max(5, S * 0.0085))}" stroke-linecap="round"/>`;
    } else if (isPassed) {
      pastD += `M${x1},${y1}L${x2},${y2}`;
    } else {
      futureD += `M${x1},${y1}L${x2},${y2}`;
    }
  }

  const strokeW = num(Math.max(2.5, S * 0.0046));
  if (pastD) els.push(`<path d="${pastD}" stroke="${palette.past}" stroke-width="${strokeW}" stroke-linecap="round"/>`);
  if (futureD) els.push(`<path d="${futureD}" stroke="${palette.future}" stroke-width="${strokeW}" stroke-linecap="round"/>`);
  if (currentLine) els.push(currentLine);

  const bigStr = `${data.leftCount.toLocaleString('en-US')}${data.unitShort}`;
  const bigSize = Math.round(radius * 0.42);
  const pctSize = Math.round(radius * 0.145);
  const kickSize = Math.round(radius * 0.095);
  els.push(
    `<text x="${num(cx)}" y="${num(centerY - radius * 0.34)}" text-anchor="middle" fill="${palette.textMuted}" font-family="${fName}" font-weight="500" font-size="${kickSize}" letter-spacing="${num(kickSize * 0.15)}">${escapeXml(data.kicker)}</text>`,
    `<text x="${num(cx)}" y="${num(centerY + bigSize * 0.25)}" text-anchor="middle" fill="${palette.textPrimary}" font-family="${fName}" font-weight="${cfg.fontFamily === 'Instrument Serif' ? '400' : '700'}" font-size="${bigSize}">${escapeXml(bigStr)}</text>`,
    `<text x="${num(cx)}" y="${num(centerY + radius * 0.26)}" text-anchor="middle" fill="${cfg.accent}" font-family="${fName}" font-weight="600" font-size="${pctSize}" letter-spacing="${num(pctSize * 0.16)}">${data.pct.toFixed(1)}%</text>`
  );
  return { svg: els.join(''), bottomY: centerY + radius * 1.18 };
}

function buildBlocksSvg(W, H, cfg, data, centerY, gridAreaW, gridLeft, palette) {
  const isLandscape = W > H;
  const S = Math.min(W, H);
  const fName = svgFontName(cfg.fontFamily);
  const els = [];
  const cardFill = palette.isLightBg ? 'rgba(15,23,42,0.04)' : 'rgba(255,255,255,0.04)';

  if (cfg.mode === 'year') {
    const cols = isLandscape ? 4 : 3;
    const rows = isLandscape ? 3 : 4;
    const usableW = isLandscape ? Math.min(gridAreaW, H * 1.22) : gridAreaW;
    const uLeft = (W - usableW) / 2;
    const gapX = usableW * 0.04;
    const gapY = H * 0.024;
    const cardW = (usableW - gapX * (cols - 1)) / cols;
    const cardH = Math.min(cardW * 0.88, (H * (isLandscape ? 0.58 : 0.44) - gapY * (rows - 1)) / rows);
    const totalH = rows * cardH + (rows - 1) * gapY;
    const startY = centerY - totalH / 2;
    const todayIdx = data.currentIndex;
    let pastD = '', futureD = '', todayEl = '';
    let globalDay = 0;

    for (let m = 0; m < 12; m++) {
      const x = uLeft + (m % cols) * (cardW + gapX);
      const y = startY + Math.floor(m / cols) * (cardH + gapY);
      els.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(cardW)}" height="${num(cardH)}" rx="${num(cardW * 0.09)}" fill="${cardFill}" stroke="${palette.future}" stroke-width="1.5"/>`);
      const ms = Math.round(Math.max(12, cardW * 0.09));
      els.push(`<text x="${num(x + cardW * 0.1)}" y="${num(y + cardH * 0.09 + ms * 0.8)}" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${ms}" letter-spacing="${num(ms * 0.12)}">${MONTH_SHORT[m]}</text>`);

      const dim = new Date(data.year, m + 1, 0).getDate();
      const padX = cardW * 0.11;
      const stepX = (cardW - padX * 2) / 6;
      const innerTop = y + cardH * 0.3;
      const stepY = (cardH - (innerTop - y) - cardH * 0.1) / 4;
      const dotD = Math.min(stepX, stepY) * 0.68;

      for (let d = 0; d < dim; d++) {
        const dx = x + padX + (d % 7) * stepX;
        const dy = innerTop + Math.floor(d / 7) * stepY;
        if (globalDay === todayIdx) todayEl = `<path d="${shapePath(dx, dy, dotD * 1.25, 'circle')}" fill="${cfg.accent}"/>`;
        else if (globalDay < todayIdx) pastD += shapePath(dx, dy, dotD, 'circle');
        else futureD += shapePath(dx, dy, dotD, 'circle');
        globalDay++;
      }
    }
    if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
    if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);
    if (todayEl) els.push(todayEl);
    return { svg: els.join(''), bottomY: startY + totalH };
  }

  if (cfg.mode === 'countdown') {
    const groupSize = data.total <= 140 ? 7 : 10;
    const groups = Math.ceil(data.total / groupSize);
    const cols = isLandscape ? (groups <= 8 ? 4 : 5) : (groups <= 8 ? 2 : groups <= 16 ? 3 : 4);
    const rows = Math.ceil(groups / cols);
    const usableW = isLandscape ? Math.min(gridAreaW, H * 1.25) : gridAreaW;
    const uLeft = (W - usableW) / 2;
    const gapX = usableW * 0.035;
    const gapY = H * 0.018;
    const cardW = (usableW - gapX * (cols - 1)) / cols;
    const cardH = Math.min(cardW * 0.44, (H * (isLandscape ? 0.56 : 0.44) - gapY * (rows - 1)) / rows);
    const totalH = rows * cardH + (rows - 1) * gapY;
    const startY = centerY - totalH / 2;
    const todayIdx = data.currentIndex;
    const ts = Math.round(S * 0.026);
    els.push(`<text x="${num(W / 2)}" y="${num(startY - H * 0.026)}" text-anchor="middle" fill="${palette.textPrimary}" font-family="${fName}" font-weight="600" font-size="${ts}" letter-spacing="${num(ts * 0.18)}">${escapeXml(data.title)}</text>`);

    let pastD = '', futureD = '', todayEl = '';
    for (let g = 0; g < groups; g++) {
      const x = uLeft + (g % cols) * (cardW + gapX);
      const y = startY + Math.floor(g / cols) * (cardH + gapY);
      els.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(cardW)}" height="${num(cardH)}" rx="12" fill="${cardFill}" stroke="${palette.future}" stroke-width="1.3"/>`);
      const ls = Math.round(Math.max(11, cardH * 0.22));
      els.push(`<text x="${num(x + cardW * 0.09)}" y="${num(y + cardH * 0.14 + ls * 0.8)}" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${ls}">${groupSize === 7 ? 'W' : 'P'}${g + 1}</text>`);
      const countInGroup = Math.min(groupSize, data.total - g * groupSize);
      const padX = cardW * 0.09;
      const stepX = countInGroup > 1 ? (cardW - padX * 2) / (groupSize - 1) : 0;
      const dotD = Math.min(stepX * 0.72, cardH * 0.28);
      const dy = y + cardH * 0.66;
      for (let k = 0; k < countInGroup; k++) {
        const idx = g * groupSize + k;
        const dx = x + padX + k * stepX;
        if (idx === todayIdx && data.passedCount > 0) todayEl = `<path d="${shapePath(dx, dy, dotD * 1.25, 'circle')}" fill="${cfg.accent}"/>`;
        else if (idx < todayIdx) pastD += shapePath(dx, dy, dotD, 'circle');
        else futureD += shapePath(dx, dy, dotD, 'circle');
      }
    }
    if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
    if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);
    if (todayEl) els.push(todayEl);
    return { svg: els.join(''), bottomY: startY + totalH };
  }

  // Life in Weeks: Decade Chapters
  const cols = 52;
  const decades = Math.ceil(data.totalYears / 10);
  const axisPad = cfg.showAgeLabels ? S * 0.055 : 0;
  const rawUsableW = gridAreaW - axisPad;
  const usableW = isLandscape ? Math.min(rawUsableW, H * 0.75) : rawUsableW;
  const blockLeft = (W - (usableW + axisPad)) / 2;
  const cellW = usableW / cols;
  const decadeGap = H * 0.011;
  const maxH = H * (isLandscape ? 0.64 : 0.54) - (decades - 1) * decadeGap;
  const cellH = Math.min(cellW * 1.05, maxH / data.totalYears);
  const dotD = Math.min(cellW, cellH) * 0.7;
  const totalH = data.totalYears * cellH + (decades - 1) * decadeGap;
  const startY = centerY - totalH / 2;
  const startX = blockLeft + axisPad + cellW / 2;
  const todayIdx = data.currentIndex;
  let pastD = '', futureD = '', todayEl = '';

  for (let r = 0; r < data.totalYears; r++) {
    const decIdx = Math.floor(r / 10);
    const y = startY + r * cellH + decIdx * decadeGap + cellH / 2;
    if (cfg.showAgeLabels && r % 10 === 0) {
      const as = Math.round(Math.max(10, S * 0.014));
      els.push(`<text x="${num(blockLeft + axisPad * 0.72)}" y="${num(y - cellH * 0.45 + as * 0.85)}" text-anchor="end" fill="${palette.textMuted}" font-family="${fName}" font-weight="600" font-size="${as}">${String(r).padStart(2, '0')}s</text>`);
    }
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const x = startX + c * cellW;
      if (idx === todayIdx) todayEl = `<path d="${shapePath(x, y, dotD * 1.35, 'circle')}" fill="${cfg.accent}"/>`;
      else if (idx < todayIdx) pastD += shapePath(x, y, dotD, 'circle');
      else futureD += shapePath(x, y, dotD, 'circle');
    }
  }
  if (pastD) els.push(`<path d="${pastD}" fill="${palette.past}"/>`);
  if (futureD) els.push(`<path d="${futureD}" fill="${palette.future}"/>`);
  if (todayEl) els.push(todayEl);
  return { svg: els.join(''), bottomY: startY + totalH };
}

// ============================================================
// Full SVG Document Builder
// ============================================================
function buildWallpaperSvg(cfg, today) {
  const W = cfg.w;
  const H = cfg.h;
  const theme = THEMES[cfg.themeId] || THEMES.obsidian;
  const data = computeModeData(cfg, today);
  const insights = generateTimeInsights(cfg, data);
  // Rotate insight daily automatically
  const insightIdx = Math.abs(dayOfYear(today)) % insights.length;
  const insightText = insights[insightIdx];

  const isLightBg = !cfg.transparent && isLightColor(cfg.baseBg);
  const palette = {
    isLightBg,
    past: cfg.colorMode === 'accent' ? cfg.accent : (isLightBg ? '#0f172a' : theme.past),
    future: isLightBg ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.17)',
    textPrimary: isLightBg ? 'rgba(15,23,42,0.9)' : 'rgba(244,244,245,0.92)',
    textMuted: isLightBg ? 'rgba(51,65,85,0.62)' : 'rgba(228,228,231,0.66)'
  };

  const { r: ar, g: ag, b: ab } = hexToRgb(cfg.accent);
  const defs = [
    `<radialGradient id="todayGlow" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="rgb(${ar},${ag},${ab})" stop-opacity="0.6"/><stop offset="50%" stop-color="rgb(${ar},${ag},${ab})" stop-opacity="0.18"/><stop offset="100%" stop-color="rgb(${ar},${ag},${ab})" stop-opacity="0"/></radialGradient>`
  ];

  const bgLayers = [];
  if (cfg.transparent) {
    // Optional soft dark scrim for personal gallery photo overlay readability
    const dimAlpha = cfg.dim / 100;
    if (dimAlpha > 0.01) {
      defs.push(
        `<linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#000" stop-opacity="${num(Math.min(0.75, dimAlpha * 0.9 + 0.15))}"/><stop offset="100%" stop-color="#000" stop-opacity="0"/></linearGradient>`,
        `<linearGradient id="botScrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="${num(Math.min(0.7, dimAlpha * 0.8 + 0.15))}"/></linearGradient>`
      );
      bgLayers.push(
        `<rect width="${W}" height="${H}" fill="#000" fill-opacity="${num(dimAlpha)}"/>`,
        `<rect width="${W}" height="${num(H * 0.34)}" fill="url(#topScrim)"/>`,
        `<rect y="${num(H * 0.72)}" width="${W}" height="${num(H * 0.28)}" fill="url(#botScrim)"/>`
      );
    }
  } else {
    bgLayers.push(`<rect width="${W}" height="${H}" fill="${cfg.baseBg}"/>`);
    const meshAlpha = cfg.meshIntensity / 100;
    if (meshAlpha > 0.01) {
      const orbs = [
        { id: 'orb1', x: W * 0.16, y: H * 0.18, r: Math.max(W, H) * 0.68, c: theme.mesh[0], a: 0.92 },
        { id: 'orb2', x: W * 0.88, y: H * 0.46, r: Math.max(W, H) * 0.72, c: theme.mesh[1], a: 0.86 },
        { id: 'orb3', x: W * 0.24, y: H * 0.84, r: Math.max(W, H) * 0.64, c: theme.mesh[2], a: 0.8 }
      ];
      for (const o of orbs) {
        defs.push(`<radialGradient id="${o.id}" cx="${num(o.x)}" cy="${num(o.y)}" r="${num(o.r)}" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="${o.c}" stop-opacity="${num(o.a * meshAlpha)}"/><stop offset="55%" stop-color="${o.c}" stop-opacity="${num(o.a * meshAlpha * 0.36)}"/><stop offset="100%" stop-color="${o.c}" stop-opacity="0"/></radialGradient>`);
        bgLayers.push(`<rect width="${W}" height="${H}" fill="url(#${o.id})"/>`);
      }
    }
  }

  const centerY = H * (0.50 + cfg.yOffset / 100);
  const gridAreaW = W * (cfg.gridWidthPct / 100);
  const gridLeft = (W - gridAreaW) / 2;

  let bodyResult;
  if (cfg.concept === 'tally') bodyResult = buildTallySvg(W, H, cfg, data, centerY, gridAreaW, palette);
  else if (cfg.concept === 'poster') bodyResult = buildPosterSvg(W, H, cfg, data, centerY, gridAreaW, palette);
  else if (cfg.concept === 'ring') bodyResult = buildRingSvg(W, H, cfg, data, centerY, gridAreaW, palette);
  else if (cfg.concept === 'blocks') bodyResult = buildBlocksSvg(W, H, cfg, data, centerY, gridAreaW, gridLeft, palette);
  else bodyResult = buildMatrixSvg(W, H, cfg, data, centerY, gridAreaW, gridLeft, palette);

  const footerEls = [];
  const fName = svgFontName(cfg.fontFamily);

  const isLandscape = W > H;
  const S = Math.min(W, H);
  // Stats caption
  if (cfg.captionStyle !== 'hidden' && cfg.concept !== 'poster') {
    let cap = '';
    const pctStr = `${data.pct.toFixed(1)}%`;
    if (cfg.captionStyle === 'minimal') {
      const leftLbl = cfg.mode === 'life' ? `${data.leftCount.toLocaleString('en-US')}W LEFT` : `${data.leftCount}D LEFT`;
      const pref = cfg.mode === 'year' ? `${data.year}` : cfg.mode === 'countdown' ? `${data.passedCount}/${data.total}` : `WK ${data.passedCount.toLocaleString('en-US')}`;
      cap = `${pref}  ·  ${pctStr}  ·  ${leftLbl}`;
    } else if (cfg.captionStyle === 'days') {
      cap = `${data.leftCount.toLocaleString('en-US')} ${data.unitWord} LEFT`;
    } else {
      cap = `${pctStr} COMPLETE`;
    }
    const cs = Math.round(S * 0.0205);
    const cy = Math.min(H * (isLandscape ? 0.82 : 0.785), bodyResult.bottomY + H * 0.025 + cs);
    footerEls.push(`<text x="${num(W / 2)}" y="${num(cy)}" text-anchor="middle" fill="${palette.textMuted}" font-family="${fName}" font-weight="500" font-size="${cs}" letter-spacing="${num(cs * 0.12)}">${escapeXml(cap)}</text>`);
  }

  // Daily rotating English insight / custom mantra
  const footerQuote = cfg.customMantra ? cfg.customMantra : (cfg.showInsight ? insightText : '');
  if (footerQuote) {
    const isSerif = cfg.fontFamily === 'Instrument Serif' || !cfg.customMantra;
    const qs = Math.round(S * (isSerif ? 0.032 : 0.022));
    const maxChars = isLandscape ? 68 : (isSerif ? 42 : 46);
    const lines = wrapLines(footerQuote, maxChars);
    const lh = qs * 1.24;
    const startY = H * (isLandscape ? 0.89 : 0.858) - ((lines.length - 1) * lh) / 2 + qs * 0.3;
    const ff = isSerif ? 'Instrument Serif, Georgia, serif' : fName;
    const fs = isSerif ? 'italic' : 'normal';
    lines.forEach((line, i) => {
      footerEls.push(`<text x="${num(W / 2)}" y="${num(startY + i * lh)}" text-anchor="middle" fill="${palette.textPrimary}" fill-opacity="0.78" font-family="${ff}" font-style="${fs}" font-weight="400" font-size="${qs}">${escapeXml(line)}</text>`);
    });
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs.join('')}</defs>${bgLayers.join('')}${bodyResult.svg}${footerEls.join('')}</svg>`;
}

// ============================================================
// Vercel Serverless Handler
// ============================================================
module.exports = async function handler(req, res) {
  try {
    const q = req.query || {};
    const tz = getSafeTimezone(q.tz);
    const today = getTodayInTimezone(tz);

    const themeId = THEMES[q.theme] ? q.theme : 'obsidian';
    const theme = THEMES[themeId];
    const transparent = q.transparent === '1' || q.transparent === 'true';

    const cfg = {
      w: Math.round(clamp(q.w, 500, 5120, 1179)),
      h: Math.round(clamp(q.h, 500, 5120, 2556)),
      mode: ['year', 'countdown', 'life'].includes(q.mode) ? q.mode : 'year',
      year: (q.year && q.year !== 'auto') ? Math.round(clamp(q.year, 2020, 2100, today.getFullYear())) : today.getFullYear(),
      yearLayout: q.yl === 'months' ? 'months' : 'balanced',
      goalTitle: typeof q.goal === 'string' ? q.goal.slice(0, 28) : 'MONK MODE',
      cdStart: typeof q.s === 'string' ? q.s : '',
      cdTarget: typeof q.t === 'string' ? q.t : '',
      birthDate: typeof q.b === 'string' ? q.b : '2000-06-15',
      lifeExpectancy: [75, 80, 85, 90].includes(Number(q.exp)) ? Number(q.exp) : 80,
      showAgeLabels: q.age !== '0',
      concept: ['matrix', 'tally', 'poster', 'ring', 'blocks'].includes(q.concept) ? q.concept : 'matrix',
      dotShape: ['circle', 'squircle', 'pill', 'diamond'].includes(q.shape) ? q.shape : 'circle',
      themeId,
      baseBg: safeHex(q.bg, theme.base),
      accent: safeHex(q.accent, theme.accent),
      colorMode: q.cm === 'accent' ? 'accent' : 'mono',
      meshIntensity: clamp(q.mesh, 0, 100, theme.meshDefault),
      fontFamily: ['Inter', 'JetBrains Mono', 'Space Grotesk', 'Instrument Serif'].includes(q.font) ? q.font : 'Inter',
      yOffset: clamp(q.y, -18, 22, 5),
      gridWidthPct: clamp(q.gw, 55, 88, 74),
      captionStyle: ['minimal', 'days', 'percent', 'hidden'].includes(q.cap) ? q.cap : 'minimal',
      showInsight: q.ins !== '0',
      customMantra: typeof q.m === 'string' ? q.m.trim().slice(0, 72) : '',
      transparent,
      dim: clamp(q.dim, 0, 85, 50)
    };

    const [svgString, fontFiles] = await Promise.all([
      Promise.resolve(buildWallpaperSvg(cfg, today)),
      resolveFontFilesOnce()
    ]);

    const resvg = new Resvg(svgString, {
      fitTo: cfg.w >= cfg.h
        ? { mode: 'width', value: Math.min(cfg.w, 3840) }
        : { mode: 'height', value: Math.min(cfg.h, 3840) },
      font: {
        fontFiles,
        loadSystemFonts: fontFiles.length === 0,
        defaultFontFamily: 'Inter',
        sansSerifFamily: 'Inter',
        serifFamily: 'Instrument Serif',
        monospaceFamily: 'JetBrains Mono'
      }
    });
    const pngData = resvg.render();
    const pngBuffer = pngData.asPng();

    const dateTag = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const edgeTtl = Math.min(300, getSecondsUntilMidnightInTimezone(tz));
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="lockgrid-${cfg.mode}-${dateTag}.png"`);
    res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${edgeTtl}, must-revalidate`);
    res.status(200).send(pngBuffer);
  } catch (err) {
    console.error('LockGrid /api/wallpaper error:', err);
    res.status(500).json({ error: 'Failed to generate wallpaper image' });
  }
};
