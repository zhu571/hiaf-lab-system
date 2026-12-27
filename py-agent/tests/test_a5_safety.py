import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "ioc"))

from a5_safety import (  # noqa: E402
    A5SafetyError,
    A5SafetyState,
    A5_TRIP_OVERPRESSURE,
    A5_TRIP_SENSOR_FAULT,
    is_valid_a5_reading,
    validate_a5_threshold,
)


class A5ThresholdTests(unittest.TestCase):
    def test_threshold_bounds_and_finite_validation(self):
        self.assertEqual(validate_a5_threshold(0.01), 0.01)
        self.assertEqual(validate_a5_threshold("1000"), 1000.0)
        self.assertEqual(validate_a5_threshold("20"), 20.0)
        for bad in (0, -1, 0.009, 1000.01, math.nan, math.inf, -math.inf, None, "nan", True):
            with self.subTest(bad=bad):
                with self.assertRaises(A5SafetyError):
                    validate_a5_threshold(bad)

    def test_invalid_threshold_does_not_change_active_limit(self):
        state = A5SafetyState(threshold=20.0)
        with self.assertRaises(A5SafetyError):
            state.set_threshold(-5)
        self.assertEqual(state.threshold, 20.0)
        self.assertEqual(state.set_threshold(25.0), 25.0)

    def test_reading_validity(self):
        for good in (0, 0.29, -0.1, "1.5"):
            self.assertTrue(is_valid_a5_reading(good))
        for bad in (None, math.nan, math.inf, -math.inf, "missing", False):
            self.assertFalse(is_valid_a5_reading(bad))


class A5LatchTests(unittest.TestCase):
    def test_overpressure_latches_once_and_requires_safe_explicit_clear(self):
        state = A5SafetyState(threshold=20.0)
        self.assertEqual(state.evaluate(20.0), 0)
        self.assertFalse(state.tripped)
        self.assertEqual(state.evaluate(20.01), A5_TRIP_OVERPRESSURE)
        self.assertTrue(state.tripped)
        self.assertEqual(state.trip_code, A5_TRIP_OVERPRESSURE)
        # Repeated high readings do not emit trip events again.
        self.assertEqual(state.evaluate(100.0), 0)
        self.assertFalse(state.clear(math.nan))
        self.assertFalse(state.clear(20.01))
        self.assertTrue(state.tripped)
        self.assertTrue(state.clear(20.0))
        self.assertFalse(state.tripped)
        self.assertEqual(state.trip_code, 0)

    def test_sensor_fault_latches_and_blocks_clear_until_valid_reading(self):
        state = A5SafetyState(threshold=20.0)
        self.assertEqual(state.evaluate(None), A5_TRIP_SENSOR_FAULT)
        self.assertTrue(state.tripped)
        self.assertEqual(state.trip_code, A5_TRIP_SENSOR_FAULT)
        # Repeated missing/NaN readings are the same latched event.
        self.assertEqual(state.evaluate(None), 0)
        self.assertEqual(state.evaluate(math.nan), 0)
        # Recovery below threshold is not an implicit clear.
        self.assertEqual(state.evaluate(0.3), 0)
        self.assertTrue(state.tripped)
        self.assertEqual(state.trip_code, A5_TRIP_SENSOR_FAULT)
        self.assertFalse(state.clear(None))
        self.assertTrue(state.clear(0.3))
        self.assertFalse(state.tripped)
        self.assertEqual(state.evaluate(15.0), 0)

    def test_lowering_threshold_trips_but_raising_does_not_auto_clear(self):
        state = A5SafetyState(threshold=20.0)
        self.assertEqual(state.evaluate(15.0), 0)
        state.set_threshold(10.0)
        self.assertEqual(state.evaluate(15.0), A5_TRIP_OVERPRESSURE)
        state.set_threshold(100.0)
        self.assertEqual(state.evaluate(15.0), 0)
        self.assertTrue(state.tripped)
        self.assertTrue(state.clear(15.0))

    def test_sensor_fault_after_overpressure_preserves_first_latch(self):
        state = A5SafetyState(threshold=20.0)
        self.assertEqual(state.evaluate(25.0), A5_TRIP_OVERPRESSURE)
        self.assertEqual(state.evaluate(None), 0)
        self.assertEqual(state.trip_code, A5_TRIP_OVERPRESSURE)
        self.assertFalse(state.clear(None))
        self.assertFalse(state.clear(25.0))


if __name__ == "__main__":
    unittest.main()
