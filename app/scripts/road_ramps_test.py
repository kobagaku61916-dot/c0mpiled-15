import math
import unittest
from shapely.geometry import box,GeometryCollection
from road_ramps import ramp_profile,RampGeometry
from validate_road_ramps import check_profiles


class RoadRampTests(unittest.TestCase):
    def test_forty_metre_climb_requires_four_hundred_horizontal_metres(self):
        points,profile = ramp_profile([[0,140,0],[1000,140,0]],100,100,140,.1)
        self.assertEqual(points,[[0,100,0],[400,140,0],[600,140,0],[1000,100,0]])
        self.assertEqual(profile['cruise_distance_m'],200)

    def test_twenty_metre_change_requires_two_hundred_metres(self):
        points,_ = ramp_profile([[0,120,0],[200,120,0]],100,120,120,.1)
        self.assertEqual(points,[[0,100,0],[200,120,0]])
        points,reason = ramp_profile([[0,120,0],[199,120,0]],100,120,120,.1)
        self.assertIsNone(points)
        self.assertEqual(reason['failure_reason'],'INSUFFICIENT_HORIZONTAL_RAMP_DISTANCE')

    def test_ramp_follows_corner_without_diagonal_shortcut(self):
        points,_ = ramp_profile([[0,140,0],[300,140,0],[300,140,600]],100,100,140,.1)
        self.assertIn([300,130,0],points)
        self.assertIn([300,140,100],points)
        self.assertEqual(sum(math.hypot(b[0]-a[0],b[2]-a[2]) for a,b in zip(points,points[1:])),900)

    def test_swept_clearance_uses_low_endpoint_across_whole_segment(self):
        checker=RampGeometry(box(-10,-10,1010,10),GeometryCollection(),[(110,box(350,-3,360,3))])
        reason,_=checker.check([[0,100,0],[400,140,0]],.1)
        self.assertEqual(reason,'BUILDING_CONSERVATIVE_SWEPT_CLEARANCE_FAILED')

    def test_road_gap_and_vertical_motion_rejected(self):
        checker=RampGeometry(box(-10,-10,100,10).union(box(105,-10,210,10)),GeometryCollection(),[])
        self.assertEqual(checker.check([[0,100,0],[200,120,0]],.1)[0],'ROAD_ENVELOPE_NOT_CONTAINED')
        self.assertEqual(checker.check([[0,100,0],[0,140,0]],.1)[0],'VERTICAL_OR_ZERO_EDGE')

    def test_independent_profile_check_rejects_excess_grade(self):
        points,_=ramp_profile([[0,140,0],[1000,140,0]],100,100,140,.1)
        route={'id':'RAMP140-A-B','base_altitude_candidate_id':'ALT140-A-B','from_port':'A','to_port':'B',
               'cruise_altitude_m':140,'status':'success','flight_authorized':False,'points':points,
               'max_gradient':.1,'length_m':sum(math.dist(a,b) for a,b in zip(points,points[1:]))}
        document={'parameters':{'max_gradient':.1},'prototype':True,'summary':{'successes':1},'routes':[route]}
        candidates={'routes':[{'id':'ALT140-A-B','from_port':'A','to_port':'B','altitude_m':140,'status':'success',
                               'points':[[0,140,0],[1000,140,0]]}]}
        ports=[{'id':'A','route_attach_position':[0,100,0]},{'id':'B','route_attach_position':[1000,100,0]}]
        check_profiles(document,candidates,{'routes':[]},ports)
        route['points'][1][1]=141
        with self.assertRaises(AssertionError):
            check_profiles(document,candidates,{'routes':[]},ports)


if __name__=='__main__':
    unittest.main()
