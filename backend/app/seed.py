"""Synthetic fixtures for demonstrating workflows. Not field or carbon evidence."""
import math
from sqlalchemy import select
from .auth import password_hash
from .models import User, Site, Membership, Survey, Tree, Observation, TreeGeometryRevision, AuditEvent


def seed(db):
    if db.get(Site, 'demo-site'):
        return
    accounts = [
        ('demo-admin','Administrator Demo','admin@primestep.local','admin'),
        ('demo-researcher','Tim Peneliti','demo@primestep.local','researcher'),
        ('demo-viewer','Pengamat Demo','viewer@primestep.local','viewer'),
        ('demo-surveyor','Surveyor Demo','surveyor@primestep.local','surveyor'),
    ]
    for id,name,email,role in accounts:
        db.add(User(id=id,name=name,email=email,role=role,password_hash=password_hash('PrimeStep2026!'),is_demo=True))
    db.flush()
    lon,lat=110.285,-7.885
    extent=.00073
    boundary={'type':'Polygon','coordinates':[[[lon-extent,lat-extent],[lon+extent,lat-extent],[lon+extent,lat+extent],[lon-extent,lat+extent],[lon-extent,lat-extent]]]}
    db.add(Site(id='demo-site',name='Nyamplung · Yogyakarta',description='Kawasan demonstrasi sintetis untuk menguji alur aplikasi. Bukan lokasi inventaris lapangan yang tervalidasi.',longitude=lon,latitude=lat,boundary=boundary,is_demo=True))
    db.flush()
    for id,*_ in accounts: db.add(Membership(user_id=id,site_id='demo-site'))
    for id,name,day in [('survey-june-2026','Baseline · Juni 2026','2026-06-15'),('survey-october-2026','Pemantauan · Oktober 2026','2026-10-15')]:
        db.add(Survey(id=id,site_id='demo-site',name=name,acquired_at=day,status='approved' if 'june' in id else 'active',notes='Survei sintetis untuk demonstrasi; tidak menyatakan data lapangan telah tersedia.',is_demo=True,coverage=boundary))
    db.flush()
    for i in range(64):
        x=lon+((i%8)-3.5)*.000165+math.sin(i*3.7)*.000018
        y=lat+((i//8)-3.5)*.000165+math.cos(i*2.3)*.000018
        tree=Tree(id=f'demo-tree-{i+1:03}',site_id='demo-site',tag=f'NY-{i+1:04}',plot=f'Plot {"ABCD"[(i//16)]}',species='Calophyllum inophyllum',longitude=x,latitude=y,location_source='synthetic',notes='Catatan sintetis untuk demonstrasi aplikasi.',created_by='demo-researcher',revision=1)
        db.add(tree);db.flush()
        for month,factor,survey_id,day in [('june',1.,'survey-june-2026','2026-06-15'),('october',1.03,'survey-october-2026','2026-10-15')]:
            radius=(2.4+(i%5)*.3)*factor
            ring=[[x+math.cos(j*2*math.pi/16)*radius/110200,y+math.sin(j*2*math.pi/16)*radius/110600] for j in range(16)]
            ring.append(ring[0])
            crown={'type':'Polygon','coordinates':[ring]}
            db.add(TreeGeometryRevision(tree_id=tree.id,survey_id=survey_id,longitude=x,latitude=y,crown_geojson=crown,crown_area_m2=math.pi*radius**2,revision=1,actor_id='demo-researcher',reason='Geometri sintetis untuk demonstrasi.'))
            if month=='october' and i in [15,27,44,60]: continue
            status='approved' if month=='june' or i%10<7 else 'submitted' if i%10<9 else 'draft'
            condition='damaged' if month=='october' and i in [5,13,29,42,56] else 'dead' if month=='october' and i==33 else 'alive'
            db.add(Observation(id=f'observation-{month}-{i+1:03}',tree_id=tree.id,survey_id=survey_id,observed_at=day,dbh_cm=round((25+(i%13)*1.35)*factor,2),height_m=round((8+(i%9)*.65)*factor,2),condition=condition,notes='Pengukuran demonstrasi sintetis. Ganti dengan pengamatan lapangan untuk penelitian.',status=status,revision=1,observer_id='demo-surveyor',measurement_method='synthetic_fixture',reviewed_by='demo-researcher' if status=='approved' else None,reviewed_at=day if status=='approved' else None))
        db.add(AuditEvent(site_id='demo-site',tree_id=tree.id,actor_id='demo-researcher',action='tree.created',after={'tag':tree.tag,'is_demo':True},reason='Inisialisasi ruang demonstrasi.'))
    db.commit()

