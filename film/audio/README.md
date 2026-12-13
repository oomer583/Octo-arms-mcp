# Eight Below

Original music and sound design for Octo-Arms. This 120 BPM score uses a four-note figure (D5, A4, E5, F5). At first the notes arrive as separate sonar pings. They come together at the name reveal and return after the two approval pauses. The walkthrough keeps the same pulse with a quieter half-time rhythm.

All instruments, switches, underwater textures, percussion and reverb responses are synthesised in Python. OpenAI Codex composed and programmed this score for the project. It contains no external recordings, samples or speech.

## Edit and render

Run these commands from this folder with Python 3.12, NumPy and SciPy. The check also needs FFmpeg.

```sh
python compose.py
python qa.py
```

The renderer writes `soundtrack.wav` beside the source, replacing any previous render there. The 48 kHz stereo PCM file runs for exactly 150 seconds. Align its first sample with the first frame. The delivered mix measured −15.1 LUFS integrated and −1.5 dBTP before video encoding.

Edit the numbered cue sections in `compose.py`. Times are in seconds and pitches are MIDI numbers. The `chart` dictionary sets chord voicings, `sonar()` plays the signature and `switch()` produces the tactile confirmation sound. The random seed is fixed. To get six editable, time-aligned stereo stems before master processing, run `python compose.py --stems`. This also writes the final mix. Allow 350 MB of extra space. Use `--gain -2` to lower the master by 2 dB before limiting.

## Cue sheet

| Time | Sound and picture cue |
| --- | --- |
| 00:00–00:10 | Four separate sonar calls over water and bowed bass |
| 00:10–00:20 | Pitched grains gather around a pulse, then cut away |
| 00:20–00:25 | First full statement of the name motif |
| 00:25–00:40 | Interlocking plucks and drums mark the links |
| 00:40–00:45 | Three heartbeats and a tactile decision |
| 00:45–00:55 | Full groove returns with a change of harmony |
| 00:55–01:00 | Piano release into the walkthrough |
| 01:00–01:15 | Local setup, short key presses and muted bass |
| 01:15–01:30 | Linked memory, pings spread across the stereo field |
| 01:30–01:45 | Recipe steps, four rising confirmation notes |
| 01:45–02:00 | Review, percussion peels away before a final click |
| 02:00–02:15 | Approval and results, full motif reprise |
| 02:15–02:25 | Impact, open strings and a wider piano line |
| 02:25–02:30 | Closing signature and reverb decay |
