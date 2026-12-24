# Adding a sensor

Three are built in:

- **Microphone.** Works in every browser. It measures loudness 20 times a second to find when someone is
  talking. No words are recognised and no sound is kept. An opened video uses its own sound track.
- **Heart-rate strap.** Any Bluetooth one. Needs Chrome or Edge.
- **Finger sensor.** An Arduino with a GSR (skin conductance) module over USB. Needs Chrome or Edge.

## What the engine accepts

| Feed | Unit | What it does |
|---|---|---|
| `heart` | beats a minute | Replaces the camera's pulse everywhere |
| `sweat` | microsiemens, or any steady unit | Adds skin conductance as an extra sign |
| `voice` | decibels, at least 10 readings a second | Times answers in place of the lips, and adds pauses as an extra sign |

## Writing one

1. Copy `src/sensors/finger.ts` and change the two functions. `connect` opens the device and calls
   `emit(value)` for every reading. `disconnect` closes it.
2. Add it to `ADAPTERS` in `src/sensors/index.ts`.

It then appears on the Sensors page and feeds every test.

To add a new kind of sign and not just a new device:

1. Add a row to `CUES` in `src/engine/evidence.ts` with its published strength and sources.
2. Measure it in `measure()` in `src/engine/features.ts`.
3. Teach the simulated person to produce it in `src/sim/person.ts`, so accuracy can be tested.

## The Arduino sketch

```cpp
// Two finger electrodes on a GSR module, signal pin to A0.
void setup() {
  Serial.begin(115200);
}
void loop() {
  long sum = 0;
  for (int i = 0; i < 20; i++) { sum += analogRead(A0); delay(2); }
  Serial.println(sum / 20.0);   // one number per line, about 25 a second
}
```

Run the board from a laptop on battery, not a wall charger, whenever electrodes touch skin.
