"""Geometric checks for provisional site-to-road connectors."""
import unittest

from shapely.geometry import GeometryCollection, Polygon
from shapely.strtree import STRtree

from road_site_connectors import screen_port


PORT = {'id': 'P01', 'site_position': [0, 30, 0], 'route_attach_position': [20, 100, 0]}


class ConnectorTests(unittest.TestCase):
    def screen(self, official=None, buildings=()):
        polygons = [polygon for _, polygon in buildings]
        heights = [height for height, _ in buildings]
        return screen_port(PORT, official or GeometryCollection(), heights, polygons, STRtree(polygons))

    def test_clear_connector_starts_above_roof_and_ends_at_road(self):
        result = self.screen(buildings=[(30, Polygon([(-1, -1), (1, -1), (1, 1), (-1, 1)]))])
        self.assertEqual(result['status'], 'model_clear_candidate')
        self.assertEqual(result['points'][0], [0, 35, 0])
        self.assertEqual(result['points'][-1], [20, 100, 0])
        self.assertFalse(result['checks']['rooftop_departure_verified'])

    def test_official_zone_blocks_direct_connector(self):
        zone = Polygon([(9, -5), (11, -5), (11, 5), (9, 5)])
        result = self.screen(official=zone)
        self.assertEqual(result['reason_codes'], ['OFFICIAL_ZONE_REFERENCE_INTERSECTION'])
        self.assertEqual(result['points'], [])

    def test_higher_neighbor_blocks_site_clearance(self):
        neighbor = Polygon([(1, -1), (4, -1), (4, 1), (1, 1)])
        result = self.screen(buildings=[(80, neighbor)])
        self.assertEqual(result['reason_codes'], ['MODEL_OBSTACLE_AT_SITE_CLEARANCE'])

    def test_transfer_climbs_above_intermediate_building(self):
        crossing = Polygon([(8, -1), (12, -1), (12, 1), (8, 1)])
        result = self.screen(buildings=[(110, crossing)])
        self.assertEqual(result['status'], 'model_clear_candidate')
        self.assertEqual(result['cruise_altitude_m'], 115)
        self.assertEqual(result['points'][-1], [20, 100, 0])


if __name__ == '__main__':
    unittest.main()
