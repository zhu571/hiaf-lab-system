FROM python:3.11-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

# LightAgent 0.9.4 初始化时执行 `if not os.path.exists('logs'): os.makedirs('logs')`，
# 这是无 exist_ok 的 TOCTOU：UVICORN_WORKERS=2 时两个 worker 同时启动，
# 后到者会 FileExistsError 崩溃（父进程反复 respawn，启动期有 502 风险）。
# 预先建好目录，两个 worker 都会跳过 makedirs。debug=False 下该目录只读不写。
RUN mkdir -p /app/logs

CMD ["python", "main.py"]
