# accfft
Webapp that shows accelerometer data in time and fft

It is built for mobile phones. It can show frequencies of vibrations.

<img src="Screenshot.jpg" width="320" alt="Finished measurement with the waveform over 10 seconds and the averaged spectrum, peak at 6.7 Hz or 400 rpm">

## Usage

Open the app on a phone, press **Start** and allow motion access if the browser asks. Browsers only provide sensor data on secure pages (HTTPS or localhost).

For a steady reading, press **Measure** and put the phone down. After 3 seconds the app records for 10 seconds, averages the spectra as it goes and keeps the result on screen, with the waveform of the whole recording. The button shows the progress; press it again to cancel.

If the phone pauses the sensor, for example while it lies still, the last value is repeated until new data arrives, so the charts keep running. After a measurement the app shows how long the sensor was paused.

The strongest frequency is shown above the spectrum, also in rpm to compare it with a motor or drum. Tap or drag in the spectrum to read any other frequency, and tap the line to remove it.

The highest frequency that can be measured is half the sensor rate. With the usual 60 samples per second it is 30 Hz, so the spectrum always shows 0 to 30 Hz. The note below the spectrum shows the limit for the measured sensor rate. Faster vibrations can appear at a false, lower frequency: 50 Hz would show up as 10 Hz.

Tap one of the four values (X, Y, Z, Total) to switch all of them from the actual value to the minimum, maximum and mean, and back. The statistics cover everything from **Start** to **Stop** and are updated live. **Clear** and the recording of a measurement start them again.

**Zero g** removes gravity from the values and the waveform. Switch it off to see the full sensor values, about 9.81 m/s² in total at rest. The spectrum never includes gravity.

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

The canonical link, the preview tags (`og:`) and the structured data in `index.html` contain the public address `https://ardoid.eu/accfft/`. Change them when hosting the app elsewhere. Visits are counted with Matomo, without cookies and only on `ardoid.eu`.

## Files

| File | Content |
|---|---|
| `index.html` | Page structure |
| `app.js` | Sensor reading, Fourier transform and charts |
| `styles.css` | Styling |
| `fonts/` | The font Space Grotesk (Latin characters) and its license, built into the stylesheet |
| `public/` | Icons, web app manifest and the preview image `banner.jpg`, copied to `dist/` unchanged |
| `vite.config.js` | Build configuration |

## License

MIT, see [LICENSE](LICENSE). The font Space Grotesk is under the SIL Open Font License, see [fonts/OFL.txt](fonts/OFL.txt).
