# Regression checks

Run the browser-independent checks first:

```sh
npm test
npm run check
```

## Automated browser regression

Requires Playwright and its Chromium browser. When Playwright is provided by an
external tool directory, set `PLAYWRIGHT_MODULE` to that package's absolute path.
To install a local test tool without changing the declared dependencies, use
`npm install --no-save --package-lock=false playwright` and `npx playwright install chromium`.

```sh
npm run test:browser
CAPTURE_DPR=2 npm run test:browser
CAPTURE_DPR=1.25 npm run test:browser
```

The runner loads the packaged extension in an isolated Chromium profile, renders
the fixtures, and uses the real `chrome.scripting`, messaging and
`chrome.tabs.captureVisibleTab` APIs. Only the temporary test copy receives an
`<all_urls>` host grant in place of manually clicking the toolbar to grant
`activeTab`; the release manifest keeps its original permissions. Test URLs are
fulfilled from local fixtures, without accessing online conversations. It checks:

- ChatGPT / Gemini message markers and a semantic-main fallback on another host.
- OKSpin Copilot's div-based `.ai-agent .message-list` layout and `data-msg-id`
  message markers, without a semantic main element and with a scrollable background page.
- A Copilot thought panel longer than the conversation, deferred message images,
  and preservation of the background page's scroll position.
- A sidebar longer than the conversation and an independently scrollable code block.
- Sticky headers, an overlapping composer, CSS smooth scrolling and scroll snapping.
- The exact six colour bands, every pixel row between messages, image dimensions,
  and restoration of the scroll position and inline styles.
- Fractional pixel ratios allow the browser's antialiasing only at colour boundaries.
- The same restoration after a capture fails because the target tab is inactive.
- An ordinary long document with nine sections and deferred images.

`CAPTURE_ARTIFACT_DIR=/absolute/output/directory` optionally saves the resulting
PNGs for visual inspection. The fixtures emulate the relevant page structures;
this does not replace a check on a signed-in, live ChatGPT / Gemini conversation.

## Manual extension check

For the capture flow, load the extension directory as an unpacked extension and serve the fixtures:

```sh
python3 -m http.server 8080 --directory test/fixtures
```

Open `http://localhost:8080/long-page.html`, wait for the page to finish
loading, then trigger the extension.

The resulting image must contain all nine numbered colour sections and their
lazy illustrations exactly once, with no white band between sections. Repeat at
80%, 100%, and 125% browser zoom. Also check that selecting Chinese shows
`🇨🇳 中` in both the popup and the result page.

Known boundary: the extension captures the document's primary scroll root. It
also detects the main conversation scroll panel. It does not expand virtualized
lists, collapsed messages, or infinite feeds that add content without a defined end.

Open `http://localhost:8080/ai-chat.html` to check the semantic-main fallback.
The result should be only the six coloured messages, with neither sidebar nor
magenta controls covering them. Also check live conversations on `chatgpt.com`
and `gemini.google.com`, after refreshing those tabs following an extension reload.
