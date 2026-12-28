const N = 128,
  MAX_GAP = 300, // ms without samples after which the buffer starts over
  buffer = { x: [], y: [], z: [], t: [] };
const el = (id) => document.getElementById(id),
  toggle = el("toggle"),
  clear = el("clear"),
  status = el("status");
let running = false,
  sampleRate = 0;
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
// With maxFreq the chart is a spectrum: zero at the bottom and a Hz axis.
function paint(canvas, series, labels, maxFreq = 0) {
  const r = resize(canvas),
    ctx = canvas.getContext("2d"),
    w = r.width,
    h = r.height - (maxFreq ? 20 : 0),
    zero = maxFreq ? h : h / 2,
    span = maxFreq ? h * 0.94 : h * 0.44;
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
  if (maxFreq) paintFrequencyAxis(ctx, w, h, maxFreq);
  const all = series.flat();
  if (!all.length) return;
  let max = Math.max(...all.map(Math.abs), 0.1);
  series.forEach((data, k) => {
    if (data.length < 2) return;
    ctx.strokeStyle = colors[labels[k]];
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    data.forEach((v, i) => {
      let x = (i * w) / (data.length - 1),
        y = zero - (v / max) * span;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  });
}
function paintFrequencyAxis(ctx, w, h, maxFreq) {
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => maxFreq / s <= 7) || 200;
  ctx.fillStyle = "#9eacc2";
  ctx.font = "12px system-ui, sans-serif";
  ctx.textBaseline = "top";
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(w, h);
  for (let f = 0; f <= maxFreq; f += step) {
    const x = (f / maxFreq) * w,
      text = f ? String(f) : "0 Hz",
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
function findPeak(spectrum) {
  let k = 1;
  for (let i = 2; i < spectrum.length; i++) if (spectrum[i] > spectrum[k]) k = i;
  if (!(spectrum[k] >= 0.005)) return null;
  const left = k > 1 ? spectrum[k - 1] : 0,
    right = spectrum[k + 1] || 0,
    ratio = Math.max(left, right) / spectrum[k],
    d = Math.max(0, (2 * ratio - 1) / (ratio + 1)),
    loss = d ? Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)) : 1;
  return {
    freq: ((k + (right > left ? d : -d)) * sampleRate) / N,
    amplitude: spectrum[k] / loss,
  };
}
function draw() {
  const data = ["x", "y", "z"].map((k) => buffer[k]);
  paint(el("wave"), data, ["x", "y", "z"]);
  const [x, y, z] = data.map(fft),
    // Combining the spectra keeps gravity from distorting the frequencies.
    mag = x.map((v, i) => Math.hypot(v, y[i], z[i])),
    peak = findPeak(mag);
  paint(
    el("fft"),
    [x, y, z, mag],
    ["x", "y", "z", "m"],
    mag.length ? ((N / 2 - 1) * sampleRate) / N : 0,
  );
  el("peak").textContent = peak
    ? `${peak.freq.toFixed(1)} Hz (${peak.amplitude.toFixed(2)} m/s²)`
    : "—";
  requestAnimationFrame(draw);
}
function clearSamples() {
  Object.values(buffer).forEach((a) => a.splice(0));
  sampleRate = 0;
  el("rate").textContent = "";
}
function motion(e) {
  const a = e.accelerationIncludingGravity || e.acceleration;
  if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) return;
  const now = performance.now();
  if (now - buffer.t.at(-1) > MAX_GAP) clearSamples();
  buffer.t.push(now);
  if (buffer.t.length > N) buffer.t.shift();
  ["x", "y", "z"].forEach((k) => {
    buffer[k].push(a[k]);
    if (buffer[k].length > N) buffer[k].shift();
    el("v" + k).textContent = a[k].toFixed(2);
  });
  el("vm").textContent = Math.hypot(a.x, a.y, a.z).toFixed(2);
  const time = now - buffer.t[0];
  if (time > 0) {
    sampleRate = ((buffer.t.length - 1) * 1000) / time;
    el("rate").textContent =
      `(~${sampleRate.toFixed(0)} Hz, ${(N / sampleRate) | 0}s window)`;
  }
  status.textContent = "Reading live sensor";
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
    toggle.textContent = "Stop sensor";
    clear.disabled = false;
    status.textContent = "Sensor started — move the device";
  } catch (e) {
    status.textContent = e.message || "Could not start the sensor.";
  }
}
toggle.onclick = () => {
  if (running) {
    window.removeEventListener("devicemotion", motion);
    running = false;
    toggle.textContent = "Start sensor";
    status.textContent = "Sensor paused";
  } else start();
};
clear.onclick = () => {
  clearSamples();
  status.textContent = "Samples cleared";
};
draw();
