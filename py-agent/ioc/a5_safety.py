"""Pure A5 overpressure/sensor-fault latch policy for the gas-cell IOC.

Keep this module dependency-free so the safety state machine can be unit-tested
without pyEpics/caproto/asyncua or a live OPC UA connection.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

A5_THRESHOLD_MIN = 0.01
A5_THRESHOLD_MAX = 1000.0
A5_THRESHOLD_DEFAULT = 10.0

A5_TRIP_NORMAL = 0
A5_TRIP_OVERPRESSURE = 1
A5_TRIP_SENSOR_FAULT = 2


class A5SafetyError(ValueError):
    """Raised when an A5 threshold or state transition is invalid."""


def validate_a5_threshold(value: Any) -> float:
    """Validate the writable A5Max limit (finite, 0.01..1000 Pa)."""
    if isinstance(value, bool):
        raise A5SafetyError(f"A5Max must be a finite number in [{A5_THRESHOLD_MIN}, {A5_THRESHOLD_MAX}] Pa")
    try:
        threshold = float(value)
    except (TypeError, ValueError) as exc:
        raise A5SafetyError(f"A5Max must be a finite number in [{A5_THRESHOLD_MIN}, {A5_THRESHOLD_MAX}] Pa") from exc
    if not math.isfinite(threshold) or threshold < A5_THRESHOLD_MIN or threshold > A5_THRESHOLD_MAX:
        raise A5SafetyError(f"A5Max must be a finite number in [{A5_THRESHOLD_MIN}, {A5_THRESHOLD_MAX}] Pa")
    return threshold


def is_valid_a5_reading(reading: Any) -> bool:
    """Return False for missing, non-numeric, NaN, or infinite readings."""
    if reading is None or isinstance(reading, bool):
        return False
    try:
        value = float(reading)
    except (TypeError, ValueError):
        return False
    return math.isfinite(value)


@dataclass
class A5SafetyState:
    """Latched A5 safety state.

    `evaluate` returns the trip code only on the transition into a latched
    state; callers should emit PV metadata/close the valve on that event only.
    A latched state never auto-clears, even after the reading recovers or the
    threshold is raised. Explicit `clear` is refused while the current reading
    is missing/invalid or still above the active threshold.
    """

    threshold: float = A5_THRESHOLD_DEFAULT
    tripped: bool = False
    trip_code: int = A5_TRIP_NORMAL

    def __post_init__(self) -> None:
        self.threshold = validate_a5_threshold(self.threshold)

    def set_threshold(self, value: Any) -> float:
        threshold = validate_a5_threshold(value)
        self.threshold = threshold
        return threshold

    def evaluate(self, reading: Any) -> int:
        """Advance the latch for one sensor cycle and return the new trip code (0 if none)."""
        if not is_valid_a5_reading(reading):
            if self.tripped:
                return A5_TRIP_NORMAL
            self.tripped = True
            self.trip_code = A5_TRIP_SENSOR_FAULT
            return A5_TRIP_SENSOR_FAULT
        if not self.tripped and float(reading) > self.threshold:
            self.tripped = True
            self.trip_code = A5_TRIP_OVERPRESSURE
            return A5_TRIP_OVERPRESSURE
        return A5_TRIP_NORMAL

    def can_clear(self, reading: Any) -> bool:
        return is_valid_a5_reading(reading) and float(reading) <= self.threshold

    def clear(self, reading: Any) -> bool:
        if not self.can_clear(reading):
            return False
        self.tripped = False
        self.trip_code = A5_TRIP_NORMAL
        return True
