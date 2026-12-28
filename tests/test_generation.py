import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.index import app, make_passive_led_design, parse_passive_led_prompt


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

    def test_curated_mcu_design_still_matches_its_explicit_request(self):
        response = self.client.post("/api/generate", json={"prompt": "STM32 flight controller using MPU6000 over SPI"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("MPU6000", " ".join(component["name"] for component in response.json()["components"]))

    def test_curated_led_template_does_not_silently_reduce_requested_quantity(self):
        response = self.client.post("/api/generate", json={"prompt": "Arduino Uno push button blinks three LEDs"})
        self.assertEqual(response.status_code, 422)
        self.assertIn("requested 3 LEDs", response.json()["detail"])

    def test_preset_responses_receive_distinct_design_ids(self):
        first = self.client.post("/api/generate", json={"prompt": "Quick start", "preset": "esp32-weather"})
        second = self.client.post("/api/generate", json={"prompt": "Quick start", "preset": "esp32-weather"})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(second.status_code, 200, second.text)
        self.assertNotEqual(first.json()["id"], second.json()["id"])


if __name__ == "__main__":
    unittest.main()
