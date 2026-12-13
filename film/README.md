# Octo-Arms · film project

A 150-second kinetic launch and recorded walkthrough for the proposed v0.4 branch. View the master at 1920 × 1080, 24 fps. The score begins at frame 0. At frame 1440 the edit switches from an illustrated scenario to a terminal recording. All times in the source are seconds.

## Source handoff

The original [film](https://octo-arms.gamerzartist.chatgpt.site/#film) was recorded against [the full preview](https://github.com/oomer583/Octo-arms-mcp/tree/041524e761cfe3af25011dd7cfc44b6e8e265d58). The software at the root of this media branch is unchanged v0.3. The original cast and trace are included for editing. Do not label this recording as an unmodified v0.3 session. The new [two-feature branch](https://github.com/oomer583/Octo-arms-mcp/tree/feat/recipes-linked-recall) keeps the original v0.3 approval flow.

The optional v03 folder contains the separate capture and edit scripts from [the earlier PR](https://github.com/oomer583/Octo-arms-mcp/tree/5fe5883092880604d36a40bebb903d0d26190cfc/film-v03). Run capture only against a disposable, clean copy of 8fcd789. It installs and removes a temporary JavaScript arm. Its edit uses Pillow and FFmpeg and is independent of the original timeline below. No publishing workflow is included.

## Rebuild

Use Node.js 24, npm and FFmpeg with H.264 and AAC support. Unpack, enter this directory and run the following. This compact web edition includes lossless FLAC audio. Decode the finished mix before rendering. Lossless speech and score stems are included for remixing.

```sh
ffmpeg -i audio/mix.flac audio/mix.wav
ffmpeg -i audio/narration.flac audio/narration.wav
ffmpeg -i audio/soundtrack.flac audio/soundtrack.wav
npm ci
node render.js --proof 2 17 23 64 96 110 126 148
npm run render
```

Check the stills under frames/ before a full export. A full render writes Octo-Arms.mp4. To change one cut after rendering, use e.g. `node render.js --part 60 75` and then `node render.js --join`. Match the boundaries in the cuts array. Render in a clean directory if changing the timebase. The sections are independently encoded and joined in order. The cover is taken at 22.4 seconds.

## Edit

- studio.js holds the timeline, titles, terminal replay and layouts. art/octopus.js draws a moving octopus with eight independent spines and a projected wire surface. For a separate study run `node art/preview.js 2 1 1 1200 still.png`.
- session.cast is the pseudoterminal recording, retimed for reading. It is the output of a purpose-built test client. trace.json is a separate verification run on the same synthetic fixture. The diagram uses its recall results. The recording tests actual loopback HTTP, restarts, checked results and tool discovery. Both decisions come from a scripted test reviewer. No model or live human is impersonated. Diagrams, countdowns and explanatory titles are motion graphics.
- To refresh from the proposed source tree, use `python record.py /path/to/octo` on Unix and `node /path/to/octo/scripts/demo.js --json > trace.json`. Review the new cast before rendering. Keep the sample content fictional. Never capture a private deployment.
- audio/compose.py generates the original score and effects. See audio/README.md for editable stems. audio/narration.wav is synthetic speech, Kokoro v1.0 voice af_heart. audio/mix.wav is the ducked stereo master. To remix, use Python 3 with NumPy and SciPy and run `python mix.py`. To change the words, edit narration.py and run `python narration.py /path/to/models` before mixing. Install kokoro-onnx separately and supply the [v1.0 ONNX model and voice bank](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) named kokoro.onnx and voices.bin. These weights are excluded. Recheck the generated subtitles against the mix.
- The SRT is separate for accessibility. In a web player convert cue milliseconds to dots, then add the WEBVTT header. A terminal transcript and a captioned player are useful for mobile viewing.

## Credits and direction

Ömer (oomer583) created the original Octo-Arms and its original film. GamerzArtist commissioned this branch and film, set the focus on practical demonstration and gave feedback on the prior cut. OpenAI Codex implemented the proposed changes, recorded the test session, wrote the animation and composed the soundtrack. This is a separate candidate film. Ömer decides which cut to use.

Motion research included [BUCK’s Notion AI](https://buck.co/work/notion-ai) and [Linear launch film analysis](https://frame24.app/blog/how-linear-makes-launch-videos). The guiding idea was a recurring physical gesture. Threads cluster into the animal, connect the three memories, then narrow to one rule. The score drops out for the two decisions. No third-party launch footage or music is included.

Rendering uses @napi-rs/canvas and FFmpeg. DM Mono, Space Grotesk and Manrope are supplied with their OFL licenses. Kokoro-82M is credited to [hexgrad](https://huggingface.co/hexgrad/Kokoro-82M). The server is MIT licensed. Use the matching server snapshot from the playground to reproduce the walkthrough.
