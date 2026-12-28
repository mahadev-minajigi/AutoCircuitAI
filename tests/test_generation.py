import os
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from api.index import (
    GeneratedDesignValidationError,
    GeminiProviderError,
    TEMPLATES,
    app,
    generate_with_gemini,
    make_passive_led_design,
    parse_passive_led_prompt,
    parse_rc_prompt,
)


class CircuitGenerationTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.no_provider = patch.dict(os.environ, {"GEMINI_API_KEY": ""})
        self.no_provider.start()
        self.addCleanup(self.no_provider.stop)

    def test_single_led_contains_source_resistor_and_led(self):
        design = make_passive_led_design("LED on 9V battery", "series", 1, 9)
        self.assertEqual(len([c for c in design.components if c.electricalModel.get("kind") == "led"]), 1)
        self.assertEqual(len([c for c in design.components if c.electricalModel.get("kind") == "resistor"]), 1)
        self.assertEqual(len([c for c in design.components if c.electricalModel.get("kind") == "dcSource"]), 1)
        resistance = design.components[1].electricalModel["resistanceOhms"]
        self.assertGreaterEqual(resistance, 680)
        self.assertLessEqual(resistance, 1000)

    def test_series_and_parallel_requests_produce_distinct_topologies(self):
        series = self.client.post("/api/generate", json={"prompt": "Connect three LEDs in series with a 9V battery"})
        parallel = self.client.post("/api/generate", json={"prompt": "Connect three LEDs in parallel with a 9V battery"})
        self.assertEqual(series.status_code, 200, series.text)
        self.assertEqual(parallel.status_code, 200, parallel.text)
        series_body = series.json()
        parallel_body = parallel.json()
        self.assertEqual(len(series_body["components"]), 5)
        self.assertEqual(len(parallel_body["components"]), 7)
        self.assertNotEqual(series_body["id"], parallel_body["id"])
        self.assertEqual(series.headers.get("cache-control"), "no-store, no-cache, must-revalidate")

    def test_missing_voltage_asks_for_required_specification(self):
        response = self.client.post("/api/generate", json={"prompt": "LED and battery"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("specify the DC supply voltage", response.json()["detail"])

    def test_rc_generation_requires_source_resistor_and_capacitor_values(self):
        response = self.client.post("/api/generate", json={"prompt": "RC charging circuit"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("DC supply voltage", response.json()["detail"])
        self.assertIn("resistor value", response.json()["detail"])
        self.assertIn("capacitor value", response.json()["detail"])

    def test_rc_prompt_builds_exact_modeled_series_topology(self):
        response = self.client.post(
            "/api/generate",
            json={"prompt": "RC charging circuit with 5V, 10k resistor and 100uF capacitor"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        design = response.json()
        models = {component["id"]: component.get("electricalModel") for component in design["components"]}
        self.assertEqual(models["source"]["voltage"], 5)
        self.assertEqual(models["r1"]["resistanceOhms"], 10_000)
        self.assertAlmostEqual(models["c1"]["capacitanceFarads"], 100e-6, places=15)
        self.assertEqual(design["simulation"]["support"], "rc-transient")
        self.assertEqual(len(design["pinMappings"]), 3)
        self.assertEqual(len(design["nets"]), 3)
        self.assertTrue(all(len(net["terminals"]) == 2 for net in design["nets"]))

    def test_rc_discharge_starts_from_declared_supply_voltage(self):
        design = parse_rc_prompt("Discharge an RC circuit with 5V, 10k resistor and 100uF capacitor")
        self.assertEqual(design.simulation["initialCapacitorVoltage"], 5)

    def test_parallel_led_request_without_source_requests_clarification(self):
        response = self.client.post("/api/generate", json={"prompt": "Three LEDs connected in parallel"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("supply type and voltage", response.json()["detail"])

    def test_complex_blinker_is_not_simplified_to_a_passive_led(self):
        self.assertIsNone(parse_passive_led_prompt("555 timer blinking LED with a 9V battery"))

    def test_explicit_unsafe_resistor_is_rejected(self):
        response = self.client.post("/api/generate", json={"prompt": "LED with 9V battery and 220 ohm resistor"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("limits current to 20mA", response.json()["detail"])

    def test_unknown_prompt_never_returns_weather_fallback(self):
        response = self.client.post("/api/generate", json={"prompt": "Build a water level indicator with three probes"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("No unrelated template was substituted", response.json()["detail"])

    def test_unmatched_prompt_does_not_call_gemini_by_default_even_when_configured(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-only-secret"}):
            with patch("api.index.generate_with_gemini") as generate:
                response = self.client.post("/api/generate", json={"prompt": "Arduino LED chaser"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("Gemini was not called", response.json()["detail"])
        generate.assert_not_called()

    def test_curated_mcu_design_still_matches_its_explicit_request(self):
        response = self.client.post("/api/generate", json={"prompt": "STM32 flight controller using MPU6000 over SPI"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("MPU6000", " ".join(component["name"] for component in response.json()["components"]))

    def test_arduino_led_prompt_is_generated_offline_with_requested_value_and_polarity(self):
        response = self.client.post(
            "/api/generate",
            json={"prompt": "Arduino Uno LED circuit with an external LED on D8 and a 220 ohm current-limiting resistor"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        design = response.json()
        self.assertEqual(sum(component["category"] == "MCU" for component in design["components"]), 1)
        self.assertEqual(sum(component["category"] == "Actuator" and "LED" in component["name"] for component in design["components"]), 1)
        resistor = next(component for component in design["components"] if component["id"] == "r1")
        self.assertEqual(resistor["electricalModel"]["resistanceOhms"], 220)
        self.assertTrue(any(mapping["mcuPin"] == "D8" and mapping["componentId"] == "r1" for mapping in design["pinMappings"]))
        led_input = next(mapping for mapping in design["pinMappings"] if mapping["componentId"] == "d1" and mapping["componentPin"] == "ANODE")
        self.assertEqual(led_input["sourceComponentPin"], "2")
        self.assertTrue(any(mapping["componentId"] == "d1" and mapping["componentPin"] == "CATHODE" and mapping["protocol"] == "GND" for mapping in design["pinMappings"]))
        self.assertEqual(len([rule for rule in design["drcReport"] if rule["type"] == "Error"]), 0)
        self.assertTrue(any("visual-only" in warning.lower() for warning in design["warnings"]))

    def test_esp32_pushbutton_led_prompt_is_generated_offline(self):
        response = self.client.post(
            "/api/generate",
            json={"prompt": "ESP32 pushbutton circuit that toggles an LED on GPIO18"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        design = response.json()
        self.assertEqual(sum(component["category"] == "MCU" for component in design["components"]), 1)
        self.assertTrue(any("ESP32" in component["name"] for component in design["components"]))
        self.assertTrue(any("button" in component["name"].lower() for component in design["components"]))
        self.assertTrue(any(mapping["mcuPin"] == "GPIO18" and mapping["componentId"] == "r1" for mapping in design["pinMappings"]))
        self.assertTrue(any(mapping["mcuPin"] == "GPIO19" and mapping["componentId"] == "sw1" for mapping in design["pinMappings"]))
        self.assertIn("INPUT_PULLUP", design["firmwareCode"])
        self.assertTrue(any("visual-only" in warning.lower() for warning in design["warnings"]))
        self.assertEqual(len([rule for rule in design["drcReport"] if rule["type"] == "Error"]), 0)

    def test_exact_offline_design_prompts_do_not_call_gemini_when_key_is_configured(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-only-secret"}):
            with patch("api.index.generate_with_gemini") as provider:
                arduino = self.client.post("/api/generate", json={"prompt": "Arduino LED circuit"})
                esp32 = self.client.post("/api/generate", json={"prompt": "ESP32 pushbutton toggles an LED"})
                weather = self.client.post(
                    "/api/generate",
                    json={"prompt": "ESP32 weather monitor BME280 plus OLED display via I2C"},
                )
        self.assertEqual(arduino.status_code, 200, arduino.text)
        self.assertEqual(esp32.status_code, 200, esp32.text)
        self.assertEqual(weather.status_code, 200, weather.text)
        provider.assert_not_called()

    def test_fifty_curated_offline_prompt_variants_return_a_design_without_drc_errors(self):
        prompt_groups = [
            [
                "Build a red LED on a 9V battery with a suitable resistor",
                "Connect a red LED to a 9V DC supply with a current limiting resistor",
                "Design a simple LED circuit using a 9V battery and resistor",
                "Make a safe LED on a 9V battery with correct polarity and a resistor",
                "Create a single red LED powered from a 9V battery with a current limiting resistor",
            ],
            [
                "Connect three LEDs in series with a 9V battery",
                "Build three red LEDs in series on a 9V DC supply with resistors",
                "Design a circuit with three LEDs in series using a 9V battery",
                "Wire three LEDs in series from a 9V battery",
                "Create three LEDs in series powered by a 9V battery",
            ],
            [
                "Connect three LEDs in parallel with a 9V battery",
                "Build three red LEDs in parallel on a 9V DC supply with resistors",
                "Design a circuit with three LEDs in parallel using a 9V battery",
                "Wire three LEDs in parallel from a 9V battery",
                "Create three LEDs in parallel powered by a 9V battery",
            ],
            [
                "RC charging circuit with 5V, 10k resistor and 100uF capacitor",
                "Charge a capacitor in an RC circuit with 5V, 10k ohm resistor and 100uF capacitor",
                "Resistor-capacitor charging circuit at 5V with a 10k ohm resistor and 100uF capacitor",
                "RC circuit discharging with 5V, 10k resistor and 100uF capacitor",
                "Capacitor discharge RC circuit at 5V with 10k resistor and 100uF capacitor",
            ],
            [
                "Arduino LED circuit",
                "Arduino Uno LED output with 330 ohm resistor",
                "Build an Arduino circuit for one LED with a 330 ohm resistor",
                "Design an Arduino Uno external LED on D8",
                "Create an Arduino LED circuit with 1k ohm resistor",
            ],
            [
                "Arduino pushbutton lights one LED",
                "Arduino button controls an LED",
                "Arduino Uno push button and LED",
                "Build an Arduino LED circuit controlled by a pushbutton",
                "Design Arduino button-operated indicator LED",
            ],
            [
                "Arduino LED blinking circuit",
                "Arduino Uno blink an LED",
                "Arduino flash LED",
                "Build Arduino circuit to blink one LED",
                "Arduino LED flashes on and off",
            ],
            [
                "ESP32 pushbutton toggles an LED",
                "ESP32 button controls one LED",
                "Build ESP32 push button LED circuit",
                "ESP32 LED controlled by pushbutton on GPIO18",
                "Design ESP32 switch and LED circuit using GPIO18",
            ],
            [
                "STM32 drone flight controller using MPU6000 over SPI",
                "Build a quadcopter flight controller with STM32, MPU6000, SPI",
                "Design an STM32 quadrotor controller with MPU6000 SPI connection",
                "STM32-based flight controller for drone with MPU6000 on SPI",
                "Create STM32 drone controller with MPU6000 sensor via SPI",
            ],
            [
                "ESP32 BME280 OLED I2C weather station",
                "Design ESP32 with BME280 and SSD1306 over I2C",
                "ESP32 environmental monitor using BME280 and OLED on I2C",
                "Build an ESP32 temperature humidity monitor with BME280 OLED I2C",
                "ESP32 weather monitor BME280 plus OLED display via I2C",
            ],
        ]
        self.assertEqual(sum(len(group) for group in prompt_groups), 50)
        for group in prompt_groups:
            for prompt in group:
                with self.subTest(prompt=prompt):
                    response = self.client.post("/api/generate", json={"prompt": prompt})
                    self.assertEqual(response.status_code, 200, response.text)
                    design = response.json()
                    self.assertTrue(design["components"])
                    self.assertEqual(
                        [rule["message"] for rule in design["drcReport"] if rule["type"] == "Error"],
                        [],
                    )

    def test_curated_led_template_does_not_silently_reduce_requested_quantity(self):
        response = self.client.post("/api/generate", json={"prompt": "Arduino Uno push button blinks three LEDs"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("requested 3 LEDs", response.json()["detail"])

    def test_unimplemented_example_prompts_never_claim_a_design(self):
        prompts = [
            "LDR streetlight that switches on at night",
            "Traffic light controller with red yellow and green LEDs",
            "555 timer LED blinker on a 9V battery",
            "Arduino HC-SR04 distance detector",
            "Temperature-controlled fan",
            "Water-level indicator with three probes",
            "Transistor-controlled DC motor",
            "AND OR and XOR logic gates",
            "Adjustable voltage divider",
            "Arduino LED chaser",
            "Arduino irrigation system",
        ]
        for prompt in prompts:
            with self.subTest(prompt=prompt):
                response = self.client.post("/api/generate", json={"prompt": prompt})
                self.assertEqual(response.status_code, 503, response.text)
                self.assertIn("No unrelated template was substituted", response.json()["detail"])

    def test_provider_failures_explain_next_steps_without_exposing_credentials(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-only-secret"}):
            with patch("api.index.generate_with_gemini", side_effect=GeminiProviderError(429)):
                response = self.client.post("/api/generate", json={"prompt": "Arduino LED chaser", "useGemini": True})
        self.assertEqual(response.status_code, 502)
        self.assertIn("rate-limited", response.json()["detail"])
        self.assertNotIn("test-only-secret", response.text)

    def test_provider_unavailability_is_distinguished_from_invalid_design(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-only-secret"}):
            with patch("api.index.generate_with_gemini", side_effect=GeminiProviderError(503)):
                response = self.client.post("/api/generate", json={"prompt": "Arduino LED chaser", "useGemini": True})
        self.assertEqual(response.status_code, 502)
        self.assertIn("temporarily unavailable or at capacity", response.json()["detail"])
        self.assertNotIn("test-only-secret", response.text)

    def test_temporary_provider_503_is_retried_once(self):
        import google.genai

        outage = RuntimeError("temporary provider outage")
        outage.status_code = 503
        models = SimpleNamespace(
            generate_content=Mock(side_effect=[
                outage,
                SimpleNamespace(text=json.dumps(TEMPLATES["esp32-weather"])),
            ]),
        )
        with patch.object(google.genai, "Client", return_value=SimpleNamespace(models=models)):
            design = generate_with_gemini("ESP32 with BME280 and OLED over I2C", "test-only-key")
        self.assertIn("ESP32", design.title)
        self.assertEqual(models.generate_content.call_count, 2)

    def test_validation_failure_exposes_safe_reason_after_bounded_retry(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-only-secret"}):
            with patch(
                "api.index.generate_with_gemini",
                side_effect=GeneratedDesignValidationError("requested LED is missing"),
            ):
                response = self.client.post("/api/generate", json={"prompt": "Arduino LED chaser", "useGemini": True})
        self.assertEqual(response.status_code, 502)
        self.assertIn("requested LED is missing", response.json()["detail"])
        self.assertIn("after two attempts", response.json()["detail"])
        self.assertNotIn("test-only-secret", response.text)

    def test_preset_responses_receive_distinct_design_ids(self):
        first = self.client.post("/api/generate", json={"prompt": "Quick start", "preset": "esp32-weather"})
        second = self.client.post("/api/generate", json={"prompt": "Quick start", "preset": "esp32-weather"})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(second.status_code, 200, second.text)
        self.assertNotEqual(first.json()["id"], second.json()["id"])


if __name__ == "__main__":
    unittest.main()
