"""Durable local processing queue. One process owns work via a Postgres lock."""
from datetime import datetime, timezone
import logging
from pathlib import Path
import threading
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Column, String, JSON, Integer, Float, select, text
from .auth import current_user, require_editor, ensure_site_access
from .db import Base, SessionLocal, engine, get_db
from .lidar import Scan, get_scan
from .lidar_index import build_index

router = APIRouter(prefix='/api', tags=['processing'])
LOG = logging.getLogger('primestep.jobs')

def now(): return datetime.now(timezone.utc).isoformat()

class ProcessingJob(Base):
    __tablename__ = 'processing_jobs'
    id = Column(String, primary_key=True, default=lambda:str(uuid4()))
    site_id = Column(String, nullable=False, index=True)
    scan_id = Column(String, nullable=False, index=True)
    kind = Column(String, nullable=False, default='lidar_octree_v1')
    status = Column(String, nullable=False, default='queued')
    progress = Column(Float, nullable=False, default=0)
    attempts = Column(Integer, nullable=False, default=0)
    inputs = Column(JSON, nullable=False)
    result = Column(JSON, nullable=True)
    error = Column(String, nullable=True)
    created_by = Column(String, nullable=False)
    created_at = Column(String, nullable=False, default=now)
    started_at = Column(String, nullable=True)
    finished_at = Column(String, nullable=True)

def view(job): return {c.name:getattr(job,c.name) for c in job.__table__.columns}

@router.get('/jobs')
def jobs(site_id:str, user=Depends(current_user), db=Depends(get_db)):
    ensure_site_access(db,user,site_id)
    return [view(job) for job in db.scalars(select(ProcessingJob).where(ProcessingJob.site_id==site_id).order_by(ProcessingJob.created_at.desc()).limit(200))]

@router.post('/scans/{scan_id}/prepare',status_code=202)
def prepare(scan_id:str,user=Depends(require_editor),db=Depends(get_db)):
    scan=get_scan(db,user,scan_id)
    # Lock the scan to avoid duplicate jobs from simultaneous submissions.
    db.refresh(scan,with_for_update=True)
    previous=db.scalar(select(ProcessingJob).where(ProcessingJob.scan_id==scan_id,ProcessingJob.kind=='lidar_octree_v1').order_by(ProcessingJob.created_at.desc()))
    if previous: return view(previous)
    job=ProcessingJob(site_id=scan.site_id,scan_id=scan.id,inputs={'analysis_sha256':scan.manifest['analysis_sha256'],'point_count':scan.point_count},created_by=user.id)
    db.add(job);db.commit()
    return view(job)

@router.post('/jobs/{job_id}/retry',status_code=202)
def retry(job_id:str,user=Depends(require_editor),db=Depends(get_db)):
    job=db.scalar(select(ProcessingJob).where(ProcessingJob.id==job_id).with_for_update())
    if not job: raise HTTPException(404,'Processing job not found')
    ensure_site_access(db,user,job.site_id)
    if job.status!='failed': raise HTTPException(409,'Only failed jobs can be retried')
    job.status='queued';job.error=None;job.progress=0;job.finished_at=None
    db.commit();return view(job)

def run_job(job_id,factory=SessionLocal):
    with factory() as db:
        job=db.get(ProcessingJob,job_id)
        scan=db.get(Scan,job.scan_id)
        job.status='running';job.attempts+=1;job.started_at=now();job.error=None
        db.commit()
        if not scan or scan.manifest['analysis_sha256']!=job.inputs['analysis_sha256']:
            job.status='failed';job.error='Source manifest changed or is unavailable.';job.finished_at=now();db.commit();return
        directory=Path(scan.analysis_path).parent/f'index-{job.id}-{job.attempts}'
        last=[-1.0]
        def progress(value):
            if value-last[0]>=.05 or value==1:
                last[0]=value
                with factory() as progress_db:
                    record=progress_db.get(ProcessingJob,job_id)
                    record.progress=value;progress_db.commit()
        try:
            result=build_index(scan.analysis_path,scan.point_count,scan.bounds,directory,progress)
            scan.manifest={**scan.manifest,'spatial_index':{'version':1,'directory':directory.name,'node_count':len(result['nodes']),'files':result['files']},'preview_method':'bounded sample with octree-indexed spatial refinement'}
            job.result={'node_count':len(result['nodes']),'source_point_count':scan.point_count,'source_analysis_sha256':job.inputs['analysis_sha256']}
            job.status='completed';job.progress=1
        except Exception as exc:
            LOG.exception('Point index failed for job %s',job_id)
            job.status='failed';job.error=f'{type(exc).__name__}: {str(exc)[:500]}'
        job.finished_at=now();db.commit()

def start_worker():
    stop=threading.Event()
    def work():
        while not stop.is_set():
            try:
                with engine.connect() as ownership:
                    if engine.dialect.name!='postgresql' or not ownership.scalar(text('SELECT pg_try_advisory_lock(184746291)')):
                        stop.wait(2);continue
                    try:
                        # A held session lock proves no other app worker owns jobs.
                        # Interrupted running jobs can therefore resume safely.
                        with SessionLocal() as db:
                            interrupted=list(db.scalars(select(ProcessingJob).where(ProcessingJob.status=='running')))
                            for job in interrupted: job.status='queued';job.error='Resumed after worker restart'
                            db.commit()
                        while not stop.is_set():
                            with SessionLocal() as db:
                                job_id=db.scalar(select(ProcessingJob.id).where(ProcessingJob.status=='queued').order_by(ProcessingJob.created_at).limit(1))
                            if job_id: run_job(job_id)
                            else: stop.wait(2)
                    finally: ownership.execute(text('SELECT pg_advisory_unlock(184746291)'))
            except Exception:
                LOG.exception('Processing worker connection failed');stop.wait(3)
    thread=threading.Thread(target=work,name='primestep-worker',daemon=True)
    thread.start()
    return stop,thread
