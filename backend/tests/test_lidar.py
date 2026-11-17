import io
import numpy as np
import laspy
import pytest
from pyproj import Transformer
from conftest import ok


def upload(client, survey, source=b'x,y,z\n0,0,0\n3,4,0\n0,0,12\n1,1,1\n', filename='scan.csv'):
    return ok(client.post('/api/scans', data={"site_id":"site","survey_id":survey['id'],"name":"Test scan","coordinate_state":"local","units":"m","acquisition_type":"ground"}, files={"file":(filename,source,"application/octet-stream")}),201)


def test_local_points_measurements_registration_and_versioned_evidence(inventory):
    client,tree,survey=inventory['client'],inventory['tree'],inventory['surveys'][0]
    scan=upload(client,survey)
    base=f'/api/scans/{scan["id"]}'
    assert scan['coordinate_state']=='local' and not scan['map_ready']
    preview=ok(client.get(base+'/points'))
    actual=np.array(preview['positions']).reshape(-1,3)+preview['origin']
    assert actual.tolist()==[[0,0,0],[3,4,0],[0,0,12],[1,1,1]]
    assert preview['point_indices']==[0,1,2,3]
    assert not ok(client.get(base+'/tree-position',params={'tree_id':tree['id']}))['available']
    assert client.get(base+'/points?color_by=height_above_ground').status_code==422
    annotation=ok(client.post(base+'/annotations',json={"registration_version":0,"tree_id":tree['id'],"measure_type":"distance","point_indices":[0,1],"note":"Source distance fixture"}),201)
    assert annotation['value']==5 and annotation['units']=='m'
    assert client.post(base+'/annotations',json={"registration_version":0,"measure_type":"distance","point_indices":[0,999],"note":"Invalid index"}).status_code==422
    x,y=Transformer.from_crs(4326,32749,always_xy=True).transform(tree['longitude'],tree['latitude'])
    matrix=[1,0,0,x,0,1,0,y,0,0,1,100,0,0,0,1]
    def pair(p): return {"source":p,"target":[p[0]+x,p[1]+y,p[2]+100]}
    payload={"expected_version":0,"target_crs":"EPSG:32749","matrix":matrix,"source_frame":"Local metric source","target_frame":"UTM 49S","controls":[pair([0,0,0]),pair([1,0,0]),pair([0,1,0])],"checkpoints":[pair([2,2,2])],"tolerance_m":0.02,"software":"Test fixture","operator":"Researcher","reason":"Known translation fixture","vertical_reference":"Synthetic datum"}
    registered=ok(client.post(base+'/registrations',json=payload),201)
    assert registered['map_ready'] and registered['registration_version']==1
    transformed=ok(client.get(base+'/points'))
    actual=np.array(transformed['positions']).reshape(-1,3)+transformed['origin']
    assert actual[0]==pytest.approx([x,y,100])
    assert ok(client.get(base+'/annotations'))[0]['needs_review']
    assert client.post(base+f'/annotations/{annotation["id"]}/review',json={"status":"approved","reason":"Old registration"}).status_code==409
    assert client.post(base+'/registrations',json=payload).status_code==409
    history=ok(client.get(base+'/registrations'))
    assert history[0]['checkpoint_rms_m']==pytest.approx(0,abs=1e-9)
    # Each version references the original source; translation is never compounded.
    ok(client.post(base+'/registrations',json={**payload,"expected_version":1}),201)
    latest=ok(client.get(base+'/points'))
    actual=np.array(latest['positions']).reshape(-1,3)+latest['origin']
    assert actual[0]==pytest.approx([x,y,100])
    historical=ok(client.get(base+'/points?registration_version=0'))
    assert historical['coordinate_state']=='local'
    bad={**payload,"expected_version":2,"checkpoints":[{"source":[2,2,2],"target":[x+20,y+2,102]}]}
    assert client.post(base+'/registrations',json=bad).status_code==422
    collinear={**payload,"expected_version":2,"controls":[pair([0,0,0]),pair([1,0,0]),pair([2,0,0])]}
    assert client.post(base+'/registrations',json=collinear).status_code==422


@pytest.mark.parametrize('compressed',[False,True],ids=['LAS','LAZ'])
def test_real_las_laz_intake_and_source_preservation(inventory,compressed):
    header=laspy.LasHeader(point_format=3,version='1.2')
    header.scales=[0.001,0.001,0.001]
    cloud=laspy.LasData(header)
    cloud.x=np.array([1.0,2.0,3.0]);cloud.y=np.array([4.0,5.0,6.0]);cloud.z=np.array([7.0,8.0,9.0])
    cloud.red=np.array([65535,0,32768]);cloud.green=np.array([0,65535,0]);cloud.blue=np.array([0,0,65535])
    stream=io.BytesIO();cloud.write(stream,do_compress=compressed)
    raw=stream.getvalue()
    client=inventory['client']
    scan=upload(client,inventory['surveys'][0],raw,'scan.laz' if compressed else 'scan.las')
    assert scan['point_count']==3 and 'red' in scan['attributes']
    assert client.get(f'/api/scans/{scan["id"]}/file').content==raw
    points=ok(client.get(f'/api/scans/{scan["id"]}/points'))
    actual=np.array(points['positions']).reshape(-1,3)+points['origin']
    assert actual.tolist()==[[1,4,7],[2,5,8],[3,6,9]]
