require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.FOOTBALL_DATA_API_KEY;
const API = "https://api.football-data.org/v4";

// Free-tier European competitions. Availability is controlled by the provider's plan.
const COMPETITIONS = [
  { code: "CL", name: "لیگ قهرمانان اروپا" },
  { code: "PL", name: "لیگ برتر انگلیس" },
  { code: "ELC", name: "چمپیونشیپ انگلیس" },
  { code: "BL1", name: "بوندس‌لیگا" },
  { code: "SA", name: "سری آ ایتالیا" },
  { code: "PD", name: "لالیگا" },
  { code: "FL1", name: "لیگ یک فرانسه" },
  { code: "DED", name: "اردیویسه هلند" },
  { code: "PPL", name: "لیگ پرتغال" },
  { code: "EC", name: "جام ملت‌های اروپا" }
];

app.use(express.static(path.join(__dirname, "public")));
let cache = { matches: [], standings: {}, updatedAt: null, errors: [] };
let refreshingMatches = false;
let refreshingTables = false;

async function apiGet(endpoint) {
  if (!API_KEY) throw new Error("کلید API تنظیم نشده است. فایل .env را تکمیل کنید.");
  const response = await fetch(API + endpoint, {
    headers: { "X-Auth-Token": API_KEY, "User-Agent": "FootballEmpire/1.0" }
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`خطای سرویس فوتبال (${response.status}): ${body.slice(0, 180)}`);
  }
  return response.json();
}

async function refreshMatches() {
  if (refreshingMatches || !API_KEY) return;
  refreshingMatches = true;
  try {
    const codes = COMPETITIONS.map(c => c.code).join(",");
    const data = await apiGet(`/matches?competitions=${codes}`);
    cache.matches = (data.matches || []).map(m => ({
      id: m.id, competition: m.competition?.name || "",
      code: m.competition?.code || "",
      utcDate: m.utcDate, status: m.status,
      home: m.homeTeam?.name || "نامشخص",
      away: m.awayTeam?.name || "نامشخص",
      homeScore: m.score?.fullTime?.home ?? m.score?.regularTime?.home ?? null,
      awayScore: m.score?.fullTime?.away ?? m.score?.regularTime?.away ?? null,
      matchday: m.matchday
    }));
    cache.updatedAt = new Date().toISOString();
    cache.errors = cache.errors.filter(e => !e.startsWith("مسابقات:"));
  } catch (e) {
    cache.errors = [`مسابقات: ${e.message}`, ...cache.errors.filter(x => !x.startsWith("مسابقات:"))];
  } finally { refreshingMatches = false; }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function refreshStandings() {
  if (refreshingTables || !API_KEY) return;
  refreshingTables = true;
  const next = { ...cache.standings };
  try {
    for (const comp of COMPETITIONS) {
      try {
        const data = await apiGet(`/competitions/${comp.code}/standings`);
        const table = data.standings?.find(s => s.type === "TOTAL")?.table || data.standings?.[0]?.table || [];
        next[comp.code] = {
          name: comp.name,
          rows: table.map(r => ({
            position: r.position, team: r.team?.name || "نامشخص",
            played: r.playedGames, won: r.won, draw: r.draw, lost: r.lost,
            goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst,
            goalDifference: r.goalDifference, points: r.points
          }))
        };
      } catch (e) {
        cache.errors = [`جدول ${comp.name}: ${e.message}`, ...cache.errors.filter(x => !x.startsWith(`جدول ${comp.name}:`))];
      }
      // Stay well below the free plan's 10 requests/minute.
      await sleep(7000);
    }
    cache.standings = next;
  } finally { refreshingTables = false; }
}

app.get("/api/status", (_req, res) => res.json({
  configured: Boolean(API_KEY), updatedAt: cache.updatedAt,
  competitionCount: COMPETITIONS.length, errors: cache.errors
}));
app.get("/api/competitions", (_req, res) => res.json(COMPETITIONS));
app.get("/api/matches", (_req, res) => {
  const date = _req.query.date;
  const matches = date ? cache.matches.filter(m => (m.utcDate || "").startsWith(date)) : cache.matches;
  res.json({ matches, updatedAt: cache.updatedAt });
});
app.get("/api/standings/:code", (req, res) => {
  const item = cache.standings[req.params.code.toUpperCase()];
  if (!item) return res.status(404).json({ error: "جدول هنوز دریافت نشده است." });
  res.json(item);
});
app.get("/api/standings", (_req, res) => res.json(cache.standings));

app.get("/api/refresh", async (_req, res) => {
  if (!API_KEY) return res.status(400).json({ error: "ابتدا کلید API را در .env قرار دهید." });
  await refreshMatches();
  res.json({ ok: true, updatedAt: cache.updatedAt, errors: cache.errors });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

if (!API_KEY) console.warn("تنظیم نشده: FOOTBALL_DATA_API_KEY را در .env وارد کنید.");
else {
  refreshMatches();
  refreshStandings();
  setInterval(refreshMatches, 5 * 60 * 1000);
  setInterval(refreshStandings, 6 * 60 * 60 * 1000);
}
app.listen(PORT, () => console.log(`Football Empire running on port ${PORT}`));
