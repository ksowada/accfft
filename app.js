const N = 128,
  MAX_GAP = 100, // ms without samples after which the last value is repeated
  RESTART_TIME = 2000, // ms without samples after which the sensor is restarted
  WAIT_TIME = 3000, // ms to put the device down before measuring
  MEASURE_TIME = 10000, // ms
  WAVE_TIME = 2000, // ms shown in the live waveform
  MAX_FREQ = 30, // Hz, right end of the spectrum, half the usual sensor rate
  GRAVITY_TIME = 1000, // ms, time constant to find gravity in the values
  buffer = { x: [], y: [], z: [], t: [] }, // last N samples, for the spectrum
  recent = { x: [], y: [], z: [], t: [] }; // last WAVE_TIME, for the waveform
const el = (id) => document.getElementById(id),
  toggle = el("toggle"),
  measure = el("measure"),
  clear = el("clear"),
  only = el("only"),
  zero = el("zero"),
  status = el("status");
let running = false,
  receiving = false, // a sample arrived since the start
  lastEvent = 0, // time of the last sample or sensor start
  sampleRate = 0,
  liveCache = null, // spectra of the live window, until the next sample
  measurement = null, // running measurement
  result = null, // finished measurement, shown instead of live data
  wakeLock = null,
  cursor = null, // frequency picked in the spectrum
  latest = null, // last sensor values
  gravity = null, // slow average of the sensor values
  statistics = null, // of all values since the start, with and without gravity
  shown = "actual", // what the four values show, one of MODES
  totalOnly = true, // hide the single directions in both charts
  zeroG = true; // remove gravity from the values and the waveform
try {
  totalOnly = localStorage.getItem("accfft-total-only") !== "false";
  zeroG = localStorage.getItem("accfft-zero-g") !== "false";
} catch {
  // Storage can be blocked, then the choices are not remembered.
}
const MODES = ["actual", "min", "max", "mean"]; // in the order of the taps
const colors = { x: "#ff7272", y: "#70a7ff", z: "#f6d365", m: "#69d6a5" };
const GUTTER = 38, // space for the labels of the vertical axis
  TOP = 24, // space for its unit
  BOTTOM = 20, // space for the labels of the horizontal axis
  STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200],
  HOLD_TIME = 500, // ms the vertical scale remembers extremes
  GROW_TIME = 60, // ms, time constant when it grows
  SHRINK_TIME = 300, // ms, time constant when it shrinks
  scales = {}; // vertical scale of each live chart
function resize(canvas) {
  const d = devicePixelRatio || 1,
    r = canvas.getBoundingClientRect(),
    w = Math.round(r.width * d),
    h = Math.round(r.height * d);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").scale(d, d);
  }
  return r;
}
// Vertical scale that fits lo to hi and starts and ends on a labelled value.
function fitScale(lo, hi, height) {
  const count = Math.max(2, Math.floor(height / 24)),
    step =
      STEPS.find((s) => Math.ceil(hi / s) - Math.floor(lo / s) <= count) || 500;
  return {
    min: Math.floor(lo / step) * step,
    max: Math.ceil(hi / step) * step,
    step,
  };
}
// Vertical scale of live charts. It glides to the latest extremes,
// at once when they grow and after a short hold when they shrink, so noise
// hardly moves it.
function smoothScale(id, lo, hi, height) {
  const now = performance.now(),
    old = scales[id],
    recent = (old?.recent || []).filter((r) => now - r.now < HOLD_TIME);
  recent.push({ now, lo, hi });
  // A little space keeps the curves off the edges.
  const low = Math.min(...recent.map((r) => r.lo)) * 1.05,
    high = Math.max(...recent.map((r) => r.hi)) * 1.05,
    glide = (from, to, grows) =>
      to +
      (from - to) * Math.exp((old.now - now) / (grows ? GROW_TIME : SHRINK_TIME)),
    min = old ? glide(old.min, low, low < old.min) : low,
    max = old ? glide(old.max, high, high > old.max) : high,
    count = Math.max(2, Math.floor(height / 24)),
    // Finer labels need some reserve, so they do not switch back and forth.
    step =
      STEPS.find(
        (s) => (max - min) / s <= (s < old?.step ? count * 0.8 : count),
      ) || 500;
  return (scales[id] = { min, max, step, now, recent });
}
function ticks({ min, max, step }) {
  const digits = Math.max(0, -Math.floor(Math.log10(step))),
    list = [];
  // The small tolerance keeps the last tick despite rounding errors.
  for (let i = Math.ceil(min / step - 1e-6); i * step <= max + step * 1e-6; i++)
    list.push({ v: i * step, text: (i * step).toFixed(digits).replace("-", "−") });
  return list;
}
// axis: { min, max, unit } of the horizontal axis.
// positions: place of each value on that axis.
// fromZero: values are never negative. live: move the vertical scale smoothly.
// marks: points { x, y } to highlight. cursor: position of a vertical line.
function paint(
  canvas,
  series,
  labels,
  { axis, positions, fromZero, live, marks = [], cursor = null },
) {
  const r = resize(canvas),
    ctx = canvas.getContext("2d"),
    right = r.width - 8,
    bottom = r.height - BOTTOM,
    all = series.flat();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!live || positions.length < 2) delete scales[canvas.id];
  const lo = fromZero ? 0 : Math.min(...all, -0.1),
    hi = Math.max(...all, 0.1),
    scale = live
      ? smoothScale(canvas.id, lo, hi, bottom - TOP)
      : fitScale(lo, hi, bottom - TOP),
    toX = (v) =>
      GUTTER + ((v - axis.min) / (axis.max - axis.min)) * (right - GUTTER),
    toY = (v) =>
      bottom - ((v - scale.min) / (scale.max - scale.min)) * (bottom - TOP);
  ctx.font = '12px "Space Grotesk", sans-serif';
  ctx.fillStyle = "#aeb8ca";
  ctx.lineWidth = 1;
  const line = (x1, y1, x2, y2, color) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillText("m/s²", GUTTER - 5, 8);
  ticks(scale).forEach(({ v, text }) => {
    line(GUTTER, toY(v), right, toY(v), v ? "#283348" : "#5a6a88");
    ctx.fillText(text, GUTTER - 5, toY(v));
  });
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  const step = STEPS.find((s) => (axis.max - axis.min) / s <= 7) || 500;
  ticks({ ...axis, step }).forEach(({ v, text }) => {
    const label = v ? text : `0 ${axis.unit}`,
      width = ctx.measureText(label).width;
    line(toX(v), TOP, toX(v), bottom, "#283348");
    ctx.fillText(
      label,
      Math.min(toX(v) - width / 2, r.width - width - 2),
      bottom + 6,
    );
  });
  // A sudden peak can leave the chart until the scale has caught up.
  ctx.save();
  ctx.beginPath();
  ctx.rect(GUTTER, TOP - 4, r.width - GUTTER, bottom - TOP + 8);
  ctx.clip();
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  series.forEach((data, k) => {
    ctx.strokeStyle = colors[labels[k]];
    ctx.beginPath();
    data.forEach((v, i) => ctx.lineTo(toX(positions[i]), toY(v)));
    ctx.stroke();
  });
  if (cursor !== null) line(toX(cursor), TOP, toX(cursor), bottom, "#edf1f8");
  ctx.fillStyle = "#edf1f8";
  marks.forEach(({ x, y }) => {
    ctx.beginPath();
    ctx.arc(toX(x), toY(y), 3, 0, 2 * Math.PI);
    ctx.fill();
  });
  ctx.restore();
}
// Samples arrive at slightly uneven times, but the Fourier transform needs even
// steps. Cubic curves through the samples give the values in between.
function resample(times, values) {
  const n = times.length,
    step = (times[n - 1] - times[0]) / (n - 1);
  if (!(step > 0)) return values.slice();
  const slope = (a, b) =>
    times[b] > times[a] ? (values[b] - values[a]) / (times[b] - times[a]) : 0;
  let i = 0;
  return values.map((_, k) => {
    const t = times[0] + k * step;
    while (i < n - 2 && times[i + 1] <= t) i++;
    const width = times[i + 1] - times[i];
    if (!(width > 0)) return values[i];
    const u = Math.min((t - times[i]) / width, 1),
      v = 1 - u,
      from = slope(Math.max(i - 1, 0), i + 1) * width,
      to = slope(i, Math.min(i + 2, n - 1)) * width;
    return (
      v * v * ((1 + 2 * u) * values[i] + u * from) +
      u * u * ((1 + 2 * v) * values[i + 1] - v * to)
    );
  });
}
const COS = Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N)),
  SIN = Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));
// Amplitude of each frequency in N evenly spaced values, N is a power of two.
function fft(values) {
  const mean = values.reduce((s, v) => s + v, 0) / N,
    re = new Float64Array(N),
    im = new Float64Array(N);
  // Hann window, stored in bit-reversed order.
  for (let t = 0, r = 0; t < N; t++) {
    re[r] = (values[t] - mean) * (0.5 - 0.5 * COS[t]);
    let bit = N >> 1;
    for (; r & bit; bit >>= 1) r ^= bit;
    r |= bit;
  }
  // Combine pairs of short transforms into longer ones.
  for (let half = 1; half < N; half *= 2)
    for (let start = 0; start < N; start += 2 * half)
      for (let k = 0; k < half; k++) {
        const a = start + k,
          b = a + half,
          c = COS[(k * N) / (2 * half)],
          s = SIN[(k * N) / (2 * half)],
          x = re[b] * c + im[b] * s,
          y = im[b] * c - re[b] * s;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
  // N / 4 = N / 2 for a sine, halved again by the Hann window.
  return Array.from({ length: N / 2 }, (_, k) => Math.hypot(re[k], im[k]) / (N / 4));
}
// Spectra of the live window, calculated only when there are new samples.
function liveSpectra() {
  liveCache ??= ["x", "y", "z"].map((k) =>
    buffer.t.length < N ? [] : fft(resample(buffer.t, buffer[k])),
  );
  return liveCache;
}
// Average spectrum of a recording, from windows that overlap by half.
function averageSpectrum(times, values) {
  const even = resample(times, values),
    power = Array(N / 2).fill(0);
  let count = 0;
  for (let end = N; end <= even.length; end += N / 2, count++)
    fft(even.slice(end - N, end)).forEach((v, bin) => (power[bin] += v * v));
  return power.map((p) => Math.sqrt(p / count));
}
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
// Whether a bin is a peak that stands out from the noise on both sides of it.
// limit: how many times higher than the noise it has to be.
function standsOut(spectrum, k, limit) {
  const v = spectrum[k];
  if (v < 0.005 || (k > 1 && v < spectrum[k - 1]) || v < spectrum[k + 1])
    return false;
  // The two nearest bins on each side belong to the peak itself.
  const below = spectrum.slice(Math.max(1, k - 6), Math.max(1, k - 2)),
    above = spectrum.slice(k + 3, k + 7),
    noise = Math.max(median(below), median(above));
  // Slow drift rises towards 0 Hz, where there is no lower side to compare.
  if (!below.length) return v > noise * limit * 2.5;
  // A changing speed makes a wide hump, which is far above the usual level.
  return v > noise * limit || v > median(spectrum.slice(1)) * 12;
}
// Strongest frequency that is not just noise. A sine between two bins is spread over both, so
// position and height are corrected with the known shape of the Hann window.
function findPeak(spectrum, rate, limit) {
  let k = 0;
  for (let i = 1; i < spectrum.length; i++)
    if ((!k || spectrum[i] > spectrum[k]) && standsOut(spectrum, i, limit)) k = i;
  if (!k) return null;
  const left = k > 1 ? spectrum[k - 1] : 0,
    right = spectrum[k + 1] || 0,
    ratio = Math.max(left, right) / spectrum[k],
    d = Math.max(0, (2 * ratio - 1) / (ratio + 1)),
    loss = d ? Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)) : 1;
  return {
    bin: k,
    freq: ((k + (right > left ? d : -d)) * rate) / N,
    amplitude: spectrum[k] / loss,
  };
}
// Rounded to 10, more digits would only pretend to be exact.
function rpm(freq) {
  return `${Math.round(freq * 6) * 10} rpm`;
}
function withoutMean(values) {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return values.map((v) => v - mean);
}
let direction = [0.5, 0.6, 0.62]; // of the strongest vibration
// Movement along the direction of the strongest vibration. Unlike the length of
// the vector it has a sign, so the curve keeps the frequency of the vibration.
function alongStrongest(vibration) {
  const cov = vibration.map((a) =>
    vibration.map((b) => a.reduce((s, v, i) => s + v * b[i], 0)),
  );
  // Power iteration. Starting from the last direction keeps the sign, so the
  // live curve does not flip.
  for (let i = 0; i < 20; i++) {
    const next = cov.map((row) => row.reduce((s, c, k) => s + c * direction[k], 0)),
      length = Math.hypot(...next);
    if (!(length > 0)) break;
    direction = next.map((v) => v / length);
  }
  return vibration[0].map((_, i) =>
    vibration.reduce((s, a, k) => s + a[i] * direction[k], 0),
  );
}
function draw() {
  // Requested first, so an error in one frame can not stop the charts.
  requestAnimationFrame(draw);
  checkSensor();
  updateMeasurement();
  // A finished measurement is shown in full. Live data, also while measuring,
  // moves from right to left through a fixed window that ends now, at 0 s.
  const wave = result?.wave,
    data = wave ? wave.data : ["x", "y", "z"].map((k) => recent[k]),
    times = wave
      ? wave.times
      : recent.t.map((t) => (t - recent.t.at(-1)) / 1000);
  // Gravity is constant, so removing the mean leaves the vibration. With gravity
  // the total is the length of the vector, about 9.81 m/s² at rest.
  const single = zeroG ? data.map(withoutMean) : data,
    total = zeroG
      ? alongStrongest(single)
      : data[0].map((v, i) => Math.hypot(v, data[1][i], data[2][i]));
  // The total is drawn first, so it does not cover the single directions.
  const waves = totalOnly ? [total] : [total, ...single];
  paint(el("wave"), waves, ["m", "x", "y", "z"], {
    axis: {
      min: wave ? 0 : -WAVE_TIME / 1000,
      max: wave ? MEASURE_TIME / 1000 : 0,
      unit: "s",
    },
    positions: times,
    live: !result,
  });
  // While measuring, the spectrum is the average from the start until now.
  const average = result || measurement?.average,
    rate = average ? average.rate : sampleRate,
    // A faster sensor also measures frequencies outside of the chart.
    [x, y, z] = (average ? average.spectra : liveSpectra()).map((s) =>
      s.filter((_, i) => (i * rate) / N <= MAX_FREQ),
    ),
    // Combining the spectra keeps gravity from distorting the frequencies.
    mag = x.map((v, i) => Math.hypot(v, y[i], z[i])),
    // The average of a finished measurement has much less random noise.
    peak = findPeak(mag, rate, result ? 2 : 3);
  const spectra = totalOnly ? [mag] : [x, y, z, mag];
  paint(el("fft"), spectra, totalOnly ? ["m"] : ["x", "y", "z", "m"], {
    axis: { min: 0, max: MAX_FREQ, unit: "Hz" },
    positions: mag.map((v, i) => (i * rate) / N),
    fromZero: true,
    live: !result,
    marks: peak ? [{ x: (peak.bin * rate) / N, y: mag[peak.bin] }] : [],
    cursor,
  });
  el("title").textContent = average ? "Average" : "Spectrum";
  showReadout(mag, rate, peak);
  showLimit(average || buffer.t.length === N ? rate / 2 : MAX_FREQ);
}
let limit = MAX_FREQ; // Hz, as shown in the note
// Highest frequency that can be measured, half the sensor rate. The usual value
// is shown until the rate is known.
function showLimit(freq) {
  // A little tolerance keeps the number from switching back and forth.
  if (Math.abs(freq - limit) < 0.7) return;
  limit = Math.round(freq);
  el("limit").textContent = `${limit} Hz`;
}
// Total at the picked frequency, or the peak if none is picked.
function showReadout(mag, rate, peak) {
  const picked = mag.length > 0 && cursor !== null;
  let value = peak;
  if (picked) {
    const bin = Math.min(Math.round((cursor * N) / rate), mag.length - 1);
    value = { freq: (bin * rate) / N, amplitude: mag[bin] };
  }
  el("label").textContent = picked ? "At" : "Peak";
  el("readout").textContent = value
    ? `${value.freq.toFixed(1)} Hz · ${rpm(value.freq)} · ${value.amplitude.toFixed(2)} m/s²`
    : "—";
}
// Wait until the device is put down, then record and average the spectra.
async function startMeasurement() {
  measure.disabled = true;
  const live = running,
    ready = live || (await start());
  measure.disabled = false;
  if (!ready) return;
  // Live charts continue during the countdown. If the sensor was stopped, they
  // stay empty until the recording starts.
  measurement = { recording: false, since: performance.now(), hold: !live };
  status.textContent = "Put the device down";
}
function updateMeasurement() {
  if (!measurement) return;
  const time = performance.now() - measurement.since;
  if (!measurement.recording) {
    if (time < WAIT_TIME) {
      measure.textContent = `Starts in ${Math.ceil((WAIT_TIME - time) / 1000)} s`;
      return;
    }
    clearSamples();
    measurement = {
      recording: true,
      since: performance.now(),
      samples: 0,
      held: 0, // samples repeated in sensor pauses
      wave: { data: [[], [], []], times: [] },
    };
    measure.textContent = "Measuring 0%";
    status.textContent = "Do not touch the device";
  } else if (time < MEASURE_TIME) {
    measure.textContent = `Measuring ${Math.floor((time / MEASURE_TIME) * 100)}%`;
  } else finishMeasurement();
}
function recordSample(now, held) {
  const m = measurement,
    time = now - m.since;
  // The first event can be slightly older than the start.
  if (time < 0 || time > MEASURE_TIME) return;
  m.wave.times.push(time / 1000);
  ["x", "y", "z"].forEach((k, i) => m.wave.data[i].push(buffer[k].at(-1)));
  if (held) m.held++;
  if (!m.samples++) m.first = now;
  m.last = now;
  // Updated every half window. All samples so far share one time grid, so every
  // window has the same frequencies.
  if (m.samples < N || (m.samples - N) % (N / 2)) return;
  m.average = {
    spectra: m.wave.data.map((values) => averageSpectrum(m.wave.times, values)),
    rate: ((m.samples - 1) * 1000) / (m.last - m.first),
  };
  showAverageInfo(m.average.rate, time);
}
function showAverageInfo(rate, time) {
  el("rate").textContent =
    `~${rate.toFixed(0)} Hz, ${Math.round(time / 1000)} s`;
}
function finishMeasurement() {
  const m = measurement;
  if (!m.average || m.held > m.samples / 2) {
    stop("Not enough sensor data to measure");
    return;
  }
  result = { wave: m.wave, ...m.average };
  const paused = (m.held / result.rate).toFixed(1);
  stop(
    m.held ? `Finished, sensor paused ${paused} s` : "Measurement finished",
  );
  showAverageInfo(result.rate, MEASURE_TIME);
}
function cancelMeasurement(message) {
  measurement = null;
  measure.textContent = "Measure";
  if (message) status.textContent = message;
}
function clearSamples() {
  [buffer, recent].forEach((b) => Object.values(b).forEach((a) => a.splice(0)));
  sampleRate = 0;
  liveCache = null;
  result = null;
  statistics = null;
  showValues();
  el("rate").textContent = "";
}
// Time of the event itself, because a busy page handles it later. The current
// time replaces timestamps that are unusable or not after the last sample.
function eventTime(e, now) {
  const time = e.timeStamp,
    last = buffer.t.at(-1) ?? -Infinity;
  return time > last && time <= now && now - time < 1000 ? time : now;
}
const withTotal = (values) => [...values, Math.hypot(...values)];
const withoutGravity = () => latest.map((v, i) => v - gravity[i]);
// Both kinds are always collected, so "Zero g" can be switched at any time.
function updateStatistics() {
  const empty = () => ({
    count: 0,
    min: Array(4).fill(Infinity),
    max: Array(4).fill(-Infinity),
    mean: Array(4).fill(0),
  });
  statistics ??= { full: empty(), zeroG: empty() };
  const add = (s, values) => {
    s.count++;
    withTotal(values).forEach((v, i) => {
      s.min[i] = Math.min(s.min[i], v);
      s.max[i] = Math.max(s.max[i], v);
      s.mean[i] += (v - s.mean[i]) / s.count;
    });
  };
  add(statistics.full, latest);
  add(statistics.zeroG, withoutGravity());
}
function showValues() {
  let values = null;
  if (shown !== "actual") values = statistics?.[zeroG ? "zeroG" : "full"][shown];
  else if (latest) values = withTotal(zeroG ? withoutGravity() : latest);
  [..."xyzm"].forEach((k, i) => {
    // Adding 0 turns -0 into 0, so there is no "-0.00".
    el("v" + k).textContent = values
      ? (Math.round(values[i] * 100) / 100 + 0).toFixed(2)
      : "—";
  });
}
function motion(e) {
  const a = e.accelerationIncludingGravity || e.acceleration,
    now = performance.now();
  if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) return;
  latest = [a.x, a.y, a.z];
  const part = 1 - Math.exp((lastEvent - now) / GRAVITY_TIME);
  gravity = gravity
    ? gravity.map((g, i) => g + (latest[i] - g) * part)
    : latest;
  lastEvent = now;
  updateStatistics();
  showValues();
  if (!receiving && !measurement) status.textContent = "Reading live sensor";
  receiving = true;
  if (measurement?.hold) return;
  const time = eventTime(e, now);
  fillGap(time);
  addSample(time, [a.x, a.y, a.z]);
}
function addSample(now, values, held = false) {
  liveCache = null;
  buffer.t.push(now);
  if (buffer.t.length > N) buffer.t.shift();
  ["x", "y", "z"].forEach((k, i) => {
    buffer[k].push(values[i]);
    if (buffer[k].length > N) buffer[k].shift();
    recent[k].push(values[i]);
  });
  recent.t.push(now);
  // One older sample is kept, so the curves reach the left edge.
  while (recent.t[1] <= now - WAVE_TIME)
    Object.values(recent).forEach((a) => a.shift());
  const time = now - buffer.t[0];
  if (time > 0) {
    sampleRate = ((buffer.t.length - 1) * 1000) / time;
    if (!measurement?.average)
      el("rate").textContent = `~${sampleRate.toFixed(0)} Hz`;
  }
  if (measurement?.recording) recordSample(now, held);
}
// Phones can pause the sensor, for example while they lie still. The last value
// is repeated at the usual rate, so the charts continue and frequencies stay right.
function fillGap(now) {
  const t = buffer.t,
    gap = now - t.at(-1);
  if (t.length < 2 || !(gap > MAX_GAP)) return;
  // The median is the usual interval, whatever single delays there were.
  const intervals = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b),
    interval = Math.max(intervals[intervals.length >> 1], 2);
  if (gap < interval * 4) return;
  const missing = Math.round(gap / interval) - 1,
    values = ["x", "y", "z"].map((k) => buffer[k].at(-1)),
    // Older samples would leave the buffer at once, only a recording needs them.
    count = measurement?.recording ? missing : Math.min(missing, N);
  for (let i = count; i > 0; i--) addSample(now - i * interval, values, true);
}
function checkSensor() {
  if (!running) return;
  const now = performance.now();
  fillGap(now);
  if (now - lastEvent < RESTART_TIME) return;
  lastEvent = now;
  receiving = false;
  window.removeEventListener("devicemotion", motion);
  window.addEventListener("devicemotion", motion);
  if (!measurement) status.textContent = "Waiting for sensor data";
}
async function keepScreenOn() {
  if (!navigator.wakeLock || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (running) wakeLock = lock;
    else lock.release();
  } catch {
    // Not essential, for example refused in battery saver mode.
  }
}
async function start() {
  try {
    if (typeof DeviceMotionEvent === "undefined")
      throw Error("Device motion is not available in this browser.");
    if (typeof DeviceMotionEvent.requestPermission === "function") {
      const p = await DeviceMotionEvent.requestPermission();
      if (p !== "granted") throw Error("Motion permission was not granted.");
    }
    clearSamples();
    gravity = null;
    window.addEventListener("devicemotion", motion);
    running = true;
    lastEvent = performance.now();
    receiving = false;
    toggle.textContent = "Stop";
    clear.disabled = false;
    status.textContent = "Sensor started";
    keepScreenOn();
    return true;
  } catch (e) {
    status.textContent = e.message || "Could not start the sensor.";
    return false;
  }
}
function stop(message) {
  window.removeEventListener("devicemotion", motion);
  running = false;
  toggle.textContent = "Start";
  cancelMeasurement(message);
  wakeLock?.release();
  wakeLock = null;
}
toggle.onclick = () => {
  if (running) stop("Sensor paused");
  else start();
};
measure.onclick = () => {
  if (measurement) cancelMeasurement("Measurement cancelled");
  else startMeasurement();
};
clear.onclick = () => {
  cancelMeasurement("Samples cleared");
  clearSamples();
};
// A tap on any of the four values switches all of them.
document.querySelectorAll(".value").forEach((tile) => {
  tile.onclick = () => {
    shown = MODES[(MODES.indexOf(shown) + 1) % MODES.length];
    document.querySelectorAll(".mode").forEach((label) => {
      label.textContent = shown === "actual" ? "m/s²" : shown;
    });
    showValues();
  };
});
function showSwitches() {
  only.setAttribute("aria-pressed", totalOnly);
  zero.setAttribute("aria-pressed", zeroG);
}
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // See above.
  }
}
only.onclick = () => {
  totalOnly = !totalOnly;
  showSwitches();
  remember("accfft-total-only", totalOnly);
};
zero.onclick = () => {
  zeroG = !zeroG;
  delete scales.wave; // the values jump, so the scale does too
  showSwitches();
  showValues();
  remember("accfft-zero-g", zeroG);
};
showSwitches();
// Tap or drag in the spectrum to read a frequency, tap the line to remove it.
const chart = el("fft");
let press = null; // where the finger went down, and whether on the line
function pick(e) {
  const r = chart.getBoundingClientRect(),
    part = (e.clientX - r.left - GUTTER) / (r.width - 8 - GUTTER);
  return Math.min(Math.max(part, 0), 1) * MAX_FREQ;
}
chart.onpointerdown = (e) => {
  const freq = pick(e),
    onLine = cursor !== null && Math.abs(freq - cursor) < MAX_FREQ * 0.05;
  press = { x: e.clientX, onLine };
  if (!onLine) cursor = freq;
};
chart.onpointermove = (e) => {
  if (!press || (press.onLine && Math.abs(e.clientX - press.x) < 6)) return;
  press.onLine = false;
  cursor = pick(e);
};
chart.onpointerup = () => {
  if (press?.onLine) cursor = null;
  press = null;
};
chart.onpointercancel = () => (press = null);
// The browser stops the sensor and drops the wake lock on hidden pages.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (measurement) cancelMeasurement("Measurement interrupted");
  } else if (running) keepScreenOn();
});
draw();
