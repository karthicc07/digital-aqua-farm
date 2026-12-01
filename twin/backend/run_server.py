import os
import uvicorn

if __name__ == "__main__":
    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8000"))
    reload = os.getenv("UVICORN_RELOAD", "0") == "1"
    print(f"Starting Digital Aqua Farm Simulation Engine on http://{host}:{port} ...")
    uvicorn.run("app.main:app", host=host, port=port, reload=reload)
