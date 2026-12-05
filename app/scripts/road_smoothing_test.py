"""Regression cases for lattice zigzags, constrained shortcuts and corner arcs."""
import math
import unittest

from shapely.geometry import GeometryCollection, LineString, box
from road_routes import RoadPlanner
from road_smoothing import corner_arc, smooth_horizontal, shortcut_run, turn_angle


class SmoothingTests(unittest.TestCase):
    def planner(self, road=None, official=None, buildings=()):
        return RoadPlanner(road if road is not None else box(-30, -30, 130, 130),
                           official if official is not None else GeometryCollection(),
                           buildings, (-20, -20, 120, 120))

    def smooth(self, planner, points):
        output, stats = smooth_horizontal(points, planner.segment_valid, planner.segment_valid)
        self.assertEqual(output[0], points[0])
        self.assertEqual(output[-1], points[-1])
        self.assertTrue(all(planner.segment_valid(a, b) for a, b in zip(output, output[1:])))
        self.assertLessEqual(sum(math.dist(a,b) for a,b in zip(output,output[1:])),
                             sum(math.dist(a,b) for a,b in zip(points,points[1:])) + 1e-5)
        return output, stats

    def test_diagonal_staircase_becomes_one_checked_segment(self):
        points = [[0,100,0], [5,100,5], [10,100,5], [15,100,10], [20,100,10]]
        planner = self.planner()
        output, stats = self.smooth(planner, points)
        self.assertEqual(output, [points[0], points[-1]])
        self.assertEqual(stats['shortcut_vertices'], 2)
        reverse, _ = self.smooth(planner, points[::-1])
        self.assertEqual(reverse, output[::-1])

    def test_does_not_shortcut_across_gap_or_official_zone_or_building(self):
        points = [[0,60,0], [0,60,40], [100,60,40], [100,60,0]]
        obstacle = box(30,-10,70,20)
        cases = [self.planner(road=box(-20,-20,120,60).difference(obstacle)),
                 self.planner(official=obstacle), self.planner(buildings=[(70,obstacle)])]
        for planner in cases:
            with self.subTest(planner=planner):
                self.assertFalse(planner.segment_valid(points[0],points[-1]))
                output, _ = self.smooth(planner,points)
                self.assertGreater(len(output),2)

    def test_preserves_vertical_transition_and_its_xy(self):
        points = [[0,60,0], [5,60,5], [10,60,5], [10,100,5], [15,100,10], [20,100,10]]
        output, _ = self.smooth(self.planner(),points)
        self.assertEqual(output, [points[0],points[2],points[3],points[-1]])

    def test_arc_is_tangent_and_has_requested_radius(self):
        arc, deviation = corner_arc([0,100,0], [50,100,0], [50,100,50],10)
        self.assertEqual(arc[0], [40,100,0])
        self.assertEqual(arc[-1], [50,100,10])
        for point in arc:
            self.assertAlmostEqual(math.hypot(point[0]-40,point[2]-10),10,places=5)
        self.assertLess(deviation,.01)
        self.assertTrue(all(math.dist(a,b) <= 2 for a,b in zip(arc,arc[1:])))

    def test_roomy_corner_is_rounded_but_narrow_corner_is_retained(self):
        points = [[0,100,0], [50,100,0], [50,100,50]]
        # A direct diagonal leaves this L-shaped road; a tangent arc can fit.
        road = LineString([(0,0),(50,0),(50,50)]).buffer(8,join_style=2)
        output, stats = self.smooth(self.planner(road=road),points)
        self.assertEqual(stats['rounded_corners'],1)
        self.assertNotIn(points[1],output)
        narrow = LineString([(0,0),(50,0),(50,50)]).buffer(3,join_style=2)
        output, stats = self.smooth(self.planner(road=narrow),points)
        self.assertEqual(stats['retained_corners'],1)
        self.assertEqual(output,points)

    def test_forbidden_area_inside_corner_rejects_fillet(self):
        points = [[0,100,0], [50,100,0], [50,100,50]]
        planner = self.planner(official=box(43,3,47,7))
        output, stats = self.smooth(planner,points)
        # Also block the long shortcut independently of the fillet obstacle.
        # Direct shortcut is checked regardless of original path visibility.
        self.assertTrue(all(planner.segment_valid(a,b) for a,b in zip(output,output[1:])))
        road = LineString([(0,0),(50,0),(50,50)]).buffer(8,join_style=2)
        planner = self.planner(road=road,official=box(43,3,47,7))
        output, stats = self.smooth(planner,points)
        self.assertEqual(output,points)
        self.assertEqual(stats['retained_corners'],1)

    def test_short_edges_and_uturn_never_force_smaller_radius(self):
        self.assertIsNone(corner_arc([0,100,0],[5,100,0],[5,100,5],10))
        self.assertIsNone(corner_arc([0,100,0],[5,100,0],[0,100,0],10))

    def test_deterministic_on_repeated_calls(self):
        planner = self.planner(official=box(30,-10,70,20))
        points = [[0,60,0],[0,60,40],[100,60,40],[100,60,0]]
        self.assertEqual(self.smooth(planner,points),self.smooth(planner,points))

    def test_adjacent_fillets_do_not_overlap_or_reverse_the_shared_edge(self):
        points = [[0,100,0],[50,100,0],[50,100,30],[100,100,30]]
        road = LineString([(p[0],p[2]) for p in points]).buffer(8,join_style=2)
        output, stats = self.smooth(self.planner(road=road),points)
        self.assertEqual(stats['rounded_corners'],2)
        self.assertEqual(stats['retained_corners'],0)
        # The S bend stays monotonic and the two 10m trims fit its 30m link.
        self.assertTrue(all(b[0]>=a[0] and b[2]>=a[2] for a,b in zip(output,output[1:])))

    def test_shortcuts_never_sharpen_a_retained_original_corner(self):
        # Greedy visibility alone can skip around the obstacle then double back
        # along the last edge. Check each retained waypoint against its old turn.
        points = [[0,100,0],[30,100,0],[30,100,30],[60,100,30],[60,100,0],
                  [90,100,0],[90,100,50],[80,100,60],[80,100,100]]
        planner = self.planner(official=box(40,10,50,20))
        output = shortcut_run(points,planner.segment_valid)
        for a,b,c in zip(output,output[1:],output[2:]):
            index = points.index(b)
            self.assertLessEqual(turn_angle(a,b,c),turn_angle(*points[index-1:index+2])+1e-9)
        self.assertTrue(all(planner.segment_valid(a,b) for a,b in zip(output,output[1:])))

    def test_visible_diagonal_cannot_create_a_near_uturn(self):
        points = [[0,100,100],[0,100,0],[10,100,0],[10,100,90]]
        road = LineString([(p[0],p[2]) for p in points]).buffer(4)
        road = road.union(LineString([(0,100),(10,0)]).buffer(4))
        planner = self.planner(road=road)
        self.assertTrue(planner.segment_valid(points[0],points[2]))
        self.assertFalse(planner.segment_valid(points[0],points[-1]))
        output = shortcut_run(points,planner.segment_valid)
        self.assertEqual(output,points)
        self.assertTrue(all(turn_angle(a,b,c)<=math.pi/2+1e-9
                            for a,b,c in zip(output,output[1:],output[2:])))


if __name__ == '__main__':
    unittest.main()
