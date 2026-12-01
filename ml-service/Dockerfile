# Build context: repository root (see docker/docker-compose.yml)
FROM python:3.12-slim

WORKDIR /app

COPY ml-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY ml-service/ ./
COPY data/synthetic_work_entries.csv /data/synthetic_work_entries.csv

# Train at build time so the pickled model matches the installed scikit-learn
RUN python train.py --data /data/synthetic_work_entries.csv && python check_metrics.py

RUN useradd --system --uid 1001 mlservice
USER mlservice

EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/health').status == 200 else 1)"

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
