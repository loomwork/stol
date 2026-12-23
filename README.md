# Stół

A phone web page that listens to Polish conversation and shows natural English a few
seconds later, with a short note when something is a saying, a joke, a toast or a custom.

- Listening: Soniox real-time speech-to-text, with speaker labels.
- Meaning: Claude, through the Anthropic API.
- No server. You paste your own two API keys into the page; they stay in your browser.

Open the page with `?demo` on the end of the address to see it work without keys.

## Develop

```bash
npm install
npm test
npm run build
```
