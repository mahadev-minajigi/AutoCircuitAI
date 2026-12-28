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

- Natural-language design prompt with a Quick Start weather-station preset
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
- Stale-generation protection, request cancellation, and no-store API requests
- Clear error/clarification responses for unsupported prompts instead of unrelated fallback circuits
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
- Typed prompts go to the configured Gemini provider first. The backend validates IDs, component pins, explicit requested parts, and interfaces before returning a design. Invalid provider output is retried once; provider or validation failure is shown as an error.
- With no Gemini key, only a small set of specific curated patterns and battery-powered LED examples are synthesized locally. Unsupported prompts return a clear setup/clarification error. The app does not silently replace them with a weather station.
- Browser generation requests use `cache: no-store`; a newer request aborts the older one, and stale responses cannot replace the current design.
- Natural-language output is still only a starting design. Verify module pinouts, ratings, protection, and wiring against manufacturer documentation before hardware assembly.

## Numerical Simulation Support

A deterministic modified-nodal DC solver is implemented for circuits whose declared electrical models consist only of ideal DC voltage sources, resistors, and piecewise-linear LEDs. It calculates node voltages and component currents, checks for floating/singular topologies, and drives the modeled LED glow from solved branch current. The passive LED examples use an ideal source and a nominal 2.0V red LED forward-drop model with a small series resistance.

The solver does not model capacitors, inductors, motors, sensors, MCU firmware, switching transients, thermal effects, component tolerances, or device-specific nonlinear curves. Those parts are not presented as numerically simulated. Firmware timeline playback remains a separate, limited visual model for supported `digitalWrite()`/`delay()` sketches.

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

Open the Vite URL shown in the terminal. The frontend runs on Vite and proxies `/api` requests to FastAPI on `http://127.0.0.1:8000`. Check backend availability at `http://127.0.0.1:8000/api/health`. To use Gemini locally, put `GEMINI_API_KEY=...` in the ignored `.env` file. Quick Start templates and the bounded battery/LED generator work without a key; other typed prompts report that a provider is needed.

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

- General natural-language circuit synthesis depends on the backend Gemini provider. Without its key, the app supports Quick Start templates, several existing curated MCU patterns, and a bounded battery/LED generator; other prompts return an error instead of an unrelated circuit.
- Backend prompt checks validate declared connections and requested named parts/interfaces, but they are not a datasheet database or a complete electrical design-rule checker.
- Numerical simulation covers DC resistor/source/LED networks only. Dynamic circuits and active components are not simulated by this solver.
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
