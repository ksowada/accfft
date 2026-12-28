const N = 128,
  MAX_GAP = 300, // ms without samples after which the buffer starts over
  WAIT_TIME = 3000, // ms to put the device down before measuring
  MEASURE_TIME = 10000, // ms
  buffer = { x: [], y: [], z: [], t: [] };
const el = (id) => document.getElementById(id),
  toggle = el("toggle"),
  measure = el("measure"),
  clear = el("clear"),
  status = el("status");
let running = false,
  receiving = false, // a sample arrived since the start
  sampleRate = 0,
  measurement = null, // running measurement
  result = null, // finished measurement, shown instead of live data
  wakeLock = null;
const colors = { x: "#ff7272", y: "#70a7ff", z: "#f6d365", m: "#69d6a5" };
function resize(canvas) {
  const d = devicePixelRatio || 1,
    r = canvas.getBoundingClientRect();
  if (canvas.width !== r.width * d || canvas.height !== r.height * d) {
    canvas.width = r.width * d;
    canvas.height = r.height * d;
    canvas.getContext("2d").scale(d, d);
  }
  return r;
}
// spectrum: draw zero at the bottom instead of the middle.
// axis: { max, unit } adds a labelled horizontal axis from 0 to max.
// positions: place of each value on the axis, evenly spread if missing.
function paint(canvas, series, labels, { spectrum, axis, positions } = {}) {
  const r = resize(canvas),
    ctx = canvas.getContext("2d"),
    w = r.width,
    h = r.height - (axis ? 20 : 0),
    zero = spectrum ? h : h / 2,
    span = spectrum ? h * 0.94 : h * 0.44;
  ctx.clearRect(0, 0, w, r.height);
  ctx.strokeStyle = "#283348";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    let y = (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  if (axis) paintAxis(ctx, w, h, axis);
  const all = series.flat();
  if (!all.length) return;
  let max = Math.max(...all.map(Math.abs), 0.1);
  series.forEach((data, k) => {
    if (data.length < 2) return;
    ctx.strokeStyle = colors[labels[k]];
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    data.forEach((v, i) => {
      let x = w * (positions ? positions[i] / axis.max : i / (data.length - 1)),
        y = zero - (v / max) * span;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  });
  if (!spectrum) {
    ctx.fillStyle = "#9eacc2";
    ctx.font = "12px system-ui, sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(`±${(max / 0.88).toFixed(2)} m/s²`, 4, 4);
  }
}
function paintAxis(ctx, w, h, { max, unit }) {
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].find(
    (s) => max / s <= 7,
  ) || 200;
  ctx.fillStyle = "#9eacc2";
  ctx.font = "12px system-ui, sans-serif";
  ctx.textBaseline = "top";
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(w, h);
  for (let i = 0; i * step <= max; i++) {
    const v = i * step,
      x = (v / max) * w,
      text = v ? String(+v.toFixed(1)) : `0 ${unit}`,
      half = ctx.measureText(text).width / 2;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.fillText(text, Math.min(Math.max(x - half, 2), w - 2 * half - 2), h + 5);
  }
  ctx.stroke();
}
function fft(values) {
  // Discrete Fourier transform: small fixed window, clear and dependency-free.
  const n = values.length,
    out = [];
  if (n < N) return out;
  const a = values.slice(-N),
    mean = a.reduce((s, v) => s + v, 0) / N;
  for (let k = 0; k < N / 2; k++) {
    let re = 0,
      im = 0;
    for (let t = 0; t < N; t++) {
      const v =
          (a[t] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / N)),
        p = (2 * Math.PI * k * t) / N;
      re += v * Math.cos(p);
      im -= v * Math.sin(p);
    }
    // N / 4 = N / 2 for a sine, halved again by the Hann window.
    out.push(Math.hypot(re, im) / (N / 4));
  }
  return out;
}
// Strongest frequency. A sine between two bins is spread over both, so
// position and height are corrected with the known shape of the Hann window.
function findPeak(spectrum, rate) {
  let k = 1;
  for (let i = 2; i < spectrum.length; i++) if (spectrum[i] > spectrum[k]) k = i;
  if (!(spectrum[k] >= 0.005)) return null;
  const left = k > 1 ? spectrum[k - 1] : 0,
    right = spectrum[k + 1] || 0,
    ratio = Math.max(left, right) / spectrum[k],
    d = Math.max(0, (2 * ratio - 1) / (ratio + 1)),
    loss = d ? Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)) : 1;
  return {
    freq: ((k + (right > left ? d : -d)) * rate) / N,
    amplitude: spectrum[k] / loss,
  };
}
function withoutMean(values) {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return values.map((v) => v - mean);
}
function draw() {
  updateMeasurement();
  const data = ["x", "y", "z"].map((k) => buffer[k]);
  // A measurement is shown from its start until now, and in full when finished.
  // Live data is a moving window.
  const wave = result?.wave || measurement?.wave;
  // Gravity is constant, so removing the mean leaves the vibration.
  paint(
    el("wave"),
    (wave ? wave.data : data).map(withoutMean),
    ["x", "y", "z"],
    wave && {
      axis: {
        max: result ? MEASURE_TIME / 1000 : wave.times.at(-1) || 0.1,
        unit: "s",
      },
      positions: wave.times,
    },
  );
  // While measuring, the spectrum is the average from the start until now.
  const average = result || measurement?.average,
    [x, y, z] = average ? average.spectra : data.map(fft),
    rate = average ? average.rate : sampleRate,
    // Combining the spectra keeps gravity from distorting the frequencies.
    mag = x.map((v, i) => Math.hypot(v, y[i], z[i])),
    peak = findPeak(mag, rate);
  paint(
    el("fft"),
    [x, y, z, mag],
    ["x", "y", "z", "m"],
    {
      spectrum: true,
      axis: mag.length && { max: ((N / 2 - 1) * rate) / N, unit: "Hz" },
    },
  );
  el("peak").textContent = peak
    ? `${peak.freq.toFixed(1)} Hz (${peak.amplitude.toFixed(2)} m/s²)`
    : "—";
  requestAnimationFrame(draw);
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
      count: 0,
      wave: { data: [[], [], []], times: [] },
      power: ["x", "y", "z"].map(() => Array(N / 2).fill(0)),
    };
    measure.textContent = "Measuring 0%";
    status.textContent = "Do not touch the device";
  } else if (time < MEASURE_TIME) {
    measure.textContent = `Measuring ${Math.floor((time / MEASURE_TIME) * 100)}%`;
  } else finishMeasurement();
}
function recordSample(now) {
  const m = measurement,
    time = now - m.since;
  if (time > MEASURE_TIME) return;
  m.wave.times.push(time / 1000);
  ["x", "y", "z"].forEach((k, i) => m.wave.data[i].push(buffer[k].at(-1)));
  if (!m.samples++) m.first = now;
  m.last = now;
  // One spectrum per half window, so every sample is used evenly.
  if (m.samples < N || (m.samples - N) % (N / 2)) return;
  ["x", "y", "z"].forEach((k, i) =>
    fft(buffer[k]).forEach((v, bin) => (m.power[i][bin] += v * v)),
  );
  m.count++;
  m.average = {
    spectra: m.power.map((p) => p.map((v) => Math.sqrt(v / m.count))),
    rate: ((m.samples - 1) * 1000) / (m.last - m.first),
  };
  showAverageInfo(m.average.rate, time);
}
function showAverageInfo(rate, time) {
  el("rate").textContent =
    `(~${rate.toFixed(0)} Hz, ${Math.round(time / 1000)}s average)`;
}
function finishMeasurement() {
  const m = measurement;
  if (!m.average) {
    stop("Not enough sensor data to measure");
    return;
  }
  result = { wave: m.wave, ...m.average };
  stop("Measurement finished");
  showAverageInfo(result.rate, MEASURE_TIME);
}
function cancelMeasurement(message) {
  measurement = null;
  measure.textContent = "Measure";
  if (message) status.textContent = message;
}
function clearSamples() {
  Object.values(buffer).forEach((a) => a.splice(0));
  sampleRate = 0;
  result = null;
  el("rate").textContent = "";
}
function motion(e) {
  const a = e.accelerationIncludingGravity || e.acceleration;
  if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) return;
  ["x", "y", "z"].forEach((k) => (el("v" + k).textContent = a[k].toFixed(2)));
  el("vm").textContent = Math.hypot(a.x, a.y, a.z).toFixed(2);
  if (!receiving && !measurement) status.textContent = "Reading live sensor";
  receiving = true;
  if (measurement?.hold) return;
  const now = performance.now();
  if (now - buffer.t.at(-1) > MAX_GAP) {
    clearSamples();
    if (measurement?.recording) cancelMeasurement("Measurement interrupted");
  }
  buffer.t.push(now);
  if (buffer.t.length > N) buffer.t.shift();
  ["x", "y", "z"].forEach((k) => {
    buffer[k].push(a[k]);
    if (buffer[k].length > N) buffer[k].shift();
  });
  const time = now - buffer.t[0];
  if (time > 0) {
    sampleRate = ((buffer.t.length - 1) * 1000) / time;
    if (!measurement?.average)
      el("rate").textContent =
        `(~${sampleRate.toFixed(0)} Hz, ${(N / sampleRate) | 0}s window)`;
  }
  if (measurement?.recording) recordSample(now);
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
    window.addEventListener("devicemotion", motion);
    running = true;
    receiving = false;
    toggle.textContent = "Stop sensor";
    clear.disabled = false;
    status.textContent = "Sensor started — move the device";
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
  toggle.textContent = "Start sensor";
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
// The browser stops the sensor and drops the wake lock on hidden pages.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (measurement) cancelMeasurement("Measurement interrupted");
  } else if (running) keepScreenOn();
});
draw();
