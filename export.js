// כתיבת תוצאות התחזית לגיליון "תחזית מהאפליקציה" בחשבון של מתן, לקריאה של נועה.
// הגיליון נוצר ע"י האפליקציה עצמה, ולכן מספיקה הרשאת drive.file (כתיבה רק לקבצים שהאפליקציה יצרה).
// לא נכתבים כאן תנועות בנק או מספרי חשבון/כרטיס מלאים, רק תוצאות.
import { addDays } from "./forecast.js";

export const EXPORT_TITLE = "תחזית מהאפליקציה";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const TABS = { sum: "סיכום", daily: "יתרה יומית", events: "אירועים" };
const DAILY_DAYS = 90, EVENT_DAYS = 60, ADVICE_DAYS = 30, SUPPLIER_TERMS = 90;

const r2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shotef = (d, days) => { const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12); return addDays(iso(end), days); };

async function call(token, url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  if (!res.ok) { const e = new Error(`sheets ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

async function create(token) {
  const body = {
    properties: { title: EXPORT_TITLE, locale: "iw_IL", timeZone: "Asia/Jerusalem" },
    sheets: Object.values(TABS).map((title, i) => ({ properties: { title, index: i, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } }))
  };
  const r = await call(token, API, { method: "POST", body: JSON.stringify(body) });
  return r.spreadsheetId;
}

// מוודא שהגיליון קיים ושיש בו שלוש הלשוניות. אם נמחק או שאין גישה: יוצר חדש.
async function ensure(token, id) {
  if (id) {
    try {
      const r = await call(token, `${API}/${id}?fields=sheets.properties.title`);
      const have = new Set(r.sheets.map((s) => s.properties.title));
      const missing = Object.values(TABS).filter((t) => !have.has(t));
      if (missing.length) await call(token, `${API}/${id}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } } })) }) });
      return { id, created: false };
    } catch (e) {
      if (e.status !== 404 && e.status !== 403) throw e;
    }
  }
  return { id: await create(token), created: true };
}

export function buildRows(F, c, settings, now = new Date()) {
  const limits = settings.limits || {}, cushion = settings.cushion || 0;
  const stamp = `${iso(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  // ---- סיכום ----
  const sum = [["נושא", "חשבון", "סכום (₪)", "תאריך", "הערה"]];
  sum.push(["עודכן", "", "", stamp, "מתעדכן בכל פתיחה או רענון של האפליקציה אצל מתן"]);
  const rooms = {};
  for (const a of F.accts) {
    const limit = limits[a.limitKey] || 0, floor = -limit + cushion;
    rooms[a.key] = Math.max(0, Math.floor(a.lowWorst.bal - floor));
    sum.push(["יתרת פתיחה", a.key, F.start[a.key].bal, F.start[a.key].date, F.start[a.key].src]);
    sum.push([`נקודה נמוכה ${ADVICE_DAYS} יום, מחמיר`, a.key, a.lowWorst.bal, a.lowWorst.date, "בלי תקבולים מוערכים"]);
    sum.push([`נקודה נמוכה ${ADVICE_DAYS} יום, צפוי`, a.key, a.lowExp.bal, a.lowExp.date, "עם תקבולים לפי מועד בגיליון (עמודה G)"]);
    sum.push(["אופטימי באותו תאריך", a.key, a.lowOpt.bal, a.lowOpt.date, "יתרה אופטימית בתאריך הנקודה הנמוכה במחמיר"]);
    sum.push(["מסגרת", a.key, limit, "", ""]);
    sum.push(["כרית", a.key, cushion, "", ""]);
    sum.push(["מרווח מהכרית במחמיר", a.key, r2(a.lowWorst.bal - floor), "", "שלילי = חוצה את הכרית"]);
  }
  if (F.advice.length && F.advice.every((x) => !x.enough)) sum.push(["המלצת העברה", "", "", "", "שני החשבונות חוצים את הכרית במחמיר. העברה ביניהם לא פותרת: צריך גבייה או דחיית תשלומים"]);
  else if (F.advice.length) for (const x of F.advice)
    sum.push(["המלצת העברה", `מ${x.from} ל${x.to}`, x.amount, x.by, x.enough ? "עד התאריך" : `אין מספיק מרווח בחשבון הנותן (${x.room})`]);
  else sum.push(["המלצת העברה", "", "", "", "אין"]);
  const late = F.receivables.filter((r) => r.overdue);
  sum.push(["חובות לקוחות באיחור", "עסקי 151", r2(late.reduce((t, r) => t + r.open, 0)), "", `${late.length} מסמכים. לפי עמודה G`]);
  const opt = F.receivables.filter((r) => r.optimistic);
  sum.push(["נכנס לאופטימי", "עסקי 151", r2(opt.reduce((t, r) => t + r.open, 0)), "", `${opt.length} מסמכים, בפיזור על 60 יום`]);
  // ספקים: לא חלק מהתחזית. שוטף+90 הוא יעד עדיפות, והמרווח הוא כמה אפשר לשלם בלי לחצות את הכרית
  const today = F.today;
  const byAcc = {};
  for (const d of c.debts) (byAcc[d.account || "לא צוין"] ||= []).push(d);
  for (const [acc, ds] of Object.entries(byAcc)) {
    const past = ds.filter((d) => d.docDate && shotef(d.docDate, SUPPLIER_TERMS) < today);
    const noDate = ds.filter((d) => !d.docDate).length;
    sum.push(["חוב פתוח לספקים", acc, r2(ds.reduce((t, d) => t + d.open, 0)), "", `${ds.length} חובות`]);
    sum.push([`מזה עבר שוטף+${SUPPLIER_TERMS}`, acc, r2(past.reduce((t, d) => t + d.open, 0)), "", `${past.length} חובות${noDate ? `; ${noDate} בלי תאריך מסמך, לא נבדקו` : ""}`]);
  }
  for (const a of F.accts) sum.push(["אפשר לשלם עכשיו בלי לחצות את הכרית", a.key, rooms[a.key], "", `לפי המחמיר, ${ADVICE_DAYS} יום`]);

  // ---- יתרה יומית ----
  const daily = [["תאריך", ...F.accts.flatMap((a) => [`${a.key} מחמיר`, `${a.key} צפוי`, `${a.key} אופטימי`])]];
  const end = addDays(today, DAILY_DAYS);
  const idx = F.accts.map((a) => ({ w: new Map(a.worst.map((p) => [p.date, p.bal])), e: new Map(a.expected.map((p) => [p.date, p.bal])), o: new Map(a.opt.map((p) => [p.date, p.bal])) }));
  for (let d = today; d <= end; d = addDays(d, 1)) daily.push([d, ...idx.flatMap((m) => [m.w.get(d) ?? "", m.e.get(d) ?? "", m.o.get(d) ?? ""])]);

  // ---- אירועים ----
  const events = [["תאריך", "חשבון", "תיאור", "סכום (₪)", "סוג", "מזהה", "בסיס"]];
  const evEnd = addDays(today, EVENT_DAYS);
  const kind = (e) => e.optimisticOnly ? "אופטימי" : e.expectedOnly ? "צפוי" : e.certainty === "measured" ? "נמדד" : e.certainty === "range" ? "מוערך (טווח)" : "מוערך";
  const all = [...F.events, ...F.car.map((e) => ({ ...e, account: "רכב (מאוחד בלבד)" }))].filter((e) => e.date <= evEnd).sort((a, b) => a.date.localeCompare(b.date));
  for (const e of all) events.push([e.date, e.account, e.label, r2(e.amount), kind(e), e.ref || "", e.basis || e.src || ""]);

  return { [TABS.sum]: sum, [TABS.daily]: daily, [TABS.events]: events };
}

// כותב הכל. מחזיר { id, created }. השגיאות עולות למעלה.
export async function exportForecast(token, id, F, c, settings) {
  const r = await ensure(token, id);
  const rows = buildRows(F, c, settings);
  await call(token, `${API}/${r.id}/values:batchClear`, { method: "POST", body: JSON.stringify({ ranges: Object.keys(rows).map((t) => `'${t}'!A:Z`) }) });
  await call(token, `${API}/${r.id}/values:batchUpdate`, { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: Object.entries(rows).map(([t, values]) => ({ range: `'${t}'!A1`, values })) }) });
  return r;
}
