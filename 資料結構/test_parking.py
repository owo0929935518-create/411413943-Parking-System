"""Core parking functionality tests."""
import unittest
from datetime import datetime, timedelta
from parking import ParkingLot


class ParkingLotTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 1, 1, 9, 0)
        self.lot = ParkingLot(clock=lambda: self.now)

    def test_default_and_status_copy(self):
        status = self.lot.status()
        self.assertEqual((status["used"], status["available"]), (0, 10))
        status["spaces"][0] = "FAKE"
        self.assertIsNone(self.lot.spaces[0])

    def test_enter_and_search(self):
        record = self.lot.enter(" abc-123 ")
        self.assertEqual((record.plate, record.space, record.entry_time),
                         ("ABC-123", 1, self.now))
        self.assertEqual(self.lot.search("abc-123"), record)
        self.assertIsNone(self.lot.search("UNKNOWN"))

    def test_duplicate_parked_and_waiting(self):
        lot = ParkingLot(1)
        lot.enter("A")
        lot.enter("B")
        for plate in (" a ", "b"):
            with self.assertRaises(ValueError):
                lot.enter(plate)
        self.assertEqual(lot.status()["waiting"], ["B"])

    def test_invalid_plate(self):
        for plate in ("", "  ", "---", "A B", "車牌", "A!", "A" * 11, None, 123):
            with self.subTest(plate=plate), self.assertRaises(ValueError):
                self.lot.enter(plate)
        self.assertEqual(self.lot.status()["available"], 10)

    def test_capacity_validation(self):
        for capacity in (0, -1, True, 1.5, "10"):
            with self.subTest(capacity=capacity), self.assertRaises(ValueError):
                ParkingLot(capacity)

    def test_fee_boundaries(self):
        for seconds, expected in ((0, 30), (1, 30), (3599, 30), (3600, 30),
                                  (3600.001, 60), (7200, 60), (7201, 90)):
            with self.subTest(seconds=seconds):
                self.lot.enter("A")
                self.now += timedelta(seconds=seconds)
                result = self.lot.leave("A")
                self.assertEqual(result.fee, expected)
                self.assertEqual(result.duration_seconds, seconds)
                self.assertIsNone(self.lot.search("A"))
                self.assertEqual(self.lot.status()["available"], 10)

    def test_fifo_and_waiting_not_billed(self):
        lot = ParkingLot(1, clock=lambda: self.now)
        lot.enter("A")
        self.assertIsNone(lot.enter("B"))
        self.assertIsNone(lot.enter("C"))
        self.assertEqual(lot.waiting_position("C"), 2)
        self.now += timedelta(hours=2)
        self.assertEqual(lot.leave("A").admitted_plate, "B")
        self.assertEqual(lot.search("B").entry_time, self.now)
        self.assertEqual(lot.waiting_position("C"), 1)
        self.now += timedelta(minutes=1)
        result = lot.leave("B")
        self.assertEqual((result.fee, result.admitted_plate), (30, "C"))
        self.assertEqual(lot.spaces, ["C"])
        self.assertEqual(list(lot.waiting), [])

    def test_reuse_lowest_free_space(self):
        self.lot.enter("A")
        self.lot.enter("B")
        self.lot.leave("A")
        self.assertEqual(self.lot.enter("C").space, 1)

    def test_invalid_leave_keeps_state(self):
        lot = ParkingLot(1)
        lot.enter("A")
        lot.enter("B")
        before = lot.status()
        for plate in ("B", "UNKNOWN"):
            with self.assertRaises(ValueError):
                lot.leave(plate)
            self.assertEqual(lot.status(), before)

    def test_clock_error_keeps_vehicle(self):
        self.lot.enter("A")
        self.now -= timedelta(seconds=1)
        with self.assertRaises(ValueError):
            self.lot.leave("A")
        self.assertIsNotNone(self.lot.search("A"))

    def test_full_ten_spaces_and_consistency(self):
        for number in range(10):
            self.assertEqual(self.lot.enter(f"CAR-{number}").space, number + 1)
        self.assertIsNone(self.lot.enter("WAIT-1"))
        self.assertIsNone(self.lot.enter("WAIT-2"))
        self.assertEqual(self.lot.leave("CAR-4").admitted_plate, "WAIT-1")
        self.assertEqual(self.lot.search("WAIT-1").space, 5)
        self.assertEqual(self.lot.status()["available"], 0)
        for plate, record in self.lot.vehicles.items():
            self.assertEqual(self.lot.spaces[record.space - 1], plate)


if __name__ == "__main__":
    unittest.main()
