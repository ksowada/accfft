const N = 128,
  buffer = { x: [], y: [], z: [] };
const el = (id) => document.getElementById(id),
  toggle = el("toggle"),
  clear = el("clear"),
  status = el("status");
let running = false,
  lastTime = 0,
  sampleRate = 60;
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
function paint(canvas, series, labels) {
  const r = resize(canvas),
    ctx = canvas.getContext("2d"),
    w = r.width,
    h = r.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "#283348";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    let y = (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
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
        y = h / 2 - (v / max) * h * 0.44;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  });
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
          (a[t] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / (N - 1))),
        p = (2 * Math.PI * k * t) / N;
      re += v * Math.cos(p);
      im -= v * Math.sin(p);
    }
    out.push(Math.hypot(re, im) / (N / 2));
  }
  return out;
}
function draw() {
  const data = ["x", "y", "z"].map((k) => buffer[k]);
  paint(el("wave"), data, ["x", "y", "z"]);
  const mag = buffer.x.map((x, i) =>
    Math.hypot(x, buffer.y[i] || 0, buffer.z[i] || 0),
  );
  paint(el("fft"), [...data, mag].map(fft), ["x", "y", "z", "m"]);
  requestAnimationFrame(draw);
}
function motion(e) {
  const a = e.accelerationIncludingGravity || e.acceleration;
  if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) return;
  const now = performance.now();
  if (lastTime) {
    const dt = now - lastTime;
    if (dt > 5 && dt < 300) sampleRate = sampleRate * 0.9 + (1000 / dt) * 0.1;
  }
  lastTime = now;
  ["x", "y", "z"].forEach((k) => {
    buffer[k].push(a[k]);
    if (buffer[k].length > N) buffer[k].shift();
    el("v" + k).textContent = a[k].toFixed(2);
  });
  el("vm").textContent = Math.hypot(a.x, a.y, a.z).toFixed(2);
  el("rate").textContent =
    `(~${sampleRate.toFixed(0)} Hz, ${(N / sampleRate) | 0}s window)`;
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
  Object.values(buffer).forEach((a) => a.splice(0));
  status.textContent = "Samples cleared";
};
draw();
