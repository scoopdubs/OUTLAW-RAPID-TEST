// Public: live conditions for the "About" section snow tracker.
// GET /api/snow  ->  { resorts: [ {name, vertical, isOpen, statusText, tempC, conditions, meta}, ... ] }
//
// Calls Open-Meteo's free weather API, which needs no API key and has no
// billing tier, so there is nothing here that can be abused to run up a
// bill. Season open/close dates and vertical drop are fixed resort facts
// (update RESORTS once a year when Outlaw confirms next season's dates).

const RESORTS = [
  { slug: 'sunshine', name: 'Banff Sunshine Village', lat: 51.2064, lon: -115.7631, vertical: 535, open: [10, 31], close: [5, 16] },
  { slug: 'louise', name: 'Lake Louise', lat: 51.4341, lon: -116.1745, vertical: 991, open: [11, 3], close: [5, 3] },
  { slug: 'norquay', name: 'Mount Norquay', lat: 51.2028, lon: -115.6019, vertical: 820, open: [11, 14], close: [4, 18] },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const WEATHER_TEXT = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle',
  56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy rain showers',
  85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail',
};

function weatherText(code) {
  return WEATHER_TEXT[code] || 'Conditions unavailable';
}

function formatMonthDay(monthDay) {
  const [m, d] = monthDay;
  return MONTHS[m - 1] + ' ' + d;
}

// Ski seasons cross the calendar year boundary (open in Oct/Nov, close the
// following Apr/May), so "is it open" compares month/day against both ends.
function isOpenToday(resort, now) {
  const open = new Date(now.getFullYear(), resort.open[0] - 1, resort.open[1]);
  const close = new Date(now.getFullYear(), resort.close[0] - 1, resort.close[1]);
  return now >= open || now <= close;
}

async function fetchWeather(resort) {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + resort.lat +
    '&longitude=' + resort.lon + '&current_weather=true';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) throw new Error('weather fetch failed');
    const data = await r.json();
    return data.current_weather;
  } finally {
    clearTimeout(timeout);
  }
}

function buildResortPayload(resort, weather, now) {
  const open = isOpenToday(resort, now);
  const payload = {
    name: resort.name,
    vertical: resort.vertical,
    isOpen: open,
    statusText: open ? 'Open' : 'Closed',
    meta: open
      ? 'Lifts running. Check the resort site for today\'s hours.'
      : 'No snow yet. Season starts ' + formatMonthDay(resort.open) + '.',
  };
  if (weather) {
    payload.tempC = Math.round(weather.temperature * 10) / 10;
    payload.conditions = weatherText(weather.weathercode);
  } else {
    payload.tempC = null;
    payload.conditions = null;
  }
  return payload;
}

module.exports = async (req, res) => {
  try {
    const now = new Date();
    const results = await Promise.allSettled(RESORTS.map(fetchWeather));
    const resorts = RESORTS.map((resort, i) => {
      const weather = results[i].status === 'fulfilled' ? results[i].value : null;
      return buildResortPayload(resort, weather, now);
    });
    // Cache for 30 minutes so we don't hammer Open-Meteo on every page load.
    res.setHeader('Cache-Control', 'public, max-age=1800, stale-while-revalidate=3600');
    return res.status(200).json({ resorts });
  } catch (e) {
    // Never let a weather hiccup break the page. The front end falls back
    // to a plain message when resorts comes back empty.
    return res.status(200).json({ resorts: [] });
  }
};
