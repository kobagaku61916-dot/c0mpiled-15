import unittest
from shapely.geometry import box, GeometryCollection
from road_routes import RoadPlanner
from road_altitudes import generate_layer
from validate_road_altitudes import resolve_and_check


class AltitudeAlternativesTests(unittest.TestCase):
    def planner(self, buildings=()):
        return RoadPlanner(box(-20,-20,120,20),GeometryCollection(),list(buildings),(-10,-10,110,10))

    def ports(self, height=10):
        return [{'id':'A','route_attach_position':[0,100,0],'site_position':[0,height,0]},
                {'id':'B','route_attach_position':[100,100,0],'site_position':[100,height,0]}]

    def test_real_fixed_layers_keep_xy_without_vertical_decoration(self):
        planner = self.planner()
        for layer, alt in enumerate(planner.altitudes):
            routes, summary = generate_layer(planner,self.ports(),layer,{})
            self.assertEqual(summary['successes'],1)
            self.assertEqual(routes[0]['points'],[[0,alt,0],[100,alt,0]])
            self.assertEqual(routes[0]['altitude_changes'],0)

    def test_height_clearance_rejects_low_endpoint_instead_of_snapping(self):
        routes,_ = generate_layer(self.planner(),self.ports(height=55),0,{})
        self.assertEqual(routes[0]['failure_reason'],'ALTITUDE_ENDPOINT_UNAVAILABLE')
        self.assertEqual(routes[0]['endpoint_failures']['from'],'BELOW_SITE_CLEARANCE_ASSUMPTION')

    def test_low_layer_cannot_use_vertical_detour_over_obstacle(self):
        planner = self.planner([(70,box(45,-30,55,30))])
        low,_ = generate_layer(planner,self.ports(),0,{})
        high,_ = generate_layer(planner,self.ports(),1,{})
        self.assertEqual(low[0]['failure_reason'],'DISCONNECTED_AT_FIXED_ALTITUDE')
        self.assertEqual(high[0]['status'],'success')

    def test_matching_primary_referenced_only_at_same_height_and_endpoints(self):
        planner = self.planner()
        primary = {'PORT-A-B':{'status':'success','points':[[0,100,0],[100,100,0]],'length_m':100}}
        same,_ = generate_layer(planner,self.ports(),1,primary)
        other,_ = generate_layer(planner,self.ports(),2,primary)
        self.assertEqual(same[0]['geometry_ref']['route_id'],'PORT-A-B')
        self.assertNotIn('points',same[0])
        self.assertIn('points',other[0])

    def test_independent_resolver_rejects_moved_endpoint_and_missing_requests(self):
        routes, summary = generate_layer(self.planner(),self.ports(),1,{})
        document = {'parameters':{'altitudes_m':[100]},'routes':routes,'summary':{'by_altitude':[summary]}}
        resolve_and_check(document,{'routes':[]},self.ports())
        routes[0]['points'][0][0] += 1
        with self.assertRaises(AssertionError):
            resolve_and_check(document,{'routes':[]},self.ports())
        document['routes'] = []
        with self.assertRaises(AssertionError):
            resolve_and_check(document,{'routes':[]},self.ports())


if __name__=='__main__':
    unittest.main()
