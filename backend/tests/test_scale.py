"""10,000-record API benchmark. This does not measure browser rendering or WAN."""
import time
from sqlalchemy import event, insert
from app.models import Tree, Observation, now
from app.carbon_models import CarbonEstimate
from conftest import ok


def test_ten_thousand_trees_and_batched_estimate_reads(world):
    client=world['client']()
    survey=ok(client.post('/api/surveys',json={'site_id':'site','name':'Scale fixture','acquired_at':'2026-06-15'}),201)
    model=ok(client.post('/api/carbon/models',json={'site_id':'site','name':'Synthetic scale fixture','version':'1','family':'external','species':['Calophyllum inophyllum'],'reference':'Synthetic API benchmark; not research findings.','is_demo':True}),201)
    size=10000
    with world['db']() as db:
        db.execute(insert(Tree),[{'id':f'scale-{i}','site_id':'site','tag':f'SCALE-{i:05}','longitude':110.28+(i%100)*0.00001,'latitude':-7.885+(i//100)*0.00001,'created_by':'researcher'} for i in range(size)])
        db.execute(insert(Observation),[{'id':f'obs-{i}','tree_id':f'scale-{i}','survey_id':survey['id'],'observed_at':'2026-06-15','dbh_cm':20,'height_m':10,'condition':'alive','status':'approved','observer_id':'researcher'} for i in range(size)])
        db.execute(insert(CarbonEstimate),[{'id':f'estimate-{i}','site_id':'site','tree_id':f'scale-{i}','survey_id':survey['id'],'observation_id':f'obs-{i}','observation_revision':1,'model_id':model['id'],'pool':'aboveground_living_biomass','carbon_kg':200,'stddev_kg':20,'uncertainty':{'status':'synthetic_benchmark'},'provenance':{'tree':{'revision':1},'survey':{'acquired_at':'2026-06-15'}},'status':'approved','is_demo':True,'created_by':'researcher','created_at':now()} for i in range(size)])
        db.commit()
    counts=[0]
    def count(*args): counts[0]+=1
    event.listen(world['engine'],'before_cursor_execute',count)
    try:
        measurements={}
        for name,path in [('trees',f'/api/trees?site_id=site&survey_id={survey["id"]}'),('estimates',f'/api/carbon/estimates?site_id=site&survey_id={survey["id"]}')]:
            counts[0]=0;start=time.perf_counter()
            response=client.get(path)
            elapsed=time.perf_counter()-start
            rows=ok(response)
            assert len(rows)==size
            assert counts[0]<=12, 'Database reads must be batched, not one query per tree'
            measurements[name]={'seconds':round(elapsed,3),'queries':counts[0],'response_bytes':len(response.content)}
        print('API_SCALE_BENCHMARK',measurements)
    finally:
        event.remove(world['engine'],'before_cursor_execute',count)
