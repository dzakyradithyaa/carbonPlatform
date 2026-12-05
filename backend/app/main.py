import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from . import core, lidar, carbon, jobs, fieldwork, demo_fixtures, forecast
from .db import ASSET_DIR, SessionLocal, engine
from .migrate import migrate
from .seed import seed

# Demo fixtures are opt-in. Real administration work must start with an empty/real database.
DEMO_MODE=os.environ.get('DEMO_SEED','false').lower()=='true'

@asynccontextmanager
async def lifespan(app):
    ASSET_DIR.mkdir(parents=True,exist_ok=True)
    migrate()
    if DEMO_MODE:
        with SessionLocal() as db:
            seed(db)
            lidar.seed_demo_scans(db)
            carbon.seed(db)
    stop, worker = jobs.start_worker()
    try:
        yield
    finally:
        stop.set()
        worker.join(timeout=5)

app=FastAPI(title='PRIME SteP API',version='0.1.0',lifespan=lifespan)
app.include_router(core.router)
app.include_router(lidar.router)
app.include_router(carbon.router)
app.include_router(jobs.router)
app.include_router(fieldwork.router)
app.include_router(demo_fixtures.router)
app.include_router(forecast.router)

@app.middleware('http')
async def headers(request:Request,call_next):
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['X-Frame-Options']='DENY'
    response.headers['Referrer-Policy']='strict-origin-when-cross-origin'
    if request.url.path.startswith('/api'):
        response.headers['Cache-Control']='private, no-store'
    return response

@app.exception_handler(IntegrityError)
async def conflict(request,exc):
    logging.getLogger('primestep').warning('Database integrity conflict at %s',request.url.path)
    return JSONResponse(status_code=409,content={'detail':'This record conflicts with an existing record. Reload the latest data and retry.'})

@app.get('/api/health')
def health():
    with engine.connect() as connection: connection.execute(text('SELECT 1'))
    return {'status':'ok','demo_mode':DEMO_MODE,'database':engine.dialect.name}

dist=Path(__file__).resolve().parents[2]/'frontend'/'dist'
if (dist/'assets').is_dir():
    app.mount('/assets',StaticFiles(directory=dist/'assets'),name='assets')

@app.get('/{path:path}',include_in_schema=False)
def frontend(path:str):
    if path.startswith('api/') or not (dist/'index.html').is_file():
        raise HTTPException(404,'Resource not found')
    target=(dist/path).resolve()
    if target.is_relative_to(dist.resolve()) and target.is_file():
        return FileResponse(target)
    return FileResponse(dist/'index.html')
