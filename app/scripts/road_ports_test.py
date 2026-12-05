from road_ports import select_sites, station_context
import unittest
import numpy as np
class SelectionTests(unittest.TestCase):
    def test_station_label_is_optional_for_od_only_spec(self):
        building = {'x': 3, 'z': 4}
        self.assertEqual(station_context({}, building), ('Demand site', None, None))
        stations = {'SBY': {'id': 'SBY', 'name': 'Shibuya', 'pos': [0, 0]}}
        self.assertEqual(station_context(stations, building), ('Near SBY', 'SBY', 5.0))

    def test_seeds_counted_by_component_not_total(self):
        xy=np.array([[0,0],[1000,0],[100,0],[200,0],[1200,0]],float)
        c=np.array([1,2,1,1,2]);s=np.arange(5,dtype=float)
        result=select_sites(np.arange(5),xy,c,1,s,s/5,5,3,50,180,seeds=[0,1])
        self.assertEqual(result[:2],[0,1])
        self.assertEqual(set(result[2:4]),{2,3})
    def test_spacing_and_same_attachment(self):
        xy=np.array([[0,0],[0,0],[49,0],[50,0],[120,0]],float)
        s=np.arange(5,dtype=float)
        r=select_sites(np.arange(5),xy,np.ones(5),1,s,s/5,5,5,50,180,seeds=[0])
        self.assertNotIn(1,r);self.assertNotIn(2,r)
        for i,a in enumerate(r):
            for b in r[i+1:]: self.assertGreaterEqual(np.linalg.norm(xy[a]-xy[b]),50)
    def test_exhausted_main_falls_back_to_other(self):
        xy=np.array([[0,0],[1000,0]],float);s=np.ones(2)
        self.assertEqual(select_sites(np.arange(2),xy,np.array([1,2]),1,s,s,2,2,50,180,seeds=[0]),[0,1])
    def test_invalid_or_discarded_seeds_fail(self):
        a=np.array([0,1]); xy=np.array([[0,0],[1000,0]]);s=np.ones(2)
        for seeds,count in [([0,0],2),([2],2),([0,1],1)]:
            with self.assertRaises(ValueError): select_sites(a,xy,a,0,s,s,count,2,50,180,seeds)
if __name__=='__main__': unittest.main()
