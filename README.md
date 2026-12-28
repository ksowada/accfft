# accfft
Webapp that shows accelerometer data in time and fft

It is built for mobile phones. It can show frequencies of vibrations.

![Screenshot](Screenshot.png)

## Usage

Open the app on a phone, press **Start sensor** and allow motion access if the browser asks. Browsers only provide sensor data on secure pages (HTTPS or localhost).

For a steady reading, press **Measure** and put the phone down. After 3 seconds the app records for 10 seconds, averages the spectra as it goes and keeps the result on screen, with the waveform of the whole recording. The button shows the progress; press it again to cancel.

## Development

The app is plain HTML, CSS and JavaScript, built with [Vite](https://vite.dev). It needs Node.js and npm.

```sh
npm install
```

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Build the app into `dist/` |
| `npm run build:watch` | Rebuild on every change |
| `npm run preview` | Serve the built app locally |

`dist/` uses relative URLs, so it can be hosted in any folder of a web server. Opening `index.html` directly from disk does not work.

## Files

| File | Content |
|---|---|
| `index.html` | Page structure |
| `app.js` | Sensor reading, Fourier transform and charts |
| `styles.css` | Styling |
| `vite.config.js` | Build configuration |

## License

MIT, see [LICENSE](LICENSE).
