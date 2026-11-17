from pathlib import Path
import numpy as np
from app import jobs
from app.lidar_index import build_index, indexed_blocks
from app.lidar_io import source_points
from conftest import ok
from test_lidar import upload


def test_octree_preserves_membership_and_transformed_spatial_selection(tmp_path):
    rng=np.random.default_rng(17)
    data=np.full((15000,10),np.nan,dtype='<f8')
    data[:,:3]=rng.uniform([-20,-20,0],[20,20,30],size=(15000,3))
    source=tmp_path/'analysis.f64';data.tofile(source)
    directory=tmp_path/'octree'
    bounds=[*data[:,:3].min(axis=0).tolist(),*data[:,:3].max(axis=0).tolist()]
    result=build_index(source,len(data),bounds,directory,leaf_size=500)
    assert len(result['nodes'])>8
    leaves=[np.fromfile(directory/f'{name}.ids',dtype='<u8') for name,node in result['nodes'].items() if node.get('leaf')]
    assert np.array_equal(np.sort(np.concatenate(leaves)),np.arange(len(data)))
    matrix=[0,-1,0,100,1,0,0,200,0,0,1,50,0,0,0,1]
    target=data[:,:3]@np.array(matrix).reshape(4,4)[:3,:3].T+np.array([100,200,50])
    crop=np.array([96,192,56,107,211,73])
    expected=np.flatnonzero(np.all((target>=crop[:3])&(target<=crop[3:]),axis=1))
    mapped=source_points(source,len(data))
    actual=np.concatenate(list(indexed_blocks(directory,mapped,crop,matrix,False)))
    assert np.array_equal(np.sort(actual),expected)
    assert len(expected)>100


def test_durable_processing_retry_and_indexed_api(world,inventory,monkeypatch):
    client=inventory['client']
    scan=upload(client,inventory['surveys'][0])
    path=f'/api/scans/{scan["id"]}'
    job=ok(client.post(path+'/prepare'),202)
    assert job['status']=='queued'
    assert ok(client.post(path+'/prepare'),202)['id']==job['id']
    original=jobs.build_index
    def interrupted(*args,**kwargs): raise OSError('Simulated processing interruption')
    monkeypatch.setattr(jobs,'build_index',interrupted)
    jobs.run_job(job['id'],world['db'])
    failed=ok(client.get('/api/jobs?site_id=site'))[0]
    assert failed['status']=='failed' and failed['attempts']==1
    assert world['client']('viewer').post(f'/api/jobs/{job["id"]}/retry').status_code==403
    assert world['client']('outsider').get('/api/jobs?site_id=site').status_code==403
    ok(client.post(f'/api/jobs/{job["id"]}/retry'),202)
    monkeypatch.setattr(jobs,'build_index',original)
    jobs.run_job(job['id'],world['db'])
    done=ok(client.get('/api/jobs?site_id=site'))[0]
    assert done['status']=='completed' and done['attempts']==2
    assert done['result']['source_point_count']==4
    assert ok(client.get(path))['manifest']['spatial_index']['node_count']==1
    preview=ok(client.get(path+'/points?bounds=0,0,0,2,2,2'))
    assert preview['point_indices']==[0,3] and preview['matched_total']==2
    assert client.post(f'/api/jobs/{job["id"]}/retry').status_code==409
    # The private source is byte-identical through failure, retry, and refinement.
    assert client.get(path+'/file').content==b'x,y,z\n0,0,0\n3,4,0\n0,0,12\n1,1,1\n'
