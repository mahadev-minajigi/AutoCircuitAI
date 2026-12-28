# AutoCircuit AI

AutoCircuit AI is a React and TypeScript prototype for converting a natural-language electronics requirement into a structured starting design. It connects the same generated design data across the schematic, pin mapping, DRC report, BOM, firmware, and conceptual PCB preview.

**Live demo:** https://auto-circuit-ai.vercel.app/  
**Repository:** https://github.com/mahadev-minajigi/AutoCircuitAI.git

## Project Goal

Early hardware design often requires switching between datasheets, pin tables, wiring notes, firmware, and parts lists. AutoCircuit AI demonstrates a beginner-friendly workflow that produces these outputs from one requirement and keeps them consistent for an initial prototype review.

This is an educational proof of concept, not a replacement for KiCad, Altium, SPICE, or a manufacturing-ready EDA flow.

## System Workflow

```mermaid
flowchart LR
	A[User prompt] --> B[Provider or explicit template]
	B --> C[Structured circuit design]
	C --> D[Pin and model validation]
	D --> E[Interactive schematic]
	D --> F[Rule-based DRC]
	C --> G[BOM in INR]
	C --> H[Starter firmware]
	D --> I[Conceptual PCB preview]
	D --> J[Supported DC operating point]
```

## Current Features

- Offline-first natural-language design prompt with Quick Start templates and supported local generators
- Shared design model used by every result view
- Interactive schematic with visible power, ground, I2C, SPI, and other signal nets
- Interactive Three.js 3D + time circuit view with orbit, pan, zoom, component selection, and a scrub-able playback timeline for supported firmware outputs
- MCU-to-component pin mapping table
- Rule-based DRC checks for MCU selection, voltage compatibility, current demand, and I2C notes
- BOM with estimated costs displayed in Indian rupees (INR)
- CSV, JSON, and firmware export from the header
- Starter firmware examples for supported templates
- Advisory prompt-coverage warnings for explicitly requested boards, named parts, interfaces, pins, and selected firmware behaviors not evident in the generated design
- A limited firmware-driven visual model for straight-line `digitalWrite(HIGH/LOW)` and `delay()` calls in `loop()`, with mapped LED and GPIO state reflected in the 3D circuit and breadboard timeline; playback/scrubbing does not claim to be an electrical simulation
- Design-specific conceptual PCB placement preview
- Explicit electrical model metadata for supported passive circuits, including distinct series and parallel LED topologies
- Numerical DC voltage/current solving for source, resistor, and LED models, with solved current driving LED brightness
- Analytic first-order RC charging/discharging for one ideal source, resistor, and capacitor in a validated series topology, including controls, readings, and voltage graph
- Explicit simulation Start, Pause, Resume, Stop, and Reset controls; components without validated models are labeled visual-only/unsupported
- Stale-generation protection, request cancellation, and no-store API requests
- Offline catalog misses are reported without contacting Gemini by default or substituting an unrelated circuit
- Responsive layout with page scrolling and mobile stacking

## Demo 1: IoT Weather Station

Use the Quick Start card or enter:

```text
Design a temperature, humidity and pressure monitoring system using ESP32, BME280 and OLED display.
```

The generated design contains:

- ESP32-WROOM-32
- BME280 environmental sensor
- SSD1306 OLED display
- 3.3V and common GND connections
- Shared I2C SDA and SCL connections
- Starter Arduino firmware
- BOM, DRC report, pin mapping, and PCB preview

## Demo 2: STM32 SPI Flight Controller

To test the separate SPI signal routes, enter:

```text
Design an STM32F405 flight controller using an MPU6000 6-axis IMU connected through SPI1.

Use:
- STM32F405 as the main MCU
- MPU6000 as the motion sensor
- 3.3V power
- Common GND

SPI1 connections:
- PA5 (SPI1_SCK) -> MPU6000 SCLK
- PA6 (SPI1_MISO) -> MPU6000 MISO
- PA7 (SPI1_MOSI) -> MPU6000 MOSI
- PA4 (SPI1_NSS/CS) -> MPU6000 CS
```

The schematic should show four separate SPI routes: SCK, MISO, MOSI, and CS. The STM32 example intentionally excludes an unused floating regulator block.

## Prompt Generation and Validation

- Quick Start cards deliberately load their named curated template and receive a unique design ID on each request.
- Typed prompts are checked against local deterministic generators and curated templates first. The **Quick Generate Offline** button does not call Gemini for unmatched prompts unless **Use Gemini for unmatched prompts** is explicitly enabled. Quick Start cards always load local templates.
- When explicitly enabled, Gemini requests use the configured model (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`). The backend validates unique component IDs/pins, named nets and terminals, model polarity/values, explicit requested parts, quantities, specified passive values, and LED topology before returning a design. Invalid generated JSON/designs receive one bounded correction attempt.
- Gemini quota/rate limits, authentication/model access, missing models, and invalid generated output have separate actionable responses. Provider credentials and full provider response bodies are not returned to the browser. Gemini is opt-in because its provider can still be unavailable or at capacity.
- Offline catalog misses return an informational message in the UI and never silently substitute a different circuit. A local match requires no Gemini key or provider availability.
- Browser generation requests use `cache: no-store`; a newer request aborts the older one, and stale responses cannot replace the current design.
- Natural-language output is still only a starting design. Verify module pinouts, ratings, protection, and wiring against manufacturer documentation before hardware assembly.

### Example prompt support status

The local, deterministic generator currently supports these exact prompt classes:

| Prompt | Offline status | What is validated |
|---|---|---|
| `9V battery LED with a suitable resistor` | Supported | One red LED, calculated series resistor, polarity, declared pins and DC operating point |
| `Three LEDs in parallel and three LEDs in series` | Supported when each request specifies a DC supply voltage | LED/resistor counts, branch/string wiring, polarity, and DC operating point |
| `RC charging circuit with 5V, 10k resistor and 100uF capacitor` | Supported | Source/resistor/capacitor values, series terminals, RC response, and transient calculations |
| `Arduino Uno LED circuit with an external LED on D8 and a 220 ohm current-limiting resistor` | Supported offline | D8, one series resistor with requested value, LED polarity, GND return, and starter firmware |
| `ESP32 pushbutton circuit that toggles an LED on GPIO18` | Supported offline | GPIO18 LED output, GPIO19 button using internal pull-up, 3.3V-compatible components, GND, and starter firmware |

These two microcontroller examples are starter wiring/firmware designs, **not electrical simulations** of MCU GPIO or button behavior. Components without validated electrical models are explicitly visual-only. The Arduino LED starter holds the LED on; the ESP32 sketch lights it while the pushbutton is pressed.

The automated offline prompt fixture exercises **50 phrasings across 10 curated request families** (LED, series/parallel LED, RC, Arduino LED/button/blink, ESP32 button LED, STM32 flight controller, and ESP32 weather station). These are tested phrasings routed to a smaller set of known templates/generators, **not 50 unique circuit designs**. Only these supported matches bypass the provider; other prompts are never mapped to an unrelated circuit.

These requests require a configured Gemini provider; without it the app intentionally returns an unsupported/setup response rather than claiming success:

| Prompt example | Offline status |
|---|---|
| LDR streetlight | Provider required; not locally verified |
| Traffic light | Provider required; not locally verified |
| 555 timer LED blinker | Provider required; not locally verified |
| Arduino HC-SR04 distance detector | Provider required; not locally verified |
| Temperature-controlled fan | Provider required; not locally verified |
| Water-level indicator | Provider required; not locally verified |
| Transistor-controlled motor | Provider required; not locally verified |
| AND, OR, and XOR gates | Provider required; not locally verified |
| Adjustable voltage divider | Provider required; not locally verified |
| LED chaser | Provider required; not locally verified |
| Arduino irrigation system | Provider required; not locally verified |

Having a provider may produce a candidate design, but does not mean the design passed a datasheet, fabrication, or physical hardware review. Those claims require additional circuit-specific fixtures and electrical models.

## Numerical Simulation Support

A deterministic modified-nodal DC solver is implemented for circuits whose declared electrical models consist only of ideal DC voltage sources, resistors, and piecewise-linear LEDs. It calculates node voltages and component currents, checks for floating/singular topologies, and drives the modeled LED glow from solved branch current. The passive LED examples use an ideal source and a nominal 2.0V red LED forward-drop model with a small series resistance.

The transient solver additionally calculates an analytic first-order series RC charge/discharge response, including capacitor voltage and resistor current. It supports exactly one ideal source, one resistor, and one capacitor in the declared validated topology; the interface's ideal switch selects charging or discharging. It does not model arbitrary capacitor networks or switching details.

Neither solver models inductors, motors, sensors, MCU firmware, switching-device transients, thermal effects, component tolerances, breadboard parasitics, or device-specific nonlinear curves. Those parts are labeled visual-only/unsupported rather than given guessed electrical behavior. Firmware timeline playback remains a separate, limited visual model for supported `digitalWrite()`/`delay()` sketches.

## Project Structure

```text
src/
├── App.tsx                         Main workflow and tab navigation
├── components/
│   ├── PromptStudio.tsx             Prompt input and Quick Start
│   ├── Circuit3DViewer.tsx          Interactive 3D circuit and live output preview
│   ├── SchematicViewer.tsx          React Flow circuit diagram
│   ├── PinoutTable.tsx              MCU-to-component mappings
│   ├── DrcReport.tsx                Rule-based electrical checks
│   ├── BomTable.tsx                 INR bill of materials
│   ├── CodeEditor.tsx               Starter firmware view
│   └── PcbViewer.tsx                Conceptual design-specific PCB preview
├── data/circuitTemplates.ts         Supported circuit templates
├── services/aiCircuitEngine.ts      Prompt routing, DRC, and netlist export
└── types/circuit.ts                 Shared component, pin, net, and model schema
tests/                                Prompt and solver regression tests
```

## Tech Stack

- React 19
- TypeScript
- Vite
- React Flow
- Three.js for the existing procedural 3D view
- Lucide React
- HTML Canvas for the conceptual PCB preview
- CSS responsive layout

## Run Locally

Install the frontend and Python backend dependencies once:

```bash
npm install
python -m pip install -r requirements.txt
```

Start both services together:

```bash
npm run dev:full
```

Open the Vite URL shown in the terminal. The frontend runs on Vite and proxies `/api` requests to FastAPI on `http://127.0.0.1:8000`. Check backend availability at `http://127.0.0.1:8000/api/health`. Offline-supported typed prompts and Quick Start templates work without Gemini. Gemini is optional: put `GEMINI_API_KEY=...` in the ignored `.env` file and enable **Use Gemini for unmatched prompts** when you want provider-backed generation.

For local firmware compilation, install [Arduino CLI](https://docs.arduino.cc/arduino-cli/installation/) for Windows and make sure its installation folder is on `PATH`. Close and reopen PowerShell after installing it, then verify `arduino-cli version`. Install the board cores used by the selected target:

```powershell
arduino-cli core update-index
arduino-cli core install arduino:avr
arduino-cli core install esp32:esp32
arduino-cli core install rp2040:rp2040
```

Install sketch libraries with `arduino-cli lib install "Adafruit BME280 Library" "Adafruit Unified Sensor" "Adafruit GFX Library" "Adafruit SSD1306"`. Keep `npm run dev:full` running; the IDE Compile action then sends the sketch to this local compiler. The public serverless deployment may report compilation unavailable if Arduino CLI or its board core is not installed there; it never claims an unrun compile succeeded.

Alternatively, run `npm run dev` and `npm run dev:backend` in separate terminals.

## Build and Validate

```bash
npm run build
```

The production build runs TypeScript project checks followed by the Vite production bundle. Run `npm test` for DC solver and prompt-generation regression tests.

## Limitations

- Offline generation is limited to the documented local prompt families and curated templates. Unmatched prompts do not contact Gemini unless the user opts in; when opted in, provider quota, availability, and model errors remain possible.
- Backend prompt checks validate declared connections and requested named parts/interfaces, but they are not a datasheet database or a complete electrical design-rule checker.
- Numerical simulation covers DC source/resistor/LED networks and the single-series-RC transient topology only. Dynamic circuits and active components beyond that RC model are not simulated.
- The 3D view uses the existing Three.js procedural component models and generated placement. It is an educational visualization, not a package-accurate CAD assembly or breadboard connectivity proof.
- Firmware playback only models straight-line `digitalWrite(HIGH/LOW)` and literal `delay(milliseconds)` statements in `loop()`. Conditions, PWM, sensors, and other firmware are labeled unsupported.
- The PCB view remains conceptual; it does not produce manufacturing-ready board files.
- BOM prices are illustrative INR estimates. Pin mappings, voltage margins, protection, and component ratings must be checked against current datasheets.

## Future Improvements

Planned improvements, in priority order:

1. **Broader structured synthesis:** extend the current validated provider schema with component-library constraints and requirement-specific fixtures.
2. **Datasheet-aware validation:** add verified pin, voltage, current, address, package, and interface constraints from component libraries and datasheets.
3. **Complete electrical rules:** validate unconnected pins, power trees, pull-ups, decoupling capacitors, level shifting, current margins, and conflicting bus addresses.
4. **Real schematic export:** export standards-based KiCad schematic/netlist files for continued engineering work.
5. **Manufacturing-ready PCB flow:** add footprint assignment, board constraints, real routing, design-rule checks, and Gerber/Drill export.
6. **Better design interaction:** support editable components, manual wire changes, undo/redo, and regeneration of only the affected subsystem.
7. **Testing and collaboration:** expand automated fixtures across analog, digital, sensor, and firmware circuits, add visual regression coverage, saved projects, authentication, and shareable design links.
8. **Live component sourcing:** connect distributor APIs for current INR pricing, stock, alternatives, and total-cost comparison.

## Project Status

This remains an educational prototype. Unsupported typed prompts now fail explicitly instead of receiving unrelated circuits, and passive battery/LED examples have an actual DC operating-point solver. The weather station and STM32/MPU6000 designs remain template-level MCU examples; they do not receive electrical simulation from the new solver. The project still needs broader verified component models and circuit-specific regression fixtures before it can claim general electrical accuracy.
