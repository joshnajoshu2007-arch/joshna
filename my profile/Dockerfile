FROM python:3.12-slim

WORKDIR /app

COPY server.py ./
COPY static ./static
COPY templates ./templates

ENV HOST=0.0.0.0
ENV PORT=8000
ENV DATA_DIR=/var/data/portfolio
ENV UPLOAD_DIR=/var/data/uploads
ENV SECURE_COOKIES=1

RUN mkdir -p /var/data/portfolio /var/data/uploads

EXPOSE 8000

CMD ["python", "server.py"]
