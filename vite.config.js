import { defineConfig } from 'vite';

export default defineConfig({
	base: './', // relative URLs, so the app works in a subfolder
	build: {
		outDir: 'dist',
	},
});
